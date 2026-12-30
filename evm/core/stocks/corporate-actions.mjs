// @ts-check
// evm/core/stocks/corporate-actions.mjs: the dividends and splits Coinbase has announced for its tokens on Base, read
// from its own public list, and the block a passport carries about them.
//
//   GET https://api.coinbase.com/v1/tokenized-stocks/corporate-actions?page_size=N&page_token=T     no key
//     { corporate_actions: [{ id, contract_address, symbol, description, status, announced_at, applied_at? }], next_page_token? }
//   GET .../corporate-actions/{id}    one entry, with its terms (type, dates, dividend per share or split ratio)
//
// ⚠ ALL OR NOTHING, as in registries.mjs: a page that failed, a record that is not the shape or an empty list throws, and
//   the last good copy stays with its age. The list keeps the actions already applied, so it does not empty by itself.
// ⚠ ENTRIES THAT VANISH ARE NOT BELIEVED AT ONCE. A read that lost more than half of all entries, or in which more than
//   half of the announced ones are gone (one now marked applied is not gone), is refused the same way: else a cut answer
//   reads as "none announced". The way out is SHRUNK_READS full reads in a row that say exactly the same, about an hour:
//   an action Coinbase withdrew, the only one there was too, then goes. A failed read in between neither counts nor
//   starts the count again; a full read that says something else starts it again.
//   ⚠ AFTER A RESTART THIS STARTS AGAIN. The last good copy is in memory only, so a server just started has nothing to
//   compare with: its first full read is taken as it is, a cut one too, and the protection holds from that read on.
// ⚠ NOT READ IS NOT "NONE ANNOUNCED". Never read, or last read more than FRESH_S ago, the block says state: not_read and
//   announced: null. An empty announced list is said only from a copy that is fresh.
// ⚠ BY CONTRACT ADDRESS ONLY. The list names a symbol too; it is neither kept nor compared: any contract can carry it.
// ⚠ NO NEW MULTIPLIER IS SAID. An announced entry names none (only an applied one says what it was before and after), so
//   none is computed here, and no date here is called the day the multiplier changes: Coinbase does not say it is.
// ⚠ A STATUS WE DO NOT KNOW is neither shown as announced nor dropped in silence: it is counted (other_status).
// ⚠ TERMS FEW AT A TIME: only for an announced entry, at most TERMS_PER_CYCLE a cycle, spaced. They are read again after
//   TERMS_FRESH_MS, the oldest first, so a corrected date or a rate added later shows; the ones not read yet go first. A
//   read again that fails leaves the earlier terms, with their own terms_read_at. An entry whose terms were never read is
//   still shown, with terms_read_at: null.
// ⚠ LITTLE IS KEPT. Only the announced entries' few fields stay in memory; the page is let go once it is read. One answer
//   names at most SHOWN_PER_TOKEN of a contract's entries, the newest, and says how many there are (announced_count).
// ⚠ IT DECIDES NOTHING. check_before_buy carries it as evidence beside multiplier_not_pending; no rule reads it.

import { createHash } from 'node:crypto'
import { cappedJson } from './registries.mjs'

export const CORPORATE_ACTIONS_URL = 'https://api.coinbase.com/v1/tokenized-stocks/corporate-actions'
/** Entries a page, and the page size a full last page is read again at (see readCorporateActions). */
export const PAGE = 100
export const CROSS_PAGE = 60
export const MAX_PAGES = 50
/** The most bytes one page, and one entry's own answer, may be. */
export const PAGE_MAX_BYTES = 512 * 1024
export const TERMS_MAX_BYTES = 32 * 1024
/** The most entries announced or in a status we do not know, together: past it the list is not one we understand. */
export const MAX_ANNOUNCED = 2000
/** The most announced entries one contract's answer names; announced_count says how many there are. */
export const SHOWN_PER_TOKEN = 20
/** Full reads in a row that must say the same before a list with most of its entries gone is believed: at one read every five minutes, about the hour the last good copy speaks. */
export const SHRUNK_READS = 12
/** A copy older than this no longer says what is announced. */
export const FRESH_S = 3600
/** Entries whose terms are read in one cycle, the pause between two, and how long one whose read failed waits. */
export const TERMS_PER_CYCLE = 20
export const TERMS_PAUSE_MS = 500
export const TERMS_RETRY_MS = 15 * 60e3
/** Terms older than this are read again. */
export const TERMS_FRESH_MS = 6 * 3600e3
const TIMEOUT_MS = 20_000
/** The whole list, every page and the second read, must be in within this; the terms of one cycle too. */
const CYCLE_MS = 60_000

