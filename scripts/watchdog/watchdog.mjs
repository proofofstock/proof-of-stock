// scripts/watchdog/watchdog.mjs: the watchdog on the other host (owner, 09.12: "shout in Telegram as soon as something
// breaks"). Everything else that alerts runs on the production host, so a host that is down, frozen or cut off says
// nothing. This runs on the second server every 5 minutes (deployment/systemd/watchdog-pos.timer) and asks the
// site from outside, as a stranger would:
//
//   - GET <site>/ and GET <site>/api/status/heartbeat answer 200 within WATCHDOG_TIMEOUT_MS. Two runs in a row that
//     fail either one: "site down".
//   - the heartbeat (apps/health-heartbeat.mjs: when stp-health last finished a pass on the production host) is younger
//     than SILENT_AFTER_S. Older, or none: "<host> silent N min". Asked only while the site answers.
//
// Each alert is sent at most once an hour while it lasts, and once as RESOLVED when it clears. The throttle and the
// resolution are recorded only once Telegram took the message, so an alert that was not delivered is tried again on the
// next run, and a failed delivery makes the run exit 1 (systemctl --failed shows it on this host).
//
// ⚠ ONE FILE, NODE BUILT-INS ONLY. The second host gets no release: this file is copied there by itself
//   (deployment/ALERTS.md, "The watchdog on the other host"), so it imports nothing from this repository.
// ⚠ The bot token comes from the environment systemd builds from a root 0600 file; it is never logged, never in an error.
//
// Environment:
//   STP_ALERT_TELEGRAM_TOKEN, STP_ALERT_TELEGRAM_CHAT   the bot and the chat (without both: the journal only)
//   WATCHDOG_SITE         default https://proofofstock.com
//   WATCHDOG_HOST_NAME    the production host's name in the messages, default "the production host"
//   WATCHDOG_STATE        default /var/lib/pos-watchdog/state.json (StateDirectory=pos-watchdog)
//
// Usage: node watchdog.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The heartbeat is old past this: stp-health runs every 15 minutes, so two missed passes and a margin. */
export const SILENT_AFTER_S = 35 * 60
/** Runs in a row the site must fail before "site down": one can be the network between the two hosts. */
export const DOWN_IN_A_ROW = 2
/** The same alert at most once in this long while it lasts. */
export const REPEAT_MS = 3600e3
export const WATCHDOG_TIMEOUT_MS = 15_000
/** Telegram is tried this many times a message before the run gives up on it (and exits 1). */
export const SEND_TRIES = 3

/** The level emoji of each message (owner, 10.12). A copy of the watchdog:* rows of scripts/lib/severity.mjs, since this
 *  file imports nothing; scripts/lib/severity.test.mjs holds the two equal. */
export const WATCHDOG_EMOJI = Object.freeze({ site: '🔴', silent: '🟡', resolved: '🟢' })
export const watchdogEmoji = (m) => m.kind === 'resolved' ? WATCHDOG_EMOJI.resolved : (WATCHDOG_EMOJI[m.key] || '🟡')
const minutes = (ms) => Math.max(1, Math.round(ms / 60e3))
const utc = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

/**
 * One run's decision, pure. `obs`: { siteOk, apiOk, why, ageS } where ageS is the heartbeat's age in seconds, null when
 * the site answered with no heartbeat, undefined when it was not asked. Returns the next state and the messages to send:
 * [{ key, kind: 'alert' | 'resolved', text }]. The state only records what was delivered through delivered() below.
 * state: { downRuns, conds: { [key]: { since, sentAt } } }
 */
export function decide (state, obs, now, { host = 'the production host', silentAfterS = SILENT_AFTER_S, downInARow = DOWN_IN_A_ROW, repeatMs = REPEAT_MS } = {}) {
  const prev = state && typeof state === 'object' ? state : {}
  const conds = { ...(prev.conds && typeof prev.conds === 'object' ? prev.conds : {}) }
  const up = Boolean(obs.siteOk && obs.apiOk)
  const downRuns = up ? 0 : (Number.isInteger(prev.downRuns) ? prev.downRuns : 0) + 1
  // Each condition: true (bad), false (good) or null (not known this run: neither raised nor cleared).
  const now_ = {}
  now_.site = up ? false : downRuns >= downInARow ? true : null
  if (!up) now_.silent = null
  else if (obs.ageS === null) now_.silent = true
  else if (Number.isFinite(obs.ageS)) now_.silent = obs.ageS > silentAfterS
  else now_.silent = null
  const out = []
  for (const [key, bad] of Object.entries(now_)) {
    const c = conds[key]
    if (bad === true) {
      const since = c && Number.isFinite(c.since) ? c.since : now
      conds[key] = { ...(c || {}), since }
      const due = !c || !Number.isFinite(c.sentAt) || now - c.sentAt >= repeatMs
      if (due) out.push({ key, kind: 'alert', text: alertText(key, { obs, host, since, downRuns, now }) })
    } else if (bad === false && c) {
      // Told before: RESOLVED, and the entry goes once that is delivered. Never told (it cleared in time): just gone.
      if (Number.isFinite(c.sentAt)) out.push({ key, kind: 'resolved', text: resolvedText(key, { host, since: c.since, now, obs }) })
      else delete conds[key]
    }
  }
  return { state: { downRuns, conds }, messages: out }
}

/** The state after `m` was delivered: an alert's time is recorded, a resolution removes its condition. */
export function delivered (state, m, now) {
  const conds = { ...state.conds }
  if (m.kind === 'resolved') delete conds[m.key]
  else conds[m.key] = { ...(conds[m.key] || { since: now }), sentAt: now }
  return { ...state, conds }
}

