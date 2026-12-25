// @ts-check
// apps/landing-terminal-lists.test.mjs: the terminal's issuer lists. Its greeting and status bar name every list the
// front card's issuer-token cell sums (Coinbase's and Dinari's on Base, Robinhood's and Ondo's on Robinhood Chain), add
// up to that cell's number, and say "?" rather than a partial sum while a co-issuer list is not fresh (outside review,
// 23.12: the greeting used to name two lists, so its numbers fell short of the card's).
//
// The block between the "issuer lists" markers in app.js is run here as it stands, with app.js's own label tables;
// the figures below are made up.
//
// Run: node apps/landing-terminal-lists.test.mjs
import fs from 'node:fs'
import { tokensTileOf } from './stocks-trust-strip.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const js = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')
const block = (js.match(/\/\/ ── issuer lists: begin[^\n]*\n([\s\S]*?)\n\s*\/\/ ── issuer lists: end ──/) || [])[1] || ''
const table = (/** @type {string} */ name) => (js.match(new RegExp(`const ${name} = (\\{[^}]*\\})`)) || [])[1] || '{}'
check('app.js has the issuer-lists block and the two label tables', block.length > 0 && table('ISSUER_LABEL') !== '{}' && table('CHAIN_LABEL') !== '{}')

/** @typedef {{ who: string, n: number | null }} List */
/** @type {{ listsOn: (c: string | null, v: any) => List[], listsSum: (ls: List[]) => string, listsGreeting: (st: any, c: string) => string, listsCounted: (v: any) => string, listsStatus: (c: string, v: any, lastRead: string) => string }} */
// eslint-disable-next-line no-new-func
const T = new Function(`const ISSUER_LABEL = ${table('ISSUER_LABEL')}\nconst CHAIN_LABEL = ${table('CHAIN_LABEL')}\n${block}\nreturn { listsOn, listsSum, listsGreeting, listsCounted, listsStatus }`)()

/** @param {boolean} [fresh] */
const st = (fresh = true) => ({
  base: { registry_records: 1200, readings_tokens: 300, readings_priced: 20, co_lists: [{ issuer: 'dinari', count: 450, fresh }] },
  robinhood: { registry_records: 210, readings_tokens: 150, readings_priced: 40, co_lists: [{ issuer: 'ondo', count: 12, fresh: true }] },
})
// The same lists as the server hands the card (issuerLists): one entry per list, records counted.
const cardLists = [
  { chain: 'base', issuer: 'coinbase', records: 1200 }, { chain: 'base', issuer: 'dinari', records: 450 },
  { chain: 'robinhood', issuer: 'robinhood', records: 210 }, { chain: 'robinhood', issuer: 'ondo', records: 12 },
]
const card = tokensTileOf(/** @type {any} */ (cardLists)).n

const s = st()
const wide = `${T.listsGreeting(s, 'base')} · ${T.listsGreeting(s, 'robinhood')}`
check('the wide greeting names all four lists, each with its count', wide === 'Coinbase 1200 and Dinari 450 on Base (300 tracked, 20 with a usable gap now) · Robinhood 210 and Ondo 12 on Robinhood Chain (150 tracked, 40 with a usable gap now)', wide)
check('...and says the tracked tokens after the chain, not after one list', !/\d \(\d+ tracked[^)]*\) and /.test(wide), wide)
check('...and never calls the tracked tokens "with prices" (site audit, 24.12: that was the tracked count)', !/with prices/.test(wide) && !/with prices/.test(block), wide)
const noPriced = { base: { ...s.base, readings_priced: null } }
check('a status without readings_priced says the tracked count alone, never a guessed usable count', T.listsGreeting(noPriced, 'base') === 'Coinbase 1200 and Dinari 450 on Base (300 tracked)', T.listsGreeting(noPriced, 'base'))
const sum = (/** @type {string} */ x) => Number(x.replace(/,/g, ''))
const narrow = [T.listsCounted(s.base), T.listsCounted(s.robinhood)]
check('the narrow greeting\'s two sums add up to the card\'s issuer tokens', card === 1872 && sum(narrow[0]) + sum(narrow[1]) === card && narrow[0] === '1,650' && narrow[1] === '222', narrow.join(' + ') + ' vs ' + card)
check('the status bar names every list on the chain and their sum', T.listsStatus('base', s.base, '2m ago') === 'base: 1,650 listed, last price read 2m ago; lists: Coinbase 1200, Dinari 450', T.listsStatus('base', s.base, '2m ago'))

const stale = st(false)
check('a co-issuer list that is not fresh makes the chain\'s sum "?", never a partial sum', T.listsCounted(stale.base) === '?' && T.listsCounted(stale.robinhood) === '222', T.listsCounted(stale.base))
check('...and its own count "?" in the greeting and the status bar', T.listsGreeting(stale, 'base').includes('Dinari ?') && /^base: \? listed, .*Dinari \?$/.test(T.listsStatus('base', stale.base, '2m ago')), T.listsGreeting(stale, 'base'))
check('an unread own list is "?" too', T.listsCounted({ registry_records: null, co_lists: [] }) === '?')
check('a chain with no co-issuer lists counts its own list alone', T.listsCounted({ registry_records: 5 }) === '5' && T.listsOn('base', { registry_records: 5 }).length === 1)
check('the status bar uses the block\'s sentence, so the two cannot drift', /full: listsStatus\(c, v, /.test(js) && /\? `\$\{counted\(st\.base\)\} on Base · \$\{counted\(st\.robinhood\)\} on Robinhood Chain`/.test(js) && /const counted = listsCounted/.test(js) && /listsGreeting\(st, 'base'\)} · \$\{listsGreeting\(st, 'robinhood'\)}/.test(js))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
