// apps/stats-honest.test.mjs: /stats says what it counts (outside review, 10.12). Five things:
//   1. the day's counts are kept across a restart (the server's timings, the counter's labels), each start is on the
//      page, and what cannot be kept (today's callers' addresses, memory only) says "since HH:MM UTC (restart)";
//   2. the recorder's banner judges the last hour of runs per chain, not the last run;
//   3. "Came from" is kept per day, host only, and shown over the days of the page;
//   4. the server's by-day table says which days were before collection began, from the files;
//   5. the issuers' file share and GitHub's raw files are read in the background: no request waits on them.
// Synthetic data only.
//
// Run: node apps/stats-honest.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServerTimings, serverPanel, startsLine } from './stocks-server-timings.mjs'
import { createAnalytics, loadRefHost } from './stocks-analytics.mjs'
import { statsPage, recorderHour, cameFrom, RATE_LIMIT_SPIKE } from './stocks-stats.mjs'
import { summarise } from '../scripts/stocks/analytics-report.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const T = Date.parse('2026-12-10T12:00:00Z')
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))
const page = (o = {}) => statsPage({ days: [], runs: {}, exam: null, now: T, version: '0.0.0', assets: { css: 'a.css', docsCss: 'b.css' }, ...o })

console.log('1. the day is kept across a restart, and the restart is said')
{
  const dir = tmp('stats-honest-timings-')
  try {
    let now = Date.parse('2026-12-10T07:00:00Z')
    const a = createServerTimings({ dir, now: () => now, cgroup: () => null })
    a.start(); a.request('home', 5, 200); a.request('home', 7, 200); a.upstream('base.org', 30); a.stop()
    now = Date.parse('2026-12-10T09:15:00Z')
    const b = createServerTimings({ dir, now: () => now, cgroup: () => null })
    b.start(); b.request('home', 6, 200)
    const cur = b.current()
    check('a new process continues the day from its file: requests and upstreams before the restart are still counted', cur.requests.home?.n === 3 && cur.upstream['base.org']?.n === 1, JSON.stringify(cur.requests))
    check('...and each start of the day is kept, on disk at once', cur.starts.length === 2 && cur.n_starts === 2 && JSON.parse(fs.readFileSync(path.join(dir, 'server-2026-12-10.json'), 'utf8')).starts.length === 2)
    check('the starts are said as times of the day', startsLine(cur) === '2 starts today (07:00, 09:15 UTC)', startsLine(cur))
    const html = serverPanel(b.days(3), { now, uptimeS: 60, since: b.since() })
    check('the Server tab says the day had starts and that its counts were kept across them', /2 starts today \(07:00, 09:15 UTC\), counts kept across them/.test(html))
    check('...and the process card says from when its own numbers run', /this process since 09:14 UTC \(restart\)/.test(html))
    b.stop()
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }

  check('the page\'s top line carries the day\'s starts', /2 starts today \(07:00, 09:15 UTC\); the day&#39;s counts are read from files and kept across them/.test(page({ restarts: '2 starts today (07:00, 09:15 UTC)' })))

  // The counter's labels: a caller's client name is held per pseudonym for the day; a restart reads it back.
  const adir = tmp('stats-honest-analytics-')
  try {
    const h = { 'user-agent': 'zzclient/1.0' }
    const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'acme-agent' } } })
    const call = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verify' } })
    const a = createAnalytics({ dir: adir, now: () => T, log: () => {}, timers: false, interfaces: () => ({}) })
    a.mcp('203.0.113.5', h, init, ['verify']); a.mcp('203.0.113.6', h, init, ['verify'])
    const b = createAnalytics({ dir: adir, now: () => T + 60e3, log: () => {}, timers: false, interfaces: () => ({}) })
    b.mcp('203.0.113.5', h, call, ['verify'])
    const rows = fs.readFileSync(path.join(adir, 'hits-2026-12-10.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const last = rows[rows.length - 1]
    check('after a restart the same day, a caller\'s tool call keeps the app name it sent before the restart', last.method === 'tools/call' && last.app === 'acme-agent', last.app)
    check('...from the day\'s file: the restarted counter holds the names and labels again', b.held.names === 2 && b.held.apps === 1, JSON.stringify(b.held))
    const c = b.callersToday()
    check('today\'s callers\' addresses are never read back: they say since when, and that it was a restart', c.since === new Date(T + 60e3).toISOString() && c.restart === true && c.callers.length === 1, JSON.stringify({ since: c.since, restart: c.restart }))
  } finally { fs.rmSync(adir, { recursive: true, force: true }) }

  const today = '2026-12-10'
  const s = summarise([{ kind: 'mcp', at: today + 'T10:00:00Z', visitor: 'v1', method: 'tools/call', tool: 'verify', client: null }])
  const html = page({ days: [{ day: today, summary: s }], callers: { day: today, since: today + 'T09:15:00.000Z', restart: true, callers: [], dropped: 0 } })
  check('the "Who called a tool" card says "since 09:15 UTC (restart)"', /held in memory since 09:15 UTC \(restart\), never stored/.test(html))
}

