// apps/stocks-history.mjs: the passport's history as the site serves it (docs/stocks-truth-layer-tz.md §H6): the
// impostor case archive and the registry snapshots that scripts/stocks/{impostor-list,stock-peg}.mjs append
// (evm/core/stocks/history.mjs). Read-only: the site never writes a history file.
//
// Both are small and held whole: a registry snapshot is appended only when the registry changes. Nothing is read from
// disk on a request; refresh() runs with the site's background refresh and keeps the last good copy if a read fails.
//
// ⚠ A BACKFILLED FACT IS SHOWN AS ONE. A case archived from the collector's older history says "first seen by our
//   collector", never "flagged by us", and carries no flag time.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { keyTermsOf } from './stocks-impostors-public.mjs'
import { symbolLabel, nameLabel, UNTRUSTED_TEXT_NOTE } from '../evm/core/stocks/untrusted-text.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { ownRecordedOf, replayCases, HISTORY_DIR } from '../evm/core/stocks/history.mjs'

// ⚠ LISTS ARE A WINDOW, AN ADDRESS IS ALWAYS ANSWERED. The archive is what nobody else has, so a list shows only the
//   last BULK_WINDOW_DAYS days of observed events, at most BULK_MAX at a time; backfilled cases are never listed. Any
//   one address still gets its whole case (caseOf, carried by /verify and the passport), and the counts stay public.
//   `since` reaches back CASES_FREE_DAYS days free; the older archive needs a key (below).
export const BULK_WINDOW_DAYS = 7
export const BULK_MAX = 50
export const FULL_ARCHIVE = 'The full archive is available on request: hello@proofofstock.com'

// ⚠ THE LAST CASES_FREE_DAYS DAYS ARE FREE, THE NEXT CASES_KEY_DAYS ARE A PARTNER KEY'S, OLDER IS SERVED TO NOBODY
//   (owner, 09.12; 17.12: 14 days free, a partner key, never the $0.01 x402 pass; apps/stocks-web.mjs olderGate). The
//   dated archive cannot be rebuilt after the fact, so it is what the product sells. /api/history/cases answers `since`
//   back to CASES_FREE_DAYS days to anyone; an older `since`, or any `until`, only with a valid X-POS-Key, and then back
//   to CASES_KEY_DAYS days at most (`full`: keyFloor). Without a key such a request gets a 403 that says where the rest
//   is, never a shorter answer that would read as "nothing older"; a key's request that reaches before its window is
//   clamped and says `beyond_window: true`. The registry snapshots stay free at any date: an old issuer list is the
//   issuer's own data and receipts check against it (audit of #442). The safety functions stay free whatever their
//   dates: the current list, one address's whole case (/verify, the passport), the case pages. The store holds each
//   floor itself (`full` false: freeFloor; true: keyFloor), so a route that forgets the gate still cannot hand out older
//   rows, and no flag reaches past keyFloor.
export const CASES_FREE_DAYS = 14
/** What a free answer says about the rest: these fields are documented in docs/reference/http-api.md#route-history.
 * The name is older than the rule: it holds '30_day_key', not the $0.01 pass (17.12). */
export const OLDER_PASS = '30_day_key'
export const OLDER_PASS_NOTE = olderPassNoteOf(null)
/** The note with the key's terms as the sale stands (keyTermsOf): the history answer is handed the server's sale state. */
export function olderPassNoteOf (sale) { return `Events older than ${CASES_FREE_DAYS} days need a 30-day key. ${keyTermsOf(sale)} One address's whole case stays free at /verify.` }
export const freeFloor = (t) => t - CASES_FREE_DAYS * 86400e3
/** How far back a partner key reaches (the 30-day key's window): the full archive is never served (owner, 17.12). */
export const CASES_KEY_DAYS = 30
export const keyFloor = (t) => t - CASES_KEY_DAYS * 86400e3
export const BEYOND_KEY_NOTE = `This 30-day key (X-POS-Key) reaches back ${CASES_KEY_DAYS} days; older case events are not served through the API. One address's whole case stays free at /verify.`

