// @ts-check
// apps/stats-agent-trend.test.mjs: all and returning agents by day on /stats (apps/stats-agent-trend.mjs). Synthetic
// day files and documentation addresses only; no number here is a real one.
//
// Run: node apps/stats-agent-trend.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readStore, trendDays, returningOf, createAgentTrend, average, weekChange, trendChart, agentTrendBlocks, LOOKBACK_DAYS, TREND_CACHE_MS, MAX_FILE_BYTES, HOW_WE_COUNT, ALL_TITLE, BACK_TITLE, ALL_DEFINITION, BACK_DEFINITION } from './stats-agent-trend.mjs'
import { createAgentCount, BUCKETS } from './stocks-agent-count.mjs'
import { createAnalytics } from './stocks-analytics.mjs'
import { statsPage } from './stocks-stats.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail = '') => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-agent-trend-'))
const DAY = 864e5
/** @param {string} d @param {number} n */
const add = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
/** @param {number} i */
const k = (i) => i.toString(16).padStart(5, '0')
/** @param {string} dir @param {'agents'|'checked'} kind @param {string} day @param {number[]} ids @param {string} [eol] */
const writeOne = (dir, kind, day, ids, eol = '\n') => fs.writeFileSync(path.join(dir, `${kind}-${day}.txt`), ids.map(k).join(eol) + (ids.length ? eol : ''))
/** The day's agents, each of which ran a check. @param {string} dir @param {string} day @param {number[]} ids @param {string} [eol] */
const write = (dir, day, ids, eol = '\n') => { writeOne(dir, 'agents', day, ids, eol); writeOne(dir, 'checked', day, ids, eol) }
/** @param {string} name */
const mk = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); return d }
/** @param {number} a @param {number} b */
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i)

console.log('1. agents that ran a check and returning ones per day, from synthetic day files')
{
  const dir = mk('store')
  const today = '2026-12-20', since = '2026-12-01'
  fs.writeFileSync(path.join(dir, 'checked.since'), since + '\n')
  // Agents 0..9 run a check every day; each day also brings 5 new ones of its own (1000 + 10*i ...), and 50 that only
  // connect or list the tools (in the agents file, not in the checked one).
  for (let i = 0; i < 20; i++) {
    const ids = [...range(0, 10), ...range(1000 + i * 10, 1005 + i * 10)]
    writeOne(dir, 'agents', add(since, i), [...ids, ...range(50000, 50050)])
    writeOne(dir, 'checked', add(since, i), ids)
  }
  // Today: 3 regulars and 2 new, so far.
  write(dir, today, [0, 1, 2, 9000, 9001])
  // A file older than the window is never read.
  write(dir, '2026-10-01', [0, 1, 2])
  const now = Date.parse(today + 'T12:00:00Z')
  const store = readStore(dir, now)
  check('the store starts on its first day and runs to today, one row a day', store != null && store.start === since && store.days.length === 20 && store.days[19].day === today, JSON.stringify(store && { s: store.start, n: store.days.length }))
  const t = store ? trendDays(store) : []
  const by = Object.fromEntries(t.map((d) => [d.day, d]))
  check('agents that ran a check: the day\'s checked buckets, 15 a full day; those that only connected or listed are not counted', t.slice(0, 19).every((d) => d.all === 15), t.map((d) => d.all).join(','))
  check('returning: the day\'s agents that also ran a check on one of the 7 days before, the regulars only', t.slice(LOOKBACK_DAYS, 19).every((d) => d.back === 10), t.map((d) => d.back).join(','))
  check('a day whose 7 days before are not all held has no returning number (null, not zero)', t.slice(0, LOOKBACK_DAYS).every((d) => d.back === null), t.slice(0, 8).map((d) => d.back).join(','))
  check('today is marked partial, and only today', by[today].partial === true && t.filter((d) => d.partial).length === 1 && by[today].all === 5 && by[today].back === 3, JSON.stringify(by[today]))
  // An agent seen 8 days before and not since is not returning: the lookback is 7 days, not "ever".
  const d2 = mk('lookback')
  fs.writeFileSync(path.join(d2, 'checked.since'), '2026-12-01\n')
  for (let i = 0; i < 9; i++) write(d2, add('2026-12-01', i), i === 0 ? [7] : i === 8 ? [7, 8] : [8])
  writeOne(d2, 'agents', '2026-12-10', [5])
  const t2 = trendDays(/** @type {any} */ (readStore(d2, Date.parse('2026-12-10T01:00:00Z'))))
  const d9 = t2.find((d) => d.day === '2026-12-09')
  check('an agent last seen 8 days before is not counted as returning; one seen within 7 days is', d9 != null && d9.all === 2 && d9.back === 1, JSON.stringify(d9))
  check('a day with agents and no checked file is a day with no check: zero, not unknown', t2.find((d) => d.day === '2026-12-10')?.all === 0)
  // A checked bucket the same day's agents file does not hold is not counted (as apps/stocks-agent-count.mjs reads it).
  const d3 = mk('orphan')
  writeOne(d3, 'agents', '2026-12-05', [1]); writeOne(d3, 'checked', '2026-12-05', [1, 2])
  check('a checked bucket that is not among the day\'s agents is not counted', trendDays(/** @type {any} */ (readStore(d3, Date.parse('2026-12-05T10:00:00Z'))))[0].all === 1)
}

