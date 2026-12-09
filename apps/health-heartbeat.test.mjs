// apps/health-heartbeat.test.mjs: when stp-health last finished a pass, for the watchdog on the other host (owner, 09.12).
// stp-health writes the file at the end of a pass; the site serves its time and age at /api/status/heartbeat, and
// nothing else, never cached, at no unit; no file, a garbage file or an oversized one is "none", never an error.
//
// Run: node apps/health-heartbeat.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { heartbeatAnswer, HEARTBEAT_MAX_BYTES } from './health-heartbeat.mjs'
import { writeHeartbeat, heartbeatFile } from '../scripts/stocks/health-check.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-heartbeat-'))
const NOW = Date.parse('2026-12-09T12:00:00Z')
const file = path.join(tmp, 'alerts', 'alive.json')

console.log('the file')
check('beside the alert state by default, or where STP_HEALTH_HEARTBEAT says', heartbeatFile({ STP_ALERT_STATE: '/x/state.json' }).replace(/\\/g, '/') === '/x/alive.json' && heartbeatFile({ STP_HEALTH_HEARTBEAT: '/y/h.json' }) === '/y/h.json')
check('none written yet: none', JSON.stringify(heartbeatAnswer(file, NOW)) === JSON.stringify({ health_at: null, age_s: null }))
check('no file configured: none', heartbeatAnswer(null, NOW).health_at === null)
check('stp-health writes it, its directory too', writeHeartbeat(file, NOW - 600e3) === true && !fs.existsSync(file + '.tmp'))
check('read back: the time and its age', JSON.stringify(heartbeatAnswer(file, NOW)) === JSON.stringify({ health_at: '2026-12-09T11:50:00.000Z', age_s: 600 }), JSON.stringify(heartbeatAnswer(file, NOW)))
check('a clock behind the file is age 0, never negative', heartbeatAnswer(file, NOW - 3600e3).age_s === 0)
fs.writeFileSync(file, '{"at":')
check('half a file or garbage: none', heartbeatAnswer(file, NOW).health_at === null)
fs.writeFileSync(file, JSON.stringify({ at: 'yesterday' }))
check('a time that does not read: none', heartbeatAnswer(file, NOW).health_at === null)
fs.writeFileSync(file, JSON.stringify({ at: '2026-12-09T11:00:00Z', pad: 'x'.repeat(HEARTBEAT_MAX_BYTES) }))
check('a file larger than a heartbeat is not read', heartbeatAnswer(file, NOW).health_at === null)
fs.writeFileSync(file, JSON.stringify({ at: '2026-12-09T11:00:00Z', secret: 'k' }))
check('only the time leaves: another field in the file is not served', JSON.stringify(heartbeatAnswer(file, NOW)) === JSON.stringify({ health_at: '2026-12-09T11:00:00.000Z', age_s: 3600 }))
check('a heartbeat that cannot be written says false', writeHeartbeat(path.join(file, 'below-a-file', 'x.json'), NOW) === false)

console.log('stp-health writes it once a pass is done')
{
  const src = fs.readFileSync(new URL('../scripts/stocks/health-check.mjs', import.meta.url), 'utf8')
  const main = src.slice(src.indexOf('if (isEntryPoint(import.meta.url))'))
  const at = main.indexOf('writeHeartbeat(heartbeatFile(), Date.now())'), summary = main.indexOf("console.log('[stp-health] ' + JSON.stringify({ bad")
  check('the last thing a pass does, after every check and alert', at > 0 && summary > 0 && at > summary && at > main.indexOf('runDigest('))
  const units = (n) => fs.readFileSync(new URL('../deployment/systemd/' + n, import.meta.url), 'utf8')
  check('stp-health writes it where stp-web reads it', [units('stp-health.service'), units('stp-web.service')].every((u) => /^Environment=STP_HEALTH_HEARTBEAT=\/var\/lib\/stp-alerts\/alive\.json$/m.test(u)))
}

console.log('the route')
{
  writeHeartbeat(file, NOW - 120e3)
  const fetchImpl = async () => ({ ok: false, status: 404, json: async () => ({}) })
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, coIssuers: { enabled: false }, b20: { enabled: false }, exam: { url: null }, healthHeartbeat: file })
  const { port } = await app.start(0, '127.0.0.1')
  const r = await fetch(`http://127.0.0.1:${port}/stocks/api/status/heartbeat`, { headers: { 'x-real-ip': '198.51.100.7' } })
  const body = await r.json()
  check('/api/status/heartbeat answers the time and its age, and nothing else', r.status === 200 && JSON.stringify(body) === JSON.stringify({ health_at: '2026-12-09T11:58:00.000Z', age_s: 120 }), JSON.stringify(body))
  check('...never cached', r.headers.get('cache-control') === 'no-store')
  let all200 = true
  for (let i = 0; i < 80; i++) { const x = await fetch(`http://127.0.0.1:${port}/stocks/api/status/heartbeat`, { headers: { 'x-real-ip': '198.51.100.8' } }); await x.arrayBuffer(); if (x.status !== 200) all200 = false }
  check('...and costs no unit: a monitor is never refused by the free minute', all200)
  await app.stop()
  const none = createStocksWeb({ listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, coIssuers: { enabled: false }, b20: { enabled: false }, exam: { url: null }, healthHeartbeat: null })
  const p2 = (await none.start(0, '127.0.0.1')).port
  const r2 = await fetch(`http://127.0.0.1:${p2}/stocks/api/status/heartbeat`)
  check('a site with no heartbeat file configured answers none, not an error', r2.status === 200 && (await r2.json()).health_at === null)
  await none.stop()
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failures.length) console.log(failures.join('\n'))
process.exit(failed ? 1 : 0)
