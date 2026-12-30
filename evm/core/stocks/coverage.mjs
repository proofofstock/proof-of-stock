// evm/core/stocks/coverage.mjs: what "not listed" covers, in one place. THE ONE SOURCE of the sentence every not-listed
// answer carries (/verify, /api/passport, check_before_buy, simulate_buy, the MCP tools).
//
// ⚠ "NOT LISTED" IS NOT "FAKE" (owner, 12.12, after an outside AI overview named it the first risk of the site). It means
// only that the token is not on the issuer lists read for that answer. A token from an issuer whose list we do not read is
// not covered at all. The sentence names the lists that answer actually read, taken from the same registries_checked the
// answer carries, never a fixed text: a co-issuer list not read lately is left out of it and said so.
// An address that copies a listed token stays a different case: "it copies X's symbol or name, but it is not the issuer's X".
import { ISSUER_LABEL } from './verify.mjs'
import { UNREAD_ISSUERS } from './issuers.mjs'

export const CHAIN_LABEL = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
/** The chains served for verify alone, by name: apart from CHAIN_LABEL, whose keys are the chains with every page. */
export const VERIFY_ONLY_LABEL = Object.freeze({ bsc: 'BNB Chain', solana: 'Solana' })
const issuerOf = (entry) => String(entry).split(':')[0]
const label = (id) => ISSUER_LABEL[id] || id

/** The issuers of the lists an answer read, from its registries_checked ("coinbase:base"), in order, once each. */
export function issuersOf (registriesChecked) {
  return [...new Set((Array.isArray(registriesChecked) ? registriesChecked : []).map(issuerOf).filter(Boolean))]
}

/** What the guard of the issuer's own tokens (scripts/stocks/issuers-own.mjs) adds to it, by its answer. */
export const OWN_NOTES = Object.freeze({
  issuer_made: 'The issuer\'s own factory made this contract, but no issuer list we check names it.',
  factory_undecided: 'It is named the way the issuer names its tokens, and our record of the issuer\'s factory does not settle yet whether the issuer made it, so we do not say whether it is a copy.',
})

/**
 * The sentence for an address that is not listed. Pure. Only a DEFINITE not-listed (every list read fresh, the address
 * absent) says "Not on the issuer lists we check": anything less says "No verdict" and why, and claims no coverage
 * (outside review of #510: a stale copy, an unread list or no list at all must never read as "not on the lists").
 * @param {object} o
 * @param {string} o.chain
 * @param {string[]} o.issuers   the issuers whose lists were read (issuersOf)
 * @param {string[]} [o.unread]  co-issuer lists not read lately ("dinari:base"): they may name the address
 * @param {boolean} [o.stale]    the last read of a list failed: the answer is from its last good copy
 * @param {'issuer_made'|'factory_undecided'|null} [o.own]  the guard of the issuer's own tokens spoke
 * @param {{symbol: string|null}|null} [o.imitates]  the address copies a listed token (symbol null: the issuer's naming)
 */
export function coverageNote ({ chain, issuers, unread = [], stale = false, imitates = null, own = null }) {
  const where = CHAIN_LABEL[chain] || VERIFY_ONLY_LABEL[chain] || chain
  if (!issuers.length) return 'No verdict: no issuer list was read for this answer, so it says nothing about whether the token is listed.'
  const un = [...new Set(unread.map(issuerOf))]
  if (un.length) return `No verdict: the ${un.map(label).join(' and ')} list on ${where} was not read lately and may name this address.`
  if (stale) return `No verdict: the latest read of the issuer list for ${where} failed, so this answer comes from its last good copy and does not confirm the token is absent from it.`
  const head = `Not on the issuer lists we check for ${where} (${issuers.map(label).join(', ')}).`
  if (imitates) return `${head} ${imitates.symbol ? `It copies ${imitates.symbol}'s symbol or name, but it is not the issuer's ${imitates.symbol}.` : 'It copies the way an issuer names its tokens, but it is not an issuer\'s token.'}`
  // scripts/stocks/issuers-own.mjs: the issuer's own contract is no look-alike, and off the list it is not listed either.
  if (own) return `${head} ${OWN_NOTES[own]}`
  const missing = UNREAD_ISSUERS[chain] ? ` (${UNREAD_ISSUERS[chain].map(label).join(', ')} among them)` : ''
  return `${head} A token from another issuer${missing} is not covered; this alone does not mean it is fake.`
}

/**
 * The fields an answer carries: checked_issuers and coverage_verdict always, coverage_note whenever the answer is not a
 * listed one: the definite sentence, or "No verdict: <why>". Pure.
 * @param {object} o  { chain, registriesChecked, unread, stale, listed, imitatesSymbol: string|null|undefined (undefined: no copy) }
 */
export function coverageFields ({ chain, registriesChecked, unread = [], stale = false, listed, imitatesSymbol, own = null }) {
  const issuers = issuersOf(registriesChecked)
  const out = { checked_issuers: issuers }
  if (listed !== true) {
    out.coverage_note = coverageNote({ chain, issuers, unread, stale: stale === true || listed == null, own, imitates: imitatesSymbol === undefined ? null : { symbol: imitatesSymbol } })
    // The same decision as a field, so a reader never has to parse the note (outside review of #511, 12.12): 'none' is
    // no verdict (no list read, another issuer's list unread, or the answer from a last good copy), 'definite' is not
    // listed on the lists read.
    out.coverage_verdict = !issuers.length || unread.length > 0 || stale === true || listed == null ? 'none' : 'definite'
  } else {
    // A listed answer carries the field too (answer-code audit, 14.12): 'definite' only when a list was read and read
    // fresh, so issuer_listed is decided by a field the answer shows, never by a missing one (answer-codes.mjs decisionCodeOf).
    // Another issuer's list unread does not touch a token the list read names.
    out.coverage_verdict = !issuers.length || stale === true ? 'none' : 'definite'
  }
  // The list this answer read could not be read again lately: the answer is from its last good copy, listed or not.
  if (stale === true) out.list_stale = true
  return out
}

/**
 * The coverage of an answer that rests on several chains (a search across chains): definite only when there is at least
 * one chain it rests on and every one of them is definite; list_stale when any of them is. An empty list, or a chain
 * with no coverage at all, is never definite (review of #528). Pure.
 * @param {Record<string, {coverage_verdict?: string, list_stale?: boolean}>} byChain
 * @param {string[]} restsOn
 */
export function combinedCoverage (byChain, restsOn) {
  const on = Array.isArray(restsOn) ? restsOn : []
  const definite = on.length > 0 && on.every((c) => byChain?.[c]?.coverage_verdict === 'definite')
  const stale = on.some((c) => byChain?.[c]?.list_stale === true)
  return { coverage_verdict: definite ? 'definite' : 'none', ...(stale ? { list_stale: true } : {}) }
}
