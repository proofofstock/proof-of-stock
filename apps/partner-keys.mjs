// apps/partner-keys.mjs: the partner tier's API keys (PLAN-2026-12 stage 3). A key raises a client's rate limit on
// every limited route, opens the signal feed without its delay, and is what a webhook subscription belongs to.
//
// ⚠ ONLY A HASH IS STORED. The key is shown once, when the owner issues it (scripts/stocks/partner-key.mjs); the host
//   keeps its SHA-256 in <STP_SIGNALS_DIR>/partner-keys.json, never the key. A key is 32 random bytes, so a plain hash
//   is enough: there is nothing to guess. The comparison is constant time.
// ⚠ A HEADER, NEVER A URL. The key travels in `X-POS-Key`: the web server writes the request line, query included, to
//   its log, and a key in a URL would land there. A request with `key=` in its query is refused with the reason.
//   (Not `Authorization`: nginx clears that header before the app, on every location.)
// ⚠ A WRONG KEY IS AN ERROR, NOT THE FREE TIER. A client that sends a key it believes in is told it is unknown,
//   revoked or expired (401), so a partner never runs on the free minute without knowing.
// ⚠ THE FILE IS THE OWNER'S. The site reads it (again within RELOAD_MS of a change, so a revoke takes effect without a
//   restart) and never writes it: on the host its directory is read-only to the site, so a process taken over cannot
//   mint itself a key. Only the CLI writes it.
// ⚠ SOLD KEYS LIVE APART (owner, 20.12). The 30-day keys the site sells (apps/stocks-key-sale.mjs) are written to a
//   directory of their own (STP_KEY30_KEYS_DIR), the one keys directory the site can write. The site reads both, and a
//   sold-keys file can never add or override an owner's key: a record there is taken only if it is a sold key (source
//   x402, created by now, at most SOLD_KEY_DAYS from its creation and from now, SOLD_UNITS_PER_MINUTE, at most
//   SOLD_WEBHOOKS_MAX webhooks) whose id
//   and hash no owner's key has; any other is left out, and logged.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { writeAtomic } from './signals-store.mjs'
import { hasPayer, NO_PAYER_ERROR } from './stocks-key-session.mjs'

export const KEYS_FILE = 'partner-keys.json'
export const KEY_HEADER = 'x-pos-key'
/** pos_pk_<id: 8 hex>_<secret: 43 base64url characters, 32 bytes> */
export const KEY_RE = /^pos_pk_([0-9a-f]{8})_([A-Za-z0-9_-]{43})$/
export const DEFAULT_UNITS_PER_MINUTE = 600
export const DEFAULT_WEBHOOKS_MAX = 3
/** A sold key's terms: the only ones a record in the sold-keys directory may carry. */
export const SOLD_KEY_DAYS = 30
// Pinned on their own (outside review, 20.12): a later change of the owner's defaults must not leave out keys already
// sold on these terms.
export const SOLD_UNITS_PER_MINUTE = 600
export const SOLD_WEBHOOKS_MAX = 3
/** How far ahead of this server's clock a sold key's creation may be dated (another host's clock, a second's race). */
export const SOLD_CLOCK_SKEW_MS = 5 * 60e3
const RELOAD_MS = 10e3
const WINDOW_S = 60

export const hashKey = (key) => 'sha256:' + crypto.createHash('sha256').update(String(key), 'utf8').digest('hex')

/** A new key and the record the host keeps of it (the key itself is in neither file nor log). */
export function newKey ({ name, unitsPerMinute = DEFAULT_UNITS_PER_MINUTE, webhooksMax = DEFAULT_WEBHOOKS_MAX, expiresAt = null, now = Date.now(), source = 'owner', id: keepId = null, opensPass = false }) {
  // `id`: a new secret under an id already on file (a 30-day key replaced: its sessions and freeze stay its own).
  const id = /^[0-9a-f]{8}$/.test(String(keepId || '')) ? String(keepId) : crypto.randomBytes(4).toString('hex')
  const key = `pos_pk_${id}_${crypto.randomBytes(32).toString('base64url')}`
  return { key, record: { id, hash: hashKey(key), name: String(name || '').slice(0, 80), created_at: new Date(now).toISOString(), units_per_minute: unitsPerMinute, webhooks_max: webhooksMax, expires_at: expiresAt, revoked_at: null, source, opens_pass: source === 'x402' || opensPass === true } }
}

/**
 * Runs `fn` holding the keys directory's lock file, so two runs of the CLI never write over each other (an issue and a
 * revoke at once would bring a revoked key back). A lock older than a minute is a crashed run's and is taken over.
 */
