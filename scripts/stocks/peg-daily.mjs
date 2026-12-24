#!/usr/bin/env node
// scripts/stocks/peg-daily.mjs: the daily summaries the paid history series is served from (apps/stocks-series.mjs).
//
// One file per chain per UTC day, <root>/stock-peg/daily/peg-daily-YYYY-MM-DD.json, built from that day's readings
// (stock-peg-YYYY-MM-DD.jsonl, written by scripts/stocks/stock-peg.mjs every 15 minutes). Per token: the day and each of
// its 24 UTC hours, as aggregates only: the premium over the issuer's reference (median, min, max), the deepest eligible
// pool's liquidity, the number of eligible pools, the age of the reference, and why a premium was refused.
//
// ⚠ A REQUEST NEVER SCANS A DAY FILE. A day of readings is tens of megabytes; a month of them per request would be a
//   denial of service anyone could buy for a cent. The site reads only these summaries, a few hundred kilobytes a day.
// ⚠ A SUMMARY NAMES WHAT IT WAS BUILT FROM. `source` carries the day file's size and SHA-256, the same hash the day's
//   anchor manifest commits to Bitcoin (scripts/stocks/anchor.mjs), so a buyer can tie every number to the anchored file.
//   Only a summary built after the day settled is `complete`; today's, and one built while the last run of the day may
//   still have been writing, are `complete: false` and are rebuilt by a later run.
// ⚠ DERIVED, NEVER A SOURCE. Deleting daily/ loses nothing: the next runs rebuild it from the day files. Nothing else
//   reads it, and the recorder never does.
// ⚠ BOUNDED. A run builds today, then at most --max-days older days that have no complete summary, newest first: one
//   run never reads the whole archive, and a host with months of readings backfills two weeks of days an hour.
//
// Usage: node scripts/stocks/peg-daily.mjs --chain=base|robinhood [--root=<data root>] [--max-days=14] [--day=YYYY-MM-DD]
//   --day builds that one day and nothing else (an operator's rebuild).
// Prints one line per day built: the day, how many tokens and rows, complete or not. No values: aggregates of the
// summaries are for the operator's local report, never for git.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import readline from 'node:readline'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { dataRoot } from './data-roots.mjs'
import { quarantined, ageUnknown } from '../../evm/core/stocks/quarantine.mjs'
import { chainsFor, chainWords } from '../../evm/core/stocks/chains.mjs'

export const DAILY_FORMAT = 'proofofstock-peg-daily/1'
export const DAILY_DIR = 'daily'
/** A day is settled this long after its end: the last recorder run of the day writes into it until about 23:59 + 10 min. */
export const SETTLE_MS = 30 * 60e3
export const MAX_DAYS_PER_RUN = 14
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_FILE_RE = /^stock-peg-(\d{4}-\d{2}-\d{2})\.jsonl(\.gz)?$/
const day = (ms) => new Date(ms).toISOString().slice(0, 10)
export const dailyName = (d) => `peg-daily-${d}.json`

const median = (xs) => {
  if (!xs.length) return null
  const v = [...xs].sort((a, b) => a - b), m = v.length >> 1
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}
const r6 = (x) => (x == null ? null : Math.round(x * 1e6) / 1e6)
const r0 = (x) => (x == null ? null : Math.round(x))
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/** An empty bucket: the raw values of one token over one hour or one day. */
const bucket = () => ({ n: 0, prem: [], liq: [], pools: [], age: [], refused: {} })
function add (b, row) {
  b.n++
  const p = num(row.premium)
  if (p != null) b.prem.push(p)
  const top = row.pools && Array.isArray(row.pools.top) ? row.pools.top[0] : null
  const liq = top ? num(top.liquidity_usd) : null
  if (liq != null) b.liq.push(liq)
  const el = row.pools ? num(row.pools.eligible) : null
  if (el != null) b.pools.push(el)
  // A reference age the recorder did not yet track (09.11, evm/core/stocks/quarantine.mjs ageUnknown) is left out.
  const age = row.reference && !ageUnknown(row) ? num(row.reference.age_s) : null
  if (age != null && age >= 0) b.age.push(age)
  if (row.premium_refused) b.refused[row.premium_refused] = (b.refused[row.premium_refused] || 0) + 1
}
/**
 * A bucket as it is stored: n readings; priced, how many had a premium; p the premium [median, min, max] as a fraction
 * (dex / reference - 1); l the deepest eligible pool's liquidity in USD [median, min]; e eligible pools [median, max];
 * a the reference age in seconds [median, max]; r the refusals by reason. Null where nothing was read in it.
 */
