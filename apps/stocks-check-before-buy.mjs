// apps/stocks-check-before-buy.mjs: check_before_buy for the site and its MCP server. One call, ALLOW, DENY or UNKNOWN for
// a planned purchase of a tokenized stock, under a policy, with each rule's evidence (evm/core/stocks/check-before-buy.mjs
// decides; docs/how-to/check-before-buy.md shows an agent using it).
//
// It asks nothing new of the world: the verdict, the quote and the dry run are simulate_buy's (apps/stocks-simulate.mjs,
// through the site's simulateOf, which charges and refunds the same way), and the reference, the depth, the multiplier
// and the pool life are the passport's, from memory. This module only orders the two calls and hands both answers to
// the pure decision. apps/stocks-web.mjs and apps/stocks-mcp-http.mjs mount it with one line each.
//
// ⚠ THE WALLET IS simulate_buy's AND GOES NOWHERE ELSE. It travels in a POST body or MCP arguments only (a URL is
//   written to the web server's log), reaches the aggregator and the node through simulate_buy for this one answer, and
//   is never echoed: the answer says only `wallet_checked: true`.
// ⚠ BUSY IS NOT UNKNOWN. A quote source over its share answers 503 with Retry-After, as simulate_buy does: the caller
//   asks again in seconds, rather than reading "unknown" as a property of the token.

import { answerFirst, refusedAs } from './answer-first.mjs'
import { ownErrorOf, busyTailOf } from './mcp-errors.mjs'
import { withNextBody, bodyWithFix } from './next-steps-web.mjs'
import {
  parseInput, policyFromQuery, simulateArgsOf, assemble, assembleNoVerdict, unitsOf, DEFAULT_POLICY, POLICY_FIELDS, FIXED_RULES, TICKER_REFUSALS,
  DEFAULT_MAX_PRICE_IMPACT, MAX_PRICE_IMPACT_MAX, REFERENCE_AGE_MIN_S, REFERENCE_AGE_MAX_S, LIQUIDITY_MAX_USD, WALLET_IN_URL, KEY_WARNING, CHAIN_ERROR,
} from '../evm/core/stocks/check-before-buy.mjs'
import { resolveTokenArg, tickerRefusalBody, tickerRefusalSentence, withAlsoListed } from '../evm/core/stocks/ticker-arg.mjs'
import { looksLikeKey, USD_MIN, USD_MAX, SLIPPAGE_MIN, SLIPPAGE_MAX, DEFAULT_SLIPPAGE_BPS, MAX_PREMIUM_MAX, SIMULATE_UNITS, SIMULATE_WALLET_UNITS } from '../evm/core/stocks/simulate.mjs'
import { EXAMPLE_TOKEN } from '../scripts/stocks/passport-mcp.mjs'
import { signedAskOf, NONCE, NONCE_ERROR, SIGNING_OFF_ERROR } from './signed-verdicts.mjs'
import { chainsFor } from '../evm/core/stocks/chains.mjs'
import { tag5xx, carry5xx, caughtReason } from './server-5xx-reasons.mjs'

export const CHECK_PATH = '/api/check_before_buy'
export { TICKER_REFUSALS }

// The refusal sentence is the shared one (evm/core/stocks/ticker-arg.mjs), said here for the tests and the docs.
export { tickerRefusalSentence }
export const CHECK_MAX_BODY = 1024
/** A server without the search: a ticker is not taken, an address is (review of #539: never "not available"). */
export const TICKER_NOT_TAKEN = 'a ticker is not taken on this server; pass the token\'s contract address (find_stock_token gives it)'

/**
 * ⚠ THE RESOLVED ADDRESS IS SAID FIRST (review of #539). An agent that already holds a look-alike copying the ticker
 *   asks by ticker and gets ALLOW for the issuer's contract: the answer must say, at the top and in its first sentence,
 *   which contract the decision is for, or the agent buys the one it had. `token_address` is that contract; the
 *   sentence names it and says the decision holds for it alone. Only the address and the chain's name enter the
 *   sentence: never the caller's ticker, never a symbol.
 */
