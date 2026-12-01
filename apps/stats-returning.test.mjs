// apps/stats-returning.test.mjs: "Came back" on the stats page's Agents tab (owner, 01.12): which client names called a
// tool on two days or more, and how many days in a row. By name only: a visitor is a daily pseudonym. Synthetic days.
//
// Run: node apps/stats-returning.test.mjs
import { returningNames, statsPage } from './stocks-stats.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const day = (n) => `2026-11-${String(n).padStart(2, '0')}`
const s = (...names) => ({ mcp_agent_names: names.map((n) => [n, 3]) })
// 20: a, b · 21: a, B (case), (no name) · 22: no file · 23: a, c · 24: a, c, other
const days = [
  { day: day(20), summary: s('a', 'b') },
  { day: day(21), summary: s('a', 'B', '(no name)') },
  { day: day(22), summary: null },
  { day: day(23), summary: s('a', 'c') },
  { day: day(24), summary: s('a', 'c', 'other') },
]
const r = returningNames(days)
const pd = Object.fromEntries(r.perDay.map((d) => [d.day.slice(8), d]))
check('per day: names that called a tool, placeholders not counted', pd['20'].names === 2 && pd['21'].names === 2 && pd['24'].names === 2, JSON.stringify(r.perDay))
check('...and how many also called the day before, a name compared without case', pd['21'].again === 2 && pd['20'].again === 0)
check('a day with no file is no data, and breaks a run instead of joining across it', pd['22'].names === null && pd['23'].again === 0 && pd['24'].again === 2)
const by = Object.fromEntries(r.names.map((x) => [x.name, x]))
check('a: 4 days, longest run 2 (the gap splits it), last on the 24th', by.a && by.a.days === 4 && by.a.streak === 2 && by.a.last === day(24), JSON.stringify(by.a))
check('b: two days in a row, B counted as b', by.b && by.b.days === 2 && by.b.streak === 2)
check('c listed; a name seen on one day only is not; placeholders never', by.c && by.c.streak === 2 && !by.other && !by['(no name)'] && r.names.length === 3)
check('ordered by run, then days', r.names[0].name === 'a')

const page = statsPage({ days, runs: {}, exam: null, now: Date.parse('2026-11-24T12:00:00Z'), version: 't', assets: { css: 'a', docsCss: 'b' } })
check('the Agents tab shows the chart and the list, saying a name is an app, not a person', page.includes('Apps that called a tool, by name') && page.includes('Came back') && page.includes('a name is an app, not a person') && page.includes('2 days in a row'))
const evil = statsPage({ days: [{ day: day(20), summary: s('<img src=x>') }, { day: day(21), summary: s('<img src=x>') }], runs: {}, exam: null, now: Date.parse('2026-11-21T12:00:00Z'), version: 't', assets: { css: 'a', docsCss: 'b' } })
check('a client name is escaped', !evil.includes('<img src=x>') && evil.includes('&lt;img src=x&gt;'))
const none = statsPage({ days: [{ day: day(20), summary: s('a') }], runs: {}, exam: null, now: Date.parse('2026-11-20T12:00:00Z'), version: 't', assets: { css: 'a', docsCss: 'b' } })
check('with no name on two days, the card says so', none.includes('no name called a tool on two days yet'))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
