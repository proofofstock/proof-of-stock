// evm/core/stocks/signals.mjs: the signal feed's model (PLAN-2026-12 stage 3): one shape for every fact the archives
// already hold, each with its time, its source and a link to its evidence. Pure functions, no I/O: the site's store
// (apps/signals-store.mjs) runs them over what it holds in memory.
//
// ⚠ FACTS WITH EVIDENCE, NEVER ADVICE. A signal says what changed and where to check it: the issuer's list, a case in
//   the look-alike archive, a premium reading, a transfer rule read on chain, a pool's depth. It never says buy, sell
//   or avoid. Every signal carries `evidence.url`, a public route of this site that shows the same fact.
// ⚠ DERIVED, NOT INVENTED. Every signal is computed from an append-only archive (H1 cases, H2 registry snapshots, the
//   peg readings, the B20 outbox, pool life). The same archive gives the same signals with the same ids, so a restart
//   or a second derivation never makes a fact twice.
// ⚠ "LISTED" COMES FROM THE LIST LOCKS. A token the issuer's list added is signalled only once the chain backs it
//   (docs/list-locks-tz.md): the same trust /verify uses. A record the locks hold is not signalled until they release
//   it, and never if they do not. A look-alike's original is named only while it is a trusted record.
// ⚠ A LOOK-ALIKE'S TEXT IS ITS CREATOR'S. Its symbol and name travel as labels (untrusted-text.mjs), and no summary
//   sentence quotes them.

import crypto from 'node:crypto'
import { symbolLabel, nameLabel } from './untrusted-text.mjs'
import { alertabilityOf, notAlertableLine, gapMayTrip, marketBlock, liveOf } from './market-block.mjs'
import { GONE_AFTER_RUNS, TRACK_FROM_USD, HOLD_MS, HOLD_BOUNCED_MS, BOUNCE_MEMORY_MS } from './pool-life.mjs'
import { FROZEN_POOL_S, FROZEN_REF_MOVE } from './pool-still.mjs'

/** The premium a crossing is signalled at, as a fraction: the limit simulate_buy applies by default (simulate.mjs). */
export const PREMIUM_SIGNAL_AT = 0.03
/** ...and the level it must come back under before a return is signalled, so one reading at the edge is not two signals. */
export const PREMIUM_CLEAR_AT = 0.015

// A pool's fall is written only once every reading has shown it for hours (pool-life.mjs): said as it is, not "the next
// reading" (methodology review, 07.12).
const POOL_HOLD = `and every reading for ${HOLD_MS / 3600e3} hours since still showed it (${HOLD_BOUNCED_MS / 3600e3} hours for a pool that came back from a fall in the last ${BOUNCE_MEMORY_MS / 86400e3} days)`

/** Every signal type, with what it means. The docs and the API's own answers quote these. */
export const SIGNAL_TYPES = Object.freeze({
  issuer_listed: 'the issuer added this token to its list (a registry snapshot, H2), and the chain backs it: the issuer\'s factory created it',
  issuer_delisted: 'the issuer removed this token from its list (a registry snapshot, H2)',
  multiplier_changed: 'the issuer\'s multiplier, or its pending multiplier, for this token changed on its list',
  pause_changed: 'the issuer\'s pause flags for this token changed on its list',
  lookalike_opened: 'a token that copies an issuer-listed stock was flagged: a case opened in the look-alike archive (H1)',
  lookalike_changed: 'an open look-alike case changed what it copies',
  lookalike_closed: 'a look-alike case closed: the issuer listed the token, or it no longer copies a listed stock',
  premium_above: `the premium of the token's deepest pool over the issuer's reference reached ${PREMIUM_SIGNAL_AT * 100}% either way, and the next reading held it; not when the pool's own price stood still at both readings (only the reference moved)`,
  premium_back: `the premium came back within ${PREMIUM_CLEAR_AT * 100}% after a premium_above, and the next reading held it`,
  halt_changed: 'the issuer\'s trading halt for this token\'s share started or ended (Robinhood: isTradingHalt on its price feed), and the next reading held it; only where the issuer publishes a halt flag (Coinbase publishes none: never on Base today)',
  pool_frozen: `only the issuer's reference moved: the token's deepest pool has not traded for ${FROZEN_POOL_S / 3600} hours of readings while the reference moved more than ${FROZEN_REF_MOVE * 100}%; its price sets no premium unless a pool that trades agrees with it`,
  b20_rule_changed: 'a transfer rule the issuer\'s B20 contract enforces changed on Base: a pause, a policy, or the answer for a kind of account',
  pool_drop: `the depth of a tracked pool fell to half or less of its highest reading in the hour before, ${POOL_HOLD}`,
  pool_drained: `a tracked pool fell below $${TRACK_FROM_USD.toLocaleString('en-US')} of depth, ${POOL_HOLD}`,
  pool_gone: `a tracked pool was absent from ${GONE_AFTER_RUNS} complete readings in a row`,
})
export const TYPE_NAMES = Object.freeze(Object.keys(SIGNAL_TYPES))

