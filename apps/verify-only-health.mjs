// @ts-check
// apps/verify-only-health.mjs: how the chains served for verify alone stand (apps/stocks-verify-only.mjs), written by the
// site for stp-health, which tells the owner (scripts/stocks/verify-only-alerts.mjs).
//
// ⚠ A FILE ON THE HOST, NOT AN ANSWER. It says how the reading behind the answers does, which is the operator's business:
//   it is kept beside the lists of these chains (STP_CO_ISSUERS_DIR), as the limits' file is beside the visit counter,
//   and no route serves it. Counts, times, a few listed symbols and a short fingerprint of each token the nodes disagree
//   about: no address, no node's url, no caller.
// ⚠ ONLY WHILE A CHAIN IS ON. With both switches off nothing is written, and what an earlier run left is removed.
// ⚠ A STATE THAT COMES AND GOES IS ONE STATE. It began when it was first seen, and has ended only once nothing of it was
//   seen for CLEAR_MS: neither its age nor its end is begun again by one good look or one bad one.
// ⚠ A RESTART FORGETS. The times are the process's own: a state is as old as this process has seen it, and good only once
//   this process has seen it good for CLEAR_MS. So a restart neither tells nor clears anything by itself. The tokens the
//   nodes disagree about are the exception: the next process takes them over from this file (disputesBefore).
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { LOCK_FRESH_MS } from '../evm/core/stocks/chain-lock.mjs'

/** One state of a chain: bad since, good since (null while it is bad), and what the alert says about it. */
/** @typedef {{ bad_since: number | null, good_since: number | null, detail: Record<string, unknown> }} Standing */
/** What a look at a chain found: per state, whether it is bad now and what to say. A state left out was not judged. */
/** @typedef {Record<string, { bad: boolean, detail: Record<string, unknown> }>} Look */
/** `disputes_since`: per chain, since when no disagreement between nodes was forgotten, the runs before this one included. */
/** @typedef {{ at: number, started_at: number, chains: Record<string, Record<string, Standing>>, disputes_since?: Record<string, number> }} Health */

export const HEALTH_FILE_NAME = 'verify-only-health.json'
const SCHEMA = 1
/** Larger is not ours: not read. */
const MAX_BYTES = 256 * 1024
/** A state has ended when it was not seen for this long: two passes of stp-health. */
export const CLEAR_MS = 30 * 60e3

/**
 * The states of each chain, from one look to the next.
 * @param {() => number} now
 */
export function createStandings (now) {
  const started = now()
  /** @type {Map<string, Map<string, Standing>>} */
  const chains = new Map()
  return {
    /** @param {string} chain @param {Look} look */
    note (chain, look) {
      const t = now(), had = chains.get(chain) || new Map()
      /** @type {Map<string, Standing>} */
      const next = new Map()
      for (const [name, { bad, detail }] of Object.entries(look)) {
        const s = had.get(name) || { bad_since: null, good_since: null }
        const good = bad ? null : s.good_since ?? t
        next.set(name, { bad_since: bad ? s.bad_since ?? t : good !== null && t - good >= CLEAR_MS ? null : s.bad_since, good_since: good, detail })
      }
      chains.set(chain, next)
    },
    /** @returns {Health} */
    health: () => ({ at: now(), started_at: started, chains: Object.fromEntries([...chains].map(([c, m]) => [c, Object.fromEntries(m)])) }),
  }
}

/** @param {string} dir */
export const healthFile = (dir) => path.join(dir, HEALTH_FILE_NAME)

/**
 * Written whole or not at all. Never throws: false when it could not be.
 * @param {string} file @param {Health} health
 */
export function writeHealth (file, health) {
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify({ schema: SCHEMA, ...health }), { mode: 0o600 })
    fs.renameSync(tmp, file)
    return true
  } catch (_) {
    try { fs.rmSync(tmp, { force: true }) } catch (_) { /* nothing was left */ }
    return false
  }
}

/** No chain is on: what an earlier run left would read as a site that stopped looking. @param {string | null} dir */
export function forgetHealth (dir) {
  if (dir) { try { fs.rmSync(healthFile(dir), { force: true }) } catch (_) { /* stp-health then says that it is old */ } }
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** @param {unknown} v */
const timeOf = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

/**
 * The file as stp-health reads it. `none`: there is no file, so no chain is on. `why`: there is one and it is not read.
 * @param {string} file
 * @returns {{ none: true } | { why: string } | { health: Health }}
 */
export function readHealth (file) {
  /** @type {unknown} */
  let j
  try {
    if (fs.statSync(file).size > MAX_BYTES) return { why: 'too large' }
    j = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    const code = e instanceof Error && 'code' in e ? String(e.code) : ''
    return code === 'ENOENT' ? { none: true } : { why: code || 'not JSON' }
  }
  const at = isObject(j) ? timeOf(j.at) : null, started = isObject(j) ? timeOf(j.started_at) : null
  if (!isObject(j) || j.schema !== SCHEMA || at === null || started === null || !isObject(j.chains)) return { why: 'another shape' }
  /** @type {Health['chains']} */
  const chains = {}
  for (const [c, states] of Object.entries(j.chains)) {
    if (!isObject(states)) return { why: 'another shape' }
    chains[c] = {}
    for (const [name, s] of Object.entries(states)) {
      if (!isObject(s)) return { why: 'another shape' }
      chains[c][name] = { bad_since: timeOf(s.bad_since), good_since: timeOf(s.good_since), detail: isObject(s.detail) ? s.detail : {} }
    }
  }
  /** @type {Record<string, number>} */
  const since = {}
  for (const [c, v] of Object.entries(isObject(j.disputes_since) ? j.disputes_since : {})) { const from = timeOf(v); if (from !== null) since[c] = from }
  return { health: { at, started_at: started, chains, disputes_since: since } }
}

/** A token as the file names it: the start of a hash of its address, never the address. @param {string} address */
export const fingerprint = (address) => createHash('sha256').update(address).digest('hex').slice(0, 12)
/** More tokens in dispute than this are not ours: no list is so long. */
export const DISPUTES_MAX = 5_000
/**
 * The tokens of a chain the run before left in dispute, and since when none was forgotten. Null when that is not known: no
 * file, one that is not read, one of another shape, or one so old that a disagreement would be forgotten in that time.
 * @param {string | null} dir @param {string} chain @param {number} now
 * @returns {{ ids: string[], since: number } | null}
 */
export function disputesBefore (dir, chain, now) {
  const r = dir ? readHealth(healthFile(dir)) : null
  if (!r || !('health' in r)) return null
  const since = r.health.disputes_since?.[chain], split = r.health.chains[chain]?.split
  if (since === undefined || since > now || now - r.health.at > LOCK_FRESH_MS) return null
  // Not judged by that run: it knew of none, and had not been at it for long enough to say so.
  if (!split) return { ids: [], since }
  const ids = split.detail.ids
  if (!Array.isArray(ids) || ids.length > DISPUTES_MAX || !ids.every((x) => typeof x === 'string' && /^[0-9a-f]{12}$/.test(x)) || (split.good_since === null) !== ids.length > 0) return null
  return { ids, since }
}
