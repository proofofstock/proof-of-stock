// packages/buy-skill/buy-stock-token/scripts/dashboard.mjs: one local page for the whole limit mode.
//
//   node dashboard.mjs --key-file agent.key [--dir <folder of grant files>] [--port 54510] [--rpc URL]
//
// It prints `open http://127.0.0.1:<port>/<token>/`. On that page the user:
//   - picks a wallet of the browser (any that announces itself), connects it, switches account or wallet, and sees its
//     ETH and USDC on Base, and the agent's;
//   - sees every limit in the folder (grant files): whose, how much, how much is left on chain, until when, revoked;
//   - gives a new limit from the connected wallet (an allowance in total, or a Coinbase spend permission a day): the
//     same routes as grant.mjs, checked on Base before the file is written;
//   - revokes one: an allowance in the wallet (approve 0, which the page builds itself), a spend permission from the
//     agent's side (revokeAsSpender, sent by the agent's key);
//   - lets the agent buy within a limit (spend.mjs's spendBuy, one at a time, its steps shown as they come), or opens
//     the browser mode's page for a buy the user signs in the wallet (buy.mjs);
//   - sets the spending policy (policy.json in the folder: per buy, per day, stocks allowed and denied, and the dollars
//     above which a buy needs the user's approval), and approves such a buy: the connected wallet signs the text the
//     stopped run asked for, the signature is checked here against that wallet, and kept for one run of that buy.
//
// ⚠ THE AGENT'S KEY STAYS IN THIS PROCESS. It is read from --key-file, signs only what spendBuy and revokeGrant send,
//   and is never printed or handed to the page. The user's wallet signs in its own window, never here.
// ⚠ ONLY THE PAGE IT SERVED (local-page.mjs): the loopback, a random path, the Host and Origin checked on every request.
//   A buy needs the page's own POST, a grant file in the folder by its plain name, and a request of the usual form.
// ⚠ ONE BUY AT A TIME. A grant's lock file (spend.mjs) holds against a spend.mjs run from the command line as well.
// ⚠ AN APPROVAL IS THE WALLET'S SIGNATURE, NOT THIS PAGE'S CLICK. The page cannot approve anything by itself: the route
//   keeps a signature only if the grant's wallet made it over that very request's text (policy.mjs).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseRequest, KYBER_ROUTER } from '../../../proofofstock-guard/examples/agent-buy.mjs'
import { DEFAULT_ENDPOINT } from '../../../proofofstock-guard/index.mjs'
import { localPage } from './local-page.mjs'
import { grantHandler } from './grant.mjs'
import { createBuyServer } from './buy.mjs'
import { spendBuy, spendBasket, parseBasket, lockGrant, lockAgent, openStore, DEFAULT_STATE_DIR } from './spend.mjs'
import { loadPolicy, savePolicy, sentStore, approvalStore, approvalText, checkSignature, POLICY_FILE, APPROVAL_ID_RE } from './policy.mjs'
import { revokeGrant } from './agent-wallet.mjs'
import { signerFromFile, rpcClient, ethCall, DEFAULT_RPC, BASE_CHAIN_ID } from './chain.mjs'
import {
  readGrant, SPEND_PERMISSION_MANAGER as MANAGER, USDC_BASE, MAX_GRANT_USD, MAX_GRANT_DAYS, MAX_GRANT_TOTAL_USD,
  isValidData, isRevokedData, currentPeriodData, usdcAllowanceData, balanceOfData, decodeBool, decodeUint, decodePeriod,
} from './permission.mjs'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const FILE = /^[\w.-]{1,80}\.json$/
const EVENTS = new Set(['approve_sent', 'rejected', 'failed'])
const usd = (base) => Number(base) / 1e6
const eth = (wei) => Number(wei) / 1e18

/**
 * @param {object} o
 * @param {object} o.signer     the agent's signer (chain.mjs)
 * @param {string} o.dir        the folder of grant files
 * @param {function} o.call     a JSON-RPC call (chain.mjs rpcClient)
 */