console.log('2. days not known: a missing day, an unreadable file, a file past the read cap')
{
  const dir = mk('gaps')
  fs.writeFileSync(path.join(dir, 'checked.since'), '2026-12-01\n')
  // 01..12 every day, but 05 has no file at all (the counter was most likely off).
  for (let i = 0; i < 12; i++) if (i !== 4) write(dir, add('2026-12-01', i), [1, 2, 3])
  const t = trendDays(/** @type {any} */ (readStore(dir, Date.parse('2026-12-12T10:00:00Z'))))
  const by = Object.fromEntries(t.map((d) => [d.day, d]))
  check('a day in the store with no file at all is unknown, not zero', by['2026-12-05'].all === null && by['2026-12-05'].back === null, JSON.stringify(by['2026-12-05']))
  check('...and every day whose 7 days before hold it has no returning number', ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'].every((d) => by[d].back === null) && by['2026-12-08'].all === 3, t.map((d) => d.back).join(','))
  // One unreadable file (a directory where a file should be) makes its own day unknown, not both charts.
  const d2 = mk('unreadable')
  fs.writeFileSync(path.join(d2, 'checked.since'), '2026-12-01\n')
  for (let i = 0; i < 3; i++) if (i !== 1) write(d2, add('2026-12-01', i), [1, 2])
  writeOne(d2, 'agents', '2026-12-02', [1, 2]); fs.mkdirSync(path.join(d2, 'checked-2026-12-02.txt'))
  const tr = createAgentTrend({ dir: d2, now: () => Date.parse('2026-12-03T10:00:00Z'), log: () => {} }).get()
  check('one file that cannot be read makes only its own day unknown', tr.ready && tr.days.map((d) => d.all).join(',') === '2,,2', JSON.stringify(tr))
  // A file is read up to MAX_FILE_BYTES only.
  const d3 = mk('big')
  // 8,000 keys of 6 bytes: past the cap of (5,000 + 100) * 7 bytes. A fixed size, not one made from the cap.
  const ids = range(0, 8000)
  write(d3, '2026-12-01', ids)
  const big = trendDays(/** @type {any} */ (readStore(d3, Date.parse('2026-12-01T10:00:00Z'))))[0]
  check('a file past the read cap is read up to it, never whole', MAX_FILE_BYTES < 8000 * 6 && big.all != null && big.all < ids.length && big.at_least === true, JSON.stringify(big))
}

console.log('3. an older store: no checked.since, CRLF lines, torn lines and longer keys of another format')
{
  const dir = mk('old')
  write(dir, '2026-12-05', [1, 2, 3], '\r\n')
  fs.appendFileSync(path.join(dir, 'checked-2026-12-05.txt'), 'abc\n' + 'f'.repeat(16) + '\n\n')
  fs.appendFileSync(path.join(dir, 'agents-2026-12-05.txt'), 'abc\n' + 'f'.repeat(16) + '\n\n')
  write(dir, '2026-12-06', [1, 4])
  const store = readStore(dir, Date.parse('2026-12-06T10:00:00Z'))
  check('with no checked.since the set starts at its oldest file, and nothing is written to the store', store?.start === '2026-12-05' && !fs.existsSync(path.join(dir, 'checked.since')))
  const t = store ? trendDays(store) : []
  check('CRLF lines are read; a torn line or a 16-hex key is not an agent', t[0]?.all === 3 && t[1]?.all === 2, t.map((d) => d.all).join(','))
  const onlyAgents = mk('only-agents'); writeOne(onlyAgents, 'agents', '2026-12-05', [1])
  check('no store, a store with no file, or one with no checked file yet: null', readStore(null, Date.now()) === null && readStore(mk('none'), Date.now()) === null && readStore(onlyAgents, Date.parse('2026-12-05T10:00:00Z')) === null)
}

console.log('4. bucket collisions: a new agent landing in a bucket filled that week is not taken for a regular')
{
  check('nothing filled before: matched is returning', returningOf(10, 4, 0) === 4)
  // Half the buckets filled: of 100 new agents about 50 land in a filled bucket by chance.
  check('half the buckets filled, 100 new agents, 50 chance matches: about 0 returning', returningOf(100, 50, BUCKETS / 2) === 0, String(returningOf(100, 50, BUCKETS / 2)))
  check('...and 100 agents, 60 returning: 60 + 20 chance matches read back as 60', returningOf(100, 80, BUCKETS / 2) === 60, String(returningOf(100, 80, BUCKETS / 2)))
  check('never below zero, never above the day', returningOf(10, 0, BUCKETS / 2) === 0 && returningOf(10, 10, 1000) <= 10 && returningOf(10, 10, BUCKETS) <= 10)
}

console.log('5. our own traffic never reaches the charts, nor do agents that only connect')
{
  const dir = mk('ours')
  const T = Date.parse('2026-12-15T12:00:00Z')
  const LIST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  const CHECK = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: {} } })
  const TOOLS = ['verify_stock_tokens']
  const ac = createAgentCount(/** @type {any} */ ({ dir: path.join(dir, 'agents'), now: () => T, log: () => {} }))
  const an = createAnalytics(/** @type {any} */ ({ dir, now: () => T, log: () => {}, ignore: '192.0.2.50', interfaces: () => ({ eth0: [{ address: '198.51.100.200' }] }), onAgent: (/** @type {string} */ ip, /** @type {string} */ ua, /** @type {boolean} */ c) => ac.add(ip, ua, c), timers: false }))
  for (const ua of ['proofofstock-canary/1', 'proofofstock-exam', 'proofofstock-health', 'proofofstock-invariants', 'proofofstock-tg-bot/1', 'proofofstock-agent-test-check']) { an.mcp('203.0.113.70', { 'user-agent': ua }, CHECK, TOOLS); an.api('203.0.113.70', { 'user-agent': ua }, 'verify') }
  an.mcp('127.0.0.1', { 'user-agent': 'x/1' }, CHECK, TOOLS); an.api('::1', { 'user-agent': 'x/1' }, 'verify')
  an.mcp('198.51.100.200', { 'user-agent': 'x/1' }, CHECK, TOOLS)
  an.mcp('192.0.2.50', { 'user-agent': 'x/1' }, CHECK, TOOLS); an.api('192.0.2.50', { 'user-agent': 'x/1' }, 'verify')
  an.api('203.0.113.71', { 'user-agent': 'Mozilla/5.0 (X11) Chrome/131' }, 'verify')
  an.mcp('203.0.113.72', { 'user-agent': 'Mozilla/5.0 (X11) Chrome/131' }, CHECK, TOOLS)
  // Two outside agents that ran a check (one over MCP, one on the API), and a catalog that only lists the tools.
  an.mcp('203.0.113.80', { 'user-agent': 'outside-agent/1' }, CHECK, TOOLS)
  an.api('203.0.113.81', { 'user-agent': 'python-httpx/0.27' }, 'verify')
  an.mcp('203.0.113.82', { 'user-agent': 'catalog-crawler/1' }, LIST, TOOLS)
  const tr = createAgentTrend({ dir: path.join(dir, 'agents'), now: () => T, log: () => {} }).get()
  const n = tr.ready ? tr.days[tr.days.length - 1].all : -1
  check('our own programs, loopback, the host, the configured addresses and browsers are left out; outside agents are in', n === 2, JSON.stringify(tr))
}