/** Where each type comes from: the `source` field of a signal. */
export const SOURCE_OF = Object.freeze({
  issuer_listed: 'issuer_registry', issuer_delisted: 'issuer_registry', multiplier_changed: 'issuer_registry', pause_changed: 'issuer_registry',
  lookalike_opened: 'lookalike_archive', lookalike_changed: 'lookalike_archive', lookalike_closed: 'lookalike_archive',
  premium_above: 'peg_readings', premium_back: 'peg_readings', pool_frozen: 'peg_readings', halt_changed: 'peg_readings',
  b20_rule_changed: 'b20_rules',
  pool_drop: 'pool_life', pool_drained: 'pool_life', pool_gone: 'pool_life',
})

export const NOT_ADVICE = 'Facts with their time, source and evidence, not trading signals or advice. Check the evidence link before acting on any of them.'

const ADDRESS = /^0x[0-9a-f]{40}$/
const addr = (a) => { const s = String(a || '').toLowerCase(); return ADDRESS.test(s) ? s : null }
const iso = (ms) => new Date(ms).toISOString()
const pct = (p) => `${p >= 0 ? '+' : ''}${(p * 100).toFixed(2)}%`
// ⚠ THE ISSUER'S TEXT IS QUOTED AS A LABEL TOO. A summary is a sentence we sign and an agent reads; a symbol, a multiplier
//   or a pause flag from the issuer's API is put into it only through these, so no source can write a sentence of ours.
const sym = (s, t) => symbolLabel(s) || t
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : v == null ? 'none' : 'unreadable')
const flags = (a) => (Array.isArray(a) ? a.map((f) => (/^[a-z_]{1,32}$/i.test(String(f)) ? String(f) : 'unreadable')).join(', ') : '')

/** A signal's id: the hash of what it says, so the same fact always gets the same id. */
export function signalId (type, chain, parts) {
  return 'sg_' + crypto.createHash('sha256').update(JSON.stringify([type, chain, ...parts])).digest('hex').slice(0, 24)
}

/** One signal, in the one shape every route and webhook carries. */
function make ({ type, chain, token, related = null, symbol = null, at, summary, data = {}, evidence, idParts }) {
  return { id: signalId(type, chain, idParts), type, chain, token, related_token: related, symbol, at, source: SOURCE_OF[type], summary, data, evidence }
}

// ---------------------------------------------------------------------------------------------------------- the list

/**
 * The issuer's list, from its archived snapshots (apps/stocks-history.mjs keeps each row whole as `row`): what each
 * snapshot added, removed or changed against the one before. The first snapshot of an archive is its start, not a
 * change, and says nothing.
 * @param {object} p
 * @param {Array} p.rows        history.raw(chain).registry, oldest first: { row: { fetched_at, hash, prev_hash, body } }
 * @param {(a:string)=>boolean} p.trusted  whether the list locks back this address now
 */