// ⚠ THE ARCHIVE IS A RECORD, NOT A LICENCE TO CLAIM (outside audit, 08.12). A case closes only when the hourly collector
//   writes its `listed` or `gone` row, so between an issuer listing a contract and that pass the archive still holds
//   the case open. What it says NOW about an address goes through the site's one publication gate (gate(chain), from
//   apps/stocks-web.mjs claimGateOf), the same one the look-alike lists go through: an open case is served as open only
//   while the issuer list and every co-issuer list on the chain are fresh and none of them names the address. The rows
//   on disk are never changed; what is withheld is said, with why.
/** What the publication gate answers for an address. */
// own: the issuer's factory made it, or an issuer's list named it once; doubt: named the issuer's way while the factory's
// record does not settle it (scripts/stocks/issuers-own.mjs).
// removed: the maintainers' decision on a dispute (evm/core/stocks/denylist-decisions.mjs) takes the flag back: no claim.
export const CLAIM = Object.freeze({ ok: 'ok', listed: 'listed', unchecked: 'unchecked', removed: 'removed', own: 'own', doubt: 'doubt' })
/** Why a case event is not shown as a look-alike claim now, by the gate's answer (`withheld` on a public event). */
export const WITHHELD = Object.freeze({ listed: 'listed_now', unchecked: 'lists_not_read', removed: 'removed_on_dispute', own: 'issuers_own', doubt: 'factory_undecided' })
export const WITHHELD_NOTE = Object.freeze({
  listed_now: 'An issuer\'s own list names this address now. The archive records the close on the collector\'s next pass; until then it is not an open case.',
  lists_not_read: 'An issuer list on this chain could not be checked just now, so no look-alike claim is made for this address.',
  removed_on_dispute: 'The flag was disputed and removed on review (the dated decision log, /api/denylist/decisions): no look-alike claim is made for this address.',
  issuers_own: 'The issuer\'s own factory made this contract, so it is not a look-alike.',
  factory_undecided: 'It is named the way the issuer names its tokens, and our record of the issuer\'s factory does not settle yet whether the issuer made it, so no look-alike claim is made for this address.',
})
// No gate wired: nothing can be checked, so nothing is claimed.
const CLOSED_GATE = () => { const g = () => CLAIM.unchecked; g.unchecked = 'no issuer list is wired to this archive'; return g }
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const DAY = /^\d{4}-\d{2}-\d{2}$/
// A missing directory is an archive not started; any other error is thrown, so refresh() keeps the last good copy and
// says so, instead of replacing it with an empty archive.
const files = (dir, prefix) => { try { return fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.jsonl')).sort() } catch (e) { if (e && e.code === 'ENOENT') return []; throw e } }
const rowsOf = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })

/**
 * The registry's refusal of a date, or null for a real calendar day (YYYY-MM-DD). Date.parse rolls 2026-02-30 over to
 * 2 March, and an answer for another day than the one asked is wrong; a day no calendar has (2026-13-45) is an Invalid
 * Date, whose toISOString throws: a 400 too (self-audit, 10.12). The site asks it before its rate gate as well
 * (apps/input-first.mjs), so the words are one.
 * @param {string} date
 * @returns {string | null}
 */
export function registryDateError (date) {
  const day = DAY.test(date) ? new Date(date + 'T00:00:00Z') : null
  return !day || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date ? 'date must be YYYY-MM-DD' : null
}

/** What the public sees of a case event: the evidence and how it was learned, nothing internal. */
export const publicEvent = (e) => ({ event: e.event, at: e.at, source: e.source, address: e.address, symbol: symbolLabel(e.symbol), name: nameLabel(e.name),
  kind: e.kind, imitates_symbol: e.registry_symbol ?? null, listed_address: e.registry_address ?? null,
  first_seen_at: e.first_seen_at ?? null, flagged_at: e.flagged_at ?? null, ...(e.previous_kind ? { previous_kind: e.previous_kind } : {}),
  // What the chain itself returned for symbol() and name() when the case opened (hex, schema-checked), where recorded.
  ...('text_evidence' in e ? { text_evidence: e.text_evidence } : {}),
  ...(e.event === 'gone' ? { gone_reason: e.gone_reason ?? null } : {}),
  // A co-issuer's own list named it (evm/core/stocks/history.mjs caseEvents): which one.
  ...(e.event === 'listed' && typeof e.listed_by === 'string' ? { listed_by: e.listed_by } : {}) })

