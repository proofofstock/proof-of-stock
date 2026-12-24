// evm/core/stocks/denylist-decisions.mjs: the maintainers' decisions on disputed look-alike flags (threat review, 11.12.2026,
// item 4: the denylist could be used as a weapon, and a flagged token's creator had no way to dispute a row).
//
// WHO CURATES. The flags are automatic: the collector's rules (evm/core/stocks/impostor.mjs, published kinds only), with
// no hand in which address is flagged. The only manual exception is this log, kept in the repository at
// denylist/decisions.jsonl and changed only by an ordinary reviewed pull request of the maintainers (owner, 11.12: not
// by the owner on the host), one JSON line per decision:
//   { "chain": "base" | "robinhood", "address": "0x…", "decision": "remove" | "keep", "decided_at": "<ISO>", "reason": "<why>",
//     "flag": "sha256:…" (remove only) }
// `node scripts/stocks/denylist-decision.mjs …` prints a checked line to append. The last line for an address on its
// chain, in file order, is the decision in force (outside review, 15.12: not the greatest date, which a typo could move):
//   remove  the address leaves /denylist.json, /api/impostors, every look-alike answer (verify, passport, the report,
//           the case archive's open cases) for as long as it is in force AND the flag still reads as it did when it was
//           decided: `flag` is flagKeyOf(kind, symbol, name) of the flag as /api/impostors published it. A flag that
//           changes (a rename, a rename back, another kind) is a new flag, and the removal no longer applies to it
//           (outside review, 15.12: a token renamed back to the issuer's name after a removal must be flagged again)
// A line that does not check stops the read (outside review, 15.12): a skipped `keep` would leave an earlier `remove` in
// force with no sign. The caller keeps its last good copy and says so.
//   keep    the dispute was heard and the flag stands; the row says so, with the date and the reason
// The file is append-only: git keeps every change of it, and the daily anchor snapshots it (scripts/stocks/anchor.mjs
// REPO_SNAPSHOTS), so a decision cannot be rewritten afterwards without both showing it. Pure.
import crypto from 'node:crypto'
import { chainsFor } from './chains.mjs'
import { normAddress } from './address.mjs'

/** The log, relative to the repository root. */
export const DECISIONS_FILE = 'denylist/decisions.jsonl'
// impostors: a decision removes or keeps a look-alike flag, so only chains with a look-alike list take one.
const CHAINS = chainsFor('impostors')
export const DECISIONS = Object.freeze(['remove', 'keep'])
export const REASON_MAX = 300

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
const FLAG = /^sha256:[0-9a-f]{64}$/

/**
 * The key of a flag as published: its kind, and its symbol and name as /api/impostors shows them (labels). Pure.
 * A removal is bound to it: the same address flagged with other words is another flag.
 */
export function flagKeyOf ({ kind, symbol = null, name = null } = {}) {
  return 'sha256:' + crypto.createHash('sha256').update(JSON.stringify([String(kind ?? ''), symbol == null ? null : String(symbol), name == null ? null : String(name)])).digest('hex')
}

/** One decision line, checked: { chain, address, decision, decided_at, reason, flag? } or null. Pure. */
export function decisionOf (r) {
  if (!r || typeof r !== 'object' || Array.isArray(r) || !CHAINS.includes(r.chain)) return null
  // The chain's canonical address form (evm: 0x + 40 lowercase hex), or null for anything else.
  const address = normAddress(r.chain, String(r.address || ''))
  // An ISO time in UTC only (outside review, 15.12): "Dec 2 2025" parses, and says nothing a reviewer can check.
  const at = ISO.test(String(r.decided_at)) ? Date.parse(r.decided_at) : NaN
  const reason = typeof r.reason === 'string' ? r.reason.trim() : ''
  if (address == null || !DECISIONS.includes(r.decision) || !Number.isFinite(at) || !reason || reason.length > REASON_MAX) return null
  // A removal names the flag it was decided on; a keep needs none.
  if (r.decision === 'remove' && !FLAG.test(String(r.flag))) return null
  return { chain: r.chain, address, decision: r.decision, decided_at: new Date(at).toISOString(), reason, ...(r.decision === 'remove' ? { flag: r.flag } : {}) }
}

/**
 * The decisions in force on one chain, from the file's text: address -> { chain, decision, decided_at, reason, flag? }:
 * the last line for each address, in file order. A line that does not check throws, naming it (never skipped). The
 * chain's lines are kept in order (`all`) for the public log. Pure.
 */
export function decisionsOf (text, chain) {
  const all = []
  String(text || '').split('\n').forEach((line, i) => {
    if (!line.trim()) return
    let r
    try { r = JSON.parse(line) } catch (_) { throw new Error(`denylist decisions line ${i + 1} is not JSON`) }
    const d = decisionOf(r)
    if (!d) throw new Error(`denylist decisions line ${i + 1} does not check`)
    if (d.chain === chain) all.push(d)
  })
  const inForce = new Map()
  for (const d of all) inForce.set(d.address, d)
  Object.defineProperty(inForce, 'all', { value: all })
  return inForce
}

/**
 * Whether a decision in force removes an address. With the flag as it is published now ({ kind, symbol, name }), only
 * while it is the flag the removal was decided on; with none (the address is not flagged now), by address.
 */
export function isRemoved (decisions, address, flag = null) {
  const d = decisions && decisions.get(String(address || '').toLowerCase())
  if (!d || d.decision !== 'remove') return false
  return flag ? d.flag === flagKeyOf(flag) : true
}

/** The mailto a row's dispute opens: the address and chain prefilled in the subject. */
export function disputeOf (chain, address, mail = 'hello@proofofstock.com') {
  return `mailto:${mail}?subject=${encodeURIComponent(`Dispute denylist ${chain} ${address}`)}`
}
