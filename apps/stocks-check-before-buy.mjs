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

import { ownErrorOf, busyTailOf } from './mcp-errors.mjs'
import {
  parseInput, policyFromQuery, simulateArgsOf, assemble, assembleNoVerdict, unitsOf, DEFAULT_POLICY, POLICY_FIELDS, FIXED_RULES,
  DEFAULT_MAX_PRICE_IMPACT, MAX_PRICE_IMPACT_MAX, REFERENCE_AGE_MIN_S, REFERENCE_AGE_MAX_S, LIQUIDITY_MAX_USD, WALLET_IN_URL, KEY_WARNING,
} from '../evm/core/stocks/check-before-buy.mjs'
import { looksLikeKey, USD_MIN, USD_MAX, SLIPPAGE_MIN, SLIPPAGE_MAX, DEFAULT_SLIPPAGE_BPS, MAX_PREMIUM_MAX, SIMULATE_UNITS, SIMULATE_WALLET_UNITS } from '../evm/core/stocks/simulate.mjs'
import { EXAMPLE_TOKEN } from '../scripts/stocks/passport-mcp.mjs'

export const CHECK_PATH = '/api/check_before_buy'
export const CHECK_MAX_BODY = 1024
export { unitsOf }

/**
 * @param {object} o
 * @param {function} o.simulate  (args, ctx) → simulate_buy's { status, body, busy?, headers? } (the site's simulateOf)
 * @param {function} o.passport  (chain, address) → { status, body, current? } (the site's passportOf; current is
 *   currentOf the issuer's record from the same read of the list)
 * @param {function} [o.now]
 * @param {string} [o.origin]    the public site, for the links
 */
export function createChecker ({ simulate, passport, now = Date.now, origin = 'https://proofofstock.com' }) {
  const linksOf = (i) => ({
    simulate: `${origin}/api/simulate?chain=${i.chain}&token=${i.token}&usd=${i.usd}`,
    passport: `${origin}/api/passport?chain=${i.chain}&address=${i.token}`,
    docs: `${origin}/docs/how-to/check-before-buy.md`,
  })
  /** One answer. `raw` is checked here; the caller has charged unitsOf(raw) already, simulateOf refunds a busy one. */
  async function run (raw, { fromText = false, ip = null, charge = null, startedAt = null, partner = false } = {}) {
    const p = parseInput(raw, { fromText })
    if (p.error) return { status: 400, body: { error: p.error } }
    const input = p.input
    const sim = await simulate(simulateArgsOf(input), { ip, charge, startedAt, partner: partner === true })
    if (sim.busy) return sim
    // Only the two 503s that ARE a fact about the token become a decision: the issuer's list could not be read, or it
    // names the address while the chain does not back it. Any other 503 (a list read again mid-answer, a registry not
    // loaded yet) is passed on as it is, to be asked again (outside review, 01.12).
    const sb = sim.body || {}
    if (sim.status === 503 && ((typeof sb.reason === 'string' && sb.reason) || sb.error === 'registry unavailable')) return { status: 200, body: assembleNoVerdict({ input, body: sb, now: now(), links: linksOf(input) }) }
    if (sim.status !== 200) return { status: sim.status, body: sim.body, ...(sim.headers ? { headers: sim.headers } : {}) }
    // The passport after the quote, from memory: a list read again in between is caught by the list-proof comparison.
    // With it, the issuer's record from the same read of the list (`current`, currentOf): the halt and the pending
    // multiplier as the list says them now, beside the reading's.
    let pass = null, current = null
    try { const pp = await passport(input.chain, input.token); pass = pp && pp.status === 200 ? pp.body : null; current = pass && pp.current ? pp.current : null } catch (_) { pass = null; current = null }
    return { status: 200, body: assemble({ input, sim: sim.body, passport: pass, current, now: now(), links: linksOf(input) }) }
  }
  return { run }
}

const CHECK_HEADERS = Object.freeze({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'cache-control': 'no-store' })

/**
 * GET /api/check_before_buy without a wallet (the policy as flat query fields), POST with one (a JSON body, the policy
 * as an object). The same rules as /api/simulate: no wallet in a URL, nothing in the URL of a POST, a 1 KB JSON body.
 * @param {object} d  the site's own helpers: { checker, limitGate, readJsonBody, send, clientIp, now }
 */
