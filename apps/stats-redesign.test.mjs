// apps/stats-redesign.test.mjs: /stats as the owner's spec of 23.12 arranges it (stages 1 to 3; deployment/STATS.md
// "The layout"), read from the HTML alone, no browser: where each block goes (the move table), what a tile
// compares, what the status line says and where it leads, what an empty tab says, and the markup the scrolling boxes
// need. apps/stats-layout-browser.test.mjs measures the same page drawn.
//
// The page is apps/stats-layout-fixture.mjs: SYNTHETIC data only.
//
// Run: node apps/stats-redesign.test.mjs
import { fullStatsHtml, emptyStatsHtml } from './stats-layout-fixture.mjs'
import { statsPage } from './stocks-stats.mjs'
import { shortNum } from './stats-parts.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${label}`) } else { failed++; const l = `  FAIL ${label}${detail ? `: ${detail}` : ''}`; failures.push(l); console.log(l) }
}

const full = fullStatsHtml(), empty = emptyStatsHtml()
const panelsOf = (h) => h.slice(h.indexOf('<div class="sx-panels">'))
// Every block of the grid: its width, the tabs it shows on, its title (a card's h2, else its aria-label), its HTML.
const blocksOf = (h) => panelsOf(h).split(/(?=<div class="sx-blk |<p class="sx-blk |<nav class="sx-blk )/).slice(1).map((html) => {
  const cls = (html.match(/^<(?:div|p|nav) class="sx-blk ([^"]*)"/) || [])[1] || ''
  return { w: (cls.match(/w-([a-z]+)/) || [])[1], tabs: [...cls.matchAll(/\bt-([a-z]+)/g)].map((m) => m[1]).sort().join(' '), title: ((html.match(/<h2>([^<]*)<\/h2>/) || html.match(/aria-label="([^"]*)"/) || [])[1] || '').replace(/&#39;/g, "'"), html }
})

console.log('1. every block in one place, on the tabs the move table names')
{
  const blocks = blocksOf(full)
  // The move table (spec, section 3), as titles and the tabs that show them; Overview borrows the first chart and list
  // of Audience and Agents and the week's card of Product, so each is drawn once and carries both tabs.
  const WHERE = {
    'People by day': 'audience overview', 'Agents by day': 'agents overview',
    Audience: 'audience overview', 'Agents, lists': 'agents overview', 'Product, per week': 'overview product',
    'Agents, in numbers': 'agents', 'Apps that called a tool, by name': 'agents', 'Agents that ran a check, by day': 'agents', 'Returning agents, by day': 'agents',
    'AI assistants, per week': 'product', 'Telegram bot @ProofofStockBot': 'product', 'Bot checks by day': 'product',
    'Look-alike buyers': 'product', 'Wallet scans': 'product',
    'Came from, by day': 'audience', 'By day': 'audience',
    'Base, run time': 'system', 'Recorder, Base': 'system', 'Public exam': 'exam', 'Requests today': 'server',
    'Chain reads': 'server', 'Old MCP tool names': 'names', 'Not counted': 'counted',
  }
  const wrong = Object.entries(WHERE).map(([t, tabs]) => {
    const found = blocks.filter((b) => b.title === t)
    return found.length !== 1 ? `${t}: ${found.length} blocks` : found[0].tabs !== tabs ? `${t}: on ${found[0].tabs}, not ${tabs}` : null
  }).filter(Boolean)
  check('each block of the move table is drawn once, on its tabs', wrong.length === 0, wrong.join(' | '))
  const titles = blocks.map((b) => b.title)
  check('no block is drawn twice', new Set(titles).size === titles.length, titles.filter((t, i) => titles.indexOf(t) !== i).join(', '))
  const ov = blocks.filter((b) => b.tabs.split(' ').includes('overview'))
  check('Overview: two charts a half each, then Audience, Agents lists and Product per week a third each', ov.map((b) => `${b.w}:${b.title}`).join(' | ') === 'half:People by day | half:Agents by day | third:Audience | third:Agents, lists | third:Product, per week', ov.map((b) => `${b.w}:${b.title}`).join(' | '))
  const views = (title) => [...(blocks.find((b) => b.title === title)?.html || '').matchAll(/<label for="sx-v-[a-z0-9]+-[a-z]+">([^<]*)<\/label>/g)].map((m) => m[1]).join(', ')
  check('Audience is one card: Pages, Countries, Came from, Passports, Actions, Not people', views('Audience') === 'Pages, Countries, Came from, Passports, Actions, Not people', views('Audience'))
  check('Agents lists is one card: MCP calls, Who connected, Who called a tool, Came back', views('Agents, lists') === 'MCP calls, Who connected, Who called a tool, Came back', views('Agents, lists'))
  check('the agents chart switches Requests or Agents, All or Without probes', views('Agents by day') === 'Requests, Agents, All, Without probes', views('Agents by day'))
  check('People by day switches People or Time', views('People by day') === 'People, Time', views('People by day'))
  check('the week\'s lists are one card: Apps, Warnings, Sites, Payers', views('Product, per week') === 'Apps, Warnings, Sites, Payers', views('Product, per week'))
  check('the bot is one card: Totals, By kind', views('Telegram bot @ProofofStockBot') === 'Totals, By kind', views('Telegram bot @ProofofStockBot'))
  check('the day table is folded at the bottom of Audience', /<details class="sx-card sx-fold">/.test(blocks.find((b) => b.title === 'By day')?.html || '') && blocks.filter((b) => b.tabs === 'audience').at(-1)?.title === 'By day')
  const sys = (full.match(/<nav class="sx-blk w-full t-sys sx-sysnav"[\s\S]*?<\/nav>/) || [''])[0]
  check('System has its sections: Recorder, Exam, Server, Old MCP tool names, Not counted', [...sys.matchAll(/<label for="sx-t-([a-z]+)">([^<]*)</g)].map((m) => `${m[1]}=${m[2]}`).join(', ') === 'system=Recorder, exam=Exam, server=Server, names=Old MCP tool names, counted=Not counted')
}

console.log('1b. every view card: as many views as radios, and nothing else counted with them')
{
  // The view switch is CSS that counts siblings by element type (nth-of-type). A view card's views sit alone in their
  // own box (.sx-vs), so nothing put above them (a row of tiles, a note) shifts which view a radio opens (outside
  // review of #743: the AI card's tiles, a div, made its first radio show nothing and its second the first view).
  const VOID = new Set(['input', 'br', 'wbr', 'meta', 'link', 'img', 'hr', 'source'])
  /** The direct children of the element opening at `at`: [{ tag, attrs }]. */
  const childrenAt = (h, at) => {
    const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*?)(\/?)>/g
    re.lastIndex = at
    const kids = []
    let depth = 0
    for (let m; (m = re.exec(h));) {
      const [, close, tag, attrs, self] = m
      const t = tag.toLowerCase()
      if (close) { depth--; if (depth === 0) return kids; continue }
      if (depth === 1) kids.push({ tag: t, attrs, at: m.index })
      if (!self && !VOID.has(t)) depth++
    }
    return kids
  }
  const bad = []
  let cards = 0
  for (const page of [full, empty]) {
    for (const m of page.matchAll(/<section class="sx-card (sx-views2?)\b[^"]*"[^>]*>/g)) {
      cards++
      const kids = childrenAt(page, m.index)
      const radios = kids.filter((k) => k.tag === 'input')
      const boxes = kids.filter((k) => k.tag === 'div' && /class="sx-vs"/.test(k.attrs))
      const name = (m[0].match(/aria-label="([^"]*)"/) || [])[1] || m[0]
      if (boxes.length !== 1) { bad.push(`${name}: ${boxes.length} view boxes`); continue }
      const views = childrenAt(page, boxes[0].at)
      if (views.some((v) => v.tag !== 'div' || !/^\s*class="sx-v"\s*$/.test(v.attrs))) bad.push(`${name}: something besides a view in the view box`)
      const want = m[1] === 'sx-views2' ? 4 : radios.length || 1
      if (views.length !== want) bad.push(`${name}: ${views.length} views for ${radios.length} radios`)
      if (m[1] === 'sx-views' && radios.length === 1) bad.push(`${name}: one radio`)
    }
  }
  check('every view card: one view box, as many views as radios (four for two switches of two), nothing else in it', cards >= 6 && bad.length === 0, bad.join(' | ') || `${cards} cards`)
}

console.log('2. the top: one period switch, six tiles, five tabs')
{
  // Agents that called a tool without the probes were a number before the redesign, then only a bar (review of #743).
  check('the agents row says how many agents called a tool, with and without the probes', /<span class="k">connected \/ called a tool<\/span><span class="v">[\d,]+ \/ [\d,]+ agents<\/span>/.test(full) && /<span class="k">called a tool, without probes<\/span><span class="v">[\d,]+<\/span>/.test(full))
}
{
  const periods = full.match(/<input class="sx-r sr" type="radio" name="sx-per" id="sx-per-[a-z0-9]+"( checked)?>/g) || []
  // The page opens on 14 days (owner, 24.12); the other three stay on the switch, in their order.
  check('one period switch of four, Today first, 14 days chosen and the only one chosen', periods.length === 4 && periods[0].includes('id="sx-per-today"') && periods[3].includes('sx-per-d14" checked') && periods.filter((x) => x.includes(' checked')).length === 1 && /<nav class="sx-period"[^>]*>(<label for="sx-per-[a-z0-9]+">[^<]*<\/label>){4}<\/nav>/.test(full) && /Today<\/label><label for="sx-per-yday">Yesterday<\/label><label for="sx-per-d7">7 days<\/label><label for="sx-per-d14">14 days</.test(full))
  const tabs = (full.match(/<nav class="sx-tabs"[\s\S]*?<\/nav>/) || [''])[0]
  check('five tabs: Overview, Audience, Agents, Product, System', [...tabs.matchAll(/>([^<]+)<\/label>/g)].map((m) => m[1]).join(', ') === 'Overview, Audience, Agents, Product, System')
  const strip = full.slice(full.indexOf('<div class="sx-kpis">'), full.indexOf('<nav class="sx-tabs"'))
  const labels = [...strip.matchAll(/<span class="sx-kl">([^<]*) <span class="sx-kt">· ([^<]*)<\/span>/g)].map((m) => `${m[1]} · ${m[2]}`)
  const firstOf = (l) => labels.find((x) => x.startsWith(l + ' ·'))
  check('six tiles in order: People, Agents with calls, then the four of the week', ['People', 'Agents with calls', 'Calling apps', 'Warning share', 'Embedding sites', 'External payers'].every((l, i, a) => strip.indexOf(`>${l} <`) >= 0 && (!i || strip.indexOf(`>${l} <`) > strip.indexOf(`>${a[i - 1]} <`))) && (strip.match(/<div class="sx-kpi[ "]/g) || []).length === 6)
  check('the weekly tiles say "week" and do not follow the period', ['Calling apps', 'Warning share', 'Embedding sites', 'External payers'].every((l) => labels.filter((x) => x.startsWith(l + ' ·')).join() === `${l} · week`) && !/<div class="sx-kpi px-kpi[^"]*"><div class="sx-pv/.test(strip))
  check('People and Agents with calls follow the period, one view per period', firstOf('People') === 'People · today' && labels.filter((x) => x.startsWith('People ·')).length === 4 && labels.filter((x) => x.startsWith('Agents with calls ·')).length === 4)
  check('over 7 and 14 days a person is a person-day, an agent an agent-day', ['People · 7 days', 'People · 14 days', 'Agents with calls · 7 days', 'Agents with calls · 14 days'].every((l) => labels.some((x) => x.startsWith(l + ' ') && x.endsWith(l.startsWith('People') ? ', person-days' : ', agent-days'))))
  const people = (p) => (strip.match(new RegExp(`<div class="sx-pv pv-${p}"><span class="sx-kl">People [\\s\\S]*?</div>`)) || [''])[0]
  check('today is "day not finished", never set against a whole yesterday', /day not finished/.test(people('today')) && !/vs the day before|[▲▼]/.test(people('today')), people('today'))
  check('yesterday is set against the day before, 7 days against the 7 before per full day', /vs the day before/.test(people('yday')) && /a day vs 7 before/.test(people('d7')), people('d7'))
  // The 7-day line is one line in a 112 px tile (site audit, 24.12: "+890.5 a day vs the 7 before" wrapped at 390 and
  // 1280 px and pushed the bottom line out). From 10 up the difference is whole or short (891, 1.2k), the exact one in
  // the span's title; under 10 it keeps its tenth. The fixture's People difference has a tenth on purpose.
  const d7 = [...strip.matchAll(/<span class="px-tr (?:up|down|flat)"(?: title="([+−±])([\d,.]+) a day vs 7 before")?>[▲▼=] ([+−±])([^ <]+) a day vs 7 before<\/span>/g)]
  check('the 7-day difference is short from 10 up, with the exact one in its title', d7.length >= 2 && d7.every((m) => { const exact = Number((m[2] || m[4]).replace(/,/g, '')); return m[2] ? m[1] === m[3] && Math.abs(exact) >= 10 && /^(\d{1,3}|\d+(\.\d)?[kMB])$/.test(m[4]) && m[4] !== m[2] : /^[\d,.]+$/.test(m[4]) && (exact < 10 || Number.isInteger(exact)) }) && d7.some((m) => m[2] && /\./.test(m[2])), d7.map((m) => m[0]).join(' | '))
  // A 7- or 14-day sum takes in today so far, and the line's last dot is a day not finished (review of #743).
  const agentsT = (p) => (strip.match(new RegExp(`<div class="sx-pv pv-${p}"><span class="sx-kl">Agents with calls [\\s\\S]*?</div>`)) || [''])[0]
  // In the tag, so the bottom line keeps to one line on a phone (owner, 24.12: the page opens on 14 days).
  check('a 7- or 14-day tile says it takes in today so far; a single day does not', ['d7', 'd14'].every((p) => /<span class="sx-kt">· (7|14) days incl\. today, person-days<\/span>/.test(people(p)) && /<span class="sx-kt">· (7|14) days incl\. today, agent-days<\/span>/.test(agentsT(p))) && !/incl\. today/.test(people('today') + people('yday') + agentsT('yday')), people('d14'))
  check('the small line marks its last dot, today, as not finished', /<circle class="px-pt last part"[^>]*vector-effect/.test(people('today')) && (strip.match(/class="px-pt last part"/g) || []).length >= 4, people('today'))
  check('the people tile carries the average of full days and the 30 s+ count', /avg [\d.,k]+ a full day · 30 s\+ [\d,]+/.test(people('today')), people('today'))
  // Averages are over full days only: today is still running (spec, meaning fixes).
  const NOW = Date.parse('2026-12-10T12:00:00Z')
  const sm = (people) => ({ people, engaged: 0, median_visible_s: null, views: [], tokens: [], refs: [], countries: [], actions: {}, mcp_clients: 0, mcp_calls: [], mcp_client_names: [] })
  const two = statsPage({ days: [{ day: '2026-12-08', summary: sm(4) }, { day: '2026-12-09', summary: sm(6) }, { day: '2026-12-10', summary: sm(100) }], runs: {}, exam: null, now: NOW, version: 't', assets: { css: 'a', docsCss: 'b' } })
  const avgLine = (two.match(/<div class="sx-pv pv-today"><span class="sx-kl">People [\s\S]*?<span class="sx-kf">([^<]*)</) || [])[1] || ''
  check('the average leaves today out: full days only', /^avg 5 a full day · /.test(avgLine), avgLine)
  const d14 = (two.match(/<div class="sx-pv pv-d14"><span class="sx-kl">People [\s\S]*?<span class="sx-kc">([^<]*)</) || [])[1] || ''
  check('...and so does the 14 days\' average', d14 === 'avg 5 a full day', d14)
  check('each tile has an eight-week or 14-day line', (strip.match(/<svg class="px-spark"/g) || []).length >= 6)
}

