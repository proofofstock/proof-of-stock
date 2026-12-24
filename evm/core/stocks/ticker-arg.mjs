// evm/core/stocks/ticker-arg.mjs: a ticker where a token address is asked for, resolved by one rule for every tool that
// takes one (owner, 15.12): check_before_buy, simulate_buy, get_stock_passport (and /api/passport) and the symbols filter
// of list_recent_signals (and /api/signals).
//
// THE RULE. A ticker or ISIN resolves only against the issuer's own list on that chain (and the records of that list the
// chain does not back yet, which then get their own no-verdict answer), by an exact match, and to exactly one token.
// Several exact matches are refused with the candidates, none is refused with the near matches as candidates: never a
// guess. The resolved address is said in the answer (`resolved_from_ticker` beside it).
//
// ⚠ A LOOK-ALIKE'S TICKER NEVER RESOLVES. A look-alike copies the issuer's symbol, and the search the site runs names
//   look-alikes too (impostor_matches): that is how find_stock_token warns about them. Only the search's issuer-list
//   fields (matches, held) are read here, and an address the same search calls a look-alike is refused outright even if
//   it got into a match somehow. A ticker resolved to a copy would send an agent's money to it, the very thing the
//   service exists to stop.

import { resolveTicker } from './simulate.mjs'
import { noVerdict } from './answer-codes.mjs'
import { ISSUERS } from './issuers.mjs'

/**
 * The form of a ticker or ISIN argument: what is searched, never anything else. Nothing that starts with 0x: a cut-off
 * address (0x1234abcd) is a mistyped address, refused as one, never searched as a ticker (review of #539).
 */
export const TICKER = /^(?!0[xX])[A-Za-z0-9.-]{1,16}$/
/** The closed reasons a ticker is refused with: simulate_buy's own. */
export const TICKER_REFUSALS = Object.freeze(['ticker_not_exact', 'ticker_ambiguous'])
const HEX40 = /^0x[0-9a-f]{40}$/
const CHAIN_NAME = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })

const lower = (a) => String(a || '').toLowerCase()
/** The addresses the search itself calls look-alikes: never resolved to, never offered as a candidate. */
function impostorsOf (found) {
  const out = new Set()
  for (const m of Array.isArray(found?.impostor_matches) ? found.impostor_matches : []) if (m && m.address) out.add(lower(m.address))
  return out
}

/**
 * ⚠ AN UNREAD LIST IS NO ANSWER (review of #539). The search returning nothing, or something not in its shape, or a list
 *   read from a last good copy, says nothing about what the issuer lists: "no issuer-listed token has that ticker" would
 *   be a claim about a list nobody read. Thrown as unavailable instead, so every caller answers it as it answers a list
 *   that could not be read (UNKNOWN, cannot_tell, a 503 to ask again), never as a refused ticker.
 */
export function unreadList (chain) {
  const e = new Error(`the ${CHAIN_NAME[chain] || 'issuer'} list could not be read just now, so the ticker is not resolved; ask again in a minute or pass the address`)
  e.public = true
  e.unread = true
  return e
}

/** An ISIN: two letters, nine letters or digits, one check digit. Only such a query may match a row by its ISIN. */
export const ISIN = /^[A-Za-z]{2}[A-Za-z0-9]{9}[0-9]$/
/**
 * The exact rows a ticker names, by the rule above: an ISIN query, the rows with that ISIN (or that symbol); a ticker, the
 * rows whose symbol it is, else the rows it names without Coinbase's "c" or by the bare ticker the search matched.
 */
export function byTicker (rows, ticker, normalized = null) {
  const q = lower(ticker), n = lower(normalized)
  const sym = (r) => lower(r?.symbol)
  if (ISIN.test(String(ticker))) return rows.filter((r) => lower(r?.isin) === q || sym(r) === q)
  const exact = rows.filter((r) => sym(r) === q)
  if (exact.length) return exact
  // Coinbase's naming: its records are Base's issuer list (a held row names its chain, not its issuer).
  const cb = (r) => r?.issuer === 'coinbase' || (r?.issuer == null && r?.chain === 'base')
  return rows.filter((r) => (cb(r) && sym(r).replace(/c$/, '') === q) || (n !== '' && (sym(r) === n || (cb(r) && sym(r).replace(/c$/, '') === n))))
}

