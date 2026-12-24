// apps/server-timings.test.mjs: the server's own timings for /stats (site speed, 08.12): what is kept (route groups,
// upstream hosts, jobs, caches, the process), what is never kept (a path past its first word, a query, an address, a
// subdomain), the day file, and the Server-Timing header. Synthetic requests only.
//
// Run: node apps/server-timings.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import dc from 'node:diagnostics_channel'
import { createServerTimings, routeGroup, upstreamLabel, bucketOf, bucketMs, percentile, serverPanel, readCgroupCpu, statusClass, blockLine, KEEP_DAYS, SLOW_MS, BLOCK_OVER_MS } from './stocks-server-timings.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const ADDR = '0x' + 'ab'.repeat(20)

console.log('buckets and percentiles')
{
  check('a latency falls in a bucket whose upper bound is at or above it, and within a fifth', [0.3, 1, 2.5, 17, 240, 3000, 45000].every((v) => bucketMs(bucketOf(v)) >= v - 1e-9 && bucketMs(bucketOf(v)) <= v * 1.2))
  const h = {}
  for (let i = 1; i <= 100; i++) { const b = bucketOf(i); h[b] = (h[b] || 0) + 1 }
  const p50 = percentile(h, 0.5), p99 = percentile(h, 0.99)
  check('the median and p99 of 1..100 ms come back within a bucket', p50 >= 50 && p50 <= 60 && p99 >= 99 && p99 <= 120, `${p50} ${p99}`)
  check('an empty histogram has no percentile', percentile({}, 0.5) === null)
}

console.log('what a request is counted under')
{
  check('the front page, an API route, the MCP server and the badge', routeGroup('/', 200) === 'home' && routeGroup('/api/passport', 200) === 'api/passport' && routeGroup('/mcp', 200) === 'mcp' && routeGroup('/badge.svg', 200) === 'badge')
  check('every route of the API is its own group: the history series is api/history/series, check_before_buy its own', routeGroup('/api/history/series', 200) === 'api/history/series' && routeGroup('/api/check_before_buy', 200) === 'api/check_before_buy' && routeGroup('/api/scan_wallet', 200) === 'api/scan_wallet' && routeGroup('/api/status/b20/events', 200) === 'api/status/b20/events')
  check('a share\'s page is page/token, never its ticker; a docs page is page/docs', routeGroup('/token/NVDA', 200) === 'page/token' && routeGroup('/docs/how-to/check-us.md', 200) === 'page/docs')
  check('a list by hash is api/list, never the hash', routeGroup('/api/list/' + 'f'.repeat(64), 200) === 'api/list')
  check('any refusal is "4xx": a scanner\'s guesses and made-up routes never make a name', [400, 402, 404, 405, 429].every((st) => routeGroup('/api/anything', st) === '4xx') && routeGroup('/wp-admin/x.php', 404) === '4xx' && routeGroup('/api/' + ADDR, 404) === '4xx')
  check('an API word is kept only when it is one of the API\'s own routes', routeGroup('/api/agent-test/run', 200) === 'api/agent-test' && routeGroup('/api/signals/webhooks', 200) === 'api/signals/webhooks' && routeGroup('/api/signals/webhooks/wh_' + 'a'.repeat(20), 200) === 'api/signals/webhooks' && routeGroup('/api/simulate', 200) === 'api/simulate')
  check('an address or any other word where a route should be is "api/other"', routeGroup('/api/' + ADDR, 200) === 'api/other' && routeGroup('/api/anything', 200) === 'api/other' && routeGroup('/api/agent_test', 200) === 'api/other')
  check('the site\'s files are "static", the pictures "image"', routeGroup('/style.css', 200) === 'static' && routeGroup('/fonts/onest-latin.woff2', 200) === 'static' && routeGroup('/og/impostor-report.png', 200) === 'image')
}