export function aggregate (b) {
  if (!b || !b.n) return null
  return {
    n: b.n,
    priced: b.prem.length,
    p: b.prem.length ? [r6(median(b.prem)), r6(Math.min(...b.prem)), r6(Math.max(...b.prem))] : null,
    l: b.liq.length ? [r0(median(b.liq)), r0(Math.min(...b.liq))] : null,
    e: b.pools.length ? [median(b.pools), Math.max(...b.pools)] : null,
    a: b.age.length ? [r0(median(b.age)), r0(Math.max(...b.age))] : null,
    ...(Object.keys(b.refused).length ? { r: b.refused } : {})
  }
}

/**
 * A summary of one day, fed one row at a time (a day file is never held whole). Rows outside the day, without a token,
 * or under quarantine (evm/core/stocks/quarantine.mjs) are left out and counted.
 */
export function createSummarizer (d) {
  const start = Date.parse(d + 'T00:00:00Z'), end = start + 864e5
  const tokens = new Map()
  const runs = new Set()
  let used = 0, outside = 0, quarantinedRows = 0
  function push (row) {
    const t = Date.parse(row && row.observed_at)
    const addr = row && typeof row.token_address === 'string' ? row.token_address.toLowerCase() : null
    if (!addr || !/^0x[0-9a-f]{40}$/.test(addr) || !Number.isFinite(t) || t < start || t >= end) { outside++; return }
    if (quarantined(row, t)) { quarantinedRows++; return }
    let e = tokens.get(addr)
    if (!e) { e = { symbol: null, day: bucket(), hours: Array.from({ length: 24 }, bucket) }; tokens.set(addr, e) }
    if (typeof row.symbol === 'string') e.symbol = row.symbol
    add(e.day, row)
    add(e.hours[new Date(t).getUTCHours()], row)
    if (row.run_id) runs.add(String(row.run_id))
    used++
  }
  function finish () {
    const out = {}
    for (const addr of [...tokens.keys()].sort()) {
      const e = tokens.get(addr)
      out[addr] = { s: e.symbol, d: aggregate(e.day), h: e.hours.map(aggregate) }
    }
    return { tokens: out, rows: used, runs: runs.size, skipped: outside, quarantined: quarantinedRows }
  }
  return { push, finish }
}

/** Summarise one day from its rows (any iterable). */
export function summarizeRows (rows, d) {
  const s = createSummarizer(d)
  for (const row of rows) s.push(row)
  return s.finish()
}

/** The day file of a day in <root>/stock-peg, plain or gzipped, or null. */
export function dayFileOf (root, d) {
  const dir = path.join(root, 'stock-peg')
  for (const f of [`stock-peg-${d}.jsonl`, `stock-peg-${d}.jsonl.gz`]) if (fs.existsSync(path.join(dir, f))) return path.join(dir, f)
  return null
}

/** Stream a day file once: its rows to `fn`, and the size and SHA-256 of its uncompressed bytes (what the anchor hashes). */
async function readDay (file, fn) {
  const hash = crypto.createHash('sha256')
  let bytes = 0
  let s = fs.createReadStream(file)
  if (file.endsWith('.gz')) { const src = s, z = zlib.createGunzip(); src.on('error', (e) => z.destroy(e)); s = src.pipe(z) }
  s.on('data', (c) => { hash.update(c); bytes += c.length })
  for await (const l of readline.createInterface({ input: s, crlfDelay: Infinity })) {
    if (!l) continue
    let o; try { o = JSON.parse(l) } catch { continue }
    if (o && typeof o === 'object') fn(o)
  }
  return { bytes, sha256: hash.digest('hex') }
}

