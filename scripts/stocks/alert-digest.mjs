// scripts/stocks/alert-digest.mjs: what the owner reads once a day instead of at once (owner, 05.12.2026: "too many
// alerts, I do not have the time to read them"). One morning brought a lone pool that came and went three times, and ten
// pool-depth lines in three messages: true, worth knowing, and nothing to act on within the hour.
//
// So the checks are split in two:
//   - at once, as before (scripts/lib/alert.mjs): whatever stops verdicts, prices, payments, backups or the site, or
//     needs the owner's hand now. Everything not matched below stays here: a new check is told at once until its exact
//     key is named in DIGEST_STATES or DIGEST_EVENTS.
//   - in the daily message (heartbeatText, HEARTBEAT_HOUR_UTC in health-check.mjs): the checks those patterns match, and
//     the pool events (sendPoolEvents). A condition that came and went within DIGEST_MIN_MS is counted, not described:
//     it is a flap, not a fact.
//
// The digest is one small JSON file beside the alert state. Pool lines are written to it before the pool cursor moves;
// the whole digest is written again at the end of every run. Only a delivered daily message drops what it showed; what
// did not fit waits for the next one, and what is still open stays open.
import fs from 'node:fs'
import path from 'node:path'
import { LEVELS, emojiOf, worstEmoji } from '../lib/severity.mjs'
import { chainsFor } from '../../evm/core/stocks/chains.mjs'

// peg: the alerts digested are the price recorder's (gaps, frozen pools), so its chains.
const CHAIN = `(${chainsFor('peg').join('|')})`
/** Checks whose state (bad, then cleared) is told in the daily message. Exact keys, never a bare prefix. */
export const DIGEST_STATES = Object.freeze([
  new RegExp(`^lone-pool:${CHAIN}$`), new RegExp(`^disagree:${CHAIN}$`), new RegExp(`^dexscreener:${CHAIN}$`), new RegExp(`^slow:${CHAIN}$`),
  /^stale:(npm-guard|mcp-registry|release|sitemap-dates|sitemap-status)$/, /^b20:base:pair$/, /^b20:base:salts$/, /^corporate-actions:base$/,
])
/**
 * Checks that are one-off events (a new key each time, never cleared): told once, in the daily message. The peg audit of
 * the day before (peg-audit.mjs) is one per chain and day.
 */
export const DIGEST_EVENTS = Object.freeze([new RegExp(`^shape:${CHAIN}:`), new RegExp(`^audit:${CHAIN}:\\d{4}-\\d{2}-\\d{2}$`)])
const isAudit = (e) => /^audit:/.test(e.key)
/** A condition shorter than this is a flap: counted, not described. */
export const DIGEST_MIN_MS = 3600e3
/** An open condition whose check has not been evaluated for this long (a key renamed or retired) is closed. */
export const DIGEST_FORGET_MS = 48 * 3600e3
/** Telegram takes 4096 characters; the daily message keeps a margin under it, heartbeat included. */
export const TELEGRAM_MAX_CHARS = 4000
/** One line of the digest is never longer than this, so one long text never holds the rest back. */
export const DIGEST_LINE_CHARS = 600
/** One chain's audit of the day before is one item of several lines: it gets this much. */
export const DIGEST_AUDIT_CHARS = 1500
/** At most this many pool-event lines are kept; the rest are counted. */
export const DIGEST_POOL_LINES = 30

/** 'state', 'event', or null for a check told at once. */
export function digestKind (key) {
  const k = typeof key === 'string' ? key : ''
  if (DIGEST_EVENTS.some((p) => p.test(k))) return 'event'
  if (DIGEST_STATES.some((p) => p.test(k))) return 'state'
  return null
}

export const emptyDigest = () => ({ open: {}, closed: [], flaps: {}, events: [], pools: [], poolsMore: 0 })

/** A digest read from disk, with anything malformed dropped rather than trusted. */
export function normalDigest (d) {
  const e = emptyDigest()
  if (!d || typeof d !== 'object' || Array.isArray(d)) return e
  if (d.open && typeof d.open === 'object' && !Array.isArray(d.open)) {
    for (const [k, v] of Object.entries(d.open)) if (v && Number.isFinite(v.since) && typeof v.text === 'string') e.open[k] = { since: v.since, seen: Number.isFinite(v.seen) ? v.seen : v.since, text: v.text }
  }
  if (Array.isArray(d.closed)) e.closed = d.closed.filter((x) => x && typeof x.key === 'string' && typeof x.text === 'string' && Number.isFinite(x.since) && Number.isFinite(x.until))
  if (d.flaps && typeof d.flaps === 'object' && !Array.isArray(d.flaps)) for (const [k, v] of Object.entries(d.flaps)) if (Number.isInteger(v) && v > 0) e.flaps[k] = v
  if (Array.isArray(d.events)) e.events = d.events.filter((x) => x && typeof x.key === 'string' && typeof x.text === 'string' && Number.isFinite(x.at))
  if (Array.isArray(d.pools)) e.pools = d.pools.filter((x) => typeof x === 'string')
  if (Number.isInteger(d.poolsMore) && d.poolsMore > 0) e.poolsMore = d.poolsMore
  return e
}

