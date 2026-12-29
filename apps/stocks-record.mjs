// apps/stocks-record.mjs: the track record, added to the pages that exist (owner, 18.12: no company or wallet risk
// provider trusts a source before months of record, so the record starts showing now; coordinator, 18.12: no new page,
// only what is missing, on /history and /status). Everything is computed on the server at request time from files the
// service already keeps:
//
//   /history  the case archive (<root>/stock-peg/history/cases-<day>.jsonl, append-only): per case, the first anchor
//             that holds it (the manifest of the day its first observed `opened` row was written: scripts/stocks/
//             anchor.mjs DAY_FILES), and per week, how many cases we opened and how many closed, our errors apart.
//   /status   the recorder's run log (<root>/stock-peg/stock-peg-runs-<day>.jsonl, one row a run, every 15 minutes per
//             chain, anchored daily): the days it ran and read the issuer list whole, and each stretch in which the list
//             it holds was older than RECORD_GAP_S; the site's own per-day request counts (server-<day>.json,
//             apps/stocks-server-timings.mjs, kept 30 days); and the Ward accuracy lab, "measuring" until the owner
//             places its result file on the host (STP_ACCURACY_FILE).
//   /tokenlist-impostors.json  the look-alikes of the public window in the token lists format, each entry tagged.
//   /record   a hub with no data of its own: each block is a line or two computed live from one of the sources above
//             and a link to it, so a partner gets one address for the whole record.
//
// ⚠ NO NUMBER OF A RUN IS WRITTEN IN THIS FILE OR ITS TESTS. The constants here are rules and dates of method.
// ⚠ NO WALLET, EVER. Nothing here reads a buyer, scanner or deployer address into its output; a look-alike's own
//   contract is what the public lists already name.
// ⚠ "FLAGGED ELSEWHERE" IS NOT SHOWN. No source we read records another party's label for a look-alike, so nothing is
//   said about others, and nothing implies they missed one.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { checksumAddress } from '../evm/core/stocks/evm-tx.mjs'
import { siteBar, siteFoot } from './stocks-nav.mjs'
import { cleanName, tokenListProblems } from './stocks-tokenlist.mjs'

export const IMPOSTOR_LIST_PATH = '/tokenlist-impostors.json'
/** The hub (owner, 18.12): one link for a partner; it holds no data of its own, each block summarizes a source and links it. */
export const RECORD_PATH = '/record'
export const IMPOSTOR_LIST_NAME = 'Proof of Stock impostors'
/** The tag every entry of the impostor list carries, defined in the list's own `tags` (the schema's way to mark entries). */
export const IMPOSTOR_TAG = 'impostor'
export const IMPOSTOR_TAG_DEF = Object.freeze({ name: 'Impostor', description: 'Copies the name or symbol of an issuer listed stock token and is not it: do not show it as that stock' })

/**
 * A stretch longer than this between two complete reads of an issuer list by the recorder is counted as the list being
 * older than its limit: the alarm's own limit for a recorder run (scripts/stocks/health-check.mjs THRESHOLDS.run_age_s),
 * two missed 15-minute runs. Tied to it by apps/record-page.test.mjs.
 */
export const RECORD_GAP_S = 1800
/** How many of the latest stale stretches are listed by time; the rest are counted. */
export const GAPS_SHOWN = 10
/** How many list versions are kept and shown per list. */
export const VERSIONS_KEPT = 200

/**
 * The Ward accuracy lab (preregistered 15.12; the window and the opening date were fixed before the run). The result is
 * never written here: it is read from STP_ACCURACY_FILE once the owner has opened the run.
 */
export const ACCURACY_LAB = Object.freeze({ started: '2026-12-15', window_end: '2026-12-22', result_after: '2026-12-24' })

const DAY_MS = 86400e3
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
/** The Monday (UTC) of the week a time falls in. */
export const weekOf = (ms) => { const d = new Date(ms); return dayOf(ms - ((d.getUTCDay() + 6) % 7) * DAY_MS) }
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const ADDRESS_RE = /^0x[0-9a-f]{40}$/
const lower = (a) => String(a || '').toLowerCase()

