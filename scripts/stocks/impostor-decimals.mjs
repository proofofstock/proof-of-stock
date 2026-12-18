// scripts/stocks/impostor-decimals.mjs: the decimals() of each look-alike in the public window, read from the chain
// and kept in <root>/stock-peg/impostor-decimals.json, so /tokenlist-impostors.json can list it (a token list entry
// needs its decimals; coordinator, 19.12: the list was empty in production because the pool book holds decimals only for
// tokens with a pool).
//
// New cases carry their decimals in the case row already (text-evidence.mjs). This file fills the rest: the hourly
// look-alike run calls fillDecimals() after its public files, within DECIMALS_PER_RUN addresses, and the same function
// run by hand backfills the current window once:
//
//   node scripts/stocks/impostor-decimals.mjs --chain=base [--budget=300]
//
// Bounded: at most `budget` addresses a call (never more than DECIMALS_MAX_BUDGET), in Multicall3 chunks through the
// chain's RPC (the public one unless the host names its own), one pinned block. An address that gave no uint8 is tried
// again only after RETRY_AFTER_MS, at most RETRY_TRIES times. The file keeps only addresses on the current list.
import fs from 'node:fs'
import path from 'node:path'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { multicall, pinBlock, rpcUrlOf, call, ONCHAIN } from './onchain-pools.mjs'
import { decodeDecimals } from './text-evidence.mjs'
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
const DECIMALS = '313ce567'

/** The file as { decimals: { address: n }, failed: { address: { tries, at } } }; empty when absent or not ours. */
export function readDecimalsFile (root) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, 'stock-peg', DECIMALS_FILE), 'utf8'))
    const decimals = {}, failed = {}
    for (const [a, d] of Object.entries(j.decimals || {})) if (ADDRESS_RE.test(a) && Number.isInteger(d) && d >= 0 && d <= 255) decimals[a] = d
    for (const [a, f] of Object.entries(j.failed || {})) if (ADDRESS_RE.test(a) && f && Number.isInteger(f.tries) && Number.isFinite(f.at)) failed[a] = { tries: f.tries, at: f.at }
    return { decimals, failed }
  } catch (_) { return { decimals: {}, failed: {} } }
}

/** The addresses to ask this time: on the list, in the public window, not known, not given up on or waiting a retry. */
export function toAsk ({ items, file, now, budget }) {
  const out = []
  for (const it of items || []) {
    const a = String(it && it.address || '').toLowerCase()
    if (!ADDRESS_RE.test(a) || Object.hasOwn(file.decimals, a) || !inPublicWindow(it, now)) continue
    const f = file.failed[a]
    if (f && (f.tries >= RETRY_TRIES || now - f.at < RETRY_AFTER_MS)) continue
    out.push(a)
    if (out.length >= budget) break
  }
  return out
}

/**
 * Read decimals() for up to `budget` look-alikes of `items` that lack it, and write the file. Never throws: a chain it
 * cannot reach leaves the file as it was and says so. Returns { asked, read, failed, known, error? }.
 */
export async function fillDecimals ({ root, chain, items, now = Date.now(), budget = DECIMALS_PER_RUN, fetchImpl = fetch }) {
  const file = readDecimalsFile(root)
  const onList = new Set((items || []).map((i) => String(i && i.address || '').toLowerCase()))
  // The file keeps only what is on the list now, so it never grows past the list.
  for (const a of Object.keys(file.decimals)) if (!onList.has(a)) delete file.decimals[a]
  for (const a of Object.keys(file.failed)) if (!onList.has(a)) delete file.failed[a]
  const ask = toAsk({ items, file, now, budget: Math.max(0, Math.min(DECIMALS_MAX_BUDGET, Math.floor(budget))) })
  // The chain's public node only, never the host's keyed one (STP_RPC_<CHAIN>): this job must not spend its budget.
  const { url } = rpcUrlOf(chain, {})
  let read = 0, failed = 0, error = null
  if (ask.length && ONCHAIN[chain] && url) {
    try {
      const block = await pinBlock(fetchImpl, url)
      const res = await multicall(fetchImpl, url, ask.map((a) => call(a, DECIMALS)), block.number)
      ask.forEach((a, i) => {
        const d = decodeDecimals(res[i])
        if (d == null) { failed++; file.failed[a] = { tries: ((file.failed[a] && file.failed[a].tries) || 0) + 1, at: now } } else { read++; file.decimals[a] = d; delete file.failed[a] }
      })
    } catch (e) { error = String(e && e.message || e).slice(0, 200) }
  } else if (ask.length) error = 'no RPC for this chain'
  const out = path.join(root, 'stock-peg', DECIMALS_FILE)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out + '.tmp', JSON.stringify({ generated_at: new Date(now).toISOString(), chain, decimals: file.decimals, failed: file.failed }))
  fs.renameSync(out + '.tmp', out)
  return { asked: ask.length, read, failed, known: Object.keys(file.decimals).length, ...(error ? { error } : {}) }
}

if (isEntryPoint(import.meta.url)) {
  const arg = (k) => (process.argv.find((x) => x.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const chain = arg('chain')
  if (!ONCHAIN[chain]) { console.error('usage: node scripts/stocks/impostor-decimals.mjs --chain=base|robinhood [--budget=N]'); process.exit(2) }
  const root = dataRoot(chain)
  const items = JSON.parse(fs.readFileSync(path.join(root, 'stock-peg', 'impostors.json'), 'utf8')).items || []
  const r = await fillDecimals({ root, chain, items, budget: Number(arg('budget')) || DECIMALS_PER_RUN })
  console.log('[impostor-decimals] ' + JSON.stringify({ chain, ...r }))
  if (r.error) process.exitCode = 1
}