console.log('3. the status line')
{
  const status = (full.match(/<div class="sx-status [a-z]+" role="status">[\s\S]*?<\/div>/) || [''])[0]
  const probs = [...status.matchAll(/<label class="sx-prob (warn|bad)" for="sx-t-([a-z]+)">([^<]*)<\/label>/g)].map((m) => ({ cls: m[1], to: m[2], text: m[3] }))
  check('a problem is a link to its System section: the recorder to Recorder, the exam to Exam, 5xx to Server', probs.some((p) => p.to === 'system' && /^Recorder, /.test(p.text)) && probs.some((p) => p.to === 'exam' && /^Exam: \d+ failures? of \d+/.test(p.text)) && probs.some((p) => p.to === 'server' && /^Server: \d+ 5xx answers? today/.test(p.text)), JSON.stringify(probs))
  check('...and the line says how many', new RegExp(`${probs.length} problems?:`).test(status))
  const NOW = Date.parse('2026-12-10T12:00:00Z')
  const okRun = { started_at: '2026-12-10T11:50:00Z', duration_s: 100, budget_s: 600, rows_written: 4, tokens_considered: 4 }
  const green = statsPage({ days: [], runs: { base: [okRun] }, exam: { passed: 5, total: 5, failures_total: 0 }, now: NOW, version: 't', assets: { css: 'a', docsCss: 'b' }, health: { day: '2026-12-10', requests: 10, s5xx: 0 } })
  check('nothing wrong: one green line that says what was looked at', /<div class="sx-status ok" role="status">.*All clear.*recorder 1\/1 ok · exam 5\/5 passed · no 5xx today/.test(green))
  const blind = statsPage({ days: [], runs: { base: [okRun] }, exam: { passed: 5, total: 5, failures_total: 0 }, now: NOW, version: 't', assets: { css: 'a', docsCss: 'b' }, ignoring: { configured: 1, malformed: 0, self: 0, unreadable: 'no netlink', since: '2026-11-13' } })
  check('an own-address list the server cannot read is a problem, leading to Not counted', /<label class="sx-prob warn" for="sx-t-counted">Not counted: this server cannot read its own addresses<\/label>/.test(blind))
  const old = statsPage({ days: [], runs: { base: [okRun] }, exam: null, now: NOW, version: 't', assets: { css: 'a', docsCss: 'b' } })
  check('no exam report is a problem', /for="sx-t-exam">Exam: no report from the last 36 h</.test(old))
}

