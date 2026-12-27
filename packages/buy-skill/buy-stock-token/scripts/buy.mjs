// packages/buy-skill/buy-stock-token/scripts/buy.mjs: a stock-token buy that the user signs in their own browser wallet.
//
//   node buy.mjs 'buy $20 of NVDA on Base' [--handed 0x...] [--max-premium 0.03]
//
// It prints one line, `open http://127.0.0.1:<port>/<token>/`, and waits. The page there connects the wallet extension of
// the browser it is opened in (MetaMask, Coinbase Wallet, Rabby: anything that gives window.ethereum), and asks this
// server to run the whole check for that wallet: the issuer's own contract, the passport, simulate_buy's quote held to
// the issuer's reference, a dry run of the swap from that wallet, and only then the unsigned swap (examples/agent-buy.mjs
// in @proofofstock/guard, step for step). The page shows what the wallet will be asked, and the person signs there: an
// approve of exactly the amount, then the swap.
//
// ⚠ IT NEVER SIGNS AND NEVER SENDS. There is no key here and no way to give it one. Every transaction is sent by the
//   wallet, after the person confirms it in the wallet's own window.
// ⚠ IT FAILS CLOSED. Anything the check could not read, a refusal, a dry run that could not confirm the swap: no
//   transaction is handed to the page at all.
// ⚠ A PREPARED SWAP IS SHORT-LIVED. The page may send it within FRESH_MS of the check; after that it asks for a fresh
//   check and the person confirms again.
// ⚠ ONLY THE PAGE IT SERVED. It listens on the loopback, on a random port, under a random path; a request with another
//   Host (DNS rebinding) or another Origin (another site in the same browser) is refused.
//
// For the agent: each step is one JSON line on stdout ({"event": ...}): `listening`, `prepared`, `approve_sent`,
// `swap_sent`, `swap_confirmed`, `swap_reverted`, `swap_unknown`, `rejected`, `failed`, `closed`. `swap_sent` is not a purchase yet:
// only `swap_confirmed` is. No wallet balance and no key ever appears in them; the wallet address does, as the person's
// own.
// ⚠ ONE SWAP AT A TIME. The page asks this server before it asks the wallet for a swap (swap_start), and from then on
//   the swap is open: no new check and no second swap_start until its outcome is known, confirmed or reverted on chain.
//   A swap not seen on chain in time, or a wallet that errs after it was asked, may still be included: it stays open,
//   and the server does not close for idleness while it is (until the page's watch is over; then `closed` names it).
//   One run of the script knows only its own swaps: SKILL.md tells the agent not to start another run meanwhile
//   (outside review, 06.12).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buyFlow, parseRequest, KYBER_ROUTER, USDC_BASE, BASE_CHAIN_ID, SLIPPAGE_BPS } from '../../../proofofstock-guard/examples/agent-buy.mjs'
import { DEFAULT_ENDPOINT } from '../../../proofofstock-guard/index.mjs'
import { localPage, IDLE_MS } from './local-page.mjs'

/** How long a prepared swap may be sent after its check. A quote is good for about this long, not more. */
export const FRESH_MS = 60_000
export { IDLE_MS }
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const HASH = /^0x[0-9a-fA-F]{64}$/
const EVENTS = new Set(['approve_sent', 'swap_sent', 'swap_confirmed', 'swap_reverted', 'swap_unknown', 'rejected', 'failed'])
/** How long the page waits for a receipt before it says "not seen yet" (and keeps watching). */
export const RECEIPT_WAIT_MS = 180_000
/** How long the page keeps watching a swap it could not see, before it leaves it to the person and Basescan. */
export const WATCH_MS = 30 * 60_000

/**
 * An ERC-20 approve(spender, amount), read from its calldata: exactly the selector and two words, the spender an address.
 * Null for anything else (outside review, 06.12: the approve's spender and amount were only built right, never read).
 */
export function decodeApprove (data) {
  const hex = String(data || '').toLowerCase()
  if (!/^0x095ea7b3[0-9a-f]{128}$/.test(hex)) return null
  const spender = hex.slice(10, 74), amount = hex.slice(74)
  if (!/^0{24}/.test(spender)) return null
  return { spender: '0x' + spender.slice(24), amount: BigInt('0x' + amount) }
}
/** A transaction that moves no ETH and names Base. */
const onBaseNoValue = (t) => t != null && (String(t.value) === '0' || String(t.value).toLowerCase() === '0x0') && Number(t.chainId) === BASE_CHAIN_ID