export function registrySignals ({ chain, rows, from, origin, trusted = () => true }) {
  const out = []
  // The last pause each address was READ with, and when: a snapshot that could not read it (pause_unread) keeps the one
  // before. Kept across every row, those before `from` too, so a change across an unread gap is still said.
  const lastRead = new Map()
  const unreadOf = (rw) => new Set((Array.isArray(rw.pause_unread) ? rw.pause_unread : []).map((x) => String(x).toLowerCase()))
  const noteRead = (rw) => {
    if (!rw || !Array.isArray(rw.body)) return
    const unread = unreadOf(rw)
    for (const r of rw.body) { const a = r && addr(r.address); if (a && Array.isArray(r.paused) && !unread.has(a)) lastRead.set(a, { paused: r.paused, at: rw.fetched_at ?? null }) }
  }
  for (let i = 1; i < (rows || []).length; i++) {
    const row = rows[i]?.row, prevRow = rows[i - 1]?.row
    noteRead(prevRow)
    if (!row || !prevRow || !Array.isArray(row.body) || !Array.isArray(prevRow.body)) continue
    const at = Date.parse(row.fetched_at)
    if (!Number.isFinite(at) || at < from) continue
    // Keyed by the address as /verify reads it, lower case: a change of case at the issuer is not a delisting.
    const keyed = (body) => new Map(body.filter((r) => r && addr(r.address)).map((r) => [addr(r.address), r]))
    const prev = keyed(prevRow.body), next = keyed(row.body)
    const unreadPrev = unreadOf(prevRow), unreadNext = unreadOf(row)
    const hex = String(row.hash || '').replace(/^sha256:/, '')
    // How big the snapshot's change was: a list that loses hundreds at once (a pruning, or a fault upstream) says so on
    // every one of its signals, so a reader can tell one delisting from a mass one before acting on it.
    const added = [...next.keys()].filter((a) => !prev.has(a)).length, removed = [...prev.keys()].filter((a) => !next.has(a)).length
    const size = { added_in_snapshot: added, removed_in_snapshot: removed, records_before: prev.size, records_after: next.size }
    const evidence = { url: `${origin}/api/history/registry?chain=${chain}&date=${row.fetched_at.slice(0, 10)}`, registry_hash: row.hash || null, prev_hash: row.prev_hash || null, list_url: /^[0-9a-f]{64}$/.test(hex) ? `${origin}/api/list/${hex}` : null }
    for (const [a, r] of next) {
      const t = addr(a)
      if (!t) continue
      const p = prev.get(a)
      if (!p) {
        // ⚠ Signalled only once the chain backs it, as /verify would call it listed. Its id is the snapshot's, so the
        //   signal is the same whenever the locks release it.
        if (!trusted(t)) continue
        out.push(make({ type: 'issuer_listed', chain, token: t, symbol: r.symbol ?? null, at: row.fetched_at, idParts: [t, row.hash],
          summary: `The issuer's list added ${sym(r.symbol, t)} on ${chain}, and the chain backs it.`, data: { name: r.name ?? null, isin: r.isin ?? null, multiplier: r.multiplier ?? null, ...size }, evidence: { ...evidence, verify_url: `${origin}/verify?chain=${chain}&address=${t}` } }))
        continue
      }
      if (p.multiplier !== r.multiplier || (p.multiplier_pending ?? null) !== (r.multiplier_pending ?? null)) {
        out.push(make({ type: 'multiplier_changed', chain, token: t, symbol: r.symbol ?? null, at: row.fetched_at, idParts: [t, row.hash],
          summary: `The issuer's multiplier for ${sym(r.symbol, t)} on ${chain} changed${p.multiplier !== r.multiplier ? ` from ${num(p.multiplier)} to ${num(r.multiplier)}` : ''}${(p.multiplier_pending ?? null) !== (r.multiplier_pending ?? null) ? `; pending ${num(p.multiplier_pending)} to ${num(r.multiplier_pending)}` : ''}.`,
          data: { from: p.multiplier ?? null, to: r.multiplier ?? null, pending_from: p.multiplier_pending ?? null, pending_to: r.multiplier_pending ?? null }, evidence }))
      }
      // A pause not published (null, Ondo and Dinari) is unknown on either side: no change is claimed from or to it. The
      // archive stores such a pause as [] in its hashed body; the row's pause_unread names those addresses, and their []
      // is read as unknown (outside review, 15.12).
      const pp = Array.isArray(p.paused) && !unreadPrev.has(a) ? p.paused : null, rp = Array.isArray(r.paused) && !unreadNext.has(a) ? r.paused : null
      if (pp && rp && JSON.stringify(pp) !== JSON.stringify(rp)) {
        out.push(make({ type: 'pause_changed', chain, token: t, symbol: r.symbol ?? null, at: row.fetched_at, idParts: [t, row.hash],
          summary: `The issuer's pause flags for ${sym(r.symbol, t)} on ${chain} changed from [${flags(pp)}] to [${flags(rp)}].`, data: { from: pp, to: rp }, evidence }))
      } else if (!pp && rp && unreadPrev.has(a)) {
        // ⚠ ACROSS AN UNREAD GAP (audit of #546, 15.12): the snapshot before could not read the pause, so this one is
        //   compared with the last one that did. A difference is a change, said with from: null, since when it happened
        //   inside the gap is not known; the last reading and its time are in last_read. The same flags, or no reading
        //   ever, claim nothing.
        const last = lastRead.get(a)
        if (last && JSON.stringify(last.paused) !== JSON.stringify(rp)) {
          out.push(make({ type: 'pause_changed', chain, token: t, symbol: r.symbol ?? null, at: row.fetched_at, idParts: [t, row.hash],
            summary: `The issuer's pause flags for ${sym(r.symbol, t)} on ${chain} are now [${flags(rp)}]; they were [${flags(last.paused)}] when last read, and could not be read in between, so when they changed is not known.`,
            data: { from: null, to: rp, last_read: { paused: last.paused, at: last.at } }, evidence }))
        }
      }
    }
    for (const [a, p] of prev) {
      const t = addr(a)
      if (!t || next.has(a)) continue
      out.push(make({ type: 'issuer_delisted', chain, token: t, symbol: p.symbol ?? null, at: row.fetched_at, idParts: [t, row.hash],
        summary: `The issuer's list no longer holds ${sym(p.symbol, t)} on ${chain}.`, data: { name: p.name ?? null, isin: p.isin ?? null, ...size }, evidence }))
    }
  }
  return out
}

