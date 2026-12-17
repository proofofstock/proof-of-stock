// @ts-check
// scripts/outreach/impostor-digest.test.mjs: the weekly Impostor Report digest drafts. Pins:
//   - every figure comes from the answer handed in (nothing written into the script), with the day stamped;
//   - a chain not read is named and left out of the figures, never counted as zero;
//   - the posts carry our words, the figures and cashtags only, and fit an X post; "since last week" from the last issue;
//   - a second language comes from a words file beside the drafts (Russian, outside the repository), checked whole;
//   - the cards are drawn at 1200 × 675 and 1080 × 1080; the script and this test pass tsc.
//
// Synthetic answers only. Run: node scripts/outreach/impostor-digest.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { digestOf, topFromPage, postOf, wordsFrom, EN, deltaOf, cardHtml, previousOf, usd, writeIssue, insideRepo, MAX_LIST_AGE_MS, BUYERS_METHOD } from './impostor-digest.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + String(detail) : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-17T14:00:00Z')
const chain = (/** @type {number} */ k) => ({ generated_at: `2026-12-17T1${k}:00:00Z`, listed: 100 * k, window_days: 7, in_window: 10 * k, bought: { buyers: 20 * k, buyers_distinct: true, likely_real_buyers: 5 * k, likely_real_usd: 1000.5 * k } })
const API = { chains: { base: chain(2), robinhood: chain(1) } }
const PAGE = '<button data-share-text="Impostor Report: 300 contracts pose as issuer stock tokens on Base. Most copied: $GME $NVDA $AAPL. Check the contract, not the name." hidden>'

console.log('the figures')
{
  const top = topFromPage(PAGE)
  check('the most copied come from the page\'s own share text, as cashtags', top.join(' ') === '$GME $NVDA $AAPL')
  check('a page without the sentence gives none', topFromPage('<html></html>').length === 0)
  check('the sentence anywhere else on the page (a creator\'s text) is never read', topFromPage('<td>Most copied: $SCAM.</td>').length === 0)
  const d = digestOf(API, top, NOW, { builtAt: NOW })
  check('summed over the chains read, with the day and the oldest list time', d.listed === 300 && d.week === 30 && d.realUsd === 3001.5 && d.date === '2026-12-17' && d.generatedAt === '2026-12-17T11:00:00Z' && d.read.join() === 'base,robinhood')
  // Outside audit, 17.12: a wallet on both chains would be counted twice by a sum; the largest chain's is a lower bound.
  check('buyers are never summed across chains: the largest chain\'s, a lower bound', d.buyers === 40 && d.realBuyers === 10)
  const buys = digestOf({ chains: { base: { ...chain(2), bought: { ...chain(2).bought, buyers_distinct: false } }, robinhood: chain(1) } }, [], NOW, { builtAt: NOW })
  check('a chain that counts buys, not wallets: no buyer count at all, the dollars still', buys.buyers === null && buys.realBuyers === null && buys.realUsd === 3001.5 && !postOf(EN, buys, null, 'L').includes('buyers') && !cardHtml(buys, 'x', 'h').includes('likely real buyers for'))
  // Every chain is judged on its own age, against the real build time (48 h), and every chain the site serves is expected.
  const old = digestOf({ chains: { base: chain(2), robinhood: { ...chain(1), generated_at: '2026-11-26T11:00:00Z' } } }, [], NOW, { builtAt: NOW })
  check('a chain whose list is three weeks old is not read: named, left out', old.read.join() === 'base' && old.unread.join() === 'robinhood' && old.listed === 200)
  check('...judged against the build time, not the --date day', digestOf(API, [], Date.parse('2026-12-10T12:00:00Z'), { builtAt: NOW + MAX_LIST_AGE_MS + 3600e3 }).read.length === 0)
  check('a chain with no time at all is not read', digestOf({ chains: { base: chain(2), robinhood: { ...chain(1), generated_at: undefined } } }, [], NOW, { builtAt: NOW }).unread.join() === 'robinhood')
  const gone = digestOf({ chains: { base: chain(2) } }, [], NOW, { builtAt: NOW })
  check('a chain the answer leaves out is named as not read', gone.unread.join() === 'robinhood' && postOf(EN, gone, null, 'L').includes('Robinhood Chain: not read this week'))
  const half = digestOf({ chains: { base: chain(2), robinhood: { error: 'not read' } } }, top, NOW, { builtAt: NOW })
  check('a chain not read is named and left out, never a zero', half.unread.join() === 'robinhood' && half.listed === 200 && half.realBuyers === 10)
  const other = digestOf({ chains: { base: { ...chain(1), window_days: 30 } } }, [], NOW, { builtAt: NOW })
  check('a window that is not 7 days is no weekly figure', other.week === null)
  check('a cashtag that is not a ticker is dropped', digestOf(API, ['$GME', 'scam<b>', '$NVDA'], NOW, { builtAt: NOW }).top.join() === '$GME,$NVDA')
  check('dollars in short: $2.53M, $842K, $9.4K, $950', usd(2531234) === '$2.53M' && usd(842000) === '$842K' && usd(9480) === '$9.4K' && usd(950) === '$950' && usd(950.9) === '$950')
  check('rounded down, never up, since each is a lower bound: $999K, $1.99M', usd(999999) === '$999K' && usd(999600) === '$999K' && usd(1999999) === '$1.99M')
  check('six most copied, or a ticker with a hyphen, still read', topFromPage('<b data-share-text="Impostor Report: x. Most copied: $A $B $C $D $E $BRK-B." hidden>').length === 6)
}