export function withResolved (body, input) {
  if (!input.ticker || !body || typeof body !== 'object') return body
  const where = CHAIN_NAME_OF[input.chain] || 'this chain'
  const lead = `The ticker resolved to ${input.token} on ${where}; this answer is for that exact contract only, and a contract at any other address is not covered by it.`
  // After the decision's own first sentence, never before it (review of #539, r2): an agent quoting the opening sentence
  // quotes ALLOW, DENY or UNKNOWN, not a sentence that reads like a clean bill for the contract.
  const sum = typeof body.summary === 'string' ? body.summary : null
  // The decision's sentence ("ALLOW for …", "DENY for …", "UNKNOWN for …"), which a market note may precede.
  const at = sum ? sum.search(/\b(ALLOW|DENY|UNKNOWN) for /) : -1
  const cut = at < 0 ? -1 : sum.indexOf('. ', at)
  const summary = sum == null ? null : cut < 0 ? `${sum} ${lead}` : `${sum.slice(0, cut + 1)} ${lead} ${sum.slice(cut + 2)}`
  return withAlsoListed({ ...body, token_address: input.token, resolved_from_ticker: input.ticker, ...(summary != null ? { summary } : {}) }, input.also_listed, input.token)
}
const CHAIN_NAME_OF = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
export { unitsOf }

/**
 * @param {object} o
 * @param {function} o.simulate  (args, ctx) → simulate_buy's { status, body, busy?, headers? } (the site's simulateOf)
 * @param {function} o.passport  (chain, address) → { status, body, current? } (the site's passportOf; current is
 *   currentOf the issuer's record from the same read of the list)
 * @param {function} [o.find]    (chain, query) → the site's search with its held records (simulate_buy's own data.find), for
 *   a ticker; without it a ticker is refused as not available
 * @param {function} [o.now]
 * @param {string} [o.origin]    the public site, for the links
 */
// `unreadReason(chain)`: why the issuer's list cannot be searched, for the day's 5xx count (apps/server-5xx-reasons.mjs);
// without it such a 503 is counted as `other`.
export function createChecker ({ simulate, passport, find = null, now = Date.now, origin = 'https://proofofstock.com', unreadReason = null }) {
  const linksOf = (i) => ({
    simulate: `${origin}/api/simulate?chain=${i.chain}&token=${i.token}&usd=${i.usd}`,
    passport: `${origin}/api/passport?chain=${i.chain}&address=${i.token}`,
    docs: `${origin}/docs/how-to/check-before-buy.md`,
  })
  /** One answer. `raw` is checked here; the caller has charged unitsOf(raw) already, simulateOf refunds a busy one. */
  async function run (raw, { fromText = false, ip = null, charge = null, startedAt = null, partner = false, partnerId = null, look = false, seen = null } = {}) {
    // `seen`: as simulate_buy's (apps/stocks-simulate.mjs), one for both.
    const once = (k, read) => (!seen ? read() : Object.hasOwn(seen, k) ? seen[k] : (seen[k] = read()))
    const p = parseInput(raw, { fromText })
    if (p.error) return { status: 400, body: { error: p.error } }
    let input = p.input
    // A ticker is resolved first, by the search simulate_buy resolves it with (resolveTicker over find): exactly one
    // issuer-listed token, or a refusal with the candidates. From here on the answer is about that address only.
    if (!input.byAddress) {
      if (typeof find !== 'function') return { status: 400, body: { error: TICKER_NOT_TAKEN, code: 'bad_arguments' } }
      let t
      try { t = once('check_ticker', () => resolveTokenArg(find, input.chain, input.token, { prefer: 'checked' })) } catch (e) { return tag5xx({ status: 503, body: { error: e && e.public ? e.message : 'registry unavailable' }, headers: { 'retry-after': '30' } }, caughtReason(e, () => (typeof unreadReason === 'function' ? unreadReason(input.chain) : 'other'))) }
      if (t.refusal) return { status: 400, body: tickerRefusalBody(t, input.chain) }
      input = { ...input, token: t.address, ticker: input.token, byAddress: true, ...(t.also_listed ? { also_listed: t.also_listed } : {}) }
    }
    const sim = await simulate(simulateArgsOf(input), { ip, charge, startedAt, partner: partner === true, partnerId, look, seen })
    const passportNow = () => once('check_passport', () => passport(input.chain, input.token))
    if (!sim) { try { await passportNow() } catch (_) { /* read again after the payment, and said as not read */ } return null }
    if (sim.busy) return sim
    // Only the two 503s that ARE a fact about the token become a decision: the issuer's list could not be read, or it
    // names the address while the chain does not back it. Any other 503 (a list read again mid-answer, a registry not
    // loaded yet) is passed on as it is, to be asked again (outside review, 01.12).
    const sb = sim.body || {}
    if (sim.status === 503 && ((typeof sb.reason === 'string' && sb.reason) || sb.error === 'registry unavailable')) { const nb = assembleNoVerdict({ input, body: sb, now: now(), links: linksOf(input) }); return { status: 200, ...(nb.decision === 'unknown' ? { refused: 503 } : {}), body: withResolved(nb, input) } }
    if (sim.status !== 200) return carry5xx(sim, { status: sim.status, body: sim.body, ...(sim.headers ? { headers: sim.headers } : {}) })
    // The passport after the quote, from memory: a list read again in between is caught by the list-proof comparison.
    // With it, the issuer's record from the same read of the list (`current`, currentOf): the halt and the pending
    // multiplier as the list says them now, beside the reading's.
    let pass = null, current = null
    try { const pp = await passportNow(); pass = pp && pp.status === 200 ? pp.body : null; current = pass && pp.current ? pp.current : null } catch (_) { pass = null; current = null }
    const body = assemble({ input, sim: sim.body, passport: pass, current, now: now(), links: linksOf(input) })
    return { status: 200, body: withResolved(body, input) }
  }
  /**
   * The refusal the check would give from memory, before any quote or node, or null: asked before a payment is taken. A
   * `deny` is no refusal, it is what the check is asked for; an `unknown` because the issuer's list could not be read is.
   */
  async function look (raw, { fromText = false, ip = null, seen = null } = {}) {
    const r = await run(raw, { fromText, ip, seen, look: true })
    return r && refusedAs(r) ? r : null
  }
  return { run, look }
}