// ------------------------------------------------------------------------------------------------------ look-alikes

/**
 * The look-alike archive (H1): every observed case event. A backfilled one was never seen happen and is not a signal.
 * @param {(a:string)=>boolean} p.trusted  the original is named only while the list locks back it
 */
// `claim`: may the address be called a look-alike now (the site's publication gate). An opened or changed case of an
// address it refuses is not signalled; it is derived again on every refresh, so it is signalled once the gate allows it.
export function caseSignals ({ chain, events, from, origin, trusted = () => true, claim = () => true }) {
  const out = []
  for (const e of events || []) {
    if (!e || e.source !== 'observed') continue
    const at = Date.parse(e.at), t = addr(e.address)
    if (!t || !Number.isFinite(at) || at < from) continue
    const original = addr(e.registry_address)
    const related = original && trusted(original) ? original : null
    const imitates = e.registry_symbol == null ? null : symbolLabel(e.registry_symbol)
    const what = imitates ? `imitating ${imitates}` : 'copying the issuer\'s naming'
    const evidence = { url: `${origin}/api/history/cases?chain=${chain}&since=${encodeURIComponent(e.at)}&event=${e.event}`, verify_url: `${origin}/verify?chain=${chain}&address=${t}` }
    const data = { kind: e.kind ?? null, imitates_symbol: imitates, look_alike_symbol: symbolLabel(e.symbol), look_alike_name: nameLabel(e.name), first_seen_at: e.first_seen_at ?? null }
    // ⚠ `symbol` is null: the token is the look-alike, and a reader mapping token to symbol must never label it with the
    //   stock it imitates. What it imitates is data.imitates_symbol.
    const base = { chain, token: t, related, symbol: null, at: e.at, evidence, idParts: [t, e.event, e.at] }
    if ((e.event === 'opened' || e.event === 'kind_changed') && !claim(t)) continue
    if (e.event === 'opened') out.push(make({ ...base, type: 'lookalike_opened', summary: `A token on ${chain}, ${t}, was flagged ${what}.`, data }))
    else if (e.event === 'kind_changed') out.push(make({ ...base, type: 'lookalike_changed', summary: `The look-alike ${t} on ${chain} now matches as ${e.kind}${e.previous_kind ? ` (was ${e.previous_kind})` : ''}.`, data: { ...data, previous_kind: e.previous_kind ?? null } }))
    else if (e.event === 'listed') out.push(make({ ...base, type: 'lookalike_closed', summary: `The case of ${t} on ${chain} closed: the issuer listed it.`, data: { ...data, reason: 'listed_by_issuer' } }))
    else if (e.event === 'gone') out.push(make({ ...base, type: 'lookalike_closed', summary: `The case of ${t} on ${chain} closed (${e.gone_reason || 'no_longer_matches'}).`, data: { ...data, reason: e.gone_reason || 'no_longer_matches' } }))
  }
  return out
}