console.log('6. the cache: read at most every few minutes, again when the day turns, only counts kept')
{
  const dir = mk('cache')
  fs.writeFileSync(path.join(dir, 'checked.since'), '2026-12-10\n')
  write(dir, '2026-12-10', [1, 2])
  let t = Date.parse('2026-12-10T10:00:00Z')
  const logs = /** @type {string[]} */ ([])
  const tr = createAgentTrend({ dir, now: () => t, log: (m) => logs.push(m) })
  const a = tr.get()
  write(dir, '2026-12-10', [1, 2, 3])
  t += TREND_CACHE_MS - 1
  const b = tr.get()
  t += 1
  const c = tr.get()
  /** @param {any} x */
  const last = (x) => (x.ready ? x.days[x.days.length - 1].all : null)
  check('inside the cache time the same body; after it, read again', a === b && last(b) === 2 && last(c) === 3, `${last(a)} ${last(b)} ${last(c)}`)
  check('the cached body holds counts and days, never a bucket', !JSON.stringify(c).includes(k(3)))
  t = Date.parse('2026-12-11T00:00:01Z')
  const d = tr.get()
  check('a new day is read at once, not after the cache time', d.ready && d.today === '2026-12-11', JSON.stringify(d).slice(0, 80))
  check('no store: not ready, with a reason, nothing logged', !createAgentTrend({ dir: null }).get().ready && !createAgentTrend({ dir: path.join(tmp, 'nope'), log: (m) => logs.push(m) }).get().ready && logs.length === 0, logs.join(' | '))
}

