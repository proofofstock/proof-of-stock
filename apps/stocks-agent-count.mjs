// apps/stocks-agent-count.mjs: how many AI agents used Proof of Stock in the last 30 days, for the front page and
// GET /api/status/agents (owner, 08.12). The number and its time come from the live server; nothing here holds one.
//
// WHAT AN AGENT IS (AGENT_DEFINITION, written beside the number): a program that called our MCP server, or our HTTP
// API without being a browser, the same callers the visit counter writes `mcp` and `api` rows for
// (apps/stocks-analytics.mjs). Every one counts, catalogue scanners and third-party checkers included: the owner's
// rule is not to guess which are "real". The one exclusion is ourselves, decided by the counter before this is asked:
// the host's own addresses and loopback, the addresses the host is set to skip, and our own programs by name
// (IGNORE_UA: the canary, the exam, the health check, the live invariants, the Telegram bot, the agent-test receipt check).
// A browser is never an agent here: our demo and agent-test pages call the API from a browser.
//
// ⚠ NO ADDRESS IS KEPT. An agent is HMAC-SHA256(salt, address + user agent), and what is
//   written is only which of BUCKETS (2^20) buckets that falls in: 5 hex digits. Even with the salt in hand, a bucket
//   is thousands of IPv4 addresses (2^32 / 2^20 = 4096 for an address alone, far more with a user agent), so the
//   files cannot be turned back into callers (pre-merge audit, 08.12: a 64-bit key could be, by trying every IPv4
//   address on a taken host). Distinct agents are estimated from how many buckets are filled (linear counting:
//   -m ln(1 - filled/m)), within a fraction of a percent at the sizes a day can hold. An IPv6 address is taken by its
//   /48 (one site's block: a /64 is one of 65536 a single holder may have), and one address brings at most UAS_PER_IP
//   user agents a day: past them its other user agents fold into one bucket for the address, so a client rotating
//   its user agent is not counted as many. The salt is random, made
//   once on the host in its own folder inside the counter's (agents/agents.salt, 0600, under a 0700 directory no backup takes) and
//   never leaves it: not logged, not served, not in git. One file of such keys per UTC day (agents-YYYY-MM-DD.txt),
//   each key once a day, deleted after WINDOW_DAYS. Distinct agents over the window are the distinct keys in its files.
//   Same address and user agent on two days is one agent; a new address or user agent is a new one.
//   ⚠ WITH THE SALT, ONE ADDRESS CAN BE TESTED (pre-merge re-audit, 08.12): whoever holds it can ask whether a given
//   address and user agent falls in a filled bucket on a day, and with the few thousand buckets a day fills out of 2^20,
//   a yes almost always means it called; the salt is kept, so that works on every day held. It is not rotated: a new
//   salt inside the window would count one caller twice. docs/legal.md says this plainly; do not soften it.
//   agents.since holds the day the store was made, so a young window says how young it is.
//
// RAN A CHECK (owner, 11.12, count_called_check): about all MCP traffic is discovery (initialize, tools/list), so the
// count above, which counts every caller, overstates use. A second set of the same buckets, one file a day
// (checked-YYYY-MM-DD.txt, same HMAC, same bucket, same window, same exclusions, same cap), holds the agents whose request
// on that day was a check: an MCP tools/call of a check tool (VERDICT_TOOLS) or a check route of the API (CHECK_ROUTES:
// /verify, /api/passport, /api/check_before_buy, /api/simulate), as the counter says (apps/stocks-analytics.mjs). A
// bucket goes in it only once it is in the day's agents file, so it is never more than the count above. checked.since is
// the day this set began, later than agents.since on a store from before it: until that day is over the number is null
// with "counting since <date>", and after it the days it covers are said beside it. No other field is kept.
//
// Not ready (counter off, the store cannot be opened, no day counted yet): the count is null with a reason, and the
// card on the front page shows a dash and "not counted". Never a number we did not count.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const WINDOW_DAYS = 30
// What is stored for an agent: its bucket among BUCKETS, never its hash. See the header.
export const BUCKET_BITS = 20
export const BUCKETS = 2 ** BUCKET_BITS
/** Distinct agents from filled buckets (linear counting). Exact for a few, a close estimate for many. */
export const estimate = (filled) => filled >= BUCKETS ? BUCKETS : Math.round(-BUCKETS * Math.log(1 - filled / BUCKETS))
// One day's keys, at most. Past it a new agent of the day is not written, and the count says "at least": the memory
// of a 30-day count stays bounded whatever a client rotating its address does.
export const KEYS_PER_DAY = 5000
// One address brings at most this many user agents a day; past them, one key for the address.
export const UAS_PER_IP = 4
export const COUNT_CACHE_MS = 10 * 60e3
// A not-ready answer is asked again sooner, and a store that could not be opened is tried again after this.
export const NOT_READY_CACHE_MS = 60e3
export const SALT_RETRY_MS = 10 * 60e3
export const AGENT_DEFINITION = 'An agent is a program that called our MCP server or our API (not a browser), counted once per address and user agent; catalogs and scanners included, our own monitors and tests left out.'
export const CALLED_CHECK_DEFINITION = 'Of those, the programs that ran a check: called a check tool over MCP (verify_stock_tokens, get_stock_passport, check_before_buy, simulate_buy) or a check route of the API (/verify, /api/passport, /api/check_before_buy, /api/simulate). Connecting, listing the tools and the other routes are not a check.'
const KEY = /^[0-9a-f]{5}$/
const FILE = /^agents-(\d{4}-\d{2}-\d{2})\.txt$/
const CHECKED_FILE = /^checked-(\d{4}-\d{2}-\d{2})\.txt$/