console.log('2. the recorder over the last hour, not the last run')
{
  const run = (minAgo, o = {}) => ({ started_at: new Date(T - minAgo * 60e3).toISOString(), duration_s: 100, budget_s: 600, rows_written: 5, tokens_considered: 5, ...o })
  const okHour = [run(5), run(20), run(35), run(50)]
  const failedEarlier = [run(5), run(20, { aborted: 'budget' }), run(35)]
  const spike = [run(5), run(20, { timing: { node: { n_429: RATE_LIMIT_SPIKE + 29 } } })]
  check('four good runs in the hour: ok', recorderHour(okHour, T).state === 'ok' && recorderHour(okHour, T).runs === 4)
  const f = recorderHour(failedEarlier, T)
  check('an earlier run in the hour stopped while the last one is fine: a warning with the count', f.state === 'warn' && f.stopped === 1, JSON.stringify(f))
  const sp = recorderHour(spike, T)
  check('a burst of 429s in the hour: a warning with the count', sp.state === 'warn' && sp.n429 === RATE_LIMIT_SPIKE + 29 && sp.spike, JSON.stringify(sp))
  check('a few 429s are counted but no warning', recorderHour([run(5, { timing: { node: { n_429: 3 } } })], T).state === 'ok')
  check('the latest run stopped: bad', recorderHour([run(5, { aborted: 'x' }), run(20)], T).state === 'bad')
  check('no run in the hour: bad, whatever the last run was', recorderHour([run(90)], T).state === 'bad' && recorderHour([], T).state === 'bad')
  check('a run older than the hour is not judged', recorderHour([run(5), run(65, { aborted: 'x' })], T).state === 'ok')
  const html = page({ runs: { base: okHour, robinhood: failedEarlier } })
  // The last hour sits in the status line on top (owner's spec, 23.12): a chain that is not ok is a problem with a link
  // to the System tab; a chain that is ok is only counted when every chain is.
  const probsOf = (h) => [...h.matchAll(/<label class="sx-prob ([a-z]+)" for="sx-t-system">(Recorder, [^<]*)<\/label>/g)].map((m) => ({ cls: m[1], text: m[2] }))
  const probs = probsOf(html)
  check('the status line is the last hour: the stopped run is a warning, the ok chain no problem', probs.length === 1 && probs[0].cls === 'warn' && /^Recorder, Robinhood: 3 runs · 1 stopped/.test(probs[0].text) && !/Base/.test(probs.map((p) => p.text).join('')), JSON.stringify(probs))
  const probs2 = probsOf(page({ runs: { base: okHour, robinhood: spike } }))
  check('...and a 429 burst shows its count', probs2.length === 1 && probs2[0].cls === 'warn' && probs2[0].text.includes(`${RATE_LIMIT_SPIKE + 29}×429`), JSON.stringify(probs2))
  check('...and with every chain ok the line is green and says so', /<div class="sx-status ok"[^>]*>.*recorder 2\/2 ok/.test(page({ runs: { base: okHour, robinhood: okHour }, exam: { passed: 3, total: 3, failures_total: 0 } })))
  check('the Recorder tab says the hour too', /last hour: 3 runs · 1 stopped/.test(html))
}

