// scripts/stocks/passport.mjs: print the passport of one token as JSON, as the site's own /api/passport gives it.
//
// Read-only, one token per call. It asks the site rather than reading the issuer's list itself (security audit, 08.12):
// the site's answer is the only one that has been through the list locks (the pinned prefix, the factory), the refusal
// of an empty or shrunk list and the co-issuer lists.
//
// Usage: node scripts/stocks/passport.mjs --chain=base|robinhood --address=0x… [--hours=72] [--origin=<site>]
//   the site: --origin, else STP_ORIGIN, else https://proofofstock.com.

import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { DEFAULT_WINDOW_H } from '../../evm/core/stocks/passport.mjs'
import { CHAINS } from './stock-peg.mjs'

/** The site the tools run by hand ask: STP_ORIGIN, else the public one. On the host, point it at the local site. */
export function siteOrigin (env = process.env) {
  return String(env.STP_ORIGIN || 'https://proofofstock.com').replace(/\/+$/, '')
}

/**
 * The passport, as the site's own /api/passport answers it (security audit, 08.12). It used to be built here from the
 * issuer's list read raw, past the list locks, the refusal of an empty or shrunk list and the co-issuer lists. Any
 * answer but a passport is an error, with the site's own words: never a passport of ours.
 */
export async function passportFor ({ chain, address, hours = DEFAULT_WINDOW_H, origin = siteOrigin(), fetchImpl = fetch }) {
  if (!CHAINS[chain]) throw new Error(`unknown chain ${chain}: expected one of ${Object.keys(CHAINS).join(', ')}`)
  const addr = String(address || '').toLowerCase()
  if (!/^0x[0-9a-f]{40}$/.test(addr)) throw new Error('address must be 0x + 40 hex characters')
  const r = await fetchImpl(`${origin}/api/passport?chain=${encodeURIComponent(chain)}&address=${addr}&hours=${Number(hours) || DEFAULT_WINDOW_H}`)
  const j = await r.json().catch(() => null)
  if (r.status !== 200 || !j) throw new Error(`no passport (${r.status}): ${String(j && j.error || 'the site gave no answer').slice(0, 200)}`)
  return j
}

if (isEntryPoint(import.meta.url)) {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const chain = arg('chain')
  try {
    const p = await passportFor({ chain, address: arg('address'), hours: Number(arg('hours') || DEFAULT_WINDOW_H), ...(arg('origin') ? { origin: siteOrigin({ STP_ORIGIN: arg('origin') }) } : {}) })
    console.log(JSON.stringify(p, null, 2))
  } catch (e) {
    console.error('[passport] ' + (e && e.message || e)); process.exitCode = 1
  }
}