/**
 * Before the first digest exists: a digest-kind key the alert state still holds as unresolved was told at once by the
 * release before this one, and may have lasted for days. It is opened from the time it was last told, so it is not
 * taken for a flap when it clears soon after the deploy.
 */
export function seedFromAlertState (digest, alertState, now) {
  const d = normalDigest(digest)
  if (!alertState || typeof alertState !== 'object') return d
  for (const [k, v] of Object.entries(alertState)) {
    if (digestKind(k) !== 'state' || !v || v.resolved || !Number.isFinite(v.at) || d.open[k]) continue
    d.open[k] = { since: v.at, seen: now, text: 'told at once before the daily digest began' }
  }
  return d
}

/**
 * Fold one run's checks into the digest. Returns the new digest and the checks still told at once.
 * A digest-state check that turns bad opens; while it lasts it keeps when it started and says what is true now. One that
 * clears is closed: kept for the message if it lasted DIGEST_MIN_MS, counted as a flap if not. A check not evaluated
 * this run changes nothing, until DIGEST_FORGET_MS has passed without it.
 */
export function foldDigest (digest, checks, now) {
  const d = normalDigest(digest)
  const instant = []
  for (const ch of checks || []) {
    const kind = digestKind(ch && ch.key)
    if (!kind) { instant.push(ch); continue }
    if (kind === 'event') { if (ch.bad && !d.events.some((e) => e.key === ch.key)) d.events.push({ key: ch.key, at: now, text: ch.text }); continue }
    const o = d.open[ch.key]
    if (ch.bad) { d.open[ch.key] = { since: o ? o.since : now, seen: now, text: ch.text }; continue }
    if (!o) continue
    delete d.open[ch.key]
    if (now - o.since >= DIGEST_MIN_MS) d.closed.push({ key: ch.key, since: o.since, until: now, text: o.text })
    else d.flaps[ch.key] = (d.flaps[ch.key] || 0) + 1
  }
  for (const [k, o] of Object.entries(d.open)) {
    if (now - o.seen <= DIGEST_FORGET_MS) continue
    delete d.open[k]
    d.closed.push({ key: k, since: o.since, until: o.seen, text: o.text + ' (no longer checked)' })
  }
  return { digest: d, instant }
}

/** Add one pool message (poolMessage in health-check.mjs) to the pool lines. */
export function addPools (digest, text) {
  const d = normalDigest(digest)
  for (const l of String(text || '').split('\n').slice(1)) { // the first line is the message's own title
    if (!l.trim()) continue
    const more = l.match(/^\.\.\.and (\d+) more/)
    if (more) { d.poolsMore += Number(more[1]); continue }
    if (d.pools.length < DIGEST_POOL_LINES) d.pools.push(l); else d.poolsMore++
  }
  return d
}

const hhmm = (t) => new Date(t).toISOString().slice(5, 16).replace('T', ' ')
const span = (ms) => ms >= 3600e3 ? `${Math.round(ms / 3600e3)} h` : `${Math.max(1, Math.round(ms / 60e3))} min`
const clip = (s, n = DIGEST_LINE_CHARS) => s.length > n ? s.slice(0, n - 3) + '...' : s

/**
 * The digest's part of the daily message within `max` characters, and the digest to keep once it is delivered.
 * One-off sections come first (they are told once), what is still open last (it is said again every day anyway).
 * Lines are taken in that order while they fit; what does not fit stays in `rest` for the next message, and the text
 * says how much was held back. `rest` always keeps what is still open.
 */
