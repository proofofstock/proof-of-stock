// apps/signed-enums.test.mjs: the numbers of the closed enums a signed statement uses (evm/core/stocks/signed-enums.mjs)
// are append-only, cover every answer code, mirror the sources they come from, and enforce rules R4 to R6 and R9.
//
// ⚠ FROZEN below is the copy that makes the tables append-only. Adding a value adds a line here; changing or removing
//   a line here is renumbering a published enum, which breaks every statement already signed. Do not.
//
// Run: node apps/signed-enums.test.mjs
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ANSWER_CODES, ACTION_OF } from '../evm/core/stocks/answer-codes.mjs'
import { SESSIONS } from '../evm/core/stocks/market-session.mjs'
import { ISSUERS, CO_ISSUERS, VERIFY_ONLY_ISSUERS } from '../evm/core/stocks/issuers.mjs'
import { CHAINS } from '../scripts/stocks/stock-peg.mjs'
import {
  VERDICT_NUM, DEFINITE_VERDICTS, SIGNED_ACTION_NUM, COVERAGE_NUM, SESSION_NUM, ISSUER_NUM, CHAIN_ISSUERS, CODE_NUM,
  RETIRED_CODE_NUMS, CODE_RULES, numOf, nameOf, pairAllowed, issuersAllowed, coverageComplete,
} from '../evm/core/stocks/signed-enums.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail !== undefined ? ': ' + JSON.stringify(detail) : ''))
}

const FROZEN = {
  VERDICT_NUM: { listed: 1, not_listed: 2, impostor: 3, unknown: 4 },
  SIGNED_ACTION_NUM: { allow: 1, deny: 2, no_verdict: 3 },
  COVERAGE_NUM: { definite: 1, none: 2 },
  SESSION_NUM: { pre: 1, regular: 2, post: 3, closed: 4, unknown: 5 },
  ISSUER_NUM: { coinbase: 1, robinhood: 2, ondo: 3, dinari: 4 },
  CODE_NUM: {
    issuer_listed: 1, issuer_listed_off_hours: 2, list_stale: 3, imitates: 4, not_listed: 5, cannot_tell: 6, name_match: 7,
    buy_allowed: 8, buy_denied: 9, buy_unknown: 10, buy_unverified: 11, simulation_only: 12, bad_arguments: 13,
    not_found: 14, refused: 15, rate_limited: 16, unavailable: 17, payment_unknown: 18, pass_no_credits: 19, payment_required: 20,
    simulation_timeout: 21,
  },
}
const TABLES = { VERDICT_NUM, SIGNED_ACTION_NUM, COVERAGE_NUM, SESSION_NUM, ISSUER_NUM, CODE_NUM }

console.log('append-only')
for (const [name, frozen] of Object.entries(FROZEN)) {
  const table = TABLES[name]
  const changed = Object.entries(frozen).filter(([k, v]) => table[k] !== v).map(([k]) => k)
  check(`${name}: every published number is still the same`, changed.length === 0, changed)
  const added = Object.keys(table).filter((k) => !(k in frozen))
  check(`${name}: nothing new without a line in FROZEN`, added.length === 0, added)
  const nums = Object.values(table)
  check(`${name}: numbers are positive integers, each used once`, nums.every((n) => Number.isInteger(n) && n > 0) && new Set(nums).size === nums.length, nums)
  check(`${name}: the tables cannot be written to`, Object.isFrozen(table))
}
const deepFrozen = (o) => Object.isFrozen(o) && Object.values(o).every((v) => v === null || typeof v !== 'object' || deepFrozen(v))
check('every exported table, and each array inside, cannot be written to', [CODE_RULES, CHAIN_ISSUERS, RETIRED_CODE_NUMS, DEFINITE_VERDICTS].every(deepFrozen))
check('a chain id that is no integer key of the table (constructor, __proto__, toString, a string) is no chain, never a throw', ['constructor', '__proto__', 'toString', '8453', 8453.5, NaN].every((c) => { try { return issuersAllowed(/** @type {any} */ (c), ['coinbase']) === false } catch { return false } }))
check('codes fit a uint16, the others a uint8', Object.values(CODE_NUM).every((n) => n < 65536) && [VERDICT_NUM, SIGNED_ACTION_NUM, COVERAGE_NUM, SESSION_NUM, ISSUER_NUM].every((t) => Object.values(t).every((n) => n < 256)))
check('a retired code number is never taken again', RETIRED_CODE_NUMS.every((n) => !Object.values(CODE_NUM).includes(n)))