/** @param {number[]} alls @param {(number|null)[]} [backs] @param {boolean} [partialLast] */
const series = (alls, backs = [], partialLast = true) => alls.map((all, i) => ({ day: add('2026-12-01', i), all, back: backs[i] === undefined ? null : backs[i], partial: partialLast && i === alls.length - 1, at_least: false }))

console.log('7. the week-over-week text and the 7-day average')
{
  // Days 0..9; day 9 is today, so the last full day is 8 and its week-ago day is 1.
  const s = series([5, 6, 7, 8, 9, 10, 11, 10, 9, 99])
  const up = weekChange(s, 'all')
  check('the last full day against 7 days before it, today left out: ▲ 3', up.day === '2026-12-09' && up.value === 9 && up.delta === 3 && up.text === '▲ 3 vs a week ago' && up.dir === 'up', JSON.stringify(up))
  const down = weekChange(series([9, 20, 1, 1, 1, 1, 1, 1, 18, 0]), 'all')
  check('a fall reads ▼ with the size of the fall', down.text === '▼ 2 vs a week ago' && down.dir === 'down', down.text)
  check('no change reads "= same as a week ago"', weekChange(series([1, 4, 1, 1, 1, 1, 1, 1, 4, 0]), 'all').text === '= same as a week ago')
  check('fewer than 8 full days: no day a week before yet', weekChange(series([1, 2, 3]), 'all').text === 'no day a week before yet')
  check('only today: no full day yet', weekChange(series([4]), 'all').text === 'no full day yet')
  check('a returning day not comparable yet says so', weekChange(series([1, 2, 3], [null, null, null]), 'back').text === 'not comparable yet')
  check('thousands are grouped', weekChange(series([0, 1, 1, 1, 1, 1, 1, 1, 1234, 0], [], true).map((d, i) => (i === 1 ? { ...d, all: 0 } : d)), 'all').text === '▲ 1,234 vs a week ago')
  const avg = average(s, 'all')
  check('the 7-day average starts on the 7th full day and leaves today out', avg[5] === null && avg[6] === 8 && Math.abs(Number(avg[8]) - 64 / 7) < 1e-9 && avg[9] === null, avg.join(','))
  check('a day with no value breaks the average instead of counting as zero', average(series([1, 1, 1, 1, 1, 1, 1, 1, 0], [1, 1, null, 1, 1, 1, 1, 1, 1]), 'back').every((v) => v === null))
}

