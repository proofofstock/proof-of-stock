// packages/buy-skill/buy-stock-token/scripts/spend.mjs: a stock-token buy the agent makes itself, within a limit the
// user gave it once (grant.mjs), with no wallet window per buy.
//
//   node spend.mjs 'buy $5 of NVDA on Base' --grant <grant.json> --key-file <agent.key> [--handed 0x...] [--max-premium 0.03] [--rpc URL]
//   node spend.mjs 'buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base' --grant ... --key-file ...   a basket of 2 or 3:
//                  every stock checked first, none bought unless all pass (spendBasket)
//   --check        the check and the dry run only, for one stock or a basket: nothing is sent, nothing taken
//   --sandbox      on a local fork of Base (sandbox.mjs): the RPC must be http on this machine and a development fork,
//                  and the state is kept beside the grant, apart from a real agent's. Every event says sandbox: true
//
// The order, and what stops it:
//   1. the grant: USDC on Base, to this agent's own address, inside its window. Anything else: nothing is sent;
//   2. what the limit has left, read on chain (the manager's current period, or the USDC allowance), the user's USDC,
//      and the agent's ETH for gas: more than is left, or anything unread, and nothing is sent;
//   3. the whole check, as the browser mode runs it (the issuer's own contract, the passport, simulate_buy's quote held
//      to the issuer's reference, a dry run for the user's wallet), and the swap built to be sent by the agent and to pay
//      the tokens to the user's wallet. The swap data is decoded and held to the check; anything off: nothing is sent;
//   4. only then the agent takes exactly the amount (the manager's spend, or transferFrom), approves exactly that amount
//      to the aggregator's router, and sends the swap;
//   5. if anything fails after the USDC was taken (a stale check, a reverted approve or swap), the same amount goes back
//      to the user's wallet. If even that fails, the agent says so: the USDC is in the agent's address. A transaction
//      whose fate is not known (the node failed after taking it, or no receipt in time) is reported as such, never as
//      "nothing taken" and never refunded on top; and a swap counts as bought only if the user's balance of the token
//      did not visibly fall short of the swap's minimum, read at the block before the swap and at the swap's own block.
//   0. before all of it, one run at a time per agent address (every grant of this agent shares its key and its nonces),
//      and no run while a transaction an earlier run sent has no known outcome: every transaction is kept in the state
//      directory before it is sent, and an earlier run's are read first (outside review, 08.12: a rerun after exit 6
//      could buy twice). An earlier swap that landed is that buy: a run for the same request is told so (exit 0,
//      `bought_earlier`), any other run stops (exit 8) until that request is run or the user passes --ack <hash>. USDC
//      left in the agent's address stops a run too.
//   P. the spending policy (policy.mjs, owner 08.12), after the earlier runs and before anything is read for this buy:
//      per buy, per rolling 24 hours (the agent's own record of its swaps), allowed and denied stocks. Over it: exit 1,
//      `policy_<rule>`, nothing taken. Above its approveAboveUsd, once the check has passed: a request for the user's
//      approval (exit 9, `approval_needed`, with an id) and nothing taken; a run with --approval <id> goes on only if the
//      user's wallet signed that very buy, and uses the approval up before the USDC is taken.
//
// ⚠ THE AGENT'S KEY IS ITS OWN, NOT THE USER'S. It is read from --key-file and never printed. It holds a little ETH for
//   gas, and the USDC of one buy for a few seconds.
// ⚠ THE TOKENS GO TO THE USER. The swap is built with the user's wallet as recipient, and the decoded swap data must say so.
// ⚠ THE LIMIT IS ON CHAIN. A spend permission caps each day and ends on its date; an allowance caps the total. The
//   agent's own checks come first, but the chain is what holds it.
//
// For the agent: one JSON line per step on stdout ({"event": ...}): `earlier`, `limit`, `prepared`, `approval_needed`,
// `approval_used`, `pulled`, `approved`, `bought`, `bought_earlier`, `refunded`, `stranded`, `stopped`. Exit: 0 bought (with --check: the check passed, nothing sent), 1 refused by a check, 2 bad input or grant, 3 something
// could not be read or sent (nothing taken), 4 the dry run could not confirm (nothing taken), 5 taken and given back,
// 6 the outcome is not known or the USDC is in the agent's address, 7 a basket partly bought (what was bought stays in
// the user's wallet, the rest was not bought; a leg whose outcome is not known keeps 6), 8 an earlier swap of this agent
// landed, or may have, for another request: nothing taken, and nothing is until it is answered for (never a retry),
// 9 the user's approval is needed (or not given yet, or ended): nothing taken; the user approves on the dashboard, then
// the same request runs with --approval <id>.
import fs from 'node:fs'
import os from 'node:os'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buyFlow, parseRequest, KYBER_ROUTER } from '../../../proofofstock-guard/examples/agent-buy.mjs'
import { DEFAULT_ENDPOINT, policyCheck, needsApproval as aboveThreshold, normalizePolicy } from '../../../proofofstock-guard/index.mjs'
import { loadPolicy, sentStore, approvalStore, checkApproval, grantId } from './policy.mjs'
import { isLoopbackRpc, forkKind } from './fork.mjs'
import { vetBuilt, decodeSwap, FRESH_MS, amountHint } from './buy.mjs'
import { signerFromFile, rpcClient, sendAndWait, ethCall, DEFAULT_RPC } from './chain.mjs'
import {
  readGrant, SPEND_PERMISSION_MANAGER as MANAGER, USDC_BASE, isValidData, isRevokedData, currentPeriodData, approveWithSignatureData,
  spendData, decodePeriod, decodeBool, decodeUint, usdcAllowanceData, balanceOfData, usdcTransferFromData, usdcTransferData, usdcApproveData,
} from './permission.mjs'

/** Where the agent's lock and its open transactions are kept, unless --state-dir says otherwise. */
export const DEFAULT_STATE_DIR = path.join(os.homedir(), '.buy-stock-token')
/** An earlier transaction the node does not know, whose nonce is still unused, is cancelled after this long. */
export const OPEN_FORGET_MS = 30 * 60_000
/** How long a partly bought basket is remembered: a rerun of it within this buys only the legs not bought yet. */
export const BASKET_KEEP_MS = 24 * 60 * 60_000

/**
 * The transactions this agent sent whose outcome is not known, kept in one file per agent address:
 * { format, open: [{ hash, nonce, at, what }] }. Written whole to a temporary file and renamed over, so a crash leaves
 * the old list or the new one. A file that cannot be read is an error: never an empty list.
 */