console.log('in step with the sources')
// As sets: a code answer-codes.mjs lists in its middle still takes the next free number here (append-only).
check('every answer code has a number, and nothing else does', [...Object.keys(CODE_NUM)].sort().join() === [...ANSWER_CODES].sort().join(), { missing: ANSWER_CODES.filter((c) => !(c in CODE_NUM)), extra: Object.keys(CODE_NUM).filter((c) => !ANSWER_CODES.includes(c)) })
check('every market session has a number, and nothing else does', [...Object.keys(SESSION_NUM)].sort().join() === [...SESSIONS].sort().join(), SESSIONS)
// An issuer read only on a chain without the `signed` capability is in no statement, so it has no number to keep forever.
const signedIssuers = [...new Set(Object.entries(CHAINS).flatMap(([c, C]) => [C.issuer, ...(CO_ISSUERS[c] || [])]))].sort()
check('every issuer read on a signed chain has a number, and nothing else does', Object.keys(ISSUER_NUM).sort().join() === signedIssuers.join(), signedIssuers)
const unsigned = Object.keys(ISSUERS).filter((i) => !signedIssuers.includes(i)), verifyOnly = Object.values(VERIFY_ONLY_ISSUERS).flatMap((x) => [x.primary, ...x.co])
check('...and an issuer without one is read on a chain served for verify alone', unsigned.length === 1 && unsigned.every((i) => verifyOnly.includes(i)), unsigned)
for (const [slug, C] of Object.entries(CHAINS)) {
  const want = [C.issuer, ...(CO_ISSUERS[slug] || [])].sort()
  check(`${slug} (${C.chainId}): its primary issuer and its co-issuers, sorted by id as a statement names them`, (CHAIN_ISSUERS[C.chainId] || []).join() === want.join(), { have: CHAIN_ISSUERS[C.chainId], want })
  check(`${slug}: a line of the table copied as it is passes R9 and is complete`, issuersAllowed(C.chainId, CHAIN_ISSUERS[C.chainId]) && coverageComplete(C.chainId, CHAIN_ISSUERS[C.chainId]))
}
check('no chain beyond the ones read', Object.keys(CHAIN_ISSUERS).length === Object.keys(CHAINS).length)

console.log('names and numbers, both ways')
check('a name gives its number', numOf(CODE_NUM, 'imitates') === 4 && numOf(VERDICT_NUM, 'unknown') === 4)
check('a number gives its name', nameOf(CODE_NUM, 4) === 'imitates' && nameOf(SIGNED_ACTION_NUM, 3) === 'no_verdict')
const throws = (f) => { try { f(); return false } catch { return true } }
check('a name that is not a string throws, even one that reads as a name (an array, a boxed string)', throws(() => numOf(CODE_NUM, /** @type {any} */ (['imitates']))) && throws(() => numOf(CODE_NUM, /** @type {any} */ (new String('imitates')))))
check('an unknown name throws, never a default', throws(() => numOf(CODE_NUM, 'other')) && throws(() => numOf(CODE_NUM, 'toString')) && throws(() => numOf(VERDICT_NUM, 'LISTED')))
check('an unknown number throws', throws(() => nameOf(CODE_NUM, 0)) && throws(() => nameOf(CODE_NUM, 999)) && throws(() => nameOf(VERDICT_NUM, /** @type {any} */ ('1'))))
{
  let ok = false
  try { ok = nameOf(CODE_NUM, 4n) === 'imitates' && nameOf(VERDICT_NUM, 1n) === 'listed' } catch { ok = false }
  check('a bigint from a typed-data decoder reads as its number', ok)
}
{
  let msg = ''
  try { nameOf(CODE_NUM, 999n) } catch (e) { msg = String(e && e.message) }
  check('an unknown bigint throws the closed message, never a serialisation error', msg === 'not a closed enum number: 999', msg)
}