export function createHistoryStore ({ roots, now = () => Date.now(), log = () => {}, gate = CLOSED_GATE, keySale = () => null }) {
  // A gate that throws or answers nothing is a gate that says no.
  const gateOf = (chain) => {
    try { const g = gate(chain); if (typeof g === 'function') return (a) => { try { return g(a) } catch (_) { return CLAIM.unchecked } } } catch (_) { /* below */ }
    return CLOSED_GATE()
  }
  const state = new Map() // chain → { events, byAddress: Map(address → events), open: Map, startedAt, registry: [index] , error }

  function refresh (chain) {
    const dir = path.join(roots[chain], 'stock-peg', HISTORY_DIR)
    try {
      // The archive is append-only and changes a few times a day: when no file changed in size or time since the last
      // good read, that read stands (site speed, 08.12: it was reparsed whole every five minutes).
      const caseFiles = files(dir, 'cases-'), registryFiles = files(dir, 'registry-')
      const stamp = [...caseFiles, ...registryFiles].map((f) => { const st = fs.statSync(path.join(dir, f)); return `${f}:${st.size}:${st.mtimeMs}` }).join('|')
      const prev = state.get(chain)
      if (prev && !prev.error && prev.stamp === stamp) return
      const events = caseFiles.flatMap((f) => rowsOf(path.join(dir, f)))
      const byAddress = new Map()
      for (const e of events) { if (!byAddress.has(e.address)) byAddress.set(e.address, []); byAddress.get(e.address).push(e) }
      const registry = []
      for (const f of registryFiles) {
        // A row missing its lists or hash is skipped, not trusted: one bad row must not stop every later refresh.
        rowsOf(path.join(dir, f)).filter((r) => r && typeof r.hash === 'string' && typeof r.fetched_at === 'string' && Array.isArray(r.added) && Array.isArray(r.removed) && Array.isArray(r.changed)).forEach((r) => registry.push({ row: r, fetched_at: r.fetched_at, hash: r.hash, prev_hash: r.prev_hash, records: r.records,
          added: r.added.length, removed: r.removed.length, changed: r.changed.length, added_addresses: r.added.slice(0, 500), removed_addresses: r.removed.slice(0, 500), changed_addresses: r.changed.slice(0, 500) }))
      }
      // A close recorded before gone_reason existed (17.11 and earlier) gets it from the registry archive: did the
      // imitated contract leave the issuer's list at or before the close? The same rule as caseEvents, applied late.
      for (const e of events) {
        if (e.event !== 'gone' || e.gone_reason) continue
        const t = Date.parse(e.at)
        const last = registry.filter((r) => Date.parse(r.fetched_at) <= t && (r.added_addresses.includes(e.registry_address) || r.removed_addresses.includes(e.registry_address))).pop()
        e.gone_reason = e.registry_address && last && last.removed_addresses.includes(e.registry_address) ? 'imitated_left_list' : 'no_longer_matches'
      }
      state.set(chain, { events, byAddress, open: replayCases(events), ownRecorded: ownRecordedOf(events), startedAt: events.length ? events[0].at : null, registry, error: null, stamp })
    } catch (e) {
      const prev = state.get(chain)
      state.set(chain, { ...(prev || { events: [], byAddress: new Map(), open: new Map(), ownRecorded: new Map(), startedAt: null, registry: [] }), error: 'the history archive could not be read' }) // public; the original only in the journal
      log(`[history ${chain}] ${String(e && e.message || e).slice(0, 300)}`)
    }
  }
  const of = (chain) => state.get(chain) || { events: [], byAddress: new Map(), open: new Map(), ownRecorded: new Map(), startedAt: null, registry: [], error: 'not loaded yet' }

  /**
   * Observed case events of the last BULK_WINDOW_DAYS days, newest first, with filters: the newest BULK_MAX at most.
   * There is no cursor. Paging through the window would hand out the whole week, which the 50-row cap is there to
   * prevent (an audit on 11.11 read 120 events in 3 requests); count still says how many the window holds.
   */
  // `since` reaches back CASES_FREE_DAYS days; `full` (a caller holding a pass) lifts that floor and allows `until`, the
  // exclusive end, so the archive can be walked back BULK_MAX events at a time. Without `full`, until is ignored.
  function cases (chain, { since = null, until = null, event = null, limit = BULK_MAX, full = false } = {}) {
    const s = of(chain)
    const from = now() - BULK_WINDOW_DAYS * 86400e3
    const start = since ? Date.parse(since) : from
    const t = Math.max(full ? keyFloor(now()) : freeFloor(now()), start)
    const end = full && until ? Date.parse(until) : Infinity
    limit = Math.min(BULK_MAX, Math.max(1, limit))
    const list = s.events.filter((e) => e.source !== 'backfilled' && (!event || e.event === event) && Date.parse(e.at) >= t && Date.parse(e.at) < end).slice().reverse()
    // open: the open cases the gate lets us claim now; open_withheld: the rest. Nothing can be checked: open is null.
    const g = gateOf(chain)
    let openOk = 0
    for (const a of s.open.keys()) if (g(a) === CLAIM.ok) openOk++
    const counts = { open: openOk, open_withheld: s.open.size - openOk, opened: 0, listed: 0, gone: 0, kind_changed: 0, backfilled: 0 }
    if (openOk === 0 && s.open.size && [...s.open.keys()].every((a) => g(a) === CLAIM.unchecked)) counts.open = null
    for (const e of s.events) { counts[e.event] = (counts[e.event] || 0) + 1; if (e.source === 'backfilled') counts.backfilled++ }
    const page = list.slice(0, limit)
    // A key's request that reaches before its window is clamped, and says so: never a bare "no cases" for a range the
    // key cannot see (audit of #588). beyond_window is true when since or until falls before the key's floor.
    const kf = keyFloor(now())
    const beyondWindow = full && ((since != null && start < kf) || (end !== Infinity && end <= kf))
    const reach = full ? { keyed: true, key_window_days: CASES_KEY_DAYS, key_from: new Date(kf).toISOString(), beyond: BEYOND_KEY_NOTE, beyond_window: beyondWindow, ...(end !== Infinity ? { until: new Date(end).toISOString() } : {}) } : { free_window_days: CASES_FREE_DAYS, free_from: new Date(freeFloor(now())).toISOString(), older: OLDER_PASS, older_note: olderPassNoteOf(keySale()) }
    return { chain, archive_started_at: s.startedAt, counts, window_days: BULK_WINDOW_DAYS, window_from: new Date(t).toISOString(), count: list.length, untrusted_text: UNTRUSTED_TEXT_NOTE, events: page.map((e) => gated(publicEvent(e), e, g)), ...reach, error: s.error }
  }

  /** One address's case: its events and a plain summary, or null when it was never a case. */
  function caseOf (chain, address) {
    const ev = of(chain).byAddress.get(address)
    if (!ev || !ev.length) return null
    const opened = ev.find((e) => e.event === 'opened')
    const last = ev[ev.length - 1]
    let status = last.event === 'listed' ? 'listed_by_issuer' : last.event === 'gone' ? 'closed' : 'open'
    const g = gateOf(chain)
    // An open case is open only while the gate lets us claim it: listed_now while an issuer's list names the address,
    // unchecked while a list it must be checked against is not fresh. The events are the archive's, as recorded.
    const v = status === 'open' ? g(address) : CLAIM.ok
    // A case closed because the token is the issuer's own says so, before the close and after it.
    const own = last.event === 'gone' && last.gone_reason === 'issuer_made'
    const withheld = own ? WITHHELD.own : v === CLAIM.ok ? null : WITHHELD[v] || WITHHELD.unchecked
    if (withheld) status = withheld === WITHHELD.listed ? 'listed_now' : withheld === WITHHELD.removed ? 'removed_on_dispute' : withheld === WITHHELD.own ? 'issuers_own' : 'unchecked'
    return { status, ...(withheld ? { withheld_note: WITHHELD_NOTE[withheld] } : {}),
      first_seen_at: opened?.first_seen_at ?? null, flagged_at: opened?.flagged_at ?? null, source: opened?.source ?? null,
      archived_at: opened?.at ?? null, closed_at: ['listed', 'gone'].includes(last.event) ? last.at : null, events: ev.map((e) => gated(publicEvent(e), e, g)) }
  }

  /** Whether the open case of an address may be claimed now: CLAIM.ok, listed or unchecked (archive-at for today). */
  const claimOf = (chain, address) => gateOf(chain)(address)

  /** The registry snapshots of a chain (index only), or the one in force on a day, with its full list. */
  function registry (chain, { date = null } = {}) {
    const s = of(chain)
    const index = s.registry.map(({ row, added_addresses, removed_addresses, changed_addresses, ...meta }) => meta)
    if (!date) return { chain, snapshots: index.slice().reverse(), count: index.length, error: s.error }
    const dateError = registryDateError(date)
    if (dateError) return { status: 400, error: dateError }
    const end = Date.parse(date + 'T23:59:59.999Z')
    const pick = [...s.registry].reverse().find((r) => Date.parse(r.fetched_at) <= end)
    if (!pick) return { chain, date, snapshot: null, reason: s.registry.length ? `the archive begins ${s.registry[0].fetched_at.slice(0, 10)}` : 'no snapshot recorded yet' }
    return { chain, date, in_force_since: pick.fetched_at, snapshot: pick.row }
  }

  return { refresh, cases, caseOf, claimOf, registry, raw: of }
}