// ── 1. Look-alikes caught ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Per chain, from its case archive as written (apps/stocks-history.mjs raw().events): the cases we opened ourselves
 * (an observed `opened`; one archived from the collector's earlier history is counted apart, as backfilled), the closes
 * of those cases, and the same per week (Monday, UTC). A close because an issuer's own list later named the token is
 * `closed_listed`: our flag was wrong or early, and it is counted as such. A close because the token was the issuer's own all
 * along (issuer_made) is `closed_issuers_own`: our error too, never in `closed_gone`.
 * @param {{ events: object[] }} o
 */
export function caseRecord ({ events }) {
  const weeks = new Map()
  const bump = (w, k) => { if (!weeks.has(w)) weeks.set(w, { week: w, opened: 0, closed_gone: 0, closed_listed: 0, closed_issuers_own: 0 }); weeks.get(w)[k]++ }
  const byAddress = new Map()
  for (const e of events || []) {
    if (!e || !ADDRESS_RE.test(lower(e.address))) continue
    const a = lower(e.address)
    if (!byAddress.has(a)) byAddress.set(a, [])
    byAddress.get(a).push(e)
  }
  const t = { opened: 0, backfilled: 0, closed_gone: 0, closed_listed: 0, closed_issuers_own: 0 }
  for (const evs of byAddress.values()) {
    const opened = evs.find((e) => e.event === 'opened' && e.source === 'observed')
    if (!opened) { if (evs.some((e) => e.event === 'opened' && e.source === 'backfilled')) t.backfilled++; continue }
    const at = Date.parse(opened.at)
    if (!Number.isFinite(at)) continue
    t.opened++
    bump(weekOf(at), 'opened')
    for (const e of evs) {
      const et = Date.parse(e.at)
      if (!Number.isFinite(et) || et < at) continue
      if (e.event === 'listed') { t.closed_listed++; bump(weekOf(et), 'closed_listed') }
      if (e.event === 'gone') { const k = e.gone_reason === 'issuer_made' ? 'closed_issuers_own' : 'closed_gone'; t[k]++; bump(weekOf(et), k) }
    }
  }
  return { ...t, weeks: [...weeks.values()].sort((x, y) => y.week.localeCompare(x.week)) }
}

/** The first anchor that holds a case event: the manifest of the UTC day its row was written, when that manifest exists. */
export function anchorOfEvent (e, anchorDays) {
  const t = Date.parse(e && e.at)
  if (!Number.isFinite(t)) return null
  const day = dayOf(t)
  return { day, manifest: anchorDays.has(day) ? `anchors/manifest-${day}.json` : null }
}

// ── 3. Uptime and freshness ──────────────────────────────────────────────────────────────────────────────────────────

const RUN_FILE = /^stock-peg-runs-(\d{4}-\d{2}-\d{2})\.jsonl$/

/**
 * The recorder's run log, read whole on refresh and kept as (time, read complete) pairs only. A file unchanged in size
 * and time since the last read is not read again; a torn line is skipped.
 */
export function createRunLog ({ roots }) {
  const cache = new Map() // file → { stamp, runs }
  const state = new Map() // chain → { runs: [[ms, complete]], days: Set, error }
  function refresh (chain) {
    const dir = path.join(roots[chain], 'stock-peg')
    try {
      const names = fs.readdirSync(dir).filter((n) => RUN_FILE.test(n)).sort()
      const runs = []
      for (const n of names) {
        const f = path.join(dir, n)
        const st = fs.statSync(f)
        const stamp = `${st.size}:${st.mtimeMs}`
        let hit = cache.get(f)
        if (!hit || hit.stamp !== stamp) {
          const rs = []
          for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
            if (!line.trim()) continue
            let r
            try { r = JSON.parse(line) } catch (_) { continue }
            const t = Date.parse(r && r.started_at)
            if (Number.isFinite(t)) rs.push([t, Boolean(r.registry && r.registry.complete === true)])
          }
          hit = { stamp, runs: rs }
          cache.set(f, hit)
        }
        runs.push(...hit.runs)
      }
      runs.sort((x, y) => x[0] - y[0])
      state.set(chain, { runs, error: runs.length ? null : 'no run log yet' })
    } catch (e) {
      const prev = state.get(chain)
      state.set(chain, { runs: prev ? prev.runs : [], error: e && e.code === 'ENOENT' ? 'no run log yet' : 'the run log could not be read' })
    }
  }
  return { refresh, get: (chain) => state.get(chain) || { runs: [], error: 'not loaded yet' } }
}

/**
 * Per chain, from its runs: the days the recorder ran and the days it read the issuer list whole, and every stretch in
 * which its last complete read was older than RECORD_GAP_S (from the moment it passed the limit to the next complete
 * read, or to now while it lasts).
 * @param {{ runs: Array<[number, boolean]>, now: number }} o
 */
