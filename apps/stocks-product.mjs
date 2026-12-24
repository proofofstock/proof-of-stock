// @ts-check
// apps/stocks-product.mjs: "Product, per week" on /stats (owner, 08.12: "stop judging by visits"). Since the owner's
// spec of 23.12 its four numbers are four of the page's six tiles, labelled "week" and never following the page's
// period; the week's lists are one card on Overview and the Product tab, and the AI assistants another on Product.
//
// Four numbers, each for the last 7 full UTC days against the 7 before, with eight weeks drawn small beside it:
//   1. calling apps      distinct apps that called the API or an MCP tool (the `app` label of api and mcp rows,
//                        apps/stocks-analytics.mjs): browsers, crawlers, our own checks and checkers by name are not apps
//   2. warning share     of the answers those apps got from verify, passport, check_before_buy and simulate_buy, the
//                        share whose class is not ok (VERDICT_CLASSES), with the counts and the classes
//   3. embedding sites   distinct hosts of pages that loaded our badge. The CDN answers repeat loads for hours without
//                        asking us, so this counts sites, never views
//   4. external payers   distinct wallets that paid our x402 payee in USDC on Base, and the payments, read from the
//                        chain's own Transfer logs (no count of ours to take on trust, nothing stored), less our own
//                        and less any transfer under the pass price: anyone can send dust to an address. Our own
//                        payments (first-party: the Bazaar autopay, the Checked Buyer demo) are shown apart, labelled,
//                        and never added to the external count (owner 17.12: no wash trading)
//
// Apart from them, "AI assistants, per week" (owner, 18.12), from the load rows' closed labels (apps/stocks-analytics.mjs):
//   AI referrals  browser visitors who came from an AI assistant, by the page URL's utm_source label or the assistant's own site
//                 as the Referer's host, summed over the days (a visitor is a daily pseudonym, so a week cannot count
//                 people, only visitor-days). Search engines and "other" are shown by name and left out of the number
//   AI crawlers   page loads by an AI company's crawler or fetcher (BOTS group "ai"), with every crawler by name below
// A week whose days predate the labels shows no number rather than a zero.
//
// Weeks end yesterday: a week with today in it would compare a part of a day with whole ones. The day files are read
// once each and kept by size and time, so the page reads eight weeks without reading them again.
import fs from 'node:fs'
import path from 'node:path'
import { productOfRows } from '../scripts/stocks/analytics-report.mjs'
import { USDC_BASE, TRANSFER_TOPIC } from './base-rpc.mjs'
import { SEARCH_SOURCES, BOT_GROUP } from './stocks-analytics.mjs'
import { esc, num, kpi, spark, listBox, viewCard } from './stats-parts.mjs'

export const WEEKS = 8
const DAY_MS = 864e5
/** @param {number} t */
const isoDay = (t) => new Date(t).toISOString().slice(0, 10)

/**
 * A day's product numbers, as productOfRows() counts them (stocks-analytics.mjs): pairs of [name, count], and the
 * answers by class. `referrals` and `bots` are absent on a day written before the labels (18.12).
 * @typedef {{ apps?: [string, number][], verdicts?: Record<string, number>, embeds?: [string, number][],
 *   referrals?: [string, number][], bots?: [string, number][] }} DayProduct
 */

/**
 * The days' product numbers, oldest first: { day, product } with product null for a day with no file. `cache` keeps
 * a day by its file's size and time, so a past day is parsed once per process.
 * @param {{ dir: string|null, days?: number, today: string, cache?: Map<string, { k: string, product: DayProduct }> }} o
 * @returns {{ day: string, product: DayProduct|null }[]}
 */