// A public event of an address the gate does not let us claim now carries `withheld` (listed_now, lists_not_read): every
// reader (the board, /history, the page) shows it without the look-alike warning. A `listed` event is the issuer's own
// answer already and needs none.
function gated (pub, e, g) {
  if (e.event === 'listed') return pub
  const v = g(e.address)
  return v === CLAIM.ok ? pub : { ...pub, withheld: WITHHELD[v] || WITHHELD.unchecked }
}

const KIND = { registry_symbol: (e) => `uses the symbol ${e.imitates_symbol}`, issuer_name_suffix: () => 'copies the issuer\'s naming', registry_name: (e) => `uses the company name behind ${e.imitates_symbol}`, name_and_symbol: (e) => `names itself ${e.imitates_symbol} in both its name and symbol` }
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '')
const CHAIN = { base: ['Base', 'Coinbase'], robinhood: ['Robinhood Chain', 'Robinhood'] }

// A flagged address opens on the chain's explorer only through a warning, as the passport does: the first click unfolds
// what the contract is not, the second opens it. A details element, so it works without a page script under the CSP.
function addressOut (e, explorer) {
  const code = `<code>${esc(short(e.address))}</code>`
  if (!explorer || !/^0x[0-9a-f]{40}$/i.test(String(e.address))) return code
  const host = (() => { try { return new URL(explorer).host } catch (_) { return 'the explorer' } })()
  const href = `${esc(explorer)}/token/${esc(String(e.address).toLowerCase())}`
  // An issuer list we cannot check now: no claim, so neither a warning nor a link.
  if (e.withheld === WITHHELD.unchecked || e.withheld === WITHHELD.doubt) return code
  // The issuer has listed it since (or an issuer's list names it now): it is the stock token now, and opens without a warning.
  if (e.event === 'listed' || e.withheld === WITHHELD.listed) return `<a class="hs-plain" href="${href}" target="_blank" rel="noopener noreferrer nofollow" title="Open on ${esc(host)}">${code}</a>`
  if (e.withheld === WITHHELD.own) return `<a class="hs-plain" href="${href}" target="_blank" rel="noopener noreferrer nofollow" title="Open on ${esc(host)}">${code}</a>`
  const what = e.imitates_symbol ? `the issuer's ${esc(e.imitates_symbol)}` : 'a listed stock token'
  return `<details class="hs-out"><summary title="Open on ${esc(host)}, after a warning">${code}</summary><div class="hs-warn" role="note"><b>&#9888; This is a look-alike, not the stock.</b> It is not ${what}. Reading it on the explorer is safe; do not buy it, approve it or send anything to it. <a href="${href}" target="_blank" rel="noopener noreferrer nofollow">I understand, open the contract on ${esc(host)}</a></div></details>`
}