console.log('8. the SVG: drawn without NaN, today lighter, accessible text and a table')
{
  const s = series(range(0, 30).map((i) => 10 + i), range(0, 30).map((i) => (i < 7 ? null : i)))
  const all = trendChart(s, 'all', { title: ALL_TITLE, definition: ALL_DEFINITION, cls: 'mcp' })
  const back = trendChart(s, 'back', { title: BACK_TITLE, definition: BACK_DEFINITION, cls: 'mcp' })
  for (const [n, h] of [['all', all], ['returning', back]]) {
    check(`${n}: no NaN, no undefined, no Infinity`, !/NaN|undefined|Infinity/.test(h))
    check(`${n}: one bar slot a day, today lighter`, (h.match(/<g class="sx-s/g) || []).length === 30 && (h.match(/sx-s part/g) || []).length === 1)
    check(`${n}: the 7-day average is a line`, /<polyline class="avg" points="[\d., ]+"/.test(h))
    check(`${n}: a screen reader summary as the plot's name, and the daily numbers in a table`, /<svg class="sx-svg" [^>]*role="img" aria-label="[^"]+The daily numbers are in the table below\.">/.test(h) && /<details class="sx-tr-t"><summary>Daily numbers<\/summary>/.test(h) && (h.match(/<tr>|<tr class/g) || []).length === 31)
    check(`${n}: no inline style or script (the CSP)`, !/style=|<script/i.test(h))
    check(`${n}: the definition and "How we count", in English, never "checker"`, h.includes('<details class="sx-tr-t sx-tr-how"><summary>How we count</summary>') && HOW_WE_COUNT.every((t) => h.includes(t.replace(/'/g, '&#39;'))) && !/checker/i.test(h) && !h.includes('href="status"'))
  }
  check('the returning chart leaves the days with no lookback undrawn', (back.match(/sx-s nil|sx-s part nil/g) || []).length === 7)
  check('the change and the last full day are in the head', all.includes('▲ 7 vs a week ago') && all.includes('today so far 39'), all.match(/<p class="sx-tr-head">.*?<\/p>/)?.[0])
  const zeros = trendChart(series([0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0]), 'all', { title: ALL_TITLE, definition: ALL_DEFINITION })
  check('all zeros: drawn, still no NaN', !/NaN|Infinity/.test(zeros) && zeros.includes('<svg'))
  const one = trendChart(series([3]), 'all', { title: ALL_TITLE, definition: ALL_DEFINITION })
  check('one day only: drawn, no NaN, "no full day yet"', !/NaN|Infinity/.test(one) && one.includes('no full day yet'))
  const noBack = trendChart(series([3, 4, 5], [null, null, null]), 'back', { title: BACK_TITLE, definition: BACK_DEFINITION })
  check('returning with no comparable day yet: no plot, says when it can be drawn', !noBack.includes('<svg') && noBack.includes('needs 7 earlier days known; the first day it can be drawn is 2026-12-08 at the earliest'))
  check('"How we count" says what the charts rest on: a check, the 7-day lookback, the 30-day store, the shared-bucket correction, unknown days', /check tool/.test(HOW_WE_COUNT[0]) && /7 days before/.test(HOW_WE_COUNT[1]) && /30 days/.test(HOW_WE_COUNT[2]) && /same bucket/.test(HOW_WE_COUNT[3]) && /unknown, never as zero/.test(HOW_WE_COUNT[4]))
  const capped = series([5, 5000, 6]).map((d, i) => (i === 1 ? { ...d, at_least: true, back: 3 } : d))
  const ca = trendChart(capped, 'all', { title: ALL_TITLE, definition: ALL_DEFINITION }), cb = trendChart(capped, 'back', { title: BACK_TITLE, definition: BACK_DEFINITION })
  check('a capped day is marked "+" on the all chart and the mark is explained under its table', ca.includes('5,000+</td>') && ca.includes('+ the day reached the counter&#39;s cap of 5,000 programs, so at least this many.'))
  check('...and the returning chart carries no "+" and no note', !cb.includes('+</td>') && !cb.includes('the counter&#39;s cap'))
}

console.log('9. empty history and the page')
{
  const none = agentTrendBlocks(null)
  check('no trend: no chart, and both say why on the Agents tab', none.all === '' && none.back === '' && none.missing.length === 2)
  const nr = agentTrendBlocks({ ready: false, reason: 'no day counted yet' })
  check('...the reason is the store\'s', nr.missing.every(([, why]) => why === 'no day counted yet'))
  const T = Date.parse('2026-12-30T12:00:00Z')
  const tr = { ready: /** @type {true} */ (true), since: '2026-12-01', today: '2026-12-30', lookback: 7, days: series(range(0, 30).map((i) => 10 + i), range(0, 30).map((i) => (i < 7 ? null : i))) }
  const page = statsPage({ days: [{ day: '2026-12-30', summary: null }], runs: {}, exam: null, now: T, version: 't', assets: { css: 'a', docsCss: 'b' }, agentTrend: tr })
  check('the page draws both charts on the Agents tab, a half each', page.includes(`<div class="sx-blk w-half t-agents"><figure class="sx-card sx-chart sx-trend mcp"><figcaption class="sx-h"><h2>${ALL_TITLE}</h2>`) && page.includes(`<div class="sx-blk w-half t-agents"><figure class="sx-card sx-chart sx-trend mcp"><figcaption class="sx-h"><h2>${BACK_TITLE}</h2>`))
  const empty = statsPage({ days: [{ day: '2026-12-30', summary: null }], runs: {}, exam: null, now: T, version: 't', assets: { css: 'a', docsCss: 'b' }, agentTrend: { ready: false, reason: 'no day counted yet' } })
  check('with no history the Agents tab says so in its "No data" line', empty.includes(`${ALL_TITLE} (no day counted yet)`) && empty.includes(`${BACK_TITLE} (no day counted yet)`) && !empty.includes('sx-trend'))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
