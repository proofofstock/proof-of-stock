// @ts-check
// apps/passport-multiplier.test.mjs: the passport's multiplier line. A null from an issuer that publishes multipliers is
// said in words, never left out; from an issuer that publishes none there is no line; exactly 1 with nothing pending
// stays silent. The block between the "multiplier line" markers in app.js is run here as it stands.
//
// Run: node apps/passport-multiplier.test.mjs
import fs from 'node:fs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const js = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')
const block = (js.match(/\/\/ ── multiplier line: begin[^\n]*\n([\s\S]*?)\n\s*\/\/ ── multiplier line: end/) || [])[1] || ''
check('app.js has the multiplier block and the passport draws it', block.length > 0 && /\n\s*multiplierField\(i\),/.test(js))
// eslint-disable-next-line no-new-func
const line = /** @type {(i: any) => null | [string, string, string | null]} */ (new Function('field', `${block}\nreturn multiplierField`)((/** @type {string} */ k, /** @type {string} */ v, /** @type {string | null} */ s) => [k, v, s]))
/** @param {string} name @param {number | null} multiplier @param {number | null} [pending] */
const of = (name, multiplier, pending = null) => JSON.stringify(line({ name, multiplier, multiplier_pending: pending }))

const UNKNOWN = JSON.stringify(['multiplier', 'unknown', 'the issuer gave no figure for this token'])
check('Coinbase with no figure: the line says so', of('coinbase', null) === UNKNOWN, of('coinbase', null))
check('Robinhood with no figure: the line says so', of('robinhood', null) === UNKNOWN, of('robinhood', null))
check('Ondo and Dinari publish none here: no line', of('ondo', null) === 'null' && of('dinari', null) === 'null', of('ondo', null) + of('dinari', null))
check('a pending value with no current one is shown, with both', of('robinhood', null, 8) === JSON.stringify(['multiplier', 'unknown', 'the issuer gave no figure for this token · pending 8']), of('robinhood', null, 8))
check('exactly 1 with nothing pending stays silent', of('coinbase', 1) === 'null' && of('robinhood', 1) === 'null')
check('0 is a figure, not a missing one', of('coinbase', 0) === JSON.stringify(['multiplier', '0', null]), of('coinbase', 0))
check('another figure, or a pending one, is shown as before', of('coinbase', 8) === JSON.stringify(['multiplier', '8', null]) && of('robinhood', 1, 2) === JSON.stringify(['multiplier', '1', 'pending 2']), of('coinbase', 8) + of('robinhood', 1, 2))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