/** Build and write one day's summary. Returns what was written, without the tokens. */
export async function buildDay ({ chain, root, day: d, now = Date.now() }) {
  if (!DAY_RE.test(d)) throw new Error('day must be YYYY-MM-DD')
  const file = dayFileOf(root, d)
  if (!file) return null
  const acc = createSummarizer(d)
  const src = await readDay(file, acc.push)
  const sum = acc.finish()
  const complete = now >= Date.parse(d + 'T00:00:00Z') + 864e5 + SETTLE_MS
  const doc = {
    format: DAILY_FORMAT, chain, day: d, built_at: new Date(now).toISOString(), complete,
    source: { file: path.basename(file).replace(/\.gz$/, ''), bytes: src.bytes, sha256: src.sha256, rows: sum.rows, runs: sum.runs, skipped: sum.skipped, quarantined: sum.quarantined },
    tokens: sum.tokens
  }
  const dir = path.join(root, 'stock-peg', DAILY_DIR)
  fs.mkdirSync(dir, { recursive: true })
  // Written whole or not at all: the site may read the file at any moment.
  const out = path.join(dir, dailyName(d)), tmp = `${out}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(doc))
  fs.renameSync(tmp, out)
  return { day: d, complete, tokens: Object.keys(doc.tokens).length, rows: sum.rows }
}

/** Whether a day already has a complete summary. A summary that cannot be read is rebuilt. */
export function isComplete (root, d) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'stock-peg', DAILY_DIR, dailyName(d)), 'utf8')).complete === true } catch (_) { return false }
}

/** The days a run builds: today if it has readings, then up to maxDays older ones without a complete summary, newest first. */
export function daysToBuild (root, { now = Date.now(), maxDays = MAX_DAYS_PER_RUN } = {}) {
  let names = []
  try { names = fs.readdirSync(path.join(root, 'stock-peg')) } catch (e) { if (e.code !== 'ENOENT') throw e }
  const days = [...new Set(names.map((f) => (DAY_FILE_RE.exec(f) || [])[1]).filter(Boolean))].sort().reverse()
  const today = day(now)
  const out = days.filter((d) => d === today)
  for (const d of days) {
    if (d >= today) continue
    if (out.length - (out[0] === today ? 1 : 0) >= maxDays) break
    if (!isComplete(root, d)) out.push(d)
  }
  return out
}

export function parseArgs (argv) {
  const out = { chain: null, root: null, maxDays: MAX_DAYS_PER_RUN, day: null }
  for (const a of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(a)
    if (!m) throw new Error(`unknown argument ${a}`)
    if (m[1] === 'chain') out.chain = m[2]
    else if (m[1] === 'root') out.root = m[2]
    else if (m[1] === 'max-days') out.maxDays = Number(m[2])
    else if (m[1] === 'day') out.day = m[2]
    else throw new Error(`unknown argument ${a}`)
  }
  if (!chainsFor('peg').includes(out.chain)) throw new Error(`--chain takes ${chainWords('peg')}`)
  if (!Number.isInteger(out.maxDays) || out.maxDays < 0 || out.maxDays > 60) throw new Error('--max-days takes 0 to 60')
  if (out.day != null && !DAY_RE.test(out.day)) throw new Error('--day takes YYYY-MM-DD')
  return out
}

export async function main (argv = process.argv.slice(2), { now = Date.now(), print = console.log } = {}) {
  const a = parseArgs(argv)
  const root = dataRoot(a.chain, { arg: a.root })
  const days = a.day ? [a.day] : daysToBuild(root, { now, maxDays: a.maxDays })
  for (const d of days) {
    const r = await buildDay({ chain: a.chain, root, day: d, now })
    print(r ? `${a.chain} ${d}: ${r.tokens} tokens, ${r.rows} rows, ${r.complete ? 'complete' : 'partial'}` : `${a.chain} ${d}: no day file`)
  }
  return days.length
}

if (isEntryPoint(import.meta.url)) {
  main().catch((e) => { console.error(`[peg-daily] ${e && e.message}`); process.exit(1) })
}