// ------------------------------------------------------------------------------------------------------- premiums

/**
 * Crossings of the premium threshold in a token's readings (the deepest pool's premium, oldest first): a crossing
 * counts once the next reading holds it, and is signalled at that confirming reading. A refused premium (null) breaks
 * the pair. The state before the first reading is unknown, so a window that opens above the threshold says nothing:
 * a crossing is only one the readings saw happen.
 * ⚠ A POOL THAT DID NOT TRADE DID NOT MOVE. A rise past the threshold where the deepest pool's price stood still at both
 *   readings of the pair (`still`, readings-window.mjs) is the issuer's reference moving, not the token's market: it is
 *   not signalled, and the state stays where it was, so a later rise the pool itself makes is signalled then. The
 *   return is signalled as before. A reading whose `still` is unknown counts as a pool that moved.
 * @param {Array<[number, number|null, boolean|null, number|null]>} points  [ms, premium, still, reference age s] oldest first
 * @returns {Array<{ type, at, premium, first_at, first_premium, reference_age_s }>}  reference_age_s at the confirming reading
 */
export function premiumCrossings (points, { at = PREMIUM_SIGNAL_AT, clear = PREMIUM_CLEAR_AT } = {}) {
  const out = []
  let state = null, pending = null
  for (const [t, p, still, refAge] of points || []) {
    if (typeof p !== 'number' || !Number.isFinite(p)) { pending = null; continue }
    const a = Math.abs(p)
    const cls = a >= at ? 'out' : a < clear ? 'in' : 'mid'
    if (cls === 'mid') { pending = null; continue }
    if (state === null) { state = cls; continue }
    if (cls === state) { pending = null; continue }
    if (pending && pending.to === cls) {
      if (cls === 'out' && pending.still === true && still === true) { pending = null; continue }
      out.push({ type: cls === 'out' ? 'premium_above' : 'premium_back', at: t, premium: p, first_at: pending.t, first_premium: pending.p, reference_age_s: Number.isFinite(refAge) ? refAge : null })
      state = cls; pending = null
    } else pending = { t, p, to: cls, still }
  }
  return out
}

/**
 * Whether a session (usEquitySession's answer) is outside the regular US session: pre, post or closed. `unknown` and no
 * session at all are not: nothing is excused on a guess. It is exactly where a gap may not trip (gapMayTrip, Spec C §4).
 */
export const isAfterHours = (s) => !gapMayTrip(s)
export { gapMayTrip }

/**
 * Where the token's deepest pool became frozen in its readings (oldest first): the first reading whose fifth field (since
 * when the pool has been frozen, readings-window.mjs frozenSinceOf) is set after one where it was not, or set to another
 * start. The state before the first reading is unknown, so a window that opens on a frozen pool says nothing: an episode
 * is only one the readings saw begin. One per episode; its id is the start of the stillness, so the same episode read
 * again is the same signal.
 * @returns {Array<{ at, frozen_since, premium }>}
 */
export function frozenStarts (points) {
  const out = []
  let prev
  for (const [t, p, , , since] of points || []) {
    const cur = Number.isFinite(since) ? since : null
    if (cur != null && prev !== undefined && prev !== cur) out.push({ at: t, frozen_since: cur, premium: typeof p === 'number' && Number.isFinite(p) ? p : null })
    prev = cur
  }
  return out
}

/**
 * Where the issuer's trading halt flipped in the token's readings (oldest first): the sixth field of a point
 * (readings-window.mjs haltedOf), true or false as the issuer's feed said it, null where it says nothing. A flip counts
 * once the next reading with a flag holds it, so one odd reading is no signal; a null reading neither breaks nor makes
 * one. The state before the first flag is unknown, so a window that opens on a halt says nothing.
 * @returns {Array<{ at, halted, first_at }>}  at: the confirming reading
 */
export function haltFlips (points) {
  const out = []
  let state = null, pending = null
  for (const [t, , , , , halted] of points || []) {
    if (halted !== true && halted !== false) continue
    if (state === null) { state = halted; continue }
    if (halted === state) { pending = null; continue }
    if (pending) { out.push({ at: t, halted, first_at: pending.t }); state = halted; pending = null } else pending = { t }
  }
  return out
}

