// apps/error-report.mjs: the site's errors to Sentry (owner, 16.12), with no SDK: a small sender that posts one envelope
// per error to the ingest endpoint the DSN names. Every dependency is code we must audit, and this repository is
// exported publicly; what is needed here is one HTTPS POST, so it is written out in full below.
//
// ON ONLY WITH SENTRY_DSN. The DSN is the host's, in a root-only file (/etc/pos/sentry.env, read by systemd before the
// sandbox hides /etc/pos): never in this repository, never in the unit's Environment=, never printed. Without it this
// module sends nothing, writes nothing and changes nothing.
//
// WHAT LEAVES, AND WHAT NEVER DOES. A buyer's address is never sent. An event carries the error's type, its message
// after scrub(), its stack frames as file, line and function (never a local variable), the path template of the request
// (/api/passport/:address, never the raw path), the release sha and "production". Never: a request body, a query string,
// a header, an IP, a user, a host name, an RPC URL or key. scrub() turns every 0x hex of 40 characters or more into
// 0x…, bare long hex into <hex>, URLs into <url>, IPs into <ip>, e-mail addresses into <email> and any other long token
// into <redacted>, and cuts the message to MAX_MESSAGE characters.
//
// IT NEVER BLOCKS OR FAILS A REQUEST. report() returns at once and never throws; the POST runs in the background with
// its own timeout (SEND_TIMEOUT_MS), and a failure is counted and logged at most once per LOG_EVERY_MS, never retried.
// At most MAX_PER_MINUTE events a minute, the same fingerprint at most once per FINGERPRINT_MS, at most MAX_IN_FLIGHT
// posts at once: past any of these an event is dropped and counted.
//
// A CRASH. A process about to die cannot finish a POST, so captureProcess() writes the crash's event, already scrubbed,
// to the spool directory (STP_ERRORS_DIR) at once, and the next start sends it (flushSpool) and deletes it. Observed
// through uncaughtExceptionMonitor, which changes nothing in how Node handles the crash.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const MAX_PER_MINUTE = 30
export const FINGERPRINT_MS = 5 * 60e3
export const MAX_IN_FLIGHT = 4
export const SEND_TIMEOUT_MS = 5000
export const MAX_MESSAGE = 500
export const LOG_EVERY_MS = 10 * 60e3
export const MAX_SPOOL = 10
export const MAX_FRAMES = 30

/**
 * The DSN's parts, or null for anything that is not a Sentry DSN on sentry.io over HTTPS (a typo or another host is
 * then simply off, never a POST somewhere else).
 * @param {string} dsn
 * @returns {{ url: string, key: string } | null}
 */
export function parseDsn (dsn) {
  const m = /^https:\/\/([0-9a-f]{16,64})@([a-z0-9.-]+)\/(\d{1,20})\/?$/i.exec(String(dsn || '').trim())
  if (!m || !/(^|\.)sentry\.io$/i.test(m[2])) return null
  return { url: `https://${m[2].toLowerCase()}/api/${m[3]}/envelope/`, key: m[1] }
}

/** A text with nothing in it that names a buyer, a node, a key or a person. */
export function scrub (text) {
  let s = String(text ?? '')
  s = s.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>`)\]]+/gi, '<url>')
  s = s.replace(/0x[0-9a-f]{40,}/gi, '0x…')
  s = s.replace(/\b[0-9a-f]{40,}\b/gi, '<hex>')
  s = s.replace(/[^\s@'"<>(),;]+@[^\s@'"<>(),;]+\.[a-z]{2,}/gi, '<email>')
  s = s.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
  // IPv6: a run of hex and colons with "::" or three colons or more (a time such as 12:01:00 has two and stays).
  s = s.replace(/[0-9a-f]*(?::[0-9a-f]*){2,}/gi, (x) => (x.includes('::') || (x.match(/:/g) || []).length >= 3 ? '<ip>' : x))
  s = s.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<redacted>')
  // What looks like a query string after a path or a name: dropped, its keys and values both.
  s = s.replace(/\?[^\s'"<>`]*/g, '')
  return s.length > MAX_MESSAGE ? s.slice(0, MAX_MESSAGE) + '…' : s
}

/**
 * A request path as its template: each segment kept only when it is a plain word; an address, a hash, an id or anything
 * else a caller chose becomes a placeholder. Never the query.
 */
