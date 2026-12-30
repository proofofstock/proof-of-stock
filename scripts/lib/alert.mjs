// scripts/lib/alert.mjs: tell the owner when something is wrong, in a Telegram message. Until now an ALARM went to the
// journal only, where nobody reads it (owner, 12.11).
//
// Configuration (on the host: written by the owner, root 0600, never in git):
//   the bot's token, from @BotFather: the systemd credential `alert-telegram-token` (LoadCredential= from
//                               /etc/pos/alert-telegram-token in a host-only drop-in, deployment/ALERTS.md; read at
//                               $CREDENTIALS_DIRECTORY), so it is in no process environment (security audit, 08.12).
//                               Without the drop-in, STP_ALERT_TELEGRAM_TOKEN from the environment (/etc/pos/alert.env).
//   STP_ALERT_TELEGRAM_CHAT     the owner's chat id (the bot must have been sent /start once)
//   STP_ALERT_STATE             where the last-sent times are kept (default /var/lib/stp-alerts/state.json)
// Without a token and a chat the alert goes to stderr only, and nothing fails.
//
// ⚠ NEVER THROWS, NEVER BLOCKS LONG. An alert that cannot be sent is written to stderr; the job that raised it goes on.
// ⚠ NO SPAM (owner, 10.12: the same look-alike alert came every hour for nine hours). A condition is sent once when it
//   starts (ALERT), reminded once per `everyMs` while it lasts (STILL, default every 6 hours), and sent once as RESOLVED
//   when it clears. The key names the problem, never its age: "8 h old" and "9 h old" are the same alert. Each message
//   starts with its level's emoji (scripts/lib/severity.mjs). The token is never logged.
// ⚠ A PROBLEM THAT GROWS is said again (27.12): a caller may name its `parts`, and one not told before under the open alert is
//   an ALERT at once, once. A part that is gone, or back again, says nothing, and the end is one RESOLVED for all of them.
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { emojiOf, levelOf } from './severity.mjs'

const DEFAULT_STATE = '/var/lib/stp-alerts/state.json'
export const ALERT_TOKEN_CREDENTIAL = 'alert-telegram-token'

/** The bot token: the systemd credential if the unit was handed a non-empty one, else the environment's (the old way,
 *  kept so the units start before the owner has written the credential file). Never logged. */
export function alertToken (env = process.env) {
  if (env.CREDENTIALS_DIRECTORY) {
    try {
      const t = fs.readFileSync(path.join(env.CREDENTIALS_DIRECTORY, ALERT_TOKEN_CREDENTIAL), 'utf8').trim()
      if (t) return t
    } catch (_) { /* no such credential: the environment's, below */ }
  }
  return env.STP_ALERT_TELEGRAM_TOKEN || ''
}
/** How often an ongoing problem is said again while it lasts. */
export const REMIND_MS = 6 * 3600e3
const utc = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

function readState (file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { return {} } }
function writeState (file, s) {
  // A temporary file of this writer's own: two writers never share one. On Windows a rename over a file another
  // process has open fails for a moment (EPERM, EBUSY): tried again briefly rather than lost.
  let tmp = null
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 })
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); tmp = null; return true } catch (e) {
        if (i >= 50 || !e || !BUSY.has(e.code)) throw e
        const until = Date.now() + 5 + Math.floor(Math.random() * 10); while (Date.now() < until) { /* a few ms, under the lock */ }
      }
    }
  } catch (_) { return false } finally { if (tmp) { try { fs.unlinkSync(tmp) } catch (_) {} } }
}
// What another process holding the lock file (or deleting it, on Windows) looks like to openSync(lock, 'wx').
const BUSY = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY'])
/** A lock older than this is taken as left by a process that died. */
export const LOCK_STALE_MS = 30_000
/**
 * How long a writer waits for the lock. Past it the record is SKIPPED, never written without the lock, and a warning is
 * logged (pre-merge audit, 08.12: a writer that wrote anyway lost another's entry). The alert itself is never held back:
 * only its throttle record is, so at worst it is said again next run.
 */
