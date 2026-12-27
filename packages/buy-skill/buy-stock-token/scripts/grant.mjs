// packages/buy-skill/buy-stock-token/scripts/grant.mjs: the user gives the agent a limit, once, in their own wallet.
//
//   node grant.mjs --key-file agent.key --per-day 20 --days 30 [--out grant.json]   a spend permission (Coinbase Smart
//                                                                                      Wallet or Base Account)
//   node grant.mjs --key-file agent.key --total 50 [--out grant.json]                  a USDC allowance (any wallet)
//
// It prints `open http://127.0.0.1:<port>/<token>/` and waits. On that page the user connects the wallet and either
// signs the spend permission (USDC only, to the agent's address only, at most $N a day, ending on the date shown) or
// sends a USDC approve of exactly $N to the agent's address. The server checks it on Base before it writes the grant
// file spend.mjs reads: the manager accepts the signature from this agent, or the allowance is there.
//
// ⚠ EVERY FIELD IS CHOSEN HERE. The page gets the permission to sign from this server and can change nothing in it: the
//   token, the spender, the amount, the period and the end are set from the command line and the agent's key file, and
//   the salt is random. The page checks them again before it asks the wallet.
// ⚠ IT NEVER SIGNS FOR THE USER. The agent's key is read for its address only. The user signs in the wallet's own window.
// ⚠ A GRANT CANNOT BE TAKEN BACK BY DELETING THE FILE. It lives on Base: revoke it in the wallet (Coinbase shows spend
//   permissions in its settings; an allowance is revoked by approving 0), or with `agent-wallet.mjs revoke`.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { localPage } from './local-page.mjs'
import { signerFromFile, rpcClient, ethCall, DEFAULT_RPC, BASE_CHAIN_ID } from './chain.mjs'
import {
  newPermission, typedData, SPEND_PERMISSION_MANAGER as MANAGER, USDC_BASE, ERC6492_SUFFIX, MAX_GRANT_USD, MAX_GRANT_DAYS, MAX_GRANT_TOTAL_USD, limitAllowed,
  approveWithSignatureData, isOwnerAddressData, usdcApproveData, usdcAllowanceData, decodeBool, decodeUint,
} from './permission.mjs'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const EVENTS = new Set(['rejected', 'failed', 'approve_sent'])

/**
 * The grant's routes on their own (info, ask, granted), for the grant page here and for the dashboard (dashboard.mjs).
 * Returns { route(name, body) -> [status, json], granted(), kind, agent }.
 * @param {object} o
 * @param {string} o.spender      the agent's address
 * @param {number} [o.usdPerDay]  a spend permission of this many dollars a day...
 * @param {number} [o.days]       ...for this many days
 * @param {number} [o.total]      or an allowance of this many dollars in all
 * @param {string} o.outFile      where the grant is written, once it is checked on Base
 * @param {function} o.call       a JSON-RPC call (chain.mjs rpcClient)
 */