export function openStore (dir, address) {
  const file = path.join(dir, String(address).toLowerCase() + '.open.json')
  const read = () => {
    let text
    try { text = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return []; throw new Error('open_unreadable') }
    let j
    try { j = JSON.parse(text) } catch (_) { throw new Error('open_unreadable') }
    if (!j || j.format !== 'buy-stock-token-open/1' || !Array.isArray(j.open)) throw new Error('open_unreadable')
    return j.open.filter((e) => e && /^0x[0-9a-f]{64}$/.test(String(e.hash)))
  }
  const put = (f, obj) => {
    fs.mkdirSync(dir, { recursive: true })
    const tmp = f + '.' + process.pid + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 1) + '\n')
    fs.renameSync(tmp, f)
  }
  const write = (list) => put(file, { format: 'buy-stock-token-open/1', open: list })
  // Two more records beside it (outside audit, 08.12), each read as strictly: one that cannot be read is an error.
  const get = (f, format) => {
    let text
    try { text = fs.readFileSync(f, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw new Error('open_unreadable') }
    let j
    try { j = JSON.parse(text) } catch (_) { throw new Error('open_unreadable') }
    if (!j || j.format !== format) throw new Error('open_unreadable')
    return j
  }
  const drop = (f) => { try { fs.unlinkSync(f) } catch (e) { if (e.code !== 'ENOENT') throw e } }
  const isAddr = (a) => /^0x[0-9a-f]{40}$/.test(String(a))
  const lineOk = (b) => b && typeof b.key === 'string' && isAddr(b.account) && Array.isArray(b.bought) && Number.isFinite(Date.parse(b.at))
  // The baskets partly bought: a list (format 2), or the one line an earlier version kept (format 1).
  const readBaskets = () => {
    let text
    try { text = fs.readFileSync(basketFile, 'utf8') } catch (e) { if (e.code === 'ENOENT') return []; throw new Error('open_unreadable') }
    let j
    try { j = JSON.parse(text) } catch (_) { throw new Error('open_unreadable') }
    const list = j && j.format === 'buy-stock-token-basket/2' && Array.isArray(j.baskets) ? j.baskets : j && j.format === 'buy-stock-token-basket/1' ? [j] : null
    if (!list || !list.every(lineOk)) throw new Error('open_unreadable')
    return list.map((b) => ({ key: b.key, account: b.account, bought: b.bought.map(String), at: b.at }))
  }
  const fromFile = file.replace(/\.open\.json$/, '.from.json'), basketFile = file.replace(/\.open\.json$/, '.basket.json')
  return {
    file,
    list: read,
    add: (e) => write([...read().filter((x) => x.hash !== e.hash), { hash: e.hash, nonce: e.nonce == null ? null : String(e.nonce), at: new Date(e.at).toISOString(), what: e.what, ...(e.fee != null ? { fee: String(e.fee), tip: String(e.tip) } : {}), ...(e.ticker ? { ticker: String(e.ticker), usd: Number(e.usd) } : {}), ...(e.account ? { account: String(e.account).toLowerCase() } : {}) }]),
    remove: (hash) => write(read().filter((x) => x.hash !== hash)),
    // A swap whose outcome is now known to be landed (or whose nonce is used with no receipt found) stays in the record,
    // marked, until a run for the same request or the user's --ack lets it go (outside review, 08.12).
    mark: (hash, settled) => write(read().map((x) => (x.hash === hash ? { ...x, settled } : x))),
    // The wallet the USDC in the agent's address came from: written before a pull is sent, so a return can go only
    // there (outside audit, 08.12: with grants of two wallets, the USDC of one could be sent to the other).
    from: () => { const j = get(fromFile, 'buy-stock-token-from/1'); if (j && !isAddr(j.account)) throw new Error('open_unreadable'); return j ? j.account : null },
    setFrom: (account) => put(fromFile, { format: 'buy-stock-token-from/1', account: String(account).toLowerCase(), at: new Date().toISOString() }),
    clearFrom: () => drop(fromFile),
    // The legs of a basket bought so far, with the basket and the wallet they were for (outside audit, 08.12: a rerun
    // after exit 7 or 6 bought the bought legs again).
    // One line per basket and wallet (overnight audit, 09.12: one record per agent, and another basket's run wrote over
    // or let go of it, so a rerun of the first bought its bought legs again). Another basket's line is never touched.
    baskets: () => readBaskets(),
    basket: (key, account) => readBaskets().find((b) => b.key === String(key) && b.account === String(account).toLowerCase()) || null,
    setBasket: (b) => {
      const at = new Date(b.at).getTime(), key = String(b.key), account = String(b.account).toLowerCase()
      const line = { key, account, bought: b.bought.map(String), at: new Date(at).toISOString() }
      // Lines past their day go; the rest stay as they are.
      const rest = readBaskets().filter((x) => !(x.key === key && x.account === account) && at - Date.parse(x.at) <= BASKET_KEEP_MS)
      put(basketFile, { format: 'buy-stock-token-basket/2', baskets: [...rest, line] })
    },
    clearBasket: (key, account) => {
      const all = readBaskets(), rest = all.filter((x) => !(x.key === String(key) && x.account === String(account).toLowerCase()))
      if (rest.length === all.length) return
      if (rest.length) put(basketFile, { format: 'buy-stock-token-basket/2', baskets: rest })
      else drop(basketFile)
    },
  }
}

/**
 * Before a run sends anything: the outcome of every transaction an earlier run left open (outside review, 08.12).
 *  - A receipt settles it, and the event says which way. A swap that landed is the earlier run's buy: it stays in the
 *    record marked 'landed', with the stock and the dollars it was for (spendBuy decides what that means for this run).
 *  - A nonce the chain has used since, with no receipt for this hash, settles it too: another transaction took that
 *    nonce, so this one can never land. For a swap a receipt this node lacks cannot be told from that, so it stays
 *    marked 'unclear' instead.
 *  - One the node still holds, or a recent one with no answer, stops the run ('pending').
 *  - One older than forgetMs that the node does not know, at the agent's next nonce: a cancel is sent at that nonce (to
 *    the agent itself, nothing in it, at twice its fees) and waited for. Once the cancel lands the old one can never
 *    land ('cancelled'). Anything short of that: 'pending'. A nonce is never let go on one node's silence alone.
 *  - The same for one up to 3 past the next nonce, older than forgetMs, when the node holds nothing at the next nonce
 *    either: the gap is filled with cancels first (outside review, 08.12: a transaction dropped below it, never
 *    recorded, would otherwise hold it 'pending' for good).
 * Returns null to go on, { hash, why: 'pending' } that stops the run, or { why: 'settled', settled: [entries] } when
 * swaps of earlier runs are marked. Throws when the chain cannot be read.
 * What the agent may still hold after it (the USDC of a pull that landed, of a swap that reverted) spendBuy reads next.
 */
export async function settleEarlier ({ store, call, signer, send = sendAndWait, now = Date.now, out = () => {}, forgetMs = OPEN_FORGET_MS }) {
  const list = store.list()
  if (!list.length) return null
  const say = (e, outcome) => out({ event: 'earlier', what: e.what, hash: e.hash, outcome, explorer: explorer(e.hash) })
  const big = (x) => (/^\d+$/.test(String(x)) ? BigInt(x) : null)
  let used = null, fills = 0
  // A cancel at nonce n (to the agent itself, nothing in it, at twice e's fees), kept before it is sent. True once mined.
  const cancelAt = async (n, e) => {
    let c
    try {
      c = await send({
        call, signer, to: signer.address, data: '0x', nonce: n, minFee: (big(e.fee) || 0n) * 2n, minTip: (big(e.tip) || 0n) * 2n,
        onSent: (s) => store.add({ hash: s.hash, nonce: s.nonce, at: now(), what: 'cancel', fee: s.maxFeePerGas, tip: s.tip }),
      })
    } catch (_) { return false } // the cancel's own outcome not known: it is kept, and read next run
    store.remove(c.hash) // mined, whichever way: its nonce is used
    used = null
    return true
  }
  for (let i = 0; i < list.length; i++) {
    const e = list[i]
    if (e.settled) continue // a swap marked by an earlier run: spendBuy reads it
    const rc = await call('eth_getTransactionReceipt', [e.hash])
    if (rc && rc.status != null) {
      const landed = String(rc.status).toLowerCase() === '0x1'
      if (landed && e.what === 'swap') store.mark(e.hash, 'landed')
      else store.remove(e.hash)
      say(e, landed ? 'landed' : 'reverted')
      continue
    }
    const known = await call('eth_getTransactionByHash', [e.hash])
    if (known) return { hash: e.hash, why: 'pending' }
    const n = big(e.nonce)
    if (used == null) used = BigInt(await call('eth_getTransactionCount', [signer.address, 'latest']))
    if (n != null && used > n) {
      if (e.what === 'swap') store.mark(e.hash, 'unclear')
      else store.remove(e.hash)
      say(e, 'replaced')
      continue
    }
    const old = now() - Date.parse(e.at) > forgetMs
    if (n != null && old && n > used && n - used <= 3n) {
      // A gap below it: filled at the next nonce, only if the node holds nothing there, then this one is looked at again.
      const pending = BigInt(await call('eth_getTransactionCount', [signer.address, 'pending']))
      if (pending > used || ++fills > 3 || !(await cancelAt(used, e))) return { hash: e.hash, why: 'pending' }
      i--
      continue
    }
    if (n == null || n !== used || !old) return { hash: e.hash, why: 'pending' }
    if (!(await cancelAt(n, e))) return { hash: e.hash, why: 'pending' }
    store.remove(e.hash) // its nonce is used by the cancel, so it can never land
    say(e, 'cancelled')
  }
  const settled = store.list().filter((e) => e.settled)
  return settled.length ? { why: 'settled', settled } : null
}