function alertText (key, { obs, host, since, downRuns, now }) {
  if (key === 'site') return `site down: ${obs.why || 'no answer'} (${downRuns} checks in a row from the other host, since ${utc(since)}).`
  return obs.ageS === null
    ? `${host} silent: the site answers but has no heartbeat from stp-health at all. Look at stp-health on ${host}: systemctl list-timers stp-health.timer; journalctl -u stp-health -n 30.`
    : `${host} silent ${minutes(obs.ageS * 1000)} min: stp-health has not finished a pass since then (it runs every 15 minutes), while the site still answers. Look at ${host}: systemctl list-timers stp-health.timer; journalctl -u stp-health -n 30.`
}
function resolvedText (key, { host, since, now, obs }) {
  const lasted = Number.isFinite(since) ? ` after ${minutes(now - since)} min` : ''
  return key === 'site' ? `site answers again${lasted}.` : `${host} heartbeat fresh again${lasted} (${Number.isFinite(obs.ageS) ? minutes(obs.ageS * 1000) + ' min old' : 'fresh'}).`
}

/** Ask the site: { siteOk, apiOk, why, ageS }. Never throws. */
export async function observe (site, { fetchImpl = fetch, timeoutMs = WATCHDOG_TIMEOUT_MS } = {}) {
  const base = String(site).replace(/\/+$/, '')
  const get = async (p) => {
    try {
      const r = await fetchImpl(base + p, { headers: { 'user-agent': 'proofofstock-watchdog' }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
      let body = null
      if (r.status === 200 && p !== '/') { try { body = await r.json() } catch (_) { body = undefined } } else { try { await r.arrayBuffer() } catch (_) {} }
      return { status: r.status, body }
    } catch (e) { return { status: null, error: String(e && e.name || 'error') } }
  }
  const [page, beat] = await Promise.all([get('/'), get('/api/status/heartbeat')])
  const siteOk = page.status === 200
  const hbShape = beat.status === 200 && beat.body && typeof beat.body === 'object' && 'age_s' in beat.body
  const apiOk = Boolean(hbShape)
  const said = (name, r) => r.status === null ? `${name} ${r.error === 'TimeoutError' ? 'timed out' : 'unreachable (' + r.error + ')'}` : r.status !== 200 ? `${name} answered ${r.status}` : 'an answer that is not the heartbeat'
  const why = !siteOk ? said('/', page) : !apiOk ? said('/api/status/heartbeat', beat) : null
  let ageS
  if (apiOk) ageS = Number.isFinite(beat.body.age_s) && beat.body.age_s >= 0 ? beat.body.age_s : null
  return { siteOk, apiOk, why, ageS }
}

/** One Telegram message, tried up to SEND_TRIES times: true when Telegram took it. The token is in no log line. */
export async function sendTelegram (text, { env = process.env, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), tries = SEND_TRIES, log = (m) => console.log(m) } = {}) {
  const token = env.STP_ALERT_TELEGRAM_TOKEN, chat = env.STP_ALERT_TELEGRAM_CHAT
  if (!token || !chat) { log('[watchdog] no bot configured: ' + text); return true }
  for (let i = 1; i <= tries; i++) {
    let why
    try {
      const r = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(10_000) })
      let j = null
      try { j = await r.json() } catch (_) {}
      if (r.status === 200 && j && j.ok === true) return true
      why = 'answered ' + r.status
      const retry = j && j.parameters && Number(j.parameters.retry_after)
      if (r.status === 429 && Number.isFinite(retry) && retry <= 30 && i < tries) { await sleep(retry * 1000); continue }
    } catch (e) { why = 'unreachable (' + String(e && e.name || 'error') + ')' }
    log(`[watchdog] telegram try ${i} of ${tries}: ${why}`)
    if (i < tries) await sleep(2000 * i)
  }
  return false
}

export function readState (file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' ? j : {} } catch (_) { return {} } }
export function writeState (file, s) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(s), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); return true } catch (_) { return false }
}

/** One run: observe, decide, send, record what was delivered. Returns { ok, obs, sent, failed }. */
export async function run ({ env = process.env, fetchImpl = fetch, now = () => Date.now(), sleep, log = (m) => console.log(m) } = {}) {
  const site = env.WATCHDOG_SITE || 'https://proofofstock.com'
  const host = env.WATCHDOG_HOST_NAME || 'the production host'
  const file = env.WATCHDOG_STATE || '/var/lib/pos-watchdog/state.json'
  const obs = await observe(site, { fetchImpl })
  const t = now()
  let { state, messages } = decide(readState(file), obs, t, { host })
  const sent = [], failed = []
  for (const m of messages) {
    const ok = await sendTelegram(`${watchdogEmoji(m)} Proof of Stock watchdog: ${m.kind === 'resolved' ? 'RESOLVED' : 'ALERT'} ${m.text}`, { env, fetchImpl, log, ...(sleep ? { sleep } : {}) })
    if (ok) { state = delivered(state, m, t); sent.push(m.key + ':' + m.kind) } else failed.push(m.key + ':' + m.kind)
  }
  const kept = writeState(file, state)
  log('[watchdog] ' + JSON.stringify({ site: obs.siteOk, api: obs.apiOk, heartbeat_age_s: obs.ageS ?? null, why: obs.why, sent, failed, state_kept: kept }))
  return { ok: failed.length === 0 && kept, obs, sent, failed }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await run()
  process.exit(r.ok ? 0 : 1)
}
