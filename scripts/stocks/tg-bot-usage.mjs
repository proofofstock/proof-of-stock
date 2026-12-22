#!/usr/bin/env node
// scripts/stocks/tg-bot-usage.mjs: how much the Telegram bot is used, with no personal data (owner, 08.12: "how many
// people use the bot" had no answer: the bot kept no record, and its loopback calls are not counted by the site).
//
// The bot (tg-bot.mjs) calls record(chatId, kind) for every message it answers; this keeps, per UTC day:
//   - the number of messages answered, split by kind: address, ticker (a ticker or a name search), check (/check),
//     start (/start), help (/help), other (anything else it could not read), paced (refused: too many a minute);
//   - the set of chats seen that day, each as a keyed hash of its id, so that "distinct chats" can be counted for a day
//     and over 30 days. The sets are dropped after 30 days; the day's counts (and its distinct-chat number) are kept for
//     400.
//
// ⚠ NEVER THE CHAT ID, NEVER THE TEXT, NEVER A NAME. A chat is stored only as HMAC-SHA256(salt, id), cut to 16 hex
//   characters. The salt is 32 random bytes made on first use, kept beside the counts in the bot's own state directory
//   (/var/lib/stp-tg-bot, 0700, the bot's user only) in a 0600 file, and never leaves it: without it a hash cannot be
//   tested against a guessed id. The text of a message is never passed in here at all: the bot classifies it first.
//
// The owner sees them on /stats (owner, 08.12). The bot also writes a summary with aggregates only (no hash, no id) to
// STP_TG_USAGE_SUMMARY, in a directory of its own (/var/lib/stp-tg-bot-stats) that the site reads; the site's unit
// cannot see /var/lib/stp-tg-bot at all (InaccessiblePaths), so the salt and the hashed sets stay the bot's alone.
// The same numbers on the host, as the bot's user:
//   sudo -u pos node /opt/stp/current/scripts/stocks/tg-bot-usage.mjs [--days=14] [--json]
// The state directory is STP_TG_STATE's folder (default /var/lib/stp-tg-bot). The output is aggregates only.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const KINDS = ['address', 'ticker', 'check', 'start', 'help', 'other', 'paced']
export const SET_DAYS = 30
export const KEEP_DAYS = 400
export const USAGE_FILE = 'usage.json'
export const SALT_FILE = 'usage-salt'
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const HASH_RE = /^[0-9a-f]{16}$/
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
const dayMinus = (day, n) => dayOf(Date.parse(day + 'T00:00:00Z') - n * 86400e3)

/** Write a file readable by its owner only, atomically (a crash leaves the old one, never half a file). */
function writePrivate (file, data, mode = 0o600) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, data, { mode })
  try { fs.chmodSync(tmp, mode) } catch (_) { /* not on every filesystem */ }
  fs.renameSync(tmp, file)
}
// The counts-only summary is read by the site, which runs as its own user, stp-web (deployment/WEB-USER.md). Its
// directory is the bot's with stp-web's group and the setgid bit (2750), so the file takes that group; 0640 lets the
// site read it and nobody write it but the bot. The salt and the hashed chats stay 0600, in a directory the site cannot see.
export const SUMMARY_MODE = 0o640

/** The install's secret salt: read, or made once (0600). */
export function loadSalt (dir) {
  const f = path.join(dir, SALT_FILE)
  try { const s = fs.readFileSync(f, 'utf8').trim(); if (/^[0-9a-f]{64}$/.test(s)) return s } catch (_) { /* first use */ }
  const s = crypto.randomBytes(32).toString('hex')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  writePrivate(f, s + '\n')
  return s
}

/** A chat id as the only form that is ever stored: 16 hex characters of HMAC-SHA256 with the install's salt. */
export const chatHash = (salt, chatId) => crypto.createHmac('sha256', salt).update(String(chatId)).digest('hex').slice(0, 16)

/** What a message was, from its text, as one of KINDS. The text itself goes no further than this function. */
export function kindOf (text, { addressRe = /^0x[0-9a-fA-F]{40}$/ } = {}) {
  const q = String(text || '').trim()
  if (/^\/start\b/i.test(q)) return 'start'
  if (/^\/help\b/i.test(q)) return 'help'
  if (/^\/check(@\w+)?(\s|$)/i.test(q)) return 'check'
  if (addressRe.test(q)) return 'address'
  if (/^[A-Za-z0-9\u0410-\u044f\u0401\u0451.\-$? ]{1,40}$/.test(q)) return 'ticker'
  return 'other'
}

/** Only what the file is allowed to hold: day keys, the fixed kinds as counts, 16-hex hashes. Anything else is dropped. */
function clean (raw) {
  const days = {}
  for (const [d, v] of Object.entries((raw && raw.days) || {})) {
    if (!DAY_RE.test(d) || !v || typeof v !== 'object') continue
    const n = {}
    for (const k of KINDS) n[k] = Number.isInteger(v[k]) && v[k] > 0 ? v[k] : 0
    const chats = Array.isArray(v.chats) ? v.chats.filter((h) => HASH_RE.test(h)) : null
    days[d] = { ...n, distinct: Number.isInteger(v.distinct) ? v.distinct : (chats ? chats.length : 0), ...(chats ? { chats } : {}) }
  }
  return { v: 1, ...(DAY_RE.test(raw && raw.since) ? { since: raw.since } : {}), days }
}

/**
 * The counter, kept in `dir`. record() counts in memory; save() writes (the bot calls it after each batch of updates).
 */