console.log('3. came from, per day, host only')
{
  check('a load\'s Referer is kept as its host only: no path, no query, no port', loadRefHost({ referer: 'https://News.Example.com:8443/thread/1?utm=x&id=2' }) === 'news.example.com')
  check('...never our own site, a bare address or a made-up header', loadRefHost({ referer: 'https://proofofstock.com/docs' }) === null && loadRefHost({ referer: 'http://203.0.113.9/x' }) === null && loadRefHost({ referer: 'android-app://x' }) === null && loadRefHost({}) === null)
  const adir = tmp('stats-honest-ref-')
  try {
    const a = createAnalytics({ dir: adir, now: () => T, log: () => {}, timers: false, interfaces: () => ({}) })
    a.load('198.51.100.1', { 'user-agent': 'Mozilla/5.0 Firefox/120', referer: 'https://forum.example.org/t/42?x=1' }, '/')
    const row = JSON.parse(fs.readFileSync(path.join(adir, 'hits-2026-12-10.jsonl'), 'utf8').trim())
    check('a page load writes the host it came from', row.kind === 'load' && row.ref_host === 'forum.example.org' && !JSON.stringify(row).includes('/t/42') && !JSON.stringify(row).includes('x=1'))
  } finally { fs.rmSync(adir, { recursive: true, force: true }) }
  const load = (v, ref, cls = 'bot') => ({ kind: 'load', visitor: v, ua_class: cls, page: '/', ...(ref === undefined ? {} : { ref_host: ref }) })
  const s1 = summarise([load('a', 'x.example'), load('a', 'x.example'), load('b', 'x.example'), load('c', null)])
  check('a day\'s page-load referrers count distinct visitors per host, bots included', JSON.stringify(s1.load_refs) === JSON.stringify([['x.example', 2]]), JSON.stringify(s1.load_refs))
  check('...and a day written before the field says nothing, not zero', summarise([load('a')]).load_refs === null)
  const days = [
    { day: '2026-12-08', summary: { refs: [['x.example', 1]], load_refs: null } },
    { day: '2026-12-09', summary: { refs: [['x.example', 3], ['y.example', 1]], load_refs: [['x.example', 40]] } },
    { day: '2026-12-10', summary: { refs: [], load_refs: [['x.example', 2]] } },
  ]
  const cf = cameFrom(days)
  check('over the days: per host, people and page loads, each by day', cf.hosts[0].host === 'x.example' && cf.hosts[0].people === 4 && cf.hosts[0].loads === 42 && cf.hosts[0].days[0].day === '2026-12-09' && cf.hosts[0].days[0].loads === 40, JSON.stringify(cf.hosts[0]))
  check('...and from when page loads were kept, from the data', cf.loadsSince === '2026-12-09')
  const html = page({ days })
  check('the Audience tab has "Came from, by day" for the days shown, with the busiest day first', /Came from, by day/.test(html) && /09\.12 3\/40/.test(html) && /page loads kept since 09\.12; before it, people only/.test(html))
}

console.log('4. server by day: before collection began')
{
  const dir = tmp('stats-honest-since-')
  try {
    fs.writeFileSync(path.join(dir, 'server-2026-12-08.json'), JSON.stringify({ day: '2026-12-08', requests: { home: { n: 1, hist: {}, max: 1 } } }))
    const t = createServerTimings({ dir, now: () => T, cgroup: () => null })
    check('the first day collected comes from the files', t.since() === '2026-12-08' && createServerTimings({ now: () => T }).since() === null)
    const html = serverPanel(t.days(5), { now: T, since: t.since() })
    check('days before it say "not collected before 08.12"', /<td>2026-12-06<\/td><td class="n">not collected before 08\.12<\/td>/.test(html) && /<td>2026-12-07<\/td><td class="n">not collected before 08\.12<\/td>/.test(html))
    check('...a missing day after it says "no record", never the same', /<td>2026-12-09<\/td><td class="n">no record<\/td>/.test(html) && /collected since 08\.12/.test(html))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log('5. the file share and GitHub\'s raw files: background reads only')
{
  const root = tmp('stats-honest-web-')
  const slow = (u) => /githubusercontent\.com|dropbox\.com|ondo\.finance/.test(String(u))
  const asked = []
  // A slow host never answers at all; anything else is a quick 503.
  const fetchImpl = (u) => { if (slow(u)) { asked.push(String(u)); return new Promise(() => {}) } return Promise.resolve({ ok: false, status: 503, headers: new Headers(), json: async () => ({}), text: async () => '' }) }
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl, coIssuers: { fetchImpl }, log: () => {}, analytics: { enabled: false }, exam: { url: 'https://raw.githubusercontent.com/example/repo/exam/latest.json' }, x402Module: null })
  try {
    const started = await Promise.race([app.start(0, '127.0.0.1').then((a) => a), new Promise((r) => setTimeout(() => r(null), 8000))])
    check('the site starts and listens while GitHub and the file share never answer', started !== null)
    if (started) {
      const o = `http://127.0.0.1:${started.port}/stocks`
      const t0 = Date.now()
      const r = await Promise.race([fetch(`${o}/api/status`).then((x) => x.status), new Promise((res) => setTimeout(() => res(0), 5000))])
      const ex = await Promise.race([fetch(`${o}/api/exam`).then((x) => x.status), new Promise((res) => setTimeout(() => res(0), 5000))])
      check('...a request is answered without waiting on them', r !== 0 && ex !== 0 && Date.now() - t0 < 5000, `${r} ${ex}`)
      check('...and they were asked, in the background', asked.some((u) => /githubusercontent/.test(u)), asked.join(' '))
    }
  } finally { await Promise.race([app.stop(), new Promise((r) => setTimeout(r, 2000))]); fs.rmSync(root, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }

