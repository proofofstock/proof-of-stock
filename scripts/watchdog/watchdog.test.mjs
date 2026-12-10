// scripts/watchdog/watchdog.test.mjs: the watchdog on the other host (owner, 09.12). Its decision on its own (a site down
// two runs in a row, a heartbeat older than 35 minutes or none, once an hour while it lasts, RESOLVED once), what it
// records only after Telegram took the message, how it asks the site, and one run end to end. No network: every fetch
// here is injected.
//
// Run: node scripts/watchdog/watchdog.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { decide, delivered, observe, sendTelegram, run, SILENT_AFTER_S, DOWN_IN_A_ROW, REPEAT_MS } from './watchdog.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const T0 = Date.parse('2026-12-09T12:00:00Z')
const MIN = 60e3
const UP = (ageS) => ({ siteOk: true, apiOk: true, why: null, ageS })
const DOWN = { siteOk: false, apiOk: false, why: '/ answered 502' }
const keys = (ms) => ms.map((m) => m.key + ':' + m.kind).sort().join()
// A run whose every message was delivered.
const step = (state, obs, now) => { const d = decide(state, obs, now); let s = d.state; for (const m of d.messages) s = delivered(s, m, now); return { state: s, messages: d.messages } }

console.log('the heartbeat')
{
  check('fresh: nothing to say', decide({}, UP(600), T0).messages.length === 0)
  check('exactly the limit is still fresh', decide({}, UP(SILENT_AFTER_S), T0).messages.length === 0)
  const old = decide({}, UP(SILENT_AFTER_S + 60), T0)
  check('older than 35 minutes: "<host> silent N min" at once', keys(old.messages) === 'silent:alert' && /^the production host silent 36 min/.test(old.messages[0].text), old.messages.map((m) => m.text).join())
  const none = decide({}, UP(null), T0)
  check('the site answers with no heartbeat at all: silent too', keys(none.messages) === 'silent:alert' && /no heartbeat/.test(none.messages[0].text))
  check('the host name comes from the options', /^base-x silent/.test(decide({}, UP(4000), T0, { host: 'base-x' }).messages[0].text))
}

