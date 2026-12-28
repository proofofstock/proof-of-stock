// apps/next-steps-web.mjs: which `next` builder (evm/core/stocks/next-steps.mjs) answers which tool or route, over MCP and
// HTTP alike (owner, 15.12). One place, so the two transports never say different next steps for the same answer.

import { nextOfCheck, nextOfSimulate, nextOfVerify, nextOfFind, nextOfPassport, nextOfTickerRefusal, nextOfNoVerdict, step, clean } from '../evm/core/stocks/next-steps.mjs'
import { TICKER_REFUSALS } from '../evm/core/stocks/ticker-arg.mjs'
import { chainWords, isChain } from '../evm/core/stocks/chains.mjs'

/** The tools whose answers carry `next`. */
export const NEXT_FOR_TOOLS = Object.freeze(['check_before_buy', 'simulate_buy', 'verify_stock_tokens', 'find_stock_token', 'get_stock_passport'])

/**
 * The steps for one answer, or null when the tool carries none. `body` is the answer (structuredContent, or the HTTP
 * body), `args` the caller's arguments in their checked form, `isError` whether it is a tool error.
 */
function nextForUnguarded (tool, body, args = {}, isError = false) {
  if (!NEXT_FOR_TOOLS.includes(tool)) return null
  const b = body && typeof body === 'object' ? body : {}
  const chain = args.chain ?? b.chain ?? null
  if (isError || b.error) {
    if (TICKER_REFUSALS.includes(b.reason)) return nextOfTickerRefusal(b, tool, chain)
    // A token the caller could not name: find_stock_token gives the address. Any other bad argument has its fix in the sentence.
    if ((b.code === 'bad_arguments' || b.code === 'not_found') && /^(token|address|ticker|query|no issuer-listed|nothing is recorded)/i.test(String(b.error || ''))) return clean([step('find_address', { tool: 'find_stock_token', args: { chain } })], new Set())
    if (b.code === 'cannot_tell' || b.code === 'unavailable' || b.code === 'rate_limited') return nextOfNoVerdict(tool, args)
    return []
  }
  if (tool === 'check_before_buy') return nextOfCheck(b)
  if (tool === 'simulate_buy') return nextOfSimulate(b, args)
  if (tool === 'verify_stock_tokens') return nextOfVerify(b, chain)
  if (tool === 'find_stock_token') return nextOfFind(b, chain)
  return nextOfPassport(b, chain)
}

/**
 * An HTTP answer's body with `next` (a route's { status, body }): on a 200, on a refused ticker, and on a 503 without a
 * verdict. Any other refusal keeps its body as it was.
 */
function withNextBodyUnguarded (tool, r, args = {}) {
  const b = r && r.body
  if (!b || typeof b !== 'object' || Array.isArray(b)) return b
  const ok = r.status === 200
  if (!ok && !(r.status === 400 && TICKER_REFUSALS.includes(b.reason)) && r.status !== 503) return bodyWithFix(tool, r.status, b)
  const steps = nextFor(tool, r.status === 503 ? { ...b, code: b.code || 'unavailable', error: b.error || 'unavailable' } : b, args, !ok)
  const out = steps ? { ...b, next: steps } : b
  return ok ? out : bodyWithFix(tool, r.status, out)
}

const BASE58_WORDS = isChain('solana') ? ' (on solana, mint addresses in base58)' : ''
/**
 * How to fix a refused call, one line per tool (owner, 15.12): said after every bad_arguments or not_found error of the
 * tools that take a token, so an agent never has to guess what to change. Ours, fixed, never built from the request.
 */
export const FIX_OF = Object.freeze({
  check_before_buy: `To fix: pass chain (${chainWords('check_before_buy')}), token as a ticker (TSLA) or the 0x contract address, and usd as a number; if you do not know the token, call find_stock_token with its name.`,
  simulate_buy: `To fix: pass chain (${chainWords('simulate')}), token as a ticker (TSLA) or the 0x contract address, and usd as a number; if you do not know the token, call find_stock_token with its name.`,
  get_stock_passport: `To fix: pass chain (${chainWords('passport')}) and address (the 0x contract) or ticker (TSLA); if you know neither, call find_stock_token with the company name.`,
  verify_stock_tokens: `To fix: pass chain (${chainWords('verify')}) and addresses, a list of 0x contract addresses${BASE58_WORDS}; with only a ticker or a name, call find_stock_token first.`,
  find_stock_token: `To fix: pass chain (${chainWords('find')}) and query, a ticker (TSLA), an ISIN or a company name; no match means no issuer lists it on that chain.`,
})
/** The same over HTTP, naming the routes' own parameters. */
export const FIX_HTTP_OF = Object.freeze({
  check_before_buy: `To fix: send chain (${chainWords('check_before_buy')}), token as a ticker (TSLA) or the 0x contract address, and usd as a number; if you do not know the token, ask /api/find?q= with its name.`,
  simulate_buy: `To fix: send chain (${chainWords('simulate')}), token as a ticker (TSLA) or the 0x contract address, and usd as a number; if you do not know the token, ask /api/find?q= with its name.`,
  get_stock_passport: `To fix: send chain (${chainWords('passport')}) and address (the 0x contract) or ticker (TSLA); if you know neither, ask /api/find?q= with the company name.`,
  verify_stock_tokens: `To fix: send chain (${chainWords('verify')}) and address, or addresses as 0x contract addresses separated by commas${BASE58_WORDS}; with only a ticker or a name, ask /api/find?q= first.`,
  find_stock_token: `To fix: send q, a ticker (TSLA), an ISIN or a company name, and chain (${chainWords('find')}) to search one list.`,
})
const FIXABLE = new Set(['bad_arguments', 'not_found'])

