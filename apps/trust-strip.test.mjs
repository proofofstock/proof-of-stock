// apps/trust-strip.test.mjs: the four counts in the landing's hero (apps/stocks-trust-strip.mjs). Pins what each
// tile counts, the window it says, the dash and reason when a source cannot be read, that the page carries only dashes
// until the server writes the numbers in, that the browser fetches nothing for them, and that the count-up is off
// under prefers-reduced-motion. All fixtures are synthetic: no number here is a real one.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { trustStripOf, trustStripHtml, withTrustStrip, STRIP_PLACEHOLDER, WINDOW_DAYS, STALE_DAYS } from './stocks-trust-strip.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const src = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const index = src('./stocks-web/index.html')
const appJs = src('./stocks-web/app.js')
const css = src('./stocks-web/style.css')
const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&mdash;/g, '-').replace(/\s+/g, ' ').trim()

// Thirty days to 2026-11-30, every one with a summary; usage as usageOf gives it.
const dayList = (n, last = '2026-11-30', gaps = []) => Array.from({ length: n }, (_, i) => {
  const day = new Date(Date.parse(last + 'T00:00:00Z') - (n - 1 - i) * 86400e3).toISOString().slice(0, 10)
  return { day, summary: gaps.includes(day) ? null : {} }
})
const usage = (over = {}) => ({ days: 30, days_with_data: 30, tool_calls: 70, api_checks: 53, apps: 7, apps_known: ['Claude Code', 'Cursor'], ...over })
// The agent count's status(), as GET /api/status/agents gives it (apps/stocks-agent-count.mjs).
// With the second set of the same buckets: how many of them ran a check (owner, 11.12), the number on the card since 23.12.
const ag = (over = {}) => ({ count: 42, as_of: '2026-11-30T12:00:00.000Z', window_days: 30, days_counted: 30, since: '2026-11-01', last_day: '2026-11-30', at_least: false, definition: 'An agent is a program.', count_called_check: 9, called_check_days: 30, called_check_since: '2026-11-01', called_check_at_least: false, ...over })
// Every issuer list held: each chain's own and its co-issuers' (synthetic counts).
const fresh = [{ chain: 'base', issuer: 'coinbase', records: 11, error: null }, { chain: 'base', issuer: 'dinari', records: 4, error: null }, { chain: 'robinhood', issuer: 'robinhood', records: 6, error: null }, { chain: 'robinhood', issuer: 'ondo', records: 2, error: null }]
const imps = [{ chain: 'base', items: 3 }, { chain: 'robinhood', items: 2 }]
const withList = (i, over) => fresh.map((l, k) => k === i ? { ...l, ...over } : l)
const tile = (tiles, key) => tiles.find((t) => t.key === key)