/** Said in every block. */
export const CORPORATE_ACTIONS_NOTE = 'Dividends and splits Coinbase has announced for this contract and not marked applied, with the dates as it gives them. Coinbase does not name the new multiplier here and does not say on which of these dates it changes; a change can also come with no notice. Read the multiplier again right before you sign.'

/** @typedef {'cash_dividend' | 'stock_split' | 'other'} Kind */
/**
 * @typedef {object} Entry an announced action, as the list gives it
 * @property {string} id
 * @property {string} address lowercase
 * @property {string} announced_at ISO 8601
 * @property {Kind | null} kind from the list's own description, when it is one we know
 */
/**
 * @typedef {object} Terms one entry's own terms; null where Coinbase gives none
 * @property {Kind} kind
 * @property {string | null} ex_date
 * @property {string | null} record_date
 * @property {string | null} payment_date
 * @property {string | null} effective_date
 * @property {string | null} dividend_rate_per_share
 * @property {string | null} split_ratio_numerator
 * @property {string | null} split_ratio_denominator
 * @property {string | null} announcement_tx
 */
/** @typedef {{ announced: Entry[], other: string[], ids: string[] }} List  `other`: the address of each entry whose status we do not know */
/**
 * @typedef {Omit<Terms, 'kind'> & { kind: Kind | null, status: 'announced', announced_at: string, terms_read_at: string | null, source: string }} Action
 */
/**
 * @typedef {object} Block what a passport carries
 * @property {'read' | 'not_read'} state
 * @property {'never_read' | 'stale' | null} reason
 * @property {Action[] | null} announced [] is none announced; null is not read; the newest SHOWN_PER_TOKEN at most
 * @property {number | null} announced_count how many are announced for this contract; null is not read
 * @property {number | null} other_status entries for this contract whose status is neither announced nor applied
 * @property {string | null} read_at
 * @property {number | null} age_s
 * @property {boolean} last_read_failed
 * @property {string} source
 * @property {string} note
 */
/** @typedef {(url: string, init?: object) => Promise<any>} Fetch */

/** @param {unknown} v @returns {Record<string, unknown> | null} */
const obj = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : null)
/** @param {unknown} v */
const absent = (v) => v === undefined || v === null || v === ''

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const STATUS = /^CORPORATE_ACTION_STATUS_[A-Z_]{1,40}$/
const TYPE = /^CORPORATE_ACTION_TYPE_[A-Z_]{1,40}$/
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const DECIMAL = /^\d{1,12}(\.\d{1,18})?$/
const TX = /^0x[0-9a-fA-F]{64}$/
/** @type {Readonly<Record<string, Kind>>} */
const KIND_OF_TYPE = Object.freeze({ CORPORATE_ACTION_TYPE_CASH_DIVIDEND: 'cash_dividend', CORPORATE_ACTION_TYPE_STOCK_SPLIT: 'stock_split' })

/** The kind the list's description names, in the two forms it has; null for any other text. The text itself is not kept. @param {unknown} d @returns {Kind | null} */
const kindOfDescription = (d) => (d === 'Cash Dividend' ? 'cash_dividend' : typeof d === 'string' && /^\d{1,6}-for-\d{1,6} Stock Split$/.test(d) ? 'stock_split' : null)

