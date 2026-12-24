// apps/mcp-errors.mjs: which error sentences an MCP tool may pass on from a service, and the busy tail it adds.
// Used by the MCP server (apps/stocks-mcp-http.mjs) and by check_before_buy's MCP call (apps/stocks-check-before-buy.mjs).

// ⚠ A SERVICE'S ERROR TEXT IS NOT OURS until it is shown to be (outside review of #511, 12.12). An error answer is the
//   only text an agent gets, so it is held to the lead's rule: it is passed on only when it is one of our own error
//   sentences, matched whole below (each names only a chain, a number or a fixed word), and otherwise replaced by a
//   fixed sentence for its status. The sentences come from apps/stocks-web.mjs, apps/stocks-simulate.mjs,
//   apps/stocks-archive.mjs, apps/stocks-signals.mjs, apps/stocks-history.mjs and evm/core/stocks/check-before-buy.mjs;
//   a new one that is not added here reads as the fixed sentence, which is safe, only less precise, and
//   apps/mcp-errors.test.mjs fails until it is listed here or named HTTP-only there: a changed word is never silent.
import { isErrorCode, errorCodeOf, paymentUnknownSentence, PASS_NO_CREDITS } from '../evm/core/stocks/answer-codes.mjs'
import { chainAlternation, chainsFor } from '../evm/core/stocks/chains.mjs'

// verify: every message here names a chain whose issuer list is read; no other capability adds a chain to them.
export const CH = chainAlternation('verify')
export const OWN_ERRORS = [
  `the ${CH}( and ${CH})? registry is not loaded yet(; try again in a minute)?`,
  'no issuer registry is loaded yet; try again in a minute',
  `the ${CH} registry has not been read in the last \\d{1,4} minutes; no list is given`,
  'the issuer list was read again while answering; ask again',
  'the issuer registry is not loaded yet',
  'the issuer registry has not been read in the last \\d{1,4} minutes, so no verdict is given',
  'no verdict: the issuer list names this address, but the chain does not back it',
  `the ${CH} impostor list is (not loaded|not generated yet|unreadable)`,
  `the ${CH} issuer lists could not be read just now, so no look-alike list is given`,
  `the denylist decisions log could not be read just now(, so no look-alike list is given on ${CH})?`,
  `the ${CH} issuer list has not been read in the last \\d{1,4} minutes, so no look-alike list is given`,
  `the [a-z:_]{1,30}( and [a-z:_]{1,30}){0,3} list on ${CH} has not been read lately, so no look-alike list is given`,
  'types must be among [a-z0-9_]{1,40}(, [a-z0-9_]{1,40}){0,40}',
  'the history archive could not be read',
  'not loaded yet',
  'address must be 0x followed by 40 hex characters',
  `chain must be one of ${CH}(, ${CH})*`,
  'date must be (a real calendar day, )?YYYY-MM-DD',
  'date is in the future',
  'since must be an ISO time',
  'limit must be a whole number from 1 to \\d{1,4}',
  '(simulate_buy|check_before_buy) is not available on this server',
  'the signal feed is not available on this server',
  'the quote source is busy; try again in a few seconds',
  'the chain node is busy; try again in a minute',
  'registry unavailable',
  // A ticker on a list that could not be read (evm/core/stocks/ticker-arg.mjs unreadList): no answer, never "no such ticker".
  `the (Base|Robinhood Chain|issuer) list could not be read just now, so the ticker is not resolved; ask again in a minute or pass the address`,
  'no issuer registry is loaded yet',
  'no issuer list is wired to this archive',
  'the look-alike list cannot be checked right now',
  'tokens takes at most \\d{1,4} addresses',
  'tokens\\[\\d{1,4}\\] must be 0x followed by 40 hex characters',
  // The symbols filter of list_recent_signals (owner, 15.12): a refused ticker itself goes out as the shared refusal.
  'symbols takes at most \\d{1,4} tickers',
  'symbols\\[\\d{1,4}\\] must be a ticker or ISIN: 1 to 16 letters, digits, dots or dashes',
  'the symbols filter is not available on this server; pass tokens \\(addresses\\)',
  'the arguments must be an object',
  // Each refusal of a chain names its own capability's chains (verify, simulate_buy, check_before_buy): the exact
  // sentence of each, built from the table, never a pattern that would pass a list nobody sends.
  ...new Set(['verify', 'simulate', 'check_before_buy'].map((c) => `chain must be one of ${chainsFor(c).join(', ')}`)),
  'token must be a contract address \\(0x and 40 hex digits\\) or a ticker \\(1 to 16 letters, digits, dots or dashes\\)',
  'usd is required',
  'usd must be a number from [0-9.]{1,12} to [0-9.]{1,12}',
  'usd takes at most 2 decimals',
  'slippage_bps must be a whole number from \\d{1,5} to \\d{1,5}',
  'wallet must be a public address, 0x and 40 hex digits',
  'policy must be an object',
  'policy\\.[a-z_]{1,40} must be (true or false|(a whole number|a fraction \\(0\\.03 is 3%\\)|a number)( from [0-9.]{1,12} to [0-9.]{1,12}, or null to turn the rule off)?)',
  '[a-z_]{1,40} is always checked; a policy cannot turn it off',
  'unknown (argument|policy field) ([A-Za-z0-9_.-]{1,40}|\\(a name that looks like a key or an address, not repeated\\))',
  // The local stdio server's own refusals (apps/stocks-mcp-stdio.mjs): fixed sentences about the site's answer it read.
  'the site\'s answer carried no time \\(no Date header\\), so its ages cannot be told; no answer is given',
  'the batch answer did not match the addresses asked; no answer is given for the batch',
  'the manifest of \\d{4}-\\d{2}-\\d{2} could not be read; no hash is given for that day',
  'the site\'s index names the manifest of (\\d{4}-\\d{2}-\\d{2}) under another name than manifest-\\1\\.json; it is not read here, and no hash is given for that day',
].map((p) => new RegExp('^(?:' + p + ')$'))
export const STATUS_ERROR = Object.freeze({ 400: 'the request was refused as given; check the arguments against the tool\'s input schema', 404: 'nothing is recorded for that', 429: 'too many requests; try again in a minute' })
export const UNAVAILABLE = 'the service is unavailable right now; try again in a minute'
// The sentence for each error code (evm/core/stocks/answer-codes.mjs). payment_unknown is built with its request id.
export const CODE_SENTENCE = Object.freeze({ bad_arguments: STATUS_ERROR[400], not_found: STATUS_ERROR[404], refused: 'the request was refused', rate_limited: STATUS_ERROR[429], unavailable: UNAVAILABLE, simulation_timeout: 'the simulation could not finish in time, so nothing was decided; ask again in a few seconds', pass_no_credits: PASS_NO_CREDITS, payment_required: 'this request is paid: buy a pass (x402) and send it again with the payment' })
// ⚠ BY CODE, NOT BY PROSE (follow-up of #511). These codes are said in our fixed words whatever the body's text: a payment
//   of unknown outcome must never read as "try again", a pass out of credits never as a busy server, a rate limit never
//   as anything else. For the other codes an own sentence of the list above may say more precisely what to fix.
const FIXED = new Set(['payment_unknown', 'pass_no_credits', 'rate_limited'])
// A body with no code (an older service): the two money answers by their opening words, so they still get their code.
const PROSE_CODE = [[/^the payment could not be finished and its outcome is not known/, 'payment_unknown'], [/^this pass has no series credits left/, 'pass_no_credits']]
// The money codes, strongest first: a payment of unknown outcome outranks a pass out of credits, which outranks any other.
const MONEY = ['payment_unknown', 'pass_no_credits']
/**
 * A service's error as an agent may read it, with its code: the body's code when it is one of ours, else the status's;
 * but the money prose of a body outranks a code that is not about money (answer-code audit, 14.12: a body coded
 * 'unavailable' whose text says the payment's outcome is unknown read as "try again", and the agent paid again).
 * The text is the code's sentence, or an own sentence of the list.
 * @returns {{ code: string, text: string }}
 */