export function listFreshnessOf ({ runs, now }) {
  if (!runs.length) return null
  const days = new Set(runs.map(([t]) => dayOf(t)))
  const readDays = new Set(runs.filter(([, ok]) => ok).map(([t]) => dayOf(t)))
  const reads = runs.filter(([, ok]) => ok).map(([t]) => t)
  const gaps = []
  for (let i = 1; i < reads.length; i++) {
    const over = reads[i] - reads[i - 1] - RECORD_GAP_S * 1000
    if (over > 0) gaps.push({ from: new Date(reads[i - 1] + RECORD_GAP_S * 1000).toISOString(), to: new Date(reads[i]).toISOString(), minutes: Math.round(over / 60e3) })
  }
  const lastRead = reads.length ? reads[reads.length - 1] : null
  const ongoing = lastRead != null && now - lastRead > RECORD_GAP_S * 1000
  if (ongoing) gaps.push({ from: new Date(lastRead + RECORD_GAP_S * 1000).toISOString(), to: null, minutes: Math.round((now - lastRead - RECORD_GAP_S * 1000) / 60e3) })
  const first = runs[0][0]
  return {
    since: dayOf(first),
    days_in_span: Math.floor((Date.parse(dayOf(now) + 'T00:00:00Z') - Date.parse(dayOf(first) + 'T00:00:00Z')) / DAY_MS) + 1,
    days_recorded: days.size, days_list_read: readDays.size, runs: runs.length, complete_reads: reads.length,
    stale_stretches: gaps.length, stale_minutes: gaps.reduce((s, g) => s + g.minutes, 0), longest_stale_minutes: gaps.reduce((m, g) => Math.max(m, g.minutes), 0),
    stale_now: ongoing, last_read_at: lastRead != null ? new Date(lastRead).toISOString() : null,
    latest: gaps.slice(-GAPS_SHOWN).reverse(),
  }
}

/** The site's own record: from apps/stocks-server-timings.mjs days() (kept KEEP_DAYS) and since(). */
export function siteRecordOf ({ days, since }) {
  if (!since) return null
  let answered = 0, requests = 0, s5xx = 0, recorded = 0
  for (const d of days || []) {
    if (!d || !d.data || d.day < since) continue
    recorded++
    let n = 0
    for (const r of Object.values(d.data.requests || {})) { n += Number(r && r.n) || 0; s5xx += Number(r && r.s5xx) || 0 }
    requests += n
    if (n > 0) answered++
  }
  return { since, days_shown: (days || []).filter((d) => d && d.day >= since).length, days_recorded: recorded, days_answered: answered, requests, server_errors: s5xx }
}

// ── 2. Accuracy ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The fields the lab's result file must carry: counts are whole numbers, and the errors never exceed the sample. */
export const ACCURACY_FIELDS = Object.freeze(['method', 'window_from', 'window_to', 'sample', 'false_alarms', 'misses', 'unknown', 'opened_at'])

/**
 * The lab's result as the page shows it, or the plain "measuring" state while there is none (or the file is not one).
 * A file larger than 4 KiB is not ours and is not read.
 */
export function accuracyOf (file) {
  const measuring = { state: 'measuring', since: ACCURACY_LAB.started, window_end: ACCURACY_LAB.window_end, result_after: ACCURACY_LAB.result_after }
  if (!file) return measuring
  let j
  try { if (fs.statSync(file).size > 4096) return measuring; j = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { return measuring }
  const int = (v) => Number.isInteger(v) && v >= 0
  if (!j || typeof j.method !== 'string' || !j.method.trim() || j.method.length > 600) return measuring
  if (![j.window_from, j.window_to, j.opened_at].every((d) => typeof d === 'string' && Number.isFinite(Date.parse(d)))) return measuring
  if (!int(j.sample) || !int(j.false_alarms) || !int(j.misses) || !int(j.unknown) || j.sample < 1 || j.false_alarms + j.misses + j.unknown > j.sample) return measuring
  return { state: 'measured', method: j.method.trim(), window_from: j.window_from, window_to: j.window_to, opened_at: j.opened_at, sample: j.sample, false_alarms: j.false_alarms, misses: j.misses, unknown: j.unknown }
}

// ── 4. Open lists ────────────────────────────────────────────────────────────────────────────────────────────────────

/** What makes two versions of a list the same: every token's chain, address, symbol, name, decimals and tags. */
const tokenKey = (t) => `${t.chainId}:${lower(t.address)}`
const tokenBody = (t) => JSON.stringify([t.symbol, t.name, t.decimals, t.tags || [], t.extensions || {}])
export const listHash = (tokens) => 'sha256:' + crypto.createHash('sha256').update(JSON.stringify(tokens.map((t) => [tokenKey(t), tokenBody(t)]).sort((x, y) => (x[0] < y[0] ? -1 : 1)))).digest('hex')

/**
 * The next version after `prev` for `tokens`, by the token-lists rules: a token removed bumps the major, one added the
 * minor, any other change the patch. The first version is 2.0.0, so it is above every 1.x the list carried before
 * (whose minor was a day number).
 */
export function nextVersion (prev, tokens, at) {
  const hash = listHash(tokens)
  if (prev && prev.hash === hash) return prev
  const now = new Map(tokens.map((t) => [tokenKey(t), tokenBody(t)]))
  if (!prev) return { version: { major: 2, minor: 0, patch: 0 }, timestamp: new Date(at).toISOString(), hash, tokens: tokens.length, added: tokens.length, removed: 0, changed: 0, keys: [...now.keys()], bodies: Object.fromEntries(now) }
  const before = new Map(Object.entries(prev.bodies || {}))
  let added = 0, removed = 0, changed = 0
  for (const [k, b] of now) { if (!before.has(k)) added++; else if (before.get(k) !== b) changed++ }
  for (const k of before.keys()) if (!now.has(k)) removed++
  const v = prev.version
  const version = removed ? { major: v.major + 1, minor: 0, patch: 0 } : added ? { major: v.major, minor: v.minor + 1, patch: 0 } : { major: v.major, minor: v.minor, patch: v.patch + 1 }
  return { version, timestamp: new Date(at).toISOString(), hash, tokens: tokens.length, added, removed, changed, keys: [...now.keys()], bodies: Object.fromEntries(now) }
}

/**
 * The version history of each published list, in one small file the site writes (<dir>/list-versions.json), so a
 * version survives a restart and the page can show when each one began. Without a directory it is kept in memory only.
 */
export function createListVersions ({ dir = null, now = () => Date.now(), log = () => {} } = {}) {
  const file = dir ? path.join(dir, 'list-versions.json') : null
  let state = { lists: {} }
  if (file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && typeof j.lists === 'object') state = j } catch (_) { /* a first start */ } }
  function save () {
    if (!file) return
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(state)); fs.renameSync(file + '.tmp', file) } catch (e) { log(`[list-versions] ${String(e && e.message || e).slice(0, 160)}`) }
  }
  return {
    /** The version for these tokens of list `name`: the current one when nothing changed, else a new one, recorded. */
    observe (name, tokens) {
      const hist = state.lists[name] || (state.lists[name] = [])
      const prev = hist[hist.length - 1] || null
      const next = nextVersion(prev, tokens, now())
      if (next !== prev) {
        // Only the newest entry keeps the per-token bodies it is compared against; older ones keep their counts.
        if (prev) { delete prev.keys; delete prev.bodies }
        hist.push(next)
        if (hist.length > VERSIONS_KEPT) hist.splice(0, hist.length - VERSIONS_KEPT)
        save()
      }
      return { version: next.version, timestamp: next.timestamp }
    },
    /** The versions of list `name`, newest first, without the per-token bodies. */
    history (name) {
      return (state.lists[name] || []).map(({ keys, bodies, ...v }) => v).reverse()
    },
  }
}