/**
 * KyberSwap's executor, the contract live builds name as `callTarget` (swap) or `caller` (swapSimpleMode); the same
 * address on every chain (docs.kyberswap.com, aggregator contracts; a live Base build of 08.12 named it). The router does
 * not check it in swap() or swapSimpleMode() (only swapGeneric has a whitelist), so this skill does.
 */
export const KYBER_EXECUTOR = '0x8f10b468b06c6fd214b65f87778827f7d113f996'
/**
 * The router's flags (MetaAggregationRouterV2, verified source on Sourcify): _PARTIAL_FILL 0x01, _REQUIRES_EXTRA_ETH
 * 0x02, _SHOULD_CLAIM 0x04, _BURN_FROM_* 0x08/0x10, _SIMPLE_SWAP 0x20, _FEE_ON_DST 0x40, _FEE_IN_BPS 0x80, _APPROVE_FUND
 * 0x100. Live builds carry 0x200, a bit the router never reads. Only these two bits are accepted: _SIMPLE_SWAP changes the
 * path, not what is guaranteed; every other bit is refused, partial fill above all (it lets the router spend part of the
 * USDC and return proportionally less, the rest left in the sender's address).
 */
export const SWAP_FLAGS_OK = 0x200n | 0x20n
/** More entries than this in one of the description's arrays: not a build this skill reads. */
const MAX_ARRAY = 16
const NO_ADDRESS = '0x' + '0'.repeat(40)

/**
 * What the aggregator's swap data says it will do, read from the calldata itself (KyberSwap's MetaAggregationRouterV2:
 * `swap` 0xe21fd0e9, and `swapSimpleMode` 0x8af033fb, whose SwapDescriptionV2 is the same): the token paid, the token
 * bought, who receives it, the amount paid and the least it must return (words 0, 1, 6, 7, 8), and everything else that
 * decides where the USDC goes (outside review, 08.12): the executor called, the flags (word 9), who the USDC is sent to
 * (srcReceivers/srcAmounts, words 2 and 3), the fees (feeReceivers/feeAmounts, words 4 and 5) and the permit (word 10).
 * Null for anything else or anything that does not fit.
 */
export function decodeSwap (data) {
  const hex = String(data || '')
  if (!/^0x[0-9a-f]*$/i.test(hex) || (hex.length - 2) % 2) return null
  const bytes = (hex.length - 2) / 2
  const word = (at) => (Number.isSafeInteger(at) && at >= 0 && at + 32 <= bytes ? hex.slice(2 + at * 2, 2 + at * 2 + 64) : null)
  const num = (at) => { const w = word(at); return w == null ? null : BigInt('0x' + w) }
  const offset = (at) => { const n = num(at); return n != null && n < BigInt(bytes) ? Number(n) : null }
  const addr = (at) => { const w = word(at); return w != null && /^0{24}/.test(w) ? '0x' + w.slice(24).toLowerCase() : null }
  const sel = hex.slice(0, 10).toLowerCase()
  let desc = null, target = null, approveTarget = null, simple = false, client = null
  if (sel === '0xe21fd0e9') {
    // swap(SwapExecutionParams): one tuple; its head is callTarget, approveTarget, targetData, desc, clientData.
    const t = offset(4), d = t == null ? null : offset(4 + t + 96), c = t == null ? null : offset(4 + t + 128)
    desc = t == null || d == null ? null : 4 + t + d
    target = t == null ? null : addr(4 + t)
    // The second field (outside audit, 08.12): a contract the router approves the USDC to before the call. Read, so it
    // can be held to nothing or the executor (swapShapeOk).
    approveTarget = t == null ? null : addr(4 + t + 32)
    client = c == null ? null : 4 + t + c
  } else if (sel === '0x8af033fb') {
    // swapSimpleMode(address caller, SwapDescriptionV2 desc, bytes executorData, bytes clientData)
    const d = offset(4 + 32), c = offset(4 + 96)
    desc = d == null ? null : 4 + d
    target = addr(4)
    approveTarget = NO_ADDRESS // swapSimpleMode has none
    simple = true
    client = c == null ? null : 4 + c
  }
  if (desc == null) return null
  // A dynamic array of the description: its offset is relative to the description's start.
  const list = (at, read) => {
    const o = offset(at)
    if (o == null) return null
    const n = num(desc + o)
    if (n == null || n > BigInt(MAX_ARRAY)) return null
    const out = []
    for (let i = 0; i < Number(n); i++) { const v = read(desc + o + 32 + i * 32); if (v == null) return null; out.push(v) }
    return out
  }
  const permitAt = offset(desc + 320)
  const out = {
    src: addr(desc), dst: addr(desc + 32), recipient: addr(desc + 192), amount: num(desc + 224), min: num(desc + 256),
    flags: num(desc + 288), callTarget: target, approveTarget, simple,
    srcReceivers: list(desc + 64, addr), srcAmounts: list(desc + 96, num),
    feeReceivers: list(desc + 128, addr), feeAmounts: list(desc + 160, num),
    permitLength: permitAt == null ? null : num(desc + permitAt),
    // The last field must be there too: a call cut off after the description is not read (outside review, 08.12).
    clientDataLength: client == null ? null : num(client),
  }
  return Object.values(out).some((v) => v == null) ? null : out
}