/** @param {unknown} v @param {string} what @returns {string} */
function timeOf (v, what) {
  const t = typeof v === 'string' && TIME.test(v) ? Date.parse(v) : NaN
  if (!Number.isFinite(t)) throw new Error(`corporate actions: ${what} is not a time`)
  return new Date(t).toISOString()
}
/** A calendar day as given, null when it is not there; anything else throws. @param {unknown} v @param {string} what @returns {string | null} */
function dayOf (v, what) {
  if (absent(v)) return null
  const t = typeof v === 'string' && DAY.test(v) ? Date.parse(v + 'T00:00:00Z') : NaN
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== v) throw new Error(`corporate actions: ${what} is not a day`)
  return /** @type {string} */ (v)
}
/** A decimal above zero, kept as Coinbase writes it, null when it is not there. @param {unknown} v @param {string} what @returns {string | null} */
function decimalOf (v, what) {
  if (absent(v)) return null
  if (typeof v !== 'string' || !DECIMAL.test(v) || !(Number(v) > 0)) throw new Error(`corporate actions: ${what} is not a decimal above zero`)
  return v
}

/** @param {Fetch} fetchImpl @param {string} url @param {number} max @param {AbortSignal} overall @returns {Promise<unknown>} */
async function getJson (fetchImpl, url, max, overall) {
  overall.throwIfAborted()
  const r = await fetchImpl(url, { signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), overall]), headers: { accept: 'application/json' }, redirect: 'error' })
  if (!r.ok) throw new Error(`corporate actions: answered ${r.status}`)
  return cappedJson(r, max, 'corporate actions')
}

/**
 * The whole list, every page. Throws unless each page was read and every record is the shape.
 *
 * A full page with no token may be the end or a list cut at the server's cap (readCoinbase in registries.mjs says why):
 * it is read again over other page edges and kept only when both reads name the same entries.
 * @param {Fetch} fetchImpl
 * @param {{ pageSize?: number, cross?: boolean, overall?: AbortSignal }} [o]
 * @returns {Promise<List>}
 */
export async function readCorporateActions (fetchImpl, { pageSize = PAGE, cross = false, overall = AbortSignal.timeout(CYCLE_MS) } = {}) {
  /** @type {Entry[]} */
  const announced = []
  /** @type {string[]} */
  const other = []
  /** @type {Set<string>} */
  const ids = new Set()
  let token = ''
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = obj(await getJson(fetchImpl, `${CORPORATE_ACTIONS_URL}?page_size=${pageSize}${token ? '&page_token=' + encodeURIComponent(token) : ''}`, PAGE_MAX_BYTES, overall))
    const rows = body?.corporate_actions
    if (!body || !Array.isArray(rows)) throw new Error('corporate actions: body has no corporate_actions array')
    if (rows.length > pageSize) throw new Error('corporate actions: a page with more entries than asked for')
    for (const row of rows) {
      const e = obj(row)
      if (!e || typeof e.id !== 'string' || !ID.test(e.id)) throw new Error('corporate actions: a record without an id')
      if (typeof e.contract_address !== 'string' || !ADDRESS.test(e.contract_address)) throw new Error('corporate actions: a record without a contract address')
      if (typeof e.status !== 'string' || !STATUS.test(e.status)) throw new Error('corporate actions: a record without a status')
      const at = timeOf(e.announced_at, 'announced_at')
      // An entry added while the pages are read moves the rest down: the same one can come twice, never go missing.
      if (ids.has(e.id)) continue
      ids.add(e.id)
      const address = e.contract_address.toLowerCase()
      if (e.status === 'CORPORATE_ACTION_STATUS_ANNOUNCED') announced.push({ id: e.id, address, announced_at: at, kind: kindOfDescription(e.description) })
      else if (e.status !== 'CORPORATE_ACTION_STATUS_APPLIED') other.push(address)
    }
    if (announced.length + other.length > MAX_ANNOUNCED) throw new Error('corporate actions: more open entries than expected')
    const next = body.next_page_token
    if (!absent(next) && typeof next !== 'string') throw new Error('corporate actions: next_page_token is not text')
    const last = absent(next)
    if (last && !cross && rows.length >= pageSize) {
      const again = await readCorporateActions(fetchImpl, { pageSize: CROSS_PAGE, cross: true, overall })
      if ([...again.ids].sort().join() !== [...ids].sort().join()) throw new Error('corporate actions: list_may_be_cut: a full page with no next_page_token, and another page size gives other entries')
    }
    if (last) return { announced, other, ids: [...ids] }
    token = /** @type {string} */ (next)
  }
  throw new Error(`corporate actions: more than ${MAX_PAGES} pages`)
}