/** Gas the whole buy may need, refund included: the agent must hold ETH for this much before it takes any USDC. */
export const GAS_RESERVE = 1_500_000n
const usd = (base) => Number(base) / 1e6
const explorer = (hash) => `https://basescan.org/tx/${hash}`

/** Set by spendBasket on its legs once the basket as a whole was approved: never by a caller (a symbol not exported). */
const BASKET_APPROVED = Symbol('basket_approved')

/**
 * One buy under a grant. Never throws; returns { code, outcome }.
 * @param {object} o
 * @param {string} o.request   "buy $5 of NVDA on Base"
 * @param {object} o.grant     the grant file's JSON
 * @param {object} o.signer    the agent's signer ({ address, sign }) from chain.mjs
 * @param {function} o.call    a JSON-RPC call (chain.mjs rpcClient)
 * @param {object} [o.open]    the agent's open transactions (openStore): read before anything is sent, added to when a
 *                             transaction's outcome is not known. The CLI and the dashboard always pass it
 * @param {object} [o.policy]  the spending policy (normalizePolicy's, or loadPolicy's), or null
 * @param {object} [o.sent]    the agent's record of its swaps (sentStore): the policy's day is counted from it, and each
 *                             swap is added before it is sent. A policy with no record is held as if the day were spent
 * @param {object} [o.approvals]  the agent's approvals (approvalStore), for a policy's approveAboveUsd
 * @param {string} [o.approval]   the id of an approval the user signed, from an earlier run's `approval_needed`
 * @param {function} [o.verifyCall] the JSON-RPC a smart wallet's approval (ERC-1271) is asked through. The CLI passes
 *                             Base's own public RPC, never the agent's --rpc: an RPC the agent chose could say yes for
 *                             the wallet. Defaults to `call` (the sandbox's fork, and tests)
 */
