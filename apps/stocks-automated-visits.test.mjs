// apps/stocks-automated-visits.test.mjs: automated browsers are counted under "Not people", not as people (owner,
// 25.12). A wave of programs driving real browsers ran the page's script, so every one of them counted as a person.
// Four things:
//   1. the rule (apps/stocks-automated-visits.mjs): the landing alone, from no link, nothing done, a short stay; any
//      sign of a reader keeps a visitor a person, whatever its country;
//   2. the day's summary (scripts/stocks/analytics-report.mjs summarise): the class is counted apart and in none of the
//      people's numbers;
//   3. the days read from files (dailySummaries): a visit that reported no time waits for the day to end, and the
//      summary of that day is reclassified after midnight;
//   4. /stats shows the class under "Not people" and in the day table.
// Synthetic rows only.
//
// Run: node apps/stocks-automated-visits.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { automatedVisitors, AUTOMATED_DWELL_S, AUTOMATED_LABEL } from './stocks-automated-visits.mjs'
import { summarise, dailySummaries, report } from '../scripts/stocks/analytics-report.mjs'
import { statsPage } from './stocks-stats.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const AT = '2026-12-24T10:00:00.000Z'
/**
 * One visitor-day's rows: a page load and a view of each page, then a hide per entry of `stays` (seconds). `ref` goes on
 * the load row (the server's Referer), `beaconRef` on the beacons, `src` on the load row, `acts` as act rows.
 */
const visit = (visitor, { country = 'CN', pages = ['/'], ref = null, beaconRef = null, src = null, stays = [3], acts = [], ua = 'browser', extra = [], passport = {} } = {}) => [
  ...pages.flatMap((page) => [
    { kind: 'load', at: AT, visitor, ua_class: ua, country, page, ref_host: ref, src },
    { kind: 'view', at: AT, visitor, ua_class: ua, country, page, chain: null, token: null, symbol: null, ref_host: beaconRef, ...passport },
  ]),
  ...stays.map((s) => ({ kind: 'hide', at: AT, visitor, ua_class: ua, country, page: pages[0], visible_s: s, chain: null, token: null, symbol: null, ref_host: beaconRef })),
  ...acts.map(([action, value]) => ({ kind: 'act', at: AT, visitor, ua_class: ua, country, page: pages[0], action, value })),
  ...extra.map((r) => ({ at: AT, visitor, ua_class: ua, country, ...r })),
]
const isAuto = (rows, o) => automatedVisitors(rows, o).has(rows[0].visitor)

console.log('1. the rule: a wave visitor is not a person; any sign of a reader is')
{
  check('a wave visitor (the landing alone, no Referer, no utm, no recorded action, 3 s) is an automated browser', isAuto(visit('w1')))
  check('...and so is one from any other country: the country is never a reason, either way', isAuto(visit('w2', { country: 'US' })) && isAuto(visit('w3', { country: null })))
  check(`...a stay just under ${AUTOMATED_DWELL_S} s is short`, isAuto(visit('w4', { stays: [AUTOMATED_DWELL_S - 1] })))
  check(`a stay of ${AUTOMATED_DWELL_S} s is a person`, !isAuto(visit('p1', { stays: [AUTOMATED_DWELL_S] })))
  check('a long stay (40 s) from the same country is a person', !isAuto(visit('p2', { stays: [40] })))
  check('...the day\'s stays add up: two short hides that pass the threshold together are a person', !isAuto(visit('p3', { stays: [AUTOMATED_DWELL_S - 4, 5] })))
  check('a visitor from the same country with a Referer on its page load is a person', !isAuto(visit('p4', { ref: 'x.com' })))
  check('...and with the Referer only on its beacon', !isAuto(visit('p5', { beaconRef: 'news.example' })))
  check('a short single-page visit with a Referer is a person', !isAuto(visit('p6', { country: 'DE', ref: 't.co', stays: [2] })))
  check('a visit tagged with utm_source is a person, a label off the list too', !isAuto(visit('p7', { src: 'chatgpt' })) && !isAuto(visit('p8', { src: 'other' })))
  check('a shared passport link (/?base=TSLA) opened with no Referer and closed in 3 s is a person: its view names the passport', !isAuto(visit('p14', { passport: { chain: 'base', symbol: 'TSLA' } })))
  check('...and so is one by contract address', !isAuto(visit('p15', { passport: { chain: 'base', token: '0x' + 'a'.repeat(40) } })))
  check('a visitor from the same country that saw two pages is a person', !isAuto(visit('p9', { pages: ['/', '/pricing'] })))
  check('...and one that saw a single page other than the landing', !isAuto(visit('p10', { pages: ['/docs/mcp'] })))
  check('a click (a headline button) makes a short visit a person', !isAuto(visit('p11', { acts: [['chip', 'NVDA']] })))
  check('...a section that stayed on screen is no click: still an automated browser', isAuto(visit('w5', { acts: [['section', 'checks']] })))
  check('an MCP call from the page makes it a person', !isAuto(visit('p12', { extra: [{ kind: 'mcp', method: 'tools/call', tool: 'verify_stock_tokens' }] })))
  check('a visit that reported no time is short on a finished day', isAuto(visit('w6', { stays: [] }), { complete: true }))
  check('...but not on the day still running: the page may still be open', !isAuto(visit('p13', { stays: [] }), { complete: false }))
  check('...while one that reported a short stay counts today already', isAuto(visit('w7'), { complete: false }))
  check('a bot\'s beacons were never a person, so they are no automated browser either', !isAuto(visit('b1', { ua: 'bot' })))
  check('a browser that ran no script (a load only) is no automated browser: it is "no beacon"', !automatedVisitors([{ kind: 'load', visitor: 'n1', ua_class: 'browser', page: '/', ref_host: null, src: null }]).has('n1'))
  check('rows without a pseudonym are skipped, not a crash', automatedVisitors([null, 7, { kind: 'view' }, { kind: 'embed', what: 'badge', host: 'a.example' }]).size === 0)
}