export function productDays ({ dir, days = WEEKS * 7, today, cache = new Map() }) {
  /** @type {{ day: string, product: DayProduct|null }[]} */
  const out = []
  for (let i = days - 1; i >= 0; i--) {
    const day = isoDay(Date.parse(today + 'T00:00:00Z') - i * DAY_MS)
    const f = dir ? path.join(dir, `hits-${day}.jsonl`) : null
    let st = null
    try { st = f ? fs.statSync(f) : null } catch { st = null }
    if (!st || !f) { out.push({ day, product: null }); continue }
    const k = `${st.size}:${st.mtimeMs}`
    const hit = cache.get(day)
    if (hit && hit.k === k) { out.push({ day, product: hit.product }); continue }
    const rows = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
    const product = /** @type {DayProduct} */ (productOfRows(rows))
    cache.set(day, { k, product })
    out.push({ day, product })
  }
  return out
}

/**
 * Eight weeks of 7 full UTC days, oldest first, the newest ending the day before `today`. Each: its first and last
 * day, how many of its days had a file, the apps with their calls, the answers by class, the embedding hosts, and the
 * payments that fell in it.
 * `payments`: createPayers().snapshot().payments, or null; `firstParty`: its first_party, or null.
 * @param {{ day: string, product: DayProduct|null }[]} days  productDays(), oldest first, at least ending yesterday
 * @param {{ today: string, payments?: Pay[]|null, firstParty?: Pay[]|null, weeks?: number }} o
 */