export function createCheckRoute ({ checker, limitGate, readJsonBody, send, clientIp, now = Date.now }) {
  return async function routeCheck (req, res, url) {
    const startedAt = now()
    if (req.method === 'OPTIONS') return send(res, 204, '', 'text/plain', CHECK_HEADERS)
    let raw, fromText = true
    // A refused call costs one unit, as on MCP (batchUnits): refusals are not a free way to probe the parser.
    const refuse = async (status, error) => { if (await limitGate(req, res, { units: 1, cors: CHECK_HEADERS })) return; return send(res, status, { error }, undefined, CHECK_HEADERS) }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.searchParams.has('wallet')) return refuse(400, WALLET_IN_URL)
      raw = policyFromQuery(Object.fromEntries(url.searchParams))
    } else if (req.method === 'POST') {
      if (url.search) return refuse(400, 'POST the arguments as a JSON body, with nothing in the URL')
      const b = await readJsonBody(req, CHECK_MAX_BODY)
      if (b.status) return refuse(b.status, b.error)
      raw = b.json
      fromText = false
    } else return send(res, 405, { error: 'method not allowed' }, undefined, { ...CHECK_HEADERS, allow: 'GET, HEAD, POST, OPTIONS' })
    const p = parseInput(raw, { fromText })
    if (p.error) return refuse(400, p.error)
    const charge = {}
    const who = {}
    if (await limitGate(req, res, { units: unitsOf(raw), cors: CHECK_HEADERS, charge, who })) return
    const r = await checker.run(raw, { fromText, ip: clientIp(req), charge, startedAt, partner: who.partner === true })
    return send(res, r.status, r.body, undefined, { ...CHECK_HEADERS, ...(r.headers || {}) })
  }
}

// ── MCP ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CHAINS_ENUM = ['base', 'robinhood']
const num = (description, o = {}) => ({ type: ['number', 'null'], ...o, description })
/**
 * The tool, as the MCP server lists it. Like simulate_buy it reaches outside for a quote, so it is not idempotent; it
 * changes nothing and signs nothing.
 */
