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
  // Plain decimal digits only: zero, a sign, a fraction, an exponent or a hex form is a typo, and gives the default
  // (outside review, 09.12: a zero or negative span never lets a cursor reach its target).
  if (!/^[0-9]+$/.test(String(v).trim())) return fallback
  const n = Number(String(v).trim())
  return Number.isSafeInteger(n) && n >= LOGS_RANGE_MIN && n <= LOGS_RANGE_MAX ? n : fallback
}

/**
 * The widest eth_getLogs an operator serves on a chain, as its own refusal says. 10.12: drpc.org refuses Robinhood logs
 * over 100,000 blocks ("range over 100000 blocks is not supported", HTTP 500, code 22), so the pool sweep's million-block
 * windows failed on the host's keyed node every run. A caller asks no wider of that operator.
 */
export const OPERATOR_LOGS_SPAN = Object.freeze({ 'drpc.org': Object.freeze({ robinhood: 100_000 }) })
/**
 * The most addresses an operator takes in one eth_getLogs, as its own refusal says. 16.12: publicnode.com answers a
 * longer list with HTTP 403 "A maximum of 10 addresses is allowed", in a batch or alone, so every events read the code
 * reader sent it in groups of a hundred failed, and Base read every slot every cycle. pocket.network, a gateway, routes
 * to backends of which some refuse more than ten ("'address' filter exceeds the maximum of 10"), so it is held to ten
 * as well. A caller groups no wider for either.
 */
export const OPERATOR_LOGS_ADDRESSES = Object.freeze({ 'publicnode.com': 10, 'pocket.network': 10 })
/** The addresses in one eth_getLogs to `url`: at most `widest` (the caller's own cap), at most OPERATOR_LOGS_ADDRESSES. */
export function logsAddressesFor (url, widest) {
  const cap = OPERATOR_LOGS_ADDRESSES[operatorOf(url)]
  return Number.isInteger(cap) ? Math.max(1, Math.min(widest, cap)) : widest
}

/**
 * The block span of one eth_getLogs to `url` on `chain`: at most `widest` (the caller's own cap), at most what its
 * operator serves (OPERATOR_LOGS_SPAN), and, for the host's own node (`own`), at most STP_LOGS_RANGE_<CHAIN>.
 */
export function logsSpanFor (chain, url, widest, { own = false, env = process.env } = {}) {
  let span = widest
  const cap = OPERATOR_LOGS_SPAN[operatorOf(url)]?.[chain]
  if (Number.isInteger(cap)) span = Math.min(span, cap)
  if (own) span = Math.min(span, logsRangeOf(chain, span, env))
  return span
}

/**
 * A node's refusal of a log range as too wide, in its own words, both dRPC's (code 22, with HTTP 500 on Robinhood Chain):
 * "range over N blocks is not supported" (10.12), and, for a list of addresses, "is limited to N addresses x blocks"
 * (28.12). The number is the first group of each (logs-limits.mjs keeps it for a run). A caller that reads either halves
 * the window instead of failing the run.
 */
export const SPAN_REFUSED = /range over (\d+) blocks is not supported/i
export const AREA_REFUSED = /limited to (\d+) address(?:es)? ?[x×*] ?blocks/i
export const RANGE_REFUSED = new RegExp(`${SPAN_REFUSED.source}|${AREA_REFUSED.source}`, 'i')
export const isRangeRefusal = (e) => Boolean(e) && RANGE_REFUSED.test(String(e.message ?? e))

/**
 * One eth_getLogs window [from, to] through `ask(from, to)`, halved while the node refuses its width (isRangeRefusal).
 * Returns { logs, to }: `to` is the end of the window that was read, so the caller moves its cursor only that far. Any
 * other error is thrown as it came, and so is a refusal of a single block.
 */
export async function logsFitting (ask, from, to) {
  for (;;) {
    try { return { logs: await ask(from, to), to } } catch (e) {
      if (!isRangeRefusal(e) || to <= from) throw e
      to = from + Math.floor((to - from) / 2)
    }
  }
}
