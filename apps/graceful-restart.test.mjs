// apps/graceful-restart.test.mjs: a release restart drops nothing (zero-drop restarts, 18.12). Requests are fired
// without pause while the serving process is stopped and the next one started, the way `systemctl restart stp-web`
// does it with deployment/systemd/stp-web.socket: a process that never accepts (here a shell, there systemd) holds the
// listening socket; the old server stops accepting and finishes what it took (apps/graceful-stop.mjs); the new one starts
// late (the registries' read) and takes the socket by fd 3. Every request is counted: answered, or dropped.
//
// Also held: the drain's cap cuts a request that would hold the restart, but waits longer for a payment being settled;
// and the control, a process that exits at once on SIGTERM, drops what it had in flight (so this test can see drops).
//
// Linux only: the socket is handed over as a file descriptor, as systemd does. Elsewhere the hand-over part is skipped
// and says so; the drain's own rules are checked everywhere.
//
// Run: node apps/graceful-restart.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createDrain, drainMsOf, DRAIN_MS, PAY_DRAIN_MS } from './graceful-stop.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

const paying = (req) => Boolean(req.headers['x-payment'])

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
  stopAtExpect(l)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const here = path.dirname(fileURLToPath(import.meta.url))

console.log('the drain, in one process')
{
  check('the cap: 10 s unset, STP_DRAIN_MS from 1 s to 60 s, anything else refused at start', drainMsOf({}) === DRAIN_MS && drainMsOf({ STP_DRAIN_MS: '5000' }) === 5000 && ['999', '60001', '5s', '-1'].every((v) => { try { drainMsOf({ STP_DRAIN_MS: v }); return false } catch (_) { return true } }))
  const web = fs.readFileSync(path.join(here, 'stocks-web.mjs'), 'utf8')
  check('the web server tells the drain which requests carry a payment by its own paymentOf', /createDrain\(server, \{[^}]*isPayment: \(incoming\) => paymentOf\(incoming\) !== null/.test(web))
  check('a payment is waited for longer than anything else, under the unit\'s TimeoutStopSec=150', PAY_DRAIN_MS > DRAIN_MS && PAY_DRAIN_MS < 150_000)
  const server = http.createServer(async (req, res) => { const ms = Number(new URL(req.url, 'http://x').searchParams.get('ms') || 0); await sleep(ms); res.end('done') })
  const drain = createDrain(server, { drainMs: 300, payDrainMs: 3000, isPayment: paying })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  // A client that keeps its connections open, as a proxy with keepalive would: the drain must close them all the same.
  const keep = new http.Agent({ keepAlive: true })
  const get = (p) => new Promise((resolve) => { const q = http.get({ host: '127.0.0.1', port, path: p, agent: keep, headers: p.startsWith('/pay') ? { 'x-payment': 'e30=' } : {} }, (r) => { let b = ''; r.on('data', (d) => { b += d }); r.on('end', () => resolve({ status: r.statusCode, body: b, connection: r.headers.connection })) }); q.on('error', (e) => resolve({ error: e.code || e.message })) })
  const inFlight = [get('/x?ms=150'), get('/pay?ms=800'), get('/x?ms=2000')]
  await sleep(50)
  const t0 = Date.now()
  const stopped = drain.stop()
  const late = await new Promise((resolve) => { const q = http.get({ host: '127.0.0.1', port, path: '/x', agent: false }, (r) => { r.resume(); resolve({ status: r.statusCode }) }); q.on('error', (e) => resolve({ error: e.code || e.message })) })
  check('a stopped server takes no new connection', Boolean(late.error), JSON.stringify(late))
  const [a, b, c] = await Promise.all(inFlight)
  const r = await stopped
  check('a request in flight is finished, with Connection: close', a.status === 200 && a.body === 'done' && a.connection === 'close', JSON.stringify(a))
  check('a request carrying a payment, past the ordinary cap, is waited for and finished', b.status === 200 && b.body === 'done' && Date.now() - t0 >= 700, JSON.stringify({ b, r }))
  check('...while an ordinary one past the cap is cut all the same', Boolean(c.error) && r.cut === 1, JSON.stringify({ c, r }))
  keep.destroy()
  const s2 = http.createServer(async (req, res) => { await sleep(5000); res.end('late') })
  const d2 = createDrain(s2, { drainMs: 300 })
  await new Promise((r) => s2.listen(0, '127.0.0.1', r))
  const hung = new Promise((resolve) => { const q = http.get({ host: '127.0.0.1', port: s2.address().port, path: '/', agent: false }, (res) => { res.resume(); res.on('end', () => resolve('answered')) }); q.on('error', () => resolve('cut')) })
  await sleep(50)
  const t1 = Date.now()
  const r2 = await d2.stop()
  check('past the cap a hung request is cut, so it cannot hold the restart', r2.drained === false && r2.cut === 1 && Date.now() - t1 < 1000 && (await hung) === 'cut', JSON.stringify(r2))
}

if (process.platform === 'win32') {
  console.log('the hand-over by file descriptor: skipped here (Linux only, as systemd)')
} else {
  console.log('requests fired through a restart, counted')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-restart-'))
  const child = path.join(dir, 'server.mjs')
  // The server under test: fd 3 from "systemd", a late start (the registries' read), the site's own drain, and a
  // payment route. MODE=naive is the control: it exits at once on SIGTERM.
  fs.writeFileSync(child, `import http from 'node:http'
import { createDrain } from ${JSON.stringify(pathToFileURL(path.join(here, 'graceful-stop.mjs')).href)}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (process.env.LISTEN_FDS !== '1' || Number(process.env.LISTEN_PID) !== process.pid) { console.log('no-fd ' + process.pid); process.exit(3) }
await sleep(Number(process.env.STARTUP_MS || 0))
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x')
  const ms = Number(u.searchParams.get('ms') || 0)
  let body = ''
  for await (const c of req) body += c
  await sleep(ms)
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ pid: process.pid, path: u.pathname, method: req.method, body }))
})
const drain = createDrain(server, { drainMs: Number(process.env.DRAIN_MS || 10000), payDrainMs: Number(process.env.PAY_MS || 140000), isPayment: (req) => Boolean(req.headers['x-payment'] || req.headers['payment-signature']) })
server.listen({ fd: 3 }, () => console.log('up ' + process.pid))
process.on('SIGTERM', () => {
  if (process.env.MODE === 'naive') process.exit(0)
  drain.stop().then((r) => { console.log('stopped ' + process.pid + ' ' + JSON.stringify(r)); process.exit(0) })
})
`)
  // "systemd": holds the socket as its fd 3 and never accepts; starts a server on request, handing it fd 3 with
  // LISTEN_FDS and LISTEN_PID (the pid that exec's node). Lines on stdin: "start <MODE> <STARTUP_MS> <DRAIN_MS> <PAY_MS>".
  const sup = `while read cmd mode startup drain pay; do
  case "$cmd" in
    start) ( MODE=$mode STARTUP_MS=$startup DRAIN_MS=$drain PAY_MS=$pay LISTEN_FDS=1 exec sh -c 'LISTEN_PID=$$ exec "$0" "$1"' "${process.execPath}" "${child}" ) & ;;
  esac
done`
  const holder = net.createServer()
  await new Promise((r) => holder.listen(0, '127.0.0.1', r))
  const port = holder.address().port
  const systemd = spawn('sh', ['-c', sup], { stdio: ['pipe', 'pipe', 'pipe', holder._handle.fd] })
  // The opener lets go: from here only "systemd" and the servers hold the socket, as on the host.
  await new Promise((r) => holder.close(r))
  let out = ''
  const events = []
  systemd.stdout.on('data', (d) => { out += d; for (const line of String(d).split('\n').filter(Boolean)) events.push({ at: Date.now(), line }) })
  systemd.stderr.on('data', (d) => { out += d })
  const waitFor = async (re, ms = 10_000) => { const t = Date.now(); while (Date.now() - t < ms) { const e = events.find((x) => re.test(x.line) && !x.used); if (e) { e.used = true; return e } await sleep(10) } return null }
  const start = async (mode, startup, drainMs = 20000, payMs = 140000) => { systemd.stdin.write(`start ${mode} ${startup} ${drainMs} ${payMs}\n`); const e = await waitFor(/^up \d+$/); return e ? Number(e.line.split(' ')[1]) : null }
  const fire = (p, method = 'GET') => new Promise((resolve) => {
    const t = Date.now()
    const q = http.request({ host: '127.0.0.1', port, path: p, method, agent: false, headers: { ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(p.startsWith('/pay') ? { 'payment-signature': 'e30=' } : {}) } }, (r) => { let b = ''; r.on('data', (d) => { b += d }); r.on('end', () => { let j = null; try { j = JSON.parse(b) } catch (_) {} resolve({ ok: r.statusCode === 200 && j != null, status: r.statusCode, pid: j && j.pid, at: t, ms: Date.now() - t, p, method }) }) })
    q.setTimeout(25_000, () => q.destroy(new Error('timeout'))) // nginx's proxy_read_timeout
    q.on('error', (e) => resolve({ ok: false, error: e.code || e.message, at: t, ms: Date.now() - t, p, method }))
    if (method === 'POST') q.end(JSON.stringify({ chain: 'base', usd: 25 })); else q.end()
  })
  /** A load of steady GETs, and long GETs, POSTs and a payment in flight when the stop comes; the restart in between. */
  async function restartUnderLoad ({ mode, startupMs = 800, drainMs = 20000, payMs = 140000, slowMs = 1500 }) {
    const a = await start(mode, 0, drainMs, payMs)
    const results = []
    let on = true
    const steady = (async () => { while (on) { results.push(fire('/fast')); await sleep(20) } })()
    await sleep(300)
    const slow = [fire(`/slow?ms=${slowMs}`), fire(`/slow?ms=${slowMs}`), fire(`/slow?ms=${slowMs}`, 'POST'), fire(`/slow?ms=${slowMs}`, 'POST'), fire(`/pay?ms=${slowMs}`, 'POST')]
    await sleep(300)
    const termAt = Date.now()
    process.kill(a, 'SIGTERM')
    // systemd starts the next one once the old one is gone.
    // Gone: no such process, or one that has exited and waits to be reaped by the shell that started it (a zombie).
    const exited = (pid) => { try { process.kill(pid, 0) } catch (_) { return true } try { return / Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^\d+ \(.*\)/, '')) } catch (_) { return true } }
    const gone = async () => { for (let i = 0; i < 2000; i++) { if (exited(a)) return Date.now(); await sleep(10) } return null }
    const goneAt = await gone()
    const b = await start(mode, startupMs, drainMs, payMs)
    await sleep(800)
    on = false
    await steady
    const all = await Promise.all([...results, ...slow])
    const sl = await Promise.all(slow)
    return { a, b, termAt, goneAt, all, slow: sl }
  }

  const g = await restartUnderLoad({ mode: 'graceful' })
  const drops = g.all.filter((r) => !r.ok)
  const sentInGap = g.all.filter((r) => r.at > g.termAt && r.at < g.goneAt + 800)
  check('a restart under load: every request answered, none dropped', g.all.length > 100 && drops.length === 0, `${drops.length} of ${g.all.length} dropped: ${JSON.stringify(drops.slice(0, 3))}`)
  check('...the GETs, POSTs and the payment in flight at the stop are finished by the old process', g.slow.every((r) => r.ok && r.pid === g.a), JSON.stringify(g.slow.map((r) => [r.method, r.pid === g.a, r.status || r.error])))
  check('...the old process left only once they were done', g.goneAt != null && g.goneAt - g.termAt >= 800, String(g.goneAt - g.termAt))
  check('...what came while no process served waited in the socket and was answered by the new one', sentInGap.length > 10 && sentInGap.every((r) => r.ok) && sentInGap.some((r) => r.pid === g.b), `${sentInGap.length} in the gap`)
  check('...both processes answered, each its own share', g.all.some((r) => r.pid === g.a) && g.all.some((r) => r.pid === g.b))
  process.kill(g.b, 'SIGTERM'); await waitFor(/^stopped /)

  const cap = await restartUnderLoad({ mode: 'graceful', drainMs: 500, payMs: 3000, slowMs: 2000 })
  const cut = cap.slow.filter((r) => !r.ok)
  check('a stop does not wait past its cap for ordinary requests: those still running are cut', cut.length === 4 && cut.every((r) => r.p.startsWith('/slow')), JSON.stringify(cap.slow.map((r) => [r.p, r.ok])))
  check('...but a payment being settled is waited for and finished', cap.slow.find((r) => r.p.startsWith('/pay')).ok === true)
  check('...and nothing else was dropped', cap.all.filter((r) => !r.ok).length === cut.length)
  process.kill(cap.b, 'SIGTERM'); await waitFor(/^stopped /)

  const naive = await restartUnderLoad({ mode: 'naive' })
  check('the control: a process that exits at once drops what it had in flight (this test sees drops)', naive.slow.filter((r) => !r.ok).length === 5, JSON.stringify(naive.slow.map((r) => r.error || r.status)))
  process.kill(naive.b, 'SIGTERM')
  await sleep(200)
  systemd.stdin.end()
  systemd.kill()
  fs.rmSync(dir, { recursive: true, force: true })
  if (failed) console.log(out.slice(-2000))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