/**
 * What double quotes leave of a request: "buy $20 of NVDA" reaches the script as "buy 0 of NVDA" (the shell reads $2 as
 * a variable) or "buy  of NVDA". A request with an amount of 0, or none, gets this hint instead of a bare refusal
 * (overnight audit, 09.12); null for anything else.
 */
export function amountHint (text) {
  const s = String(text || '')
  if (!/^\s*buy\s+(?:\$?\s*0*(?:\.0*)?\s+)?(?:of\s+)?\$?[A-Za-z]/i.test(s)) return null
  return 'The amount is 0 or missing. In double quotes the shell reads "$20" as the variable $2 and a 0: put the request in single quotes, \'buy $20 of NVDA on Base\'. Nothing taken.'
}

/**
 * Whether decoded swap data is one this skill hands on (outside review, 08.12). Beside the token, the recipient, the
 * amount and the minimum (vetBuilt), the rest must be what live builds carry: KyberSwap's executor as the contract
 * called, no fees, no permit, no flag but the two live builds use (never a partial fill), and in a non-simple swap the
 * whole amount sent to the executor and nowhere else. What the router then guarantees, and what SKILL.md promises, is
 * exact: at least the minimum to the recipient, for exactly the amount, or the swap reverts.
 */
export function swapShapeOk (sw) {
  if (!sw) return false
  if (sw.callTarget !== KYBER_EXECUTOR) return false
  // Nothing to approve, or the executor itself: any other contract approved by the router could take the USDC past
  // srcReceivers (outside audit, 08.12).
  if (sw.approveTarget !== NO_ADDRESS && sw.approveTarget !== KYBER_EXECUTOR) return false
  if ((sw.flags & ~SWAP_FLAGS_OK) !== 0n) return false
  if (sw.feeReceivers.length || sw.feeAmounts.length || sw.permitLength !== 0n) return false
  if (sw.srcReceivers.length !== sw.srcAmounts.length) return false
  // swapSimpleMode() sends the USDC to the pools the executor data names, never to srcReceivers. swap() pays srcReceivers
  // whatever its flags say, so there they must be the executor, for the whole amount: the 0x20 flag on swap() is no
  // way around that (outside review, 08.12).
  if (sw.simple) return true
  return sw.srcReceivers.length >= 1 && sw.srcReceivers.every((a) => a === KYBER_EXECUTOR) && sw.srcAmounts.reduce((t, x) => t + x, 0n) === sw.amount
}

/** The facts of a check that the page shows, from the flow's own steps: never the service's free text. */
function summaryOf (steps, ask) {
  const q = steps.find((e) => e.step === 'quote') || {}
  const sim = q.simulate && q.simulate.quote ? q.simulate.quote : {}
  const dec = Number.isInteger(sim.decimals) ? sim.decimals : null
  const min = dec != null && /^\d{1,40}$/.test(String(sim.min_received_base_units || '')) ? Number(sim.min_received_base_units) / 10 ** dec : null
  const dry = steps.find((e) => e.step === 'dry_run') || {}
  const stop = steps.find((e) => e.step === 'stop') || {}
  return {
    usd: ask.usd,
    ticker: ask.ticker,
    symbol: q.symbol || null,
    address: q.address || null,
    tokens: Number.isFinite(q.tokens) ? q.tokens : null,
    min_tokens: min,
    price: Number.isFinite(q.price) ? q.price : null,
    reference: Number.isFinite(q.ref) ? q.ref : null,
    premium: Number.isFinite(q.premium) ? q.premium : null,
    max_premium: Number.isFinite(q.maxPremium) ? q.maxPremium : null,
    source: q.source || null,
    dry_run: dry.result || null,
    dry_run_reason: dry.reason || null,
    slippage_bps: Number.isInteger(sim.slippage_bps) ? sim.slippage_bps : SLIPPAGE_BPS,
    decimals: dec,
    min_base_units: dec != null && /^\d{1,40}$/.test(String(sim.min_received_base_units || '')) ? String(sim.min_received_base_units) : null,
    stopped: stop.why ? String(stop.why).slice(0, 300) : null,
  }
}