/**
 * One entry's terms from its own answer, which must be about that entry and that contract. Pure; throws on any other shape.
 * @param {unknown} body
 * @param {Pick<Entry, 'id' | 'address'>} entry
 * @returns {Terms}
 */
export function termsOf (body, entry) {
  const b = obj(body), t = obj(b?.terms)
  if (!b || b.id !== entry.id || typeof b.contract_address !== 'string' || b.contract_address.toLowerCase() !== entry.address) throw new Error('corporate actions: the answer is about another entry')
  if (!t || typeof t.type !== 'string' || !TYPE.test(t.type)) throw new Error('corporate actions: terms without a type')
  const tx = b.announcement_tx_hash
  if (!absent(tx) && (typeof tx !== 'string' || !TX.test(tx))) throw new Error('corporate actions: announcement_tx_hash is not a hash')
  return {
    kind: Object.hasOwn(KIND_OF_TYPE, t.type) ? /** @type {Kind} */ (KIND_OF_TYPE[t.type]) : 'other',
    ex_date: dayOf(t.ex_date, 'ex_date'), record_date: dayOf(t.record_date, 'record_date'), payment_date: dayOf(t.payment_date, 'payment_date'), effective_date: dayOf(t.effective_date, 'effective_date'),
    dividend_rate_per_share: decimalOf(t.dividend_rate_per_share, 'dividend_rate_per_share'),
    split_ratio_numerator: decimalOf(t.split_ratio_numerator, 'split_ratio_numerator'), split_ratio_denominator: decimalOf(t.split_ratio_denominator, 'split_ratio_denominator'),
    announcement_tx: absent(tx) ? null : /** @type {string} */ (tx).toLowerCase(),
  }
}

/** @type {Omit<Terms, 'kind'>} */
const NO_TERMS = Object.freeze({ ex_date: null, record_date: null, payment_date: null, effective_date: null, dividend_rate_per_share: null, split_ratio_numerator: null, split_ratio_denominator: null, announcement_tx: null })
/** @param {string} s */
const cut = (s) => s.replace(/[^\x20-\x7e]/g, ' ').slice(0, 160)

/**
 * The list as a service keeps it: the last good copy, its age, and the terms read so far. Memory only.
 * @param {object} o
 * @param {Fetch} o.fetchImpl
 * @param {() => number} [o.now]
 * @param {(m: string) => void} [o.log]
 * @param {boolean} [o.enabled] false: nothing is read and no answer carries the block
 * @param {number} [o.pauseMs]
 */