const SYMBOL_RE = /^[a-zA-Z0-9+\-%/$.]+$/
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/

/**
 * The look-alikes of the public window as a token list in the same schema, every entry tagged IMPOSTOR_TAG: for a
 * wallet, aggregator or risk feed to import as a blocklist (as Uniswap's own unsupported-tokens list is). An entry
 * needs its decimals: only look-alikes whose decimals the chain gave us (the pool book) are in it; the rest are counted.
 * @param {{ chains: Array<{ chainId: number, items: object[], decimals: Map<string, number> }>, version: object,
 *           timestamp: string, logoURI?: string|null }} o
 */
export function buildImpostorList ({ chains, version, timestamp, logoURI = null }) {
  const tokens = []
  let omitted = 0
  for (const c of chains) {
    for (const it of c.items || []) {
      const a = lower(it.address)
      const d = c.decimals.get(a)
      const symbol = String(it.symbol || '')
      if (!ADDRESS_RE.test(a) || !Number.isInteger(d) || d < 0 || d > 255 || !symbol || symbol.length > 20 || !SYMBOL_RE.test(symbol)) { omitted++; continue }
      const extensions = {}
      if (typeof it.registry_symbol === 'string' && SYMBOL_RE.test(it.registry_symbol) && it.registry_symbol.length <= 42) extensions.imitates = it.registry_symbol
      // tokenlists.org's convention for a list of tokens to avoid: the tag, and the genuine token it imitates.
      if (ADDRESS_RE.test(lower(it.registry_address))) extensions.impostorOf = checksumAddress(lower(it.registry_address))
      if (typeof it.first_seen_at === 'string' && ISO_RE.test(it.first_seen_at)) extensions.first_seen = it.first_seen_at
      tokens.push({ chainId: c.chainId, address: checksumAddress(a), name: cleanName(it.name, symbol), symbol, decimals: d, tags: [IMPOSTOR_TAG], extensions })
    }
  }
  tokens.sort((x, y) => x.chainId - y.chainId || x.symbol.localeCompare(y.symbol) || x.address.localeCompare(y.address))
  const list = { name: IMPOSTOR_LIST_NAME, timestamp, version, keywords: ['impostors', 'blocklist', 'tokenized stocks'], tags: { [IMPOSTOR_TAG]: { ...IMPOSTOR_TAG_DEF } }, tokens }
  if (logoURI) list.logoURI = logoURI
  return { list, omitted }
}