console.log('what each tile counts')
{
  const t = trustStripOf({ days: dayList(30), usage: usage(), agents: ag(), lists: fresh, impostors: imps, today: '2026-11-30' })
  check('four tiles, in order: checks, AI agents, tokens, look-alikes', t.map((x) => x.key).join() === 'checks,agents,tokens,lookalikes')
  check('checks answered are MCP tool calls plus API checks', tile(t, 'checks').n === 123)
  check('AI agents are the general count /api/status/agents gives, not the apps that named themselves (owner, 09.12)', tile(t, 'agents').n === 42 && tile(t, 'agents').named === 7)
  check('tokens are every issuer list held, summed: each chain\'s own and its co-issuers\' (coordinator, 09.12)', tile(t, 'tokens').n === 23)
  check('look-alikes are every chain\'s published list, summed', tile(t, 'lookalikes').n === 5)
  const html = trustStripHtml(t)
  const label = (k) => ((html.match(new RegExp(`ts-${k}"[^>]*>[^]*?<span class="ts-label" aria-hidden="true">([^]*?)</span><span class="ts-sr">`)) || [])[1] || '').replace(/<[^>]+>/g, '')
  const said = (k) => ((html.match(new RegExp(`ts-${k}"[^>]*>[^]*?<span class="ts-sr">([^<]*)</span>`)) || [])[1] || '').replace(/&#39;/g, "'")
  const keys = ['checks', 'agents', 'tokens', 'lookalikes']
  check('compact: each number has a label of one to four words (owner, 09.12)', keys.every((k) => { const n = label(k).split(/\s+/).filter(Boolean).length; return n >= 1 && n <= 4 }), keys.map(label).join(' | '))
  // Outside review, 23.12: each label says what it counts: the programs that ran a check, and how many lists and chains a sum is over.
  check('the labels, short, one line each, no window and no sum on screen (owner, 14.12; lead, 23.12): "checks", "AI & bots", "issuer tokens", "look-alikes"', label('checks') === 'checks' && label('agents') === 'AI &amp; bots' && label('tokens') === 'issuer tokens' && label('lookalikes') === 'look-alikes', keys.map(label).join(' | '))
  const oneEach = trustStripHtml(trustStripOf({ lists: [fresh[0]], impostors: [imps[0]], today: '2026-11-30' }))
  check('...and what each sums stays in its title: the lists by name and count, each chain\'s own look-alike count', /ts-tokens" title="Tokens on the issuers&#39; own lists, every chain: [^"]*\(/.test(html) && /ts-lookalikes" title="Open look-alikes on our published lists, as published now, not all-time: [^"]* on /.test(html) && oneEach.includes('aria-hidden="true">issuer tokens</span>'), oneEach)
  check('no paragraph of prose on the card: the detail is in each cell\'s title and a hidden line; one line under the four holds the link', (html.match(/<p[ >]/g) || []).length === 1 && /<p class="ts-foot">(?:<span class="ts-dot"[^>]*><\/span>)?<a class="ts-how" href="status">How we count<\/a><\/p><\/div><!--\/trust-->$/.test(html) && (html.match(/ title="/g) || []).length === 4 + (html.includes('class="ts-dot"') ? 1 : 0) && (html.match(/class="ts-sr"/g) || []).length === 4)
  check('one "How we count" for the whole card, to /status, and no other link', (html.match(/<a /g) || []).length === 1 && html.includes('<a class="ts-how" href="status">How we count</a>'))
  check('the detail says the window and that checks are our own logs', said('checks') === '123: MCP tool calls and API checks answered in the last 30 days, from our own request logs: not on chain.', said('checks'))
  check('...the agents\' title: the programs that ran a check and what a check is, then every program that called, with the window, and as small print the apps that named themselves', said('agents') === '9: Programs ran a check in the last 30 days: called a check tool over MCP or a check route of the API, counted once per address and user agent; our own monitors left out. In all, 42 programs called our API or MCP in the last 30 days: AI agents, catalogs and scanners; the others connected or listed tools. Of them, 7 apps named themselves, among them Claude Code and Cursor.', said('agents'))
  const one = trustStripHtml(trustStripOf({ days: dayList(30), usage: usage({ apps: 1, apps_known: [] }), agents: ag({ count: 1, count_called_check: 1 }), lists: fresh, impostors: imps, today: '2026-11-30' }))
  check('...one app is one app, one program one program, and no names are said when none is known', one.includes('Of them, 1 app named itself.') && one.includes('In all, 1 program called') && !one.includes('among them'))
  const noUsage = trustStripHtml(trustStripOf({ days: [], usage: null, agents: ag(), lists: fresh, impostors: imps, today: '2026-11-30' }))
  check('...with no daily summary the agents are still counted, without the small print', /ts-agents" title="Programs ran a check in the last 30 days: [^"]*In all, 42 programs called our API or MCP in the last 30 days: AI agents, catalogs and scanners; the others connected or listed tools\."><b class="ts-n" aria-hidden="true" data-n="9">9<\/b>/.test(noUsage) && !/named/.test(noUsage), noUsage)
  check('tokens are tokens, not stocks; look-alikes are the list now, not all-time', said('tokens').includes('A stock on two lists is two tokens.') && said('lookalikes').includes('as published now, not all-time'))
  check('...the tokens\' title names every list summed, by chain, each with its own count', said('tokens').startsWith("23: Tokens on the issuers' own lists, every chain: Coinbase's (11) and Dinari's (4) on Base, Robinhood's (6) and Ondo's (2) on Robinhood Chain,"), said('tokens'))
  check('...the look-alikes\' title gives each chain\'s own count', said('lookalikes') === '5: Open look-alikes on our published lists, as published now, not all-time: 3 on Base and 2 on Robinhood Chain.', said('lookalikes'))
  check('a number read within its limit has its own value to count up to; the strip has one green dot, beside "How we count", while all four are live', /<b class="ts-n" aria-hidden="true" data-n="123">123<\/b><span class="ts-label" aria-hidden="true">checks<\/span>/.test(html) && (html.match(/class="ts-dot"/g) || []).length === 1 && /<p class="ts-foot"><span class="ts-dot" title="Every number here was read within its freshness limit" aria-hidden="true"><\/span><a class="ts-how"/.test(html))
  // Outside review of #757: the rolling number is hidden from a screen reader; the hidden line says the whole figure.
  const live = [...html.matchAll(/<b class="ts-n"([^>]*)>([^<]*)<\/b><span class="ts-label"[^>]*>[^<]*<\/span><span class="ts-sr">([^<]*)<\/span>/g)].filter((m) => /data-n=/.test(m[1]))
  check('a screen reader never hears the rolling number: it is aria-hidden, and the hidden line starts with the whole figure', live.length === 4 && live.every((m) => /aria-hidden="true"/.test(m[1]) && m[3].startsWith(m[2] + ': ')), JSON.stringify(live.map((m) => [m[1], m[2], m[3].slice(0, 20)])))
  // Review nit, 23.12: the agents tile has a count of every program but none of the checkers; it shows a dash, so the
  // strip is not all live and loses its dot, though the tile itself holds a number.
  const noChecked = trustStripOf({ days: dayList(30), usage: usage(), agents: ag({ count_called_check: null, called_check_reason: 'the checks could not be read' }), lists: fresh, impostors: imps, today: '2026-11-30' })
  const noCheckedHtml = trustStripHtml(noChecked)
  check('...an agents tile with a count but no checked count: a dash on screen, and the strip loses its one dot', tile(noChecked, 'agents').n === 42 && /ts-agents ts-off"/.test(noCheckedHtml) && !noCheckedHtml.includes('class="ts-dot"') && ['checks', 'tokens', 'lookalikes'].every((k) => tile(noChecked, k).n != null), noCheckedHtml)
  const big = trustStripHtml(trustStripOf({ days: dayList(30), usage: usage({ tool_calls: 1200, api_checks: 34 }), lists: fresh, impostors: imps, today: '2026-11-30' }))
  check('thousands are grouped on screen; data-n stays a bare integer', big.includes('data-n="1234">1,234</b>'))
  const evil = trustStripHtml(trustStripOf({ days: dayList(30), usage: usage({ apps_known: ['<img src=x>', 'A"B'] }), agents: ag({ definition: '<b>x</b>' }), lists: fresh, impostors: imps, today: '2026-11-30' }))
  check('every word from outside is escaped, in the title and the hidden line', !evil.includes('<img') && evil.includes('&lt;img src=x&gt;') && evil.includes('A&quot;B') && !evil.includes('<b>x</b>'))
  const floor = trustStripHtml(trustStripOf({ days: dayList(30), usage: usage(), agents: ag({ at_least: true }), lists: fresh, impostors: imps, today: '2026-11-30' }))
  check('a capped day makes the whole count a floor: "at least" in the title', floor.includes('data-n="9">9</b>') && floor.includes('In all, at least 42 programs called our API or MCP in the last 30 days:'), floor)
  const floorChecked = trustStripHtml(trustStripOf({ agents: ag({ called_check_at_least: true }), today: '2026-11-30' }))
  check('...and a capped check count: "9+" on screen, "at least" in the title, data-n the bare number', floorChecked.includes('data-n="9">9+</b>') && floorChecked.includes('title="At least this many programs ran a check in the last 30 days:'), floorChecked)
}

console.log('the window, when the counts do not cover it')
{
  const days = dayList(30, '2026-11-30', ['2026-11-02', '2026-11-03'])
  const t = trustStripOf({ days, usage: usage({ days_with_data: 28 }), lists: fresh, impostors: imps, today: '2026-11-30' })
  const h = text(trustStripHtml(t))
  check('the title says the real number of days with counts, never "30 days"; the label says no window', h.includes('checks answered in the last 28 days we have counts for') && !/\b\d+ d\b|last 30 days/.test(h), h)
  const young = trustStripOf({ days: dayList(30), usage: usage(), agents: ag({ days_counted: 12, since: '2026-11-19' }), lists: fresh, impostors: imps, today: '2026-11-30' })
  const yh = trustStripHtml(young)
  check('a young agent store says its days and since when in the title, not in the label', !/\b\d+ d\b/.test(text(yh)) && yh.includes('title="Programs ran a check in the 12 days counted so far (since 2026-11-19):') && yh.includes('programs called our API or MCP in the 12 days counted so far (since 2026-11-19):'), yh)
  check('...one day is one day, and a store older than the window says 30', trustStripHtml(trustStripOf({ agents: ag({ days_counted: 1, since: '2026-11-30', called_check_days: 1 }), today: '2026-11-30' })).includes('in the 1 day counted so far (since 2026-11-30)') && trustStripHtml(trustStripOf({ agents: ag({ days_counted: 45 }), today: '2026-11-30' })).includes('title="Programs ran a check in the last 30 days:'))
  check('...and one day is one day', text(trustStripHtml(trustStripOf({ days: dayList(1), usage: usage({ days: 30, days_with_data: 1 }), lists: fresh, impostors: imps, today: '2026-11-30' }))).includes('in the last 1 day we have counts for'))
  check('the window is the agreed one', WINDOW_DAYS === 30 && STALE_DAYS === 2)
}

console.log('a source that cannot be read gives a dash and why, never a number')
{
  const off = (t, key) => tile(t, key).n === null
  const none = trustStripOf({ days: dayList(30, '2026-11-30', dayList(30).map((d) => d.day)), usage: null, lists: fresh, impostors: imps, today: '2026-11-30' })
  check('no daily summary at all: checks are not counted right now', off(none, 'checks') && tile(none, 'checks').reason === 'not counted right now')
  const old = dayList(30, '2026-11-27')
  const stale = trustStripOf({ days: old, usage: usage(), lists: fresh, impostors: imps, today: '2026-11-30' })
  check(`the newest summary more than ${STALE_DAYS} days old: no number`, off(stale, 'checks'))
  check('no agent count given: AI agents not counted right now', off(stale, 'agents') && tile(stale, 'agents').reason === 'not counted right now')
  const notReady = trustStripOf({ agents: { count: null, reason: 'no day has been counted yet', definition: 'x' }, today: '2026-11-30' })
  check('...a count that is not ready says its own reason', off(notReady, 'agents') && tile(notReady, 'agents').reason === 'no day has been counted yet')
  const agentStale = trustStripOf({ agents: ag({ last_day: '2026-11-27' }), today: '2026-11-30' })
  check(`...its newest day with an agent more than ${STALE_DAYS} days old: no number`, off(agentStale, 'agents') && tile(trustStripOf({ agents: ag({ last_day: '2026-11-28' }), today: '2026-11-30' }), 'agents').n === 42)
  check('...nor with no newest day, no day counted, or a count that is not a whole number', off(trustStripOf({ agents: ag({ last_day: undefined }), today: '2026-11-30' }), 'agents') && off(trustStripOf({ agents: ag({ days_counted: 0 }), today: '2026-11-30' }), 'agents') && off(trustStripOf({ agents: ag({ count: 3.5 }), today: '2026-11-30' }), 'agents') && off(trustStripOf({ agents: ag({ count: '12' }), today: '2026-11-30' }), 'agents'))
  const edge = trustStripOf({ days: dayList(30, '2026-11-28'), usage: usage(), lists: fresh, impostors: imps, today: '2026-11-30' })
  check(`...exactly ${STALE_DAYS} days old still counts`, tile(edge, 'checks').n === 123)
  const lateList = trustStripOf({ days: dayList(30), usage: usage(), lists: withList(2, { records: null }), impostors: imps, today: '2026-11-30' })
  check('one chain\'s list not fresh: the whole tokens tile is a dash, never a partial sum', off(lateList, 'tokens') && tile(lateList, 'tokens').reason === 'list not read right now')
  check('...as is a co-issuer\'s list not fresh', off(trustStripOf({ lists: withList(1, { records: null }), impostors: imps, today: '2026-11-30' }), 'tokens'))
  const failedRead = trustStripOf({ days: dayList(30), usage: usage(), lists: withList(0, { error: 'HTTP 503' }), impostors: imps, today: '2026-11-30' })
  check('...as is a list whose last read failed', off(failedRead, 'tokens'))
  const refused = trustStripOf({ days: dayList(30), usage: usage(), lists: fresh, impostors: [{ chain: 'base', items: 3 }, { chain: 'robinhood', error: 'the robinhood issuer list is stale' }], today: '2026-11-30' })
  check('one chain\'s published list refused: look-alikes not published right now', off(refused, 'lookalikes') && tile(refused, 'lookalikes').reason === 'not published right now')
  check('no lists at all is no number either', off(trustStripOf({ days: dayList(30), usage: usage(), lists: [], impostors: [], today: '2026-11-30' }), 'tokens') && off(trustStripOf({ today: '2026-11-30' }), 'lookalikes'))
  const h = trustStripHtml(stale.map((x, i) => i < 2 ? x : refused[i]))
  check('a dash tile (and the strip loses its one dot): no data-n, "not counted" on screen and the reason in its title', /<div class="ts-cell ts-checks ts-off" title="checks: not counted \(not counted right now\)\."><b class="ts-n">&mdash;<\/b><span class="ts-label" aria-hidden="true">checks · not counted<\/span>/.test(h) && /ts-agents ts-off" title="AI, bots that checked: not counted \(not counted right now\)\."><b class="ts-n">&mdash;<\/b><span class="ts-label" aria-hidden="true">AI &amp; bots · not counted<\/span>/.test(h) && /ts-lookalikes ts-off" title="open look-alikes: not counted \(not published right now\)/.test(h) && (h.match(/data-n=/g) || []).length === 1 && (h.match(/class="ts-dot"/g) || []).length === 0, h)
  check('a count that is not a whole number is not shown', off(trustStripOf({ days: dayList(30), usage: usage({ tool_calls: 1.5 }), lists: fresh, impostors: imps, today: '2026-11-30' }), 'checks'))
}

console.log('the page as written, and the server writing into it')
{
  const strip = (index.match(STRIP_PLACEHOLDER) || [''])[0]
  const hero = (index.match(/<header class="hero">[\s\S]*?<\/header>/) || [''])[0]
  // Hero C (23.12): the evidence card stands beside the headline, and the counts run in one row under both.
  check('the card is in the hero, once, in a full row under the headline and the evidence card (owner, 23.12)', strip && index.split('class="trust"').length === 2 && hero.includes(strip) && /<div class="hero-grid">[\s\S]*<\/aside><!--\/hero-ev-->\n {4}<\/div>\n[\s\S]*?<div class="trust"/.test(hero), hero.slice(0, 120))
  check('...after the hero\'s text and its card, so on a phone it comes under both', hero.indexOf('<p class="hero-run">') < hero.indexOf('<div class="trust"') && hero.indexOf('id="hero-ev"') < hero.indexOf('<div class="trust"'))
  check('...with a dash in each of its four cells and no number at all', (strip.match(/class="ts-cell /g) || []).length === 4 && (strip.match(/<b class="ts-n">&mdash;<\/b>/g) || []).length === 4 && !/\d/.test(text(strip)) && !/data-n=/.test(strip), text(strip))
  check('...the agents cell among them, and the old agents line is gone from the page: one place for one number', strip.includes('<div class="ts-cell ts-agents ts-off" title="AI, bots that checked: not counted on this copy of the page.">') && !/agents-30d|agents-line|ts-apps/.test(index))
  const built = trustStripHtml(trustStripOf({ days: dayList(30), usage: usage(), agents: ag(), lists: fresh, impostors: imps, today: '2026-11-30' }))
  check('the server\'s card replaces it whole; with none, the page is unchanged', withTrustStrip(index, built).includes(built) && !withTrustStrip(index, built).includes('title="checks: not counted on this copy') && withTrustStrip(index, built).split('class="trust"').length === 2 && withTrustStrip(index, null) === index)
  check('no inline script on the card', !/<script/.test(strip) && !/<script/.test(built) && !/ on[a-z]+=/.test(built))
  check('the browser fetches nothing for it: no script asks for a count', !/fetch\([^)]*(?:trust|strip|api\/status)/.test(appJs))
  const count = (appJs.match(/function trustCountUp[\s\S]*?\n  trustCountUp\(window\)/) || [''])[0]
  check('the count-up is off under prefers-reduced-motion and without IntersectionObserver', /prefers-reduced-motion: reduce\)'\)\.matches\) return false/.test(count) && /!win\.IntersectionObserver/.test(count))
  check('...counts once, to the number already in the markup, and ends on that very text', /io\.unobserve\(e\.target\)/.test(count) && /getAttribute\('data-n'\)/.test(count) && /: final$/m.test(count))
  check('...holds the width of the final number, so nothing around it moves', /minWidth = final\.length \+ 'ch'/.test(count) && /\.ts-n \{[^}]*tabular-nums/.test(css))
  check('four equal columns, number and label on one centre line, a thin line between two, each label on one line; "How we count" centred on its own line, 24 px tall at least; the strip padded the same above and below', /\.ts-cell \{ display: flex; flex-direction: column; align-items: center;[^}]*text-align: center;/.test(css) && /\.ts-cell \+ \.ts-cell \{ border-left: 1px solid var\(--line\); \}/.test(css) && /\.ts-label \{[^}]*white-space: nowrap; \}/.test(css) && /\.ts-foot \{ display: flex; justify-content: center;/.test(css) && /\.ts-how \{ display: inline-flex; align-items: center; min-height: 24px;/.test(css) && /\n\.trust \{[^}]*padding: 24px 0;/.test(css))
  check('one row of four, two by two on a phone, where a label may wrap', /\.ts-grid \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/.test(css) && /@media \(max-width: 699px\) \{\n {2}\.ts-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[^}]*\}\n {2}\.ts-cell:nth-child\(2n\+1\) \{ border-left: 0; \}\n {2}\.ts-label \{ white-space: normal; \}/.test(css))
  check('the old right column is gone: no .hero-side and no wire in the sheet', !/\.hero-side\b|\.wire\b/.test(css))
  check('the card\'s sizes come from the type scale, never a pixel font size', !/\.(?:ts-[a-z]+|trust) \{[^}]*font(?:-size)?:[^;}]*\d+px/.test(css) && /\.ts-label \{[^}]*var\(--fs-md\)/.test(css))
  // Owner, 24.12: "it looks silly, make it bigger on desktop". A number about 26 px on a phone and 40 px from 1200 up,
  // one clamp() between; the band held to 940 px and centred, so four numbers do not float in a 1120 px row.
  check('a number is 26 px on a phone up to 40 px on a wide screen, in one clamp(); the band at most 940 px, centred', /\n {2}--fs-stat: clamp\(1\.625rem, [^,]+, 2\.5rem\);/.test(css) && /\.ts-n \{[^}]*font: 600 var\(--fs-stat\)\/[\d.]+ var\(--mono\)/.test(css) && /\n\.trust \{[^}]*max-width: 940px; margin: 0 auto;/.test(css))
  // The roll is quick and short (owner, 24.12: a roll from zero showed 2,959 for 23,268 for seconds): at most 700 ms,
  // from 85-90% of the number, and a number off screen at load is never rolled.
  const roll = (count.match(/Object\.assign\(\{ ms: (\d+), from: ([\d.]+) \}, opts\)/) || []).slice(1).map(Number)
  check('the count-up lasts at most 700 ms and starts from 85-90% of the number', roll.length === 2 && roll[0] > 0 && roll[0] <= 700 && roll[1] >= 0.85 && roll[1] <= 0.9, JSON.stringify(roll))
  check('...it starts at that share, never at zero', /const from = Math\.round\(to \* o\.from\)/.test(count) && /fmt\(Math\.round\(from \+ \(to - from\) \*/.test(count))
  check('...and a number not on screen at load stands: the observer\'s first word decides, once', /io\.unobserve\(e\.target\); if \(e\.isIntersecting\) run\(e\.target\)/.test(count))
  check('...and each number rolls at most once, so a second entry for it never takes a partial figure for its final text', /const done = new WeakSet\(\)/.test(count) && /if \(done\.has\(el\)\) return\n\s*done\.add\(el\)/.test(count))
}

console.log('served')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trust-strip-'))
  const baseRoot = path.join(root, 'base'), rhRoot = path.join(root, 'rh')
  for (const r of [baseRoot, rhRoot]) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
  const A = '0x' + 'aa'.repeat(20), B = '0x' + 'ab'.repeat(20), R = '0x' + 'cc'.repeat(20)
  const item = (address, sym) => ({ address, symbol: sym, name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: A, first_seen_at: '2026-11-07T06:00:00Z' })
  fs.writeFileSync(path.join(baseRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'base', items: [item('0x' + 'f1'.repeat(20), 'NVDAc-X'), item('0x' + 'f2'.repeat(20), 'NVDAc-Y')] }))
  fs.writeFileSync(path.join(rhRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'robinhood', items: [] }))
  const NOW = Date.parse('2026-11-08T14:00:00Z')
  let up = true
  const fetchImpl = async (url) => {
    const u = String(url)
    const ok = (body) => ({ ok: true, status: 200, json: async () => body })
    if (!up) return { ok: false, status: 503, json: async () => ({}) }
    const rec = (a, s) => ({ contract_address: a, symbol: s, name: s, isin: 'US0000000001', multiplier: '1', nav_price: '1', nav_price_updated_at: '2026-11-08T12:00:00Z', total_supply: '5' })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [rec(A, 'NVDAc'), rec(B, 'AMDc')] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const opts = { listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, now: () => NOW, log: () => {}, analytics: { dir: path.join(root, 'hits'), interfaces: () => ({}) }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } }
  const landing = async (app) => {
    const { port } = await app.start(0, '127.0.0.1')
    try {
      await app.coRefresh()
      // The issuer lists are read at start; a page view after that sees them.
      for (let i = 0; i < 50; i++) { const s = await (await fetch(`http://127.0.0.1:${port}/stocks/api/status`)).json(); if (s.base?.registry_records != null || !up) break; await new Promise((r) => setTimeout(r, 20)) }
      return (await (await fetch(`http://127.0.0.1:${port}/stocks/`, { headers: { 'user-agent': 'Mozilla/5.0 Chrome/131', 'x-real-ip': '198.51.100.1' } })).text())
    } finally { await app.stop() }
  }
  const page = await landing(createStocksWeb({ ...opts, fetchImpl }))
  const strip = (page.match(STRIP_PLACEHOLDER) || [''])[0]
  check('the served landing carries the strip the server built, not the placeholder', strip && !strip.includes('not counted on this copy'), strip.slice(0, 300))
  check('tokens: every chain\'s own list, Robinhood\'s too while the page hides that chain (coordinator, 09.12)', /ts-tokens" title="Tokens on the issuers&#39; own lists, every chain: Coinbase&#39;s \(2\) on Base, Robinhood&#39;s \(1\) on Robinhood Chain,[^"]*"><b class="ts-n" aria-hidden="true" data-n="3">3<\/b><span class="ts-label" aria-hidden="true">issuer tokens<\/span>/.test(strip), strip)
  check('look-alikes: the published list of every chain, each with its own count', /ts-lookalikes" title="Open look-alikes on our published lists, as published now, not all-time: 2 on Base and 0 on Robinhood Chain\."><b class="ts-n" aria-hidden="true" data-n="2">2<\/b><span class="ts-label" aria-hidden="true">look-alikes<\/span>/.test(strip), strip)
  check('a first day with no checks shows 0 over the one day counted, not 30', /ts-checks" title="MCP tool calls and API checks answered in the last 1 day we have counts for[^"]*"><b class="ts-n" aria-hidden="true" data-n="0">0<\/b><span class="ts-label" aria-hidden="true">checks<\/span>/.test(strip), strip)
  check('no agent counted yet: the agents cell is a dash with the count\'s own reason', /ts-agents ts-off" title="AI, bots that checked: not counted \(no day has been counted yet\)\."/.test(strip), strip)
  check('...and the page has no agents line of its own beside the card', !/agents-30d/.test(page) && page.split('class="ts-cell ts-agents').length === 2)
  // A co-issuer's list on Base, read by a stand-in reader: it is summed into the tokens and named in the title.
  const dinari = async () => [{ address: '0x' + 'd1'.repeat(20), symbol: 'NVDA.d', name: 'NVDA', ticker: 'NVDA' }, { address: '0x' + 'd2'.repeat(20), symbol: 'AMD.d', name: 'AMD', ticker: 'AMD' }]
  const withCo = (( await landing(createStocksWeb({ ...opts, coIssuers: { readers: { dinari } }, fetchImpl })) ).match(STRIP_PLACEHOLDER) || [''])[0]
  check('a co-issuer\'s fresh list is summed into the tokens and named in the title', /ts-tokens" title="Tokens on the issuers&#39; own lists, every chain: Coinbase&#39;s \(2\) and Dinari&#39;s \(2\) on Base, Robinhood&#39;s \(1\) on Robinhood Chain,[^"]*"><b class="ts-n" aria-hidden="true" data-n="5">5<\/b>/.test(withCo), withCo)
  const failing = async () => { throw new Error('the node did not answer') }
  const coDown = (( await landing(createStocksWeb({ ...opts, coIssuers: { readers: { dinari: failing } }, fetchImpl })) ).match(STRIP_PLACEHOLDER) || [''])[0]
  check('...and a co-issuer\'s list not read makes the tokens a dash, never the sum without it', /ts-tokens ts-off" title="issuer tokens: not counted \(list not read right now\)\."/.test(coDown), coDown)
  up = false
  const down = (( await landing(createStocksWeb({ ...opts, fetchImpl })) ).match(STRIP_PLACEHOLDER) || [''])[0]
  check('issuer lists not read: tokens and look-alikes are dashes, "not counted", with their reasons in the title', /ts-tokens ts-off" title="issuer tokens: not counted \(list not read right now\)\."><b class="ts-n">&mdash;<\/b><span class="ts-label" aria-hidden="true">issuer tokens · not counted/.test(down) && /ts-lookalikes ts-off" title="open look-alikes: not counted \(not published right now\)\."/.test(down), down)
  fs.rmSync(root, { recursive: true, force: true })
}

// Owner, 11.12: how many of the agents ran a check. Until 23.12 only in the title; an outside review of the live page
// (23.12) read the larger count of every program as agents checking, so the number on screen is now this one.
console.log('ran a check: the number on screen, every program in the title')
{
  const cell = (over) => (trustStripHtml(trustStripOf({ agents: ag(over), today: '2026-11-30' })).match(/<div class="ts-cell ts-agents[^]*?<\/span><\/div>/) || [''])[0]
  const title = (h) => ((h.match(/ title="([^"]*)"/) || [])[1] || '').replace(/&#39;/g, "'")
  const sr = (h) => ((h.match(/<span class="ts-sr">([^<]*)<\/span>/) || [])[1] || '').replace(/&#39;/g, "'")
  const ready = cell({})
  check('the number on screen is the programs that ran a check, labelled so', ready.includes('data-n="9">9</b>') && !/data-n="42"/.test(ready) && /aria-hidden="true">AI &amp; bots<\/span>/.test(ready), ready)
  check('...the title says what a check is, and gives every program that called beside it, with what the rest did', title(ready) === 'Programs ran a check in the last 30 days: called a check tool over MCP or a check route of the API, counted once per address and user agent; our own monitors left out. In all, 42 programs called our API or MCP in the last 30 days: AI agents, catalogs and scanners; the others connected or listed tools.', title(ready))
  check('...a screen reader hears the number and the same sentence', sr(ready) === '9: ' + title(ready), sr(ready))
  const fewer = cell({ count_called_check: 1, called_check_days: 3, called_check_since: '2026-11-28', called_check_at_least: true })
  check('checks counted over fewer days than the count say their days and since when, and do not call the rest discovery', title(fewer).startsWith('At least this many programs ran a check in the 3 days checks have been counted (since 2026-11-28):') && title(fewer).includes('the others connected or listed tools, or came before checks were counted.') && fewer.includes('data-n="1">1+</b>'), title(fewer))
  const young = cell({ count_called_check: null, called_check_reason: 'counting since 2026-11-30', called_check_since: '2026-11-30' })
  check('before the checks have a whole day: a dash, "counting since <date>", and no number', title(young) === 'AI, bots that checked: not counted (which of them ran a check: counting since 2026-11-30).' && !/data-n=/.test(young), title(young))
  const broken = cell({ count_called_check: null, called_check_reason: 'the checks could not be read' })
  check('...a check count that cannot be read is a dash that says why', title(broken) === 'AI, bots that checked: not counted (the checks could not be read).' && !/data-n=/.test(broken), title(broken))
  check('...more checkers than programs, a fraction, a string or no days is no number', [{ count_called_check: 43, called_check_days: 30 }, { count_called_check: 2.5, called_check_days: 30 }, { count_called_check: '9', called_check_days: 30 }, { count_called_check: 9, called_check_days: 0 }].every((o) => /ts-agents ts-off" title="AI, bots that checked: not counted/.test(cell(o))))
  const older = (trustStripHtml(trustStripOf({ agents: { count: 42, window_days: 30, days_counted: 30, since: '2026-11-01', last_day: '2026-11-30' }, today: '2026-11-30' })).match(/<div class="ts-cell ts-agents[^]*?<\/span><\/div>/) || [''])[0]
  check('...an older server with no such field: a dash, never the count of every program under this label', /ts-agents ts-off" title="AI, bots that checked: not counted \(which of them ran a check is not counted on this server\)\."/.test(older) && !/data-n=/.test(older), older)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
