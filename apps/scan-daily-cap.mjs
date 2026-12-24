// @ts-check
// apps/scan-daily-cap.mjs: at most SCAN_DAILY_WALLETS distinct wallets scanned from one caller in a UTC day (owner,
// 22.12: "a wallet scan from one IP, no more than 5 addresses a day"), across the /scan page, POST /api/scan_wallet and
// the MCP tool scan_wallet, both chains alike. A caller is the rate limit's key (an address; IPv6 by its /56).
//
// - A wallet already scanned today by the same caller may be scanned again: only a new wallet counts.
// - A live pass or a partner key (30-day keys too) is never asked: they pay (the site does not call the cap for them).
// - A scan that read no chain gives its wallet back, as it gives back its units.
//
// ⚠ NO ADDRESS AND NO WALLET IS KEPT. The table holds HMAC-SHA256 digests under a salt drawn at random for each UTC
//   day, in memory only: the caller's key → the digests of (caller, wallet) it scanned today. Nothing is written; a new
//   day draws a new salt and clears the table; a restart starts it empty, so a restart gives everyone a fresh count for
//   the rest of the day (accepted: the cap is a brake on mass scanning, not a ledger).
// ⚠ BOUNDED. At most CLIENTS_MAX callers a day. Past that the cap stops asking new callers (counted as `capped`), rather
//   than letting strangers share a slot and refuse each other: a flood from that many addresses is the network-level
//   limits' to stop, not this table's.
// ⚠ BEHIND ITS SWITCH (apps/rule-modes.mjs, STP_MODE_SCAN_DAILY: shadow by default). The cap answers what it would do;
//   the route decides with the mode, and in shadow serves the scan and only counts it.
import crypto from 'node:crypto'

export const SCAN_DAILY_WALLETS = 5
export const CLIENTS_MAX = 100_000
const DAY_MS = 86_400_000
const dayOf = (/** @type {number} */ t) => new Date(t).toISOString().slice(0, 10)

/** The words of a refusal at the cap: what the limit is, when it resets, and the way out. */
export const dailyCapText = (/** @type {number} */ max = SCAN_DAILY_WALLETS) => `${max} wallets a day from one address; this one resets at 00:00 UTC. A pass lifts it.`

/**
 * @typedef {{ ok: true, added: boolean } | { ok: false, resetAt: string, retryS: number }} Take
 * @param {{ max?: number, clientsMax?: number, now?: () => number, salt?: () => Buffer }} [opts]
 */
export function createScanDailyCap ({ max = SCAN_DAILY_WALLETS, clientsMax = CLIENTS_MAX, now = Date.now, salt = () => crypto.randomBytes(32) } = {}) {
  if (!Number.isInteger(max) || max < 1) throw new Error('the daily wallet cap must be a whole number of at least 1')
  /** @type {string | null} */
  let day = null
  /** @type {Buffer} */
  let key = Buffer.alloc(0)
  /** @type {Map<string, Set<string>>} */
  let table = new Map() // digest of the caller → Set of digests of (caller, wallet)
  let capped = 0
  function today () {
    const d = dayOf(now())
    if (d !== day) { day = d; key = salt(); table = new Map(); capped = 0 }
    return d
  }
  const h = (/** @type {unknown[]} */ ...parts) => crypto.createHmac('sha256', key).update(parts.map(String).join('\u0000')).digest('base64url').slice(0, 16)
  /** The UTC midnight that ends today, as an ISO time, and the seconds until it. */
  function resetOf () {
    const t = now(), at = Date.parse(dayOf(t) + 'T00:00:00Z') + DAY_MS
    return { resetAt: new Date(at).toISOString(), retryS: Math.max(1, Math.ceil((at - t) / 1000)) }
  }
  return {
    max,
    /**
     * Take `wallet` for `client` today: { ok: true, added } (a wallet of today's again, added false; or a new one within
     * the cap, now counted, added true), or { ok: false, resetAt, retryS } past the cap (nothing counted).
     */
    /**
     * @param {string} client
     * @param {string} wallet
     * @returns {Take}
     */
    take (client, wallet) {
      today()
      const c = h('c', client), w = h('w', client, String(wallet).toLowerCase())
      let set = table.get(c)
      if (set && set.has(w)) return { ok: true, added: false }
      if (!set) {
        if (table.size >= clientsMax) { capped++; return { ok: true, added: false } }
        set = new Set(); table.set(c, set)
      }
      if (set.size >= max) return { ok: false, ...resetOf() }
      set.add(w)
      return { ok: true, added: true }
    },
    /** Give a wallet back (a scan that read no chain): it no longer counts. */
    /** @param {string} client @param {string} wallet */
    giveBack (client, wallet) {
      if (day !== dayOf(now())) return
      const c = h('c', client), set = table.get(c)
      if (!set) return
      set.delete(h('w', client, String(wallet).toLowerCase()))
      if (!set.size) table.delete(c)
    },
    /** For the tests and /api/status: sizes only. */
    sizes: () => ({ clients: table.size, wallets: [...table.values()].reduce((n, s) => n + s.size, 0), capped }),
    /** For the tests: every string the table holds, to show no address or wallet is among them. */
    dump: () => JSON.stringify([...table].map(([c, s]) => [c, [...s]])),
  }
}