export function createCorporateActions ({ fetchImpl, now = Date.now, log = () => {}, enabled = true, pauseMs = TERMS_PAUSE_MS }) {
  const startedAt = now()
  /** @type {{ byAddress: Map<string, Entry[]>, other: Map<string, number>, ids: string[], total: number, at: number } | null} `ids`: the announced ones */
  let kept = null
  /** A full read refused because most entries were gone: what it said, and how many in a row said the same. @type {{ said: string, reads: number } | null} */
  let shrunk = null
  let failed = false, stopped = false
  /** @type {Map<string, { terms: Terms, at: number }>} */
  const terms = new Map()
  /** @type {Map<string, number>} */
  const termsFailedAt = new Map()
  /** @type {Promise<void> | null} */
  let pending = null

  const ageS = () => (kept ? Math.max(0, Math.round((now() - kept.at) / 1000)) : null)
  const fresh = () => { const a = ageS(); return a !== null && a <= FRESH_S }

  async function readList () {
    const l = await readCorporateActions(fetchImpl)
    if (!l.ids.length) throw new Error('corporate actions: an empty list')
    if (kept) {
      const seen = new Set(l.ids), gone = kept.ids.filter((id) => !seen.has(id)).length
      if (l.ids.length * 2 < kept.total || gone * 2 > kept.ids.length) {
        const said = createHash('sha256').update(JSON.stringify([[...l.ids].sort(), l.announced.map((e) => e.id).sort(), [...l.other].sort()])).digest('hex')
        shrunk = { said, reads: shrunk?.said === said ? shrunk.reads + 1 : 1 }
        if (shrunk.reads < SHRUNK_READS) throw new Error(`corporate actions: most entries gone, not believed yet (${shrunk.reads} of ${SHRUNK_READS} equal reads): ${kept.total} to ${l.ids.length} in all, ${gone} of ${kept.ids.length} announced ones`)
        log(`[corporate-actions] list: most entries gone, the same in ${SHRUNK_READS} full reads: taken`)
      }
    }
    shrunk = null
    /** @type {Map<string, Entry[]>} */
    const byAddress = new Map()
    /** @type {Map<string, number>} */
    const other = new Map()
    for (const e of l.announced) { const own = byAddress.get(e.address); if (own) own.push(e); else byAddress.set(e.address, [e]) }
    for (const own of byAddress.values()) own.sort((a, b) => (a.announced_at < b.announced_at ? 1 : a.announced_at > b.announced_at ? -1 : 0))
    for (const a of l.other) other.set(a, (other.get(a) ?? 0) + 1)
    kept = { byAddress, other, ids: l.announced.map((e) => e.id), total: l.ids.length, at: now() }
    const live = new Set(kept.ids)
    for (const m of [terms, termsFailedAt]) for (const id of m.keys()) if (!live.has(id)) m.delete(id)
    return l.announced
  }
  /** @param {Entry[]} announced */
  async function readTerms (announced) {
    // The ones without terms first, then the oldest terms; among equals the one tried longest ago, so one that always
    // fails cannot hold the others back.
    const triedAt = (/** @type {Entry} */ e) => Math.max(terms.get(e.id)?.at ?? 0, termsFailedAt.get(e.id) ?? 0)
    const due = announced.filter((e) => now() - (terms.get(e.id)?.at ?? -Infinity) >= TERMS_FRESH_MS && now() - (termsFailedAt.get(e.id) ?? -Infinity) >= TERMS_RETRY_MS)
      .sort((a, b) => Number(terms.has(a.id)) - Number(terms.has(b.id)) || triedAt(a) - triedAt(b)).slice(0, TERMS_PER_CYCLE)
    const overall = AbortSignal.timeout(CYCLE_MS)
    for (const [i, e] of due.entries()) {
      if (i > 0 && pauseMs > 0) await new Promise((resolve) => { setTimeout(() => resolve(undefined), pauseMs) })
      if (stopped || overall.aborted) return
      try {
        terms.set(e.id, { terms: termsOf(await getJson(fetchImpl, `${CORPORATE_ACTIONS_URL}/${e.id}`, TERMS_MAX_BYTES, overall), e), at: now() })
        termsFailedAt.delete(e.id)
      } catch (err) {
        termsFailedAt.set(e.id, now())
        log(`[corporate-actions] terms of ${e.id}: ${cut(String(err instanceof Error ? err.message : err))}`)
      }
    }
  }
  async function run () {
    let announced
    try { announced = await readList(); failed = false } catch (err) {
      failed = true
      log(`[corporate-actions] list: ${cut(String(err instanceof Error ? err.message : err))}`)
      return
    }
    await readTerms(announced)
  }

  return {
    enabled,
    /** One cycle: the list, then the terms that are due. Never rejects, never two at once. @returns {Promise<void>} */
    refresh () {
      if (!enabled || stopped) return Promise.resolve()
      pending ??= run().finally(() => { pending = null })
      return pending
    },
    stop () { stopped = true },
    /**
     * What is announced for one contract, from memory. null only when the reader is off.
     * @param {string} address
     * @returns {Block | null}
     */
    blockOf (address) {
      if (!enabled) return null
      const a = String(address).toLowerCase(), ok = fresh()
      const own = ok && kept ? kept.byAddress.get(a) ?? [] : null
      /** @type {(e: Entry) => Action} */
      const action = (e) => {
        const t = terms.get(e.id)
        return { ...NO_TERMS, ...(t ? t.terms : {}), kind: t ? t.terms.kind : e.kind, status: 'announced', announced_at: e.announced_at, terms_read_at: t ? new Date(t.at).toISOString() : null, source: `${CORPORATE_ACTIONS_URL}/${e.id}` }
      }
      return {
        state: ok ? 'read' : 'not_read', reason: ok ? null : kept ? 'stale' : 'never_read',
        announced: own ? own.slice(0, SHOWN_PER_TOKEN).map(action) : null, announced_count: own ? own.length : null,
        other_status: ok && kept ? kept.other.get(a) ?? 0 : null,
        read_at: kept ? new Date(kept.at).toISOString() : null, age_s: ageS(), last_read_failed: failed,
        source: CORPORATE_ACTIONS_URL, note: CORPORATE_ACTIONS_NOTE,
      }
    },
    /** For /api/status and stp-health: counts and ages, no contract named. null when the reader is off. */
    status () {
      if (!enabled) return null
      return { fresh: fresh(), read_age_s: ageS(), last_read_failed: failed, announced: kept ? kept.ids.length : null, terms_unread: kept ? kept.ids.length - terms.size : null,
        other_status: kept ? [...kept.other.values()].reduce((n, x) => n + x, 0) : null, uptime_s: Math.max(0, Math.round((now() - startedAt) / 1000)) }
    },
  }
}