export const CHECK_TOOLS = Object.freeze([
  {
    name: 'check_before_buy',
    description: `Call right before buying a tokenized stock: may I buy this contract for this dollar amount under my limits? Returns ALLOW, DENY or UNKNOWN, with every rule's value, limit and evidence. Use check_before_buy when you need a decision before a purchase of a tokenized stock: ALLOW, DENY or UNKNOWN for that exact contract and dollar amount, under a policy, with every rule's value, limit and evidence; it runs simulate_buy and reads get_stock_passport inside, so call it alone, and use simulate_buy only for the quote and dry run without a decision. Always checked, never turned off: the contract is on the issuer's own list for the chain (Base: Coinbase; robinhood: Robinhood) and the chain backs it, it is not a look-alike, the issuer reports no halt, and the issuer's on-chain transfer rules do not refuse the buyer (Base: B20; Robinhood Chain: the token's own paused() reads false and, with a wallet, the dry run succeeds; without a wallet that rule is unknown). Set by the policy, defaults in brackets: max_premium of the effective price over the issuer's reference, both ways [${DEFAULT_POLICY.max_premium}]; max_reference_age_s [${DEFAULT_POLICY.max_reference_age_s}] (past the default the rule is unknown, reference_held; past a limit you set, deny); min_liquidity_usd of the deepest pool [${DEFAULT_POLICY.min_liquidity_usd}]; max_price_impact over a pool mid read with the quote (unknown, no_mid_at_quote, where none was read: a route across pools without a yardstick, a Robinhood Chain route that is not one pool a known factory names) [${DEFAULT_POLICY.max_price_impact}]; a fit quote for the size, always, and require_dry_run [false] (with a wallet the dry run is always checked, and a sale of the tokens it bought that reverts denies, sell_reverted, as does one under the router minimum on an exit quoted at its own block, sell_tax_suspected; a sale that was not run or could not be read makes the rule unknown, sell_leg_not_run or sell_leg_unknown, strict or not, so the decision is never ALLOW; a wallet given and no dry run in the answer is unknown too, dry_run_missing); multiplier_not_pending [true]; pool_not_drained_24h [false]; strict [false]: a rule that holds only because there is nothing to read (Base halts and pending multipliers: basis not_reported) is unknown instead. A number set to null turns that rule off. A rule that cannot be checked is unknown, and one unknown rule makes the decision UNKNOWN, never ALLOW; a failed rule makes it DENY. Same inputs and data, same answer. It runs simulate_buy for the quote and the dry run and reads the passport; nothing is signed or sent. Never pass a private key. Costs ${SIMULATE_UNITS} units of the rate limit, ${SIMULATE_WALLET_UNITS} with a wallet. The answer carries valid_until (the verdict's, cut to the quote's life): ALLOW holds until then and no longer. It carries code_fingerprint at checked_block for the token: before you sign, read eth_getCode(token), the slot code_fingerprint names (for a beacon, its implementation()) and eth_getCode(implementation) in one batch from your node and compare; a difference means the contract changed, so do not sign. With code_fingerprint null (code_fingerprint_status unavailable or off) the answer is not bound to the code: read eth_getCode yourself or check again right before signing, as code_fingerprint_note says. ALLOW is the policy's word, not advice. A token on a list that publishes no pause state (Ondo's, Dinari's) is never ALLOW: its pause is unknown, simulate_buy refuses it as paused_unknown, and that stays so until the issuer publishes one.`,
    inputSchema: { type: 'object', properties: {
      chain: { type: 'string', enum: CHAINS_ENUM, description: 'which chain and issuer list: base (Coinbase\'s list, USDC) or robinhood (Robinhood Chain, Robinhood\'s list, USDG)' },
      token: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'the token contract address to be bought (find it from a ticker with find_stock_token first)' },
      usd: { type: 'number', minimum: USD_MIN, maximum: USD_MAX, description: `the amount to spend in the chain's dollar stable, ${USD_MIN} to ${USD_MAX}, at most 2 decimals` },
      slippage_bps: { type: 'integer', minimum: SLIPPAGE_MIN, maximum: SLIPPAGE_MAX, description: `the slippage for the quote's minimum received, ${SLIPPAGE_MIN} to ${SLIPPAGE_MAX}; default ${DEFAULT_SLIPPAGE_BPS}` },
      wallet: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'optional: the buyer\'s PUBLIC wallet address, for the dry run and the issuer\'s transfer rules for that wallet; never a private key' },
      policy: { type: 'object', additionalProperties: false, description: `optional: limits over the defaults; the fixed rules (${FIXED_RULES.join(', ')}) cannot be named here`, properties: {
        max_premium: num(`the most the effective price may sit from the issuer's reference, as a fraction, 0 to ${MAX_PREMIUM_MAX}; null turns the rule off`, { minimum: 0, maximum: MAX_PREMIUM_MAX }),
        max_reference_age_s: { type: ['integer', 'null'], minimum: REFERENCE_AGE_MIN_S, maximum: REFERENCE_AGE_MAX_S, description: `the oldest the issuer's reference may be, in seconds, ${REFERENCE_AGE_MIN_S} to ${REFERENCE_AGE_MAX_S}; null turns the rule off` },
        min_liquidity_usd: num(`the least the deepest pool must hold, in US dollars, 0 to ${LIQUIDITY_MAX_USD}; null turns the rule off`, { minimum: 0, maximum: LIQUIDITY_MAX_USD }),
        max_price_impact: num(`the most the effective price may sit above a pool mid read with the quote, as a fraction, 0 to ${MAX_PRICE_IMPACT_MAX} (default ${DEFAULT_MAX_PRICE_IMPACT}); null turns the rule off`, { minimum: 0, maximum: MAX_PRICE_IMPACT_MAX }),
        require_dry_run: { type: 'boolean', description: 'true: no ALLOW without a wallet and a dry run that would succeed' },
        multiplier_not_pending: { type: 'boolean', description: 'false: a pending change of the share multiplier does not deny' },
        strict: { type: 'boolean', description: 'true: an enforced rule that holds only because the issuer publishes nothing to check (basis not_reported: Base halts and pending multipliers) is unknown, reason no_source; default false' },
        pool_not_drained_24h: { type: 'boolean', description: 'true: deny when the quoted or deepest pool dropped, drained or disappeared in the last 24 hours (unknown where pool life does not track the pool: under its $10,000 floor, or no reading; unknown, pool_down, when the tracked pool is drained or gone already)' },
      } },
    }, required: ['chain', 'token', 'usd'], additionalProperties: false, examples: [{ chain: EXAMPLE_TOKEN.chain, token: EXAMPLE_TOKEN.address, usd: 100 }] },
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
  if (r.status !== 200) {
    const b = r.body || {}
    // A service's text is said only when it is one of our own sentences (apps/mcp-errors.mjs), with no default to the raw text.
    const e = ownErrorOf(b, r.status)
    return fail(e.text + busyTail(b), e.code)
  }
  return text(r.body, r.body.summary)
}