export function createDashboard ({ signer, dir, call, fetchImpl = globalThis.fetch, endpoint = DEFAULT_ENDPOINT, maxPremium = 0.03, out = () => {}, now = Date.now, idleMs = 4 * 3600_000, spend = spendBuy, basket = spendBasket, revoke = revokeGrant, buyServer = createBuyServer, stateDir = DEFAULT_STATE_DIR, policyDir = stateDir, verifyCall = call }) {
  const agent = signer.address.toLowerCase()
  // The agent's own lock, the one the command line takes too: a buy here and one from spend.mjs never run at once.
  // A lock that cannot be written (a read-only state folder) is 'unwritable', never "busy" (outside review, 08.12).
  const lockBoth = (grantFile) => {
    let a, g
    try { a = lockAgent(stateDir, agent) } catch (_) { return 'unwritable' }
    if (!a) return null
    try { g = lockGrant(grantFile) } catch (_) { a(); return 'unwritable' }
    if (!g) { a(); return null }
    return () => { g(); a() }
  }
  // The approvals live beside the rules (policyDir), where spend.mjs keeps them under a policy whatever --state-dir
  // says: a dashboard started with another --state-dir still lists what the command line asked (audit, 08.12).
  const approvals = approvalStore(policyDir, agent, { now })
  // The rules are kept in the user's own folder (policyDir; the CLI's is ~/.buy-stock-token, where spend.mjs reads them
  // too, whatever --state-dir says); a policy.json beside the grants is read as well, and the stricter of the two holds.
  const policyNow = () => { try { return { policy: loadPolicy([policyDir, dir]) } } catch (e) { return { error: String(e.message).slice(0, 40) } } }
  const asks = new Map() // a limit asked for and not granted yet, by its id: the newest few
  let asked = 0, job = null, jobs = 0, selfBuy = null, starting = false, revoking = false

  /** ETH and USDC of an address on Base; for a wallet also what it lets the agent take (its USDC allowance to it). */
  async function balances (who, allowance = false) {
    try {
      const [w, u, a] = await Promise.all([
        call('eth_getBalance', [who, 'latest']), ethCall(call, USDC_BASE, balanceOfData(who)),
        allowance ? ethCall(call, USDC_BASE, usdcAllowanceData(who, agent)) : null,
      ])
      const c = decodeUint(u), al = allowance ? decodeUint(a) : null
      if (!/^0x[0-9a-f]+$/i.test(String(w)) || c == null) return { address: who, unread: true }
      return { address: who, eth: eth(BigInt(w)), usdc: usd(c), ...(allowance ? { allowance_usd: al == null ? null : usd(al) } : {}) }
    } catch (_) { return { address: who, unread: true } }
  }

  const grantFiles = () => { try { return fs.readdirSync(dir).filter((n) => FILE.test(n)).sort() } catch (_) { return [] } }
  const readFile = (name) => { try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) } catch (_) { return null } }

  /** A grant file, and what its limit has left on Base. Null for a file that is not a grant. */
  async function grantStatus (name) {
    const raw = readFile(name)
    if (!raw || (raw.kind !== 'allowance' && raw.kind !== 'spend_permission')) return null
    const account = String((raw.permission && raw.permission.account) || raw.account || '').toLowerCase() || null
    let g, row
    try {
      g = readGrant(raw, { spender: agent, now: now() })
      row = { file: name, kind: g.kind, account: g.account, cap_usd: usd(g.cap), until: g.permission ? new Date(g.permission.end * 1000).toISOString() : null }
    } catch (e) { return { file: name, kind: raw.kind, account, status: String(e.message).slice(0, 40) } }
    try {
      if (g.kind === 'allowance') {
        const allowed = decodeUint(await ethCall(call, USDC_BASE, usdcAllowanceData(g.account, agent)))
        if (allowed == null) throw new Error('unread')
        const left = allowed < g.cap ? allowed : g.cap
        return { ...row, left_usd: usd(left), status: left === 0n ? 'used_up_or_revoked' : 'active' }
      }
      const p = g.permission
      const valid = decodeBool(await ethCall(call, MANAGER, isValidData(p)))
      if (valid == null) throw new Error('unread')
      if (!valid) {
        const revoked = decodeBool(await ethCall(call, MANAGER, isRevokedData(p)))
        if (revoked == null) throw new Error('unread')
        return { ...row, left_usd: revoked ? 0 : usd(g.cap), status: revoked ? 'revoked' : 'not_used_yet' }
      }
      const per = decodePeriod(await ethCall(call, MANAGER, currentPeriodData(p)))
      if (!per) throw new Error('unread')
      const left = g.cap - per.spend
      return { ...row, left_usd: usd(left < 0n ? 0n : left), status: 'active' }
    } catch (_) { return { ...row, status: 'unread' } }
  }

  /** A new grant file's name: never one that exists, nor one a limit asked for and not granted yet will be written to. */
  function newFile (kind, amount) {
    const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
    const taken = new Set([...asks.values()].map((a) => a.file))
    for (let i = 0; ; i++) {
      const file = path.join(dir, `grant-${stamp}-${kind === 'allowance' ? 'total' : 'daily'}-${amount}${i ? '-' + i : ''}.json`)
      if (!fs.existsSync(file) && !taken.has(file)) return file
    }
  }

  async function route (rest, body) {
    if (rest === 'info') return [200, { agent, chain_id: BASE_CHAIN_ID, usdc: USDC_BASE, manager: MANAGER, router: KYBER_ROUTER, max_usd: MAX_GRANT_USD, max_days: MAX_GRANT_DAYS, max_total_usd: MAX_GRANT_TOTAL_USD, dir: path.resolve(dir) }]

    if (rest === 'state') {
      const wallet = ADDRESS.test(String(body.wallet || '')) ? String(body.wallet).toLowerCase() : null
      const rows = (await Promise.all(grantFiles().map(grantStatus))).filter(Boolean)
      return [200, { agent: await balances(agent), wallet: wallet ? await balances(wallet, true) : null, grants: rows, busy: Boolean(job && !job.done) }]
    }

    if (rest === 'grant/ask') {
      const kind = body.kind === 'allowance' ? 'allowance' : body.kind === 'spend_permission' ? 'spend_permission' : null
      const amount = Number(body.usd), days = body.days == null ? null : Number(body.days)
      if (!kind || !Number.isFinite(amount)) return [400, { error: 'bad_limit' }]
      let h, file
      try {
        file = newFile(kind, amount)
        h = grantHandler({ spender: agent, call, now, out, outFile: file, ...(kind === 'allowance' ? { total: amount } : { usdPerDay: amount, days }) })
      } catch (_) { return [400, { error: 'bad_limit' }] }
      const id = ++asked
      asks.set(id, { h, file, account: String(body.account || '').toLowerCase() }) // held while the wallet is asked
      const [status, json] = await h.route('ask', { account: body.account })
      if (status !== 200) { asks.delete(id); return [status, json] }
      for (const k of asks.keys()) if (asks.size > 8) asks.delete(k)
      return [200, { ...json, ask: id }]
    }

    if (rest === 'grant/granted') {
      const a = asks.get(Number(body.ask))
      if (!a || a.account !== String(body.account || '').toLowerCase()) return [409, { error: 'not_asked' }]
      if (a.answering) return [409, { error: 'busy' }] // one answer to an ask at a time
      a.answering = true
      try {
        const r = await a.h.route('granted', body)
        if (r[0] === 200) asks.delete(Number(body.ask))
        return r
      } finally { a.answering = false }
    }

    if (rest === 'revoke') {
      const name = String(body.file || '')
      if (!FILE.test(name)) return [400, { error: 'bad_file' }]
      const raw = readFile(name)
      if (!raw) return [404, { error: 'no_grant' }]
      if (raw.kind === 'allowance') return [200, { by: 'wallet' }] // the page builds the approve of 0 itself
      // The agent's key sends one thing at a time: not during a buy, nor beside another revoke.
      if ((job && !job.done) || revoking) return [409, { error: 'busy' }]
      const unlock = lockBoth(path.join(dir, name))
      if (unlock === 'unwritable') return [503, { error: 'state_unwritable' }]
      if (!unlock) return [409, { error: 'busy' }]
      revoking = true
      try {
        const { hash } = await revoke({ signer, grant: raw, call, open: openStore(stateDir, agent) })
        out({ event: 'revoked', file: name, hash, explorer: `https://basescan.org/tx/${hash}` })
        return [200, { by: 'agent', hash }]
      } catch (e) {
        if (e.hash) return [502, { error: 'unknown', hash: e.hash }]
        return [/^grant_/.test(e.message) ? 422 : 503, { error: String(e.message).slice(0, 60) }]
      } finally { revoking = false; unlock() }
    }

    if (rest === 'policy') return [200, policyNow()]

    if (rest === 'policy/set') {
      // The page's own form. A null policy takes the file away; anything else is checked before it is written.
      if ((job && !job.done) || revoking) return [409, { error: 'busy' }]
      try {
        if (body.policy === null) { // the page's rules go; a policy.json beside the grants, if any, still holds
          fs.rmSync(path.join(policyDir, POLICY_FILE), { force: true })
          const left = policyNow()
          out({ event: 'policy_set', policy: left.policy || null })
          return [200, left.error ? { policy: null, error: left.error } : { policy: left.policy }]
        }
        savePolicy(policyDir, body.policy)
        const now2 = policyNow()
        out({ event: 'policy_set', policy: now2.policy || null })
        return [200, now2.error ? { policy: null, error: now2.error } : { policy: now2.policy }]
      } catch (e) { return [/^policy_/.test(e.message) ? 400 : 503, { error: /^policy_/.test(e.message) ? e.message : 'not_written' }] }
    }

    if (rest === 'approvals') { // what waits for the connected wallet's approval
      const wallet = ADDRESS.test(String(body.wallet || '')) ? String(body.wallet).toLowerCase() : null
      if (!wallet) return [200, { approvals: [] }]
      return [200, { approvals: approvals.pending().filter((a) => a.account === wallet).map((a) => ({ id: a.id, legs: a.legs, total: a.total, expires: new Date(a.expires).toISOString(), signed: a.signed, text: approvalText(a) })) }]
    }

    if (rest === 'approval/signed') {
      const id = String(body.id || ''), signature = String(body.signature || '')
      if (!APPROVAL_ID_RE.test(id)) return [400, { error: 'bad_id' }]
      let a
      try { a = approvals.get(id) } catch (_) { return [503, { error: 'unreadable' }] }
      if (!a || a.used || !(a.request.expires > now())) return [404, { error: 'no_approval' }]
      if (a.request.account !== String(body.account || '').toLowerCase()) return [409, { error: 'other_wallet' }]
      const ok = await checkSignature({ text: approvalText(a.request), signature, account: a.request.account, call: verifyCall })
      if (ok === 'unread') return [503, { error: 'unavailable' }]
      if (ok !== 'ok') return [422, { error: ok }]
      try { if (!approvals.sign(id, signature)) return [409, { error: 'signed_already' }] } catch (_) { return [503, { error: 'not_written' }] }
      out({ event: 'approval_given', id })
      return [200, { id, expires: new Date(a.request.expires).toISOString() }]
    }

    if (rest === 'buy') {
      const name = String(body.file || ''), request = String(body.request || ''), checkOnly = body.check === true
      const approval = body.approval == null ? null : String(body.approval)
      if (approval != null && !APPROVAL_ID_RE.test(approval)) return [400, { error: 'bad_approval' }]
      const pol = policyNow()
      if (pol.error) return [422, { error: 'bad_policy' }] // a policy that cannot be read is no buy, never "no policy"
      // Under a policy the day is counted where the rules are kept, as spend.mjs counts it: another state folder would
      // start a day of its own.
      if (pol.policy && path.resolve(stateDir) !== path.resolve(policyDir)) return [409, { error: 'policy_state_dir' }]
      if (!FILE.test(name)) return [400, { error: 'bad_file' }]
      const ask = parseRequest(request), many = ask ? null : parseBasket(request) // one stock, or a basket of 2 or 3
      if ((!ask || ask.chain !== 'base') && !many) return [400, { error: 'bad_request' }]
      if ((job && !job.done) || revoking) return [409, { error: 'busy' }]
      const file = path.join(dir, name), grant = readFile(name)
      if (!grant) return [404, { error: 'no_grant' }]
      const unlock = lockBoth(file)
      if (unlock === 'unwritable') return [503, { error: 'state_unwritable' }]
      if (!unlock) return [409, { error: 'busy' }]
      const j = job = { id: ++jobs, events: [], done: false, code: null, outcome: null }
      out({ event: checkOnly ? 'check_started' : 'buy_started', file: name, request })
      const o = { request, grant, signer, call, maxPremium, fetchImpl, endpoint, now, checkOnly, open: openStore(stateDir, agent), policy: pol.policy, sent: sentStore(stateDir, agent), approvals, approval, verifyCall, out: (e) => { j.events.push(e); out(e) } }
      Promise.resolve()
        .then(() => (many ? basket({ ...o, spend }) : spend(o))) // a basket's legs are this dashboard's own buys
        .then((r) => { j.code = r.code; j.outcome = r.outcome }, () => { j.code = 6; j.outcome = 'unknown'; j.events.push({ event: 'stranded', why: 'dashboard_error' }) })
        .finally(() => { j.done = true; try { unlock() } catch (_) {} })
        .catch(() => {})
      return [200, { job: j.id }]
    }

    if (rest === 'receipt') { // read on Base by this process: never the wallet's word, whatever network it is on now
      const hash = String(body.hash || '')
      if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return [400, { error: 'bad_hash' }]
      try {
        const r = await call('eth_getTransactionReceipt', [hash])
        if (!r || !r.status) return [200, { status: 'pending' }]
        const addr = (x) => (/^0x[0-9a-fA-F]{40}$/.test(String(x || '')) ? String(x).toLowerCase() : null)
        return [200, { status: String(r.status).toLowerCase() === '0x1' ? 'ok' : 'failed', from: addr(r.from), to: addr(r.to) }]
      } catch (_) { return [200, { status: 'unread' }] }
    }

    if (rest === 'job') {
      if (!job || Number(body.id) !== job.id) return [404, { error: 'no_job' }]
      return [200, { events: job.events, done: job.done, code: job.code, outcome: job.outcome }]
    }

    if (rest === 'sign-myself') {
      const request = String(body.request || '')
      const ask = parseRequest(request)
      if (!ask || ask.chain !== 'base') return [400, { error: 'bad_request' }]
      if (starting) return [409, { error: 'busy' }]
      // The page already open may hold a swap with no outcome: it is never stopped then, and no second page starts
      // (outside audit, 08.12: a second "I sign it myself" stopped it unasked, and the new page knew nothing of the swap).
      const held = selfBuy && typeof selfBuy.swapOpen === 'function' ? selfBuy.swapOpen() : null
      if (held) return [409, { error: 'swap_pending', ...(/^0x[0-9a-fA-F]{64}$/.test(String(held)) ? { hash: String(held) } : {}) }]
      starting = true
      try {
        if (selfBuy) { await selfBuy.stop().catch(() => {}); selfBuy = null }
        const s = buyServer({ request, maxPremium, fetchImpl, endpoint, out })
        const { url } = await s.start(0)
        selfBuy = s
        return [200, { url }]
      } catch (_) { return [503, { error: 'not_started' }] } finally { starting = false }
    }

    return [404, { error: 'not_found' }]
  }

  const page = localPage({ page: 'dashboard.html', files: ['dashboard.js', 'grant-sound.js', 'wallets.js', 'page.css', 'dash.css'], events: EVENTS, route, out, idleMs, onListen: () => ({ agent, dir: path.resolve(dir) }) })
  return {
    token: page.token,
    start: page.start,
    async stop () { if (selfBuy) await selfBuy.stop().catch(() => {}); return page.stop() },
    job: () => job,
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
// Exit codes go out through process.exitCode, never process.exit(): on Windows process.exit() right after a fetch can
// crash Node with 0xC0000409 (see the command line of agent-wallet.mjs).
/** @param {string[]} args @returns {Promise<number>} the exit code */
async function cli (args) {
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] ?? '' : null }
  const keyFile = opt('--key-file'), dirArg = opt('--dir'), portArg = opt('--port'), mp = opt('--max-premium'), stateDir = opt('--state-dir') || DEFAULT_STATE_DIR
  const rpc = opt('--rpc') || process.env.BASE_RPC_URL || DEFAULT_RPC
  const port = portArg == null ? 0 : Number(portArg)
  const maxPremium = mp == null ? 0.03 : Number(mp)
  if (!keyFile || !/^https:\/\//.test(rpc) || !(Number.isInteger(port) && port >= 0 && port < 65536) || !(maxPremium > 0 && maxPremium <= 0.1)) {
    console.error('usage: node dashboard.mjs --key-file agent.key [--dir <folder of grant files>] [--port 54510] [--max-premium 0.03] [--rpc https://...] [--state-dir <dir>]')
    return 2
  }
  let signer
  try { signer = signerFromFile(keyFile) } catch (e) { console.error(`The agent's key file cannot be used (${e.message}).`); return 2 }
  const dir = dirArg || path.dirname(path.resolve(keyFile))
  fs.mkdirSync(dir, { recursive: true })
  const d = createDashboard({ signer, dir, call: rpcClient(rpc), maxPremium, stateDir, policyDir: DEFAULT_STATE_DIR, verifyCall: rpcClient(DEFAULT_RPC), out: (e) => console.log(JSON.stringify(e)) })
  const { url } = await d.start(port)
  console.log(`open ${url}`)
  return 0
}
if (isMain) process.exitCode = await cli(process.argv.slice(2))