export function grantHandler ({ spender, usdPerDay = null, days = null, total = null, outFile, call, out = () => {}, now = Date.now }) {
  if (!ADDRESS.test(String(spender))) throw new Error('bad_spender')
  const kind = total != null ? 'allowance' : 'spend_permission'
  if (kind === 'allowance' && !limitAllowed({ kind, usd: total })) throw new Error('bad_limit')
  if (kind === 'spend_permission') newPermission({ account: spender, spender, usdPerDay, days, salt: '0' }) // throws bad_limit
  const agent = spender.toLowerCase()
  const cap = kind === 'allowance' ? String(Math.round(total * 1e6)) : String(Math.round(usdPerDay * 1e6))
  let pending = null, done = null

  const write = (grant) => {
    fs.writeFileSync(outFile, JSON.stringify(grant, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    done = grant
  }

  async function route (rest, body) {
    if (rest === 'info') return [200, { kind, spender: agent, usd: kind === 'allowance' ? total : usdPerDay, days: kind === 'allowance' ? null : days, most_usd: kind === 'allowance' ? total : Math.round(usdPerDay * 1e6) * days / 1e6, chain_id: BASE_CHAIN_ID, manager: MANAGER, usdc: USDC_BASE }]
    if (done) return [409, { error: 'already_granted' }]
    const account = String(body.account || '').toLowerCase()
    if (!ADDRESS.test(account)) return [400, { error: 'bad_wallet' }]
    if (account === agent) return [400, { error: 'agent_wallet' }]

    if (rest === 'ask') {
      if (kind === 'allowance') { pending = { account }; return [200, { approve: { to: USDC_BASE, data: usdcApproveData(agent, cap), value: '0', chainId: BASE_CHAIN_ID } }] }
      const p = newPermission({ account, spender: agent, usdPerDay, days, now: now(), salt: BigInt('0x' + crypto.randomBytes(16).toString('hex')).toString() })
      pending = { account, p }
      return [200, { typed: typedData(p) }]
    }

    if (rest === 'granted') {
      if (!pending || pending.account !== account) return [409, { error: 'not_asked' }]
      if (kind === 'allowance') {
        let have
        try { have = decodeUint(await ethCall(call, USDC_BASE, usdcAllowanceData(account, agent))) } catch (_) { return [503, { error: 'unavailable' }] }
        if (have == null) return [503, { error: 'unavailable' }]
        if (have < BigInt(cap)) return [409, { error: 'not_on_chain_yet' }]
        // A larger allowance (left from before, or edited in the wallet) would let the agent's key take more than this
        // grant says: the user sets it to 0 first (outside review, 06.12).
        if (have > BigInt(cap)) return [422, { error: 'allowance_larger' }]
        write({ kind, chain_id: BASE_CHAIN_ID, account, spender: agent, token: USDC_BASE, cap, granted_at: new Date(now()).toISOString() })
        out({ event: 'granted', kind, wallet: account, usd: total, file: path.resolve(outFile) })
        return [200, { ok: true }]
      }
      const sig = String(body.signature || '').toLowerCase()
      if (!/^0x([0-9a-f]{2}){65,8192}$/.test(sig)) return [400, { error: 'bad_signature' }]
      // Only a Coinbase Smart Wallet can be spent from by the manager: one deployed with the manager among its owners, or
      // one whose signature carries its own setup (ERC-6492). Any other wallet's signature would be accepted and then
      // every spend would fail, so it is refused here, with the allowance named instead.
      try {
        const code = String(await call('eth_getCode', [account, 'latest']))
        const wrapped = sig.endsWith(ERC6492_SUFFIX)
        if (!wrapped) {
          if (code === '0x' || code === '0x0') return [422, { error: 'not_smart_wallet' }]
          let owner = null
          try { owner = decodeBool(await ethCall(call, account, isOwnerAddressData(MANAGER))) } catch (e) { if (e.message !== 'reverted') throw e }
          if (owner !== true) return [422, { error: 'not_smart_wallet' }]
        }
        let accepted = null
        try { accepted = decodeBool(await ethCall(call, MANAGER, approveWithSignatureData(pending.p, sig), agent)) } catch (e) { if (e.message !== 'reverted') throw e; accepted = false }
        if (accepted !== true) return [422, { error: 'signature_not_accepted' }]
      } catch (_) { return [503, { error: 'unavailable' }] }
      write({ kind, chain_id: BASE_CHAIN_ID, manager: MANAGER, permission: pending.p, signature: sig, granted_at: new Date(now()).toISOString() })
      out({ event: 'granted', kind, wallet: account, usd_per_day: usdPerDay, until: new Date(pending.p.end * 1000).toISOString(), file: path.resolve(outFile) })
      return [200, { ok: true, until: pending.p.end }]
    }
    return [404, { error: 'not_found' }]
  }

  return { route, granted: () => done, kind, agent }
}

/** The grant page's server: grantHandler's routes under localPage. Returns { start, stop, granted }. */
export function createGrantServer ({ idleMs, out = () => {}, ...o }) {
  const h = grantHandler({ ...o, out })
  const page = localPage({ page: 'grant.html', files: ['grant.js', 'grant-sound.js', 'wallets.js', 'page.css'], events: EVENTS, route: h.route, out, idleMs, onListen: () => ({ kind: h.kind, agent: h.agent }) })
  return { token: page.token, start: page.start, stop: page.stop, granted: h.granted }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
// Exit codes go out through process.exitCode, never process.exit(): on Windows process.exit() right after a fetch can
// crash Node with 0xC0000409 (see the command line of agent-wallet.mjs).
/** @param {string[]} args @returns {Promise<number>} the exit code */
async function cli (args) {
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] ?? '' : null }
  const keyFile = opt('--key-file'), perDay = opt('--per-day'), daysArg = opt('--days'), totalArg = opt('--total')
  const outFile = opt('--out') || 'grant.json', rpc = opt('--rpc') || process.env.BASE_RPC_URL || DEFAULT_RPC
  const usage = () => { console.error(`usage: node grant.mjs --key-file agent.key (--per-day 5 --days 7 | --total 25) [--out grant.json]  (at most $${MAX_GRANT_USD} a day, ${MAX_GRANT_DAYS} days, $${MAX_GRANT_TOTAL_USD} in all)`); return 2 }
  if (!keyFile || (perDay == null) === (totalArg == null) || !/^https:\/\//.test(rpc)) return usage()
  if (fs.existsSync(outFile)) { console.error(`${outFile} exists: a grant file is never overwritten. Pass --out for a new one.`); return 2 }
  let spender
  try { spender = signerFromFile(keyFile).address } catch (e) { console.error(`The agent's key file cannot be used (${e.message}).`); return 2 }
  let s
  try {
    s = createGrantServer({ spender, usdPerDay: perDay == null ? null : Number(perDay), days: daysArg == null ? null : Number(daysArg), total: totalArg == null ? null : Number(totalArg), outFile, call: rpcClient(rpc), out: (e) => { console.log(JSON.stringify(e)); if (e.event === 'granted') setTimeout(() => { s.stop() }, 3000).unref() } })
  } catch (_) { return usage() }
  const { url } = await s.start(0)
  console.log(`open ${url}`)
  return 0
}
if (isMain) process.exitCode = await cli(process.argv.slice(2))
