// @ts-check
// apps/input-first.mjs: the refusals a metered route can give from its query alone, before the rate gate.
//
// A request with an unknown chain, a malformed address or a malformed ticker is refused with a 400 whatever the
// server holds. Asked after the gate (apps/stocks-web.mjs limitGate), the same request could first be charged to a
// partner key, counted on a pass, priced with a 402, or bought a pass with a payment it carried, and only then be told
// its chain is wrong. So these checks run first. Each route's list below is the exact prefix of the checks it runs
// after the gate, in the same order and with the same words: the route code after the gate is unchanged, and for a
// request these checks pass it answers exactly as before.
//
// The query's own form is checked here too where a route checked it after the gate (follow-up of the chain audit,
// 26.12): /verify's signed and nonce, the registry's date, the cases' and pools' since, until and event, and the archive's
// date. Each is still the exact prefix of its route's checks, in its order and words, with one exception said where it
// is: /verify read its list's state (a 503) before signed and nonce, and a request that can only be a 400 is now that 400
// first.
//
// Pure: no state, no clock, no I/O. Everything the server knows is passed in.
import { isIsoTime } from '../scripts/lib/mcp-args.mjs'

/**
 * What a route's own code would answer, as it sends it: the status, the body before the route's decorators, and how the
 * route decorates and heads it.
 * - decorate 'verify_fix': bodyWithFix('verify_stock_tokens', 400, body)
 * - decorate 'passport_next': withNextBody('get_stock_passport', { status: 400, body }, { chain })
 * - decorate null: the body as it is
 * - cors: the route sends access-control-allow-origin: * on it
 * @typedef {{ status: 400, body: Record<string, unknown>, decorate: 'verify_fix' | 'passport_next' | null, cors: boolean }} EarlyRefusal
 */

/**
 * @typedef {object} EarlyContext
 * @property {(chain: string | null) => boolean} known  the route's own chain test, `Boolean(CHAINS[chain])`
 * @property {string[]} chains  Object.keys(CHAINS), in the order the routes name them
 * @property {(chain: string | null) => boolean} [verifies]  the verify route's chain test, where it serves more chains than
 *   the others (apps/stocks-verify-only.mjs); `known` when absent
 * @property {readonly string[]} [verifyChains]  the chains it names then; `chains` when absent
 * @property {(chain: string, address: string | null) => (null | { status: string, body: Record<string, unknown> })} verifyArgs
 *   verifyToken's own argument checks for a chain the route knows: its bad_chain or bad_address, else null
 * @property {() => Record<string, unknown>} bareVerify  the body of a bare /verify (no address): its example and docs
 * @property {RegExp} ticker  the ticker form (evm/core/stocks/ticker-arg.mjs TICKER)
 * @property {(q: URLSearchParams) => (Record<string, unknown> | null)} signed  /verify's signed and nonce as the route reads
 *   them (apps/signed-verdicts.mjs signedAskOf with this server's signing state): its 400 body, else null
 * @property {(date: string) => (string | null)} registryDate  the registry's own words for a date that is not a real day
 *   (apps/stocks-history.mjs registryDateError), else null
 * @property {(date: string | null) => (string | null)} archiveDate  /api/archive/at's words for its date (not a real day,
 *   or a day in the future by the server's clock: apps/stocks-archive.mjs archiveDateError), else null
 * @property {readonly string[]} poolEvents  the pool events /api/history/pools takes (evm/core/stocks/pool-life.mjs)
 */

/** The case events /api/history/cases takes, in the words it names them (the route reads this list too). */
export const CASE_EVENTS = Object.freeze(['opened', 'kind_changed', 'listed', 'gone'])

/** The routes this module answers for, as their path below the base path. */
export const EARLY_ROUTES = Object.freeze(['/verify', '/api/verify', '/api/passport', '/api/find', '/api/overview', '/api/impostors', '/api/history/cases', '/api/history/registry', '/api/history/pools', '/api/archive/at'])

const HEX40 = /^0x[0-9a-fA-F]{40}$/
const HEX40_LOWER = /^0x[0-9a-f]{40}$/

/**
 * @param {readonly string[]} chains
 * @returns {string}
 */
const chainWords = (chains) => `chain must be one of ${chains.join(', ')}`

/**
 * @param {Record<string, unknown>} body
 * @param {boolean} cors
 * @param {EarlyRefusal['decorate']} [decorate]
 * @returns {EarlyRefusal}
 */
const refusal = (body, cors, decorate = null) => ({ status: 400, body, decorate, cors })