// ⚠ ONE SCREEN, NOT A KILOMETRE (owner, 01.12): the page showed both chains, 8 snapshots and 50 cases each, about 55,000
//   pixels. Now one chain at a time (?chain=), the newest CASES_SHOWN cases and REGISTRY_SHOWN snapshots, and the rest
//   of the window behind ?show=all (still at most BULK_MAX: the window rule above holds for the page too). Everything
//   older is in the API, which the page names, links in <head> and describes in JSON-LD, so an agent never has to
//   scrape the page; each row also carries its machine fields as data-* and <time datetime>.
export const CASES_SHOWN = 10
export const REGISTRY_SHOWN = 5
/** The life of each pool (apps/stocks-pools.mjs): the newest drops, drains and disappearances shown; the rest is JSON. */
export const POOLS_SHOWN = 5
const POOL_SHOWN_EVENTS = ['drop', 'drained', 'gone']
const usdShort = (v) => (v == null ? '?' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : `$${Math.round(v)}`)

/** The /history summary for code: per chain, counts and where the full lists are. GET /api/history. */
export function historyIndex ({ store, chains, now }) {
  const out = {}
  for (const c of chains) {
    const cs = store.cases(c, { limit: 1 })
    const reg = store.registry(c)
    const last = reg.snapshots[0] || null
    out[c] = {
      issuer: (CHAIN[c] || [c, c])[1],
      case_archive_started_at: cs.archive_started_at ?? null,
      cases: { counts: cs.counts, window_days: BULK_WINDOW_DAYS, in_window: cs.count ?? null, list: `api/history/cases?chain=${c}` },
      registry: { snapshots: reg.count, latest: last ? { fetched_at: last.fetched_at, records: last.records, hash: last.hash } : null, list: `api/history/registry?chain=${c}`, on_a_day: `api/history/registry?chain=${c}&date=YYYY-MM-DD` },
      page: `history?chain=${c}`,
      error: cs.error || reg.error || null,
    }
  }
  return { generated_at: new Date(now).toISOString(), append_only: true, chains: out, older: FULL_ARCHIVE, untrusted_text: UNTRUSTED_TEXT_NOTE }
}

const when = (iso, n) => `<time class="hs-date" datetime="${esc(iso)}">${esc(String(iso).slice(0, n).replace('T', ' '))}</time>`

