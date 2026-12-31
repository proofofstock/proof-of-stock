// apps/stocks-denylist.mjs: the look-alikes we flag right now, on both chains, as one file: /denylist.json.
//
// ⚠ THE FILE IS PARTIAL, AND SAYS SO (owner, 17.12: no full list in public; the audit of #588: say it, never silently).
//   Format pos-denylist/2: the free file names the look-alikes first seen in the last PUBLIC_WINDOW_DAYS days, a partner
//   key's the last KEY_WINDOW_DAYS (apps/stocks-impostors-public.mjs), and every file carries, as required fields,
//   `complete: false`, `window_days`, `window_from` and per chain `listed` (every open flag) and `left_out` (those this
//   file does not name). The window is required: there is no call that builds the whole list. An address missing from
//   the file is not cleared: /verify and check_before_buy answer any one address, at any age, free.
//
// For wallets, DEX front ends, trackers and security APIs that want to warn before a swap without asking us per address
// (owner, 27.11: "free: the open look-alikes only"). The history, and a feed of what changed since a given time, are not
// here: they stay on request (hello@proofofstock.com).
//
// ⚠ IT IS NOT A TOKEN LIST. A wallet that imports a token list adds every entry to its token picker; a list of fakes in
//   that format would put the fakes in front of people. So this file has its own shape, says what it is in `warning`,
//   and carries no `tokens` array, no name, no logo and no decimals.
// ⚠ NO STRANGER'S TEXT. A look-alike's symbol and name are whatever its creator wrote, and the reader is often a
//   program or an agent. The file names a look-alike by its address and by the issuer's own symbol it copies; the
//   evidence link shows the rest, labelled, on our page.
// ⚠ A FLAG IS A CLAIM WITH EVIDENCE, NOT A VERDICT ON ITS CREATOR. The same rule as /api/impostors: published kinds only
//   (STRONG_RESEMBLANCE_KINDS), never a borrowed ticker alone.

// ⚠ EVERY ROW CAN BE DISPUTED (threat review, 11.12). Each carries `dispute`, a mail link with its chain and address in
//   the subject. The maintainers' decisions are a dated log, changed by pull request (evm/core/stocks/denylist-decisions.mjs): a row a decision
//   removes is not here (the caller drops it before), and a row a decision kept says so, with the date and the reason.
//   The rules are automatic; that log is the only manual exception, and it is published at DECISIONS_PATH.

import { STRONG_RESEMBLANCE_KINDS } from '../evm/core/stocks/impostor.mjs'
import { disputeOf } from '../evm/core/stocks/denylist-decisions.mjs'

export const DENYLIST_PATH = '/denylist.json'
/** The maintainers' decisions on disputed rows, as a public log. */
export const DECISIONS_PATH = '/api/denylist/decisions'
export const CURATION = 'Rows are added and closed by automatic rules only (published kinds, see method; rules added after 30 December 2026 will not be). The one manual exception is the maintainers\' decision on a dispute, made by a reviewed pull request to a dated, append-only log that is anchored daily with the data (decisions): remove takes a row out of this file and of every look-alike answer; keep leaves it, and the row says so. To dispute a row, write to the address in its dispute field.'
export const DENYLIST_FORMAT = 'pos-denylist/2'
/** What every file says about what it leaves out: required reading for a consumer of pos-denylist/2. */
export const partialNote = (days) => `This file is partial: it names only the look-alikes first seen in the last ${days} days. An address missing from it is NOT cleared. Ask /api/verify (or the MCP tool check_before_buy), which answer for any address at any age, free; /api/verify?chain=<chain>&addresses=<a,b,...> checks up to 50 at once, free.`
/** The published kinds: impostor.mjs's one list, imported (post-deploy audit, 09.12), never a copy here. */
export const PUBLISHED_KINDS = STRONG_RESEMBLANCE_KINDS
export const DENYLIST_WARNING = 'Every address in this file is NOT the issuer\'s own stock token: it claims to be one by its symbol or name and is not on the issuer\'s list. Do not import these as tokens. A flag is a claim with evidence, not a verdict on whoever created the token.'
const HEX40 = /^0x[0-9a-f]{40}$/
/**
 * Does this list item become an entry of the file? One predicate for buildDenylist and for /api/status's
 * lookalike_feed.in_window, so /status never names a size the file does not have (site audit, 24.12).
 * @param {{ address?: unknown, kind?: unknown } | null | undefined} i
 * @returns {boolean}
 */
export const isDenylistEntry = (i) => HEX40.test(String(i?.address || '').toLowerCase()) && PUBLISHED_KINDS.includes(/** @type {string} */ (i?.kind))

