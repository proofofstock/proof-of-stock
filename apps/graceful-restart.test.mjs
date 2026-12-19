// apps/graceful-restart.test.mjs: a release restart drops nothing (zero-drop restarts, 18.12). Requests are fired
// without pause while the serving process is stopped and the next one started, the way `systemctl restart stp-web`
// does it with deployment/systemd/stp-web.socket: a process that never accepts (here a shell, there systemd) holds the
// listening socket; the old server stops accepting and finishes what it took (apps/graceful-stop.mjs); the new one starts
// late (the registries' read) and takes the socket by fd 3. Every request is counted: answered, or dropped.
//
// The server restarted is the site itself (outside audit of PR 651, 18.12): createStocksWeb, started on fd 3 as the
// entry point starts it, ended by the entry point's own stopOnSignals: SIGTERM -> app.stop() -> exit. Only what the
// entry point would read from the network and the host is given here instead: no outside call (every fetch fails at
// once), its stores in a temp directory, and an x402 module whose settlement takes as long as the test says. The
// requests in flight are the site's own routes: POST /api/scan_wallet with a body the client sends late, and a pass
// bought on /api/pass while its payment is being settled.
//
// Also held: the drain's cap cuts a request that would hold the restart, but waits longer for a payment being settled;
// and the control, a process that exits at once on SIGTERM, drops what it had in flight (so this test can see drops).
//
// Linux only: the socket is handed over as a file descriptor, as systemd does, and a process's end is read in /proc.
// Elsewhere the hand-over part is skipped and says so; the drain's and the signal's own rules are checked everywhere.
//
// Run: node apps/graceful-restart.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createDrain, drainMsOf, DRAIN_MS, PAY_DRAIN_MS, stopOnSignals } from './graceful-stop.mjs'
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
  check('the web server tells the drain which requests carry a payment by its own paymentOf', /(?:\(drainOpts\.create \|\| createDrain\)|createDrain)\(server, \{[^}]*isPayment: \(incoming\) => paymentOf\(incoming\) !== null/.test(web))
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

console.log('the signal, in one process')
{
  const web = fs.readFileSync(path.join(here, 'stocks-web.mjs'), 'utf8')
  const entry = web.slice(web.indexOf('if (isEntryPoint(import.meta.url)) {'))
  check('the entry point ends on a signal through stopOnSignals(app), and through nothing else', /\n  stopOnSignals\(app\)\n/.test(entry) && !/SIGTERM|SIGINT|process\.exit|process\.on\(/.test(entry.replace(/process\.on\('uncaughtExceptionMonitor'/, '')), entry.split('\n').filter((l) => /SIGTERM|SIGINT|process\.exit|process\.on\(|stopOnSignals/.test(l)).join(' | '))
  const fake = () => { const on = {}; const exits = []; return { on: (sig, fn) => { on[sig] = fn }, exit: (c) => exits.push(c), on_: on, exits } }
  let release
  let stops = 0
  const app = { stop: () => { stops++; return new Promise((r) => { release = r }) } }
  const proc = fake()
  stopOnSignals(app, { proc })
  proc.on_.SIGTERM()
  await sleep(20)
  check('SIGTERM starts the app\'s stop, and the process does not exit while the stop runs', stops === 1 && proc.exits.length === 0)
  proc.on_.SIGINT(); proc.on_.SIGTERM()
  await sleep(20)
  check('...a second signal meanwhile starts no second stop', stops === 1 && proc.exits.length === 0)
  release()
  await sleep(20)
  check('...and the process exits, once, when the stop is done', proc.exits.length === 1 && proc.exits[0] === 0, JSON.stringify(proc.exits))
  const failing = fake()
  const said = []
  stopOnSignals({ stop: async () => { const e = new Error('ENOSPC: no space left on device, write'); e.code = 'ENOSPC'; throw e } }, { proc: failing, log: (l) => said.push(l) })
  failing.on_.SIGTERM()
  await sleep(20)
  check('a stop that fails still exits, but with code 1, so systemd marks the unit failed', failing.exits.length === 1 && failing.exits[0] === 1, JSON.stringify(failing.exits))
  check('...and says why in one ALERT line', said.length === 1 && /^\[stop\] ALERT the stop failed, exiting 1: ENOSPC$/.test(said[0]), JSON.stringify(said))
  const none = fake()
  const said2 = []
  stopOnSignals({}, { proc: none, log: (l) => said2.push(l) })
  none.on_.SIGTERM()
  await sleep(20)
  check('an app with no stop at all exits 1 and says so', none.exits.length === 1 && none.exits[0] === 1 && said2.length === 1 && /ALERT the stop failed/.test(said2[0]), JSON.stringify({ e: none.exits, said2 }))
  const okProc = fake()
  stopOnSignals({ stop: async () => {} }, { proc: okProc, log: () => { throw new Error('never called') } })
  okProc.on_.SIGTERM()
  await sleep(20)
  check('a stop that succeeds exits 0, with no line', okProc.exits.length === 1 && okProc.exits[0] === 0, JSON.stringify(okProc.exits))
  const loud = fake()
  const h = stopOnSignals({ stop: async () => { throw new Error('x') } }, { proc: loud, log: () => { throw new Error('the journal is gone') } })
  loud.on_.SIGTERM()
  await h.stopping().catch(() => {})
  check('...a log that throws does not stop the exit', loud.exits.length === 1 && loud.exits[0] === 1, JSON.stringify(loud.exits))
}

if (process.platform !== 'linux') {
  console.log('the hand-over by file descriptor: skipped here (Linux only, as systemd)')
} else {
  console.log('requests fired through a restart, counted')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-restart-'))
  const child = path.join(dir, 'server.mjs')
  // The server under test: the site, on fd 3 from "systemd", after a late start (the registries' read), ended by the
  // entry point's stopOnSignals. The serving pid rides on every answer (x-served-by, set by this test's process before
  // the site's own handler runs), to tell the old process from the new. MODE=naive is the control: it exits at once.
  fs.writeFileSync(child, `import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (process.env.LISTEN_FDS !== '1' || Number(process.env.LISTEN_PID) !== process.pid) { console.log('no-fd ' + process.pid); process.exit(3) }
const createServer = http.createServer
http.createServer = (...a) => { const s = createServer(...a); s.prependListener('request', (req, res) => res.setHeader('x-served-by', String(process.pid))); return s }
const { createStocksWeb } = await import(${JSON.stringify(pathToFileURL(path.join(here, 'stocks-web.mjs')).href)})
const { stopOnSignals } = await import(${JSON.stringify(pathToFileURL(path.join(here, 'graceful-stop.mjs')).href)})
await sleep(Number(process.env.STARTUP_MS || 0))
const tmp = fs.mkdtempSync(path.join(${JSON.stringify(dir)}, 'site-'))
const sub = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d }
const settleMs = Number(process.env.SETTLE_MS || 0)
const x402Module = () => ({
  enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => 600,
  accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async () => { await sleep(settleMs); return { ok: true, header: 'r' } },
})
const app = createStocksWeb({
  roots: { base: sub('base'), robinhood: sub('robinhood') }, labDir: sub('lab'), agentTestDir: sub('agent-test'),
  analytics: { dir: sub('analytics'), interfaces: () => ({}) }, signals: { dir: sub('signals') }, tokenCards: { dir: null },
  fetchImpl: async () => { throw new Error('no outside call in this test') }, listLocks: false, listingHold: { enabled: false },
  exam: { url: null }, b20: { enabled: false }, x402Module,
  drain: { ms: Number(process.env.DRAIN_MS), payMs: Number(process.env.PAY_MS) },
  log: (m) => { if (/^\\[stop\\]|stopped with/.test(String(m))) console.log(String(m)) },
})
await app.start(0, '127.0.0.1', { fd: 3 })
console.log('up ' + process.pid)
if (process.env.MODE === 'naive') process.on('SIGTERM', () => process.exit(0))
else { stopOnSignals(app); process.on('exit', () => console.log('stopped ' + process.pid)) }
`)
  // "systemd": holds the socket as its fd 3 and never accepts; starts a server on request, handing it fd 3 with
  // LISTEN_FDS and LISTEN_PID (the pid that exec's node). Lines on stdin: "start <MODE> <STARTUP_MS> <DRAIN_MS> <PAY_MS> <SETTLE_MS>".
  const sup = `while read cmd mode startup drain pay settle; do
  case "$cmd" in
    start) ( MODE=$mode STARTUP_MS=$startup DRAIN_MS=$drain PAY_MS=$pay SETTLE_MS=$settle LISTEN_FDS=1 exec sh -c 'LISTEN_PID=$$ exec "$0" "$1"' "${process.execPath}" "${child}" ) & ;;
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
  // A server that is not up in time is a FAIL, never a pid of null (process.kill(null) would signal the whole group).
  const start = async (mode, startup, drainMs = 20000, payMs = 140000, settleMs = 0) => { systemd.stdin.write(`start ${mode} ${startup} ${drainMs} ${payMs} ${settleMs}\n`); const e = await waitFor(/^up \d+$/, 30_000); return e ? Number(e.line.split(' ')[1]) : null }
  const term = (pid) => { if (Number.isInteger(pid) && pid > 0) process.kill(pid, 'SIGTERM') }
  // One request to the site. An answer is any HTTP status with its body to the end (a 503 of a scan that read no chain
  // is answered, not dropped); a pass is answered only as 200 and active. A POST's body is sent `lateMs` after its
  // headers, so the request is in the site's hands, its body still being read, when the stop comes.
  const fire = (p, { method = 'GET', lateMs = 0, pay = false } = {}) => new Promise((resolve) => {
    const t = Date.now()
    const q = http.request({ host: '127.0.0.1', port, path: '/stocks' + p, method, agent: false, headers: { ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(pay ? { 'x-payment': 'e30=' } : {}) } }, (r) => {
      let b = ''
      r.on('data', (d) => { b += d })
      r.on('end', () => { let j = null; try { j = JSON.parse(b) } catch (_) {} resolve({ ok: pay ? r.statusCode === 200 && j && j.pass && j.pass.active === true : r.statusCode > 0, status: r.statusCode, pid: Number(r.headers['x-served-by']) || null, at: t, ms: Date.now() - t, p, method, pay }) })
      r.on('error', (e) => resolve({ ok: false, error: e.code || e.message, at: t, ms: Date.now() - t, p, method, pay }))
    })
    q.setTimeout(25_000, () => q.destroy(new Error('timeout'))) // nginx's proxy_read_timeout
    q.on('error', (e) => resolve({ ok: false, error: e.code || e.message, at: t, ms: Date.now() - t, p, method, pay }))
    if (method !== 'POST') return q.end()
    q.flushHeaders()
    const body = JSON.stringify({ wallet: '0x' + '5a'.repeat(20), chain: 'base' })
    if (lateMs) setTimeout(() => { if (!q.destroyed) q.end(body) }, lateMs); else q.end(body)
  })
  /** A load of steady GETs, and long GETs, POSTs and a payment in flight when the stop comes; the restart in between. */
  async function restartUnderLoad ({ mode, startupMs = 800, drainMs = 20000, payMs = 140000, slowMs = 1500 }) {
    const a = await start(mode, 0, drainMs, payMs, slowMs)
    if (!a) return null
    const results = []
    let on = true
    const steady = (async () => { while (on) { results.push(fire('/robots.txt')); await sleep(20) } })()
    await sleep(300)
    const late = { method: 'POST', lateMs: slowMs }
    const slow = [fire('/api/scan_wallet', late), fire('/api/scan_wallet', late), fire('/api/scan_wallet', late), fire('/api/scan_wallet', late), fire('/api/pass', { pay: true })]
    await sleep(300)
    const termAt = Date.now()
    term(a)
    // systemd starts the next one once the old one is gone.
    // Gone: no such process, or one that has exited and waits to be reaped by the shell that started it (a zombie).
    const exited = (pid) => { try { process.kill(pid, 0) } catch (_) { return true } try { return / Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^\d+ \(.*\)/, '')) } catch (_) { return true } }
    const gone = async () => { for (let i = 0; i < 2000; i++) { if (exited(a)) return Date.now(); await sleep(10) } return null }
    const goneAt = await gone()
    const b = await start(mode, startupMs, drainMs, payMs, slowMs)
    await sleep(800)
    on = false
    await steady
    const all = await Promise.all([...results, ...slow])
    const sl = await Promise.all(slow)
    return { a, b, termAt, goneAt, all, slow: sl }
  }

  const g = await restartUnderLoad({ mode: 'graceful' })
  check('the site starts on the socket from "systemd", both times', g && g.a && g.b, String(out).slice(-500))
  if (!g || !g.a || !g.b) { systemd.kill(); console.log(`\n${passed} passed, ${failed} failed`); console.log(failures.join('\n')); process.exit(1) }
  const drops = g.all.filter((r) => !r.ok)
  const sentInGap = g.all.filter((r) => r.at > g.termAt && r.at < g.goneAt + 800)
  check('a restart under load: every request answered, none dropped', g.all.length > 100 && drops.length === 0, `${drops.length} of ${g.all.length} dropped: ${JSON.stringify(drops.slice(0, 3))}`)
  check('...the POSTs being read and the pass being paid for at the stop are finished by the old process', g.slow.every((r) => r.ok && r.pid === g.a), JSON.stringify(g.slow.map((r) => [r.p, r.pid === g.a, r.status || r.error])))
  check('...the old process left only once they were done', g.goneAt != null && g.goneAt - g.termAt >= 800, String(g.goneAt - g.termAt))
  check('...what came while no process served waited in the socket and was answered by the new one', sentInGap.length > 10 && sentInGap.every((r) => r.ok) && sentInGap.some((r) => r.pid === g.b), `${sentInGap.length} in the gap`)
  check('...both processes answered, each its own share', g.all.some((r) => r.pid === g.a) && g.all.some((r) => r.pid === g.b))
  term(g.b); await waitFor(/^stopped /)

  const cap = await restartUnderLoad({ mode: 'graceful', drainMs: 1000, payMs: 4000, slowMs: 2500 })
  const cut = cap.slow.filter((r) => !r.ok)
  check('a stop does not wait past its cap for ordinary requests: those still running are cut', cut.length === 4 && cut.every((r) => !r.pay), JSON.stringify(cap.slow.map((r) => [r.p, r.ok, r.status || r.error])))
  check('...but a payment being settled is waited for and finished', cap.slow.find((r) => r.pay).ok === true, JSON.stringify(cap.slow.find((r) => r.pay)))
  check('...and nothing else was dropped', cap.all.filter((r) => !r.ok).length === cut.length)
  term(cap.b); await waitFor(/^stopped /)

  const naive = await restartUnderLoad({ mode: 'naive' })
  check('the control: a process that exits at once drops what it had in flight (this test sees drops)', naive.slow.filter((r) => !r.ok).length === 5, JSON.stringify(naive.slow.map((r) => r.error || r.status)))
  term(naive.b)
  await sleep(200)
  systemd.stdin.end()
  systemd.kill()
  fs.rmSync(dir, { recursive: true, force: true })
  if (failed) console.log(out.slice(-2000))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