console.log('which codes may be signed, and with what (R4 to R6)')
const SIGNABLE = ['issuer_listed', 'issuer_listed_off_hours', 'list_stale', 'imitates', 'not_listed', 'cannot_tell', 'buy_allowed', 'buy_denied', 'buy_unknown', 'buy_unverified']
check('exactly the decisions about a token are signable; a search, a simulation and every error are not', Object.keys(CODE_RULES).join() === SIGNABLE.join(), Object.keys(CODE_RULES))
const verdicts = Object.keys(VERDICT_NUM), actions = Object.keys(SIGNED_ACTION_NUM)
const pairs = []
for (const code of Object.keys(CODE_NUM)) for (const v of verdicts) for (const a of actions) if (pairAllowed(v, a, code)) pairs.push([v, a, code])
check('R4: allow only with listed', pairs.every(([v, a]) => a !== 'allow' || v === 'listed'), pairs.filter(([v, a]) => a === 'allow' && v !== 'listed'))
check('R5: unknown only with no_verdict, or deny from a code that does not rest on the lists', pairs.every(([v, a, c]) => v !== 'unknown' || a === 'no_verdict' || (a === 'deny' && CODE_RULES[c].coverageIndependent)))
check('R6: a code is signed only with the verdicts and actions it declares', pairs.every(([v, a, c]) => CODE_RULES[c].verdicts.includes(v) && CODE_RULES[c].actions.includes(a)))
check('every signable code has at least one allowed pair', SIGNABLE.every((c) => pairs.some((p) => p[2] === c)))
check('a definite verdict code never pairs with unknown, and cannot_tell never with a definite verdict', !pairAllowed('unknown', 'deny', 'not_listed') && !pairAllowed('listed', 'no_verdict', 'cannot_tell') && !pairAllowed('not_listed', 'allow', 'buy_allowed'))
{
  const wrong = { too_wide: { verdicts: ['listed', 'not_listed', 'impostor', 'unknown'], actions: ['allow', 'deny', 'no_verdict'], coverageIndependent: false } }
  check('R4 holds whatever the table says: a wrong line cannot allow a token that is not listed', ['not_listed', 'impostor', 'unknown'].every((v) => !pairAllowed(v, 'allow', 'too_wide', wrong)) && pairAllowed('listed', 'allow', 'too_wide', wrong))
  check('R5 holds whatever the table says: a wrong line cannot deny from the lists under an unknown verdict', !pairAllowed('unknown', 'deny', 'too_wide', wrong) && pairAllowed('unknown', 'no_verdict', 'too_wide', wrong))
}
check('buy_denied, which also carries list-derived denials, never pairs with an unknown verdict (R5 in the verifier too)', !pairAllowed('unknown', 'deny', 'buy_denied') && !CODE_RULES.buy_denied.coverageIndependent)
check('no code may deny without the lists today: the exception waits for a code with no list-derived denial', Object.values(CODE_RULES).every((r) => !r.coverageIndependent))
{
  const chainOnly = { chain_only: { verdicts: ['unknown'], actions: ['deny'], coverageIndependent: true } }
  check('...and the exception still works for such a code', pairAllowed('unknown', 'deny', 'chain_only', chainOnly))
}
check('a code that is not signable is refused with every pair', ['name_match', 'simulation_only', 'payment_required'].every((c) => verdicts.every((v) => actions.every((a) => !pairAllowed(v, a, c)))))
check('names outside the tables are refused, never defaulted', !pairAllowed('LISTED', 'allow', 'issuer_listed') && !pairAllowed('listed', 'yes', 'issuer_listed') && !pairAllowed('listed', 'allow', '__proto__'))
// The signed action is about the token's identity: allow says "this contract is the stock", which a listed verdict
// earns. Since 24.12 the two listed identity codes ask the agent for check_before_buy (the list says nothing about price,
// size or liquidity), and they still sign allow; no other code that is not buy_ok signs allow.
check('the signed action agrees with the answer\'s own action: a code an agent may act on as buy_ok signs allow, a do_not_buy signs deny', SIGNABLE.every((c) => {
  const signed = CODE_RULES[c].actions[0]
  if (ACTION_OF[c] === 'buy_ok') return signed === 'allow'
  if (ACTION_OF[c] === 'do_not_buy') return signed === 'deny'
  return signed !== 'allow' || c === 'issuer_listed' || c === 'issuer_listed_off_hours'
}))
check('the definite verdicts are the three the standard names', DEFINITE_VERDICTS.join() === 'listed,not_listed,impostor')

