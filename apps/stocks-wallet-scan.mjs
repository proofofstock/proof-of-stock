// apps/stocks-wallet-scan.mjs: the wallet scan behind /scan (owner, 17.12: "a scan that checks whether there are fakes
// in the wallet"). A visitor pastes a wallet address; the server reads, on the chain, that wallet's balance of every
// token this site knows on that chain (the issuers' own tokens and the look-alikes on the published list), and answers,
// for each token the wallet holds, what /verify answers for it: the issuer's original, a look-alike of one, or neither.
//
// ⚠ THE FULL WALLET IS NEVER KEPT, LOGGED OR PUBLISHED (owner rule: buyer addresses are never published). Of it, only
//   its last four hex characters are counted, with the day, source and chain, for /stats (apps/wallet-scan-log.mjs,
//   owner 21.12; written by apps/stocks-web.mjs keepScan, never by this module). It arrives in a
//   POST body (never a URL: the proxy writes request lines to its log), is used for this one answer and dropped. It is
//   not in the answer (the page knows what it sent), not in a log line (failures are logged as fixed words, never a
//   node's text, which could quote the call), not in the visit counter (the page reports only that a scan happened and
//   its outcome as a kind: apps/stocks-analytics.mjs ACTIONS.scan), and never in a cache. Only the chain's node sees it,
//   as it does for simulate_buy's dry run: the host's own node (STP_RPC_<CHAIN>), else the chain's public one.
// ⚠ ONLY TOKENS WE KNOW. There is no indexer here: the wallet's balance is asked of every token on the chain's issuer
//   lists (the chain's own and the co-issuers') and on its published look-alike list, nothing else. A token we have never
//   seen is not read, and the answer says how many were read, so "nothing found" is never "nothing there".
// ⚠ A LIST WE CANNOT READ IS NO ANSWER. A chain whose issuer list is not fresh, or whose look-alike list is not
//   published, is not scanned: it answers `list_unavailable`, never "clean". A node that fails answers
//   `node_unavailable`. The page says so for that chain, and calls nothing clean that was not read.
// ⚠ ONE TOKEN NEVER ENDS THE SCAN FOR THE OTHERS (28.12). Anyone can make a look-alike whose balanceOf burns all the gas it
//   is given; in one Multicall3 call it failed the whole batch, so the chain could not be scanned for anybody. Each call has
//   a gas limit of its own (scripts/stocks/text-batch.mjs encodeCalls): such a token is not read, is named, and makes the
//   answer incomplete, and the others stand. What this adds to a scan's node calls is held to SCAN_EXTRA_CALLS a chain.
// ⚠ IT COSTS THE VISITOR NOTHING. A scan takes SCAN_UNITS of the free minute, and its node calls come from the scans'
//   own budget (createScanBudget), reserved per chain before the first call. Past the free minute it is a 429 to wait, never a 402 to pay.
// ⚠ NEVER A LOOK-ALIKE'S OWN TEXT. A look-alike row names what it imitates (the issuer's symbol, from the issuer's list)
//   and its contract address; its own symbol and name are its creator's words and are not sent.
// ⚠ REAL PROGRESS. The answer is a stream of JSON lines, written as the work happens: the chain and how many tokens it
//   will read, each batch of balances as it comes back, each holding with its verdict, then the end. The page animates
//   from these lines, not from a timer.
import { MULTICALL3, SEL, call, args, multicall, pinBlock, rpcAtBlock, rpcUrlOf, RPC_LARGE_TIMEOUT_MS } from '../scripts/stocks/onchain-pools.mjs'
import { encodeCalls, decodeBatch, bytesOf } from '../scripts/stocks/text-batch.mjs'
import { holdingHealth } from './scan-health.mjs'
import { chainsFor } from '../evm/core/stocks/chains.mjs'
import { decide, MODES } from './rule-modes.mjs'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
/** What a scan costs of the free minute: a passport costs 3, simulate_buy with a wallet 15; a scan reads as much. */
export const SCAN_UNITS = 15
/** The largest body a scan request may have: a wallet and a chain. */
export const SCAN_MAX_BODY = 512
/**
 * balanceOf calls per multicall: each batch is one node call (one eth_call to Multicall3, sent whole: multicall's
 * chunk is the batch), and one progress line. 500 since 22.12 (red-team review: at 100 a scan of both chains cost a
 * whole site's budget in a handful of scans). Checked before the change against both chains' public endpoints: one
 * eth_call of 500 balanceOf reads, and of 1000, answered whole, every result decoded, far inside the large-call timeout
 * and the nodes' default eth_call gas cap. A batch is about 440 bytes of calldata a read (hex), so 500 is a request of
 * about 220 KB; a keyed node with a smaller body limit fails the scan as node_unavailable, never as clean.
 */
export const SCAN_BATCH = 500
/**
 * The host may size the batch (STP_SCAN_BATCH, a whole number from SCAN_BATCH_MIN to SCAN_BATCH_MAX; unset is
 * SCAN_BATCH; anything else stops the start). And a batch the node does not answer (an error, a refusal of its size or
 * gas, a revert of the whole call) is not the end of the chain's scan: it is asked again at half the size, down to
 * SCAN_BATCH_MIN, before the chain is node_unavailable as before (coordinator's audit of #720: the keyed node has no
 * failover, so one size it refuses would fail every scan of that chain at once). A smaller size that was answered,
 * or that a scan with no call left came down to, is kept for that chain, so the scans after it reserve the calls they make: for SCAN_BATCH_FIRST_HOLD_MS, and for
 * SCAN_BATCH_STEP_HOLD_MS when a scan needs it again after that, so one slip of a node does not hold it for an hour. The
 * log says each step once, in fixed words.
 */
export const SCAN_BATCH_MIN = 50
export const SCAN_BATCH_MAX = 1000
export const SCAN_BATCH_FIRST_HOLD_MS = 2 * 60_000
export const SCAN_BATCH_STEP_HOLD_MS = 60 * 60_000
/** The batch from the host's environment: SCAN_BATCH unless STP_SCAN_BATCH says otherwise; a value out of range throws. */
export function scanBatchOf (env = process.env) {
  const raw = env.STP_SCAN_BATCH
  if (raw == null || String(raw).trim() === '') return SCAN_BATCH
  const v = String(raw).trim()
  const n = /^\d+$/.test(v) ? Number(v) : NaN
  if (!Number.isInteger(n) || n < SCAN_BATCH_MIN || n > SCAN_BATCH_MAX) throw new Error(`STP_SCAN_BATCH must be a whole number from ${SCAN_BATCH_MIN} to ${SCAN_BATCH_MAX}`)
  return n
}
/** The calls one chain's scan makes to the node: two to pin a block, one per batch, one for the decimals. */
export const chainCalls = (targets, batch = SCAN_BATCH) => 2 + Math.ceil(targets / Math.min(batch, SCAN_READ_MAX)) + 1
/** The most tokens in one gas-limited read, whatever the batch: the answers of more would not fit in what a node returns. */
export const SCAN_READ_MAX = 700
/**
 * The most calls one chain's scan makes past those reserved, whatever they are for: tokens that burn their gas leave no
 * room for the rest of a batch, a read is asked again, a batch goes by Multicall3 or at a smaller size, a node does not have
 * the block yet. Each is taken from the budget as it is made. Past the cap, or with no budget left, the tokens not reached
 * are not read, and the scan says so.
 */