/**
 * Whether a flow's built swap may be handed on to be signed: { ok, built, summary }. Only a flow that built it, sent by
 * `sender`, to the router, with an approve of exactly the amount to that router; and the swap data itself must say USDC
 * in, the checked token out, to `recipient`, exactly the amount, and a minimum no lower than the quote's own minimum less
 * the slippage asked; and the rest of it as live builds carry it (swapShapeOk: the executor, no fees, no permit, no partial
 * fill). The router then delivers at least that minimum to `recipient` for exactly the amount, or reverts: that, and no
 * more (outside review, 08.12). In the browser mode sender and recipient are the user's wallet; in the limit mode the sender
 * is the agent and the recipient is the user's wallet.
 */
export function vetBuilt (r, steps, ask, { sender, recipient, maxPremium }) {
  const built = steps.find((e) => e.step === 'built')
  const summary = summaryOf(steps, ask)
  // The approve's calldata is read, not trusted: its spender and its amount; and both transactions move no ETH and name
  // Base (outside review, 06.12).
  const amountIn = BigInt(Math.round(ask.usd * 1e6))
  const ap = built && built.approve ? decodeApprove(built.approve.data) : null
  const shaped = r.outcome === 'built' && built && built.tx && String(built.tx.to).toLowerCase() === KYBER_ROUTER &&
    built.approve && String(built.approve.to).toLowerCase() === USDC_BASE && String(built.from).toLowerCase() === sender &&
    ap != null && ap.spender === KYBER_ROUTER && ap.amount === amountIn && onBaseNoValue(built.tx) && onBaseNoValue(built.approve)
  if (r.outcome === 'built' && !shaped) summary.stopped = 'The transactions built are not an exact approve and a swap on Base to the checked router (spender, amount, value or network). Not handing them on to be signed.'
  const sw = shaped ? decodeSwap(built.tx.data) : null
  const quoteMin = summary.min_base_units == null ? null : BigInt(summary.min_base_units)
  const swapOk = sw != null && swapShapeOk(sw) && quoteMin != null && quoteMin > 0n && sw.src === USDC_BASE && sw.dst === String(summary.address || '').toLowerCase() &&
    sw.recipient === recipient && sw.amount === amountIn && sw.min > 0n && sw.min * 10000n >= quoteMin * BigInt(10000 - SLIPPAGE_BPS)
  // Belt and braces (audit, 08.12): the minimum is also held to the issuer's own price (the agent's issuer_price step,
  // read from the issuer, never from Proof of Stock): at worst maxPremium over it, less the slippage asked. The quote's
  // minimum alone is the service's number.
  const navOk = swapOk && navFloorOk(sw.min, steps, ask, summary.decimals, Number.isFinite(maxPremium) ? maxPremium : summary.max_premium)
  if (swapOk && !navOk) summary.stopped = 'The minimum of the swap is below what the issuer\'s own price allows at the premium asked (or that price is not known). Not handing it on to be signed.'
  if (shaped && !swapOk) summary.stopped = 'The swap the aggregator built does not match the check (token, recipient, amount, minimum, executor, fees or flags). Not handing it on to be signed.'
  if (swapOk) summary.min_tokens = Number(sw.min) / 10 ** summary.decimals
  const ok = Boolean(shaped && swapOk && navOk)
  return { ok, built: ok ? built : null, summary }
}

/**
 * Whether a swap's minimum (base units) is no lower than the dollars buy at the issuer's own price plus maxPremium,
 * less the slippage: min >= usd / (nav * (1 + maxPremium)) * (1 - slippage). False without the issuer's price.
 */