export async function spendBuy (o) {
  const { request, grant, signer, call, handed = null, maxPremium = 0.03, fetchImpl = globalThis.fetch, endpoint = DEFAULT_ENDPOINT, out = () => {}, now = Date.now, send = sendAndWait, checkOnly = false, need = null, buys = 1, open = null, ack = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sent = null, approvals = null, approval = null, verifyCall = call } = o
  let policy = null
  try { policy = o.policy == null ? null : normalizePolicy(o.policy) } catch (e) { out({ event: 'stopped', outcome: 'bad_policy', why: `The spending policy cannot be used (${e.message}). Nothing taken.` }); return { code: 2, outcome: 'bad_policy' } }
  const basketApproved = o[BASKET_APPROVED] === true
  // checkOnly: steps 1-3 and nothing sent (outcome 'checked'). need: the dollars the limit and the wallet must cover
  // (a basket's total, when its legs are checked); buys: how many buys the agent's gas must cover.
  const stop = (code, outcome, why) => { out({ event: 'stopped', outcome, why }); return { code, outcome } }
  const ask = parseRequest(request)
  if (!ask) return stop(2, 'bad_input', amountHint(request) || 'I read requests of the form \'buy $5 of NVDA on Base\'. Nothing taken.')
  if (ask.chain !== 'base') return stop(2, 'bad_input', 'The limit mode buys on Base only. Nothing taken.')
  let g
  try { g = readGrant(grant, { spender: signer.address, now: now() }) } catch (e) { return stop(2, String(e.message), `The grant cannot be used (${e.message}). Nothing taken.`) }
  if (need != null && !(typeof need === 'number' && Number.isFinite(need) && need > 0)) return stop(2, 'bad_input', 'A basket\'s total or size is off. Nothing taken.')
  const amount = BigInt(Math.round(ask.usd * 1e6))
  const needUsd = need == null ? ask.usd : need
  const needed = need == null ? amount : BigInt(Math.round(need * 1e6))
  if (!(needed >= amount) || !(Number.isInteger(buys) && buys >= 1 && buys <= 3)) return stop(2, 'bad_input', 'A basket\'s total or size is off. Nothing taken.')
  // 0. What an earlier run left open, before anything is read or sent (a check alone sends nothing and goes on).
  if (open && !checkOnly) {
    let earlier
    try { earlier = await settleEarlier({ store: open, call, signer, send, now, out }) } catch (e) {
      return stop(3, 'unavailable', e.message === 'open_unreadable' ? `The agent's record of its open transactions (${open.file}) cannot be read. Nothing taken: look at the agent's address on Basescan, then move that file aside.` : 'An earlier transaction of the agent could not be looked up on Base. Nothing taken.')
    }
    if (earlier && earlier.why === 'pending') return stop(3, 'earlier_pending', `An earlier transaction of the agent (${explorer(earlier.hash)}) has no outcome yet. Nothing taken: try again once it has one.`)
    // A swap of an earlier run that landed (or may have) stops every run until it is answered for, and never as exit 3,
    // which an agent may retry as passing (outside review, 08.12: a stop used up by another request, or by a retry, let
    // the same buy go through twice). A run for the very request it was (same stock, same dollars) is told that buy is
    // done; the user's --ack <hash>, once they have looked at it, lets it go; anything else stops with exit 8.
    let settled = earlier && earlier.why === 'settled' ? earlier.settled : []
    if (ack) {
      if (!settled.some((e) => e.hash === ack)) return stop(2, 'bad_input', `--ack ${ack} names no earlier swap the agent's record holds. Nothing taken.`)
      try { open.remove(ack) } catch (_) { return stop(3, 'unavailable', `The agent's record of its open transactions (${open.file}) cannot be written. Nothing taken.`) }
      settled = settled.filter((e) => e.hash !== ack)
    }
    // The same request is the same stock and dollars for the same wallet: a swap that went to another wallet is not this
    // one's buy (outside audit, 08.12). One kept with no wallet, by an older run, is never taken for this one.
    const same = settled.find((e) => e.settled === 'landed' && String(e.ticker || '').toUpperCase() === ask.ticker && Number(e.usd) === ask.usd && String(e.account || '') === String(g.account).toLowerCase())
    if (same) {
      try { open.remove(same.hash) } catch (_) {}
      out({ event: 'bought_earlier', symbol: ask.ticker, usd: ask.usd, to: g.account, hash: same.hash, explorer: explorer(same.hash) })
      return { code: 0, outcome: 'bought_earlier' }
    }
    if (settled.length) {
      const e = settled[0], what = (e.ticker ? `$${e.usd} of ${e.ticker}` : 'a buy') + (e.account ? ` to ${e.account}` : '')
      const why = e.settled === 'landed'
        ? `The swap of an earlier run (${what}) has landed (${explorer(e.hash)}): that buy is done. Nothing taken. Run that same request again, under the grant of the wallet it went to, to close it, or, once the user has seen it, run with --ack ${e.hash}.`
        : `The nonce of a swap of an earlier run (${what}, ${explorer(e.hash)}) is used, but its receipt was not found. Nothing taken: look at it on Basescan with the user, then run with --ack ${e.hash} (and buy again only if it did not land).`
      out({ event: 'stopped', outcome: e.settled === 'landed' ? 'earlier_landed' : 'earlier_unclear', why, hash: e.hash, explorer: explorer(e.hash), ...(e.ticker ? { ticker: e.ticker, usd: e.usd } : {}) })
      return { code: 8, outcome: e.settled === 'landed' ? 'earlier_landed' : 'earlier_unclear' }
    }
  }
  // The agent holds no USDC between runs: any it holds is a user's, from a run that did not finish (a pull that landed,
  // a swap or a refund that did not). Nothing more is taken until it is back (outside review, 08.12).
  if (!checkOnly) {
    let own = null
    try { own = decodeUint(await ethCall(call, USDC_BASE, balanceOfData(signer.address))) } catch (_) {}
    if (own == null) return stop(3, 'unavailable', 'The agent\'s own USDC could not be read on Base. Nothing taken.')
    // None held: the wallet an earlier pull came from is no longer owed anything.
    if (own === 0n && open && typeof open.clearFrom === 'function') { try { open.clearFrom() } catch (_) {} }
    if (own > 0n) return stop(3, 'agent_holds_usdc', `The agent's address (${signer.address}) holds $${usd(own)} of USDC from an earlier run. Nothing taken: send it back first (agent-wallet.mjs return, with that run's grant), then run again.`)
  }
  // P. The spending policy, before anything is read for this buy: per buy, per rolling day (from the agent's own record
  // of its swaps), the stocks allowed and denied. A record that cannot be read never counts as nothing spent.
  if (policy) {
    let spent = NaN
    try { spent = sent ? sent.spentSince(now()) : NaN } catch (_) { return stop(3, 'unavailable', `The agent's record of what it spent (${sent.file}) cannot be read, so the policy's daily limit cannot be held. Nothing taken.`) }
    const c = policyCheck(policy, { ticker: ask.ticker, usd: ask.usd, spentUsd: spent, totalUsd: need == null ? null : need })
    if (!c.ok) { out({ event: 'stopped', outcome: 'policy_' + c.rule, why: c.why + ' Nothing taken.', policy: policy }); return { code: 1, outcome: 'policy_' + c.rule } }
  }
  if (needed > g.cap) return stop(1, 'over_limit', `$${needUsd} is more than the limit of $${usd(g.cap)}${g.kind === 'spend_permission' ? ' a day' : ''}. Nothing taken.`)

  // 2. What the limit has left, the user's USDC and the agent's gas, all read on chain. Anything unread: no buy.
  let room, needsApproval = false
  try {
    if (g.kind === 'spend_permission') {
      const p = g.permission
      const valid = decodeBool(await ethCall(call, MANAGER, isValidData(p)))
      if (valid == null) throw new Error('rpc_bad_answer')
      if (!valid) {
        if (decodeBool(await ethCall(call, MANAGER, isRevokedData(p))) !== false) return stop(1, 'grant_revoked', 'The user revoked this limit (or it could not be read). Nothing taken.')
        // Not used yet: the manager must accept the signature, from this agent, before anything is taken.
        let accepted = null
        try { accepted = decodeBool(await ethCall(call, MANAGER, approveWithSignatureData(p, g.signature), signer.address)) } catch (e) { if (e.message !== 'reverted') throw e; accepted = false }
        if (accepted !== true) return stop(2, 'grant_not_accepted', 'The spend manager does not accept this grant\'s signature. Nothing taken.')
        needsApproval = true
      }
      const per = decodePeriod(await ethCall(call, MANAGER, currentPeriodData(p)))
      if (!per) throw new Error('rpc_bad_answer')
      room = g.cap - per.spend
    } else {
      const allowed = decodeUint(await ethCall(call, USDC_BASE, usdcAllowanceData(g.account, g.spender)))
      if (allowed == null) throw new Error('rpc_bad_answer')
      // Never more than the grant names, even if the wallet has a larger allowance to the agent on chain.
      room = allowed < g.cap ? allowed : g.cap
    }
    const balance = decodeUint(await ethCall(call, USDC_BASE, balanceOfData(g.account)))
    if (balance == null) throw new Error('rpc_bad_answer')
    out({ event: 'limit', kind: g.kind, left_usd: usd(room < 0n ? 0n : room), cap_usd: usd(g.cap), wallet: g.account })
    if (needed > room) return stop(1, 'over_limit', `$${needUsd} is more than the $${usd(room < 0n ? 0n : room)} the limit has left${g.kind === 'spend_permission' ? ' today' : ''}. Nothing taken.`)
    if (balance < needed) return stop(1, 'not_enough_usdc', `Your wallet holds less than $${needUsd} USDC. Nothing taken.`)
    const eth = BigInt(await call('eth_getBalance', [signer.address, 'latest']))
    const block = await call('eth_getBlockByNumber', ['latest', false])
    const fee = BigInt(block.baseFeePerGas) * 2n + 10n ** 6n
    if (eth < GAS_RESERVE * BigInt(buys) * fee) return stop(1, 'no_gas', `The agent's address ${signer.address} needs a little ETH on Base for gas first. Nothing taken.`)
  } catch (_) {
    return stop(3, 'unavailable', 'The limit, the wallet or the gas could not be read on Base, so nothing is taken.')
  }

  // 3. The check, and the swap built for the agent to send and to pay the tokens to the user's wallet.
  const steps = []
  const r = await buyFlow({ request, handed, from: signer.address, onBehalfOf: g.account, maxPremium, fetchImpl, endpoint, print: () => {}, onStep: (e) => steps.push(e) })
  const { ok, built, summary } = vetBuilt(r, steps, ask, { sender: signer.address.toLowerCase(), recipient: g.account, maxPremium })
  const checkedAt = now()
  const mustApprove = !basketApproved && aboveThreshold(policy, needUsd)
  out({ event: 'prepared', outcome: ok ? 'built' : (r.outcome === 'built' ? 'refused' : r.outcome), symbol: summary.symbol, address: summary.address, dry_run: summary.dry_run, min_tokens: summary.min_tokens, premium: summary.premium, ...(mustApprove ? { needs_approval: true } : {}) })
  if (!ok) {
    const why = summary.stopped || 'The check did not pass.'
    if (r.outcome === 'built') return stop(1, 'refused', why)
    return stop(r.code || 1, r.outcome, why + ' Nothing taken.')
  }
  if (checkOnly) return { code: 0, outcome: 'checked' } // the check passed; nothing was sent

  // A. Above the policy's threshold, the user's approval: asked for here (exit 9), or held to this very buy and used up
  // before any USDC is taken. A basket's legs come here approved as a whole (spendBasket).
  if (mustApprove) {
    const gate = await approvalGate({ approvals, approval, legs: [{ ticker: ask.ticker, usd: ask.usd }], g, signer, call: verifyCall, now, out, policy })
    if (gate) return gate
  }

  // 4. Take exactly the amount, approve exactly it to the router, swap. Each step waits for its receipt.
  // Each transaction is kept in the agent's record once it is signed and before it is sent, so a run killed while it
  // waits still leaves it for the next run to read first (outside review, 08.12); its receipt lets it go again. The swap
  // is let go only once it is seen bought or reverted. A record that cannot be written stops the step with nothing sent,
  // except a refund: that goes out anyway, and the next run reads the agent's USDC before it takes any.
  const forget = (hash) => { try { open.remove(hash) } catch (_) {} }
  const tx = async (to, data, what, extra = {}) => {
    const onSent = open || (sent && what === 'swap') ? (s) => {
      // A swap goes into the policy's record first, before it is sent: one that cannot be kept is not sent (its USDC goes
      // back), and is never left in the open record either, where it would hold the next run up as a swap in flight.
      if (sent && what === 'swap') sent.add({ hash: s.hash, usd: ask.usd, ticker: ask.ticker }, now())
      if (open) { try { open.add({ hash: s.hash, nonce: s.nonce, at: now(), what, fee: s.maxFeePerGas, tip: s.tip, ...extra }) } catch (e) { if (what !== 'refund') throw e } }
    } : null
    let r
    try { r = await send({ call, signer, to, data, onSent }) } catch (e) { return { ok: false, error: e.message, hash: e.hash || null } }
    if (open && what !== 'swap') forget(r.hash)
    return r
  }
  const notRecorded = open ? `the agent's record of its open transactions (${open.file}) cannot be written` : ''
  if (needsApproval) {
    const a = await tx(MANAGER, approveWithSignatureData(g.permission, g.signature), 'grant')
    if (!a.ok) return stop(3, 'grant_not_applied', `The grant could not be put on chain (${a.error === 'not_recorded' ? notRecorded : a.error || 'reverted'}). Nothing taken.`)
  }
  // Whose USDC the agent will hold, before it holds any: a return sends it only there (outside audit, 08.12).
  if (open && typeof open.setFrom === 'function') { try { open.setFrom(g.account) } catch (_) { return stop(3, 'not_taken', `The USDC could not be taken (${notRecorded}). Nothing taken.`) } }
  const pull = await tx(g.kind === 'spend_permission' ? MANAGER : USDC_BASE, g.kind === 'spend_permission' ? spendData(g.permission, amount) : usdcTransferFromData(g.account, signer.address, amount), 'pull')
  if (pull.hash && !pull.ok && pull.error) { out({ event: 'stranded', why: pull.error, hash: pull.hash, explorer: explorer(pull.hash), agent: signer.address }); return { code: 6, outcome: 'unknown' } }
  if (!pull.ok) return stop(3, 'not_taken', `The USDC could not be taken (${pull.error === 'not_recorded' ? notRecorded : pull.error || 'reverted'}). Nothing taken.`)
  out({ event: 'pulled', usd: ask.usd, hash: pull.hash, explorer: explorer(pull.hash) })

  // 5. From here the USDC is in the agent's address: anything short of a swap gives exactly it back.
  let approved = false
  const giveBack = async (why) => {
    const b = await tx(USDC_BASE, usdcTransferData(g.account, amount), 'refund')
    // The router's allowance from the agent goes back to 0, best effort and after the refund: the agent holds nothing
    // for it to take then, so a failure here costs nothing (outside review, 08.12). Only after a refund that landed: one
    // whose outcome is not known may still be waiting at its nonce, and this would take that nonce from it. Kept in the
    // record like every other (outside review, 08.12: one sent unrecorded and dropped left a gap no later run could see).
    if (approved && b.ok) await tx(USDC_BASE, usdcApproveData(KYBER_ROUTER, 0n), 'reset')
    if (b.ok) { out({ event: 'refunded', why, usd: ask.usd, hash: b.hash, explorer: explorer(b.hash) }); return { code: 5, outcome: 'refunded' } }
    out({ event: 'stranded', why, usd: ask.usd, agent: signer.address, ...(b.hash ? { hash: b.hash, explorer: explorer(b.hash) } : {}) })
    return { code: 6, outcome: 'stranded' }
  }
  if (now() - checkedAt > FRESH_MS) return giveBack('check_stale')
  const ap = await tx(USDC_BASE, usdcApproveData(KYBER_ROUTER, amount), 'approve')
  approved = ap.ok || Boolean(ap.hash && ap.error) // landed, or its outcome not known: a mined revert approved nothing
  if (!ap.ok) return giveBack(ap.error === 'not_mined' ? 'approve_not_mined' : 'approve_failed')
  out({ event: 'approved', hash: ap.hash, explorer: explorer(ap.hash) })
  if (now() - checkedAt > FRESH_MS) return giveBack('check_stale')
  // The user's balance of the token, at the block before the swap and at the swap's own block: a receipt from one node is
  // not taken as delivery alone, and a balance read at "latest" could be another block's, before or after (outside
  // review, 08.12). A node a block behind is asked again, briefly.
  const held = async (block) => {
    for (let i = 0; i < 3; i++) {
      try { const v = decodeUint(await ethCall(call, summary.address, balanceOfData(g.account), undefined, block)); if (v != null) return v } catch (_) {}
      if (i < 2) await sleep(1000)
    }
    return null
  }
  const sw = await tx(built.tx.to, built.tx.data, 'swap', { ticker: ask.ticker, usd: ask.usd, account: g.account }) // what it was for: a later run for the same buy is told it is done
  if (sw.hash && !sw.ok && sw.error) { out({ event: 'stranded', why: 'swap_' + sw.error, hash: sw.hash, explorer: explorer(sw.hash), agent: signer.address }); return { code: 6, outcome: 'unknown' } }
  if (!sw.ok) {
    if (sw.hash) { forget(sw.hash); if (sent) { try { sent.reverted(sw.hash, now()) } catch (_) {} } } // reverted: not counted
    return giveBack(sw.error === 'not_recorded' ? 'swap_not_recorded' : 'swap_failed')
  }
  const at = typeof sw.block === 'bigint' && sw.block > 0n ? sw.block : null
  const before = at == null ? null : await held(at - 1n)
  const after = at == null ? null : await held(at)
  const min = decodeSwap(built.tx.data).min
  if (before != null && after != null && after - before < min) {
    // The swap stays in the record: the next run reads its receipt again, and stops there if it landed after all.
    out({ event: 'stranded', why: 'tokens_not_seen', usd: ask.usd, hash: sw.hash, explorer: explorer(sw.hash), agent: signer.address })
    return { code: 6, outcome: 'unknown' }
  }
  if (open) forget(sw.hash)
  out({ event: 'bought', symbol: summary.symbol, usd: ask.usd, min_tokens: summary.min_tokens, to: g.account, confirmed: before != null && after != null, hash: sw.hash, explorer: explorer(sw.hash) })
  return { code: 0, outcome: 'bought' }
}