const CHECK_HEADERS = Object.freeze({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'cache-control': 'no-store' })

/**
 * GET /api/check_before_buy without a wallet (the policy as flat query fields), POST with one (a JSON body, the policy
 * as an object). The same rules as /api/simulate: no wallet in a URL, nothing in the URL of a POST, a 1 KB JSON body.
 * @param {object} d  the site's own helpers: { checker, limitGate, readJsonBody, send, clientIp, now }
 */
// `signed`: null, or (answer body, nonce) → the signed verdict's fields, when this server signs (apps/signed-verdicts.mjs).
// Then `signed` and `nonce` are this route's own arguments, taken out before the check's parser sees them and charged
// nothing: the call costs what it costs without them. Null (this server does not sign now), either one is refused with
// a 400 that names signing_off.
// `early`: null, or (req, res, units) → true when the site's rule for a refusal answered before the gate lets this one be
// answered now (apps/stocks-web.mjs earlyAllowed: no key unit, no pass minute, never a 402 or a payment taken; counted
// on the free minute as the gate would). An unknown chain goes that way: a request for a chain not served is refused
// first and costs nothing a client paid for. Every other refusal still costs its one unit, as below.
// `giveBack`: (req, charge, status) → gives a refused call's units back to a key or a pass (apps/stocks-web.mjs).
// `refusalGate`: null, or (req, res, { units, cors }) → true when the route may send a refusal that costs its unit
// (apps/stocks-web.mjs refusalGate: a key is charged it and a pass holder's minute counts it, as through the gate; a
// client with neither has it counted on its free minute while room is left and is answered the 400 past it, never the
// pass's 402 and never a payment taken). Null: the plain gate, as before.
export function createCheckRoute ({ checker, limitGate, readJsonBody, send, clientIp, now = Date.now, signed = null, early = null, refusalGate = null, giveBack = () => {} }) {
  return async function routeCheck (req, res, url) {
    const startedAt = now()
    if (req.method === 'OPTIONS') return send(res, 204, '', 'text/plain', CHECK_HEADERS)
    let raw, fromText = true
    // A refused call costs one unit, as on MCP (batchUnits): refusals are not a free way to probe the parser. Never a 402
    // and never a payment taken for it: a request that could only be refused is that 400 (refusalGate).
    const mayRefuse = refusalGate
      ? () => refusalGate(req, res, { units: 1, cors: CHECK_HEADERS })
      : async () => !(await limitGate(req, res, { units: 1, cors: CHECK_HEADERS }))
    const refuse = async (status, error) => { if (!(await mayRefuse())) return; return send(res, status, bodyWithFix('check_before_buy', status, { error }), undefined, CHECK_HEADERS) }
    // A signature asked of a server that does not sign now: the same refusal, with its closed reason beside the words.
    const refuseOff = async () => { if (!(await mayRefuse())) return; return send(res, 400, bodyWithFix('check_before_buy', 400, { error: SIGNING_OFF_ERROR, signed_verdict_refused: 'signing_off' }), undefined, CHECK_HEADERS) }
    let signedAsk = false, nonce = null
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.searchParams.has('wallet')) return refuse(400, WALLET_IN_URL)
      const q = Object.fromEntries(url.searchParams)
      // signed=1 and nonce: the same reading as /verify's (signedAskOf). Asked of a server that does not sign now: 400,
      // signing_off, never the answer without the statement it asked for.
      if (Object.hasOwn(q, 'signed') || Object.hasOwn(q, 'nonce')) {
        const sa = signedAskOf(url.searchParams, Boolean(signed))
        if (sa.error) return sa.error.signed_verdict_refused ? refuseOff() : refuse(400, sa.error.error)
        signedAsk = sa.ask; nonce = sa.nonce; delete q.signed; delete q.nonce
      }
      raw = policyFromQuery(q)
    } else if (req.method === 'POST') {
      if (url.search) return refuse(400, 'POST the arguments as a JSON body, with nothing in the URL')
      const b = await readJsonBody(req, CHECK_MAX_BODY)
      if (b.status) return refuse(b.status, b.error)
      raw = b.json
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && (Object.hasOwn(raw, 'signed') || Object.hasOwn(raw, 'nonce'))) {
        const { signed: ask, nonce: n, ...rest } = raw
        // "signed": false alone asks for nothing: answered as without it, signing on or off (outside review, 17.12).
        if (!signed && !(ask === false && n === undefined)) return refuseOff()
        if (ask !== undefined && typeof ask !== 'boolean') return refuse(400, 'signed must be true or false')
        if (n !== undefined && ask !== true) return refuse(400, 'nonce needs signed: true')
        if (n !== undefined && (typeof n !== 'string' || !NONCE.test(n))) return refuse(400, NONCE_ERROR)
        signedAsk = ask === true; nonce = n ?? null; raw = rest
      }
      fromText = false
    } else return send(res, 405, { error: 'method not allowed' }, undefined, { ...CHECK_HEADERS, allow: 'GET, HEAD, POST, OPTIONS' })
    const p = parseInput(raw, { fromText })
    // An unknown chain, before the gate: the same 400, words and headers as refuse gives it, without the gate's charge.
    if (p.error === CHAIN_ERROR && early && early(req, res, 1)) return send(res, 400, bodyWithFix('check_before_buy', 400, { error: p.error }), undefined, CHECK_HEADERS)
    if (p.error) return refuse(400, p.error)
    const charge = {}
    const who = {}
    const seen = {}
    const first = answerFirst({ refused: refusedAs, look: () => checker.look(raw, { fromText, ip: clientIp(req), seen }), make: () => checker.run(raw, { fromText, ip: clientIp(req), charge, startedAt, partner: who.partner === true, partnerId: who.partnerId ?? null, seen }) })
    if (await limitGate(req, res, { units: unitsOf(raw), cors: CHECK_HEADERS, charge, who, refuses: first.refuses })) return
    const r = await first.answer()
    if (refusedAs(r)) giveBack(req, charge, refusedAs(r))
    if (signedAsk && r.status === 200) r.body = { ...r.body, ...await signed(r.body, nonce) }
    return send(carry5xx(r, res), r.status, withNextBody('check_before_buy', r, p.input), undefined, { ...CHECK_HEADERS, ...(r.headers || {}) })
  }
}