export function digestMessage (digest, now, max = Infinity) {
  const d = normalDigest(digest)
  const rest = { ...emptyDigest(), open: d.open }
  const sections = [
    { title: 'Peg audit of the day before (what the site showed):', items: d.events.filter(isAudit), line: (e) => e.text, max: DIGEST_AUDIT_CHARS, keep: (x) => rest.events.push(x) },
    { title: 'Came and went:', items: d.closed, line: (c) => `${LEVELS.low} ${hhmm(c.since)} to ${hhmm(c.until)} UTC: ${c.text}`, keep: (x) => rest.closed.push(x) },
    { title: 'Format changes:', items: d.events.filter((e) => !isAudit(e)), line: (e) => `${LEVELS.low} ${hhmm(e.at)} UTC: ${e.text}`, keep: (x) => rest.events.push(x) },
    { title: 'Pools changed (depth facts, not verdicts):', items: d.pools, line: (l) => `${LEVELS.low} ${l}`, keep: (x) => rest.pools.push(x) },
  ]
  const flaps = Object.entries(d.flaps)
  const open = Object.entries(d.open).sort((a, b) => a[1].since - b[1].since)
  const RESERVE = 80 // for the held-back note
  const out = []
  let len = 0, held = 0, full = false
  const fits = (s) => len + s.length + 1 <= max - RESERVE
  const add = (s) => { out.push(s); len += s.length + 1 }
  for (const s of sections) {
    let started = false
    for (const x of s.items) {
      const l = clip(s.line(x), s.max)
      const piece = (started ? '' : (out.length ? '\n' : '') + s.title + '\n') + l
      if (!full && fits(piece)) { add(piece); started = true } else { full = true; held++; s.keep(x) }
    }
    if (s.items === d.pools && d.poolsMore) {
      const l = `...and ${d.poolsMore} more (/api/history/pools).`
      if (!full && started && fits(l)) add(l); else { rest.poolsMore = d.poolsMore; held++ }
    }
  }
  if (flaps.length) {
    const l = (out.length ? '\n' : '') + clip('Short flaps (under an hour, not described): ' + flaps.map(([k, n]) => `${k} ${n}x`).join(', ') + '.')
    if (!full && fits(l)) add(l); else { rest.flaps = d.flaps; held++ }
  }
  let openShown = 0
  for (const [k, o] of open) {
    const piece = (openShown ? '' : (out.length ? '\n' : '') + 'Still open:\n') + clip(`${emojiOf(k)} since ${hhmm(o.since)} UTC (${span(now - o.since)}): ${o.text}`)
    if (!full && fits(piece)) { add(piece); openShown++ } else full = true
  }
  if (held || openShown < open.length) add(`(${held + open.length - openShown} more item(s) held back for the next daily message.)`)
  return { text: out.join('\n'), rest }
}

/** Where the digest is kept: STP_DIGEST_STATE, else beside the alert state. */
export const digestFile = (env = process.env) => env.STP_DIGEST_STATE || path.join(path.dirname(env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json'), 'digest.json')
/** { digest, missing, error }: a missing file is an empty digest; an unreadable one is an empty digest and an error. */
export function readDigest (file) {
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch (e) { return { digest: emptyDigest(), missing: Boolean(e && e.code === 'ENOENT'), error: e && e.code === 'ENOENT' ? null : String((e && e.code) || e) } }
  try { return { digest: normalDigest(JSON.parse(raw)), missing: false, error: null } } catch (_) { return { digest: emptyDigest(), missing: false, error: 'not JSON' } }
}
export function writeDigest (file, d) { try { fs.writeFileSync(file + '.tmp', JSON.stringify(d)); fs.renameSync(file + '.tmp', file); return true } catch (_) { return false } }

/**
 * One run of stp-health's digest part, with every outside effect injected so the tests hold the wiring:
 *   tell(check)        the instant alert (scripts/lib/alert.mjs) for one check; returns its outcome
 *   tellPools(send)    sendPoolEvents with this `send`; pool lines are written to the digest file before it answers ok,
 *                      so the pool cursor moves only once they are on disk
 *   due()              true once a day, the day already marked (heartbeatDue and its marker in health-check.mjs)
 *   heartbeat(instant) the heartbeat's own text for the checks told at once
 *   send(text)         the daily message; { ok }; only an ok empties what it showed
 *   alertState         the alert state, read only to seed a first digest (seedFromAlertState)
 * Returns { sent: [key, outcome][], digest }.
 */
export async function runDigest ({ file, checks, now, tell, tellPools = null, due = () => false, heartbeat = () => '', send = async () => ({ ok: false }), alertState = null, log = () => {} }) {
  const read = readDigest(file)
  let digest = read.missing ? seedFromAlertState(read.digest, alertState, now) : read.digest
  const folded = foldDigest(digest, checks, now)
  digest = folded.digest
  const sent = []
  for (const ch of folded.instant) sent.push([ch.key, await tell(ch)])
  if (tellPools) {
    const pools = await tellPools(async (text) => { const next = addPools(digest, text); if (!writeDigest(file, next)) return { ok: false }; digest = next; return { ok: true } })
    if (pools && pools.told) sent.push(['pools', 'kept'])
    for (const ch of (pools && pools.checks) || []) sent.push([ch.key, await tell(ch)])
  }
  if (await due()) {
    // Its emoji is the worst level among the checks told at once that are red now; green when none is (owner, 10.12).
    const hb = worstEmoji(folded.instant.filter((c) => c.bad).map((c) => c.key)) + ' Proof of Stock: ' + heartbeat(folded.instant)
    log('[stp-health] daily digest, in full:\n' + (digestMessage(digest, now).text || '(empty)'))
    const m = digestMessage(digest, now, TELEGRAM_MAX_CHARS - hb.length - 2)
    let r = null
    try { r = await send(hb + (m.text ? '\n\n' + m.text : '')) } catch (_) { r = null }
    if (r && r.ok) digest = m.rest
  }
  const wrote = writeDigest(file, digest)
  const bad = !wrote || Boolean(read.error)
  sent.push(['digest:state', await tell({ key: 'digest:state', bad, text: bad
    ? `the daily digest file (${file}) ${read.error ? 'cannot be read (' + read.error + ')' : 'cannot be written'}: lone pools, pool depth changes and format changes are not being kept for the daily message.`
    : 'the daily digest file is read and written again.' })])
  return { sent, digest }
}