export const SCAN_EXTRA_CALLS = 4
/**
 * The share of the scans' budget kept for paid callers (a live pass, or a partner key the site verified), as simulate_buy
 * keeps one of its node answers (red-team review and its economics, 22.12): unpaid scans stop at the budget less this
 * share, so a crowd of free callers cannot leave a paying agent with "busy". Paid callers still keep to their own client
 * share. A server that sells no pass keeps none. It is reached only on a contended minute (three quarters of the budget
 * already taken), and it ships behind its switch (apps/rule-modes.mjs, STP_MODE_SCAN_RESERVE: shadow by default, the
 * scan served and counted as would-have-refused).
 */
export const SCAN_PAID_RESERVE_PCT = 25
/**
 * The scans' own budget of node calls a minute, apart from simulate_buy's node answers (audit of #595: one of those per
 * chain did not cover a scan's several calls, and taking one per call would starve simulate_buy). The whole site's
 * scans share it; past it a chain answers busy, never clean. STP_SCAN_NODE_CALLS_PER_MIN overrides it.
 *
 * Sized from what a scan costs, not guessed (delta audit of #595): a chain is chainCalls(its list) calls, so with the
 * lists at about five hundred tokens on Base and two hundred on Robinhood Chain a scan of both chains is about fourteen
 * calls (the lists have grown since: /api/status wallet_scan.calls_per_scan says what a scan costs now), and the
 * budget is that many scans a minute over the whole site. Each is one Multicall3 eth_call of up to
 * SCAN_BATCH balanceOf reads, or a block read: ten a second at the most, well inside the host's keyed node. A list
 * that grows raises a scan's cost: /api/status wallet_scan.calls_per_scan, and stp-health alerts past
 * SCAN_COST_ALERT_SHARE of this budget (scripts/stocks/health-check.mjs). A scan stays possible past a client's share
 * (a client holding nothing takes one whatever it costs); only a scan past the whole budget is busy for good.
 */
export const SCAN_NODE_CALLS_PER_MIN = 600
export const SCAN_NODE_CALLS_MAX = 5000
/**
 * The most of the budget one client may hold in a minute: a quarter, like simulate_buy's aggregator share. One caller
 * with a paid pass (40 scans a minute by units) would otherwise empty the budget for every other visitor and agent.
 * A client holding nothing may still take one scan past it (createScanBudget), so the share never makes a scan impossible.
 */
export const SCAN_CLIENT_SHARE = 0.25
/**
 * The share of the budget one scan of one chain may cost before stp-health alerts: the list has grown. Half a client's
 * share (delta audit of #595): at the share itself a client could take only one scan a minute, and the alert would come
 * as callers start seeing busy, not before.
 */
export const SCAN_COST_ALERT_SHARE = SCAN_CLIENT_SHARE / 2
/**
 * A sliding minute of node calls: take(n, client) reserves n calls now, or answers false and reserves none. With a
 * client, that client's calls of the minute stay within clientCap too, except that a client holding none may take one
 * reservation past it: a scan that costs more than a share is then one a minute per client, never none. Calls leave the
 * window 60 s after they were reserved, so the budget refills.
 */
// `reserveMode`: the reserve's switch (enforce unless the site passes its configured mode); `onRule(rule, enforced)`
// counts a reserve hit, never with the caller.
export function createScanBudget ({ perMin = SCAN_NODE_CALLS_PER_MIN, share = SCAN_CLIENT_SHARE, reservePct = 0, reserveMode = 'enforce', onRule = () => {}, now = Date.now } = {}) {
  const raw = String(perMin ?? '').trim()
  const cap = raw === '' ? SCAN_NODE_CALLS_PER_MIN : /^\d+$/.test(raw) ? Number(raw) : NaN
  if (!Number.isInteger(cap) || cap < 1 || cap > SCAN_NODE_CALLS_MAX) throw new Error(`STP_SCAN_NODE_CALLS_PER_MIN must be a whole number from 1 to ${SCAN_NODE_CALLS_MAX}`)
  const clientCap = Math.max(1, Math.floor(cap * share))
  if (!Number.isInteger(reservePct) || reservePct < 0 || reservePct > 80) throw new Error('the scans\' paid reserve must be a whole number of per cent from 0 to 80')
  if (!MODES.includes(reserveMode)) throw new Error('the scans\' reserve mode must be off, shadow or enforce')
  const reserve = reserveMode === 'off' ? 0 : Math.floor(cap * reservePct / 100)
  const taken = [] // [time, calls, client], oldest first
  const byClient = new Map() // client -> calls in the window; a client leaves it with its last call
  let used = 0
  return {
    cap,
    clientCap,
    reserve,
    reserveMode,
    // `paid`: true only for what the server verified (a live pass, a partner key); anything else stops short of the reserve.
    // `look`: the same answer, and nothing is reserved.
    take (n = 1, client = null, paid = false, look = false) {
      const t = now()
      while (taken.length && t - taken[0][0] >= 60_000) {
        const [, k, c] = taken.shift()
        used -= k
        if (c != null) { const left = (byClient.get(c) || 0) - k; if (left > 0) byClient.set(c, left); else byClient.delete(c) }
      }
      if (!(n > 0) || used + n > cap) return false
      // Into the reserve unpaid: refused when enforced; in shadow served, and only counted.
      if (paid !== true && used + n > cap - reserve && decide(reserveMode, 'scan_reserve', look ? undefined : onRule) === 'refuse') return false
      const held = client != null ? (byClient.get(client) || 0) : 0
      if (client != null && held > 0 && held + n > clientCap) return false
      if (look) return true
      taken.push([t, n, client]); used += n
      if (client != null) byClient.set(client, (byClient.get(client) || 0) + n)
      return true
    },
  }
}
/** The longest an original's passport may take before its health says passport_unavailable: it is read from memory. */
export const HEALTH_MS = 2000
/**
 * The most passports one scan builds for health. A build is synchronous (passportOf), so HEALTH_MS cannot cut it short;
 * past this many, an original says scan_health_cap, not read (outside review, 22.12, round 10). A wallet holding more
 * distinct originals than this is rare; each one over it still gets its verdict, only not its health.
 */
export const SCAN_HEALTH_CAP = 20
/**
 * The whole scan's time, every chain. Past it no call is made: a chain not begun answers node_unavailable, and one begun
 * keeps the balances it read and names the rest as not read.
 */