console.log('the site')
{
  const one = decide({}, DOWN, T0)
  check('one failed run is not "site down": it can be the network between the hosts', one.messages.length === 0 && one.state.downRuns === 1)
  const two = decide(one.state, DOWN, T0 + 5 * MIN)
  check(`${DOWN_IN_A_ROW} in a row: "site down", with the reason`, keys(two.messages) === 'site:alert' && /^site down: \/ answered 502 \(2 checks in a row/.test(two.messages[0].text), two.messages.map((m) => m.text).join())
  const back = decide(one.state, UP(60), T0 + 5 * MIN)
  check('a run that answers starts the count again, and a down never told is not resolved', back.state.downRuns === 0 && back.messages.length === 0 && !back.state.conds.site)
  check('one, up, one: still not two in a row', decide(decide(back.state, DOWN, T0).state, UP(60), T0).messages.length === 0 && decide(back.state, DOWN, T0).messages.length === 0)
  // While the site is down the heartbeat is not known: an old silent is neither told again nor resolved.
  let s = step({}, UP(4000), T0).state
  s = step(s, DOWN, T0 + 5 * MIN).state
  const d = decide(s, DOWN, T0 + 10 * MIN)
  const half = decide(s, { siteOk: false, apiOk: true, why: '/ answered 502', ageS: 60 }, T0 + 10 * MIN)
  check('...even when the heartbeat route alone answered fresh: the page is down, so it is not a clear', !half.messages.some((m) => m.key === 'silent') && half.state.conds.silent)
  check('while the site is down, the heartbeat is neither raised nor cleared', keys(d.messages) === 'site:alert' && d.state.conds.silent && Number.isFinite(d.state.conds.silent.sentAt))
}

console.log('once an hour, then RESOLVED')
{
  let r = step({}, UP(3000), T0)
  check('first: told', keys(r.messages) === 'silent:alert')
  r = step(r.state, UP(3300), T0 + 5 * MIN)
  check('5 minutes later: quiet', r.messages.length === 0)
  r = step(r.state, UP(5000), T0 + REPEAT_MS - MIN)
  check('just under an hour: quiet', r.messages.length === 0)
  r = step(r.state, UP(6000), T0 + REPEAT_MS)
  check('an hour after the last one: told again', keys(r.messages) === 'silent:alert' && /silent 100 min/.test(r.messages[0].text), r.messages.map((m) => m.text).join())
  r = step(r.state, UP(120), T0 + REPEAT_MS + 5 * MIN)
  check('fresh again: RESOLVED once, with how long it lasted', keys(r.messages) === 'silent:resolved' && /after 65 min/.test(r.messages[0].text), r.messages.map((m) => m.text).join())
  check('...and the condition is gone', !r.state.conds.silent)
  r = step(r.state, UP(120), T0 + REPEAT_MS + 10 * MIN)
  check('...and nothing after it', r.messages.length === 0)
  // A heartbeat that is late once and fresh before anyone was told is not news.
  const quiet = decide({ conds: { silent: { since: T0 } } }, UP(60), T0)
  check('a condition never told clears without a RESOLVED', quiet.messages.length === 0 && !quiet.state.conds.silent)
}

console.log('only what Telegram took is recorded')
{
  const a = decide({}, UP(3000), T0)
  // Not delivered: the state as decide left it.
  const b = decide(a.state, UP(3300), T0 + 5 * MIN)
  check('an alert that was not delivered is sent again on the next run', keys(b.messages) === 'silent:alert')
  check('...keeping the time it started', b.state.conds.silent.since === T0)
  const told = step({}, UP(3000), T0).state
  const res = decide(told, UP(60), T0 + 5 * MIN)
  const again = decide(res.state, UP(60), T0 + 10 * MIN)
  check('a RESOLVED that was not delivered is sent again', keys(res.messages) === 'silent:resolved' && keys(again.messages) === 'silent:resolved')
  check('a state file that is garbage is a first run', decide('nonsense', UP(60), T0).messages.length === 0 && decide(null, DOWN, T0).state.downRuns === 1)
}

console.log('asking the site')
{
  const answer = (status, body) => ({ status, json: async () => { if (body === undefined) throw new SyntaxError('not json'); return body }, arrayBuffer: async () => new ArrayBuffer(0) })
  const fake = (page, beat) => async (url) => {
    const u = String(url)
    const r = u.endsWith('/api/status/heartbeat') ? beat : page
    if (r instanceof Error) throw r
    return r
  }
  const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' })
  let o = await observe('https://example.test/', { fetchImpl: fake(answer(200), answer(200, { health_at: '2026-12-09T11:50:00.000Z', age_s: 600 })) })
  check('both 200 and a heartbeat: up, with its age', o.siteOk && o.apiOk && o.ageS === 600 && o.why === null, JSON.stringify(o))
  o = await observe('https://example.test', { fetchImpl: fake(answer(200), answer(200, { health_at: null, age_s: null })) })
  check('a heartbeat route with none: up, age null', o.siteOk && o.apiOk && o.ageS === null)
  o = await observe('https://example.test', { fetchImpl: fake(answer(502), answer(200, { age_s: 1 })) })
  check('the page 502: down, and the reason names it', !o.siteOk && o.why === '/ answered 502')
  o = await observe('https://example.test', { fetchImpl: fake(answer(200), answer(404)) })
  check('the heartbeat route 404 (a release without it): down', o.siteOk && !o.apiOk && o.why === '/api/status/heartbeat answered 404')
  o = await observe('https://example.test', { fetchImpl: fake(answer(200), answer(200, undefined)) })
  check('a 200 that is not JSON (an error page in front of the site): down', !o.apiOk && /not the heartbeat/.test(o.why))
  o = await observe('https://example.test', { fetchImpl: fake(answer(200), answer(200, { hello: 1 })) })
  check('JSON that is not the heartbeat: down', !o.apiOk)
  o = await observe('https://example.test', { fetchImpl: fake(timeout, answer(200, { age_s: 5 })) })
  check('a timeout: down, said as one', !o.siteOk && o.why === '/ timed out')
  o = await observe('https://example.test', { fetchImpl: fake(new TypeError('fetch failed'), answer(200, { age_s: 5 })) })
  check('a network error: down, by its name only', !o.siteOk && o.why === '/ unreachable (TypeError)')
  let asked = []
  await observe('https://example.test/', { fetchImpl: async (u, opt) => { asked.push([String(u), opt.redirect, Boolean(opt.signal)]); return answer(200, { age_s: 1 }) } })
  check('asks exactly the page and the heartbeat, with a timeout, following no redirect', asked.map((a) => a[0]).sort().join() === 'https://example.test/,https://example.test/api/status/heartbeat' && asked.every((a) => a[1] === 'manual' && a[2]), JSON.stringify(asked))
}

console.log('telegram')
{
  const TOKEN = '123456:SECRET-token-value'
  const env = { STP_ALERT_TELEGRAM_TOKEN: TOKEN, STP_ALERT_TELEGRAM_CHAT: '42' }
  const logs = []
  const log = (m) => logs.push(m)
  const sleep = async () => {}
  let n = 0
  let ok = await sendTelegram('hi', { env, log, sleep, fetchImpl: async () => { n++; return { status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) } } })
  check('a 200 with ok: delivered, at the first try', ok === true && n === 1)
  n = 0
  ok = await sendTelegram('hi', { env, log, sleep, fetchImpl: async () => { n++; if (n < 3) throw new TypeError('fetch failed'); return { status: 200, json: async () => ({ ok: true }) } } })
  check('a network error is tried again, up to three times', ok === true && n === 3)
  n = 0
  ok = await sendTelegram('hi', { env, log, sleep, fetchImpl: async () => { n++; return { status: 500, json: async () => ({ ok: false }) } } })
  check('three non-2xx answers: not delivered', ok === false && n === 3)
  ok = await sendTelegram('hi', { env, log, sleep, fetchImpl: async () => ({ status: 200, json: async () => ({ ok: false }) }) })
  check('a 200 that says ok: false is not delivered', ok === false)
  check('the token is in no log line', logs.length > 0 && !logs.some((l) => l.includes(TOKEN) || l.includes('SECRET')), logs.join(' | '))
  const quiet = []
  ok = await sendTelegram('hi', { env: {}, log: (m) => quiet.push(m), fetchImpl: async () => { throw new Error('must not be asked') } })
  check('no bot configured: the journal only, taken as said', ok === true && quiet.length === 1 && quiet[0].includes('hi'))
}