console.log('what an upstream is counted under')
{
  check('the registrable domain only: a provider\'s subdomain can name a private endpoint', upstreamLabel('https://abc-123.base-mainnet.quiknode.pro') === 'quiknode.pro' && upstreamLabel('https://base-mainnet.g.alchemy.com') === 'alchemy.com' && upstreamLabel('https://mainnet.base.org') === 'base.org')
  check('an address by IP is "ip", whatever the port', upstreamLabel('http://127.0.0.1:8545') === 'ip' && upstreamLabel('http://[::1]:9') === 'ip')
  check('garbage is "other"', upstreamLabel('not a url') === 'other')
}

console.log('a partner\'s webhook and a broken day file')
{
  const t = createServerTimings({ dir: null, cgroup: () => null })
  t.start()
  try {
    const hook = { origin: 'https://hooks.partner-name.example', headers: ['content-type', 'application/json', 'x-pos-signature', 't=1,v1=ab'] }
    const plain = { origin: 'https://api.kyberswap.com', headers: ['accept', 'application/json'] }
    for (const r of [hook, plain]) { dc.channel('undici:request:create').publish({ request: r }); dc.channel('undici:request:headers').publish({ request: r, response: { statusCode: 200 } }) }
    const hook2 = { origin: 'https://other.partner.example', headers: 'content-type: application/json\r\nx-pos-signature: t=1,v1=ab\r\n' }
    dc.channel('undici:request:create').publish({ request: hook2 }); dc.channel('undici:request:error').publish({ request: hook2, error: new Error('refused') })
    const u = t.current().upstream
    check('a signed webhook delivery is "webhook", never the partner\'s domain', u.webhook?.n === 2 && u.webhook.error === 1 && !JSON.stringify(u).includes('partner') && u['kyberswap.com']?.n === 1, Object.keys(u).join())
  } finally { t.stop() }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'server-timings-bad-'))
  const day = new Date().toISOString().slice(0, 10)
  fs.writeFileSync(path.join(dir, `server-${day}.json`), JSON.stringify({ day, requests: null, upstream: 'x', jobs: [1], caches: { pages: 'no' }, lag: 4, process: { rss_max: 'big', cpu_ms: 12 } }))
  const b = createServerTimings({ dir, cgroup: () => null })
  let ok = true
  try { b.cache('pages', true); b.request('home', 2, 200); b.upstream('base.org', 3); b.job('x', 1); b.sample() } catch (_) { ok = false }
  const cur = b.current()
  check('a malformed day file starts the day again and nothing throws', ok && cur.requests.home.n === 1 && cur.caches.pages.hit === 1 && cur.process.cpu_ms >= 12 && Number.isFinite(cur.process.rss_max))
  check('...and the Server tab still renders', /Requests today/.test(serverPanel(b.days(2), { now: Date.now(), uptimeS: 5 })))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the day, kept in memory and in a file')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'server-timings-'))
  let clock = Date.parse('2026-12-08T10:00:00Z')
  const t = createServerTimings({ dir, now: () => clock, cgroup: () => null })
  t.request('home', 4, 200); t.request('home', 1500, 200); t.request('api/passport', 3, 503)
  t.upstream('kyberswap.com', 120, 'ok'); t.upstream('kyberswap.com', 8000, 'timeout'); t.upstream('base.org', 30, 'http_error')
  t.cache('pages', true); t.cache('pages', false); t.cache('pages', true)
  t.job('readings base', 40)
  const d = t.current()
  check('requests by group: count, slow ones, 5xx', d.requests.home.n === 2 && d.requests.home.slow === 1 && d.requests['api/passport'].s5xx === 1 && SLOW_MS === 1000)
  check('upstreams by host: count, timeouts, HTTP errors', d.upstream['kyberswap.com'].n === 2 && d.upstream['kyberswap.com'].timeout === 1 && d.upstream['base.org'].http_error === 1)
  check('caches: hits and misses', d.caches.pages.hit === 2 && d.caches.pages.miss === 1)
  t.flush()
  const f = path.join(dir, 'server-2026-12-08.json')
  check('the day is written to server-YYYY-MM-DD.json beside the counter\'s files', fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).requests.home.n === 2)
  const again = createServerTimings({ dir, now: () => clock, cgroup: () => null })
  again.request('home', 2, 200)
  check('a restart the same day carries on from the file', again.current().requests.home.n === 3)
  for (let i = 0; i < 140; i++) again.request('g' + i, 1, 200)
  check('past 120 names a day, a new one counts as "other"', Object.keys(again.current().requests).length <= 121 && again.current().requests.other.n >= 19)
  // A stale file from long ago is pruned when a new day starts.
  fs.writeFileSync(path.join(dir, 'server-2026-10-01.json'), '{}')
  clock = Date.parse('2026-12-09T00:01:00Z')
  again.request('home', 1, 200)
  check('a new UTC day: the last one is written, a new one starts', again.current().day === '2026-12-09' && again.current().requests.home.n === 1 && JSON.parse(fs.readFileSync(f, 'utf8')).requests.home.n === 3)
  check(`...and files older than ${KEEP_DAYS} days are deleted`, !fs.existsSync(path.join(dir, 'server-2026-10-01.json')) && fs.existsSync(f))
  const days = again.days(3)
  check('days() gives the last days oldest first, a day with no file as null', days.length === 3 && days[0].data === null && days[1].data.requests.home.n === 3 && days[2].data.requests.home.n === 1)
  const html = serverPanel(again.days(7), { now: clock, uptimeS: 3700 })
  check('the panel shows route groups, upstreams, caches and the days, as text', /Requests today/.test(html) && /Upstream today/.test(html) && /Caches today/.test(html) && /By day/.test(html) && /1 h 1 min/.test(html))
  const evil = createServerTimings({ now: () => clock, cgroup: () => null })
  evil.cache('<img src=x onerror=alert(1)>', true)
  check('...every name escaped', !/<img src=x/.test(serverPanel(evil.days(1))) && /&lt;img/.test(serverPanel(evil.days(1))))
  // Nothing recorded draws no card; the page's "No data" line for the Server section says why (owner's spec, 23.12).
  check('a page with nothing recorded draws no Server card', serverPanel([{ day: '2026-12-09', data: null }]) === '')
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the process')
{
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-'))
  fs.writeFileSync(path.join(fake, 'self'), '0::/system.slice/stp-web.service\n')
  fs.mkdirSync(path.join(fake, 'sys', 'system.slice', 'stp-web.service'), { recursive: true })
  const statFile = path.join(fake, 'sys', 'system.slice', 'stp-web.service', 'cpu.stat')
  fs.writeFileSync(statFile, 'usage_usec 10\nnr_periods 100\nnr_throttled 40\nthrottled_usec 5000000\n')
  const cg = readCgroupCpu(path.join(fake, 'self'), path.join(fake, 'sys'))
  check('the cgroup\'s cpu.stat is read: periods, throttled, time held', cg && cg.periods === 100 && cg.throttled === 40 && cg.throttled_us === 5e6, JSON.stringify(cg))
  check('...and an unreadable one is null, not an error', readCgroupCpu(path.join(fake, 'none'), fake) === null)
  let n = 0
  const t = createServerTimings({ cgroup: () => ({ periods: 100 + n * 50, throttled: 40 + n * 10, throttled_us: 5e6 + n * 1e6 }) })
  t.sample(); n = 1; t.sample()
  const p = t.current().process
  check('throttling is counted as the difference between samples', p.periods === 50 && p.throttled === 10 && p.throttled_ms === 1000 && p.rss_max > 0 && p.heap_max > 0, JSON.stringify(p))
  fs.rmSync(fake, { recursive: true, force: true })

  // Event-loop lag: a 300 ms block is seen.
  const lag = createServerTimings({ cgroup: () => null })
  lag.start()
  await new Promise((r) => setTimeout(r, 250))
  const until = performance.now() + 300; while (performance.now() < until) { /* hold the loop */ }
  await new Promise((r) => setTimeout(r, 250))
  lag.stop()
  check('the event loop held 300 ms shows as lag: at least the hold less one 100 ms tick', lag.current().lag.max >= 190, String(lag.current().lag.max))
}