/** An MCP tool error with its fix line, when it is a bad_arguments or not_found of a tool that takes a token. */
function withFixUnguarded (tool, res) {
  const fix = FIX_OF[tool]
  const sc = res && res.structuredContent
  if (!fix || !res.isError || !sc || !FIXABLE.has(sc.code)) return res
  if (String(sc.error || '').includes(fix)) return res
  const error = `${sc.error || ''} ${fix}`.trim()
  return { ...res, content: (res.content || []).map((c, i) => (i === 0 && c.type === 'text' ? { ...c, text: error } : c)), structuredContent: { ...sc, error, fix } }
}
/** A JSON-RPC -32602 message with the tool's fix line. */
function messageWithFixUnguarded (tool, message) { return FIX_OF[tool] ? `${message}. ${FIX_OF[tool]}` : message }
/** An HTTP 400 or 404 body of a route that takes a token, with its fix line as `fix`. */
function bodyWithFixUnguarded (tool, status, body) {
  if ((status !== 400 && status !== 404) || !FIX_HTTP_OF[tool] || !body || typeof body !== 'object' || Array.isArray(body)) return body
  return { ...body, fix: FIX_HTTP_OF[tool] }
}

/**
 * An MCP tool result with `next` (owner, 15.12): added to structuredContent and to its JSON copy in content; the sentence
 * is not touched. Was apps/stocks-mcp-http.mjs withNext, with its own try; here so every decorator is guarded one way.
 */
function withNextResultUnguarded (name, args, res) {
  if (!res || typeof res !== 'object' || !res.structuredContent) return res
  const steps = nextFor(name, res.structuredContent, args, res.isError === true)
  if (!steps) return res
  const sc = { ...res.structuredContent, next: steps }
  const content = (res.content || []).map((c, i, all) => (i === all.length - 1 && c.type === 'text' && /^\{/.test(c.text) ? { ...c, text: JSON.stringify(sc) } : c))
  return { ...res, content, structuredContent: sc }
}

// A swallowed decorator error is counted and logged (outside review, 15.12: they vanished without a trace). The line
// names the decorator and the error's class only, never its message: a message may quote the body, and the body may
// carry the caller's text.
let faultCount = 0
let faultLog = null
/** Where the site's journal takes a dropped decorator's line (apps/stocks-web.mjs sets it). */
export function setDecoratorLog (fn) { faultLog = typeof fn === 'function' ? fn : null }
/** How many decorator errors were swallowed since the process started. */
export const decoratorFaults = () => faultCount
function noteFault (name, e) {
  faultCount++
  const kind = e && e.constructor && /^[A-Za-z]{1,40}$/.test(e.constructor.name) ? e.constructor.name : 'Error'
  try { if (faultLog) faultLog(`[next] ${name} failed (${kind}); the answer went out without it`) } catch (_) {}
}

/**
 * ⚠ A DECORATOR NEVER COSTS THE ANSWER (review of #543). next and the fix lines are added after the call was charged, and
 *   paid for, outside call()'s own try: a throw in one of them (a body of an unexpected shape, a bug) drops the step or the
 *   line and returns the answer as it was, never a 500 after a paid call. The error is counted and logged; `onError`
 *   replaces that for a test.
 */
export function guarded (fn, fallback, onError = null, name = fn.name.replace(/Unguarded$/, '') || 'decorator') {
  const report = onError || ((e) => noteFault(name, e))
  return (...a) => { try { return fn(...a) } catch (e) { try { report(e) } catch (_) {} return fallback(...a) } }
}
export const nextFor = guarded(nextForUnguarded, (...a) => null)
export const withNextBody = guarded(withNextBodyUnguarded, (...a) => (a[1] && a[1].body))
export const withFix = guarded(withFixUnguarded, (...a) => a[1])
export const messageWithFix = guarded(messageWithFixUnguarded, (...a) => a[1])
export const bodyWithFix = guarded(bodyWithFixUnguarded, (...a) => a[2])
export const withNextResult = guarded(withNextResultUnguarded, (...a) => a[2])