console.log('4. lists, tables and what is left out')
{
  const lists = full.match(/<div class="sx-list"[^>]*>/g) || []
  const tables = full.match(/<div class="sx-tscroll"[^>]*>/g) || []
  check('every list and table scrolls in a box that is a keyboard stop with a name', lists.length > 10 && tables.length > 3 && [...lists, ...tables].every((t) => /tabindex="0" role="region" aria-label="[^"]+"/.test(t)), [...lists, ...tables].find((t) => !/tabindex="0"/.test(t)) || '')
  // A list box holds no other box: everything between its start and its end has no list or table box in it.
  const nested = full.split('<div class="sx-list"').slice(1).some((s) => { const end = s.indexOf('</div>'); return /class="sx-(list|tscroll)"/.test(s.slice(0, end)) })
  check('no box holds another', !nested)
  check('a list says its row count and that a day keeps only its top rows; days summed say approximate', /<p class="sx-lh">\d+ rows? · top 15<\/p>/.test(full) && /<p class="sx-lh">\d+ rows? · day tops summed, approximate<\/p>/.test(full))
  check('a list shows every row: no "+N more"', !/\+\d+ more<|\+\d+ more </.test(full.replace(/\+\d+ more addresses/g, '')))
  const axis = full.match(/<li class="[^"]*" tabindex="-1" data-v="[^"]*"><b>[^<]*(<wbr>[kMB])?<\/b>/g) || []
  check('a value under a bar is short, its exact number on hover or a tap', axis.some((a) => /<b>123<wbr>k<\/b>/.test(a) && /data-v="[^"]*123,?456/.test(a)), axis.slice(0, 2).join(' '))
  const sn = [999, 1234, 12345, 123456, 999600, 1234567, null].map(shortNum).join(' ')
  check('short numbers: 999, 1.2k, 12k, 123k, 1M, 1.2M, and a dot for none', sn === '999 1.2k 12k 123k 1M 1.2M ·', sn)
  const lines = empty.match(/<p class="sx-blk w-full t-([a-z]+) sx-nodl">No data: ([^<]*)<\/p>/g) || []
  check('empty: every tab and section says what is left out and why, in one line', lines.length === 9 && lines.every((l) => /No data: [^(]+\([^)]+\)/.test(l)), lines.join(' | '))
  check('empty: no chart, list or table is drawn', !/sx-chartbody|class="sx-list"|class="sx-tscroll"/.test(empty))
  check('the page runs no script and carries no inline style', !/<script|style="/i.test(full) && !/<script|style="/i.test(empty))
  // Public text never says "checker" (owner rule). The page used to carry it ("Without checkers", "checkers hidden");
  // the whole HTML is read, attributes too (a title, an aria-label, a hover line), full and empty, in any case.
  check('the page never says "checker", in any case, text or attribute, full or empty', !/checker/i.test(full) && !/checker/i.test(empty), (full.match(/.{0,60}checker.{0,60}/i) || empty.match(/.{0,60}checker.{0,60}/i) || [''])[0])
  check('the view by name reads "Without probes", and its hover lines and notes say probes', /Requests without probes/.test(full) && /Agents without probes/.test(full) && /probes hidden/.test(full) && /a probe with a plain name or no name still counts here/.test(full))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