export function navFloorOk (min, steps, ask, decimals, maxPremium) {
  const ip = (steps || []).findLast((e) => e.step === 'issuer_price')
  const nav = ip ? Number(ip.nav) : NaN
  if (!(nav > 0) || !Number.isInteger(decimals) || decimals < 0 || decimals > 36 || !(maxPremium > 0 && maxPremium <= 0.1) || typeof min !== 'bigint') return false
  // In integers, both prices in millionths of a dollar: min * nav * (1 + maxPremium) * 10000 >= usd * 10^decimals * (10000 - slippage).
  const navP = BigInt(Math.floor(nav * (1 + maxPremium) * 1e6))
  const usd = BigInt(Math.round(ask.usd * 1e6))
  return min * navP * 10000n >= usd * 10n ** BigInt(decimals) * BigInt(10000 - SLIPPAGE_BPS)
}

/**
 * The server. Returns { start(port?) -> { port, url }, stop(), prepared() }.
 * @param {object} o
 * @param {string} o.request   the user's sentence ("buy $20 of NVDA on Base")
 * @param {string} [o.handed]  a contract the agent was handed, checked first
 * @param {number} [o.maxPremium]
 * @param {function} [o.fetchImpl]
 * @param {string} [o.endpoint]
 * @param {function} [o.out]   one event object per call (the CLI prints it as a JSON line)
 * @param {function} [o.now]
 * @param {number} [o.idleMs]         the server closes when the page is quiet this long, never while a swap is open
 * @param {number} [o.receiptWaitMs]  how long the page waits for a receipt before it says "not seen yet"
 * @param {number} [o.watchMs]        how long the page keeps watching after that
 * @param {function} [o.flowImpl]     the check (buyFlow; a test wraps it)
 */