/**
 * The approval of a buy above the policy's threshold. Returns null to go on (the approval is used up by then), or the
 * run's result: 9 with a new request for approval (`approval_needed`, its id and the text the wallet will sign), or the
 * reason the one given does not hold. Nothing is ever taken here.
 */
async function approvalGate ({ approvals, approval, legs, g, signer, call, now, out, policy }) {
  const stop = (code, outcome, why, extra = {}) => { out({ event: 'stopped', outcome, why, ...extra }); return { code, outcome } }
  if (!approvals) return stop(9, 'approval_needed', `This buy is above the policy's $${policy.approveAboveUsd}, which needs the user's approval, and this run has nowhere to ask for it. Nothing taken.`)
  const total = Math.round(legs.reduce((t, l) => t + l.usd * 100, 0)) / 100
  const grant = grantId(g)
  if (approval == null) {
    let a
    try { a = approvals.ask({ legs, account: g.account, agent: signer.address, grant }) } catch (e) {
      return stop(3, e.message === 'approval_too_many' ? 'approval_too_many' : 'unavailable', e.message === 'approval_too_many' ? 'Too many approvals are waiting for the user already. Nothing taken: let the user answer those first.' : `The request for the user's approval cannot be written (${approvals.folder}). Nothing taken.`)
    }
    out({ event: 'approval_needed', id: a.id, usd: total, legs, wallet: g.account, expires: new Date(a.expires).toISOString(), threshold_usd: policy.approveAboveUsd, text: a.text,
      why: `$${total} is above the policy's $${policy.approveAboveUsd}: the user approves it on the dashboard, signing with their wallet. Nothing taken. Then run the same request with --approval ${a.id}, before ${new Date(a.expires).toISOString()}.` })
    return { code: 9, outcome: 'approval_needed' }
  }
  const c = await checkApproval({ store: approvals, id: approval, legs, account: g.account, agent: signer.address, grant, call, now })
  if (!c.ok) return stop(c.code, c.outcome, c.why, { id: approval })
  let used = false
  try { used = approvals.use(approval) } catch (_) { return stop(3, 'unavailable', `The approval ${approval} cannot be marked used, so it is not used. Nothing taken.`) }
  if (!used) return stop(2, 'approval_used', `The approval ${approval} was used already. Nothing taken: each approval buys once.`, { id: approval })
  out({ event: 'approval_used', id: approval, usd: total })
  return null
}

