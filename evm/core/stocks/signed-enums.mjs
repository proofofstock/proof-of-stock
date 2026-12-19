// @ts-check
// evm/core/stocks/signed-enums.mjs: the numbers a signed statement uses for its closed enums (Stamp, Exam certificate,
// later the bare signed verdict). One table, here and nowhere else.
//
// A signed statement is EIP-712 typed data: an enum travels as a small integer, and its JSON mirror carries the name. So
// each name needs a number that never changes, or a statement signed today would read as something else tomorrow.
//
// ⚠ APPEND-ONLY. A number is never renumbered and never reused. A value that is retired moves to its RETIRED list and
//   keeps its number reserved for ever. apps/signed-enums.test.mjs holds a frozen copy of every number: changing one
//   fails it, and so does an answer code without a number.
// ⚠ THE NAMES COME FROM THE ANSWER CODES (evm/core/stocks/answer-codes.mjs). A signed `code` is one of those names, with
//   the same meaning; this module adds only its number and the verdicts and actions it may be signed with.
// ⚠ NO FREE TEXT. Every value here is ours and closed; nothing a token's creator writes can become one.


/** @typedef {'listed'|'not_listed'|'impostor'|'unknown'} SignedVerdict */
/** @typedef {'allow'|'deny'|'no_verdict'} SignedAction */
/** @typedef {'definite'|'none'} Coverage */
/** @typedef {{ verdicts: readonly SignedVerdict[], actions: readonly SignedAction[], coverageIndependent: boolean }} CodeRule */

/** What was said about the token. listed, not_listed and impostor are definite and need definite coverage (rule R1). */
export const VERDICT_NUM = Object.freeze({ listed: 1, not_listed: 2, impostor: 3, unknown: 4 })
/** The definite verdicts. */
export const DEFINITE_VERDICTS = Object.freeze(/** @type {SignedVerdict[]} */ (['listed', 'not_listed', 'impostor']))

/** What a buyer may do. no_verdict is never read as allow. */
export const SIGNED_ACTION_NUM = Object.freeze({ allow: 1, deny: 2, no_verdict: 3 })

/** The coverage of the lists read: definite, or none. */
export const COVERAGE_NUM = Object.freeze({ definite: 1, none: 2 })

/** The US equity session of a reading (evm/core/stocks/market-session.mjs). */
export const SESSION_NUM = Object.freeze({ pre: 1, regular: 2, post: 3, closed: 4, unknown: 5 })

/** The issuer ids a statement may name in its lists, as bytes32 (right-padded ASCII). */
export const ISSUER_NUM = Object.freeze({ coinbase: 1, robinhood: 2, ondo: 3, dinari: 4 })

/**
 * Which issuers' lists exist on each chain, by EIP-155 chain id, in the order a statement names them: sorted by id
 * (rule R9), so a signer may copy a line as it is. Which issuer is the primary one is in the chain table
 * (scripts/stocks/stock-peg.mjs), never read from this order.
 */
export const CHAIN_ISSUERS = Object.freeze(/** @type {Record<number, readonly string[]>} */ ({
  8453: Object.freeze(['coinbase', 'dinari']),
  4663: Object.freeze(['ondo', 'robinhood']),
}))

/**
 * The number of every answer code (uint16). The order is the order the codes were numbered; a new code takes the next
 * free number, wherever answer-codes.mjs lists it.
 */
export const CODE_NUM = Object.freeze({
  issuer_listed: 1,
  issuer_listed_off_hours: 2,
  list_stale: 3,
  imitates: 4,
  not_listed: 5,
  cannot_tell: 6,
  name_match: 7,
  buy_allowed: 8,
  buy_denied: 9,
  buy_unknown: 10,
  buy_unverified: 11,
  simulation_only: 12,
  bad_arguments: 13,
  not_found: 14,
  refused: 15,
  rate_limited: 16,
  unavailable: 17,
  payment_unknown: 18,
  pass_no_credits: 19,
  payment_required: 20,
  simulation_timeout: 21,
})

/** Numbers that once meant a code and never will again. */
export const RETIRED_CODE_NUMS = Object.freeze(/** @type {number[]} */ ([]))

/**
 * The codes a statement may carry, and with which verdicts and actions (rules R4 to R6). A code that is not here (a
 * search, a simulation, every error) is never signed: it says nothing about the token.
 * coverageIndependent: every deny the code carries comes from a fact read on the chain (a pause, a policy rule, a
 * price), never from the issuer lists, so it may deny under an unknown verdict (rule R5). It is a property of the code,
 * so it is true only of a code that has no list-derived denial at all. buy_denied is not one: it also carries
 * not_listed and impostor denials, which rest on the lists, so under an unknown verdict it is never signed (outside
 * review, 18.12). No code carries the exception today; a list-independent denial would take a new, appended code.
 */