/**
 * Resolves one ticker on one chain. `find(chain, query)` is the site's search with its held records (simulate_buy's own
 * data.find); it may throw (the list not loaded), and the caller answers that as it answers any unavailable list.
 * Returns { address, held?, also_listed? } or { refusal, candidates } (candidates: { symbol, address, match_quality, held? }, issuer-list
 * records only, at most 10).
 */
// `resolve` is simulate_buy's resolveTicker; a test may pass its own to show a reason outside the closed two is no answer.
export function resolveTokenArg (find, chain, ticker, { resolve = resolveTicker, prefer = null } = {}) {
  const found = find(chain, ticker)
  // ⚠ ONE ANSWER NEEDS EVERY LIST READ (review of #539, r2). "Exactly one" is a claim about every list of the chain: an
  //   exact row resolves only when the search says, positively, that it read fresh (coverage_verdict definite) and names
  //   no list of the chain it could not read (lists_unread, the site's search adds it). Otherwise a co-issuer's list
  //   unread that hour may hold the same ticker, and the caller would be handed one of two without a word of the other.
  //   A missing verdict is no verdict: never read as fresh.
  if (!found || typeof found !== 'object' || !Array.isArray(found.matches) || found.list_stale === true) throw unreadList(chain)
  // lists_unread missing is no answer too, as a missing verdict is: never read as "none unread" (review of #543).
  if (!Array.isArray(found.lists_unread) || found.lists_unread.length > 0) throw unreadList(chain)
  // The one non-definite verdict that is no unread list: every list read, and the ticker's exact row is an issuer-listed
  // address still in its hold (listing-hold.mjs; the search says 'none' for it so no answer calls it listed or not). It
  // resolves to that address, and the caller answers it held (a 503 with the hold's reason), never a buy.
  const heldOnly = found.coverage_verdict !== 'definite' && Array.isArray(found.held) &&
    byTicker(found.held.filter((h) => h && h.chain === chain && h.match_quality === 'exact'), ticker, found.query_normalized).length > 0
  if (found.coverage_verdict !== 'definite' && !heldOnly) throw unreadList(chain)
  const imp = impostorsOf(found)
  // The issuer-list fields only: no look-alike field is passed on. A co-issuer's list of the chain (Ondo, Dinari) is an
  // issuer's own list too: the search names its exact matches only from lists read fresh (co_issuer_matches), so an
  // exact one there resolves like the chain issuer's (review of #539: EXAon on Robinhood Chain was refused).
  const own = Array.isArray(found.matches) ? found.matches : []
  const coExact = (Array.isArray(found.co_issuer_matches) ? found.co_issuer_matches : []).filter((m) => m && m.chain === chain && m.match_quality === 'exact')
  const held = Array.isArray(found.held) ? found.held : []
  // ⚠ A TICKER NAMES A SYMBOL, NOT A SHARE (hotfix after #539). The search calls a row exact for its symbol, its ISIN or
  //   a list's own suffix stripped, so Coinbase's NVDAc and Dinari's NVDA both come back exact for "NVDAc" (one share,
  //   one ISIN) and every Base ticker was refused as ambiguous. For a ticker only the rows whose SYMBOL is the query
  //   count; Coinbase's symbol less its "c", or the bare ticker the search matched instead, only when no symbol is the
  //   query; a row matched by its ISIN alone only when the query is an ISIN. Two lists with that exact symbol stay
  //   ambiguous, never a pick.
  const exactRows = [...(found.match === 'exact' ? own.filter((m) => m && m.match_quality === 'exact') : []), ...coExact]
  const heldExact = held.filter((h) => h && h.chain === chain && h.match_quality === 'exact')
  const kept = byTicker([...exactRows, ...heldExact], ticker, found.query_normalized)
  // ⚠ NO VERDICT, NO PICK (outside review of #492, 15.12). Without a definite verdict only a ticker whose exact rows are
  //   ALL held may resolve (to the held one, answered 503). A listed row beside a held one is no "held only": the
  //   resolver below would pick the listed one by its literal-over-stripped rule, a pick on a search that gave no
  //   verdict. Both are offered, none picked.
  if (heldOnly && kept.some((r) => exactRows.includes(r))) {
    const both = kept.filter((r) => r && HEX40.test(lower(r.address)) && !imp.has(lower(r.address)))
    return { refusal: 'ticker_ambiguous', candidates: both.slice(0, 10).map((r) => ({ symbol: r.symbol ?? null, address: lower(r.address), match_quality: r.match_quality ?? null, ...(heldExact.includes(r) && r.reason ? { held: r.reason } : {}) })) }
  }
  // ⚠ A DECISION PREFERS THE TOKEN WE FULLY CHECK (coordinator, 22.12). On Base a bare ticker (NVDA) names Dinari's
  //   NVDA by its literal symbol, beside Coinbase's NVDAc by the bare ticker; Dinari publishes no pause state, so a
  //   decision on it is UNKNOWN every time. For the two tools that decide or price a buy (prefer: 'checked'), the chain's
  //   own issuer's token wins when it is the only one of that issuer the ticker names, and the others are named as
  //   also_listed (address and issuer, our labels: never a token's own text). Two of the chain's own issuer's tokens
  //   stay ambiguous. Only on a definite verdict; an ISIN names no symbol, so it never prefers.
  // ⚠ ONLY THE BARE TICKER AGAINST A LITERAL SYMBOL (review of #731). The preference is for one shape alone: Coinbase's
  //   row by its symbol less the "c" (NVDAc for NVDA), every other row by its literal symbol (Dinari's NVDA), the same
  //   share when both ISINs are known. Two lists with the same literal symbol (NVDAc and a co-issuer's NVDAc) stay
  //   ambiguous, as above. And any held row the query names, Coinbase's included (a new listing beside its live one), refuses
  //   the preference: the rules below answer it, never a pick past a row in its hold.
  const q = lower(ticker), sy = (r) => lower(r?.symbol), bare = (r) => sy(r).replace(/c$/, '')
  if (prefer === 'checked' && chain === 'base' && found.coverage_verdict === 'definite' && !ISIN.test(String(ticker)) && !heldExact.some((h) => sy(h) === q || bare(h) === q)) {
    // issuer == null is taken as Coinbase's only because own.includes(r) below: own is Base's issuer list, never a co-issuer's.
    const cbRow = (r) => r?.issuer === 'coinbase' || (r?.issuer == null && r?.chain === 'base')
    const checked = exactRows.filter((r) => own.includes(r) && cbRow(r) && HEX40.test(lower(r.address)) && !imp.has(lower(r.address)) && sy(r) !== q && bare(r) === q)
    const others = kept.filter((r) => !checked.includes(r) && HEX40.test(lower(r.address)) && !imp.has(lower(r.address)))
    const isinOf = (r) => (typeof r?.isin === 'string' && r.isin ? lower(r.isin) : null)
    // sy(r) === q on the others is defence in depth: byTicker keeps only literal rows once one is literal.
    const sameShare = checked.length === 1 && others.every((r) => sy(r) === q && !own.includes(r) && (!isinOf(r) || !isinOf(checked[0]) || isinOf(r) === isinOf(checked[0])))
    if (checked.length > 1) return { refusal: 'ticker_ambiguous', candidates: [...checked, ...others].slice(0, 10).map((r) => ({ symbol: r.symbol ?? null, address: lower(r.address), match_quality: r.match_quality ?? null })) }
    if (sameShare && others.length) return { address: lower(checked[0].address), also_listed: others.slice(0, 5).map((r) => ({ address: lower(r.address), issuer: Object.hasOwn(ISSUERS, r.issuer) ? r.issuer : null })) }
  }
  const issuerOnly = exactRows.length || heldExact.length
    ? { match: kept.some((r) => exactRows.includes(r)) ? 'exact' : 'none', matches: kept.filter((r) => exactRows.includes(r)), held: kept.filter((r) => heldExact.includes(r)), query_normalized: null }
    : { match: found.match, matches: own, held, query_normalized: found.query_normalized ?? null }
  const t = resolve(issuerOnly, chain)
  const candidates = (t.candidates || []).filter((c) => c && HEX40.test(lower(c.address)) && !imp.has(lower(c.address))).map((c) => ({ ...c, address: lower(c.address) }))
  // The bare-ticker rule above strips Coinbase's suffix only; another issuer's own suffix (Ondo's "EXAon" for "EXA") is no
  // exact match. Its rows are still offered as candidates on a refusal, never picked, so a ticker that only a co-issuer
  // lists under its own suffix is answered with that token's address to choose, not with nothing (outside review, 15.12).
  if (t.refusal === 'ticker_not_exact') {
    const seen = new Set(candidates.map((c) => c.address))
    const coAll = (Array.isArray(found.co_issuer_matches) ? found.co_issuer_matches : []).filter((m) => m && m.chain === chain && HEX40.test(lower(m.address)) && !imp.has(lower(m.address)))
    for (const m of coAll) {
      if (candidates.length >= 10 || seen.has(lower(m.address))) continue
      seen.add(lower(m.address))
      candidates.push({ symbol: m.symbol ?? null, address: lower(m.address), match_quality: m.match_quality ?? null })
    }
  }
  // Only the two closed reasons are refusals; anything else the resolver says is no answer.
  if (t.refusal && !TICKER_REFUSALS.includes(t.refusal)) throw unreadList(chain)
  // "None exactly" is a claim about the whole list: only on a definite verdict (every list of the chain read fresh).
  if (t.refusal === 'ticker_not_exact' && noVerdict(found)) throw unreadList(chain)
  if (t.refusal) return { refusal: t.refusal, candidates }
  if (!HEX40.test(lower(t.address)) || imp.has(lower(t.address))) return { refusal: 'ticker_not_exact', candidates }
  return { address: lower(t.address), ...(t.held ? { held: true } : {}) }
}