export const LOCK_WAIT_MS = 5_000
/**
 * `fn()` with `<file>.lock` held: a file created exclusively (O_EXCL), the same on every host process, so stp-health and
 * the systemd failure notifier never interleave a read-modify-write of the shared state. A lock older than
 * LOCK_STALE_MS is broken, by renaming it aside (one rename wins), never by a stat then an unlink, which let two writers
 * break it and both take a new one; a lock renamed aside that turns out fresh is put back. The lock file holds its
 * writer's token, and a writer removes only a lock with its own token (pre-merge audit, 08.12). Returns fn's result, or LOCK_SKIPPED when the lock could not be had within waitMs: then fn
 * is not run at all, and that is logged.
 */
export const LOCK_SKIPPED = Symbol('lock skipped')
export async function withStateLock (file, fn, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), waitMs = LOCK_WAIT_MS, log = (m) => process.stderr.write(m + '\n') } = {}) {
  const lock = file + '.lock'
  try { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }) } catch (_) {}
  const start = Date.now()
  const token = `${process.pid}.${crypto.randomBytes(8).toString('hex')}`
  let held = false
  while (!held) {
    try { const fd = fs.openSync(lock, 'wx', 0o600); try { fs.writeSync(fd, token) } finally { fs.closeSync(fd) } held = true } catch (e) {
      const code = e && e.code
      if (!BUSY.has(code)) { log(`[alert] WARN the state lock ${lock} cannot be made (${code || 'error'}): the record is skipped`); return LOCK_SKIPPED }
      try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS && breakStale(lock)) continue } catch (_) { /* gone, or going: try again */ }
      if (Date.now() - start > waitMs) { log(`[alert] WARN the state lock ${lock} was held for more than ${waitMs} ms: the record is skipped, not written without it`); return LOCK_SKIPPED }
      await sleep(5 + Math.floor(Math.random() * 15))
    }
  }
  try { return fn() } finally { try { if (fs.readFileSync(lock, 'utf8') === token) fs.unlinkSync(lock) } catch (_) {} }
}
/** Move a stale lock aside; true when it was stale and is gone. A fresh lock caught in the move is put back. */
function breakStale (lock) {
  const aside = `${lock}.stale.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  try { fs.renameSync(lock, aside) } catch (_) { return false } // another writer moved or released it first
  let stale = false
  try { stale = Date.now() - fs.statSync(aside).mtimeMs > LOCK_STALE_MS } catch (_) { stale = false }
  // Between our stat and our rename the stale lock was broken by another writer, who took a new one: give it back.
  if (!stale) { try { fs.linkSync(aside, lock) } catch (_) { /* a newer lock is already there */ } }
  try { fs.unlinkSync(aside) } catch (_) {}
  return stale
}

/**
 * @param {object} a
 * @param {string} a.key       what the alert is about, stable across runs (e.g. "registry:base"); never holds an age
 * @param {string} a.text      one or two plain sentences for the owner
 * @param {boolean} [a.ok]     true: the condition has cleared (sent once if an alert for `key` was sent before)
 * @param {readonly string[]} [a.parts]  what the problem consists of now, each by a name that stays the same; none: it never grows
 * @returns {Promise<'sent'|'suppressed'|'logged'|'failed'|'none'>}
 *
 * The state keeps, per key: `at` (the last message), `since` (when this problem started), `resolved` and the `parts` told. An entry not
 * reminded for more than two reminder periods (the unit that raised it went quiet, or nothing called) starts afresh.
 */
export async function alert ({ key, text, ok = false, parts: given = [] }, { env = process.env, fetchImpl = globalThis.fetch, now = Date.now, everyMs = REMIND_MS, log = (m) => process.stderr.write(m + '\n') } = {}) {
  const file = env.STP_ALERT_STATE || DEFAULT_STATE
  const parts = Array.isArray(given) ? given : [] // never throws, whatever a caller hands over
  const state = readState(file)
  const last = state[key]
  const t = now()
  // Unit jobs may alternate failure and success on every timer tick. Keep the last actual failure notification
  // through recovery: one ALERT/RESOLVED pair per reminder window, with intervening transitions in the journal.
  const unit = key.startsWith('unit:')
  const alertAt = Number.isFinite(last?.alertAt) ? last.alertAt : Number.isFinite(last?.since) ? last.since : last?.at
  const quietFailure = unit && !ok && (last?.resolved || last?.silent) && Number.isFinite(alertAt) && t - alertAt < everyMs
  const quietRecovery = unit && ok && last?.silent === true
  let kind = ok ? 'RESOLVED' : 'ALERT', since = t, told = []
  if (ok) {
    if (!last || last.resolved) return 'none'
  } else if (last && !last.resolved && !last.silent && Number.isFinite(last.at)) {
    const known = Array.isArray(last.parts) ? last.parts : [], grown = parts.some((p) => !known.includes(p))
    if (!grown && t - last.at < everyMs) return 'suppressed'
    if (t - last.at <= 2 * everyMs) { if (!grown) kind = 'STILL'; since = Number.isFinite(last.since) ? last.since : last.at; told = known }
  }
  if (!levelOf(key)) log(`[alert] WARN ${key} has no level in scripts/lib/severity.mjs: sent as medium`)
  // The throttle and the resolution are recorded only once the message is out (or, with no bot, once it is in the
  // journal): an alert that failed to reach Telegram is tried again next run, never taken as said.
  // Read again under the lock and change this key only: another writer's newer entry for another key (or this one) is
  // never overwritten with a stale copy.
  const record = () => withStateLock(file, () => {
    const fresh = readState(file)
    fresh[key] = { ...(ok ? { at: t, resolved: true } : { at: t, since, resolved: false, ...(parts.length ? { parts: [...new Set([...told, ...parts])] } : {}) }),
      ...(unit ? { alertAt: ok || quietFailure ? alertAt : t, silent: Boolean(quietFailure) } : {}) }
    writeState(file, fresh)
  }, { log })
  if (quietFailure || quietRecovery) {
    log(`[alert] ${key}: ${ok ? 'recovered' : 'failed again'} inside the unit reminder window; journal only`)
    await record()
    return 'suppressed'
  }
  const body = (kind === 'STILL' ? `STILL (since ${utc(since)}) ` : kind + ' ') + text
  const line = `${emojiOf(key, { ok })} Proof of Stock: ${body}`
  const token = alertToken(env), chat = env.STP_ALERT_TELEGRAM_CHAT
  if (!token || !chat || typeof fetchImpl !== 'function') { log(`[alert] ${key}: ${line}`); await record(); return 'logged' }
  const r = await sendTelegram(line, { env, fetchImpl })
  if (r.ok) { await record(); return 'sent' }
  log(`[alert] ${key}: telegram ${r.why}${r.retryAfterS ? ' (retry after ' + r.retryAfterS + ' s)' : ''}; ${body}`)
  return 'failed'
}

/**
 * One Telegram message: { ok, messageId, retryAfterS, why }. Delivered only on HTTP 200 with `ok: true` and a
 * message_id in the answer; a 429 carries Telegram's retry_after. Never throws; the token is never in `why`.
 */
export async function sendTelegram (text, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  const token = alertToken(env), chat = env.STP_ALERT_TELEGRAM_CHAT
  if (!token || !chat || typeof fetchImpl !== 'function') return { ok: false, why: 'not_configured' }
  let r
  try {
    r = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) { return { ok: false, why: 'unreachable (' + String(e && e.name || 'error') + ')' } }
  let j = null
  try { j = await r.json() } catch (_) { /* no body */ }
  const retry = j && j.parameters && Number.isFinite(Number(j.parameters.retry_after)) ? Number(j.parameters.retry_after) : null
  if (r.status === 200 && j && j.ok === true && j.result && Number.isInteger(j.result.message_id)) return { ok: true, messageId: j.result.message_id }
  return { ok: false, why: 'answered ' + r.status + (j && j.ok === false ? ' not ok' : ''), retryAfterS: r.status === 429 ? retry : null }
}