export const CODE_RULES = Object.freeze(/** @type {Record<string, CodeRule>} */ ({
  issuer_listed: Object.freeze({ verdicts: Object.freeze(['listed']), actions: Object.freeze(['allow']), coverageIndependent: false }),
  issuer_listed_off_hours: Object.freeze({ verdicts: Object.freeze(['listed']), actions: Object.freeze(['allow']), coverageIndependent: false }),
  list_stale: Object.freeze({ verdicts: Object.freeze(['unknown']), actions: Object.freeze(['no_verdict']), coverageIndependent: false }),
  imitates: Object.freeze({ verdicts: Object.freeze(['impostor']), actions: Object.freeze(['deny']), coverageIndependent: false }),
  not_listed: Object.freeze({ verdicts: Object.freeze(['not_listed']), actions: Object.freeze(['deny']), coverageIndependent: false }),
  cannot_tell: Object.freeze({ verdicts: Object.freeze(['unknown']), actions: Object.freeze(['no_verdict']), coverageIndependent: false }),
  buy_allowed: Object.freeze({ verdicts: Object.freeze(['listed']), actions: Object.freeze(['allow']), coverageIndependent: false }),
  buy_denied: Object.freeze({ verdicts: Object.freeze(['listed', 'not_listed', 'impostor']), actions: Object.freeze(['deny']), coverageIndependent: false }),
  buy_unknown: Object.freeze({ verdicts: Object.freeze(['listed', 'unknown']), actions: Object.freeze(['no_verdict']), coverageIndependent: false }),
  buy_unverified: Object.freeze({ verdicts: Object.freeze(['listed', 'unknown']), actions: Object.freeze(['no_verdict']), coverageIndependent: false }),
}))

/**
 * The number of a name in one of the tables above. An unknown name throws: it is never mapped to a default.
 * @param {Readonly<Record<string, number>>} table
 * @param {string} name
 * @returns {number}
 */
export function numOf (table, name) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(table, name)) throw new Error(`not a closed enum value: ${JSON.stringify(name)}`)
  return table[name]
}

/**
 * The name of a number in one of the tables above. An unknown or retired number throws. A bigint (what a typed-data
 * decoder gives for a uint) is read as its number; a string or anything else is not a number and throws.
 * @param {Readonly<Record<string, number>>} table
 * @param {number | bigint} n
 * @returns {string}
 */
export function nameOf (table, n) {
  const k = typeof n === 'bigint' ? Number(n) : n
  if (typeof k === 'number') for (const [name, v] of Object.entries(table)) if (v === k) return name
  throw new Error(`not a closed enum number: ${typeof n === 'bigint' || typeof n === 'number' ? String(n) : typeof n}`)
}

/**
 * Whether a statement may pair this verdict, action and code (rules R4, R5 and R6 of the signed-verdict standard).
 * The signer refuses a pair this says no to, and the verifier rejects one. R4 and R5 hold whatever the table says, so a
 * wrong line added to CODE_RULES cannot sign "allow" about a token that is not listed.
 * @param {string} verdict
 * @param {string} action
 * @param {string} code
 * @param {Readonly<Record<string, CodeRule>>} [rules] the table; only a test passes another
 * @returns {boolean}
 */
export function pairAllowed (verdict, action, code, rules = CODE_RULES) {
  if (!Object.prototype.hasOwnProperty.call(VERDICT_NUM, verdict)) return false
  if (!Object.prototype.hasOwnProperty.call(SIGNED_ACTION_NUM, action)) return false
  if (!Object.prototype.hasOwnProperty.call(rules, code)) return false
  const rule = rules[code]
  if (!rule.verdicts.includes(/** @type {SignedVerdict} */ (verdict)) || !rule.actions.includes(/** @type {SignedAction} */ (action))) return false
  // R4: allow only with listed.
  if (action === 'allow' && verdict !== 'listed') return false
  // R5: an unknown verdict allows only deny or no_verdict, and deny only from a code that does not rest on the lists.
  if (verdict === 'unknown' && action !== 'no_verdict' && !(action === 'deny' && rule.coverageIndependent)) return false
  return true
}

/**
 * Whether the issuer ids of a statement's lists are allowed on its chain: known, sorted by id, no duplicates (rule R9).
 * @param {number} chainId
 * @param {readonly string[]} issuers
 * @returns {boolean}
 */
export function issuersAllowed (chainId, issuers) {
  // A chain id is an integer this table holds as its own key; 'constructor' or '__proto__' is no chain, never a throw.
  if (!Number.isSafeInteger(chainId) || !Object.prototype.hasOwnProperty.call(CHAIN_ISSUERS, chainId)) return false
  const allowed = CHAIN_ISSUERS[chainId]
  if (!Array.isArray(issuers) || issuers.length === 0) return false
  for (let i = 0; i < issuers.length; i++) {
    if (!allowed.includes(issuers[i])) return false
    if (i > 0 && !(issuers[i - 1] < issuers[i])) return false
  }
  return true
}

/**
 * Whether a statement's lists are every issuer list of its chain: allowed (R9) and complete. Definite coverage, and so
 * every definite verdict (R1, R2), needs this; a statement that read only some of its chain's lists can carry neither,
 * whatever it says about their freshness (outside review, 18.12: Coinbase's list alone never covers Base, where a
 * Dinari token would read as "not listed").
 * @param {number} chainId
 * @param {readonly string[]} issuers
 * @returns {boolean}
 */
export function coverageComplete (chainId, issuers) {
  return issuersAllowed(chainId, issuers) && issuers.length === CHAIN_ISSUERS[chainId].length
}