/**
 * A basket of 2 or 3 stocks in one request: "buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base". Each leg names its own
 * dollars (at least $1), each ticker once. Null for anything else; a single stock is parseRequest's.
 */
export function parseBasket (text) {
  const s = String(text || '')
  if (s.length > 200) return null // the longest basket is under 100 characters; and no regex runs on a long string
  const m = /^\s*buy\s+(.+?)(?:\s+on\s+(base))?\s*$/i.exec(s)
  if (!m || /\s+on\s+\S+\s*$/i.test(m[1])) return null // "on" anything but Base: not a basket this skill buys
  const parts = m[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+/i)
  if (parts.length < 2 || parts.length > 3) return null
  const legs = []
  for (const part of parts) {
    const l = /^\$\s*(\d{1,6}(?:\.\d{1,2})?)\s+(of\s+)?\$?([A-Za-z][A-Za-z0-9.]{0,9})$/.exec(part)
    if (!l || !(Number(l[1]) >= 1)) return null
    // The word "of" is never a stock: "$3 of" alone, "$3 of ON Base" (read as "of" on Base) and "$5 ofNVDA" are refused.
    // A ticker that starts with OF is taken in capitals (OFG) or after the word "of" ("$3 of ofg").
    if (/^of$/i.test(l[3]) || (!l[2] && /^of/i.test(l[3]) && !/^OF/.test(l[3]))) return null
    const ticker = l[3].toUpperCase()
    if (legs.some((x) => x.ticker === ticker)) return null
    legs.push({ usd: Number(l[1]), ticker, request: `buy $${l[1]} of ${ticker} on Base` })
  }
  const total = Math.round(legs.reduce((t, x) => t + x.usd * 100, 0)) / 100
  return { legs, total }
}

/**
 * A basket under one grant. Never throws; returns { code, outcome, bought }.
 *   1. Every leg is checked first, nothing sent: the whole check and dry run of each (spendBuy's checkOnly), with the
 *      limit, the wallet's USDC and the agent's gas held to the basket's total. One leg that does not pass: no leg is
 *      bought, nothing is taken.
 *   2. Then each leg is bought in turn (spendBuy, checked again just before its USDC is taken). A leg that does not end
 *      bought stops the rest: what was bought stays bought, and the agent says which legs those are. Nothing is sold.
 * Exit code 7 when some legs were bought and the rest not (6 if the leg that stopped it has an unknown outcome).
 * Each event carries `leg` (0, 1, 2) and `ticker`; the basket's own are `basket`, `basket_checked`, `basket_stopped`,
 * `basket_bought`. checkOnly: step 1 only (outcome 'checked').
 * With the agent's record (open), the legs bought are kept with the basket and the wallet (outside audit, 08.12): a
 * rerun of the same basket for the same wallet within BASKET_KEEP_MS checks and buys only the legs not bought yet
 * (`basket_bought_earlier` names the others). A leg bought whose record cannot be written stops the rest.
 */
export async function spendBasket ({ request, grant, signer, call, maxPremium = 0.03, fetchImpl = globalThis.fetch, endpoint = DEFAULT_ENDPOINT, out = () => {}, now = Date.now, send = sendAndWait, checkOnly = false, spend = spendBuy, open = null, ack = null, policy: policyIn = null, sent = null, approvals = null, approval = null, verifyCall = call }) {
  let policy = null
  try { policy = policyIn == null ? null : normalizePolicy(policyIn) } catch (e) { out({ event: 'stopped', outcome: 'bad_policy', why: `The spending policy cannot be used (${e.message}). Nothing taken.` }); return { code: 2, outcome: 'bad_policy', bought: 0 } }
  const b = parseBasket(request)
  if (!b) { out({ event: 'stopped', outcome: 'bad_input', why: 'I read baskets of the form "buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base": 2 or 3 stocks, $1 or more each. Nothing taken.' }); return { code: 2, outcome: 'bad_input', bought: 0 } }
  out({ event: 'basket', legs: b.legs.map((l) => ({ ticker: l.ticker, usd: l.usd })), total_usd: b.total, check_only: Boolean(checkOnly) })
  const key = b.legs.map((l) => `$${l.usd} of ${l.ticker}`).join(', ')
  // The wallet the grant names (an allowance names it, a spend permission names it in its permission).
  const account = String((grant && (grant.account || (grant.permission && grant.permission.account))) || '').toLowerCase()
  const recordable = Boolean(open && typeof open.basket === 'function' && /^0x[0-9a-f]{40}$/.test(account))
  let kept = null
  if (recordable) {
    try { kept = open.basket(key, account) } catch (_) {
      out({ event: 'stopped', outcome: 'unavailable', why: `The agent's record of its baskets, beside ${open.file}, cannot be read. Nothing taken: look at the agent's address on Basescan, then move that file aside.` })
      return { code: 3, outcome: 'unavailable', bought: 0 }
    }
    if (kept && (kept.key !== key || kept.account !== account || !(now() - Date.parse(kept.at) <= BASKET_KEEP_MS))) kept = null
  }
  const had = kept ? b.legs.filter((l) => kept.bought.includes(l.ticker)).map((l) => l.ticker) : []
  if (had.length) out({ event: 'basket_bought_earlier', tickers: had, why: `${had.join(', ')}: bought by an earlier run of this basket, not bought again.` })
  const legs = b.legs.map((l, i) => ({ ...l, i })).filter((l) => !had.includes(l.ticker))
  if (!legs.length) {
    try { open.clearBasket(key, account) } catch (_) {}
    out({ event: 'basket_bought', tickers: had, total_usd: b.total })
    return { code: 0, outcome: 'bought_earlier', bought: 0 }
  }
  const total = Math.round(legs.reduce((t, x) => t + x.usd * 100, 0)) / 100
  const common = { grant, signer, call, maxPremium, fetchImpl, endpoint, now, send, open, policy, sent, verifyCall }
  const tag = (i) => (e) => out({ ...e, leg: i, ticker: b.legs[i].ticker })
  for (const { i } of legs) {
    let r
    try { r = await spend({ ...common, request: b.legs[i].request, checkOnly: true, need: total, buys: legs.length, out: tag(i) }) } catch (_) { r = { code: 3, outcome: 'unavailable' } }
    if (r.outcome !== 'checked') {
      out({ event: 'basket_stopped', at: i, ticker: b.legs[i].ticker, outcome: r.outcome, bought: 0, why: `${b.legs[i].ticker} did not pass, so no stock of the basket is bought. Nothing taken.` })
      return { code: r.code || 1, outcome: r.outcome, bought: 0 }
    }
  }
  out({ event: 'basket_checked', total_usd: total, ...(aboveThreshold(policy, total) ? { needs_approval: true } : {}) })
  if (checkOnly) return { code: 0, outcome: 'checked', bought: 0 }
  // The basket is approved as one (the total of the legs this run buys, each of them named), once every leg passed; the
  // legs then need none of their own. A rerun that buys only the legs left asks for those. The grant is read here as
  // spendBuy reads it: a grant it refuses was refused in the check above.
  if (aboveThreshold(policy, total)) {
    let g
    try { g = readGrant(grant, { spender: signer.address, now: now() }) } catch (e) { out({ event: 'stopped', outcome: String(e.message), why: `The grant cannot be used (${e.message}). Nothing taken.` }); return { code: 2, outcome: String(e.message), bought: 0 } }
    const gate = await approvalGate({ approvals, approval, legs: legs.map((l) => ({ ticker: l.ticker, usd: l.usd })), g, signer, call: verifyCall, now, out, policy })
    if (gate) return { ...gate, bought: 0 }
  }
  common[BASKET_APPROVED] = true // the policy's threshold is the basket's: its legs are not asked again
  // The basket's line is written before its first leg is bought: a record that cannot be written stops it with nothing
  // bought, so a rerun can always tell what this run bought (overnight audit, 09.12).
  if (recordable) {
    try { open.setBasket({ key, account, bought: had, at: now() }) } catch (_) {
      out({ event: 'stopped', outcome: 'unavailable', why: `The agent's record of its baskets, beside ${open.file}, cannot be written, so a rerun could not tell what this one bought. Nothing taken.` })
      return { code: 3, outcome: 'unavailable', bought: 0 }
    }
  }
  const bought = []
  for (let n = 0; n < legs.length; n++) {
    const i = legs[n].i
    let r
    try { r = await spend({ ...common, request: b.legs[i].request, out: tag(i), ...(n === 0 && ack ? { ack } : {}) }) } catch (_) { r = { code: 6, outcome: 'unknown' } }
    if (r.outcome !== 'bought' && r.outcome !== 'bought_earlier') { // bought_earlier: this leg landed in an earlier run
      // A leg whose outcome is not known (stranded, tokens not seen) may have been bought: never "not bought" for it.
      const unsure = r.outcome === 'unknown' || r.outcome === 'stranded'
      const leg = b.legs[i].ticker, after = legs.slice(n + 1).map((l) => l.ticker)
      const had = bought.length ? `Bought ${bought.join(', ')}. ` : ''
      const it = unsure ? `${leg}: the outcome is not known, look at the agent's address on Basescan before trying again.` : `${leg} was not bought (${r.outcome}).`
      const rest = after.length ? ` ${after.join(', ')} not bought.` : ''
      out({ event: 'basket_stopped', at: i, ticker: leg, outcome: r.outcome, bought: bought.length, unsure, why: `${had}${it}${rest}${bought.length ? ' What was bought stays in your wallet.' : ''}` })
      // A leg whose outcome is not known: 6, look before trying again. Otherwise partly bought has its own exit code (7),
      // never the failed leg's: 5 or 1 would read as "nothing bought".
      const code = unsure ? 6 : bought.length ? 7 : (r.code || 1)
      return { code, outcome: bought.length ? 'partly_bought' : r.outcome, bought: bought.length }
    }
    bought.push(b.legs[i].ticker)
    if (recordable && n < legs.length - 1) {
      try { open.setBasket({ key, account, bought: [...had, ...bought], at: now() }) } catch (_) {
        const rest = legs.slice(n + 1).map((l) => l.ticker)
        out({ event: 'basket_stopped', at: i, ticker: b.legs[i].ticker, outcome: 'not_recorded', bought: bought.length, unsure: false, why: `Bought ${bought.join(', ')}. The agent's record of this basket cannot be written, so ${rest.join(', ')} not bought: a rerun could not tell what was bought. What was bought stays in your wallet.` })
        return { code: 7, outcome: 'partly_bought', bought: bought.length }
      }
    }
  }
  if (recordable) { try { open.clearBasket(key, account) } catch (_) {} }
  out({ event: 'basket_bought', tickers: [...had, ...bought], total_usd: b.total })
  return { code: 0, outcome: 'bought', bought: bought.length }
}

