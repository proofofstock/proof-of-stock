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
//   restart); the CLI writes it, and so does one place in the site: the 30-day key sale (apps/stocks-key-sale.mjs), which
//   adds one key for each confirmed payment, under the same lock as the CLI, and never changes or removes a key.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { writeAtomic } from './signals-store.mjs'

export const KEYS_FILE = 'partner-keys.json'
export const KEY_HEADER = 'x-pos-key'
/** pos_pk_<id: 8 hex>_<secret: 43 base64url characters, 32 bytes> */
export const KEY_RE = /^pos_pk_([0-9a-f]{8})_([A-Za-z0-9_-]{43})$/
export const DEFAULT_UNITS_PER_MINUTE = 600
export const DEFAULT_WEBHOOKS_MAX = 3
const RELOAD_MS = 10e3
const WINDOW_S = 60

export const hashKey = (key) => 'sha256:' + crypto.createHash('sha256').update(String(key), 'utf8').digest('hex')

/** A new key and the record the host keeps of it (the key itself is in neither file nor log). */
export function newKey ({ name, unitsPerMinute = DEFAULT_UNITS_PER_MINUTE, webhooksMax = DEFAULT_WEBHOOKS_MAX, expiresAt = null, now = Date.now(), source = 'owner' }) {
  const id = crypto.randomBytes(4).toString('hex')
  const key = `pos_pk_${id}_${crypto.randomBytes(32).toString('base64url')}`
  return { key, record: { id, hash: hashKey(key), name: String(name || '').slice(0, 80), created_at: new Date(now).toISOString(), units_per_minute: unitsPerMinute, webhooks_max: webhooksMax, expires_at: expiresAt, revoked_at: null, source } }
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
export function createPartnerKeys ({ dir = null, now = () => Date.now(), log = () => {} } = {}) {
  let byId = new Map(), loadedAt = -Infinity, mtime = null
  let readOnce = false // the keys file read cleanly the last time it was there
  const buckets = new Map() // key id -> { sec, n, slots }

  function load () {
    if (!dir) return
    if (now() - loadedAt < RELOAD_MS) return
    loadedAt = now()
    let st = null
    // A file that is gone is no keys, for requests; for the webhooks it is 'unloaded' (state() below), never 'revoked'.
    try { st = fs.statSync(path.join(dir, KEYS_FILE)) } catch (e) { if (e.code === 'ENOENT') { byId = new Map(); mtime = null; readOnce = false; return } }
    if (st && mtime === st.mtimeMs) return
    try {
      const j = readKeysFile(dir)
      byId = new Map(j.keys.filter((k) => k && /^[0-9a-f]{8}$/.test(k.id) && /^sha256:[0-9a-f]{64}$/.test(k.hash)).map((k) => [k.id, k]))
      mtime = st ? st.mtimeMs : null
      readOnce = true
    } catch (e) {
      // A file the site cannot read keeps the keys it last read: a torn edit must not lock every partner out.
      log(`[partner-keys] ${String(e && e.message || e).slice(0, 160)}`)
    }
  }

  /**
   * The key a request carries: null when it carries none; otherwise { ok: true, key } or { ok: false, status, error }.
   */
  function fromRequest (req) {
    const raw = req.headers[KEY_HEADER]
    if (raw == null) return null
    load()
    const m = KEY_RE.exec(String(raw).trim())
    if (!m) return { ok: false, status: 401, error: 'X-POS-Key is not a key of this server' }
    const rec = byId.get(m[1])
    const a = Buffer.from(hashKey(String(raw).trim())), b = Buffer.from(rec ? rec.hash : 'sha256:' + '0'.repeat(64))
    if (!rec || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, status: 401, error: 'X-POS-Key is not a key of this server' }
    if (rec.revoked_at) return { ok: false, status: 401, error: 'this key was revoked; ask hello@proofofstock.com' }
    // An expiry that does not read as a time is taken as passed: a key never outlives a date nobody can read.
    if (rec.expires_at != null && !(Date.parse(rec.expires_at) > now())) return { ok: false, status: 401, error: `this key expired at ${rec.expires_at}; ask hello@proofofstock.com` }
    return { ok: true, key: { id: rec.id, name: rec.name, units_per_minute: Number.isInteger(rec.units_per_minute) && rec.units_per_minute > 0 ? rec.units_per_minute : DEFAULT_UNITS_PER_MINUTE, webhooks_max: Number.isInteger(rec.webhooks_max) && rec.webhooks_max >= 0 ? rec.webhooks_max : DEFAULT_WEBHOOKS_MAX } }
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
    if (!rec) return readOnce ? 'unknown' : 'unloaded'
    if (rec.revoked_at) return 'revoked'
    if (rec.expires_at != null && !(Date.parse(rec.expires_at) > now())) return 'expired'
    return 'active'
  }
  /** Whether the server holds any keys: the partner tier is on only then. */
  const enabled = () => { load(); return byId.size > 0 }
  return { fromRequest, charge, active, state, enabled, header: KEY_HEADER }
}