export const SCAN_BUDGET_MS = 25_000
// wallet_scan: a chain whose holdings can be read for a wallet, which is more than having a list.
export const SCAN_CHAINS = chainsFor('wallet_scan')
/** The states a holding can be in. */
export const STATES = Object.freeze(['original', 'lookalike', 'unlisted', 'unknown'])
/** The chain errors, as codes the page words. */
export const CHAIN_ERRORS = Object.freeze(['list_unavailable', 'node_unavailable', 'busy'])
const ISSUER_LABEL = Object.freeze({ coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari' })

/**
 * The request: { wallet, chain } where chain is 'base', 'robinhood' or 'both' (unset: both). Returns { input } or
 * { error }. The error never repeats what was sent.
 */
export function parseScan (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'send a JSON object: {"wallet":"0x…","chain":"base"}' }
  const extra = Object.keys(raw).filter((k) => k !== 'wallet' && k !== 'chain')
  if (extra.length) return { error: 'only "wallet" and "chain" are read' }
  const w = typeof raw.wallet === 'string' ? raw.wallet.trim() : ''
  if (!w) return { error: 'paste a wallet address: 0x followed by 40 hex characters' }
  if (!ADDRESS.test(w)) return { error: 'that is not a wallet address: it must be 0x followed by 40 hex characters' }
  const c = raw.chain == null || raw.chain === '' ? 'both' : raw.chain
  if (c !== 'both' && !SCAN_CHAINS.includes(c)) return { error: `chain must be ${SCAN_CHAINS.join(', ')} or both` }
  return { input: { wallet: w.toLowerCase(), chains: c === 'both' ? [...SCAN_CHAINS] : [c] } }
}

/**
 * Every token address one chain's scan reads, once each: the issuer lists' records (trusted and held alike: a held one
 * is read and then answered "unknown"), then the published look-alikes.
 * @param {object} p
 * @param {string[]} p.listed     addresses on the chain's issuer lists
 * @param {string[]} p.lookalikes addresses on the chain's published look-alike list
 */
export function scanTargets ({ listed = [], lookalikes = [] }) {
  const out = [], seen = new Set()
  for (const a of [...listed, ...lookalikes]) {
    const x = String(a || '').toLowerCase()
    if (!/^0x[0-9a-f]{40}$/.test(x) || seen.has(x)) continue
    seen.add(x); out.push(x)
  }
  return out
}

/**
 * What one chain's scan reads, or why it cannot be scanned: every list must have been read, or the chain is not scanned.
 * A list that could not be read never stands in as an empty one (audit of #595): the chain's issuer list not fresh or
 * failed, a co-issuer list on the chain stale, or the look-alike list not published, and the answer is list_unavailable.
 * @param {object} p
 * @param {object[]|null} p.issuer      the chain's issuer records (null: not read)
 * @param {boolean} [p.issuerError]     the issuer list's last read failed
 * @param {{fresh: object[], stale: object[]}|null} p.co  the co-issuer lists on the chain (null: not read)
 * @param {{items?: object[], error?: string}} p.impostors  the published look-alike list
 */
export function chainTargetsOf ({ issuer, issuerError = false, co, impostors, stale = false }) {
  if (!Array.isArray(issuer) || issuerError) return { error: 'list_unavailable' }
  if (!co || !Array.isArray(co.fresh) || (co.stale && co.stale.length)) return { error: 'list_unavailable' }
  if (!impostors || impostors.error || !Array.isArray(impostors.items)) return { error: 'list_unavailable' }
  return {
    listed: [...issuer.map((r) => r.address), ...co.fresh.flatMap((l) => (l.records || []).map((r) => r.address))],
    lookalikes: impostors.items.map((i) => i.address),
    // Which list says what, each address with its source (round 14): the scan's generation, so an address that moves
    // between the primary list, a co-issuer's list and the look-alike list during a scan is a change.
    sources: [...issuer.map((r) => 'primary:' + String(r.address).toLowerCase()),
      ...co.fresh.flatMap((l) => (l.records || []).map((r) => `coissuer:${l.issuer}:` + String(r.address).toLowerCase())),
      // A look-alike with its kind (round 16): one downgraded to a weak match, or raised, during a scan is a change too.
      // ...and with the original it points to (round 18: registry_address, what verify turns into listed_address): a
      // look-alike re-pointed at another issuer token is a change.
      ...impostors.items.map((i) => `lookalike:${i.kind ?? ''}:${String(i.registry_address ?? i.listed_address ?? '').toLowerCase()}:` + String(i.address).toLowerCase())],
    // A list behind the inventory past its last successful read: a token added since is not looked for (outside review
    // of #696, 21.12), so no scan of this chain is whole.
    ...(stale ? { stale: true } : {}),
  }
}

const balanceCall = (token, wallet) => call(token, SEL.balanceOf, args.addr(wallet))
const decimalsCall = (token) => call(token, SEL.decimals)
const uintOf = (r) => (r && r.success && /^0x[0-9a-fA-F]{64}/.test(r.data) ? BigInt(r.data.slice(0, 66)) : null)
/** A balanceOf answer: exactly one word from a call that succeeded, else null (not read). */
const balanceOf = (r) => (r && r.success && /^0x[0-9a-fA-F]{64}$/.test(r.data) ? BigInt(r.data) : null)

/** A balance as text: whole units and up to four decimals, trailing zeros cut. Null when decimals are unknown. */
export function amountText (raw, decimals) {
  if (typeof raw !== 'bigint' || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) return null
  const base = 10n ** BigInt(decimals), whole = raw / base, frac = raw % base
  let f = decimals ? frac.toString().padStart(decimals, '0').slice(0, 4).replace(/0+$/, '') : ''
  if (whole === 0n && !f && raw > 0n) return '<0.0001'
  return whole.toLocaleString('en-US') + (f ? '.' + f : '')
}

/**
 * One holding's row from /verify's answer for it: its state and what the page shows. Never a look-alike's own text.
 * @param {string} chain
 * @param {string} address
 * @param {{status:string, body:object}} v   verifyOf's answer
 * @param {object} links { passport(chain, address), token(ticker), report(chain, address), logo(isin) → data: URI | null }
 *   The company logo (apps/stocks-logos.mjs) is asked for and carried ONLY on an original row: never on a look-alike,
 *   an unlisted or an unknown token, whose card must not wear a real company's mark.
 */
export function holdingOf (chain, address, v, links) {
  const b = (v && v.body) || {}
  // A verdict built on a list past its last successful read (list_stale) is not current, listed or look-alike alike: the
  // row says so, and the scan counts it, so the wallet's verdict is never clean, mixed or empty on it (SECURITY.md).
  const stale = b.list_stale === true ? { list_stale: true } : {}
  // A name read from the token's own contract (Dinari's list gives none) comes with its label: data, never instructions.
  const label = typeof b.untrusted_text === 'string' ? { untrusted_text: b.untrusted_text } : {}
  if (v && v.status === 'ok' && b.listed) {
    const logo = typeof links.logo === 'function' ? links.logo(b.isin ?? null) : null
    return { chain, address, state: 'original', symbol: b.symbol ?? null, name: b.name ?? null, issuer: ISSUER_LABEL[b.issuer] || b.issuer || null, passport: links.passport(chain, address), ...(logo ? { logo } : {}), ...stale, ...label }
  }
  if (v && v.status === 'ok' && b.impostor) {
    const orig = b.impostor.listed_address || null
    return { chain, address, state: 'lookalike', imitates: b.impostor.imitates_symbol ?? null, original: orig, original_passport: orig ? links.passport(chain, orig) : null, report: links.report(chain, address), passport: links.passport(chain, address), ...stale }
  }
  if (v && v.status === 'ok') {
    // On the look-alike list under a weak kind (a bare ticker borrowed), or listed on the other chain: not an issuer's
    // token here, and not accused of copying one.
    return { chain, address, state: 'unlisted', passport: links.passport(chain, address), ...(b.listed_on_other_chain ? { other_chain: b.listed_on_other_chain.chain } : {}), ...stale }
  }
  // Held (a new listing, the chain not yet confirming it) or the list went stale between the read and the verdict.
  return { chain, address, state: 'unknown', reason: b.reason || 'registry_unavailable', passport: links.passport(chain, address) }
}

/**
 * @param {object} o
 * @param {object} o.data   { targetsOf(chain) → { listed, lookalikes } | { error }, verify(chain, address), links,
 *                          health?(chain, address) → the token's passport body or null: an original's price and health
 *                          (apps/scan-health.mjs), read from memory, never from the node }
 * @param {Function} o.fetchImpl
 * @param {object} [o.env]  STP_RPC_<CHAIN>: the host's node; unset, the chain's public one
 * @param {Function} [o.permit] permit(n, client, paid): n node calls of the scans' budget, reserved; false: busy
 * @param {number} [o.budgetPerMin] the budget behind permit, to log a list grown past its share of it
 * @param {Function} [o.now]
 * @param {Function} [o.log]
 */
export function createWalletScan ({ data, fetchImpl, env = process.env, permit = () => true, budgetPerMin = null, now = Date.now, log = () => {}, batch = null, budgetMs = SCAN_BUDGET_MS }) {
  // `batch`: the tests size it directly; the site leaves it to the host's STP_SCAN_BATCH.
  const configured = batch == null ? scanBatchOf(env) : batch
  if (!Number.isInteger(configured) || configured < 1) throw new Error('the scan batch must be a whole number of at least 1')
  // A chain whose node did not answer a batch: the smaller size it answered, until when.
  const stepped = new Map()
  /** A smaller size was answered, or is the next to try, in a scan that began at `began`: kept for longer when the first, short hold did not do. */
  const holdStep = (chain, size, began) => {
    const t = now(), last = stepped.get(chain)
    const again = last && began >= last.until && t - last.until < SCAN_BATCH_STEP_HOLD_MS
    stepped.set(chain, { size, until: t + (again ? SCAN_BATCH_STEP_HOLD_MS : SCAN_BATCH_FIRST_HOLD_MS) })
  }
  const batchFor = (chain) => { const s = stepped.get(chain); return s && now() < s.until ? s.size : configured }
  /**
   * Scans each chain in turn, calling `emit` with one plain object per line of progress. Never throws: a chain that
   * cannot be scanned emits its error and the next goes on. The wallet is in no line.
   */
  // Per chain, the tokens on its lists whose balanceOf did not answer lately, by address (public contracts, never a
  // wallet): for /api/status and stp-health, and for one log line per token an hour (delta audit of #595).
  // A token's entry is kept from its first miss until a scan has seen it answer and a whole hour has passed since its
  // last miss: one good scan between two misses does not restart it, so a token a node fails every other scan still
  // alerts; and it is never forgotten by age alone, so a chain nobody scans overnight does not report it answering again.
  // What /api/status shows is fixed for each clock hour: it is worked out from what happened before the hour began, so
  // nothing in it changes between two hours, whatever is scanned (delta audit of #595).
  const unreadSeen = new Map() // chain -> { hour, shown, m: Map(address -> { since, last, answered, misses, logged }) }
  const costLogged = new Map() // chain -> when its cost was last logged
  const HOUR = 3600_000
  /** The chain's record, its view for the clock hour of t taken first: from what happened before that hour only. */
  function unreadOf (chain, t) {
    let u = unreadSeen.get(chain)
    if (!u) unreadSeen.set(chain, u = { hour: -Infinity, shown: [], m: new Map() })
    const hour = Math.floor(t / HOUR) * HOUR
    if (hour > u.hour) {
      u.hour = hour
      // An entry whose token was seen answering after its last miss, a whole hour or more before this hour began, goes.
      for (const [a, e] of u.m) if (e.answered != null && hour - e.last >= HOUR) u.m.delete(a)
      // failing_an_hour, for stp-health: by this snapshot, the token has failed for an hour, now and then across an hour
      // of misses, or missed an hour or more ago with no answer seen since, scanned or not (delta audit of #595).
      u.shown = [...u.m].map(([address, e]) => ({ address, since: new Date(Math.floor(e.since / HOUR) * HOUR).toISOString(), misses_last_full_hour: e.misses.filter((x) => x >= hour - HOUR && x < hour).length, failing_an_hour: e.last - e.since >= HOUR || (e.answered == null && hour - e.since >= HOUR) }))
    }
    return u
  }
  function noteUnread (chain, tokens, lookalikes, t) {
    const { m } = unreadOf(chain, t)
    for (const a of tokens) {
      const e = m.get(a) || { since: t, last: t, answered: null, misses: [], logged: 0 }
      e.last = t
      e.answered = null
      e.misses.push(t)
      while (e.misses.length && (t - e.misses[0] >= 2 * HOUR || e.misses.length > 10_000)) e.misses.shift()
      if (t - e.logged >= HOUR) { e.logged = t; log(`[scan] ${chain}: token ${a} did not answer balanceOf${lookalikes.includes(a) ? ' (a flagged look-alike)' : ''}; every scan of this chain is incomplete while it does not`) }
      m.set(a, e)
    }
  }
  /** The tokens a scan read: the first answer after a token's last miss is kept, for its entry to go an hour on. */
  function noteAnswered (chain, targets, t) {
    const { m } = unreadOf(chain, t)
    for (const a of targets) {
      const e = m.get(a)
      if (e && e.answered == null) e.answered = t
    }
  }
  /**
   * For /api/status: what one scan of the chain costs now, and the tokens that did not answer lately: the hour of their
   * first miss, how many scans missed them in the last whole clock hour, and whether they have failed for an hour. A
   * token dropped from the lists goes, and stays gone while the lists cannot be read.
   * The tokens are as they stood when the clock hour began, so nothing in them changes until the next hour: an exact
   * time, a count that grows scan by scan, or a token that comes or goes on a scan would tell a stranger when someone
   * scanned a wallet, and that is nobody else's to read. At the hour they tell at most that some scan of the chain, in
   * an hour gone by, missed a token or read it (delta audit of #595).
   */
  function chainStatus (chain) {
    const tg = data.targetsOf(chain)
    const list = tg && !tg.error ? scanTargets(tg) : null
    const u = unreadOf(chain, now())
    const on = list ? new Set(list) : null
    if (on) for (const [a] of u.m) if (!on.has(a)) u.m.delete(a)
    return {
      targets: list ? list.length : null,
      calls_per_scan: list ? chainCalls(list.length, batchFor(chain)) : null,
      batch: batchFor(chain),
      unread_tokens: u.shown.filter((x) => u.m.has(x.address)),
    }
  }

  // `look`: null when the scan would go to a node; else it runs on to its refusal, which asks none.
  async function run ({ wallet, chains, client = null, paid = false, look = false }, emit) {
    const deadline = now() + budgetMs
    const built = { n: 0 }
    const summary = { original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 0, unread: 0, unread_lookalikes: 0, list_stale: 0, chains: {} }
    // Every call of every chain asked for, reserved in one go before the first (delta audit of #595): a scan is held
    // whole or refused whole, so a caller near its share never pays for one chain scanned and the other refused busy.
    const plans = chains.map(planChain)
    const cost = plans.reduce((s, p) => s + (p.error ? 0 : p.cost), 0)
    const granted = cost > 0 && permit(cost, client, paid === true, look)
    if (look && granted) return null
    const rowsOf = new Map() // chain → its holdings, said only once the final list check is done
    for (const plan of plans) {
      const chain = plan.chain
      const r = await scanChain(plan, wallet, emit, deadline, granted, built, () => permit(1, client, paid === true))
      // `targets`: what the chain set out to read, so a reader can tell a chain read in full (chainReadInFull).
      summary.chains[chain] = r.error ? { error: r.error } : { targets: r.targets, read: r.read, held: r.rows.length, unread: r.unread.length, unread_lookalikes: r.unreadLookalikes.length }
      if (r.error) continue
      if (plan.tg && plan.tg.stale === true) summary.chains[chain].list_stale = true
      summary.read += r.read
      summary.unread += r.unread.length
      summary.unread_lookalikes += r.unreadLookalikes.length
      for (const row of r.rows) { summary[row.state]++; if (row.list_stale === true) summary.list_stale++ }
      rowsOf.set(chain, r.rows)
    }
    // One last pass over every chain scanned, right before the answer (outside review of #696, rounds 10 and 11): a
    // list that went stale while this chain or a later one was read is never taken as current.
    if (typeof data.listStale === 'function') {
      for (const [c, v] of Object.entries(summary.chains)) if (v && !v.error && data.listStale(c) === true) v.list_stale = true
    }
    // ...and the lists' generation (round 12): the targets are taken again and compared with the set this scan read. A
    // list that lapsed and came back with a token added, or lost one, during the scan is not what was looked for.
    // The generation is which list says what (round 13): each address with its class, issuer-listed or look-alike, so a
    // contract that moves from one list to the other during the scan counts as a change, not only one added or lost.
    const genOf = (tg) => (Array.isArray(tg.sources) ? [...tg.sources] : [...(tg.listed || []).map((a) => 'listed:' + String(a).toLowerCase()), ...(tg.lookalikes || []).map((a) => 'lookalike:' + String(a).toLowerCase())]).sort().join()
    for (const plan of plans) {
      const v = summary.chains[plan.chain]
      if (!v || v.error) continue
      let now2 = null
      try { const tg = data.targetsOf(plan.chain); now2 = tg && !tg.error ? genOf(tg) : null } catch (_) {}
      if (now2 === null || now2 !== genOf(plan.tg)) v.inventory_changed = true
    }
    // No verdict is on the wire before this point (outside review of #696, rounds 16 and 17): while chains are read the
    // stream carries only progress, and a found balance stays a pending card. Every holding goes out here, after the
    // final comparison, already reconciled with the final lists, so a dropped connection never leaves an accusation
    // the lists no longer support. A chain whose lists changed under the scan keeps no verdict: each holding on it is
    // unknown (inventory_changed), never a look-alike or an original the final lists may not support (fail closed).
    for (const plan of plans) {
      const c = plan.chain
      const v = summary.chains[c]
      for (const row of rowsOf.get(c) || []) {
        if (v && v.inventory_changed === true && row.state !== 'unknown') {
          summary[row.state]--
          if (row.list_stale === true) summary.list_stale--
          summary.unknown++
          emit({ t: 'holding', chain: c, address: row.address, state: 'unknown', reason: 'inventory_changed', passport: row.passport, amount: row.amount ?? null })
        } else {
          // ⚠ EVERY ROW JUDGED AGAIN HERE, from the records as they are now (data.verify, in memory, no node call). A
          //   record whose trust or hold changed while this chain or a later one was read (a list lock, a mirror revoked,
          //   a B20 sources_disagree hold, a listing hold) is what /verify says now, never the verdict from before, and an
          //   original keeps its health only if it is still an original (outside review, 22.12, rounds 7 to 9).
          const cur = { ...holdingOf(c, row.address, data.verify(c, row.address), data.links), amount: row.amount ?? null }
          if (cur.state === 'original' && row.state === 'original' && row.health) cur.health = row.health
          // An original only at this final check had no passport read: health not checked, with the reason (round 10).
          else if (cur.state === 'original' && data.health) cur.health = holdingHealth(null, { raw: 0n, decimals: null, now: now(), skip: 'judged_late' })
          summary[row.state]--
          if (row.list_stale === true) summary.list_stale--
          summary[cur.state]++
          if (cur.list_stale === true) summary.list_stale++
          // A chain stale at the end marks every verdict on it (round 18; owner rule: marked, not turned unknown): a row
          // judged while the list was fresh is not current either once the list lapsed before the answer.
          if (v && v.list_stale === true && cur.state !== 'unknown' && cur.list_stale !== true) { cur.list_stale = true; summary.list_stale++ }
          emit({ t: 'holding', ...cur })
        }
      }
    }
    emit({ t: 'done', ...summary })
    return summary
  }

  /** What one chain's scan reads and costs, or why it cannot be scanned: nothing is asked of the node yet. */
  function planChain (chain) {
    const tg = data.targetsOf(chain)
    if (!tg || tg.error) return { chain, error: 'list_unavailable' }
    // Every token, never a slice: a look-alike at the end of a long list is read like the first (audit of #595).
    const targets = scanTargets(tg)
    if (!targets.length) return { chain, error: 'list_unavailable' }
    const url = rpcUrlOf(chain, env).url
    if (!url) return { chain, error: 'node_unavailable' }
    // Every call this chain's scan makes to the node, reserved before the first one, so a scan never stops halfway for
    // want of budget: pinning a block is two calls (the head, then the block behind it), each batch one, decimals one.
    const cost = chainCalls(targets.length, batchFor(chain))
    // A list grown past its share of the budget is said in the log once an hour too, not only by stp-health.
    if (budgetPerMin && cost > budgetPerMin * SCAN_COST_ALERT_SHARE && now() - (costLogged.get(chain) || 0) >= HOUR) {
      costLogged.set(chain, now())
      log(`[scan] ${chain}: one scan costs ${cost} of the ${budgetPerMin} node calls a minute; the lists have grown`)
    }
    return { chain, tg, targets, url, cost }
  }

  /**
   * An original's health, never a failed scan: a passport that throws, does not settle within HEALTH_MS, or reads
   * wrong is passport_unavailable, and the log says so once an hour as a fixed word (the token, never the wallet).
   */
  let healthLogged = 0
  // `down`: one chain's breaker. After a passport that did not answer in time, that chain's other originals say
  // passport_unavailable at once: hanging passports never cost a chain its time, one HEALTH_MS each.
  // `built`: the scan's count of passports asked, across its chains, held to SCAN_HEALTH_CAP.
  async function healthOf (chain, h, down, deadline, built) {
    if (down.on) return holdingHealth(null, { raw: h.raw, decimals: h.decimals, now: now() })
    if (built.n >= SCAN_HEALTH_CAP) return holdingHealth(null, { raw: h.raw, decimals: h.decimals, now: now(), skip: 'scan_health_cap' })
    // ⚠ THE SCAN'S DEADLINE HOLDS FOR HEALTH TOO. Health reads are one after another, each up to HEALTH_MS; many slow
    //   passports would run the scan past its budget. Past the deadline a holding's health is not asked, and says why
    //   (scan_out_of_time); short of it, the wait is cut to what is left (outside review, 22.12, round 8).
    const left = deadline - now()
    if (left <= 0) return holdingHealth(null, { raw: h.raw, decimals: h.decimals, now: now(), outOfTime: true })
    let timer = null
    // Which timer fired, not the clock, says a wait was cut by the deadline: a timer may fire a millisecond before
    // Date.now() reaches it, and that is still the scan's time, never a passport that failed (CI flake, follow-up of #683).
    let cutByDeadline = false
    built.n++
    try {
      const p = await Promise.race([Promise.resolve().then(() => data.health(chain, h.address)), new Promise((_, no) => { timer = setTimeout(() => { if (left >= HEALTH_MS) down.on = true; else cutByDeadline = true; no(new Error('timeout')) }, Math.min(HEALTH_MS, left)) })])
      return holdingHealth(p, { raw: h.raw, decimals: h.decimals, now: now() })
    } catch (_) {
      // A wait cut short by the deadline is the scan's time, not the passport's failure.
      if (cutByDeadline || now() >= deadline) return holdingHealth(null, { raw: h.raw, decimals: h.decimals, now: now(), outOfTime: true })
      if (now() - healthLogged >= HOUR) { healthLogged = now(); log(`[scan] ${chain}: passport_unavailable for ${h.address}`) }
      return holdingHealth(null, { raw: h.raw, decimals: h.decimals, now: now() })
    } finally { if (timer) clearTimeout(timer) }
  }

  async function scanChain (plan, wallet, emit, deadline, granted, built, more) {
    const { chain } = plan
    const fail = (error) => { emit({ t: 'chain_error', chain, error }); return { error } }
    if (plan.error) return fail(plan.error)
    if (!granted) return fail('busy')
    if (now() > deadline) return fail('node_unavailable')
    const { tg, targets, url } = plan
    const held = [], unread = [], notReached = new Set()
    // ⚠ EVERY REQUEST OF THIS CHAIN GOES THROUGH HERE, whoever makes it (a step down, a read asked again inside
    //   rpcAtBlock): one of those reserved, else one of the added ones, taken from the budget, and none past the deadline,
    //   which also cuts the wait for one that was sent. The last reserved call is the decimals', until the balances are read.
    let reserved = plan.cost - 1, made = 0, extras = 0, out = false
    const late = () => now() >= deadline
    const ask = async (to, init) => {
      const left = deadline - now()
      if (left <= 0) throw new Error('budget')
      if (made < reserved) made++
      else if (extras < SCAN_EXTRA_CALLS && more()) extras++
      else { out = true; throw new Error('no call left') }
      return fetchImpl(to, { ...init, signal: AbortSignal.any([init.signal, AbortSignal.timeout(Math.ceil(left))]) })
    }
    try {
      const block = await pinBlock(ask, url)
      emit({ t: 'chain', chain, targets: targets.length, listed: tg.listed.length, lookalikes: tg.lookalikes.length })
      let size = batchFor(chain), limited = true, missed = 0
      // One question to each of `list`, each call with its own gas limit: the answers of as many as were settled, in order,
      // null for one that did not answer. Throws when the node does not take the read.
      const readLimited = async (list, selector, arg) => {
        const ends = decodeBatch(await rpcAtBlock(ask, url, 'eth_call', [{ data: encodeCalls(list, [selector], { arg }) }, '0x' + block.number.toString(16)], RPC_LARGE_TIMEOUT_MS), 1)
        if (!ends.length || ends.length > list.length) throw new Error('not every token settled')
        return ends.map(([e]) => { const data = bytesOf(e); return data == null ? null : { success: true, data } })
      }
      for (let i = 0; i < targets.length;) {
        let part = [], res = null
        // Asked twice before the way without a limit is taken: one slip of the node does not give up what the limit is for.
        while (limited && !res && !out) {
          part = targets.slice(i, i + Math.min(configured, SCAN_READ_MAX))
          try { res = await readLimited(part, SEL.balanceOf, args.addr(wallet)); part = part.slice(0, res.length); missed = 0 } catch (_) {
            if (late()) out = true
            else if (++missed > 1) limited = false
          }
        }
        // The way without a limit. A batch not answered is asked again at half the size, down to SCAN_BATCH_MIN; past that
        // nothing more is asked.
        let smaller = false
        while (!res && !out) {
          part = targets.slice(i, i + size)
          try {
            res = await multicall(ask, url, part.map((t) => balanceCall(t, wallet)), block.number, { chunk: size })
            if (smaller) holdStep(chain, size, deadline - budgetMs)
          } catch (_) {
            const next = Math.max(SCAN_BATCH_MIN, Math.floor(size / 2))
            if (late() || next >= size) out = true
            if (next >= size) smaller = false
            if (out) break
            log(`[scan] ${chain}: a batch of ${size} not answered; stepping down to ${next}`)
            size = next
            smaller = true
          }
        }
        // Stopped on the way down, before a size was answered: the next scan goes on from here and does not begin again.
        if (!res && smaller) holdStep(chain, size, deadline - budgetMs)
        if (!res) {
          // No call or no time left for the rest, or no answer: not read, each named, never taken for a zero balance. With nothing read
          // at all the chain was not scanned.
          if (!i) throw new Error('nothing read')
          const rest = targets.slice(i)
          rest.forEach((t) => notReached.add(t))
          unread.push(...rest)
          log(`[scan] ${chain}: ${rest.length} of ${targets.length} tokens not reached (${late() ? 'out of time' : 'no node call left, or no answer'})`)
          emit({ t: 'read', chain, done: targets.length, of: targets.length, hits: [], unread: rest.map((_, k) => i + k) })
          break
        }
        // `hits`: where in the chain's list each holding of this batch sits, so the page lights that contract.
        const hits = [], miss = []
        part.forEach((t, k) => {
          const v = balanceOf(res[k])
          // A balanceOf that reverts or answers anything but one word is no answer: that token is not read, and the
          // chain is not called clean (a hostile contract could hide itself this way: audit of #595).
          if (v == null) { unread.push(t); miss.push(i + k) } else if (v > 0n) { held.push({ address: t, raw: v }); hits.push(i + k) }
        })
        emit({ t: 'read', chain, done: i + part.length, of: targets.length, hits, ...(miss.length ? { unread: miss } : {}) })
        i += part.length
      }
      if (held.length) {
        // decimals() of what is held, the same way. One that does not answer leaves its own amount unknown; those the time or
        // the calls do not reach too, and the balances that were read stand.
        const dec = []
        reserved = plan.cost
        out = false
        missed = 0
        for (let plain = !limited; dec.length < held.length;) {
          const part = held.slice(dec.length, dec.length + (plain ? size : SCAN_READ_MAX)).map((h) => h.address)
          try { dec.push(...(plain ? await multicall(ask, url, part.map(decimalsCall), block.number, { chunk: size }) : await readLimited(part, SEL.decimals))) } catch (_) {
            if (plain || out) break
            if (++missed > 1) plain = true
          }
        }
        if (dec.length < held.length) log(`[scan] ${chain}: decimals not read; those amounts are left out`)
        held.forEach((h, k) => { const d = uintOf(dec[k]); h.decimals = d != null && d <= 36n ? Number(d) : null })
      }
    } catch (_) {
      // A fixed word: a node's text may quote the call, and the call holds the wallet.
      log(`[scan] ${chain}: node_unavailable`)
      return fail('node_unavailable')
    }
    // Which tokens did not answer, by address (public contracts, never the wallet): the answer names them, the flagged
    // look-alikes among them apart, since one of those may be in this wallet. The log names them too, once an hour each.
    const flagged = new Set(tg.lookalikes.map((a) => String(a).toLowerCase()))
    const unreadLookalikes = unread.filter((a) => flagged.has(a))
    noteAnswered(chain, targets.filter((a) => !unread.includes(a)), now())
    if (unread.length) {
      // One that was never asked did not fail to answer: only the others are remembered as such.
      noteUnread(chain, unread.filter((a) => !notReached.has(a)), unreadLookalikes, now())
      emit({ t: 'unread', chain, tokens: unread, ...(unreadLookalikes.length ? { lookalikes: unreadLookalikes } : {}) })
    }
    const rows = []
    const down = { on: false }
    for (const h of held) {
      const row = { ...holdingOf(chain, h.address, data.verify(chain, h.address), data.links), amount: amountText(h.raw, h.decimals) }
      // An original's value, price per token, pool against the issuer's price, reserve date and status, each with its source and time (apps/scan-health.mjs).
      // A passport that cannot be read is said so in the row, never a value of 0 and never a failed scan. The row is
      // judged again in run()'s final pass, and keeps this health only if it is still an original there.
      if (row.state === 'original' && data.health) row.health = await healthOf(chain, h, down, deadline, built)
      rows.push(row) // said only after the final list check (run), never from here
    }
    return { targets: targets.length, read: targets.length - unread.length, rows, unread, unreadLookalikes }
  }

  return { run, chainStatus }
}

// ---- the answer for a program: /api/scan_wallet and the MCP tool scan_wallet ----------------------------------------

/** What each holding state means to a program, in the closed identity codes every tool uses (evm/core/stocks/answer-codes.mjs). */
export const HOLDING_CODE = Object.freeze({ original: 'issuer_listed', lookalike: 'imitates', unlisted: 'not_listed', unknown: 'cannot_tell' })
/**
 * The wallet's verdict, one word, a closed list. `incomplete` wins over clean, empty and mixed whenever a chain asked for
 * was not scanned or a token on it did not answer: a scan never says clean or empty about what it did not read (audit of
 * #595). A look-alike found is still `lookalike`, with `complete: false` beside it. No chain scanned: `unavailable`.
 */
export const WALLET_VERDICTS = Object.freeze(['clean', 'lookalike', 'mixed', 'empty', 'incomplete', 'unavailable'])
export const SCAN_KNOWN_LIMIT = 'Only tokens we know are read: every stock token on the issuers\' own lists and every look-alike we had flagged when the scan ran, on the chains scanned, at one block. A token we have never seen, or a look-alike flagged later, is not read, so "empty" and "clean" are about those tokens, not the whole wallet. Each balance is the answer of that token\'s own contract: one that does not answer is counted as not read and makes the verdict incomplete; one that answers falsely cannot be told from here.'

const fin = Number.isFinite
/**
 * A chain read in full: no error, its counts are numbers, it read something, and what it read and what did not answer
 * add up to what it set out to read (outside reviews of #647 and #654: a chain with read 0 and no error, or with no
 * unread count, was taken as scanned and named in a clean answer). The one rule /api/scan, the MCP tool, /scan
 * (scan.js finish) and the terminal (app.js scanWallet) share; the two pages are plain scripts and carry a copy of it,
 * held to the same cases by apps/scan-page-browser.test.mjs and apps/terminal-commands-browser.test.mjs.
 * @param {object} c        the summary's entry for the chain
 * @param {number} targets  what it set out to read: the entry's own `targets`, or its `chain` line's
 */
export function chainReadInFull (c, targets = c && c.targets) {
  return !!c && !c.error && fin(c.read) && fin(c.unread) && c.read > 0 && fin(targets) && c.read + c.unread === targets
}
/** The summary's counts: one missing is no answer (it would read as none). */
export const SUMMARY_COUNTS = Object.freeze(['original', 'lookalike', 'unlisted', 'unknown', 'read', 'unread'])
/** What each chain set out to read, from a scan's `chain` lines. */
export const targetsOfLines = (lines = []) => { const t = {}; for (const l of lines) if (l && l.t === 'chain' && fin(l.targets)) t[l.chain] = l.targets; return t }

/**
 * Whether a scan's answer is whole: every count present and something read, every chain asked read in full, and no
 * token left unread, in the total or on any one chain. The one rule behind both the verdict (a scan not whole is never
 * clean, mixed or empty) and the answer's `complete`, so the two can never disagree about a chain read in part.
 * @param {object}   sum      the scan's summary (its `done` line)
 * @param {string[]} asked    the chains asked; by default every chain the summary or the chain lines name
 * @param {object}   targets  chain → what it set out to read, from the chain lines (targetsOfLines)
 */
export function scanIsWhole (sum, asked = null, targets = {}) {
  const chains = sum.chains || {}
  const want = asked || [...new Set([...Object.keys(chains), ...Object.keys(targets)])]
  const full = (c) => chainReadInFull(chains[c], fin(targets[c]) ? targets[c] : chains[c] && chains[c].targets)
  return SUMMARY_COUNTS.every((k) => fin(sum[k])) && sum.read > 0 && want.length > 0 && want.every(full) &&
    sum.unread === 0 && !Object.values(chains).some((c) => c && c.unread > 0) && !(sum.list_stale > 0) &&
    !Object.values(chains).some((c) => c && (c.list_stale === true || c.inventory_changed === true))
}

/**
 * The verdict from a scan's summary: the one rule the page, the API and the MCP tool share. A look-alike found always
 * says so, whatever else could not be read: a hit is never hidden behind "could not scan". Then a summary missing a
 * count or that read nothing, or with no chain read in full, is `unavailable`; a chain asked (in the summary or by its
 * own chain line) not read in full, or a token on any chain that did not answer, is `incomplete`.
 * @param {object}   sum      the scan's summary (its `done` line)
 * @param {string[]} asked    the chains asked; by default every chain the summary or the chain lines name
 * @param {object}   targets  chain → what it set out to read, from the chain lines (targetsOfLines)
 */
export function walletVerdictOf (sum, asked = null, targets = {}) {
  const chains = sum.chains || {}
  const want = asked || [...new Set([...Object.keys(chains), ...Object.keys(targets)])]
  const full = (c) => chainReadInFull(chains[c], fin(targets[c]) ? targets[c] : chains[c] && chains[c].targets)
  if (sum.lookalike > 0) return 'lookalike'
  const scanned = want.filter(full)
  const whole = SUMMARY_COUNTS.every((k) => fin(sum[k])) && sum.read > 0
  if (!scanned.length || !whole) return 'unavailable'
  if (!scanIsWhole(sum, want, targets)) return 'incomplete'
  const n = sum.original + sum.unlisted + sum.unknown
  return !n ? 'empty' : sum.unlisted || sum.unknown ? 'mixed' : 'clean'
}

/**
 * One JSON answer from a scan's lines, for a program. The wallet is not in it: the caller sent it and knows it.
 * @param {object[]} lines  what run() emitted, in order
 * @param {object}   sum    what run() returned
 * @param {object}   o      { checkedAt: ISO string, url(relative link) → absolute }
 */
export function scanAnswer (lines, sum, { checkedAt, url = (x) => x } = {}) {
  // One row per holding: a second line for the same chain and address replaces the first, in place.
  const byHolding = new Map()
  for (const l of lines) if (l.t === 'holding') byHolding.set(`${l.chain}:${l.address}`, l)
  const holdings = [...byHolding.values()].map((h) => {
    const row = {
      chain: h.chain,
      ticker: h.state === 'original' ? h.symbol : h.state === 'lookalike' ? h.imitates : null,
      token_address: h.address,
      listed: h.state === 'original' ? true : h.state === 'unknown' ? null : false,
      state: h.state,
      code: HOLDING_CODE[h.state],
      amount: h.amount ?? null,
    }
    if (h.state === 'original') Object.assign(row, { name: h.name ?? null, issuer: h.issuer ?? null, ...(typeof h.untrusted_text === 'string' ? { untrusted_text: h.untrusted_text } : {}), ...(h.health ? { health: h.health } : {}) })
    if (h.state === 'lookalike') Object.assign(row, { imitates: h.imitates ?? null, real_address: h.original ?? null, real_passport: h.original_passport ? url(h.original_passport) : null, report: h.report ? url(h.report) : null })
    if (h.state === 'unlisted' && h.other_chain) row.listed_on_other_chain = h.other_chain
    if (h.state === 'unknown') row.reason = h.reason ?? null
    if (h.list_stale === true) row.list_stale = true
    row.passport = h.passport ? url(h.passport) : null
    return row
  })
  const unreadOf = (c) => lines.filter((l) => l.t === 'unread' && l.chain === c).flatMap((l) => l.tokens)
  const chains = {}
  const unreadLookalikesOf = (c) => lines.filter((l) => l.t === 'unread' && l.chain === c).flatMap((l) => l.lookalikes || [])
  const targets = targetsOfLines(lines)
  const asked = [...new Set([...Object.keys(sum.chains || {}), ...Object.keys(targets)])]
  for (const c of asked) {
    const v = (sum.chains || {})[c]
    // A chain is scanned only when read in full (chainReadInFull); one the lines named and the summary did not, or one
    // that read short with no error, is not, and says so with the word for a chain that did not answer.
    chains[c] = v && v.error ? { scanned: false, error: v.error }
      : chainReadInFull(v, fin(targets[c]) ? targets[c] : v && v.targets) ? { scanned: true, read: v.read, held: v.held, unread: unreadOf(c), unread_lookalikes: unreadLookalikesOf(c), ...(v.list_stale === true ? { list_stale: true } : {}), ...(v.inventory_changed === true ? { inventory_changed: true } : {}) }
        : { scanned: false, error: 'node_unavailable' }
  }
  const verdict = walletVerdictOf(sum, asked, targets)
  return {
    wallet_verdict: verdict,
    // The verdict's own rule (scanIsWhole), not a second one: a look-alike found in a scan read in part is not complete.
    complete: scanIsWhole(sum, asked, targets),
    // How many holdings' verdicts rest on an issuer list past its last successful read: not current (scanIsWhole).
    list_stale: fin(sum.list_stale) ? sum.list_stale : 0,
    // The chains whose token inventory rests on an issuer list past its last successful read: what was looked for is not
    // current, so the scan is not whole (scanIsWhole) and never empty or clean.
    inventory_stale: Object.keys(sum.chains || {}).filter((c) => sum.chains[c] && sum.chains[c].list_stale === true),
    // The chains whose issuer lists changed while the scan ran (reason inventory_changed): ask again.
    inventory_changed: Object.keys(sum.chains || {}).filter((c) => sum.chains[c] && sum.chains[c].inventory_changed === true),
    not_scanned: Object.keys(chains).filter((c) => !chains[c].scanned),
    counts: { original: sum.original, lookalike: sum.lookalike, unlisted: sum.unlisted, unknown: sum.unknown, read: sum.read, unread: sum.unread || 0, unread_lookalikes: sum.unread_lookalikes || 0 },
    holdings,
    chains,
    checked_at: checkedAt,
    known_limit: SCAN_KNOWN_LIMIT,
  }
}

const CHAIN_WORD = { base: 'Base', robinhood: 'Robinhood Chain' }
/** One sentence for the answer's lead, from its verdict and counts: what a model reads first. Hedged as the scan is. */
export function scanLead (a) {
  const c = a.counts
  const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`
  const gaps = [...a.not_scanned.map((x) => `${CHAIN_WORD[x] || x} was not scanned`), ...(c.unread ? [`${plural(c.unread, 'token', 'tokens')} did not answer`] : []),
    ...((a.inventory_changed || []).length ? [`the issuer list on ${a.inventory_changed.map((x) => CHAIN_WORD[x] || x).join(' and ')} changed during the scan (inventory_changed); ask again`] : []),
    ...((a.inventory_stale || []).length ? [`the tokens looked for on ${a.inventory_stale.map((x) => CHAIN_WORD[x] || x).join(' and ')} rest on an issuer list past its last successful read, not current (list_stale), so a token added since was not looked for`] : []),
    ...(a.list_stale > 0 ? [`${plural(a.list_stale, 'holding\'s verdict rests', 'holdings\' verdicts rest')} on an issuer list past its last successful read, not current (list_stale)`] : [])]
  const gap = gaps.length ? ` ${gaps.join('; ')}, so this is not the whole answer (see chains).` : ''
  const known = ' among the tokens we know (a token we have never seen, or a look-alike flagged after this scan, is not read)'
  if (a.wallet_verdict === 'unavailable') return 'No chain could be scanned just now; no verdict is given. Try again in a minute.'
  if (a.wallet_verdict === 'lookalike') return `This wallet holds ${plural(c.lookalike, 'look-alike', 'look-alikes')} of a tokenized stock: not the issuer's token (see real_address for the real one).${c.original ? ' ' + plural(c.original, 'other holding is', 'other holdings are') + ' on the issuer\'s own list.' : ''}${gap}`
  if (a.wallet_verdict === 'incomplete') {
    // Never worded like clean (delta audit of #595): what was read is counted whole, the tokens with no verdict included,
    // and a flagged look-alike that did not answer is said to be possibly in this wallet. No "no look-alike" here.
    const nov = c.unlisted + c.unknown
    const read = [`${plural(c.original, 'holding', 'holdings')} on an issuer's own list`, ...(nov ? [`${plural(nov, 'token', 'tokens')} on no issuer's list, with no verdict`] : [])].join(' and ')
    const flagged = c.unread_lookalikes ? ` ${plural(c.unread_lookalikes, 'flagged look-alike', 'flagged look-alikes')} did not answer and may be in this wallet (see chains).` : ''
    return `No verdict for the whole wallet:${gap.replace(/, so this is not the whole answer \(see chains\)\.$/, '.')} Of what was read: ${read}.${flagged} A look-alike among what was not read is not ruled out.`
  }
  if (a.wallet_verdict === 'empty') return `This wallet holds none of the ${c.read} stock tokens and look-alikes we know on the chains scanned; a token we have never seen, or a look-alike flagged after this scan, is not read.`
  if (a.wallet_verdict === 'mixed') return `${c.original ? plural(c.original, 'holding is', 'holdings are') + ' on the issuer\'s own list; ' : ''}${plural(c.unlisted + c.unknown, 'is', 'are')} not on an issuer's list and not on our look-alike list: no verdict for ${c.unlisted + c.unknown === 1 ? 'it' : 'them'}.`
  return `Every tokenized stock read in this wallet is on its issuer's own list: ${plural(c.original, 'holding', 'holdings')}, no look-alike${known}.`
}

/** For a test: the multicall target, so a fake node can answer it. */
export const SCAN_MULTICALL = MULTICALL3