/**
 * A lock file, taken exclusively. It holds a random id of its own and is touched every minute while the run lasts, so a
 * long run keeps it; one untouched for ten minutes counts as left over. A left-over lock is broken by one run only: it
 * takes `<lock>.break` first and looks again under it, so two runs that both found it stale never both take the lock
 * (outside review, 08.12: the stat and the remove were two steps, and a second run could remove the first's new lock).
 * Unlocking removes the file only if it still holds this id: never another run's lock. Accepted: a `.break` left by a
 * breaker that died, met by two runs within the same moment, can still let both through; that needs a crash and a race
 * together. A lock that cannot be written for any reason but another run's lock throws 'lock_unwritable', never "busy".
 */
export function lockFile (lock, { staleMs = 10 * 60_000, beatMs = 60_000, beforeRecheck = null } = {}) {
  const id = process.pid + '-' + crypto.randomBytes(8).toString('hex')
  const stale = (f, ms) => { try { return Date.now() - fs.statSync(f).mtimeMs > ms } catch (_) { return false } }
  if (stale(lock, staleMs)) {
    const brk = lock + '.break'
    if (stale(brk, 60_000)) { try { fs.rmSync(brk, { force: true }) } catch (_) {} } // a breaker that died on the way
    let mine = false
    try { fs.writeFileSync(brk, id, { flag: 'wx' }); mine = true } catch (_) {}
    if (!mine) return null // another run is breaking it: that run takes it
    if (beforeRecheck) beforeRecheck() // a test's stand-in for another run that took the lock between the two looks
    try { if (stale(lock, staleMs)) fs.rmSync(lock, { force: true }) } catch (_) {} finally { try { fs.rmSync(brk, { force: true }) } catch (_) {} }
  }
  try { fs.mkdirSync(path.dirname(lock), { recursive: true }) } catch (_) {}
  try { fs.writeFileSync(lock, id, { flag: 'wx' }) } catch (e) {
    if (e && e.code === 'EEXIST') return null
    let there = false
    try { there = fs.existsSync(lock) } catch (_) {}
    if (there) return null // Windows: a lock being removed by its run answers EPERM
    throw new Error('lock_unwritable')
  }
  const mine = () => { try { return fs.readFileSync(lock, 'utf8') === id } catch (_) { return false } }
  const beat = setInterval(() => { try { if (mine()) { const t = new Date(); fs.utimesSync(lock, t, t) } } catch (_) {} }, beatMs)
  if (beat.unref) beat.unref()
  let open = true
  return () => {
    if (!open) return
    open = false
    clearInterval(beat)
    try { if (mine()) fs.rmSync(lock, { force: true }) } catch (_) {}
  }
}

/** One buy at a time per grant: `<grant file>.lock`. */
export const lockGrant = (file, o) => lockFile(file + '.lock', o)

/**
 * One run at a time per agent address, whatever the grant: every grant of an agent shares its key, so its nonces and its
 * USDC (outside review, 08.12). `<state dir>/<address>.lock`. A buy, a revoke and a return all take it, before the grant's.
 */
