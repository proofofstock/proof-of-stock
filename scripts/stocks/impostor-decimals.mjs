// scripts/stocks/impostor-decimals.mjs: the decimals() of each look-alike in the public window, read from the chain
// and kept in <root>/stock-peg/impostor-decimals.json, so /tokenlist-impostors.json can list it (a token list entry
// needs its decimals; coordinator, 19.12: the list was empty in production because the pool book holds decimals only for
// tokens with a pool).
//
// New cases carry their decimals in the case row already (text-read-all.mjs). This file fills the rest: the hourly
// look-alike run calls fillDecimals() after its public files, within DECIMALS_PER_RUN addresses, and the same function
// run by hand backfills the current window once:
//
//   node scripts/stocks/impostor-decimals.mjs --chain=base [--budget=300]
//
// Bounded: at most `budget` addresses a call (never more than DECIMALS_MAX_BUDGET), through the chain's public RPC, one
// pinned block (text-read-all.mjs: a token that breaks fails alone). An address that gave no uint8 is tried again only
// after RETRY_AFTER_MS, at most RETRY_TRIES times; one this run could not ask is not a try, it waits for the next. The file
// keeps only addresses on the current list.
import fs from 'node:fs'
import path from 'node:path'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { rpcUrlOf, ONCHAIN } from './onchain-pools.mjs'
import { decodeDecimals } from './text-evidence.mjs'
import { readAll } from './text-read-all.mjs'
import { bytesOf } from './text-batch.mjs'
import { inPublicWindow } from '../../apps/stocks-impostors-public.mjs'
import { dataRoot } from './data-roots.mjs'

export const DECIMALS_FILE = 'impostor-decimals.json'
/** Addresses read in one hourly run. */
export const DECIMALS_PER_RUN = 300
/** The most one call may read, whatever --budget says. */
export const DECIMALS_MAX_BUDGET = 2000
export const RETRY_AFTER_MS = 6 * 3600e3
export const RETRY_TRIES = 3
const ADDRESS_RE = /^0x[0-9a-f]{40}$/

/** The file as { decimals: { address: n }, failed: { address: { tries, at } } }; empty when absent or not ours. */
export function readDecimalsFile (root) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, 'stock-peg', DECIMALS_FILE), 'utf8'))
    const decimals = {}, failed = {}
    for (const [a, d] of Object.entries(j.decimals || {})) if (ADDRESS_RE.test(a) && Number.isInteger(d) && d >= 0 && d <= 255) decimals[a] = d
    for (const [a, f] of Object.entries(j.failed || {})) if (ADDRESS_RE.test(a) && f && Number.isInteger(f.tries) && Number.isFinite(f.at)) failed[a] = { tries: f.tries, at: f.at }
    // The last run that reached the chain (or had nothing to ask), and the last run's error: /api/status, stp-health.
    const okAt = Date.parse(j.ok_at || '')
    return { decimals, failed, ok_at: Number.isFinite(okAt) ? new Date(okAt).toISOString() : null, error: typeof j.error === 'string' ? j.error.slice(0, 200) : null, waiting: Number.isInteger(j.waiting) && j.waiting >= 0 ? j.waiting : null }
  } catch (_) { return { decimals: {}, failed: {}, ok_at: null, error: null, waiting: null } }
}

/**
 * THE ONE PREDICATE for what the impostor token list still lacks (outside review of #656: the page and the alert used two):
 * the look-alikes of `items` (already the public window) with no decimals from any source (`known`), split into those
 * the filler still asks (`waiting`) and those it has given up on (`given_up`, RETRY_TRIES failed reads). The page says
 * "filling" only while some wait, "stalled" when all that lack decimals are given up; stp-health alerts on given_up at
 * once and on waiting once no run reached the chain for its limit.
 */
export function decimalsGap ({ items, known, failed = {} }) {
  let waiting = 0, givenUp = 0
  for (const it of items || []) {
    const a = String(it && it.address || '').toLowerCase()
    if (!ADDRESS_RE.test(a) || known(a)) continue
    if (failed[a] && failed[a].tries >= RETRY_TRIES) givenUp++; else waiting++
  }
  return { waiting, given_up: givenUp }
}

/**
 * The addresses to ask this time: on the list, in the public window, not known, not given up on or waiting a retry. Those that
 * broke among the others and had no turn alone yet (a `failed` entry with no try) come last: a crowd of them does not keep the
 * ones never asked out of the budget.
 */
export function toAsk ({ items, file, now, budget }) {
  const out = [], again = []
  for (const it of items || []) {
    const a = String(it && it.address || '').toLowerCase()
    if (!ADDRESS_RE.test(a) || Object.hasOwn(file.decimals, a) || !inPublicWindow(it, now)) continue
    const f = file.failed[a]
    if (f && f.tries === 0) { again.push(a); continue }
    if (f && (f.tries >= RETRY_TRIES || now - f.at < RETRY_AFTER_MS)) continue
    out.push(a)
    if (out.length >= budget) break
  }
  return [...out, ...again].slice(0, budget)
}