export function pathTemplate (p) {
  const raw = String(p || '').split('?')[0].split('#')[0]
  const segs = raw.split('/').map((x) => {
    if (x === '') return x
    let d = x
    try { d = decodeURIComponent(x) } catch (_) { return ':param' }
    if (/^0x[0-9a-f]{40}$/i.test(d)) return ':address'
    if (/^(0x)?[0-9a-f]{64}$/i.test(d)) return ':hash'
    if (/^(at|wh)_[0-9a-f]+$/i.test(d)) return ':id'
    if (/^[a-z][a-z0-9_.-]{0,40}$/i.test(d) && !/\d{4,}/.test(d) && !/^[a-z]*[0-9a-f]{12,}/i.test(d)) return d
    return ':param'
  })
  return segs.join('/').slice(0, 200) || '/'
}

/** The stack's frames, oldest first as Sentry wants them: file (from the repository's own folders), line, function. */
export function framesOf (stack) {
  const out = []
  for (const line of String(stack || '').split('\n')) {
    const m = /^\s*at (?:(.*?) \()?(.*?):(\d+):(\d+)\)?\s*$/.exec(line)
    if (!m) continue
    let file = m[2].replace(/^file:\/\//, '')
    const own = /(?:^|[\\/])((?:apps|evm|scripts|node_modules)[\\/].*)$/.exec(file)
    file = own ? own[1].replace(/\\/g, '/') : file.startsWith('node:') ? file : path.basename(file)
    out.push({ filename: scrub(file), function: m[1] ? scrub(m[1]) : '?', lineno: Number(m[3]), colno: Number(m[4]), in_app: Boolean(own) && !own[1].startsWith('node_modules') })
    if (out.length >= MAX_FRAMES) break
  }
  return out.reverse()
}

const typeOf = (e) => scrub(e && typeof e === 'object' && e.name ? String(e.name) : typeof e === 'string' ? 'Error' : 'NonError').slice(0, 60)
const messageOf = (e) => scrub(e && typeof e === 'object' && 'message' in e ? e.message : e)

/**
 * The event for one error: nothing but what the header comment lists.
 * @param {{ where: string, error: any, route?: string|null, release?: string|null, environment: string, now: number, level?: string }} o
 */
export function eventOf ({ where, error, route = null, release = null, environment, now, level = 'error' }) {
  const ev = {
    event_id: crypto.randomUUID().replace(/-/g, ''),
    timestamp: now / 1000,
    platform: 'node',
    level,
    logger: scrub(where).slice(0, 60),
    environment,
    exception: { values: [{ type: typeOf(error), value: messageOf(error), stacktrace: { frames: framesOf(error && error.stack) } }] },
    tags: { where: scrub(where).slice(0, 60) },
  }
  if (release && /^[0-9a-f]{7,40}$/i.test(release)) ev.release = release
  if (route) { ev.transaction = pathTemplate(route); ev.tags.route = ev.transaction }
  return ev
}

const fingerprintOf = (ev) => [ev.logger, ev.exception.values[0].type, String(ev.exception.values[0].value).replace(/\d+/g, 'N')].join('|')

/**
 * The reporter. Off (every method a no-op) without a DSN that parses.
 * @param {{ dsn?: string|null, release?: string|null, environment?: string, spoolDir?: string|null, fetchImpl?: Function, now?: () => number, log?: (m: string) => void }} [o]
 */
export function createErrorReporter ({ dsn = null, release = null, environment = 'production', spoolDir = null, fetchImpl = globalThis.fetch, now = () => Date.now(), log = (m) => console.log(m) } = {}) {
  const target = parseDsn(dsn)
  const counts = { sent: 0, failed: 0, dropped_rate: 0, dropped_repeat: 0, dropped_busy: 0 }
  if (!target) {
    const off = () => {}
    return { enabled: false, report: off, captureProcess: off, flushSpool: async () => 0, counts, idle: async () => {} }
  }
  const recent = [] // the times of the events sent this minute
  const seen = new Map() // fingerprint -> last time
  const flying = new Set()
  let lastLog = -Infinity
  const say = (m) => { const t = now(); if (t - lastLog >= LOG_EVERY_MS) { lastLog = t; try { log(m) } catch (_) { /* never */ } } }
  const envelope = (ev) => JSON.stringify({ event_id: ev.event_id, sent_at: new Date(now()).toISOString() }) + '\n' + JSON.stringify({ type: 'event' }) + '\n' + JSON.stringify(ev) + '\n'
  const post = (ev) => {
    let p
    try {
      p = Promise.resolve(fetchImpl(target.url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope', 'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${target.key}, sentry_client=pos-errors/1` },
        body: envelope(ev),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        redirect: 'error',
      }))
    } catch (e) { p = Promise.reject(e) }
    const done = p.then((r) => {
      if (r && r.ok) { counts.sent++; return true }
      counts.failed++; say(`[errors] a report was refused: HTTP ${r && r.status}`); return false
    }, (e) => { counts.failed++; say(`[errors] a report could not be sent: ${scrub(e && e.name || 'error')}`); return false })
      .finally(() => flying.delete(done))
    flying.add(done)
    return done
  }
  // Admits an event under the caps, or says why not.
  const admit = (ev) => {
    const t = now()
    while (recent.length && t - recent[0] >= 60e3) recent.shift()
    const fp = fingerprintOf(ev)
    const last = seen.get(fp)
    if (last != null && t - last < FINGERPRINT_MS && t >= last) { counts.dropped_repeat++; return false }
    if (recent.length >= MAX_PER_MINUTE) { counts.dropped_rate++; return false }
    if (flying.size >= MAX_IN_FLIGHT) { counts.dropped_busy++; return false }
    recent.push(t); seen.set(fp, t)
    if (seen.size > 1000) for (const [k, v] of seen) if (t - v >= FINGERPRINT_MS) seen.delete(k)
    return true
  }
  return {
    enabled: true,
    counts,
    /** One error, sent in the background. Returns nothing and never throws. */
    report (where, error, { route = null } = {}) {
      try {
        const ev = eventOf({ where, error, route, release, environment, now: now() })
        if (admit(ev)) post(ev)
      } catch (_) { /* a report never fails its caller */ }
    },
    /** A crash about to end the process: its event written to the spool at once, sent by the next start. */
    captureProcess (error, origin = 'uncaughtException') {
      try {
        if (!spoolDir) return
        const ev = eventOf({ where: String(origin || 'uncaughtException'), error, release, environment, now: now(), level: 'fatal' })
        fs.mkdirSync(spoolDir, { recursive: true, mode: 0o700 })
        fs.writeFileSync(path.join(spoolDir, `crash-${ev.event_id}.json`), JSON.stringify(ev), { mode: 0o600 })
      } catch (_) { /* the crash goes on as it would have */ }
    },
    /** The crashes the last run left: each sent once (under the same caps) and deleted, at most MAX_SPOOL of them. */
    async flushSpool () {
      if (!spoolDir) return 0
      let names = []
      try { names = fs.readdirSync(spoolDir).filter((n) => /^crash-[0-9a-f]{32}\.json$/.test(n)).sort() } catch (_) { return 0 }
      let n = 0
      for (const [i, name] of names.entries()) {
        const file = path.join(spoolDir, name)
        try {
          if (i < MAX_SPOOL) {
            const ev = JSON.parse(fs.readFileSync(file, 'utf8'))
            // Written by this module, but read back from disk: it is scrubbed again before it leaves.
            const clean = eventOf({ where: ev.logger || 'uncaughtException', error: { name: ev.exception?.values?.[0]?.type, message: ev.exception?.values?.[0]?.value, stack: '' }, release, environment, now: (Number(ev.timestamp) || now() / 1000) * 1000, level: 'fatal' })
            clean.exception.values[0].stacktrace.frames = (ev.exception?.values?.[0]?.stacktrace?.frames || []).slice(0, MAX_FRAMES).map((f) => ({ filename: scrub(f.filename), function: scrub(f.function), lineno: Number(f.lineno) || 0, colno: Number(f.colno) || 0, in_app: f.in_app === true }))
            // One at a time: the spool is sent at startup, never beside a request, and stays under MAX_IN_FLIGHT.
            if (admit(clean)) { await post(clean); n++ }
          }
        } catch (_) { /* an unreadable spool file is dropped */ }
        try { fs.unlinkSync(file) } catch (_) { /* gone already */ }
      }
      return n
    },
    /** Resolves when the posts in flight have ended (tests, and a stop). */
    async idle () { await Promise.allSettled([...flying]) },
  }
}

/** The deployed release's sha (scripts/deploy.sh writes .release-sha at the release's root), or null. */
export function releaseOf (root) {
  try { const s = fs.readFileSync(path.join(root, '.release-sha'), 'utf8').trim(); return /^[0-9a-f]{7,40}$/i.test(s) ? s : null } catch (_) { return null }
}