export function createUsage ({ dir, summaryFile = null, now = () => Date.now(), log = () => {} }) {
  const file = path.join(dir, USAGE_FILE)
  let salt = null
  let state = { v: 1, days: {} }
  try { state = clean(JSON.parse(fs.readFileSync(file, 'utf8'))) } catch (_) { /* first run */ }
  const sets = new Map(Object.entries(state.days).filter(([, v]) => v.chats).map(([d, v]) => [d, new Set(v.chats)]))
  // The day counting began: from the first start with a counter, so an empty page reads "counting since", not zeros.
  let dirty = false
  if (!state.since) { state.since = Object.keys(state.days).sort()[0] || dayOf(now()); dirty = true }

  function prune (today) {
    const setFrom = dayMinus(today, SET_DAYS - 1), keepFrom = dayMinus(today, KEEP_DAYS - 1)
    for (const d of Object.keys(state.days)) {
      if (d < keepFrom) { delete state.days[d]; sets.delete(d); continue }
      if (d < setFrom) { delete state.days[d].chats; sets.delete(d) }
    }
  }

  function record (chatId, kind) {
    try {
      if (!salt) salt = loadSalt(dir)
      const d = dayOf(now())
      const k = KINDS.includes(kind) ? kind : 'other'
      const day = state.days[d] || (state.days[d] = { ...Object.fromEntries(KINDS.map((x) => [x, 0])), distinct: 0 })
      day[k]++
      const s = sets.get(d) || (sets.set(d, new Set()), sets.get(d))
      s.add(chatHash(salt, chatId))
      day.distinct = s.size
      dirty = true
    } catch (e) { log(`[tg-bot] usage not counted: ${e.message}`) }
  }

  function save () {
    // Nothing new: the summary is still rewritten, so its "today" and its 30 days move on with the clock.
    if (!dirty) { writeSummary(); return }
    try {
      prune(dayOf(now()))
      for (const [d, s] of sets) if (state.days[d]) state.days[d].chats = [...s]
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      writePrivate(file, JSON.stringify(state))
      dirty = false
    } catch (e) { log(`[tg-bot] usage not saved: ${e.message}`) }
    writeSummary()
  }

  // Aggregates only, for the site's /stats: summarize() carries no hash, and nothing else is put in.
  function writeSummary () {
    if (!summaryFile) return
    // Its directory is never made here: it is shared by group (2750 pos:stp-web, deployment/tmpfiles.d/
    // stp-web-user.conf), and one made by the bot would be 0700, so the site could not read the summary. Missing, it
    // is said on every save, not made.
    if (!fs.existsSync(path.dirname(summaryFile))) { log(`[tg-bot] ALERT usage summary not written: its directory ${path.dirname(summaryFile)} is missing (made by systemd-tmpfiles, deployment/tmpfiles.d/stp-web-user.conf)`); return }
    try {
      writePrivate(summaryFile, JSON.stringify({ ...summarize(state, { today: dayOf(now()), days: SET_DAYS }), updated_at: new Date(now()).toISOString() }), SUMMARY_MODE)
    } catch (e) { log(`[tg-bot] usage summary not written: ${e.message}`) }
  }
  save()

  return { record, save, summary: (days) => summarize(state, { today: dayOf(now()), days }) }
}

/** Aggregates only: per day the counts and distinct chats, and distinct chats over the last 30 days. */
export function summarize (state, { today, days = 14 }) {
  const s = clean(state)
  const rows = []
  for (let i = 0; i < days; i++) {
    const d = dayMinus(today, i), v = s.days[d]
    const checks = v ? KINDS.filter((k) => k !== 'paced').reduce((a, k) => a + v[k], 0) : 0
    rows.push({ day: d, checks, distinct_chats: v ? v.distinct : 0, ...Object.fromEntries(KINDS.map((k) => [k, v ? v[k] : 0])) })
  }
  const union = new Set()
  for (let i = 0; i < SET_DAYS; i++) for (const h of (s.days[dayMinus(today, i)] || {}).chats || []) union.add(h)
  return { since: s.since || null, today, distinct_chats_30d: union.size, days: rows }
}

function main () {
  const arg = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').split('=')[1]
  const dir = process.env.STP_TG_USAGE_DIR || path.dirname(process.env.STP_TG_STATE || '/var/lib/stp-tg-bot/state.json')
  let raw
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, USAGE_FILE), 'utf8')) } catch (e) {
    console.log(e.code === 'ENOENT' ? `no usage recorded yet in ${dir}` : `cannot read ${path.join(dir, USAGE_FILE)}: ${e.code || e.message} (run as the bot's user: sudo -u pos ...)`)
    process.exitCode = e.code === 'ENOENT' ? 0 : 1; return
  }
  const days = Math.max(1, Math.min(KEEP_DAYS, Number(arg('days')) || 14))
  const sum = summarize(raw, { today: dayOf(Date.now()), days })
  if (process.argv.includes('--json')) { console.log(JSON.stringify(sum, null, 2)); return }
  console.log(`Telegram bot usage, UTC days. Distinct chats over the last ${SET_DAYS} days: ${sum.distinct_chats_30d}`)
  const cols = ['day', 'checks', 'distinct_chats', ...KINDS]
  console.log(cols.map((c) => c.padStart(c === 'day' ? 10 : Math.max(6, c.length))).join(' '))
  for (const r of sum.days) console.log(cols.map((c) => String(r[c]).padStart(c === 'day' ? 10 : Math.max(6, c.length))).join(' '))
  console.log('checks = every message answered (paced ones not included); distinct_chats = chats seen that day.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