/**
 * Read decimals() for up to `budget` look-alikes of `items` that lack it, and write the file. Never throws: a chain it
 * cannot reach leaves the file as it was and says so. Returns { asked, read, failed, not_read, known, error? }.
 */
export async function fillDecimals ({ root, chain, items, now = Date.now(), budget = DECIMALS_PER_RUN, fetchImpl = fetch, sleep }) {
  const file = readDecimalsFile(root)
  const onList = new Set((items || []).map((i) => String(i && i.address || '').toLowerCase()))
  // The file keeps only what is on the list now, so it never grows past the list.
  for (const a of Object.keys(file.decimals)) if (!onList.has(a)) delete file.decimals[a]
  for (const a of Object.keys(file.failed)) if (!onList.has(a)) delete file.failed[a]
  const ask = toAsk({ items, file, now, budget: Math.max(0, Math.min(DECIMALS_MAX_BUDGET, Math.floor(budget))) })
  // The chain's public node only, never the host's keyed one (STP_RPC_<CHAIN>): this job must not spend its budget.
  const { url } = rpcUrlOf(chain, {})
  let read = 0, failed = 0, notRead = 0, error = null
  if (ask.length && Object.hasOwn(ONCHAIN, chain) && url) {
    try {
      const known = [...new Set((items || []).map((i) => String(i && i.registry_address || '').toLowerCase()).filter((a) => ADDRESS_RE.test(a)))]
      const got = await readAll({ chain, asks: ['decimals'], addresses: ask, known, last: (a) => file.failed[a]?.at ?? now, fetchImpl, env: {}, sleep })
      if (!got.size) throw new Error('the node gave no decimals')
      ask.forEach((a) => {
        const x = got.get(a)
        // Not asked, or failed among the others and not asked alone yet: nothing is known of it, and no try is counted. The
        // second is noted: asked after the new ones, and first in the line of those asked alone.
        if (!x || (x.unread && !x.alone)) { notRead++; if (x && !file.failed[a]) file.failed[a] = { tries: 0, at: now }; return }
        const d = decodeDecimals(bytesOf(x.ends[0]))
        if (d == null) { failed++; file.failed[a] = { tries: ((file.failed[a] && file.failed[a].tries) || 0) + 1, at: now } } else { read++; file.decimals[a] = d; delete file.failed[a] }
      })
    } catch (e) { error = String(e && e.message || e).slice(0, 200) }
  } else if (ask.length) error = 'no RPC for this chain'
  const out = path.join(root, 'stock-peg', DECIMALS_FILE)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  // Another writer (a backfill by hand beside the hourly run) may have renamed its file since this run read it: what it
  // learned about the addresses this run did not ask is kept, so the last rename never drops the other's reads.
  const asked = new Set(ask)
  const now2 = readDecimalsFile(root)
  for (const [a, d] of Object.entries(now2.decimals)) if (!asked.has(a) && onList.has(a) && !Object.hasOwn(file.decimals, a)) { file.decimals[a] = d; delete file.failed[a] }
  for (const [a, f] of Object.entries(now2.failed)) if (!asked.has(a) && onList.has(a) && !Object.hasOwn(file.decimals, a) && (!file.failed[a] || f.tries > file.failed[a].tries)) file.failed[a] = f
  // A tmp file left by a writer that died between write and rename, an hour old or more, is removed.
  try { for (const n of fs.readdirSync(path.dirname(out))) if (n.startsWith(DECIMALS_FILE + '.') && n.endsWith('.tmp')) { const t = path.join(path.dirname(out), n); if (now - fs.statSync(t).mtimeMs > 3600e3) fs.rmSync(t, { force: true }) } } catch (_) { /* best effort */ }
  // What is still to read in the window, not given up on: what the list still lacks for want of this job.
  const waiting = toAsk({ items, file, now: now + RETRY_AFTER_MS, budget: Infinity }).length
  // A tmp name of its own: the hourly run and a backfill by hand may write at once, and neither renames the other's half.
  const tmp = `${out}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ generated_at: new Date(now).toISOString(), chain, ok_at: error ? file.ok_at : new Date(now).toISOString(), error, waiting, decimals: file.decimals, failed: file.failed }))
  fs.renameSync(tmp, out)
  return { asked: ask.length, read, failed, not_read: error ? ask.length : notRead, known: Object.keys(file.decimals).length, waiting, ...(error ? { error } : {}) }
}

if (isEntryPoint(import.meta.url)) {
  const arg = (k) => (process.argv.find((x) => x.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const chain = arg('chain')
  if (!Object.hasOwn(ONCHAIN, chain)) { console.error(`usage: node scripts/stocks/impostor-decimals.mjs --chain=${Object.keys(ONCHAIN).join('|')} [--budget=N]`); process.exit(2) }
  const root = dataRoot(chain)
  const items = JSON.parse(fs.readFileSync(path.join(root, 'stock-peg', 'impostors.json'), 'utf8')).items || []
  const r = await fillDecimals({ root, chain, items, budget: Number(arg('budget')) || DECIMALS_PER_RUN })
  console.log('[impostor-decimals] ' + JSON.stringify({ chain, ...r }))
  if (r.error) process.exitCode = 1
}