export function withKeysLock (dir, fn) {
  fs.mkdirSync(dir, { recursive: true })
  const lock = path.join(dir, KEYS_FILE + '.lock')
  let fd = null
  for (let i = 0; i < 2 && fd == null; i++) {
    try { fd = fs.openSync(lock, 'wx', 0o600) } catch (e) {
      if (e.code !== 'EEXIST') throw e
      let age = 0; try { age = Date.now() - fs.statSync(lock).mtimeMs } catch (_) {}
      if (age > 60e3) { try { fs.unlinkSync(lock) } catch (_) {} } else throw new Error('another partner-key run holds the lock; try again in a moment')
    }
  }
  if (fd == null) throw new Error('the keys lock could not be taken')
  try { return fn() } finally { fs.closeSync(fd); try { fs.unlinkSync(lock) } catch (_) {} }
}

export function readKeysFile (dir) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8'))
  if (!j || !Array.isArray(j.keys)) throw new Error('partner-keys.json has no keys array')
  return j
}
export function writeKeysFile (dir, j) { fs.mkdirSync(dir, { recursive: true }); writeAtomic(path.join(dir, KEYS_FILE), j) }

/**
 * The keys as the site holds them: read from `dir`, checked per request, and each key's own sliding minute.
 * Without a directory there are no keys, and every request is the free tier exactly as before.
 */
/** A key sold over x402 (apps/stocks-key-sale.mjs) works only through a session from the wallet that paid for it. */
export const isBoundKey = (rec) => Boolean(rec) && rec.source === 'x402'
/**
 * Whether a key opens what a pass opens (the batch of up to 150 addresses, History; apps/key-opens.mjs). ⚠ AN OPT-IN
 * (coordinator review of #713, 22.12): every sold 30-day key does, through its session; an owner's partner key only
 * when the owner issued it with --opens-pass, so the free keys already given to integrators do not pull the archive.
 */
export const opensPass = (rec) => Boolean(rec) && (isBoundKey(rec) || rec.opens_pass === true)
export const BOUND_KEY_ERROR = 'this key works only with a signature from the wallet that paid for it: start a session at POST /api/key30/session and send its token in X-POS-Key'

/**
 * Why a record in the sold-keys file is not taken, or null when it is: it must be a sold key on a sold key's terms, and
 * never one of the owner's (outside review, 20.12: a file the site can write must not be able to mint an owner's key).
 * @param {object} rec
 * @param {Map<string, object>} manual the owner's keys by id
 * @param {Set<string>} manualHashes
 * @param {number} [nowMs] this server's clock: a record dated ahead of it is no sale made here
 */
export function soldRecordRefused (rec, manual, manualHashes, nowMs = Date.now()) {
  if (!rec || !/^[0-9a-f]{8}$/.test(rec.id) || !/^sha256:[0-9a-f]{64}$/.test(rec.hash)) return 'not a key record'
  if (manual.has(rec.id)) return `its id ${rec.id} is an owner's key`
  if (manualHashes.has(rec.hash)) return `its hash is an owner's key (id ${rec.id})`
  if (rec.source !== 'x402') return `${rec.id} is not a sold key`
  const made = Date.parse(rec.created_at), ends = Date.parse(rec.expires_at)
  if (!Number.isFinite(made) || !Number.isFinite(ends) || ends > made + (SOLD_KEY_DAYS + 1) * 86400e3) return `${rec.id} runs past a sold key's ${SOLD_KEY_DAYS} days`
  // Against the clock too (outside review, 20.12): a record dated 2099 with 30 days after it is no key sold here.
  if (made > nowMs + SOLD_CLOCK_SKEW_MS) return `${rec.id} is dated after now (${rec.created_at})`
  if (ends > nowMs + (SOLD_KEY_DAYS + 1) * 86400e3) return `${rec.id} runs past ${SOLD_KEY_DAYS} days from now`
  if (rec.units_per_minute !== SOLD_UNITS_PER_MINUTE) return `${rec.id} is not at a sold key's ${SOLD_UNITS_PER_MINUTE} units a minute`
  if (!(Number.isInteger(rec.webhooks_max) && rec.webhooks_max >= 0 && rec.webhooks_max <= SOLD_WEBHOOKS_MAX)) return `${rec.id} has more webhooks than a sold key`
  return null
}