export function createBuyServer ({ request, handed = null, maxPremium = 0.03, fetchImpl = globalThis.fetch, endpoint = DEFAULT_ENDPOINT, out = () => {}, now = Date.now, idleMs = IDLE_MS, receiptWaitMs = RECEIPT_WAIT_MS, watchMs = WATCH_MS, flowImpl = buyFlow } = {}) {
  const ask = parseRequest(request)
  if (!ask) throw new Error('bad_request')
  if (ask.chain !== 'base') throw new Error('base_only')
  let last = null, busy = false
  // A swap sent whose outcome is not known yet (its hash): while it is open, no new check, so no second swap to sign.
  // 'asking' between swap_start and the wallet's answer; the hash once sent; 'no_hash' when the wallet erred after the ask.
  // Each swap_start has an id the page sends back with that swap's events: a decline or an outcome closes only the ask it
  // names, never another tab's (outside review, 06.12). A hash whose outcome is known stays known: a late report about
  // it opens nothing.
  let open = null, openAt = 0, asks = 0, askId = null
  const done = new Set()
  const opened = (v) => { open = v; openAt = now() }
  const onEvent = (kind, hash, why, id) => {
    // Opened by swap_start, named by its send, closed only by its own outcome on chain, or by the wallet declining the
    // ask it names before anything was sent. "Not seen yet" and a wallet error after the ask keep it open.
    if (kind === 'swap_sent' || kind === 'swap_unknown') { if (hash) { if (!done.has(hash) && open !== hash) opened(hash) } else if (!open || open === 'asking') opened('no_hash') }
    else if (kind === 'rejected') { if (open === 'asking' && id != null && id === askId) open = null }
    else if ((kind === 'swap_confirmed' || kind === 'swap_reverted') && hash && !done.has(hash)) {
      done.add(hash)
      // Its own hash; or the ask it names, when the report of its send was lost. A concluded swap uses up its check.
      if (open === hash || (open === 'asking' && id != null && id === askId)) { open = null; last = null }
    }
  }
  // A quiet page does not close the server while a swap is open (outside review, 06.12: a page watching a swap talks to
  // the wallet, not to the server, and a new run would know nothing of the open swap). Once the page's own watch is
  // over, it closes, and says which swap is still open.
  const holdIdle = () => Boolean(open) && now() - openAt < receiptWaitMs + watchMs + idleMs
  const closedWith = () => (open ? { why: 'swap_outcome_unknown', swap_open: open, ...(HASH.test(open) ? { explorer: `https://basescan.org/tx/${open}` } : {}) } : {})

  async function route (rest, body) {
    if (rest === 'request') return [200, { request: ask, fresh_ms: FRESH_MS, chain_id: BASE_CHAIN_ID, router: KYBER_ROUTER, usdc: USDC_BASE, receipt_wait_ms: receiptWaitMs, watch_ms: watchMs, swap_open: open }]

    if (rest === 'prepare') {
      const from = String(body.from || '')
      if (!ADDRESS.test(from)) return [400, { error: 'bad_wallet' }]
      if (busy) return [409, { error: 'busy' }]
      if (open) return [409, { error: 'swap_pending', hash: open }]
      busy = true
      try {
        const steps = [], lines = []
        const r = await flowImpl({ request, handed, from, maxPremium, fetchImpl, endpoint, print: (s) => lines.push(String(s).slice(0, 300)), onStep: (e) => steps.push(e) })
        // A swap may have been started while the check ran (another tab): its answer is dropped.
        if (open) { last = null; return [409, { error: 'swap_pending', hash: open }] }
        const { ok, built, summary } = vetBuilt(r, steps, ask, { sender: from.toLowerCase(), recipient: from.toLowerCase(), maxPremium })
        last = ok ? { at: now(), from: from.toLowerCase(), tx: built.tx, approve: built.approve, amount: String(Math.round(ask.usd * 1e6)) } : null
        const outcome = ok ? 'built' : (r.outcome === 'built' ? 'refused' : r.outcome)
        // The agent is told what the page is told: a build the server refused is "refused", never "built".
        out({ event: 'prepared', outcome, code: r.code, wallet: from.toLowerCase(), symbol: summary.symbol, address: summary.address, dry_run: summary.dry_run })
        return [200, {
          outcome,
          summary,
          lines,
          ...(ok ? { prepared_at: last.at, fresh_ms: FRESH_MS, from: last.from, approve: last.approve, amount: last.amount, tx: last.tx } : {}),
        }]
      } finally { busy = false }
    }

    // Before the page asks the wallet for a swap: one at a time, and only the one this server prepared, still fresh.
    if (rest === 'swap_start') {
      if (open) return [409, { error: 'swap_pending', hash: open }]
      if (!last || String(body.from || '').toLowerCase() !== last.from || now() - last.at > FRESH_MS) return [409, { error: 'not_prepared' }]
      askId = String(++asks)
      opened('asking')
      return [200, { ok: true, id: askId }]
    }

    return [404, { error: 'not_found' }]
  }

  const page = localPage({ page: 'page.html', files: ['page.js', 'wallets.js', 'page.css'], events: EVENTS, route, out, idleMs, onListen: () => ({ request: ask }), onEvent, holdIdle, closedWith })
  // The swap this server's page opened, while it holds it open (the dashboard asks before it starts another: outside
  // audit, 08.12). Null once it is concluded, or once the page's watch is over and the server may close.
  return { token: page.token, start: page.start, stop: page.stop, prepared: () => last, swapOpen: () => (holdIdle() ? open : null) }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
// Exit codes go out through process.exitCode, never process.exit(): on Windows process.exit() right after a fetch can
// crash Node with 0xC0000409 (see the command line of agent-wallet.mjs).
/** @param {string[]} args @returns {Promise<number>} the exit code */
async function cli (args) {
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] ?? '' : null }
  const handed = opt('--handed'), mp = opt('--max-premium')
  const maxPremium = mp == null ? 0.03 : Number(mp)
  const request = args[0]
  if (amountHint(request)) { console.error(amountHint(request)); return 2 }
  if (!parseRequest(request) || !(maxPremium > 0 && maxPremium <= 0.1) || (handed != null && !ADDRESS.test(handed))) {
    console.error('usage: node buy.mjs \'buy $20 of NVDA on Base\' [--handed 0x...] [--max-premium 0.03]  (Base only; max premium at most 0.1)')
    return 2
  }
  let s
  try {
    s = createBuyServer({ request, handed, maxPremium, out: (e) => console.log(JSON.stringify(e)) })
  } catch (e) {
    console.error(e.message === 'base_only' ? 'This skill buys on Base only.' : 'usage: node buy.mjs \'buy $20 of NVDA on Base\'')
    return 2
  }
  const { url } = await s.start(0)
  console.log(`open ${url}`)
  return 0
}
if (isMain) process.exitCode = await cli(process.argv.slice(2))