const TAG_ID_RE = /^[\w]+$/
const TAG_TEXT_RE = /^[ \w]+$/
const TAG_DESC_RE = /^[ \w.,:]+$/
/** tokenListProblems, and the schema's rules for tags (a definition per tag id; each token's tags defined). */
export function impostorListProblems (list) {
  const out = tokenListProblems(list)
  const defs = list && list.tags
  if (!defs || typeof defs !== 'object') return [...out, 'tags']
  const ids = Object.keys(defs)
  if (ids.length > 20 || !ids.every((k) => TAG_ID_RE.test(k) && k.length <= 10 && typeof defs[k].name === 'string' && TAG_TEXT_RE.test(defs[k].name) && defs[k].name.length <= 20 && typeof defs[k].description === 'string' && TAG_DESC_RE.test(defs[k].description) && defs[k].description.length <= 200)) out.push('tags: definitions')
  for (const [i, t] of (list.tokens || []).entries()) {
    if (!Array.isArray(t.tags) || t.tags.length > 10 || !t.tags.every((x) => typeof x === 'string' && TAG_ID_RE.test(x) && x.length <= 10 && Object.hasOwn(defs, x))) out.push(`tokens[${i}].tags`)
  }
  return out
}

// ── The parts the pages show ─────────────────────────────────────────────────────────────────────────────────────────

const n = (v) => (v == null ? '·' : Number(v).toLocaleString('en-US'))
const hm = (min) => (min >= 120 ? `${(min / 60).toFixed(min >= 600 ? 0 : 1)} h` : `${min} min`)
const when = (iso) => (iso ? iso.slice(0, 16).replace('T', ' ') + ' UTC' : '·')
const dateWords = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const table = (head, rows) => `<div class="nw-wrap rc-wrap"><table class="nw-table">
  <thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
  <tbody>
${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n')}
  </tbody>
</table></div>`

/** WEEKS_SHOWN: how many weeks the /history table shows; every week is in /api/history. */
export const WEEKS_SHOWN = 12

/** Where a list is linked only while it answers: a link to a path that does not answer 200 is never written. */
export const IMPOSTOR_LIST_FILLING = 'Impostor token list: filling'
/** The impostor list's states (the site's impostorListState): only "served" answers 200, and each other one is said as
 *  what it is, never as "filling" when it is not (outside review of #652). */
export const IMPOSTOR_LIST_STATES = Object.freeze(['served', 'filling', 'stalled', 'empty', 'unreadable', 'withheld'])
function impostorListPhrase ({ state, denylist }) {
  const p = IMPOSTOR_LIST_PATH
  if (state === 'served') return `<a href="${p.slice(1)}">${p}</a> (the look-alikes of the last 14 days, each tagged ${IMPOSTOR_TAG}, with its version history in <a href="api/history">/api/history</a>)`
  // Decimals still being read from the chain: the list names a look-alike only with them.
  if (state === 'filling') return `${IMPOSTOR_LIST_FILLING}: it names a look-alike only once its decimals are read from the chain${denylist ? `; until then the look-alikes of the last 14 days are in <a href="denylist.json">/denylist.json</a>` : ''}`
  // Every look-alike lacking decimals is one the chain would not give them for: no wait will fill it, an operator looks.
  if (state === 'stalled') return `${p} has no entry right now: the decimals of its look-alikes could not be read from the chain${denylist ? `; they are in <a href="denylist.json">/denylist.json</a>` : ''}`
  if (state === 'empty') return `${p} has no entry: no look-alike first seen in the last 14 days can be listed`
  if (state === 'unreadable') return `${p} is not served right now: a list of look-alike flags could not be checked against its issuer list`
  if (state === 'withheld') return `${p} is withheld right now: it failed its own schema check`
  return `${p} is not served right now`
}

/** /history: the per-week counts of one chain, and the short block that links the record together.
 *  lists says which lists answer now: { tokenlist: bool, impostor_state: one of IMPOSTOR_LIST_STATES, denylist: bool }, the
 *  same impostor_state recordBlocks takes; unsaid is "not served". */
export function historyRecordPart ({ record, chain, lists = {} }) {
  const rows = record.weeks.slice(0, WEEKS_SHOWN).map((w) => [esc(w.week), n(w.opened), n(w.closed_gone), n(w.closed_listed), n(w.closed_issuers_own)])
  const weeks = `<h3>Look-alike cases per week</h3>
  ${rows.length ? table(['Week of (Monday, UTC)', 'Opened', 'Closed', 'Closed: an issuer listed it', 'Closed: the issuer\'s own token'], rows) : '<ul class="hs-list"><li class="hs-empty">No case opened by our run yet.</li></ul>'}
  <p class="hs-more">${n(record.opened)} opened by our hourly run since the archive began, ${n(record.closed_listed)} of them later named by an issuer's own list and ${n(record.closed_issuers_own ?? 0)} the issuer's own token all along: our errors, kept and counted.${record.backfilled ? ` ${n(record.backfilled)} more were archived from our collector's earlier history and are not counted as ours.` : ''} Every week: <a href="api/history">/api/history</a>.</p>`
  const block = `<section class="hs-api rc-record" id="track-record" aria-label="Track record"><h3>Track record</h3><ul>
  <li>Each look-alike case above links the <a href="anchors/">daily anchor</a> that first holds it: the manifest of the day its row was written, timestamped in Bitcoin, so a case cannot be dated earlier after the fact.</li>
  <li>How often the issuer lists we hold were older than their limit, and the accuracy of our guard: <a href="status#freshness">Status</a>.</li>
  <li>Open lists in the token lists format: ${lists.tokenlist ? '<a href="tokenlist.json">/tokenlist.json</a> (the issuers\' tokens)' : '/tokenlist.json (the issuers\' tokens; not served right now, an issuer list is not fresh)'}. ${impostorListPhrase({ state: lists.impostor_state, denylist: lists.denylist })}.</li>
</ul></section>`
  return { weeks, block }
}