/**
 * The other tokens a ticker named, beside the one a decision took (resolveTokenArg, prefer 'checked'): the field, and one
 * sentence of ours after the answer's own summary. Addresses and our issuer labels only, never a token's own text.
 */
export function withAlsoListed (body, also, chosen = null) {
  const list = (Array.isArray(also) ? also : []).filter((x) => x && HEX40.test(lower(x.address))).slice(0, 5).map((x) => ({ address: lower(x.address), issuer: Object.hasOwn(ISSUERS, x.issuer) ? x.issuer : null }))
  if (!list.length || !body || typeof body !== 'object') return body
  const words = list.map((x) => `${x.address}${x.issuer ? ` on ${ISSUERS[x.issuer].label}'s list` : ''}`).join(', ')
  const took = HEX40.test(lower(chosen)) ? lower(chosen) : 'the token'
  const sentence = `The ticker also names ${words}: this answer took ${took}, whose issuer's list publishes its pause state; pass another address to ask about it.`
  return { ...body, also_listed: list, ...(typeof body.summary === 'string' ? { summary: `${body.summary} ${sentence}` } : {}) }
}

/**
 * Our own sentence for a refused ticker: the count and the candidates' ADDRESSES only (a symbol on a list is still text,
 * and the candidates carry it as data), and the one way on. `tool` names what to call again; `nothing` says what was not
 * done.
 */
export function tickerRefusalSentence (reason, chain, candidates, { tool = 'check_before_buy', nothing = 'Nothing was quoted or checked.' } = {}) {
  const c = (Array.isArray(candidates) ? candidates : []).filter((x) => x && HEX40.test(lower(x.address)))
  const list = c.slice(0, 10).map((x) => lower(x.address)).join(', ')
  const where = CHAIN_NAME[chain] || (chain == null ? 'either chain' : 'this chain')
  if (reason === 'ticker_ambiguous') return `${c.length === 1 ? 'More than one issuer-listed token' : `${c.length} issuer-listed tokens`} on ${where} ${c.length === 1 ? 'has' : 'have'} exactly that ticker or ISIN, and none is picked for you: ${list}. Call ${tool} again with the address of the one you mean (see candidates). ${nothing}`
  return `No issuer-listed token on ${where} has exactly that ticker or ISIN${c.length ? `; ${c.length} match by company name or ticker prefix instead: ${list}. Call ${tool} again with the address of the one you mean (see candidates)` : '. Search with find_stock_token for the address'}. ${nothing}`
}

/** The 400 body of a refused ticker, the same on every route and tool: bad_arguments, the closed reason, the candidates. */
export function tickerRefusalBody (t, chain, opts) {
  return { error: tickerRefusalSentence(t.refusal, chain, t.candidates, opts), code: 'bad_arguments', reason: t.refusal, candidates: t.candidates }
}

/** The MCP error result of a refused ticker, the same for every tool: the sentence, and the reason and candidates as data. */
export function tickerToolResult (t, chain, opts) { return tickerBodyToolResult(tickerRefusalBody(t, chain, opts)) }
/** The same, from a refusal body a route answered (tickerRefusalBody). */
export function tickerBodyToolResult (b) {
  return { content: [{ type: 'text', text: b.error }], structuredContent: { code: 'bad_arguments', action: 'fix_arguments', error: b.error, reason: b.reason, candidates: b.candidates }, isError: true }
}