console.log('the posts')
{
  const d = digestOf(API, ['$GME', '$NVDA'], NOW, { builtAt: NOW })
  const en = postOf(EN, d, null, 'https://proofofstock.com/impostors')
  // A second language as the drafts' folder holds it: a stand-in in Latin letters, since this repository's text is Latin.
  const XX = wordsFrom({ ...EN, locale: 'de-DE', months: ['jan', 'feb', 'mar', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'], day: '{d}. {month}', and: ' und ', million: ' Mio', thousand: ' Tsd', head: 'Woche {day}', since: 'Seit {since}: +{dusd}, +{dbuyers}' })
  const xx = XX ? postOf(XX, { ...d, listed: 3000 }, null, 'L') : ''
  check('English with the link and the cashtags', en.startsWith('Impostor Report, week of Dec 17') && en.includes('Most copied: $GME $NVDA') && en.endsWith('https://proofofstock.com/impostors'))
  check('another language from its words file: its dates, separators, units and "and"', xx.startsWith('Woche 17. dez') && xx.includes('3.000 look-alike') && xx.includes('Base und Robinhood Chain') && xx.includes('$3 Tsd'), xx)
  check('a words file missing a key, or with 11 months, or a line that lost a figure, is refused', wordsFrom({ ...EN, cta: undefined }) === null && wordsFrom({ ...EN, months: EN.months.slice(1) }) === null && wordsFrom(null) === null && wordsFrom({ ...EN, paid: 'At least {buyers} likely real buyers paid for them.' }) === null)
  check('the figures as the site gives them', en.includes('300 look-alike stock tokens on Base and Robinhood Chain, 30 new this week.') && en.includes('At least 10 likely real buyers paid $3K+ for them.'))
  check('fits an X post (a link counts 23)', en.replace('https://proofofstock.com/impostors', 'x'.repeat(23)).length <= 280, en.length)
  // Wallets are the largest chain's: "+N buyers" only between issues of one chain each, counted the same way.
  const one = digestOf({ chains: { base: API.chains.base } }, ['$GME'], NOW, { builtAt: NOW, chains: ['base'] })
  const prev = { ...one, date: '2026-12-10', realUsd: one.realUsd == null ? null : one.realUsd - 2001.5, realBuyers: (one.realBuyers ?? 0) - 5, buyers: 40, listed: 250 }
  const delta = deltaOf(one, prev)
  check('since the last issue: the dollars and buyers added', delta?.realUsd === 2001.5 && delta.realBuyers === 5 && postOf(EN, one, delta, 'L').includes(', +5 buyers.') && XX !== null && postOf(XX, one, delta, 'L').includes(', +5'), postOf(EN, one, delta, 'L'))
  const two = deltaOf(d, { ...d, date: '2026-12-10', realUsd: 1000, realBuyers: 5 })
  check('two chains read: the dollars may change, but no "+N buyers" (overlap moves the largest chain\'s count either way)', two?.realBuyers === null && two.buyers === null && !postOf(EN, d, two, 'L').includes('buyers.'))
  check('an issue counted another way (no method: a sum) is no base for "+N buyers"', deltaOf(one, { ...prev, buyersMethod: undefined })?.realBuyers === null && one.buyersMethod === BUYERS_METHOD)
  check('the build time is the real clock unless a test gives one', digestOf({ chains: { base: { ...API.chains.base, generated_at: new Date(Date.now() - 3600e3).toISOString() } } }, [], Date.parse('2026-12-01T12:00:00Z'), { chains: ['base'] }).read.join() === 'base' && digestOf({ chains: { base: { ...API.chains.base, generated_at: '2026-11-01T00:00:00Z' } } }, [], Date.parse('2026-11-01T12:00:00Z'), { chains: ['base'] }).read.length === 0)
  check('a list dated a day ahead of the build is not read', digestOf({ chains: { base: { ...API.chains.base, generated_at: new Date(NOW + 86400e3).toISOString() } } }, [], NOW, { builtAt: NOW, chains: ['base'] }).read.length === 0)
  check('the oldest list time by the clock, not by the letters', digestOf({ chains: { base: { ...API.chains.base, generated_at: new Date(NOW - 3600e3).toISOString() }, robinhood: { ...API.chains.robinhood, generated_at: new Date(NOW - 7200e3).toISOString().replace('Z', '+00:00') } } }, [], NOW, { builtAt: NOW }).generatedAt === new Date(NOW - 7200e3).toISOString().replace('Z', '+00:00'))
  check('fewer buyers than last time: no "since" line, never "+-3"', !postOf(EN, d, { ...(delta || { since: '2026-12-10', listed: 0, buyers: 0, realUsd: 10 }), realBuyers: -3 }, 'L').includes('Since'))
  check('one likely real buyer, or none paid: no "at least N buyers" line, and no "$0+" lead', !postOf(EN, { ...d, realBuyers: 1 }, null, 'L').includes('At least') && !cardHtml({ ...d, realUsd: 0 }, 'x', 'h').includes('$0+'))
  check('no "since" between issues that read different chains, either way', deltaOf({ ...one, read: ['base', 'robinhood'] }, prev) === null && deltaOf(one, { ...prev, read: ['base', 'robinhood'] }) === null)
  const half = digestOf({ chains: { base: chain(2), robinhood: { error: 'x' } } }, [], NOW, { builtAt: NOW })
  const long = postOf(EN, { ...half, top: ['$GOOGL', '$NVDA', '$AAPL'], listed: 12345, week: 1234, realBuyers: 12345, realUsd: 12345678 }, { since: '2026-12-10', listed: 1, buyers: 1, realBuyers: 999, realUsd: 999999 }, 'https://proofofstock.com/impostors')
  check('a long week still fits an X post: the "since" line goes first', long.replace('https://proofofstock.com/impostors', 'x'.repeat(23)).length <= 280 && !long.includes('Since'), long.length)
  check('a chain not read is said in the post', postOf(EN, half, null, 'L').includes('Robinhood Chain: not read this week, not counted.'))
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'digest-'))
  try {
    fs.mkdirSync(path.join(out, '2026-12-10')); fs.writeFileSync(path.join(out, '2026-12-10', 'summary.json'), JSON.stringify(prev))
    fs.mkdirSync(path.join(out, '2026-12-17')); fs.writeFileSync(path.join(out, '2026-12-17', 'summary.json'), JSON.stringify(d))
    check('the last issue is the newest one before this day', previousOf(out, '2026-12-17')?.date === '2026-12-10' && previousOf(out, '2026-12-10') === null)
  } finally { fs.rmSync(out, { recursive: true, force: true }) }
}

console.log('the cards')
{
  const d = digestOf(API, ['$GME'], NOW, { builtAt: NOW })
  const x = cardHtml(d, 'x', 'proofofstock.com'), sq = cardHtml(d, 'square', 'proofofstock.com')
  check('X: 1200 × 675; square: 1080 × 1080', x.includes('width: 1200px; height: 675px') && sq.includes('width: 1080px; height: 1080px'))
  check('the lead is what likely real buyers paid, a lower bound; the date is stamped', x.includes('$3K+') && x.includes('at least 10') && x.includes('WEEK OF DEC 17 2026') && x.includes('proofofstock.com/impostors'))
  check('a hostile word is escaped, never markup', !cardHtml({ ...d, top: ['<script>'] }, 'x', 'h').includes('<script>'))
}

console.log('an issue is written whole, once')
{
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'digest-out-'))
  try {
    const d = digestOf(API, ['$GME'], NOW, { builtAt: NOW })
    /** @type {string[]} */
    const order = []
    const draw = (/** @type {any} */ _d, /** @type {string} */ dir) => { for (const f of ['card-x.png', 'card-square.png']) { fs.writeFileSync(path.join(dir, f), Buffer.alloc(2000)); order.push(f) } check('the cards are drawn before summary.json exists', !fs.existsSync(path.join(dir, 'summary.json'))) }
    const dir = writeIssue({ d, out, origin: 'https://proofofstock.com', ru: null, draw })
    check('written into <out>/<date>, every file, no draft left over', dir === path.join(out, '2026-12-17') && ['post-en.md', 'card-x.png', 'card-square.png', 'summary.json'].every((f) => fs.existsSync(path.join(dir, f))) && !fs.readdirSync(out).some((f) => f.startsWith('.draft')))
    let refused = ''
    const drawsBefore = order.length
    try { writeIssue({ d: { ...d, listed: 1 }, out, origin: 'https://proofofstock.com', ru: null, draw }) } catch (e) { refused = String(e) }
    check('an issue already there is refused before any drawing (a --date typo never rewrites last week)', refused.includes('already holds an issue') && order.length === drawsBefore && JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')).listed === 300)
    writeIssue({ d: { ...d, listed: 7 }, out, origin: 'https://proofofstock.com', ru: null, draw, replace: true })
    check('...and replaced whole only with --replace', JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')).listed === 7)
    let failedDraw = ''
    try { writeIssue({ d: { ...d, date: '2026-12-24' }, out, origin: 'https://proofofstock.com', ru: null, draw: () => { throw new Error('no browser') } }) } catch (e) { failedDraw = String(e) }
    // A second run that finished first: its issue appears while this one draws. Never deleted, never overwritten.
    let raced = ''
    try { writeIssue({ d: { ...d, date: '2026-12-31', listed: 2 }, out, origin: 'https://proofofstock.com', ru: null, draw: (a, b) => { draw(a, b); fs.mkdirSync(path.join(out, '2026-12-31')); fs.writeFileSync(path.join(out, '2026-12-31', 'summary.json'), '{"listed":1}') } }) } catch (e) { raced = String(e) }
    check('an issue that appeared while this one drew is kept, not deleted', raced.includes('already holds an issue') && fs.readFileSync(path.join(out, '2026-12-31', 'summary.json'), 'utf8') === '{"listed":1}' && !fs.readdirSync(out).some((f) => f.startsWith('.draft')))
    let keptOld = ''
    try { writeIssue({ d: { ...d, listed: 9 }, out, origin: 'https://proofofstock.com', ru: null, replace: true, draw: () => { throw new Error('no browser') } }) } catch (e) { keptOld = String(e) }
    check('--replace with a card not drawn keeps the approved issue as it was', keptOld.includes('no browser') && JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')).listed === 7 && !fs.readdirSync(out).some((f) => f.startsWith('.old') || f.startsWith('.draft')))
    check('a card not drawn: no issue folder, no summary, no draft left', failedDraw.includes('no browser') && !fs.existsSync(path.join(out, '2026-12-24')) && !fs.readdirSync(out).some((f) => f.startsWith('.draft')))
  } finally { fs.rmSync(out, { recursive: true, force: true }) }
  const root = fileURLToPath(new URL('../..', import.meta.url))
  check('--out inside the repository is refused, whatever the case of the letters on Windows', insideRepo(path.join(root, 'x'), root) && insideRepo(path.join(root.toUpperCase(), 'x'), root, 'win32') && !insideRepo(os.tmpdir(), root))
  check('...and a sibling whose name starts with the repository\'s is not inside it', !insideRepo(root.replace(/[\\/]+$/, '') + '-x', root))
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL('./impostor-digest.mjs', import.meta.url)), '--origin', 'http://127.0.0.1:9', '--out', path.join(root, 'drafts-here')], { encoding: 'utf8', timeout: 30000 })
  check('the command refuses --out inside the repository before it reads anything', ran.status === 1 && ran.stderr.includes('never go inside the repository') && !fs.existsSync(path.join(root, 'drafts-here')), ran.stderr)
  const card = cardHtml(digestOf({ chains: { base: chain(2), robinhood: { error: 'x' } } }, [], NOW, { builtAt: NOW }), 'x', 'h')
  check('the card names a chain not read, as the post does', card.includes('Robinhood Chain not read: not counted'))
}

console.log('typed')
{
  const tsc = fileURLToPath(new URL('../../node_modules/typescript/bin/tsc', import.meta.url))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    const files = ['./impostor-digest.mjs', './impostor-digest.test.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)))
    for (const f of files) check(`${path.basename(f)} opts in with // @ts-check`, fs.readFileSync(f, 'utf8').startsWith('// @ts-check\n'))
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--strict', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--skipLibCheck', '--types', 'node', ...files], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('they pass tsc --strict', r.status === 0, (r.stdout + r.stderr).slice(0, 1200))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