/** The block as check_before_buy shows it beside multiplier_not_pending: evidence, never a reason. @param {Partial<Block> | null | undefined} b */
export function evidenceOf (b) {
  return b ? { state: b.state ?? 'not_read', announced: b.announced ?? null, announced_count: b.announced_count ?? null, other_status: b.other_status ?? null, read_at: b.read_at ?? null, source: CORPORATE_ACTIONS_URL } : null
}

const KIND_WORDS = Object.freeze({ cash_dividend: 'cash dividend', stock_split: 'stock split', other: 'corporate action' })
/** One announced action in words, from checked fields only: "a cash dividend (ex-date 2026-01-05, payment date 2026-01-20)". @param {Action} a */
export function actionWords (a) {
  const ratio = a.split_ratio_numerator && a.split_ratio_denominator ? `${a.split_ratio_numerator}-for-${a.split_ratio_denominator} ` : ''
  const facts = [a.ex_date && `ex-date ${a.ex_date}`, a.payment_date && `payment date ${a.payment_date}`, a.effective_date && `effective date ${a.effective_date}`,
    a.dividend_rate_per_share && `$${a.dividend_rate_per_share} per share before withholding and fees`].filter(Boolean)
  // "an 8-for-1", "an 11-for-10", "an 18-for-1"; every other number reads with "a".
  const an = /^(8\d*|11|18)(\.|-)/.test(ratio) ? 'an' : 'a'
  return `${an} ${ratio}${KIND_WORDS[a.kind ?? 'other']}${facts.length ? ` (${facts.join(', ')})` : a.terms_read_at ? '' : ' (its terms not read yet)'}`
}
/**
 * The block in one sentence, or null when there is none or nothing is announced.
 * @param {Block | null | undefined} b
 */
export function corporateActionsSentence (b) {
  if (!b) return null
  if (b.state !== 'read' || !b.announced) return 'Coinbase\'s list of dividends and splits could not be read lately, so what it has announced for this token is unknown.'
  const odd = b.other_status ? `${b.other_status} ${b.other_status === 1 ? 'entry' : 'entries'} for this token in a state we do not know` : ''
  if (!b.announced.length) return odd ? `Coinbase's list marks nothing announced for this token, but has ${odd.replace(' for this token', '')}.` : null
  const shown = b.announced.slice(0, 3).map(actionWords), count = b.announced_count ?? b.announced.length
  return `Coinbase has announced ${shown.join('; ')}${count > shown.length ? `; and ${count - shown.length} more` : ''}: the new multiplier is not given.${odd ? ` Its list also has ${odd}.` : ''}`
}