// A day: three wave visitors from CN (one with a passive section), one wave visitor from US, a real reader from CN with a
// Referer and a long stay, a short visit from DE with a Referer, and a browser that ran no script.
const dayRows = (n = 0) => [
  ...visit(`w${n}a`), ...visit(`w${n}b`, { acts: [['section', 'checks']] }), ...visit(`w${n}c`, { stays: [1] }), ...visit(`w${n}d`, { country: 'US' }),
  ...visit(`r${n}a`, { ref: 'x.com', beaconRef: 'x.com', stays: [40], acts: [['chip', 'NVDA']] }),
  ...visit(`r${n}b`, { country: 'DE', ref: 't.co', stays: [4] }),
  { kind: 'load', at: AT, visitor: `n${n}a`, ua_class: 'browser', country: 'FR', page: '/', ref_host: null, src: null },
]

console.log('2. the summary counts automated browsers apart, in none of the people\'s numbers')
{
  const s = summarise(dayRows())
  check('people are the readers only', s.people === 2, String(s.people))
  check('automated browsers are counted, by visitor-day', s.automated_browsers === 4, String(s.automated_browsers))
  check('...with their countries, so the wave shows where it came from', JSON.stringify(s.automated_countries) === JSON.stringify([['CN', 3], ['US', 1]]), JSON.stringify(s.automated_countries))
  check('the people\'s countries hold no wave visitor', JSON.stringify(s.countries) === JSON.stringify([['CN', 1], ['DE', 1]]), JSON.stringify(s.countries))
  check('...nor do the pages viewed', JSON.stringify(s.views) === JSON.stringify([['/', 2]]), JSON.stringify(s.views))
  check('...nor the time: 30 s+ and the median are the readers\'', s.engaged === 1 && s.median_visible_s === 22, `${s.engaged} ${s.median_visible_s}`)
  check('...nor the actions: a wave visitor\'s passive section is not counted', !s.actions.section && JSON.stringify(s.actions.chip) === JSON.stringify([['NVDA', 1]]), JSON.stringify(s.actions))
  check('...nor the time by page', JSON.stringify(s.time_by_page) === JSON.stringify([['/', 2, 22, 40]]), JSON.stringify(s.time_by_page))
  check('"no beacon" is still the browser that ran no script, not the automated ones', s.browsers_without_beacon === 1, String(s.browsers_without_beacon))
  check('page loads are still every class\'s loads, the wave\'s included', s.loads.browser === 7, JSON.stringify(s.loads))
  check('a day the wave did not visit has no automated browser', summarise(visit('r', { ref: 'x.com', stays: [40] })).automated_browsers === 0)
  check('a summary for the day still running keeps a visit with no reported time a person', summarise(visit('x', { stays: [] }), { complete: false }).people === 1 && summarise(visit('x', { stays: [] })).automated_browsers === 1)
}