export function ownErrorOf (b, status) {
  // 600: our longest sentence is under that, and no regex here sees more.
  const m = typeof b?.error === 'string' ? b.error.slice(0, 600) : ''
  const own = isErrorCode(b?.code) ? b.code : errorCodeOf(status)
  const prose = PROSE_CODE.find(([re]) => re.test(m))?.[1]
  const code = MONEY.find((c) => c === own || c === prose) || own
  if (code === 'payment_unknown') return { code, text: paymentUnknownSentence(b?.request_id) }
  if (FIXED.has(code)) return { code, text: CODE_SENTENCE[code] }
  return { code, text: OWN_ERRORS.some((re) => re.test(m)) ? m : CODE_SENTENCE[code] }
}
/** The text alone, as before. */
export function ownError (m, status) { return ownErrorOf({ error: m }, status).text }

/** The busy tail of an error, typed: a retry time from 1 to 3600 s, and the pass offer only as OUR configuration
 *  writes it (`passOffer`, from the site's own origin and price), never the service's text: a service's offer could
 *  name any host and any price in the right shape (outside review of #511). No offer configured, none said. */
export function busyTailOf (passOffer) {
  const offer = typeof passOffer === 'string' && passOffer ? ' ' + passOffer : ''
  return (b) => (Number.isFinite(b?.retry_after_s) && b.retry_after_s > 0 && b.retry_after_s <= 3600 ? ` (retry after ${Math.round(b.retry_after_s)} s)` : '') + (b?.skip_queue ? offer : '')
}