// ── MCP ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CHAINS_ENUM = [...chainsFor('check_before_buy')]
const num = (description, o = {}) => ({ type: ['number', 'null'], ...o, description })
/**
 * The tool, as the MCP server lists it. Like simulate_buy it reaches outside for a quote, so it is not idempotent; it
 * changes nothing and signs nothing.
 */
export const CHECK_TOOLS = Object.freeze([
  {
    name: 'check_before_buy',
    description: `Call once, right before buying a tokenized stock, with the chain, a ticker or contract address and the dollar amount: may I buy it for that amount under my limits? Returns ALLOW, DENY or UNKNOWN for that exact contract and dollar amount, with every rule's value, limit and evidence. Use check_before_buy when you need a decision before a purchase of a tokenized stock; it runs simulate_buy and reads get_stock_passport inside, so call it alone, and use simulate_buy only for the quote and dry run without a decision. The whole check is one call, {chain, token, usd}, for example {"chain": "base", "token": "TSLA", "usd": 100}, where token is the contract address or a ticker that matches exactly one issuer-listed token on that chain (several or none is refused with the candidates, never guessed). With a ticker, token_address and the first sentence name the contract it resolved to: the decision is for that contract alone, never one you already hold at another address. Always checked, never turned off: the contract is on the issuer's own list for the chain and the chain backs it, it is not a look-alike, the issuer reports no halt, and the issuer's on-chain transfer rules do not refuse the buyer (Base: B20; Robinhood Chain: the token's own paused(), and with a wallet the dry run). Limits from the policy, defaults in brackets, each described in the schema: max_premium [0.03], max_reference_age_s [3600], min_liquidity_usd [50000], max_price_impact [0.02], require_dry_run [false], multiplier_not_pending [true], pool_not_drained_24h [true], strict [true on Base, false on Robinhood Chain]; a number set to null turns that rule off. On Base strict is on by default: a rule that holds only because there is nothing to read (Base halts and pending multipliers: basis not_reported) is unknown instead, so a Base answer is never ALLOW today (code buy_unverified, action ask_human: ask your human, do not retry on your own); strict: false, sent explicitly, is the weaker check under which they hold unchecked. Coinbase may change a Base multiplier with no notice: read it again right before you sign. buy_unverified also covers a token another issuer lists, and a missing wallet (next: pass_wallet). On UNKNOWN, unchecked_detail says what clears each unread rule (human_only, market_open, retry, wallet_address, other_issuer, other_rule), and human_question, set when action is ask_human, is the question to pass to your human word for word; send strict: false only when they reply "weaker check" ("stop": no buy; a plain yes is neither: ask again). One rule only a human clears is enough for buy_unverified and ask_human, even while other rules wait for time; next then gives ask_human first and the timed re-check after it. A rule that cannot be checked is unknown and makes the decision UNKNOWN, never ALLOW; a failed rule makes it DENY. Nothing is signed or sent; never pass a private key. Costs 10 units of the rate limit, 15 with a wallet. ALLOW holds until valid_until and no longer; before you sign, compare code_fingerprint with eth_getCode on your own node (null: check again right before signing). ALLOW is the policy's word, not advice. A token on a list that publishes no pause state (Ondo's, Dinari's) is never ALLOW: its pause is unknown, simulate_buy refuses it as paused_unknown, and that stays so until the issuer publishes one. Every rule: https://proofofstock.com/docs/how-to/check-before-buy.md`,
    inputSchema: { type: 'object', properties: {
      chain: { type: 'string', enum: CHAINS_ENUM, description: 'which chain and issuer list: base (Coinbase\'s list, USDC) or robinhood (Robinhood Chain, Robinhood\'s list, USDG)' },
      token: { type: 'string', maxLength: 42, pattern: '^(0x[0-9a-fA-F]{40}|(?!0[xX])[A-Za-z0-9.\\-]{1,16})$', description: 'the token to be bought: its contract address, or a ticker or ISIN (TSLA, TSLAc) that must match exactly one issuer-listed token on that chain; several or none is refused with the candidates, never guessed' },
      usd: { type: 'number', minimum: USD_MIN, maximum: USD_MAX, description: `the amount to spend in the chain's dollar stable, ${USD_MIN} to ${USD_MAX}, at most 2 decimals` },
      slippage_bps: { type: 'integer', minimum: SLIPPAGE_MIN, maximum: SLIPPAGE_MAX, description: `the slippage for the quote's minimum received, ${SLIPPAGE_MIN} to ${SLIPPAGE_MAX}; default ${DEFAULT_SLIPPAGE_BPS}` },
      wallet: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'optional: the buyer\'s PUBLIC wallet address, for the dry run and the issuer\'s transfer rules for that wallet; never a private key. It is sent to KyberSwap\'s swap builder and the chain\'s node for this one answer and kept nowhere; leave it out and no address leaves this server.' },
      policy: { type: 'object', additionalProperties: false, description: `optional: limits over the defaults; the fixed rules (${FIXED_RULES.join(', ')}) cannot be named here`, properties: {
        max_premium: num(`the most the effective price may sit from the issuer's reference, as a fraction, 0 to ${MAX_PREMIUM_MAX}; null turns the rule off`, { minimum: 0, maximum: MAX_PREMIUM_MAX }),
        max_reference_age_s: { type: ['integer', 'null'], minimum: REFERENCE_AGE_MIN_S, maximum: REFERENCE_AGE_MAX_S, description: `the oldest the issuer's reference may be, in seconds, ${REFERENCE_AGE_MIN_S} to ${REFERENCE_AGE_MAX_S}; null turns the rule off` },
        min_liquidity_usd: num(`the least the deepest pool must hold, in US dollars, 0 to ${LIQUIDITY_MAX_USD}; null turns the rule off`, { minimum: 0, maximum: LIQUIDITY_MAX_USD }),
        max_price_impact: num(`the most the effective price may sit above a pool mid read with the quote, as a fraction, 0 to ${MAX_PRICE_IMPACT_MAX} (default ${DEFAULT_MAX_PRICE_IMPACT}); null turns the rule off`, { minimum: 0, maximum: MAX_PRICE_IMPACT_MAX }),
        require_dry_run: { type: 'boolean', description: 'true: no ALLOW without a wallet and a dry run that would succeed' },
        multiplier_not_pending: { type: 'boolean', description: 'false: a pending change of the share multiplier does not deny. On Base, Coinbase may change the multiplier with no notice and its token list carries no pending multiplier, so true there means none published, not none coming; a dividend or split it has announced is in the rule\'s evidence (corporate_actions) and does not deny' },
        strict: { type: 'boolean', description: 'true: an enforced rule that holds only because the token list this check reads does not say (basis not_reported: Base halts and pending multipliers) is unknown, reason no_source; default true on Base (send false explicitly for the weaker check, a human\'s choice), false on Robinhood Chain, where it changes nothing' },
        pool_not_drained_24h: { type: 'boolean', description: 'true (the default): deny when the quoted or deepest pool dropped, drained or disappeared in the last 24 hours (unknown where pool life does not track the pool: under its $10,000 floor, or no reading; unknown, pool_down, when the tracked pool is drained or gone already); false turns it off' },
      } },
    }, required: ['chain', 'token', 'usd'], additionalProperties: false, examples: [{ chain: EXAMPLE_TOKEN.chain, token: EXAMPLE_TOKEN.address, usd: 100 }, { chain: EXAMPLE_TOKEN.chain, token: EXAMPLE_TOKEN.symbol, usd: 100 }] },
    annotations: { title: 'Allow or deny a planned purchase under a policy', readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
])
const fieldsOk = Object.keys(CHECK_TOOLS[0].inputSchema.properties.policy.properties).every((k) => Object.hasOwn(POLICY_FIELDS, k))
if (!fieldsOk) throw new Error('check_before_buy: the tool schema names a policy field the core does not take')

/** A private key anywhere in the arguments, the policy included: refused before anything else, never echoed. */
export const keyIn = (args) => looksLikeKey(args) || Boolean(args && typeof args.policy === 'object' && args.policy && looksLikeKey(args.policy))
export { KEY_WARNING }

/**
 * The MCP call: { content, structuredContent } or an error result, through the server's own `text` and `fail`.
 * @param {function|undefined} check  (args, ctx) → { status, body } (the site's checker.run)
 */
export async function checkToolCall (check, args, ctx, { text, fail, passOffer = null }) {
  const busyTail = busyTailOf(passOffer)
  const r = check ? await check(args, ctx) : { status: 503, body: { error: 'check_before_buy is not available on this server' } }
  if (r.status === 400 && TICKER_REFUSALS.includes(r.body?.reason)) {
    // Our own sentence (tickerRefusalSentence: count and addresses only) and the candidates as data.
    const b = r.body
    return { content: [{ type: 'text', text: b.error }], structuredContent: { code: 'bad_arguments', action: 'fix_arguments', error: b.error, reason: b.reason, candidates: Array.isArray(b.candidates) ? b.candidates : [] }, isError: true }
  }
  if (r.status !== 200) {
    const b = r.body || {}
    // A service's text is said only when it is one of our own sentences (apps/mcp-errors.mjs), with no default to the raw text.
    const e = ownErrorOf(b, r.status)
    return fail(e.text + busyTail(b), e.code)
  }
  return text(r.body, r.body.summary)
}