/**
 * The issuer token a look-alike copies, or null when it copies none in particular. An `issuer_name_suffix` flag is the
 * issuer's naming ("… Robinhood Token") on a name that matches no listed token: there is no symbol, ticker or contract
 * to name, and an object of three nulls read as a broken entry. `kind` says what it copies. A symbol with its contract
 * held by the list locks keeps the object, with `issuer_address: null`.
 */
export function imitatesOf (i, listedAddressOf) {
  const symbol = typeof i?.registry_symbol === 'string' && i.registry_symbol ? i.registry_symbol : null
  const ticker = typeof i?.ticker === 'string' && i.ticker ? i.ticker : null
  if (!symbol && !ticker) return null
  const issuer = listedAddressOf && i.registry_address ? listedAddressOf(i.registry_address) ?? null : null
  return { symbol, ticker, issuer_address: issuer }
}

/**
 * @param chains  [{ chain, chainId, generated_at, items: impostors.json items, listedAddressOf(addr) → issuer address or null,
 *                  decisions: Map(address → the maintainers' decision in force), the removed ones already left out of items;
 *                  an empty Map when there are none. Anything else (undefined, null) means the log was not read: the file
 *                  is marked (decisionsUnread, not serialized) and denylistProblems withholds it, never "no decisions" }]
 * @param origin  the public origin, for the evidence links
 * @param at      when this file is answered (ISO)
 * @param windowDays  the days the entries reach back: required, a positive whole number (there is no whole-list file)
 * @param older   what to say about the flags left out (where the rest is)
 *  Each chain must carry `listed`: how many flags of the published kinds are open on it in all, the window's or not.
 */
export function buildDenylist ({ chains, origin, at, windowDays, older }) {
  if (!(Number.isInteger(windowDays) && windowDays > 0)) throw new Error('buildDenylist: windowDays is required (a positive whole number)')
  const atMs = Date.parse(at)
  const entries = []
  const counts = {}
  for (const c of chains) {
    let n = 0
    for (const i of c.items || []) {
      const address = String(i?.address || '').toLowerCase()
      if (!isDenylistEntry(i)) continue
      entries.push({
        chain: c.chain,
        chainId: c.chainId,
        address,
        imitates: imitatesOf(i, c.listedAddressOf),
        kind: i.kind,
        first_seen_at: i.first_seen_at ?? null,
        evidence: `${origin}/?chain=${encodeURIComponent(c.chain)}&address=${address}`,
        dispute: disputeOf(c.chain, address),
        // A dispute heard and the flag kept: when and why. Absent when there was none.
        ...(keptOf(c.decisions, address) ? { dispute_decision: keptOf(c.decisions, address) } : {}),
      })
      n++
    }
    counts[c.chain] = n
  }
  entries.sort((a, b) => (a.chain < b.chain ? -1 : a.chain > b.chain ? 1 : String(b.first_seen_at).localeCompare(String(a.first_seen_at))))
  // A chain whose decisions log was not read: a row removed on dispute may be back in its items (outside review, 15.12).
  const decisionsUnread = chains.filter((c) => !(c.decisions instanceof Map)).map((c) => c.chain)
  const d = {
    format: DENYLIST_FORMAT,
    name: 'Proof of Stock look-alikes',
    warning: DENYLIST_WARNING,
    generated_at: at,
    // When each chain's list of flags was last computed (every hour): a reader can tell an old list from a new one.
    sources: Object.fromEntries(chains.map((c) => [c.chain, { chainId: c.chainId, flagged_at: c.generated_at ?? null, count: counts[c.chain], listed: Number.isInteger(c.listed) ? c.listed : null, left_out: Number.isInteger(c.listed) && c.listed >= counts[c.chain] ? c.listed - counts[c.chain] : null,
      // The issuer lists the flags were checked against: the oldest one's age, and list_stale when a latest read failed and
      // the check used the last good copy (outside review of #696).
      list_age_s: Number.isInteger(c.listAgeS) ? c.listAgeS : null, ...(c.listStale === true ? { list_stale: true } : {}) }])),
    complete: false,
    window_days: windowDays,
    window_from: Number.isFinite(atMs) ? new Date(atMs - windowDays * 86400e3).toISOString() : null,
    partial: partialNote(windowDays),
    kinds: {
      registry_symbol: 'uses the issuer token\'s exact symbol',
      issuer_name_suffix: 'names itself the way the issuer names its tokens',
      registry_name: 'uses a listed company\'s whole name, backed by its symbol when the name is one word',
      name_and_symbol: 'both its name and its symbol are a listed stock\'s ticker or company name',
    },
    method: `${origin}/docs/explanation/methodology.md`,
    curation: CURATION,
    decisions: `${origin}${DECISIONS_PATH}`,
    // Always the window's sentence (audit of #611): no file is the whole list, so none may read as one.
    history: `Only open flags first seen in the last ${windowDays} days are here.${older ? ' ' + older : ''} An address missing from this file is not cleared.`,
    entries,
  }
  Object.defineProperty(d, 'decisionsUnread', { value: decisionsUnread, enumerable: false })
  return d
}