console.log('3. days read from files: today waits, a past day is classified, and every day kept is')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automated-visits-'))
  try {
    const write = (day, rows) => fs.writeFileSync(path.join(dir, `hits-${day}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
    write('2026-12-23', dayRows(1))
    write('2026-12-24', [...dayRows(2), ...visit('open', { stays: [] })])
    const today = dailySummaries({ dir, days: 2, today: '2026-12-24' })
    const t = today[1].summary
    check('today: a visit with no reported time is still a person (the day is not over)', t.people === 3 && t.automated_browsers === 4, `${t.people} ${t.automated_browsers}`)
    check('a past day kept before this rule is classified too, from its file', today[0].summary.people === 2 && today[0].summary.automated_browsers === 4, JSON.stringify([today[0].summary.people, today[0].summary.automated_browsers]))
    const after = dailySummaries({ dir, days: 2, today: '2026-12-25' })
    const y = after[0].summary
    check('after midnight the same file is read as a finished day: that visit is an automated browser', y.people === 2 && y.automated_browsers === 5, `${y.people} ${y.automated_browsers}`)
    const md = report({ dir, days: 2, today: '2026-12-25' })
    check('the markdown report says it under "not counted as people", with the countries', /automated browsers \(the landing alone, from no link, nothing done, a short stay\) 5 \(CN 4, US 1\)/.test(md), md.split('\n').find((l) => /not counted as people/.test(l)))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log('4. /stats shows the class under "Not people", and in the day table')
{
  const NOW = Date.parse('2026-12-25T12:00:00Z')
  const days = [{ day: '2026-12-23', summary: summarise(dayRows(1)) }, { day: '2026-12-24', summary: summarise(dayRows(2)) }, { day: '2026-12-25', summary: summarise(visit('r3', { ref: 'x.com', stays: [40] })) }]
  const html = statsPage({ days, runs: {}, exam: null, now: NOW, version: '0.0.0', assets: { css: 'a.css', docsCss: 'b.css' } })
  const label = AUTOMATED_LABEL
  check('the class has a clear name, and it is not the word for a probe', label === 'automated browsers' && !/checker/i.test(label))
  check('14 days: "Not people" shows the automated browsers summed by day, with their countries', html.includes(`>${label}</span><span class="v">8 · CN 6, US 2</span>`), (html.match(/automated browsers<\/span><span class="v">[^<]*/g) || []).join(' | '))
  check('...and yesterday alone: that day\'s count', html.includes(`>${label}</span><span class="v">4 · CN 3, US 1</span>`))
  check('...a day with none says 0, not a blank', html.includes(`>${label}</span><span class="v">0</span>`))
  check('...the row says what the rule is when hovered', html.includes(`title="landing page only, from no link, no recorded action, under ${AUTOMATED_DWELL_S} s"`))
  check('the "People" tile counts readers only: yesterday 2, over 14 days 2 + 2 + 1 person-days', /People <span class="sx-kt">· yesterday<\/span><\/span><b class="sx-kn">2<\/b>/.test(html) && /People <span class="sx-kt">· 14 days[^<]*<\/span><\/span><b class="sx-kn">5<\/b>/.test(html), (html.match(/People <span class="sx-kt">[^<]*<\/span><\/span><b class="sx-kn">[^<]*/g) || []).join(' | '))
  check('the day table has an "automated" column with each day\'s count', html.includes('<th class="n">median s</th><th class="n">automated</th>') && /<td>2026-12-24<\/td><td class="n">2<\/td><td class="n">1<\/td><td class="n">22<\/td><td class="n">4<\/td><td class="n">1<\/td>/.test(html), (html.match(/<td>2026-12-24<\/td>(<td class="n">[^<]*<\/td>){0,6}/) || [''])[0])
  check('...and a summary from before the rule shows a dot, not a zero', statsPage({ days: [{ day: '2026-12-24', summary: { people: 1 } }], runs: {}, exam: null, now: NOW, version: '0.0.0', assets: { css: 'a.css', docsCss: 'b.css' } }).includes('<td class="n">·</td><td class="n">·</td><td class="n">·</td>'))
}

console.log(`\n${failed ? 'FAIL' : 'ok'} ${passed}/${passed + failed} automated browsers are not people`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