/**
 * The 400 a route would give from its query alone, or null when the query passes these checks (the route then runs its
 * gate and its own code as before). Never anything but a 400: a refusal that needs state (a list not loaded, a
 * held address) stays after the gate.
 * @param {string} sub  the path below the base path
 * @param {URLSearchParams} q
 * @param {EarlyContext} ctx
 * @returns {EarlyRefusal | null}
 */
export function refusalBeforeGate (sub, q, ctx) {
  const chain = q.get('chain')
  if (sub === '/verify' || sub === '/api/verify') {
    // A batch has its own checks, already ahead of its gates.
    if (q.get('addresses') != null) return null
    if (q.get('address') == null) return refusal(ctx.bareVerify(), true)
    if (!(ctx.verifies || ctx.known)(chain)) return refusal({ error: chainWords(ctx.verifyChains || ctx.chains) }, true)
    const r = ctx.verifyArgs(String(chain), q.get('address'))
    if (r && (r.status === 'bad_address' || r.status === 'bad_chain')) return refusal(r.body, true, 'verify_fix')
    // signed and nonce: the route read them after its list's state (a 503 while the list is not loaded). A request whose
    // signed or nonce can only be refused is that 400 first, before the gate, whatever the list's state.
    const signed = ctx.signed(q)
    if (signed) return refusal(signed, true)
    return null
  }
  if (sub === '/api/passport') {
    const ticker = q.get('ticker')
    if (ticker != null) {
      if (q.get('address') != null) return refusal({ error: 'pass address or ticker, not both', code: 'bad_arguments' }, false)
      if (!ctx.known(chain)) return refusal({ error: chainWords(ctx.chains) }, false)
      if (!ctx.ticker.test(ticker)) return refusal({ error: 'ticker must be 1 to 16 letters, digits, dots or dashes (TSLA, TSLAc or an ISIN); with a company name, ask /api/find for the address', code: 'bad_arguments' }, false)
      return null
    }
    // passportOf checks the chain first; its address check comes after the list's state (a 503 first), so it stays there.
    if (!ctx.known(chain)) return refusal({ error: chainWords(ctx.chains) }, false, 'passport_next')
    return null
  }
  if (sub === '/api/find' || sub === '/api/overview' || sub === '/api/impostors') {
    if (chain && !ctx.known(chain)) return refusal({ error: chainWords(ctx.chains) }, false)
    return null
  }
  if (sub === '/api/history/cases' || sub === '/api/history/registry') {
    if (chain && !ctx.known(chain)) return refusal({ error: chainWords(ctx.chains) }, true)
    if (sub === '/api/history/registry') {
      // The registry on a date names one chain's list, and the date is a real calendar day.
      const date = q.get('date')
      if (date && !chain) return refusal({ error: 'date needs a chain' }, true)
      const dateError = date ? ctx.registryDate(date) : null
      if (dateError) return refusal({ error: dateError }, true)
      return null
    }
    const since = q.get('since'), until = q.get('until'), event = q.get('event')
    if (since && !isIsoTime(since)) return refusal({ error: 'since must be an ISO time' }, true)
    if (until && !isIsoTime(until)) return refusal({ error: 'until must be an ISO time' }, true)
    if (event && !CASE_EVENTS.includes(event)) return refusal({ error: `event must be one of ${CASE_EVENTS.join(', ')}` }, true)
    return null
  }
  if (sub === '/api/history/pools') {
    if (chain && !ctx.known(chain)) return refusal({ error: chainWords(ctx.chains) }, true)
    const token = q.get('token')
    if (token != null) {
      if (!chain) return refusal({ error: 'token needs a chain' }, true)
      if (!HEX40.test(token)) return refusal({ error: 'token must be a 0x address' }, true)
      // A token's pools are answered with no further argument read.
      return null
    }
    const since = q.get('since'), event = q.get('event')
    if (since && !isIsoTime(since)) return refusal({ error: 'since must be an ISO time' }, true)
    if (event && !ctx.poolEvents.includes(event)) return refusal({ error: `event must be one of ${ctx.poolEvents.join(', ')}` }, true)
    return null
  }
  if (sub === '/api/archive/at') {
    // apps/stocks-archive.mjs archiveAt: the chain against the list it is given, then the address lowercased.
    if (chain == null || !ctx.chains.includes(chain)) return refusal({ error: chainWords(ctx.chains) }, true)
    if (!HEX40_LOWER.test(String(q.get('address') || '').toLowerCase())) return refusal({ error: 'address must be 0x followed by 40 hex characters' }, true)
    const dateError = ctx.archiveDate(q.get('date'))
    if (dateError) return refusal({ error: dateError }, true)
    return null
  }
  return null
}