/**
 * The premium crossings of every trusted record of a chain, from the readings window held in memory.
 * @param {Map} p.byToken   readings-window byToken: address -> { points }
 * @param {Array} p.records the trusted records (freshRecords): only these are read
 * @param {(ms:number)=>object} p.session  usEquitySession, for the market's state at the confirming reading
 */
export function premiumSignals ({ chain, byToken, records, from, origin, session = null }) {
  const out = []
  if (!byToken) return out
  for (const r of records || []) {
    const t = addr(r.address)
    const e = t ? byToken.get(t) : null
    if (!e || !Array.isArray(e.points)) continue
    for (const c of premiumCrossings(e.points)) {
      if (c.at < from) continue
      const above = c.type === 'premium_above'
      // ⚠ AFTER HOURS IS FLAGGED (Spec C, owner 11.12): outside the regular US session the issuer's price is the last close
      //   while the pool trades on, so a crossing then is expected, not a depeg. It is still told, flagged after_hours and
      //   said so; a session the calendar does not know is never called after hours.
      const s = session ? session(c.at) : null
      const afterHours = isAfterHours(s)
      // Alertable (Spec C addendum, #489 audit): the crossing's own reference decides, at the confirming reading. Outside
      // the session a reference the issuer still quotes is live (normal rules, alertable); one standing since the close
      // is not alertable (after_hours, reference_frozen). The reading itself is fresh by construction: no stale_reading.
      const refAt = Number.isFinite(c.reference_age_s) ? new Date(c.at - c.reference_age_s * 1000).toISOString() : null
      const m = s ? marketBlock(c.at, { session: s, referenceUpdatedAt: refAt }) : null
      const live = liveOf(m, c.reference_age_s)
      const al = alertabilityOf({ session: s, market: m, live })
      out.push(make({ type: c.type, chain, token: t, symbol: r.symbol ?? null, at: iso(c.at), idParts: [t, c.at],
        summary: (above
          ? `The deepest pool of ${sym(r.symbol, t)} on ${chain} traded at ${pct(c.premium)} against the issuer's reference, past ${PREMIUM_SIGNAL_AT * 100}%, in two readings in a row.`
          : `The premium of ${sym(r.symbol, t)} on ${chain} came back to ${pct(c.premium)}, within ${PREMIUM_CLEAR_AT * 100}%, in two readings in a row.`)
          + (afterHours && !live ? " Outside the regular US session (after_hours): the issuer's price is the last close while the pool trades on, so a gap is expected and is not a depeg." : '')
          + (afterHours && live ? " Outside the regular US session, but the issuer is still quoting this token: the gap is measured against a live price." : '')
          + (al.alertable ? '' : ' ' + notAlertableLine(al)),
        // The reference's age at the confirming reading: a premium against a reference hours old is partly the market
        // moving since (methodology review, 07.12).
        data: { premium: c.premium, first_premium: c.first_premium, first_at: iso(c.first_at), threshold: above ? PREMIUM_SIGNAL_AT : PREMIUM_CLEAR_AT, market: s ? s.session : null, after_hours: afterHours, alertable: al.alertable, not_alertable_reasons: al.not_alertable_reasons, reference_age_s: c.reference_age_s ?? null },
        evidence: { url: `${origin}/api/passport?chain=${chain}&address=${t}`, readings_day: iso(c.at).slice(0, 10), anchors_url: `${origin}/anchors/`, note: 'the premium readings of that day are in the day\'s data files, whose hashes the day\'s anchor timestamps' } }))
    }
    // The issuer's trading halt started or ended (Robinhood's isTradingHalt; Coinbase publishes none, so never on Base today).
    for (const h of haltFlips(e.points)) {
      if (h.at < from) continue
      out.push(make({ type: 'halt_changed', chain, token: t, symbol: r.symbol ?? null, at: iso(h.at), idParts: [t, h.first_at, h.halted],
        summary: `The issuer ${h.halted ? 'halted trading in' : 'ended the trading halt of'} the share behind ${sym(r.symbol, t)} on ${chain}, in two readings in a row.`,
        data: { halted: h.halted, first_at: iso(h.first_at), market: session ? session(h.at).session : null },
        evidence: { url: `${origin}/api/passport?chain=${chain}&address=${t}`, readings_day: iso(h.at).slice(0, 10), anchors_url: `${origin}/anchors/`, note: 'the readings of that day are in the day\'s data files, whose hashes the day\'s anchor timestamps; each row\'s reference.halted is the issuer\'s flag' } }))
    }
    // Only the reference moved: the deepest pool stood still for hours while the share traded (pool-still.mjs).
    for (const f of frozenStarts(e.points)) {
      if (f.at < from) continue
      out.push(make({ type: 'pool_frozen', chain, token: t, symbol: r.symbol ?? null, at: iso(f.at), idParts: [t, f.frozen_since],
        summary: `The deepest pool of ${sym(r.symbol, t)} on ${chain} has not traded since ${iso(f.frozen_since)}: only the issuer's reference moved, by more than ${FROZEN_REF_MOVE * 100}%.`,
        data: { frozen_since: iso(f.frozen_since), still_h: Math.round((f.at - f.frozen_since) / 360e3) / 10, premium: f.premium, market: session ? session(f.at).session : null },
        evidence: { url: `${origin}/api/passport?chain=${chain}&address=${t}`, readings_day: iso(f.at).slice(0, 10), anchors_url: `${origin}/anchors/`, note: 'the readings of that day are in the day\'s data files, whose hashes the day\'s anchor timestamps; each row\'s pools.top carries still_since and frozen' } }))
    }
  }
  return out
}