const keptOf = (decisions, address) => { const d = decisions && decisions.get(address); return d && d.decision === 'keep' ? { decision: 'keep', decided_at: d.decided_at, reason: d.reason } : null }

/**
 * The public log of the maintainers' decisions, per chain, the last line of the file first: every line, not only the
 * ones in force.
 * @param chains [{ chain, chainId, decisions: Map from decisionsOf (its `all`) }]
 */
export function buildDecisionsLog ({ chains, origin, at }) {
  return {
    format: 'pos-denylist-decisions/1',
    generated_at: at,
    curation: CURATION,
    denylist: `${origin}${DENYLIST_PATH}`,
    // Newest first in file order, which decides (denylist-decisions.mjs), per chain.
    entries: chains.flatMap((c) => (c.decisions?.all || []).map((d) => ({ chain: c.chain, chainId: c.chainId, address: d.address, decision: d.decision, decided_at: d.decided_at, reason: d.reason })).reverse()),
  }
}

/**
 * What is wrong with a built denylist; empty when it is well formed. Every answer is checked before it is served. A
 * list without the mark buildDenylist sets (a file read back, which never carries it) fails, as one built without the
 * decisions log: nothing reads a denylist back, so there is no second mode to keep honest (audit of #546, 15.12).
 */
export function denylistProblems (d) {
  const p = []
  if (d?.format !== DENYLIST_FORMAT) p.push('format')
  // Partial, and saying so: a reader of pos-denylist/2 can never take absence for "cleared" (audit of #588).
  if (d?.complete !== false) p.push('complete: false')
  if (!(Number.isInteger(d?.window_days) && d.window_days > 0)) p.push('window_days')
  if (typeof d?.window_from !== 'string' || !Number.isFinite(Date.parse(d.window_from))) p.push('window_from')
  if (typeof d?.partial !== 'string' || !d.partial.includes('NOT cleared')) p.push('partial note')
  // Each chain's counts add up, and there is at least one chain (audit of #611): a `listed` below the rows the file
  // names is a count taken at another moment, so the file is withheld rather than published as leaving nothing out.
  const src = Object.entries(d?.sources || {})
  if (!src.length) p.push('no chain in sources')
  for (const [c, v] of src) if (!Number.isInteger(v?.listed) || !Number.isInteger(v?.left_out) || v.listed < 0 || v.left_out < 0 || v.left_out !== v.listed - v.count) p.push(`listed and left_out for ${c}`)
  if ('tokens' in (d || {})) p.push('a tokens array: this must never be importable as a token list')
  // Unread is not none: a list built without the decisions log is never answered as if no row had been disputed.
  if (!Array.isArray(d?.decisionsUnread) || d.decisionsUnread.length) p.push(`decisions log not read for ${(d?.decisionsUnread || ['an unknown chain']).join(' and ')}`)
  // The list names the log of disputes it honours, so a reader can check them: a link, never absent or empty.
  if (typeof d?.decisions !== 'string' || !/^https?:\/\/\S+$/.test(d.decisions)) p.push('decisions link')
  if (!Array.isArray(d?.entries)) return [...p, 'entries']
  const seen = new Set()
  for (const e of d.entries) {
    if (!HEX40.test(e.address)) p.push(`address ${e.address}`)
    if (!PUBLISHED_KINDS.includes(e.kind)) p.push(`kind ${e.kind}`)
    if ('name' in e || 'symbol' in e || 'logoURI' in e) p.push(`stranger text or token fields on ${e.address}`)
    // null, or an object that names something: never three nulls, which a reader takes for a broken entry.
    if (e.imitates !== null && !(e.imitates && (e.imitates.symbol || e.imitates.ticker))) p.push(`imitates on ${e.address}: null or a symbol, never empty`)
    // Every row can be disputed, and the link names that row.
    if (typeof e.dispute !== 'string' || !e.dispute.startsWith('mailto:') || !e.dispute.includes(e.address)) p.push(`dispute on ${e.address}`)
    const k = e.chain + ':' + e.address
    if (seen.has(k)) p.push(`duplicate ${k}`)
    seen.add(k)
  }
  return p
}