/** /status: the freshness history of each chain, the site's own days, and the accuracy lab. */
export function statusRecordPart ({ freshness, site, accuracy, chainNames = {} }) {
  const chains = Object.keys(freshness || {})
  const frRows = chains.filter((c) => freshness[c] && freshness[c].stats).map((c) => { const s = freshness[c].stats; return [esc(chainNames[c] || c), esc(s.since), `${n(s.days_recorded)} of ${n(s.days_in_span)}`, `${n(s.days_list_read)} of ${n(s.days_in_span)}`, n(s.stale_stretches), s.stale_stretches ? hm(s.stale_minutes) : '·', s.stale_stretches ? hm(s.longest_stale_minutes) : '·'] })
  const gapRows = chains.flatMap((c) => (freshness[c] && freshness[c].stats ? freshness[c].stats.latest : []).map((g) => [esc(chainNames[c] || c), esc(when(g.from)), g.to ? esc(when(g.to)) : 'still now', hm(g.minutes)]))
  const fresh = `<section class="st-chain st-record" id="freshness"><h2>Freshness and uptime, over time</h2>
  <p class="st-detail">How often the issuer list we hold was older than ${RECORD_GAP_S / 60} minutes ("stale"), from the recorder's own run log: one row per run, every 15 minutes per chain, each day's file anchored. A day "read" is a day it read the issuer's list whole at least once.</p>
  ${frRows.length ? table(['Chain', 'Since', 'Days run', 'Days read', 'Times stale', 'Time stale', 'Longest'], frRows) : '<p class="st-detail">The run log has not been read yet.</p>'}
  ${chains.filter((c) => !(freshness[c] && freshness[c].stats)).map((c) => `<p class="st-detail">${esc(chainNames[c] || c)}: ${esc((freshness[c] && freshness[c].error) || 'no run recorded yet')}.</p>`).join('')}
  ${gapRows.length ? `<details class="st-more"><summary>The latest stale stretches</summary>${table(['Chain', 'Stale from', 'Until', 'For'], gapRows)}</details>` : ''}
  <p class="st-detail">${site ? `The site answered requests on ${n(site.days_answered)} of the ${n(site.days_shown)} days since ${esc(site.since)} that its own request counter keeps (30 days at most), with ${n(site.server_errors)} server errors in ${n(site.requests)} requests.` : 'The site\'s own request counter has no day on record yet.'}</p>
</section>`
  const a = accuracy
  const acc = `<section class="st-chain st-record" id="accuracy"><h2>Accuracy</h2>
  ${a.state === 'measured'
    ? `<p class="st-detail">${esc(a.method)}</p>${table(['Window (UTC)', 'Sample', 'False alarms', 'Misses', 'Outcome unknown'], [[`${esc(a.window_from.slice(0, 10))} to ${esc(a.window_to.slice(0, 10))}`, n(a.sample), n(a.false_alarms), n(a.misses), n(a.unknown)]])}<p class="st-detail">Opened ${esc(a.opened_at.slice(0, 10))}. Errors are shown as counted, with the sample they come from.</p>`
    : `<p class="st-detail">Measuring since ${esc(dateWords(a.since))}; the window closes ${esc(dateWords(a.window_end))} and the first result is opened after ${esc(dateWords(a.result_after))}. It will be shown here with its false alarms, its misses and its sample size: the guard's verdicts during a fixed window, each checked against what happened to the token 24 hours later, preregistered before the run.</p>`}
</section>`
  return fresh + acc
}

// ── /record: the hub ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The hub's blocks, each a line or two from an existing source and the link to it. Pure: the site hands in what each
 * source says now.
 * @param {{ cases: Record<string, ReturnType<typeof caseRecord> & { archive_started_at?: string|null }>,
 *           freshness: Record<string, { stats: object|null, error: string|null }>, accuracy: object,
 *           lists: { tokenlist: { tokens: number, version: object }|null, impostors: { tokens: number, version: object }|null,
 *                    impostor_state?: string, denylist?: boolean },
 *           anchors: { days: number, newest: string|null }, chainNames?: Record<string, string>,
 *           exam?: { summary: object|null, reports: string|null }, signed?: boolean }} o
 *   exam: the public exam's latest summary (apps/stocks-exam.mjs get(), null when none is fresh) and the URL of its
 *   reports while the source is public (else null: there is no exam branch to link). signed: whether this host answers
 *   the verdict key file now (a link to it is written only then).
 */
export function recordBlocks ({ cases, freshness, accuracy, lists, anchors, chainNames = {}, exam = { summary: null, reports: null }, signed = false }) {
  const name = (c) => chainNames[c] || c
  const v = (x) => (x && x.version ? `${x.version.major}.${x.version.minor}.${x.version.patch}` : null)
  const cs = Object.entries(cases)
  const opened = cs.reduce((t, [, r]) => t + r.opened, 0)
  const listed = cs.reduce((t, [, r]) => t + r.closed_listed, 0), own = cs.reduce((t, [, r]) => t + (r.closed_issuers_own ?? 0), 0)
  const since = cs.map(([, r]) => r.archive_started_at).filter(Boolean).sort()[0] || null
  const fr = Object.entries(freshness).filter(([, f]) => f && f.stats)
  return [
    { id: 'impostors', title: 'Look-alikes caught, with time', href: 'history#track-record',
      text: cs.length ? `${n(opened)} look-alike cases opened by our hourly run${since ? ` since ${esc(since.slice(0, 10))}` : ''}, ${n(listed)} of them later named by an issuer's own list and ${n(own)} the issuer's own token all along: our errors, kept and counted. Each case shows when it was first seen and the daily anchor that first holds it.` : 'The case archive has not been read yet.' },
    { id: 'past', title: 'A past day, asked again', href: 'api#r-archive-at', more: 'How it answers',
      text: 'Ask what an address was on a day the archive holds: listed by its issuer, an open look-alike case, or unknown, with the daily anchor of the files that answer. A past day is answered as it was recorded that day, and an address an issuer has listed since is said to be one. Free, one address and one day a question.',
      form: pastDayForm(Object.keys(chainNames).length ? Object.keys(chainNames) : Object.keys(cases), name, anchors.newest) },
    examBlock(exam),
    { id: 'freshness', title: 'Uptime and freshness', href: 'status#freshness',
      text: fr.length ? fr.map(([c, f]) => `${esc(name(c))}: the recorder ran on ${n(f.stats.days_recorded)} of ${n(f.stats.days_in_span)} days since ${esc(f.stats.since)}; the issuer list was older than ${RECORD_GAP_S / 60} minutes ${n(f.stats.stale_stretches)} time${f.stats.stale_stretches === 1 ? '' : 's'}${f.stats.stale_stretches ? `, the longest ${hm(f.stats.longest_stale_minutes)}` : ''}.`).join(' ') : 'No recorder run is on record yet.' },
    { id: 'accuracy', title: 'Accuracy', href: 'status#accuracy',
      text: accuracy.state === 'measured' ? `${n(accuracy.false_alarms)} false alarms and ${n(accuracy.misses)} misses in a sample of ${n(accuracy.sample)}, ${esc(accuracy.window_from.slice(0, 10))} to ${esc(accuracy.window_to.slice(0, 10))}; the method is on Status.` : `Measuring since ${esc(dateWords(accuracy.since))}; the first result, with its false alarms and misses, after ${esc(dateWords(accuracy.result_after))}.` },
    // Linked only while served: the heading goes to the first list that answers now, else to /history's record.
    { id: 'lists', title: 'Open lists', href: lists.tokenlist ? 'tokenlist.json' : lists.impostors ? IMPOSTOR_LIST_PATH.slice(1) : lists.denylist ? 'denylist.json' : 'history#track-record',
      text: `${lists.tokenlist ? `${n(lists.tokenlist.tokens)} issuer tokens in <a href="tokenlist.json">/tokenlist.json</a>, version ${esc(v(lists.tokenlist))}` : '/tokenlist.json is not served right now (an issuer list is not fresh)'}; ${lists.impostors ? `${n(lists.impostors.tokens)} look-alikes of the last 14 days in <a href="${IMPOSTOR_LIST_PATH.slice(1)}">${IMPOSTOR_LIST_PATH}</a>, version ${esc(v(lists.impostors))}, each tagged ${IMPOSTOR_TAG}` : impostorListPhrase({ state: lists.impostor_state, denylist: lists.denylist })}. ${lists.impostors ? 'In the token lists format, free' : 'Free'}, no key.` },
    { id: 'anchors', title: 'Daily anchors', href: 'anchors/',
      text: anchors.days ? `${n(anchors.days)} daily manifests anchored in Bitcoin through OpenTimestamps, the newest for ${esc(anchors.newest)}. An anchor proves a file existed in that form by that day, not that it was right.` : 'No anchor manifest yet.' },
    { id: 'receipts', title: 'Check what we signed', href: 'docs/how-to/keep-a-receipt.md', more: 'Keep a receipt',
      text: `Ask for <code>receipt=1</code> and keep the answer: it names the issuer list it was decided against by its hash, and a script in our repository rechecks it later against the issuer's own list. ${signed ? 'A signed verdict verifies against <a href=".well-known/pos-verdict-keys.json">our key file</a>' : 'Signed verdicts are off on this host right now'} (<a href="docs/how-to/keep-a-signed-verdict.md">how to keep and check one</a>), and the same verdict can be kept as an offchain EAS attestation by <a href=".well-known/pos-eas-attesters.json">the attesters named here</a>, on the Base Sepolia test network only; a day's files are checked against Bitcoin as in <a href="docs/how-to/verify-an-anchor.md">verify an anchor</a>. ${signed ? 'The signing key is a test key, on a test network, and no outside audit has been published' : 'No outside audit of the signing has been published'}: a signature proves we said it, not that it is true.` },
    { id: 'changes', title: 'What changed, and what we do not hold', href: 'docs/changelog.md', more: 'Read the changelog',
      text: 'Every release and every fix, dated, in <a href="docs/changelog.md">the changelog</a>; what a signature does not prove in <a href="docs/reference/signed-verdicts.md#known-limits">its known limits</a>; what we do not defend against in <a href="docs/explanation/threat-model.md">the threat model</a>.' },
  ]
}

/** The public exam's block: the latest fresh result as the exam reported it, or a plain line that there is none now. */
function examBlock ({ summary, reports } = {}) {
  const s = summary
  const where = reports ? 'in the exam branch of our public repository' : 'in the exam branch of our repository, once its source is public'
  const text = s
    ? `On ${esc(dateWords(s.day))} the public exam asked this site about ${n(s.total)} tokens whose right answer comes from the issuers themselves: ${n(s.failures_total)} wrong answer${s.failures_total === 1 ? '' : 's'}${s.unasked ? `, and ${n(s.unasked)} not answered, counted against us` : ''}. Each wrong answer is published ${where}, with the hash of the question set so anyone can rerun it. A look-alike an issuer later lists is counted as our error in the first part above.`
    : `No exam result from the last 36 hours could be read right now. The exam runs once a day and its reports are kept ${where}. A look-alike an issuer later lists is counted as our error in the first part above.`
  return { id: 'exam', title: 'Our wrong answers, every day', href: reports || 'docs/how-to/check-us.md', more: reports ? 'Read the reports' : 'How we are checked', text }
}

/** A GET form on /api/archive/at (the free one-address-one-day window): no script, the answer is the API's own JSON. */
function pastDayForm (chains, name, newest) {
  if (!chains.length) return ''
  const day = typeof newest === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(newest) ? newest : ''
  return `<form class="rc-past" action="api/archive/at" method="get" autocomplete="off">
        <label>Chain <select name="chain">${chains.map((c) => `<option value="${esc(c)}">${esc(name(c))}</option>`).join('')}</select></label>
        <label class="rc-addr">Token address <input name="address" required pattern="0x[0-9a-fA-F]{40}" maxlength="42" spellcheck="false" placeholder="0x…"></label>
        <label>Day <input name="date" type="date" required${day ? ` max="${day}" value="${day}"` : ''}></label>
        <button type="submit">Ask the archive</button>
      </form>`
}

export function recordPage ({ blocks, now, version, assets }) {
  const items = blocks.map((b) => `
    <section class="ap-sec" id="${b.id}" aria-labelledby="${b.id}-title">
      <div class="ap-sec-head"><h2 id="${b.id}-title"><a href="${esc(b.href)}"${/^https?:/.test(b.href) ? ' rel="noopener noreferrer"' : ''}>${esc(b.title)}</a></h2></div>
      <p class="ap-sec-lede">${b.text} <a href="${esc(b.href)}"${/^https?:/.test(b.href) ? ' rel="noopener noreferrer"' : ''}>${b.more || (b.id === 'lists' && !/^history/.test(b.href) ? 'Open the list' : 'See the record')} &rarr;</a></p>${b.form ? `
      ${b.form}` : ''}
    </section>`).join('')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Track record · Proof of Stock</title>
  <meta name="description" content="Proof of Stock's dated record in one place: look-alikes with their first-seen times and Bitcoin anchors, any address on a past day, the daily public exam and its wrong answers, freshness, open token lists, the daily anchors and how to check what we signed.">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx ap">
  ${siteBar({ current: null })}
  <main class="ap-main">
    <section class="ap-hero">
      <p class="ap-kicker">Track record</p>
      <h1>What we said, <em>and when</em></h1>
      <p class="ap-lede">What we said then, and what turned out, errors included. This page keeps nothing of its own: each part below is a line computed from its source when you load it, and a link to that source, so you can check it without taking our word.</p>
    </section>
${items}

    <p class="st-note">Built ${esc(when(new Date(now).toISOString()))} · v${esc(version)}</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