/** The /history page for people: one chain at a time, a summary, the newest cases and registry snapshots. */
// record (optional, apps/stocks-record.mjs): { caseAnchor(chain, address) -> { first_seen_at, opened_at, day, manifest } | null,
// part(chain) -> { weeks, block } }: each case's first-seen time and the first anchor that holds it, the per-week counts
// and the track record block. Without it the page is as it was.
export function historyPage ({ store, chains, now, version, assets, explorers = {}, chain = null, showAll = false, origin = '', pools = null, record = null }) {
  const c = chains.includes(chain) ? chain : chains[0]
  const [chainName, issuer] = CHAIN[c] || [c, c]
  const cs = store.cases(c, { limit: BULK_MAX })
  const reg = store.registry(c)
  const inWindow = cs.count ?? cs.events.length
  const shownCases = showAll ? cs.events : cs.events.slice(0, CASES_SHOWN)
  const shownReg = reg.snapshots.slice(0, REGISTRY_SHOWN)
  const self = (o) => `history?chain=${esc(c)}${o.all ? '&amp;show=all' : ''}`
  const tabs = chains.length > 1 ? `<nav class="hs-tabs" aria-label="Chain">${chains.map((x) => `<a href="history?chain=${esc(x)}"${x === c ? ' aria-current="page"' : ''}>${esc((CHAIN[x] || [x])[0])}</a>`).join('')}</nav>` : ''
  const regRows = shownReg.map((r) => `<li class="hs-row reg" data-hash="${esc(r.hash)}" data-records="${esc(r.records)}">${when(r.fetched_at, 16)}<span class="hs-ev reg">registry</span><span class="hs-what"><b>${esc(r.records)}</b> tokens${r.prev_hash ? ` · ${[r.added && `+${r.added}`, r.removed && `−${r.removed}`, r.changed && `${r.changed} changed`].filter(Boolean).join(' · ')}` : ' · first snapshot'}</span><code class="hs-hash" title="${esc(r.hash)}">${esc(String(r.hash).slice(7, 19))}</code></li>`).join('')
  const evRows = shownCases.map((e) => {
    const word = { opened: 'flagged', kind_changed: 'changed', listed: 'listed by issuer', gone: 'closed' }[e.event] || e.event
    const why = e.event !== 'gone' ? '' : e.gone_reason === 'imitated_left_list' ? ` &middot; closed because ${esc(e.imitates_symbol || 'the stock it imitated')} left the ${esc(issuer)} list` : e.gone_reason === 'rule_narrowed' ? ' &middot; closed: our name rule was narrowed; the token did not change' : e.gone_reason === 'issuer_made' ? ` &middot; closed: made by the ${esc(issuer)} factory, not a look-alike` : e.gone_reason === 'was_listed' ? ' &middot; closed: an issuer\'s list named it before, not a look-alike' : ' &middot; closed: it no longer copies a listed stock'
    const nowNote = e.withheld === WITHHELD.own ? (e.event === 'gone' ? '' : ' &middot; the issuer\'s own token: not a look-alike claim') : e.withheld === WITHHELD.doubt ? ' &middot; not decided: our record of the issuer\'s factory does not reach it yet' : e.withheld === WITHHELD.listed ? ' &middot; an issuer\'s list names it now: not a look-alike claim' : e.withheld === WITHHELD.unchecked ? ' &middot; not checked now: an issuer list on this chain was not read lately' : ''
    const how = e.source === 'backfilled' ? `<span class="hs-src" title="Archived from our collector's earlier history when the archive began; first seen ${esc(String(e.first_seen_at || '').slice(0, 10))}">from collector history</span>` : ''
    const href = `./?chain=${esc(c)}&amp;address=${esc(e.address)}`
    const at = e.source === 'backfilled' ? e.first_seen_at || e.at : e.at
    // The case's first sight and its first anchor: provable, so a case cannot be dated earlier after the fact.
    const ca = record ? record.caseAnchor(c, e.address) : null
    const proof = !ca ? '' : ` <span class="hs-src rc-proof">${ca.first_seen_at ? `first seen ${esc(String(ca.first_seen_at).slice(0, 16).replace('T', ' '))} UTC · ` : ''}flagged ${esc(String(ca.opened_at).slice(0, 16).replace('T', ' '))} UTC · ${ca.manifest ? `<a href="${esc(ca.manifest)}" title="The anchor manifest that first holds this case">anchor ${esc(ca.day)}</a>` : `anchor ${esc(ca.day)} pending`}</span>`
    return `<li class="hs-row" data-event="${esc(e.event)}" data-address="${esc(e.address)}" data-kind="${esc(e.kind)}">${when(at, 10)}<span class="hs-ev ${esc(e.event)}">${esc(word)}</span><span class="hs-what"><a href="${href}">${esc(e.symbol || '?')}</a> ${esc((KIND[e.kind] || (() => e.kind))(e))} &middot; ${addressOut(e, explorers[c])}${why}${nowNote} ${how}${proof}</span></li>`
  }).join('')
  const more = !showAll && inWindow > shownCases.length
    ? `<p class="hs-more"><a href="${self({ all: true })}">Show all ${esc(Math.min(inWindow, BULK_MAX))} of the last ${BULK_WINDOW_DAYS} days</a>${inWindow > BULK_MAX ? ` (the newest ${BULK_MAX} of ${esc(inWindow)})` : ''} · JSON: <a href="api/history/cases?chain=${esc(c)}">/api/history/cases?chain=${esc(c)}</a></p>`
    : showAll ? `<p class="hs-more"><a href="${self({ all: false })}">Show the newest ${CASES_SHOWN}</a> · JSON: <a href="api/history/cases?chain=${esc(c)}">/api/history/cases?chain=${esc(c)}</a></p>` : ''
  // The life of each pool, when the site hands its store in: the newest drops, drains and disappearances on this chain.
  // A depth fact, not a verdict; births (most of them pools already deep when tracking began) are left to the JSON.
  let poolPart = ''
  if (pools) {
    const pl = pools.list(c, { limit: BULK_MAX })
    const shown = pl.events.filter((e) => POOL_SHOWN_EVENTS.includes(e.event)).slice(0, POOLS_SHOWN)
    const word = { drop: 'lost half', drained: 'drained', gone: 'gone' }
    const rows = shown.map((e) => `<li class="hs-row pool" data-event="${esc(e.event)}" data-token="${esc(e.token)}" data-pool="${esc(e.pool)}" data-before-usd="${esc(e.before_usd ?? '')}" data-after-usd="${esc(e.after_usd ?? '')}" data-peak-usd="${esc(e.peak_usd ?? '')}">${when(e.at, 16)}<span class="hs-ev ${esc(e.event)}">${esc(word[e.event] || e.event)}</span><span class="hs-what"><a href="./?chain=${esc(c)}&amp;address=${esc(e.token)}">${esc(e.symbol || '?')}</a> ${e.token_deepest ? 'deepest pool' : 'a pool'} (${esc(e.dex_id || 'dex')} <code title="${esc(e.pool)}">${esc(short(e.pool))}</code>) ${e.event === 'gone' ? `last ${esc(usdShort(e.before_usd))}` : `${esc(usdShort(e.before_usd))} &rarr; ${esc(usdShort(e.after_usd))}`} &middot; peak ${esc(usdShort(e.peak_usd))}</span></li>`).join('')
    poolPart = `<h3>Pool life, newest first</h3><ul class="hs-list">${rows || `<li class="hs-empty">No pool lost half its depth, drained or vanished in the last ${BULK_WINDOW_DAYS} days${pl.tracking_started_at ? ` (tracked since ${esc(String(pl.tracking_started_at).slice(0, 10))})` : ''}.</li>`}</ul><p class="hs-more">${esc(pl.tracked)} pools tracked · a depth fact, not a verdict · JSON: <a href="api/history/pools?chain=${esc(c)}">/api/history/pools?chain=${esc(c)}</a></p>`
  }
  const section = `<section class="hs-chain" data-chain="${esc(c)}"><h2>${esc(chainName)} <span class="hs-issuer">· ${esc(issuer)} registry</span></h2>
  <div class="hs-stats"><div><b>${esc(cs.counts.open ?? 'not checked')}</b><span>open cases</span></div><div><b>${esc(inWindow)}</b><span>case events, last ${BULK_WINDOW_DAYS} days</span></div><div><b>${esc(cs.counts.listed)}</b><span>later listed by ${esc(issuer)}</span></div><div><b>${esc(reg.count)}</b><span>registry snapshot${reg.count === 1 ? '' : 's'}${cs.archive_started_at ? ` since ${esc(cs.archive_started_at.slice(0, 10))}` : ''}</span></div></div>
  <h3>Look-alike cases, newest first${showAll ? '' : inWindow > CASES_SHOWN ? `: ${CASES_SHOWN} of ${esc(inWindow)}` : ''}</h3><ul class="hs-list">${evRows || `<li class="hs-empty">No new case in the last ${BULK_WINDOW_DAYS} days. The open cases counted above were first seen earlier. The impostor list is archived every hour.</li>`}</ul>${more}
  <h3>Registry snapshots${reg.count > REGISTRY_SHOWN ? `, the newest ${REGISTRY_SHOWN} of ${esc(reg.count)}` : ''}</h3><ul class="hs-list">${regRows || '<li class="hs-empty">No snapshot recorded yet.</li>'}</ul>${reg.count > REGISTRY_SHOWN ? `<p class="hs-more">Every snapshot: <a href="api/history/registry?chain=${esc(c)}">/api/history/registry?chain=${esc(c)}</a>; add <code>&amp;date=YYYY-MM-DD</code> for the full list in force that day.</p>` : ''}
  ${record ? record.part(c).weeks : ''}
  ${poolPart}
</section>`
  const machine = `<section class="hs-api" aria-label="For code"><h3>For code</h3><ul>
  <li><a href="api/history">/api/history</a> · counts and links for every chain</li>
  <li><a href="api/history/cases?chain=${esc(c)}">/api/history/cases?chain=${esc(c)}</a> · case events of the last ${BULK_WINDOW_DAYS} days, newest first, at most ${BULK_MAX}; <code>&amp;event=opened|kind_changed|listed|gone</code>, <code>&amp;since=ISO</code></li>
  <li><a href="api/history/registry?chain=${esc(c)}">/api/history/registry?chain=${esc(c)}</a> · every snapshot; <code>&amp;date=YYYY-MM-DD</code> for the list in force that day</li>
  ${pools ? `<li><a href="api/history/pools?chain=${esc(c)}">/api/history/pools?chain=${esc(c)}</a> · pool life events of the last ${BULK_WINDOW_DAYS} days; <code>&amp;event=born|drop|drained|revived|gone</code>, <code>&amp;token=0x...</code> for one token's pools</li>` : ''}
  <li>One address, its whole case: <a href="docs/reference/http-api.md#route-verify">/verify</a> or its passport. ${esc(FULL_ARCHIVE)}.</li></ul></section>`
  const ld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Dataset', name: 'Proof of Stock history', description: `Append-only archive of issuer registry snapshots and look-alike token cases${pools ? ', and the life of each pool a listed token trades in' : ''}, per chain.`,
    isAccessibleForFree: true, distribution: [
      { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${origin}/api/history` },
      ...chains.flatMap((x) => [{ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${origin}/api/history/cases?chain=${x}` }, { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${origin}/api/history/registry?chain=${x}` }, ...(pools ? [{ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${origin}/api/history/pools?chain=${x}` }] : [])])] }).replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Issuer listings and look-alike contracts, dated · Proof of Stock</title>
  <link rel="alternate" type="application/json" href="api/history" title="History summary (JSON)">
  <link rel="alternate" type="application/json" href="api/history/cases?chain=${esc(c)}" title="Case events (JSON)">
  <script type="application/ld+json">${ld}</script>
  <meta name="description" content="What each issuer listed on Base and Robinhood Chain, and which contracts imitated their stock tokens: every entry dated, the record append-only.">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2080%2092%22%20width%3D%2280%22%20height%3D%2292%22%20role%3D%22img%22%20aria-label%3D%22Proof%20of%20Stock%20guard%22%3E%3Ctitle%3EProof%20of%20Stock%20guard%3C%2Ftitle%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22g-plate%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220.35%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%231B2742%22%2F%3E%3Cstop%20offset%3D%220.45%22%20stop-color%3D%22%230D1526%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23070C18%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-rim%22%20x1%3D%220.1%22%20y1%3D%220%22%20x2%3D%220.9%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23A9C8FF%22%2F%3E%3Cstop%20offset%3D%220.35%22%20stop-color%3D%22%234B87FF%22%2F%3E%3Cstop%20offset%3D%220.75%22%20stop-color%3D%22%231E4FD8%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%2315347F%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-disc%22%20x1%3D%220.2%22%20y1%3D%220%22%20x2%3D%220.8%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%239CC0FF%22%2F%3E%3Cstop%20offset%3D%220.4%22%20stop-color%3D%22%234B87FF%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%232A5FD8%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-gloss%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220.26%22%2F%3E%3Cstop%20offset%3D%220.55%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220.06%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220%22%2F%3E%3C%2FlinearGradient%3E%3CradialGradient%20id%3D%22g-glow%22%20cx%3D%220.5%22%20cy%3D%220.42%22%20r%3D%220.6%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%234B87FF%22%20stop-opacity%3D%220.35%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%234B87FF%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%3Cpath%20id%3D%22g-shape%22%20d%3D%22M40%204%2072%2013v30c0%2018.5-12.8%2032.4-32%2041.6C20.8%2075.4%208%2061.5%208%2043V13z%22%2F%3E%3CclipPath%20id%3D%22g-clip%22%3E%3Cuse%20href%3D%22%23g-shape%22%2F%3E%3C%2FclipPath%3E%3Cfilter%20id%3D%22f-drop%22%20x%3D%22-30%25%22%20y%3D%22-25%25%22%20width%3D%22160%25%22%20height%3D%22160%25%22%3E%3CfeDropShadow%20dx%3D%220%22%20dy%3D%223%22%20stdDeviation%3D%223.2%22%20flood-color%3D%22%2304070F%22%20flood-opacity%3D%220.75%22%2F%3E%3C%2Ffilter%3E%3Cfilter%20id%3D%22f-emboss%22%20x%3D%22-40%25%22%20y%3D%22-20%25%22%20width%3D%22180%25%22%20height%3D%22140%25%22%3E%3CfeOffset%20in%3D%22SourceAlpha%22%20dx%3D%220%22%20dy%3D%221.4%22%20result%3D%22o%22%2F%3E%3CfeGaussianBlur%20in%3D%22o%22%20stdDeviation%3D%221.1%22%20result%3D%22b%22%2F%3E%3CfeFlood%20flood-color%3D%22%2304070F%22%20flood-opacity%3D%220.55%22%2F%3E%3CfeComposite%20in2%3D%22b%22%20operator%3D%22in%22%20result%3D%22sh%22%2F%3E%3CfeMerge%3E%3CfeMergeNode%20in%3D%22sh%22%2F%3E%3CfeMergeNode%20in%3D%22SourceGraphic%22%2F%3E%3C%2FfeMerge%3E%3C%2Ffilter%3E%3C%2Fdefs%3E%3Cg%20filter%3D%22url%28%23f-drop%29%22%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22url%28%23g-plate%29%22%2F%3E%3Cg%20clip-path%3D%22url%28%23g-clip%29%22%3E%3Crect%20x%3D%220%22%20y%3D%220%22%20width%3D%2280%22%20height%3D%2292%22%20fill%3D%22url%28%23g-glow%29%22%2F%3E%3Cpath%20d%3D%22M8%2013%2040%204l32%209v16c-10%206.5-22%2010-32%2010S18%2035.5%208%2029z%22%20fill%3D%22url%28%23g-gloss%29%22%2F%3E%3Cg%20filter%3D%22url%28%23f-emboss%29%22%20transform%3D%22translate%2840%2043%29%20scale%282.55%29%20translate%28-8%20-8%29%22%3E%3Ccircle%20cx%3D%228%22%20cy%3D%228%22%20r%3D%227%22%20fill%3D%22url%28%23g-disc%29%22%2F%3E%3Cpath%20d%3D%22M1%208h5V6h4v2h5A7%207%200%200%201%2014.928%209H9V7H7v2H1.072A7%207%200%200%201%201%208z%22%20fill%3D%22%230B1020%22%20fill-opacity%3D%220.92%22%2F%3E%3C%2Fg%3E%3C%2Fg%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22none%22%20stroke%3D%22url%28%23g-rim%29%22%20stroke-width%3D%223%22%20stroke-linejoin%3D%22round%22%2F%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22none%22%20stroke%3D%22%23FFFFFF%22%20stroke-opacity%3D%220.18%22%20stroke-width%3D%221%22%20stroke-linejoin%3D%22round%22%20transform%3D%22translate%280%201.1%29%20scale%280.985%29%20translate%280.6%200%29%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E">
  <link rel="stylesheet" href="${assets.css}">
  <link rel="stylesheet" href="${assets.docsCss}">
  ${assets.beacon ? `<script src="${assets.beacon}" defer></script>` : ''}
</head>
<body class="dx">
  ${siteBar({ current: 'history' })}
  <main class="hs-main">
    <h1>History</h1>
    <p class="hs-lede">What each issuer listed, and which contracts copied its stock tokens' names, with dates. Append-only: a row is never rewritten.</p>
    ${tabs}
    ${section}
    ${record ? record.part(c).block : ''}
    ${machine}
    <p class="st-note">Updated ${esc(new Date(now).toISOString().slice(0, 16).replace('T', ' '))} UTC · v${esc(version)} · "Not in the registry" is a fact about one list, not a verdict on a token.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