console.log('upstream calls, from Node\'s own fetch events')
{
  const srv = http.createServer((req, res) => {
    if (req.url === '/ok') { res.end('ok'); return }
    if (req.url === '/bad') { res.statusCode = 502; res.end('bad'); return }
    if (req.url === '/busy') { res.statusCode = 429; res.end('slow down'); return }
    if (req.url === '/gone') { res.statusCode = 404; res.end('no'); return }
    /* /hang: never answers */
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${srv.address().port}`
  const t = createServerTimings({ cgroup: () => null })
  t.start()
  await (await fetch(base + '/ok')).text()
  await (await fetch(base + '/bad')).text()
  try { await fetch(base + '/hang', { signal: AbortSignal.timeout(150) }) } catch (_) {}
  await new Promise((r) => setTimeout(r, 50))
  t.stop()
  const u = t.current().upstream.ip
  check('each call counted by host, with its HTTP error and its timeout', u && u.n === 3 && u.http_error === 1 && u.timeout === 1 && u.error === 0, JSON.stringify(u))
  check('...its HTTP error counted by class: a 502 as 5xx, not as 429 or other 4xx', u.http_5xx === 1 && u.http_429 === 0 && u.http_4xx === 0, JSON.stringify(u))
  t.start()
  await (await fetch(base + '/busy')).text(); await (await fetch(base + '/busy')).text(); await (await fetch(base + '/gone')).text()
  await new Promise((r) => setTimeout(r, 50))
  t.stop()
  const v = t.current().upstream.ip
  check('a 429 is counted apart from the other 4xx and from 5xx, and in the HTTP error total too', v.http_429 === 2 && v.http_4xx === 1 && v.http_5xx === 1 && v.http_error === 4, JSON.stringify(v))
  check('...and only the class is kept: no body, no path', !JSON.stringify(v).includes('slow down') && !JSON.stringify(t.current()).includes('busy'))
  const after = t.current().upstream.ip.n
  await (await fetch(base + '/ok')).text()
  check('...and nothing once stopped', t.current().upstream.ip.n === after)
  srv.closeAllConnections(); srv.close()
}

console.log('HTTP errors by class, on /stats')
{
  check('statusClass: 429 apart, other 4xx, 5xx; nothing else is a class', statusClass(429) === 'http_429' && statusClass(400) === 'http_4xx' && statusClass(404) === 'http_4xx' && statusClass(500) === 'http_5xx' && statusClass(503) === 'http_5xx' && statusClass(200) === null && statusClass(null) === null && statusClass('x') === null)
  const t = createServerTimings({ cgroup: () => null })
  t.upstream('tenderly.co', 40, 'http_error', 429); t.upstream('tenderly.co', 40, 'http_error', 429); t.upstream('tenderly.co', 40, 'http_error', 503); t.upstream('tenderly.co', 40, 'ok')
  t.upstream('base.org', 40, 'http_error', 403)
  const html = serverPanel([{ day: t.current().day, data: t.current() }])
  check('the Upstream table has a column per class: HTTP errors, 429, other 4xx, 5xx', /<th class="n">HTTP errors<\/th><th class="n">429<\/th><th class="n">other 4xx<\/th><th class="n">5xx<\/th>/.test(html))
  const row = (host) => (new RegExp(`<tr><td>${host.replace('.', '\.')}</td>(.*?)</tr>`).exec(html) || [])[1] || ''
  const cells = (host) => [...row(host).matchAll(/<td class="n">([^<]*)<\/td>/g)].map((m) => m[1])
  const tc = cells('tenderly.co'), bc = cells('base.org')
  check('...a host that throttles shows its 429s apart from its 5xx', tc[0] === '4' && tc[4] === '3' && tc[5] === '2' && tc[6] === '0' && tc[7] === '1', tc.join('|'))
  check('...one that refuses shows it under other 4xx', bc[4] === '1' && bc[5] === '0' && bc[6] === '1' && bc[7] === '0', bc.join('|'))
  check('...and a day file from before the classes shows its total with empty classes, never a made-up split', (() => { const old = { day: '2026-12-08', requests: {}, upstream: { 'tenderly.co': { n: 5, hist: {}, max: 0, http_error: 2, timeout: 0, error: 0 } }, jobs: {}, caches: {}, lag: { hist: {}, max: 0 }, process: {} }; const h = serverPanel([{ day: old.day, data: old }]); const c = [...((/<tr><td>tenderly\.co<\/td>(.*?)<\/tr>/.exec(h) || [])[1] || '').matchAll(/<td class="n">([^<]*)<\/td>/g)].map((m) => m[1]); return c[4] === '2' && c[5] === '0' && c[6] === '0' && c[7] === '0' })())
}

console.log('served')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'server-timings-web-'))
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  const { port } = await app.start(0, '127.0.0.1')
  const o = `http://127.0.0.1:${port}`
  try {
    const home = await fetch(`${o}/stocks/?q=${ADDR}&chain=base`); await home.text()
    const api = await fetch(`${o}/stocks/api/status`); await api.text()
    const css = await fetch(`${o}/stocks/style.css`); await css.text()
    await (await fetch(`${o}/stocks/api/passport?chain=base&address=${ADDR}`)).text()
    await (await fetch(`${o}/stocks/nothing/here`)).text()
    check('Server-Timing on a page and on an API answer: one name, a duration, nothing else', /^app;dur=\d+(\.\d)?$/.test(home.headers.get('server-timing') || '') && /^app;dur=\d+(\.\d)?$/.test(api.headers.get('server-timing') || ''), `${home.headers.get('server-timing')} ${api.headers.get('server-timing')}`)
    check('...and none on a stylesheet', css.headers.get('server-timing') === null)
    const miss = await fetch(`${o}/stocks/nothing/at/all`); await miss.text()
    const wrong = await fetch(`${o}/stocks/api/anything`, { method: 'POST' }); await wrong.text()
    check('...and none on a refusal', miss.status === 404 && miss.headers.get('server-timing') === null && wrong.status >= 400 && wrong.status < 500 && wrong.headers.get('server-timing') === null, `${miss.status} ${wrong.status}`)
    await new Promise((r) => setTimeout(r, 30))
    const kept = JSON.stringify(app.timings.current())
    check('every request is counted under its group', ['home', 'api/status', 'static', 'api/passport', '4xx'].every((g) => app.timings.current().requests[g]?.n >= 1), Object.keys(app.timings.current().requests).join())
    check('...and nothing of a path past its first word, of a query or of an address is kept', !kept.includes(ADDR.slice(2, 12)) && !kept.includes('?') && !kept.includes('chain=') && !kept.includes('nothing') && !kept.includes('anything'))
    const stats = await (await fetch(`${o}/stocks/stats`, { headers: { 'x-pos-stats': 'gate' } })).text()
    check('/stats has a Server section under System with the request table', /id="sx-t-server"/.test(stats) && /<label for="sx-t-server">Server<\/label>/.test(stats) && /class="sx-blk w-full t-server"/.test(stats) && /Requests today/.test(stats) && /api\/status/.test(stats))
    check('the refresh\'s parts are timed by name', ['registry base', 'readings base', 'history robinhood', 'pools base'].every((j) => app.timings.current().jobs[j]?.n >= 1), Object.keys(app.timings.current().jobs).join())
    const css2 = fs.readFileSync(new URL('./stocks-web/docs.css', import.meta.url), 'utf8')
    check('the System section shows its blocks and marks its label and the System tab (the CSS for it is there)', /#sx-t-server:checked ~ \.sx-panels \.t-server[,{ ]/.test(css2) && /#sx-t-server:checked ~ \.sx-panels \.sx-sysnav \[for="sx-t-server"\]/.test(css2) && /#sx-t-server:checked ~ \.sx-tabs \[for="sx-t-system"\]/.test(css2))
  } finally { await app.stop(); fs.rmSync(root, { recursive: true, force: true }) }
}

console.log('the loop blocked by the five-minute refresh')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'server-timings-block-'))
  try {
    const clock = Date.parse('2026-12-08T10:00:00Z')
    const t = createServerTimings({ dir, now: () => clock, cgroup: () => null })
    check('a day with no cycle says so on the panel', /Loop blocked by the 5-minute refresh: no cycle recorded yet today/.test(serverPanel(t.days(1), { now: clock })))
    for (const v of [20, 30, 40, 250, 900]) t.loopBlocked(v)
    t.loopBlocked(-1); t.loopBlocked(NaN) // never a cycle
    const b = t.current().refresh_block
    check('each cycle\'s synchronous section: count, histogram, slowest, the ones over 200 ms', b.n === 5 && b.max === 900 && b.over === 2 && BLOCK_OVER_MS === 200 && Object.values(b.hist).reduce((x, y) => x + y, 0) === 5, JSON.stringify(b))
    const p99 = percentile(b.hist, 0.99), p50 = percentile(b.hist, 0.5)
    check('...whose median and p99 come from the histogram', p50 >= 40 && p50 <= 48 && p99 >= 900 && p99 <= 1080, `${p50} ${p99}`)
    const line = blockLine(b)
    check('the Server panel line: median, max, cycles over 200 ms', /^Loop blocked by the 5-minute refresh: median 4\d ms, max 900 ms, 2 cycles over 200 ms$/.test(line), line)
    check('...on the panel, under the background jobs', serverPanel(t.days(1), { now: clock }).includes(line) && blockLine({ hist: { 1: 1 }, n: 1, max: 0.2, over: 1 }).endsWith('1 cycle over 200 ms'))
    const one = blockLine({ hist: { [bucketOf(28.3)]: 1 }, n: 1, max: 28.3, over: 0 })
    check('...a median never shown above the slowest cycle (a bucket\'s upper bound is)', one === 'Loop blocked by the 5-minute refresh: median 28 ms, max 28 ms, 0 cycles over 200 ms' && bucketMs(bucketOf(28.3)) >= 28.5, one)
    t.flush()
    const again = createServerTimings({ dir, now: () => clock, cgroup: () => null })
    again.loopBlocked(10)
    check('a restart the same day carries the cycles on from the file', again.current().refresh_block.n === 6 && again.current().refresh_block.max === 900 && again.current().refresh_block.over === 2)
    // A day file from before the field: read as it was, the block starting empty; a torn one too.
    const old = '2026-12-07'
    fs.writeFileSync(path.join(dir, `server-${old}.json`), JSON.stringify({ day: old, requests: { home: { n: 1, hist: { 1: 1 }, max: 1 } }, jobs: {}, caches: {}, lag: { hist: {}, max: 0 }, process: {} }))
    const o = createServerTimings({ dir, now: () => Date.parse(old + 'T12:00:00Z'), cgroup: () => null })
    check('a day file written before the field reads as before, its block empty', o.current().requests.home.n === 1 && o.current().refresh_block.n === 0 && /no cycle recorded yet today/.test(serverPanel(o.days(1), { now: Date.parse(old + 'T12:00:00Z') })))
    o.loopBlocked(5)
    check('...and counts from there', o.current().refresh_block.n === 1)
    fs.writeFileSync(path.join(dir, `server-${old}.json`), JSON.stringify({ day: old, refresh_block: { hist: 'x', n: 'many' } }))
    const torn = createServerTimings({ dir, now: () => Date.parse(old + 'T12:00:00Z'), cgroup: () => null })
    check('...a malformed block starts empty and nothing throws', torn.current().refresh_block.n === 0 && blockLine(null).includes('no cycle') && blockLine(torn.days(1)[0].data?.refresh_block).includes('no cycle'))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
