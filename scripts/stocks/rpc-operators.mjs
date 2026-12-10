// scripts/stocks/rpc-operators.mjs: who runs an RPC, and how wide a log query may be (owner, 09.12).
//
// ⚠ ONE OPERATOR IS ONE VOTE. Where two RPCs must agree (the B20 pair and its third, the issuer mirror's second source,
//   an anchor's witnesses), they must be run by two operators, not merely two URLs. The host's keyed node and that
//   operator's public endpoint are one operator under two names (lb.drpc.live and base.drpc.org): counted once, never
//   as an independent second. An operator is the host's registrable domain (as the Dinari reader counts it), with the aliases
//   below for an operator known under more than one domain.
// ⚠ A URL IS NEVER WRITTEN DOWN. A keyed URL carries its key (in the path or the query): only operatorOf()'s word for it
//   is ever logged or shown.

import { operatorOf as hostOperator, OPERATOR_ALIASES } from '../../evm/core/stocks/registries.mjs'

/**
 * A text with every URL in it replaced: a host's keyed URL carries its key, and Node's fetch errors quote the URL they
 * could not use ("Failed to parse URL from ..."). Anything a node's failure puts into a log, a file or an alert passes
 * through this first (audit, 09.12).
 */
export const redactUrls = (m) => String(m).replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"()<>]+/gi, '<node>')

/** Domains of one operator (drpc.live = drpc.org), and the host rule itself: one definition, the Dinari reader's
 *  (evm/core/stocks/registries.mjs), so the two never count operators differently. */
export { OPERATOR_ALIASES }

/** The operator of an RPC URL: its host's registrable domain (an alias resolved), lower case; null for no URL. */
export function operatorOf (url) {
  let host
  try { host = new URL(String(url)).hostname.toLowerCase() } catch (_) { return null }
  if (!host) return null
  return hostOperator(host)
}

/**
 * An operator as it may be shown on a public page: a registrable domain (drpc.org, publicnode.com, base.org), never an
 * IP address, a port or anything a URL carries. Null for anything else, so a host's own node at an IP is never named.
 */
export function operatorName (op) {
  const s = String(op ?? '').toLowerCase()
  return /^(?=.{3,64}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) && /[a-z]/.test(s.split('.').pop()) ? s : null
}

/** Whether two URLs are run by one operator. */
export const sameOperator = (a, b) => { const x = operatorOf(a); return x != null && x === operatorOf(b) }

/** The URLs in order, keeping only the first of each operator. */
export function oneByOperator (urls) {
  const seen = new Set(), out = []
  for (const u of urls) { const op = operatorOf(u); if (!u || op == null || seen.has(op)) continue; seen.add(op); out.push(u) }
  return out
}

/** The widest a log query may be, by env, within these bounds: a typo never asks a whole chain in one call. */
export const LOGS_RANGE_MIN = 10
export const LOGS_RANGE_MAX = 10_000_000
/**
 * The block span of one eth_getLogs on `chain`: STP_LOGS_RANGE_<CHAIN> (a whole number inside the bounds) when the host
 * sets it, as a paid node takes wider ranges than a keyless one; else `fallback`, the safe default of the caller.
 */
export function logsRangeOf (chain, fallback, env = process.env) {
  const v = env[`STP_LOGS_RANGE_${String(chain).toUpperCase()}`]
  if (v == null || v === '') return fallback
  const n = Number(v)
  return Number.isInteger(n) && n >= LOGS_RANGE_MIN && n <= LOGS_RANGE_MAX ? n : fallback
}