export function weeksOf (days, { today, payments = null, firstParty = null, weeks = WEEKS }) {
  const byDay = new Map(days.map((d) => [d.day, d.product]))
  const end0 = Date.parse(today + 'T00:00:00Z') // the newest week ends just before today
  const out = []
  for (let w = weeks - 1; w >= 0; w--) {
    const end = end0 - w * 7 * DAY_MS, start = end - 7 * DAY_MS
    /** @type {Map<string, number>} */ const apps = new Map()
    /** @type {Record<string, number>} */ const verdicts = {}
    /** @type {Map<string, number>} */ const hosts = new Map()
    /** @type {Map<string, number>} */ const referrals = new Map()
    /** @type {Map<string, number>} */ const bots = new Map()
    let withData = 0, withLabels = 0
    for (let t = start; t < end; t += DAY_MS) {
      const p = byDay.get(isoDay(t))
      if (!p) continue
      withData++
      for (const [k, n] of p.apps || []) apps.set(k, (apps.get(k) || 0) + num(n))
      for (const [c, n] of Object.entries(p.verdicts || {})) verdicts[c] = (verdicts[c] || 0) + num(n)
      for (const [h, n] of p.embeds || []) hosts.set(h, (hosts.get(h) || 0) + num(n))
      if (Array.isArray(p.referrals) && Array.isArray(p.bots)) withLabels++
      for (const [k, n] of Array.isArray(p.referrals) ? p.referrals : []) referrals.set(k, (referrals.get(k) || 0) + num(n))
      for (const [k, n] of Array.isArray(p.bots) ? p.bots : []) bots.set(k, (bots.get(k) || 0) + num(n))
    }
    /** @param {Map<string, number>} m */
    const byCount = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    const answers = Object.values(verdicts).reduce((a, n) => a + n, 0)
    const warnings = answers - num(verdicts.ok)
    const pays = payments ? payments.filter((p) => p.at >= start && p.at < end) : null
    const payers = pays ? byWallet(pays) : null
    const fpPays = firstParty ? firstParty.filter((p) => p.at >= start && p.at < end) : null
    const fp = fpPays ? byWallet(fpPays) : null
    out.push({
      first: isoDay(start), last: isoDay(end - DAY_MS), days_with_data: withData,
      apps: apps.size, calls: [...apps.values()].reduce((a, n) => a + n, 0),
      top_apps: [...apps.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
      answers, warnings, warning_share: answers ? warnings / answers : null,
      by_class: Object.entries(verdicts).filter(([c]) => c !== 'ok').sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
      hosts: hosts.size, top_hosts: [...hosts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
      payers: payers ? payers.size : null, payments: pays ? pays.length : null,
      usdc: pays ? Math.round(pays.reduce((a, p) => a + num(p.value), 0) * 100) / 100 : null,
      top_payers: payers ? ranked(payers) : null,
      fp_payers: fp ? fp.size : null, fp_payments: fpPays ? fpPays.length : null,
      fp_usdc: fpPays ? Math.round(fpPays.reduce((a, p) => a + num(p.value), 0) * 100) / 100 : null,
      fp_top: fp ? ranked(fp) : null,
      days_with_labels: withLabels,
      ai_visits: withLabels ? [...referrals].filter(([k]) => k !== 'other' && !SEARCH_SOURCES.has(k)).reduce((a, [, n]) => a + n, 0) : null,
      top_referrals: byCount(referrals),
      ai_bot_loads: withLabels ? [...bots].filter(([k]) => BOT_GROUP[k] === 'ai').reduce((a, [, n]) => a + n, 0) : null,
      bot_loads: withLabels ? [...bots.values()].reduce((a, n) => a + n, 0) : null,
      top_bots: byCount(bots),
    })
  }
  return out
}

/**
 * A payment as createPayers() reads it: when, from which wallet, how many USDC; a first-party one carries its label.
 * @typedef {{ at: number, from: string, value: number, label?: string }} Pay
 */
/**
 * @typedef {{ wallet: string, label?: string, payments: number, usdc: number }} PayerRow
 * @param {Pay[]} pays
 * @returns {Map<string, PayerRow>}
 */
function byWallet (pays) {
  /** @type {Map<string, PayerRow>} */
  const m = new Map()
  for (const p of pays) {
    const r = m.get(p.from) || { wallet: p.from, ...(p.label ? { label: p.label } : {}), payments: 0, usdc: 0 }
    r.payments++; r.usdc += num(p.value); m.set(p.from, r)
  }
  return m
}
/** @param {Map<string, PayerRow>} m @returns {PayerRow[]} */
const ranked = (m) => [...m.values()].sort((a, b) => b.payments - a.payments || b.usdc - a.usdc || (a.wallet < b.wallet ? -1 : 1))

// ---- paying wallets, from the chain ----------------------------------------------------------------------------------
const ADDR_RE = /^0x[0-9a-f]{40}$/
/** Wallets of ours, from configuration: 0x addresses separated by commas, spaces or newlines, `#` comments. @param {unknown} text */
export function ownWalletsOf (text) {
  return String(text || '').split(/[\r\n]+/).map((l) => l.replace(/#.*$/, '')).join(' ').split(/[\s,;]+/).map((w) => w.trim().toLowerCase()).filter((w) => ADDR_RE.test(w))
}
/** A wallet as the page shows it: the first six and last four characters. @param {string} w */
export const shortWallet = (w) => (ADDR_RE.test(String(w)) ? `${w.slice(0, 6)}…${w.slice(-4)}` : '?')

export const PAYERS_REFRESH_MS = 10 * 60e3
export const BASE_BLOCK_S = 2 // Base makes a block every two seconds, exactly; a log's time is counted back from the head
export const LOG_SPAN = 10_000 // blocks per eth_getLogs; halved when a node refuses the range
export const LOG_SPAN_MIN = 250
export const TRANSFERS_MAX = 100_000
/** A node's 429 (rate limit): the call is asked again after RATE_LIMIT_WAIT_MS, then twice that, at most this many times. */
export const RATE_LIMIT_TRIES = 3
export const RATE_LIMIT_WAIT_MS = 2_000
/** After a 429, the scan's pause between calls doubles, up to this, for the rest of that scan. */
export const PAUSE_MAX_MS = 2_000

/**
 * USDC transfers into the x402 payee on Base, the last `lookbackDays`, read from Transfer logs in the background and
 * kept in memory only. A payment is a transfer; its payer is the transfer's sender (an x402 payment moves the payer's
 * own USDC by their signed authorization, whoever submits it). Read when the page asks and at most every refreshMs;
 * a node that fails keeps what was read and says so.
 * `ownWallets`: our wallets; their payments at or over the price are first-party, kept apart under `labels[wallet]`
 * (else "ours"); under the price they are in neither list.
 * @param {{ call: (method: string, params: unknown[]) => Promise<any>, payTo: string, ownWallets?: string[],
 *   labels?: Record<string, string>, minUsdc?: number, now?: () => number, refreshMs?: number, lookbackDays?: number,
 *   span?: number, blockS?: number, pauseMs?: number, waitMs?: number, sleep?: (ms: number) => Promise<void>,
 *   log?: (line: string) => void }} opts
 */
export function createPayers ({ call, payTo, ownWallets = [], labels = {}, minUsdc = 0, now = () => Date.now(), refreshMs = PAYERS_REFRESH_MS, lookbackDays = WEEKS * 7 + 1, span = LOG_SPAN, blockS = BASE_BLOCK_S, pauseMs = 200, waitMs = RATE_LIMIT_WAIT_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  const to = String(payTo || '').toLowerCase()
  if (!ADDR_RE.test(to) || typeof call !== 'function') return { snapshot: () => ({ configured: false }), refresh: async () => null }
  const ours = new Set(ownWallets.map((w) => String(w).toLowerCase()))
  /** @type {Map<string, string>} */
  const labelOf = new Map(Object.entries(labels || {}).map(([w, l]) => [String(w).toLowerCase(), String(l)]))
  /** @type {Map<string, Pay>} */
  const transfers = new Map() // `${tx}:${logIndex}` -> { at, from, value }
  /** @type {number|null} */ let scannedTo = null
  /** @type {number|null} */ let readAt = null
  /** @type {string|null} */ let error = null
  /** @type {Promise<void>|null} */ let inFlight = null
  let lastTry = -Infinity, step = span
  const toTopic = '0x' + to.slice(2).padStart(64, '0')
  /** @param {unknown} h */
  const n = (h) => { const x = Number.parseInt(String(h), 16); return Number.isFinite(x) ? x : null }
  /** @param {number} x */
  const hex = (x) => '0x' + x.toString(16)
  // A rate limit: the node's HTTP 429 (rpcCaller puts the status on the error), or a JSON-RPC error that says so in words
  // (some nodes answer 200 with an error). Never a number found in the text: "429" can be part of a block range.
  /** @param {any} e */
  const rateLimited = (e) => (e && e.status === 429) || (e && e.status == null && /too many requests|rate.?limit/i.test(String(e.message || e)))
  /** @param {any} e */
  const tooWide = (e) => !rateLimited(e) && /range|limit|too many|exceed|10000|block/i.test(String(e && e.message || e))
  // ⚠ A NODE THAT SAYS 429 IS WAITED FOR, NOT HAMMERED (09.12). The background scan shares its node with the site's other
  // reads: a 429 is asked again after a wait that doubles, RATE_LIMIT_TRIES times, and the scan's own pause between
  // calls doubles (up to PAUSE_MAX_MS) for the rest of it, so one scan does not keep the node over its limit.
  let pause = pauseMs
  /** @param {string} method @param {unknown[]} params */
  const ask = async (method, params) => {
    for (let attempt = 0; ; attempt++) {
      try { return await call(method, params) } catch (e) {
        if (!rateLimited(e) || attempt >= RATE_LIMIT_TRIES) throw e
        pause = Math.min(PAUSE_MAX_MS, Math.max(pause * 2, 100))
        await sleep(waitMs * 2 ** attempt)
      }
    }
  }

  async function refresh () {
    pause = pauseMs
    const head = n(await ask('eth_blockNumber', []))
    if (head == null) throw new Error('no block number in the answer')
    const hb = await ask('eth_getBlockByNumber', [hex(head), false])
    const headTs = n(hb && hb.timestamp)
    if (headTs == null) throw new Error('no timestamp in the head block')
    const oldest = Math.max(0, head - Math.ceil(lookbackDays * 86400 / blockS))
    let from = scannedTo == null ? oldest : Math.max(oldest, scannedTo + 1)
    while (from <= head) {
      const upto = Math.min(head, from + step - 1)
      if (pause) await sleep(pause)
      let logs
      try {
        logs = await ask('eth_getLogs', [{ address: USDC_BASE, topics: [TRANSFER_TOPIC, null, toTopic], fromBlock: hex(from), toBlock: hex(upto) }])
      } catch (e) {
        if (step > LOG_SPAN_MIN && tooWide(e)) { step = Math.max(LOG_SPAN_MIN, Math.floor(step / 2)); continue }
        throw e
      }
      for (const l of Array.isArray(logs) ? logs : []) {
        const t = l && Array.isArray(l.topics) ? l.topics : []
        if (String(t[0]).toLowerCase() !== TRANSFER_TOPIC || String(t[2]).toLowerCase() !== toTopic) continue
        const sender = typeof t[1] === 'string' && t[1].length === 66 ? '0x' + t[1].slice(26).toLowerCase() : null
        const bn = n(l.blockNumber)
        if (!sender || bn == null || transfers.size >= TRANSFERS_MAX) continue
        let raw = 0n
        try { raw = BigInt(l.data) } catch { continue }
        transfers.set(`${l.transactionHash}:${l.logIndex}`, { at: (headTs - (head - bn) * blockS) * 1000, from: sender, value: Number(raw) / 1e6 })
      }
      scannedTo = upto
      from = upto + 1
    }
    const cutoff = (headTs - lookbackDays * 86400) * 1000
    for (const [k, v] of transfers) if (v.at < cutoff) transfers.delete(k)
    readAt = now(); error = null
  }
  function kick () {
    if (inFlight || now() - lastTry < refreshMs) return
    lastTry = now()
    inFlight = refresh().catch((e) => { error = String(e && e.message || e).slice(0, 160); log(`[payers] ${error}`) }).finally(() => { inFlight = null })
  }
  return {
    /**
     * What was read so far: `payments` are external payers' only; `first_party` are ours at or over the price, each
     * with its label. Starts a background read when it is old.
     */
    snapshot () {
      kick()
      const all = [...transfers.values()]
      const theirs = all.filter((p) => !ours.has(p.from))
      const payments = theirs.filter((p) => p.value >= minUsdc).sort((a, b) => a.at - b.at)
      const firstParty = all.filter((p) => ours.has(p.from) && p.value >= minUsdc).sort((a, b) => a.at - b.at).map((p) => ({ ...p, label: labelOf.get(p.from) || 'ours' }))
      const ownAll = all.filter((p) => ours.has(p.from))
      return { configured: true, payments, first_party: firstParty, ours_left_out: ownAll.length, ours_below_price: ownAll.length - firstParty.length, below_price: theirs.length - payments.length, min_usdc: minUsdc, own_wallets: ours.size, read_at: readAt, error, reading: Boolean(inFlight) && readAt == null }
    },
    /** One read now, for the tests and for a check on the host. */
    refresh: () => { lastTry = now(); return refresh() },
  }
}

// ---- the block -------------------------------------------------------------------------------------------------------
/**
 * A trend against the week before: an arrow and the difference, or a dash when either week has no data.
 * @param {number|null} cur @param {number|null} prev @param {{ share?: boolean }} [o]
 */
function trend (cur, prev, { share = false } = {}) {
  if (cur == null || prev == null) return '<span class="px-tr">no week before</span>'
  const d = cur - prev
  const say = share ? `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(Math.round(d * 1000) / 10)} pt` : `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d)}`
  return `<span class="px-tr ${d > 0 ? 'up' : d < 0 ? 'down' : 'flat'}">${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${say} vs the week before</span>`
}
/** @param {number|null} s */
const pct = (s) => (s == null ? '·' : `${Math.round(s * 1000) / 10}%`)
/** @param {string[]} rows @param {string} empty */
const list = (rows, empty) => (rows.length ? `<ul class="sx-kv">${rows.join('')}</ul>` : `<p class="sx-none">${esc(empty)}</p>`)
/** @param {string} k @param {string} v @param {string} [title] */
const row = (k, v, title = '') => `<li><span class="k" title="${esc(title || k)}">${esc(k)}</span><span class="v">${v}</span></li>`
/** @type {Record<string, string>} */
const CLASS_WORD = { deny: 'deny / not listed', unknown: 'unknown / no verdict', impostor: 'impostor', held: 'held / paused', stale: 'stale list', premium: 'premium over limit' }

/**
 * @typedef {{ configured?: boolean, read_at?: number|null, error?: string|null, own_wallets?: number,
 *   ours_left_out?: number, ours_below_price?: number, below_price?: number }} PayersSnapshot
 * @typedef {{ state: 'off'|'reading'|'ok'|'error', text: string }} ChainRead
 * @typedef {ReturnType<typeof weeksOf>[number]} Week
 * @typedef {{ span: string, tiles: string[], weekCard: string, aiCard: string, missing: [string, string][], chain: ChainRead }} ProductParts
 */

/**
 * The weekly numbers, in the pieces /stats places (owner's spec, 23.12): four tiles among the page's six, labelled
 * "week" and never following the page's period; one card of the week's lists (apps, warnings, sites, payers) on the
 * Product tab, each list whole and scrolling in its box; one card for the AI assistants, not drawn while no day of the
 * week has the labels (it goes in the tab's "No data" line instead); and how the payers' chain read stands, for the
 * page's status line.
 * @param {{ weeks: Week[], payers?: PayersSnapshot|null }} o  `weeks`: weeksOf(), oldest first; `payers`:
 *   createPayers().snapshot(), or null where no payee is set
 * @returns {ProductParts}
 */
export function productBlock ({ weeks, payers = null }) {
  const cur = weeks[weeks.length - 1], prev = weeks.length > 1 ? weeks[weeks.length - 2] : null
  /** @param {Week|null} w @returns {w is Week} */
  const has = (w) => Boolean(w && w.days_with_data > 0)
  /** @param {'apps'|'hosts'} k */
  const prevOf = (k) => (has(prev) ? prev[k] : null)
  const span = `${cur.first} to ${cur.last}`
  const payOn = Boolean(payers && payers.configured)
  const payKnown = Boolean(payOn && payers && payers.read_at != null)
  const payErr = payers && payers.error ? String(payers.error) : ''
  /**
   * @param {string} label @param {string} value @param {string} change @param {string} foot
   * @param {(number|null)[]} sparkVals @param {string} sparkLabel @param {string} [cls] @param {string} [title]
   */
  const tile = (label, value, change, foot, sparkVals, sparkLabel, cls = '', title = '') =>
    kpi({ label, tag: 'week', value, line: spark(sparkVals, sparkLabel), change, foot, cls: `px-kpi ${cls}`, title })
  const tiles = [
    tile('Calling apps', has(cur) ? String(cur.apps) : '·', trend(has(cur) ? cur.apps : null, prevOf('apps')), has(cur) ? `${num(cur.calls).toLocaleString('en-US')} calls` : 'no day of the week has a file',
      weeks.map((w) => (has(w) ? w.apps : null)), 'Calling apps by week, eight weeks'),
    tile('Warning share', has(cur) && cur.answers ? pct(cur.warning_share) : '·', trend(has(cur) && cur.answers ? cur.warning_share : null, has(prev) && prev.answers ? prev.warning_share : null, { share: true }), has(cur) ? `${cur.warnings} of ${cur.answers} answers` : 'no answer this week',
      weeks.map((w) => (has(w) && w.answers ? w.warning_share : null)), 'Warning share by week, eight weeks', 'warn'),
    tile('Embedding sites', has(cur) ? String(cur.hosts) : '·', trend(has(cur) ? cur.hosts : null, prevOf('hosts')), 'hosts, not views',
      weeks.map((w) => (has(w) ? w.hosts : null)), 'Sites that embedded the badge by week, eight weeks'),
    tile('External payers', payKnown ? String(cur.payers) : '·', payKnown ? trend(cur.payers, prev ? prev.payers : null) : '', !payOn ? 'passes are not sold on this server' : !payKnown ? (payErr ? 'chain not read' : 'reading the chain…') : `${cur.payments} payment${cur.payments === 1 ? '' : 's'} · ${cur.usdc} USDC${cur.fp_payments ? ` · ${cur.fp_payments} first-party apart` : ''}`,
      weeks.map((w) => (payKnown ? w.payers : null)), 'External paying wallets by week, eight weeks', 'px-pay', payOn && !payKnown && payErr ? `chain not read: ${payErr}` : ''),
  ]
  /** @param {number} n @param {string} one @param {string} [many] */
  const count = (n, one, many = `${one}s`) => `<p class="sx-lh">${n} ${n === 1 ? one : many}</p>`
  const appRows = cur.top_apps || []
  const apps = count(appRows.length, 'app') + listBox(list(appRows.map(([k, n]) => row(k, `${n} call${n === 1 ? '' : 's'}`)), 'no app called this week'), 'Top apps by calls, this week')
  const classRows = cur.by_class || []
  const classes = count(classRows.length, 'class', 'classes') + listBox(list(classRows.map(([c, n]) => row(CLASS_WORD[c] || c, `${n} · ${pct(cur.answers ? n / cur.answers : null)}`)), cur.answers ? 'no warning this week' : 'no answer this week'), 'Warnings by class, this week')
  const hostRows = cur.top_hosts || []
  const hosts = count(hostRows.length, 'site') + listBox(list(hostRows.map(([h, n]) => row(h, `${n} day${n === 1 ? '' : 's'}`)), 'no site this week'), 'Embedding sites, this week')
  const wallets = !payKnown ? `<p class="sx-none">${!payOn ? 'not configured' : payErr ? 'not read' : 'reading'}</p>`
    : count((cur.top_payers || []).length, 'external payer') + listBox(list((cur.top_payers || []).map((p) => row(shortWallet(p.wallet), `${p.payments} · ${Math.round(p.usdc * 100) / 100} USDC`, shortWallet(p.wallet))), 'no external payment this week')
      + (cur.fp_top == null ? '' : `<p class="sx-leg">First-party, ours, not counted above</p>`
      + list(cur.fp_top.map((p) => row(`${p.label || 'ours'} · ${shortWallet(p.wallet)}`, `${p.payments} · ${Math.round(p.usdc * 100) / 100} USDC`, shortWallet(p.wallet))), 'no first-party payment this week')), 'External payers, this week')
  const oursNote = payKnown && payers ? `${num(payers.own_wallets)} wallet${num(payers.own_wallets) === 1 ? '' : 's'} of ours kept apart${num(payers.ours_left_out) ? ` (${num(payers.ours_left_out)} transfers in all${num(payers.ours_below_price) ? `, ${num(payers.ours_below_price)} of them under the pass price` : ''})` : ''}${num(payers.below_price) ? ` · ${num(payers.below_price)} under the pass price` : ''}` : 'USDC to the x402 payee on Base'
  const weekCard = viewCard({
    id: 'week', title: 'Product, per week', cls: 'px',
    sub: `${span}${has(cur) && cur.days_with_data < 7 ? ` · ${cur.days_with_data} of 7 days have a file` : ''}`,
    more: 'Weekly, not the page\'s period. Each number is the last 7 full UTC days, ending yesterday, against the 7 before; the tiles\' lines are eight such weeks. Apps: the MCP client name, else the user agent’s first word. Warnings: of the answers from verify, passport, check_before_buy and simulate. Sites: hosts of pages that loaded the badge; the CDN caches it 4 h, so hosts, not views. Payers: ' + oursNote + '.',
    views: [
      { key: 'apps', label: 'Apps', body: apps },
      { key: 'warn', label: 'Warnings', body: classes },
      { key: 'sites', label: 'Sites', body: hosts },
      { key: 'pay', label: 'Payers', body: `${wallets}<p class="sx-more">${esc(oursNote)}</p>` },
    ],
  })
  /** @param {Week|null} w @returns {w is Week} */
  const labelsOn = (w) => Boolean(w && w.days_with_labels > 0)
  /** @type {[string, string][]} */
  const missing = []
  let aiCard = ''
  if (!labelsOn(cur)) missing.push(['AI assistants, per week', 'not counted before 18.12'])
  else {
    const aiTiles = [
      tile('AI referrals', String(cur.ai_visits), trend(cur.ai_visits, labelsOn(prev) ? prev.ai_visits : null), 'visitor-days from an AI assistant',
        weeks.map((w) => (labelsOn(w) ? w.ai_visits : null)), 'AI referrals by week, eight weeks'),
      tile('AI crawlers', String(cur.ai_bot_loads), trend(cur.ai_bot_loads, labelsOn(prev) ? prev.ai_bot_loads : null), `page loads · ${cur.bot_loads} by all bots`,
        weeks.map((w) => (labelsOn(w) ? w.ai_bot_loads : null)), 'Page loads by AI crawlers by week, eight weeks'),
    ].join('')
    /** @param {string} k */
    const srcWord = (k) => (k === 'other' ? 'other (utm_source off the list)' : SEARCH_SOURCES.has(k) ? `${k} (search)` : k)
    const refRows = cur.top_referrals || [], botRows = cur.top_bots || []
    const refs = count(refRows.length, 'label') + listBox(list(refRows.map(([k, n]) => row(srcWord(k), `${n} visitor-day${n === 1 ? '' : 's'}`)), 'no labelled visit this week'), 'AI referrals by source, this week')
    const crawlers = count(botRows.length, 'crawler') + listBox(list(botRows.map(([k, n]) => row(`${k} · ${BOT_GROUP[k] || 'other'}`, `${n} load${n === 1 ? '' : 's'}`)), 'no bot this week'), 'Crawlers by name, this week')
    aiCard = viewCard({
      id: 'ai', title: 'AI assistants, per week',
      sub: `same weeks${cur.days_with_labels < 7 ? ` · ${cur.days_with_labels} of 7 days have labels` : ''}`,
      more: 'Labels from closed lists only: utm_source, an assistant’s site as the Referer host, a crawler’s user-agent token. Referrals are visitor-days per label (a visitor is a daily pseudonym); search engines and "other" are shown, not counted as AI. Crawlers: page loads per crawler label; group ai, search, preview or seo.',
      top: `<div class="px-kpis">${aiTiles}</div>`,
      views: [{ key: 'refs', label: 'Referrals by source', body: refs }, { key: 'bots', label: 'Crawlers by name', body: crawlers }],
    })
  }
  /** @type {ChainRead} */
  const chain = !payOn ? { state: 'off', text: 'passes are not sold on this server: no chain read' }
    : payKnown && !payErr ? { state: 'ok', text: `payments read ${payers && payers.read_at ? new Date(payers.read_at).toISOString().slice(11, 16) + ' UTC' : ''}`.trim() }
      : payErr ? { state: 'error', text: `chain not read: ${payErr}` } : { state: 'reading', text: 'reading the chain…' }
  return { span, tiles, weekCard, aiCard, missing, chain }
}