console.log('a run, end to end')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-watchdog-'))
  const file = path.join(tmp, 'state.json')
  const env = { STP_ALERT_TELEGRAM_TOKEN: 't', STP_ALERT_TELEGRAM_CHAT: '1', WATCHDOG_SITE: 'https://example.test', WATCHDOG_STATE: file }
  let site = 502, tgUp = true
  const sent = []
  const fetchImpl = async (url, opt) => {
    const u = String(url)
    if (u.startsWith('https://api.telegram.org/')) { if (!tgUp) throw new TypeError('fetch failed'); sent.push(JSON.parse(opt.body).text); return { status: 200, json: async () => ({ ok: true, result: { message_id: sent.length } }) } }
    if (u.endsWith('/api/status/heartbeat')) return { status: site, json: async () => ({ health_at: null, age_s: 60 }), arrayBuffer: async () => new ArrayBuffer(0) }
    return { status: site, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) }
  }
  let t = T0
  const go = () => run({ env, fetchImpl, now: () => t, sleep: async () => {}, log: () => {} })
  let r = await go()
  check('run 1, the site 502: nothing sent yet, the count kept on disk', r.ok && sent.length === 0 && JSON.parse(fs.readFileSync(file, 'utf8')).downRuns === 1)
  t += 5 * MIN; tgUp = false
  r = await go()
  check('run 2, Telegram down: not delivered, and the run says so (exit 1)', !r.ok && r.failed.join() === 'site:alert' && sent.length === 0)
  t += 5 * MIN; tgUp = true
  r = await go()
  check('run 3: the alert goes out now, prefixed so it is known for the watchdog', r.ok && sent.length === 1 && /^🔴 Proof of Stock watchdog: ALERT site down/.test(sent[0]), sent.join(' | '))
  t += 5 * MIN
  r = await go()
  check('run 4, still down: quiet within the hour', r.ok && sent.length === 1)
  t += 5 * MIN; site = 200
  r = await go()
  check('run 5, back: one RESOLVED', r.ok && sent.length === 2 && /^🟢 Proof of Stock watchdog: RESOLVED site answers again after 15 min/.test(sent[1]), sent.join(' | '))
  check('...and the state on disk is clean', JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))) === JSON.stringify({ downRuns: 0, conds: {} }))
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('one file, node built-ins only: the other host gets no release')
{
  const src = fs.readFileSync(new URL('./watchdog.mjs', import.meta.url), 'utf8')
  const imports = [...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1])
  check('every import is node:*', imports.length > 0 && imports.every((m) => m.startsWith('node:')), imports.join())
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failures.length) console.log(failures.join('\n'))
process.exit(failed ? 1 : 0)