// -------------------------------------------------------------------------------------------------------- B20 rules

/**
 * The B20 outbox (apps/b20-reader.mjs): each change of a trusted Base token's transfer rules, read at a block that two
 * RPCs agreed on. The probe accounts are named by kind; no address of a wallet is carried.
 */
export function b20Signals ({ events, from, origin, explorer = null }) {
  const out = []
  for (const e of events || []) {
    const t = addr(e && e.token), at = Date.parse(e && e.at)
    if (!t || !Number.isFinite(at) || at < from) continue
    // The account is named by its kind; anything shaped like an address is not a kind and is not carried.
    const account = typeof e.account === 'string' && /^[a-z_]{1,40}$/.test(e.account) ? e.account : null
    const scope = /^[a-z_]{1,20}$/.test(String(e.scope)) ? e.scope : null
    const yn = (v) => (v === true ? 'allowed' : v === false ? 'refused' : 'unknown')
    const what = e.kind === 'paused' ? `transfers ${e.to === true ? 'paused' : 'unpaused'}` : e.kind === 'policy_id' ? `the ${scope ? scope + ' ' : ''}policy changed` : `the answer for ${account || 'an account'} (${scope || 'transfer'}) changed from ${yn(e.from)} to ${yn(e.to)}`
    out.push(make({ type: 'b20_rule_changed', chain: 'base', token: t, symbol: e.symbol == null ? null : symbolLabel(e.symbol), at: e.at, idParts: [e.id ?? null, t, e.block_hash ?? null, e.kind, e.scope ?? null, e.account ?? null],
      summary: `On Base, ${sym(e.symbol, t)}: ${what}, at block ${Number.isInteger(e.block) ? e.block : 'unknown'}.`,
      data: { kind: e.kind, scope: e.scope ?? null, account, from: e.from ?? null, to: e.to ?? null },
      evidence: { url: Number.isInteger(e.seq) ? `${origin}/api/status/b20/events?after=${e.seq - 1}&limit=1` : `${origin}/api/status/b20`, block: e.block ?? null, block_hash: e.block_hash ?? null, block_url: explorer && Number.isInteger(e.block) ? `${explorer}/block/${e.block}` : null } }))
  }
  return out
}

// ------------------------------------------------------------------------------------------------------- pool life

/** Pool life's event names (apps/stocks-pools.mjs), and the signal each becomes. born and revived are not signals. */
const POOL_TYPES = Object.freeze({ drop: 'pool_drop', drained: 'pool_drained', gone: 'pool_gone' })

/**
 * Pool life's events, through an adapter: `source` is whatever holds them (createPoolStore, once stage 1 is in), and
 * `raw(chain).events` its rows oldest first. With no source, or one without that shape, there are none.
 */
export function poolEventsOf (source, chain) {
  try {
    const ev = source && typeof source.raw === 'function' ? source.raw(chain)?.events : null
    return Array.isArray(ev) ? ev : []
  } catch (_) { return [] }
}