/**
 * The address an agent is keyed by: an IPv4 address as it is, an IPv6 address by its /48. A zone id (%eth0) is dropped
 * and a dotted IPv4 tail is read as its two hex groups. An IPv4-mapped address (::ffff:0:0/96) and one through the
 * well-known NAT64 prefix (64:ff9b::/96) are the IPv4 address they carry: a /48 of either prefix would fold every such
 * caller into one (pre-merge re-audit, 08.12).
 */
export function addressKey (ip) {
  let s = String(ip ?? '').trim().toLowerCase().replace(/%.*$/, '')
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(s)) return s
  const dotted = /^([0-9a-f:]*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (dotted) {
    const q = dotted.slice(2).map(Number)
    if (q.some((x) => x > 255)) return s
    s = dotted[1] + ((q[0] << 8) | q[1]).toString(16) + ':' + ((q[2] << 8) | q[3]).toString(16)
  }
  if (!s.includes(':') || !/^[0-9a-f:]+$/.test(s)) return s
  const [head, tail] = s.split('::')
  const h = head ? head.split(':') : []
  const t = tail != null ? (tail ? tail.split(':') : []) : null
  const groups = (t ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h).map((g) => parseInt(g || '0', 16))
  const prefix = groups.slice(0, 6).join(':')
  if (groups.length === 8 && (prefix === '0:0:0:0:0:65535' || prefix === '100:65435:0:0:0:0')) {
    return [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join('.')
  }
  return groups.slice(0, 3).map((g) => g.toString(16)).join(':') + '::/48'
}

export function createAgentCount ({ dir = null, now = () => Date.now(), log = (m) => console.log(m) } = {}) {
  let salt = null, saltError = null, saltTried = 0, born = null, checkedBorn = null
  const said = new Set()
  const sayOnce = (m) => { if (!said.has(m)) { said.add(m); log(m) } }
  const day = () => new Date(now()).toISOString().slice(0, 10)
  const fileOf = (d) => path.join(dir, `agents-${d}.txt`)
  const checkedFileOf = (d) => path.join(dir, `checked-${d}.txt`)

  /**
   * The host's salt: made once, read at first use. A new salt makes the old keys unlinkable, so they are deleted, and
   * the store's first day (agents.since) is today. Written whole beside it, then linked in, so a crash never leaves a
   * half-written salt; an empty one (a crash in an older way) is made again. A failure is tried again after
   * SALT_RETRY_MS.
   */
  function openSalt () {
    if (salt || !dir) return
    if (saltError && now() - saltTried < SALT_RETRY_MS) return
    saltTried = now()
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      const f = path.join(dir, 'agents.salt')
      const sinceFile = path.join(dir, 'agents.since')
      try { if (fs.statSync(f).size === 0) fs.rmSync(f) } catch (e) { if (e.code !== 'ENOENT') throw e }
      let made = false
      const tmp = path.join(dir, `agents.salt.${process.pid}.tmp`)
      try {
        fs.writeFileSync(tmp, crypto.randomBytes(32).toString('hex') + '\n', { mode: 0o600 })
        try { fs.linkSync(tmp, f); made = true } catch (e) { if (e.code !== 'EEXIST') throw e }
      } finally { fs.rmSync(tmp, { force: true }) }
      const text = fs.readFileSync(f, 'utf8').trim()
      if (!/^[0-9a-f]{64}$/.test(text)) throw new Error('the salt file is not 64 hex digits')
      if (made) {
        for (const n of fs.readdirSync(dir)) if (FILE.test(n) || CHECKED_FILE.test(n)) fs.rmSync(path.join(dir, n), { force: true })
        fs.writeFileSync(sinceFile, day() + '\n', { mode: 0o600 })
        fs.writeFileSync(path.join(dir, 'checked.since'), day() + '\n', { mode: 0o600 })
      }
      let since = null
      try { since = fs.readFileSync(sinceFile, 'utf8').trim() } catch { /* a store from before agents.since */ }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(since || '')) {
        // A store older than its since file: its first day is its oldest day file, or today.
        since = fs.readdirSync(dir).map((n) => FILE.exec(n)?.[1]).filter(Boolean).sort()[0] || day()
        fs.writeFileSync(sinceFile, since + '\n', { mode: 0o600 })
      }
      born = since
      // The "ran a check" set's first day: a store from before it starts it today, never back-dated to agents.since.
      const checkedSinceFile = path.join(dir, 'checked.since')
      let cs = null
      try { cs = fs.readFileSync(checkedSinceFile, 'utf8').trim() } catch { /* a store from before the set */ }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cs || '')) {
        cs = fs.readdirSync(dir).map((n) => CHECKED_FILE.exec(n)?.[1]).filter(Boolean).sort()[0] || day()
        fs.writeFileSync(checkedSinceFile, cs + '\n', { mode: 0o600 })
      }
      checkedBorn = cs
      salt = Buffer.from(text, 'hex')
      saltError = null
    } catch (e) {
      // The reason, never the salt.
      saltError = String(e && (e.code || e.message) || e).slice(0, 80)
      sayOnce(`[agents] the 30-day store cannot be opened: ${saltError}`)
    }
  }

  let today = null, keys = new Set(), full = false, broken = false
  // The day's "ran a check" buckets: each one is also in keys.
  let checkedKeys = new Set(), checkedFull = false, checkedBroken = false
  // Per address of the day: how many user agents it brought, by a keyed hash of the address, in memory only.
  let perIp = new Map()
  /** Today's keys from today's file, so a restart neither counts an agent twice nor forgets one. */
  function roll (d) {
    if (d === today) return
    today = d; keys = new Set(); perIp = new Map(); full = false; broken = false; cache = null
    checkedKeys = new Set(); checkedFull = false; checkedBroken = false
    try { for (const l of fs.readFileSync(fileOf(d), 'utf8').split('\n')) if (KEY.test(l)) keys.add(l) } catch { /* a new day */ }
    try { for (const l of fs.readFileSync(checkedFileOf(d), 'utf8').split('\n')) if (KEY.test(l) && keys.has(l)) checkedKeys.add(l) } catch { /* a new day */ }
    full = keys.size >= KEYS_PER_DAY
    checkedFull = checkedKeys.size >= KEYS_PER_DAY
    prune(d)
  }
  function prune (d) {
    const cutoff = new Date(Date.parse(d + 'T00:00:00Z') - (WINDOW_DAYS - 1) * 86400e3).toISOString().slice(0, 10)
    try { for (const n of fs.readdirSync(dir)) { const m = FILE.exec(n) || CHECKED_FILE.exec(n); if (m && m[1] < cutoff) fs.rmSync(path.join(dir, n), { force: true }) } } catch { /* nothing to prune */ }
  }

  /**
   * The "ran a check" part of a counted status: { count_called_check, called_check_since, called_check_days,
   * called_check_at_least, called_check_definition }, or count_called_check null with called_check_reason while the
   * set's first day is not over ("counting since <date>") or its files cannot be read. Over the same window as the
   * count, from the later of its start and checked.since; a bucket is counted only if the same day's agents hold it.
   */
  function calledCheck (main) {
    const definition = CALLED_CHECK_DEFINITION
    const d = day()
    const since = checkedBorn && checkedBorn > main.since ? (checkedBorn > d ? d : checkedBorn) : main.since
    const notYet = { count_called_check: null, called_check_reason: `counting since ${since}`, called_check_since: since, called_check_definition: definition }
    if (!checkedBorn || since >= d) return notYet
    try {
      const all = new Set()
      let atLeast = checkedFull
      for (const n of fs.readdirSync(dir).sort()) {
        const m = CHECKED_FILE.exec(n)
        if (!m || m[1] < since || m[1] > d) continue
        let agentsOfDay = new Set()
        try { for (const l of fs.readFileSync(fileOf(m[1]), 'utf8').split('\n')) if (KEY.test(l)) agentsOfDay.add(l) } catch { agentsOfDay = new Set() }
        let k = 0
        for (const l of fs.readFileSync(path.join(dir, n), 'utf8').split('\n')) if (KEY.test(l) && agentsOfDay.has(l)) { all.add(l); k++ }
        if (k >= KEYS_PER_DAY) atLeast = true
      }
      const days = Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(since + 'T00:00:00Z')) / 86400e3) + 1
      // Never more than the count it is a part of: the same buckets, read the same way, can only be fewer.
      return { count_called_check: Math.min(estimate(all.size), main.count), called_check_since: since, called_check_days: days, called_check_at_least: atLeast || checkedBroken, called_check_definition: definition }
    } catch (e) {
      sayOnce(`[agents] cannot read the checks: ${String(e && (e.code || e.message)).slice(0, 80)}`)
      return { count_called_check: null, called_check_reason: 'the checks could not be read', called_check_since: since, called_check_definition: definition }
    }
  }

  let cache = null
  return {
    /**
     * One request from a caller the counter already decided to count (an MCP request, a program on the API).
     * `checked`: the request ran a check (see the header); only then is the agent's bucket put in the day's second set.
     */
    add (ip, ua, checked = false) {
      if (!dir) return
      openSalt()
      if (!salt) return
      roll(day())
      if (broken) return
      const a = addressKey(ip)
      // The bucket: the first BUCKET_BITS bits of the keyed hash, as 5 hex digits. Nothing longer is written.
      const mac = (...parts) => { const h = crypto.createHmac('sha256', salt); parts.forEach((p, i) => { if (i) h.update('\n'); h.update(p) }); return h.digest('hex').slice(0, BUCKET_BITS / 4) }
      let k = mac(a, String(ua ?? '').slice(0, 300))
      if (!keys.has(k)) {
        // In memory only, and whole: two addresses sharing a bucket must not share a cap.
        const ipk = crypto.createHmac('sha256', salt).update(a).digest('hex')
        const seen = perIp.get(ipk) || 0
        if (seen >= UAS_PER_IP) k = mac(a, '\u0000any user agent')
        else if (perIp.size < KEYS_PER_DAY) perIp.set(ipk, seen + 1)
      }
      if (!keys.has(k)) {
        if (keys.size >= KEYS_PER_DAY) { full = true; return }
        try { fs.appendFileSync(fileOf(today), k + '\n', { mode: 0o600 }); keys.add(k) } catch (e) {
          // Not written: no more tries today, so a full disk is not asked again on every request.
          broken = true
          sayOnce(`[agents] cannot write the day's keys: ${String(e && (e.code || e.message)).slice(0, 80)}`)
          return
        }
      }
      // The same bucket, in the day's "ran a check" set: only a check, and only a bucket already in the day's agents.
      if (checked !== true || checkedBroken || checkedKeys.has(k)) return
      if (checkedKeys.size >= KEYS_PER_DAY) { checkedFull = true; return }
      try { fs.appendFileSync(checkedFileOf(today), k + '\n', { mode: 0o600 }); checkedKeys.add(k) } catch (e) {
        checkedBroken = true
        sayOnce(`[agents] cannot write the day's checks: ${String(e && (e.code || e.message)).slice(0, 80)}`)
      }
    },

    /**
     * { count, as_of, window_days, days_counted, since, last_day (the newest day with an agent), at_least, definition } from the day files of the window, or
     * { count: null, reason, definition } when there is nothing honest to show. Read again at most every COUNT_CACHE_MS.
     */
    status () {
      if (cache && now() - cache.at < (cache.body.count == null ? NOT_READY_CACHE_MS : COUNT_CACHE_MS)) return cache.body
      const definition = AGENT_DEFINITION
      let body
      if (!dir) body = { count: null, reason: 'the counter is off on this server', definition }
      else {
        openSalt()
        if (!salt) body = { count: null, reason: 'the 30-day store could not be opened', definition }
        else {
          const d = day()
          roll(d)
          const from = new Date(Date.parse(d + 'T00:00:00Z') - (WINDOW_DAYS - 1) * 86400e3).toISOString().slice(0, 10)
          // The window counted: from the store's first day, or the window's start if the store is older.
          const since = born && born > from ? (born > d ? d : born) : from
          const daysCounted = Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(since + 'T00:00:00Z')) / 86400e3) + 1
          const all = new Set()
          const days = []
          let atLeast = full
          try {
            for (const n of fs.readdirSync(dir).sort()) {
              const m = FILE.exec(n)
              if (!m || m[1] < from || m[1] > d) continue
              let k = 0
              for (const l of fs.readFileSync(path.join(dir, n), 'utf8').split('\n')) if (KEY.test(l)) { all.add(l); k++ }
              if (k) days.push(m[1])
              if (k >= KEYS_PER_DAY) atLeast = true
            }
            body = days.length
              ? { count: estimate(all.size), as_of: new Date(now()).toISOString(), window_days: WINDOW_DAYS, days_counted: daysCounted, since, last_day: days[days.length - 1], at_least: atLeast, definition }
              : { count: null, reason: 'no day has been counted yet', definition }
          } catch (e) {
            body = { count: null, reason: 'the 30-day store could not be read', definition }
            sayOnce(`[agents] cannot read the store: ${String(e && (e.code || e.message)).slice(0, 80)}`)
          }
        }
      }
      if (body.count == null) body = { ...body, count_called_check: null, called_check_reason: body.reason, called_check_definition: CALLED_CHECK_DEFINITION }
      else body = { ...body, ...calledCheck(body) }
      cache = { at: now(), body }
      return body
    },
  }
}

// The front page shows this count in the hero's card (apps/stocks-trust-strip.mjs, owner 09.12): one number for one
// thing, so the line that showed it under "Ask it from your agent" was folded into the card.