/**
 * @param {object} [o]
 * @param {string|null} [o.dir] the owner's keys (read only)
 * @param {string|null} [o.soldDir] the 30-day keys the site sold (STP_KEY30_KEYS_DIR)
 * @param {() => number} [o.now]
 * @param {(line: string) => void} [o.log]
 * @param {{ verify: (token: string) => ({ ok: true, id: string } | { ok: false, status: number, error: string, key_status?: string }), isFrozen?: (id: string) => boolean } | null} [o.sessions]
 *   the 30-day keys' sessions (apps/stocks-key-session.mjs); without them a session token is no key
 */
export function createPartnerKeys ({ dir = null, soldDir = null, now = () => Date.now(), log = () => {}, sessions = null } = {}) {
  let byId = new Map(), loadedAt = -Infinity
  const buckets = new Map() // key id -> { sec, n, slots }
  // Each file as last read: its records, its mtime, and whether it read cleanly the last time it was there.
  const files = [{ dir, recs: [], mtime: null, readOnce: false, label: 'partner-keys' }, { dir: soldDir, recs: [], mtime: null, readOnce: false, label: 'key30-keys', missingIsEmpty: true }]

  function readOne (f) {
    if (!f.dir) return false
    let st = null
    // A file that is gone is no keys, for requests; for the webhooks it is 'unloaded' (state() below), never 'revoked'.
    try { st = fs.statSync(path.join(f.dir, KEYS_FILE)) } catch (e) { if (e.code === 'ENOENT') {
      // The sold-keys file is missing until the first sale: in a directory that is there, that is no keys, read.
      const empty = Boolean(f.missingIsEmpty) && fs.existsSync(f.dir)
      const had = f.recs.length > 0 || f.readOnce !== empty; f.recs = []; f.mtime = null; f.readOnce = empty; return had
    } }
    if (st && f.mtime === st.mtimeMs) return false
    try {
      f.recs = readKeysFile(f.dir).keys.filter((k) => k && /^[0-9a-f]{8}$/.test(k.id) && /^sha256:[0-9a-f]{64}$/.test(k.hash))
      f.mtime = st ? st.mtimeMs : null
      f.readOnce = true
      return true
    } catch (e) {
      // A file the site cannot read keeps the keys it last read: a torn edit must not lock every partner out.
      log(`[${f.label}] ${String(e && e.message || e).slice(0, 160)}`)
      return false
    }
  }

  function load () {
    if (!dir && !soldDir) return
    if (now() - loadedAt < RELOAD_MS) return
    loadedAt = now()
    const changed = [readOne(files[0]), readOne(files[1])]
    if (!changed[0] && !changed[1]) return
    // The owner's keys first, whole; then each sold key that is one, and is none of the owner's (outside review, 20.12).
    const manual = new Map(files[0].recs.map((k) => [k.id, k]))
    const hashes = new Set(files[0].recs.map((k) => k.hash))
    const next = new Map(manual), soldIds = new Set()
    for (const rec of files[1].recs) {
      const why = soldRecordRefused(rec, manual, hashes, now()) || (soldIds.has(rec.id) ? `its id ${rec.id} is on the sold-keys file twice` : null)
      if (why) { log(`[key30-keys] ALERT a record in the sold-keys file is left out: ${why}`); continue }
      soldIds.add(rec.id)
      next.set(rec.id, rec)
    }
    byId = next
  }

  /**
   * The key a request carries: null when it carries none; otherwise { ok: true, key } or { ok: false, status, error }.
   */
  function fromRequest (req) {
    const raw = req.headers[KEY_HEADER]
    if (raw == null) return null
    load()
    // A session of a 30-day key (apps/stocks-key-session.mjs): the key it belongs to, checked as a key is below.
    if (/^pos_ps_/.test(String(raw).trim())) {
      const v = sessions ? sessions.verify(String(raw)) : { ok: false, status: 401, error: 'X-POS-Key is not a key of this server' }
      if (!v.ok) return { ok: false, status: v.status, error: v.error, ...(v.key_status ? { key_status: v.key_status } : {}) }
      const sr = byId.get(v.id)
      if (!sr || !isBoundKey(sr)) return { ok: false, status: 401, error: 'X-POS-Key is not a key of this server' }
      return stateOf(sr)
    }
    const found = recordOf(raw)
    if (!found.ok) return found
    // The key alone of a key sold over x402 opens nothing: only a session does (owner, 19.12).
    if (isBoundKey(found.record)) return hasPayer(found.record) ? { ok: false, status: 401, error: BOUND_KEY_ERROR, key_status: 'session_required' } : { ok: false, status: 403, error: NO_PAYER_ERROR, key_status: 'no_payer_on_record' }
    return stateOf(found.record)
  }

  /**
   * The record of a key as sent (the key itself, never a session), checked: { ok: true, record } or the 401 it earns.
   * For the session route, which needs the paying wallet's hash; it never leaves this process.
   */
  function recordOf (raw) {
    load()
    const m = KEY_RE.exec(String(raw ?? '').trim())
    if (!m) return { ok: false, status: 401, error: 'X-POS-Key is not a key of this server' }
    const rec = byId.get(m[1])
    const a = Buffer.from(hashKey(String(raw).trim())), b = Buffer.from(rec ? rec.hash : 'sha256:' + '0'.repeat(64))
    if (!rec || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, status: 401, error: 'X-POS-Key is not a key of this server' }
    const st = stateOf(rec)
    return st.ok ? { ok: true, record: rec } : st
  }

  /** A held record's state now: the key as routes see it, or why it is refused. */
  function stateOf (rec) {
    if (rec.frozen_at || (sessions && typeof sessions.isFrozen === 'function' && sessions.isFrozen(rec.id))) return { ok: false, status: 403, error: 'this key is frozen: its sessions were replaced too often from different clients, as if two consumers used it. Write to hello@proofofstock.com with the key id', key_status: 'frozen' }
    if (rec.revoked_at) return { ok: false, status: 401, error: 'this key was revoked; ask hello@proofofstock.com' }
    // An expiry that does not read as a time is taken as passed: a key never outlives a date nobody can read.
    if (rec.expires_at != null && !(Date.parse(rec.expires_at) > now())) return { ok: false, status: 401, error: `this key expired at ${rec.expires_at}; ask hello@proofofstock.com` }
    return { ok: true, key: { id: rec.id, name: rec.name, units_per_minute: Number.isInteger(rec.units_per_minute) && rec.units_per_minute > 0 ? rec.units_per_minute : DEFAULT_UNITS_PER_MINUTE, webhooks_max: Number.isInteger(rec.webhooks_max) && rec.webhooks_max >= 0 ? rec.webhooks_max : DEFAULT_WEBHOOKS_MAX, opens_pass: opensPass(rec) } }
  }

  /** Charges `units` to a key's own sliding minute; false when the key is over its rate (nothing is charged then). */
  function charge (key, units = 1) {
    const sec = Math.floor(now() / 1000)
    let b = buckets.get(key.id)
    if (!b) { b = { sec, n: 0, slots: new Uint32Array(WINDOW_S) }; buckets.set(key.id, b) }
    if (sec - b.sec >= WINDOW_S) { b.slots.fill(0); b.n = 0 } else for (let t = b.sec + 1; t <= sec; t++) { const i = t % WINDOW_S; b.n -= b.slots[i]; b.slots[i] = 0 }
    b.sec = Math.max(b.sec, sec)
    if (b.n + units > key.units_per_minute) return false
    b.slots[sec % WINDOW_S] += units
    b.n += units
    return true
  }
  /**
   * Gives back up to `units` of what charge() took from a key in second `sec`, and returns how many: never more than that
   * second still holds, and nothing once it has left the window.
   */
  function giveBack (key, sec, units) {
    const b = buckets.get(key.id)
    if (!b || !(units > 0) || !Number.isInteger(sec) || Math.floor(now() / 1000) - sec >= WINDOW_S || b.sec - sec >= WINDOW_S) return 0
    const i = sec % WINDOW_S, back = Math.min(units, b.slots[i])
    b.slots[i] -= back
    b.n -= back
    return back
  }

  /** Whether a key id is live now (held, not revoked, not expired): a webhook of any other key is not delivered. */
  const active = (id) => state(id) === 'active'
  /**
   * A key id's state for the webhooks: 'active'; 'revoked' or 'expired' when its record says so; 'unknown' when the
   * keys read and hold no such id; 'unloaded' when no keys file has been read (none configured, missing, unreadable).
   * Only the record's own word pauses a subscription for good: a missing directory must not.
   */
  function state (id) {
    load()
    const rec = byId.get(id)
    // 'unknown' only once every keys file this server has is read: the id could be in one not read (outside review,
    // 20.12: one flag for both files said 'unknown' for an owner's key while only the sold-keys file had read).
    if (!rec) return files.filter((f) => f.dir).every((f) => f.readOnce) && files.some((f) => f.dir) ? 'unknown' : 'unloaded'
    if (rec.revoked_at) return 'revoked'
    if (rec.expires_at != null && !(Date.parse(rec.expires_at) > now())) return 'expired'
    return 'active'
  }
  /** Whether the server holds any keys: the partner tier is on only then. */
  const enabled = () => { load(); return byId.size > 0 }
  return { fromRequest, recordOf, charge, giveBack, active, state, enabled, header: KEY_HEADER, sessions }
}