export function poolSignals ({ chain, events, from, origin, explorer = null }) {
  const out = []
  for (const e of events || []) {
    const type = e && Object.hasOwn(POOL_TYPES, e.event) ? POOL_TYPES[e.event] : null
    const t = addr(e && e.token_address), pool = addr(e && e.pool) || (typeof e?.pool === 'string' && /^0x[0-9a-f]{64}$/.test(e.pool) ? e.pool : null)
    const at = Date.parse(e && e.at)
    if (!type || !t || !pool || !Number.isFinite(at) || at < from || e.source === 'already_live') continue
    const usd = (v) => (typeof v === 'number' && Number.isFinite(v) ? '$' + Math.round(v).toLocaleString('en-US') : 'unknown')
    out.push(make({ type, chain, token: t, symbol: e.symbol == null ? null : symbolLabel(e.symbol), at: e.at, idParts: [t, pool, e.event, e.at],
      summary: e.event === 'gone' ? `A tracked pool of ${sym(e.symbol, t)} on ${chain} is gone from the readings.` : `A tracked pool of ${sym(e.symbol, t)} on ${chain} ${e.event === 'drop' ? 'lost half or more of its depth' : 'drained'}: ${usd(e.before_usd)} to ${usd(e.after_usd)}.`,
      data: { pool, dex_id: e.dex_id ?? null, before_usd: e.before_usd ?? null, after_usd: e.after_usd ?? null, peak_usd: e.peak_usd ?? null, token_deepest: e.token_deepest === true },
      evidence: { url: `${origin}/api/history/pools?chain=${chain}&token=${t}`, pool_url: explorer && ADDRESS.test(pool) ? `${explorer}/address/${pool}` : null } }))
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------- queries

/**
 * The filter of a query or a subscription, parsed from its raw parts. { error } on the first bad part.
 * @param {object} q  { chain, tokens (comma string or array), types (comma string or array) }
 */
export function parseFilter ({ chain = null, tokens = null, types = null } = {}, { chains, maxTokens = 200 } = {}) {
  const list = (v) => (v == null || v === '' ? null : (Array.isArray(v) ? v : String(v).split(',')).map((s) => String(s).trim()).filter(Boolean))
  if (chain != null && chain !== '' && !chains.includes(chain)) return { error: `chain must be one of ${chains.join(', ')}` }
  const tk = list(tokens)
  if (tk && tk.length > maxTokens) return { error: `tokens takes at most ${maxTokens} addresses` }
  const badT = tk ? tk.findIndex((a) => !/^0x[0-9a-fA-F]{40}$/.test(a)) : -1
  if (badT >= 0) return { error: `tokens[${badT}] must be 0x followed by 40 hex characters` }
  const ty = list(types)
  const badY = ty ? ty.find((y) => !TYPE_NAMES.includes(y)) : undefined
  if (badY !== undefined) return { error: `types must be among ${TYPE_NAMES.join(', ')}` }
  return { chain: chain || null, tokens: tk && tk.length ? [...new Set(tk.map((a) => a.toLowerCase()))] : null, types: ty && ty.length ? [...new Set(ty)] : null }
}

// A filter's token and type lists as sets, built once per filter object: a filter of 200 tokens is read against every
// signal of a page and of every webhook tick, and an array would be walked for each one. The filter itself stays plain
// JSON (a subscription's filter is written to webhooks.json), so the sets live beside it, keyed by the object.
const SETS = new WeakMap()
function setsOf (f) {
  let s = SETS.get(f)
  if (!s) { s = { tokens: f.tokens ? new Set(f.tokens) : null, types: f.types ? new Set(f.types) : null }; SETS.set(f, s) }
  return s
}

/** Whether a signal passes a parsed filter: a token filter matches the token and the listed stock a look-alike copies. */
export function matches (s, f) {
  if (!f) return true
  if (f.chain && s.chain !== f.chain) return false
  if (!f.types && !f.tokens) return true
  const sets = setsOf(f)
  if (sets.types && !sets.types.has(s.type)) return false
  if (sets.tokens && !sets.tokens.has(s.token) && !(s.related_token && sets.tokens.has(s.related_token))) return false
  return true
}

/** The feed's cursor: the store's epoch and the last sequence number read. Opaque to a client. */
export const cursorOf = (epoch, seq) => `${epoch}-${seq}`
export function parseCursor (c) {
  const m = /^([0-9a-f]{16})-(\d{1,15})$/.exec(String(c || ''))
  return m ? { epoch: m[1], seq: Number(m[2]) } : null
}