export const lockAgent = (dir, address, o) => lockFile(path.join(dir, String(address).toLowerCase() + '.lock'), o)

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
// Exit codes go out through process.exitCode, never process.exit(): on Windows process.exit() right after a fetch can
// crash Node with 0xC0000409 (see the command line of agent-wallet.mjs).
/** @param {string[]} args @returns {Promise<number>} the exit code */
async function cli (args) {
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] ?? '' : null }
  const checkOnly = args.includes('--check'); if (checkOnly) args.splice(args.indexOf('--check'), 1)
  const sandbox = args.includes('--sandbox'); if (sandbox) args.splice(args.indexOf('--sandbox'), 1)
  const grantFile = opt('--grant'), keyFile = opt('--key-file'), handed = opt('--handed'), mp = opt('--max-premium'), rpc = opt('--rpc') || process.env.BASE_RPC_URL || DEFAULT_RPC
  const stateArg = opt('--state-dir')
  const ack = opt('--ack')
  // The policy: policy.json beside the grant, made stricter by --policy <file> and --approve-above <usd>; a flag never
  // loosens it. --approval <id>: the id of an approval the user gave on the dashboard (its signature is what counts).
  const policyArg = opt('--policy'), approveAbove = opt('--approve-above'), approvalArg = opt('--approval')
  const maxPremium = mp == null ? 0.03 : Number(mp)
  const request = args[0]
  // The sandbox's events say so, and carry no Basescan link: its transactions are the fork's, not Base's.
  const print = sandbox ? (e) => console.log(JSON.stringify({ ...e, sandbox: true, ...(e.explorer ? { explorer: null } : {}) })) : (e) => console.log(JSON.stringify(e))
  const basket = parseBasket(request)
  // A real run talks to Base over https only; a sandbox run to a fork on this machine only.
  const rpcOk = sandbox ? isLoopbackRpc(rpc) : /^https:\/\//.test(rpc)
  if (!basket && amountHint(request)) { print({ event: 'stopped', outcome: 'bad_input', why: amountHint(request) }); return 2 }
  if ((!parseRequest(request) && !basket) || (basket && handed != null) || !grantFile || !keyFile || !(maxPremium > 0 && maxPremium <= 0.1) || (handed != null && !/^0x[0-9a-fA-F]{40}$/.test(handed)) || !rpcOk || (ack != null && (!/^0x[0-9a-fA-F]{64}$/.test(ack) || checkOnly)) ||
    (approveAbove != null && !(/^\d{1,9}(\.\d{1,2})?$/.test(approveAbove))) || (approvalArg != null && (!/^[0-9a-f]{32}$/.test(approvalArg) || checkOnly)) || policyArg === '') {
    console.error('usage: node spend.mjs \'buy $5 of NVDA on Base\' | \'buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base\' --grant grant.json --key-file agent.key [--check] [--handed 0x...] [--max-premium 0.03] [--rpc https://...] [--state-dir <dir>] [--ack <hash of an earlier swap>] [--policy <file>] [--approve-above <usd>] [--approval <id>] [--sandbox (with --rpc http://127.0.0.1:<port>)]')
    return 2
  }
  let signer, grant
  try { signer = signerFromFile(keyFile) } catch (e) { print({ event: 'stopped', outcome: 'bad_key', why: `The agent's key file cannot be used (${e.message}).` }); return 2 }
  try { grant = JSON.parse(fs.readFileSync(grantFile, 'utf8')) } catch (_) { print({ event: 'stopped', outcome: 'bad_grant', why: 'The grant file cannot be read.' }); return 2 }
  // A sandbox grant is never run against Base, and a sandbox run is never anything but a local fork.
  // A sandbox run takes only what sandbox.mjs made: a sandbox grant, and the grant and the key each in a folder marked
  // by its sandbox.json. A real agent's key or grant pointed at a fork is refused, so nothing real is ever signed there.
  const marked = (file) => { try { return fs.existsSync(path.join(path.dirname(path.resolve(file)), 'sandbox.json')) } catch (_) { return false } }
  if (sandbox && !(grant && grant.sandbox === true && marked(grantFile) && marked(keyFile))) { print({ event: 'stopped', outcome: 'not_a_sandbox_grant', why: '--sandbox runs only a grant and a key that sandbox.mjs made (a folder with its sandbox.json). Nothing sent.' }); return 2 }
  if (grant && grant.sandbox === true && !sandbox) { print({ event: 'stopped', outcome: 'sandbox_grant', why: 'This grant was made by sandbox.mjs for a local fork: run it with --sandbox and the fork\'s --rpc. Nothing taken.' }); return 2 }
  if (sandbox) {
    try { await forkKind(rpcClient(rpc)) } catch (e) { print({ event: 'stopped', outcome: e.message, why: e.message === 'rpc_unavailable' ? `Nothing answers at ${rpc}: start the fork (anvil --fork-url https://mainnet.base.org). Nothing sent.` : `${rpc} is not a local development fork of Base (${e.message}). Nothing sent.` }); return e.message === 'rpc_unavailable' ? 3 : 2 }
  }
  const stateDir = stateArg || (sandbox ? path.join(path.dirname(path.resolve(grantFile)), 'state') : DEFAULT_STATE_DIR)
  // The policy's folders: the user's own (~/.buy-stock-token, where the dashboard keeps it; no flag moves it) and the
  // grant's, the strictest of the two. A sandbox has only its own folder's.
  const policyDirs = sandbox ? [path.dirname(path.resolve(grantFile))] : [DEFAULT_STATE_DIR, path.dirname(path.resolve(grantFile))]
  let policy = null
  try {
    let extra = null
    if (policyArg != null) extra = JSON.parse(fs.readFileSync(policyArg, 'utf8'))
    if (approveAbove != null) extra = extra ? { ...extra, approveAboveUsd: Math.min(Number(approveAbove), extra.approveAboveUsd ?? Infinity) } : { maxPerBuyUsd: 1e9, maxPerDayUsd: 1e9, approveAboveUsd: Number(approveAbove) }
    policy = loadPolicy(policyDirs, extra)
  } catch (e) { print({ event: 'stopped', outcome: 'bad_policy', why: `The spending policy cannot be used (${/^policy_/.test(e.message) ? e.message : 'policy_unreadable'}). Nothing taken.` }); return 2 }
  // Under a policy the day is counted from the record in the user's own folder; another --state-dir would start a new
  // day with nothing spent, so it is refused while a policy is in force.
  if (policy && !sandbox && stateArg != null && path.resolve(stateArg) !== path.resolve(DEFAULT_STATE_DIR)) { print({ event: 'stopped', outcome: 'policy_state_dir', why: `A spending policy is in force, and its day is counted in ${DEFAULT_STATE_DIR}: --state-dir cannot move it. Nothing taken.` }); return 2 }
  const unwritable = (where) => { print({ event: 'stopped', outcome: 'state_unwritable', why: `${where} cannot be written, for the run's lock. Nothing taken.` }); return 3 }
  let unlockAgent, unlock
  try { unlockAgent = lockAgent(stateDir, signer.address) } catch (_) { return unwritable(`The state folder (${stateDir}; --state-dir for another)`) }
  if (!unlockAgent) { print({ event: 'stopped', outcome: 'busy', why: 'Another run of this agent (a buy, a revoke or a return) is going on. Nothing taken.' }); return 3 }
  try { unlock = lockGrant(grantFile) } catch (_) { unlockAgent(); return unwritable('The grant file\'s folder') }
  if (!unlock) { unlockAgent(); print({ event: 'stopped', outcome: 'busy', why: 'Another buy under this grant is running. Nothing taken.' }); return 3 }
  const open = openStore(stateDir, signer.address)
  const kept = { policy, sent: sentStore(stateDir, signer.address), approvals: approvalStore(stateDir, signer.address), approval: approvalArg,
    // A smart wallet's approval is asked of Base's own RPC, never of the --rpc the agent chose; a sandbox's, of its fork.
    verifyCall: sandbox ? rpcClient(rpc) : rpcClient(DEFAULT_RPC) }
  let r
  try {
    r = basket
      ? await spendBasket({ request, grant, signer, call: rpcClient(rpc), maxPremium, checkOnly, out: print, open, ack: ack && ack.toLowerCase(), ...kept })
      : await spendBuy({ request, grant, signer, call: rpcClient(rpc), handed, maxPremium, checkOnly, out: print, open, ack: ack && ack.toLowerCase(), ...kept })
  } finally { unlock(); unlockAgent() }
  return r.code
}
if (isMain) process.exitCode = await cli(process.argv.slice(2))