console.log('issuer ids on a chain (R9)')
check('Base: Coinbase alone, and with Dinari in order', issuersAllowed(8453, ['coinbase']) && issuersAllowed(8453, ['coinbase', 'dinari']))
check('complete coverage: every issuer list of the chain, never a part (Coinbase alone does not cover Base)', coverageComplete(8453, ['coinbase', 'dinari']) && !coverageComplete(8453, ['coinbase']) && !coverageComplete(8453, ['dinari']) && coverageComplete(4663, ['ondo', 'robinhood']) && !coverageComplete(4663, ['robinhood']))
check('complete coverage refuses what R9 refuses: order, duplicates, another chain, an unknown chain', !coverageComplete(4663, ['robinhood', 'ondo']) && !coverageComplete(8453, ['coinbase', 'coinbase']) && !coverageComplete(8453, ['coinbase', 'robinhood']) && !coverageComplete(1, ['coinbase', 'dinari']) && !coverageComplete(8453, []))
check('Robinhood Chain: Ondo and Robinhood sorted by id', issuersAllowed(4663, ['ondo', 'robinhood']) && !issuersAllowed(4663, ['robinhood', 'ondo']))
check('another chain\'s issuer, a duplicate, an empty list, an unknown chain: refused', !issuersAllowed(8453, ['robinhood']) && !issuersAllowed(8453, ['coinbase', 'coinbase']) && !issuersAllowed(8453, []) && !issuersAllowed(1, ['coinbase']))

console.log('published')
{
  const md = fs.readFileSync(new URL('../docs/reference/signed-enums.md', import.meta.url), 'utf8')
  for (const [name, table] of Object.entries(TABLES)) {
    const start = md.indexOf(`<a id="${name}"></a>`)
    const sec = start < 0 ? '' : md.slice(start, md.indexOf('<a id=', start + 1) < 0 ? undefined : md.indexOf('<a id=', start + 1))
    const rows = [...sec.matchAll(/^\| `([a-z_]+)` \| (\d+) \|/gm)].map((m) => [m[1], Number(m[2])])
    check(`signed-enums.md lists ${name} exactly, in order`, JSON.stringify(rows) === JSON.stringify(Object.entries(table)), rows)
  }
  const rulesSec = md.slice(md.indexOf('<a id="CODE_RULES"></a>'))
  const ruleRows = [...rulesSec.matchAll(/^\| `([a-z_]+)` \| ([a-z_, ]+) \| ([a-z_, ]+) \| (yes|no) \|/gm)].map((m) => [m[1], m[2].split(', ').join(), m[3].split(', ').join(), m[4] === 'yes'])
  const want = Object.entries(CODE_RULES).map(([c, r]) => [c, r.verdicts.join(), r.actions.join(), r.coverageIndependent])
  check('signed-enums.md lists the signable codes with their verdicts, actions and coverage', JSON.stringify(ruleRows) === JSON.stringify(want), ruleRows)
}

console.log('typed')
{
  // The type check itself is scripts/typecheck.test.mjs: one tsc run over every file that opts in.
  const mod = fileURLToPath(new URL('../evm/core/stocks/signed-enums.mjs', import.meta.url))
  check('the module opts in with // @ts-check', fs.readFileSync(mod, 'utf8').replace(/\r\n/g, '\n').startsWith('// @ts-check\n'))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
