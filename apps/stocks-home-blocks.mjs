// @ts-check
// apps/stocks-home-blocks.mjs: two of the three blocks the home page took back on 25.12 (owner: "bring them back and
// refresh the motion", after the home cut of 24.12 left a first visitor with no picture of what the site is). Both are written
// into the page by the server, so a reader without script, a crawler or an agent gets them whole; the browser only moves
// them (apps/stocks-web/motion.js). The third block, the comparison with a typical scanner, is the held answer's
// (apps/stocks-dry-run.mjs compareHtml).
//
//   1. THE PRICE TAPE, a thin band above the terminal: each priced issuer token's on-chain price against the issuer's,
//      furthest first, coloured by the size of the gap. A click opens that token's passport in the terminal (app.js); a
//      reader without script follows the link to the token's own landing address.
//   2. THIS WEEK'S LOOK-ALIKES, compact: the freshest LOOK_SHOWN flagged in the last LOOK_DAYS days, the open count the
//      strip under the hero says, and what wallets paid for look-alikes on those chains, as /api/impostors publishes it.
//
// ⚠ ONLY THE CHAINS THE PAGE SHOWS. While index.html's body carries no-rh, both blocks hold Base alone, as the strip's
//   look-alike count does (apps/stocks-trust-strip.mjs lookalikeChains). The caller passes the chains.
// ⚠ NONE OF A CREATOR'S TEXT. A look-alike's own symbol and name are its creator's words and can be an instruction to an
//   agent reading the page (apps/untrusted-text.test.mjs): a row names the listed stock it copies (the issuer's symbol),
//   how, its contract cut short, and when. The tape names issuer tokens only, by the issuer's symbol.
// ⚠ NO FIGURE PER LOOK-ALIKE OF WHO BOUGHT IT (owner, 17.12 and 18.12): the dollars are the chain's published total, the
//   `bought` of /api/impostors, and none while that total is withheld (fewer than 3 bought look-alikes) or not read.
// ⚠ NOTHING LINKS OUT. Every link stays on the site: a row must never advertise a fake.
// Pure: data in, markup out.

/** The most issuer tokens the tape carries: the furthest from their reference first. */
export const TAPE_MAX = 16
/** The rows the look-alike block shows: the freshest few, every case one link away on /impostors. */
export const LOOK_SHOWN = 5
/** "This week": a row is a look-alike first seen in the last LOOK_DAYS days. */
export const LOOK_DAYS = 7
/** Under this share the tape's gap is small, from it up to GAP_WIDE medium, from GAP_WIDE wide (app.js uses the same cuts). */
export const GAP_SMALL = 0.005
export const GAP_WIDE = 0.02

/** Between these marks in index.html stands the tape; the server writes its own in their place. */
export const TAPE_SLOT = /<!--tape-->[\s\S]*?<!--\/tape-->/
/** Between these marks in index.html stands the look-alike block's body. */
export const LOOK_SLOT = /<!--look-->[\s\S]*?<!--\/look-->/

/** @type {Readonly<Record<string, string>>} */
const CHAIN_NAME = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
/** @param {string} c */
const chainName = (c) => CHAIN_NAME[c] || c
/** @param {unknown} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c])
/** @param {number} n */
const fmt = (n) => n.toLocaleString('en-US')
/** @param {string[]} xs */
const andList = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
/** An issuer's symbol as the tape shows it: letters, digits and dots only, else the item is left out. */
const SYMBOL = /^[A-Za-z0-9.]{1,16}$/

/**
 * A premium as the terminal prints it (app.js pct): "+0.67%", "-1.20%", "0.00%".
 * @param {number} x
 */
export function gapText (x) {
  const s = (x * 100).toFixed(2)
  return Number(s) === 0 ? '0.00%' : (x > 0 ? '+' : '') + s + '%'
}

/**
 * The size of a gap, as a class: small, medium or wide.
 * @param {number} x
 * @returns {'gap-s' | 'gap-m' | 'gap-l'}
 */
export function gapClass (x) {
  const a = Math.abs(x)
  return a >= GAP_WIDE ? 'gap-l' : a >= GAP_SMALL ? 'gap-m' : 'gap-s'
}

/**
 * @typedef {{ chain: string, symbol: string, address: string, premium: number, old: boolean }} TapeItem
 * @typedef {{ rows?: Array<{ symbol?: unknown, address?: unknown, premium?: unknown, reference_held?: unknown }> }} OverviewChain
 */

/**
 * The tape's items from /api/overview's chains (evm/core/stocks/cross-chain.mjs overview), on the chains given: Base
 * first, then the others, each furthest from its reference first and those whose issuer price is too old to rely on
 * (`reference_held`, overview's own) after the rest, at most TAPE_MAX in all.
 * @param {Record<string, OverviewChain | undefined> | null | undefined} chains
 * @param {{ shown: string[] }} o  the chains the page shows
 * @returns {TapeItem[]}
 */
export function tapeItemsOf (chains, { shown }) {
  /** @type {TapeItem[]} */
  const items = []
  for (const c of shown) {
    const rows = chains && chains[c] && Array.isArray(chains[c].rows) ? chains[c].rows : []
    for (const r of rows) {
      if (!r || typeof r.symbol !== 'string' || !SYMBOL.test(r.symbol) || typeof r.address !== 'string' || !ADDRESS.test(r.address)) continue
      if (typeof r.premium !== 'number' || !Number.isFinite(r.premium)) continue
      items.push({ chain: c, symbol: r.symbol, address: r.address.toLowerCase(), premium: r.premium, old: r.reference_held === true })
    }
  }
  const order = (/** @type {string} */ c) => (c === 'base' ? 0 : 1)
  items.sort((a, b) => order(a.chain) - order(b.chain) || Number(a.old) - Number(b.old) || Math.abs(b.premium) - Math.abs(a.premium))
  return items.slice(0, TAPE_MAX)
}

/**
 * One item of the tape: a link to the token's landing address (?base=NVDAc), which app.js turns into its passport in the
 * terminal. Its chain is named in its title, and on the strip only while the page shows more than one chain.
 * @param {TapeItem} it
 */
export function tapeItemHtml (it) {
  const name = chainName(it.chain)
  const said = it.old ? ' The issuer\'s price is too old to rely on.' : ''
  return `<a class="tape-item ${gapClass(it.premium)}${it.old ? ' is-old' : ''}" href="?${esc(it.chain)}=${esc(encodeURIComponent(it.symbol))}" data-passport="${esc(it.chain)}" data-address="${esc(it.address)}" data-key="${esc(it.chain + ':' + it.address)}" title="${esc(`${it.symbol} on ${name}: on-chain price vs the issuer's.${said} Opens its passport.`)}"><b>${esc(it.symbol)}</b><span class="v">${esc(gapText(it.premium))}</span>${it.old ? '<span class="tape-old">old price</span>' : ''}<span class="tape-ch rh-only">${esc(it.chain === 'base' ? 'base' : 'rh')}</span></a>`
}

/**
 * The tape, whole, for the slot: one group of items (motion.js doubles it for the loop), or, with none priced, one still
 * line saying so. The band keeps its height either way, so nothing below it moves when the script takes it over.
 * @param {TapeItem[]} items
 */
export function tapeHtml (items) {
  const inner = items.length
    ? `<div class="tape-group">${items.map(tapeItemHtml).join('')}</div>`
    : '<span class="tape-empty">no priced readings right now: <a href="now">the gaps on Now</a></span>'
  return `<!--tape--><div class="tape${items.length ? '' : ' tape-none'}" role="group" aria-label="On-chain price vs the issuer's, live" title="On-chain price vs the issuer's"><div class="tape-track"><div id="tape" class="tape-run">${inner}</div></div></div><p class="tape-src">Price data: <a href="https://www.geckoterminal.com/" target="_blank" rel="noopener">GeckoTerminal</a></p><!--/tape-->`
}

/**
 * @typedef {{ address?: unknown, registry_symbol?: unknown, ticker?: unknown, kind?: unknown, first_seen_at?: unknown }} LookItem
 * @typedef {{ chain: string, address: string, copies: string | null, kind: string | null, at: number }} LookRow
 */

/**
 * The block's rows: the look-alikes first seen in the last LOOK_DAYS days on the chains given, newest first, at most
 * LOOK_SHOWN. `items` are the public window's (apps/stocks-impostors-public.mjs publicWindow): no hidden field reaches here.
 * @param {Array<{ chain: string, items: LookItem[] | null | undefined }>} perChain
 * @param {{ now: number, shown?: number }} o
 * @returns {{ rows: LookRow[] }}  the week's count is newInWeek's, over each chain's whole list
 */
export function lookRowsOf (perChain, { now, shown = LOOK_SHOWN }) {
  const from = now - LOOK_DAYS * 86400e3
  /** @type {LookRow[]} */
  const all = []
  for (const { chain, items } of perChain) {
    for (const i of Array.isArray(items) ? items : []) {
      const at = typeof i.first_seen_at === 'string' ? Date.parse(i.first_seen_at) : NaN
      if (!Number.isFinite(at) || at < from || at > now + 86400e3 || typeof i.address !== 'string' || !ADDRESS.test(i.address)) continue
      const copies = typeof i.registry_symbol === 'string' && SYMBOL.test(i.registry_symbol) ? i.registry_symbol : typeof i.ticker === 'string' && SYMBOL.test(i.ticker) ? i.ticker : null
      all.push({ chain, address: i.address.toLowerCase(), copies, kind: typeof i.kind === 'string' ? i.kind : null, at })
    }
  }
  all.sort((a, b) => b.at - a.at)
  return { rows: all.slice(0, shown) }
}

/**
 * How many look-alikes on a list were first seen in the last LOOK_DAYS days, to now: the one rule for the week's count,
 * which /api/impostors answers as new_last_7_days (and motion.js reads from it) and the landing writes in.
 * @param {Array<{ first_seen_at?: unknown }> | null | undefined} items  a chain's whole published list
 * @param {number} now
 */
export function newInWeek (items, now) {
  const from = now - LOOK_DAYS * 86400e3
  return (Array.isArray(items) ? items : []).filter((i) => { const f = Date.parse(String(i && i.first_seen_at)); return f >= from && f <= now }).length
}

/** How a look-alike copies a listed stock, in two words (the old board's words). @param {string | null} kind */
export function howWords (kind) {
  return kind === 'registry_name' ? 'by name' : kind === 'ticker' ? 'by ticker' : kind === 'registry_symbol' ? 'by symbol' : kind === 'issuer_name_suffix' ? 'by naming' : kind === 'name_and_symbol' ? 'by name and symbol' : 'by resemblance'
}

/** "3 h ago", the board's ages. @param {number} s seconds */
export function ageText (s) {
  if (s < 90) return 'just now'
  if (s < 5400) return Math.round(s / 60) + ' min ago'
  if (s < 172800) return Math.round(s / 3600) + ' h ago'
  return Math.round(s / 86400) + ' days ago'
}

/**
 * One row: what it copies and how, its contract cut short, when it was flagged. A click opens its passport in the
 * terminal (app.js); without script the link opens the landing at that address.
 * @param {LookRow} r
 * @param {number} now
 */
export function lookRowHtml (r, now) {
  const short = `${r.address.slice(0, 6)}…${r.address.slice(-4)}`
  const copies = r.copies ? `copies <b>${esc(r.copies)}</b>` : 'copies <b>the issuer&#39;s naming</b>'
  return `<li class="look-row" data-key="${esc(r.chain + ':' + r.address)}"><a href="?chain=${esc(r.chain)}&amp;address=${esc(r.address)}" data-passport="${esc(r.chain)}" data-address="${esc(r.address)}"><span class="look-what">${copies} <span class="look-how">${esc(howWords(r.kind))}</span></span><code class="look-addr">${esc(short)}</code><span class="look-when"><span class="rh-only look-ch">${esc(chainName(r.chain))} · </span><time datetime="${esc(new Date(r.at).toISOString())}">${esc(ageText(Math.max(0, Math.round((now - r.at) / 1000))))}</time></span></a></li>`
}

/**
 * @typedef {{ buyers?: unknown, likely_real_buyers?: unknown, likely_real_usd?: unknown, likely_real_distinct?: unknown, buyers_distinct?: unknown, reading_history?: unknown, fewer_than?: unknown }} Bought
 */

/** @param {unknown} v @returns {v is number} */
const count = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

/**
 * What wallets paid for look-alikes on the chains named, as /impostors says it (two counts, the dollars for the likely
 * real buyers only: what every wallet paid counts round trips, and is not a loss). Null while there is no published
 * total to say: not read, withheld as fewer than 3 bought look-alikes, or no wallet bought one.
 * @param {Bought | null | undefined} b  a published total (apps/stocks-impostor-buyers.mjs boughtPublic, or a sum of them)
 * @param {string[]} chains
 */
export function paidHtml (b, chains) {
  if (!b || b.fewer_than != null || !count(b.buyers) || b.buyers === 0) return null
  const where = esc(andList(chains.map(chainName)))
  // As /impostors says it: a total summed over look-alikes may count a wallet in two of them twice (buyers_distinct
  // false), so it is "up to"; a history still being read back makes it "at least"; both, and neither bound holds.
  const reading = count(b.reading_history) && b.reading_history > 0, twice = b.buyers_distinct === false
  const floor = twice ? (reading ? '' : 'up to ') : reading ? 'at least ' : ''
  const head = `${floor}<b class="look-n" data-n="${b.buyers}">${esc(fmt(b.buyers))}</b> wallet${b.buyers === 1 ? '' : 's'} bought look-alikes on ${where}`
  if (!count(b.likely_real_buyers)) return `<p class="look-paid">${head}; likely real buyers not counted yet.</p>`
  if (b.likely_real_buyers === 0) return `<p class="look-paid">${head}; of them, no likely real buyer.</p>`
  const usd = typeof b.likely_real_usd === 'number' && Number.isFinite(b.likely_real_usd) && b.likely_real_usd >= 0 ? b.likely_real_usd : 0
  const dollars = usd >= 10 ? `<b class="look-n look-usd" data-n="${Math.round(usd)}" data-pre="$">$${esc(fmt(Math.round(usd)))}</b>` : `<b class="look-usd">$${esc(usd.toFixed(2))}</b>`
  const up = b.likely_real_distinct === true ? '' : 'up to '
  return `<p class="look-paid">${head}; of them, ${up}<b class="look-n" data-n="${b.likely_real_buyers}">${esc(fmt(b.likely_real_buyers))}</b> likely real buyer${b.likely_real_buyers === 1 ? '' : 's'} paid ${dollars}.</p>`
}

/**
 * The look-alike block's body, for the slot: the counts line, the rows (or, with none this week, a line saying so) and
 * what was paid. `open` is the strip's own figure (apps/stocks-trust-strip.mjs), so the page says one number.
 * @param {{ rows: LookRow[], week: number, open: number | null, chains: string[], paid: string | null, now: number }} o
 */
export function lookHtml ({ rows, week, open, chains, paid, now }) {
  const where = esc(andList(chains.map(chainName)))
  const head = `<p class="look-sum">${open != null ? `<b class="look-n" data-n="${open}">${esc(fmt(open))}</b> open on ${where} · ` : ''}<b class="look-n" data-n="${week}">${esc(fmt(week))}</b> first seen in the last ${LOOK_DAYS} days</p>`
  const body = rows.length
    ? `<ol class="look-rows">${rows.map((r) => lookRowHtml(r, now)).join('')}</ol>`
    : `<p class="look-empty">No new look-alike flagged on ${where} in the last ${LOOK_DAYS} days.</p>`
  return `<!--look--><div class="look" id="look">${head}${body}${paid || ''}</div><!--/look-->`
}

// ── Our track record (owner, 30.12) ──────────────────────────────────────────────────────────────────────────────────
// What a copy of the page cannot backdate: since when we have been counting, how often we were wrong, and the daily
// anchors. Every figure comes from the sources /record reads; none is typed here, and one that cannot be read is left
// out. Counts and dates only: no address, no wallet, no case rows.

/** Between these marks in index.html stands the track record; as written there is nothing, so no figure. */
export const RECORD_SLOT = /<!--record-->[\s\S]*?<!--\/record-->/

const DAY = /^\d{4}-\d{2}-\d{2}$/
/** @param {string} d  YYYY-MM-DD */
const dayWords = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/**
 * @typedef {{ chain: string, error: string | null, startedAt: string | null,
 *             record: { opened: number, closed_listed: number, closed_issuers_own: number } }} Archive
 * @typedef {{ cases: { opened: number, errors: number, since: string } | null,
 *             anchors: { days: number, since: string } | null }} RecordFacts
 */

/**
 * The block's figures. The cases are summed over the chains given, and only when every one of their archives read:
 * a sum with a chain missing would be a smaller, wrong number.
 * @param {{ archives: Archive[], anchorDays: string[] }} o
 * @returns {RecordFacts}
 */
export function recordFactsOf ({ archives, anchorDays }) {
  const since = archives.map((a) => a.startedAt).filter((s) => typeof s === 'string' && DAY.test(s.slice(0, 10))).map((s) => String(s).slice(0, 10)).sort()[0]
  const read = archives.length > 0 && archives.every((a) => !a.error)
  const cases = read && since
    ? {
        opened: archives.reduce((t, a) => t + a.record.opened, 0),
        errors: archives.reduce((t, a) => t + a.record.closed_listed + a.record.closed_issuers_own, 0),
        since,
      }
    : null
  const days = anchorDays.filter((d) => DAY.test(d)).sort()
  return { cases, anchors: days.length ? { days: days.length, since: days[0] } : null }
}

/**
 * The track record, whole, for the slot; null when no figure could be read.
 * @param {RecordFacts} facts
 * @param {{ chains: string[], allChains: boolean }} o  the chains the cases are counted on, and whether those are all
 *   the chains /record sums: when they are not, the line says where the same figures stand
 */
export function recordHtml ({ cases, anchors }, { chains, allChains }) {
  if (!cases && !anchors) return null
  const where = esc(andList(chains.map(chainName)))
  /** @param {number} n @param {string} words */
  const item = (n, words) => `<li><b>${esc(fmt(n))}</b><span>${words}</span></li>`
  const items = []
  if (cases) {
    items.push(item(cases.opened, `look-alike case${cases.opened === 1 ? '' : 's'} opened on ${where}, counting since ${esc(dayWords(cases.since))}`))
    items.push(item(cases.errors, cases.errors === 0 ? 'false flags: none of these tokens later turned out to be an issuer&#39;s own'
      : `false flag${cases.errors === 1 ? '' : 's'}: marked by us, then found to be an issuer&#39;s own`))
  }
  if (anchors) items.push(item(anchors.days, `daily anchor${anchors.days === 1 ? '' : 's'} in Bitcoin since ${esc(dayWords(anchors.since))}`))
  const same = cases && !allChains
    ? ` The cases here are ${where} only, day by day on ${chains.map((c) => `<a class="inline-link" href="history?chain=${esc(c)}#track-record">History</a>`).join(', ')}; the track record counts every chain.`
    : ''
  return `<!--record--><section class="rec sec" id="our-record" aria-labelledby="rec-title"><p class="sec-eye" aria-hidden="true">Record</p><h2 id="rec-title">Our record, dated</h2><p class="sec-lead">Kept day by day, our errors included.</p><ul class="rec-list">${items.join('')}</ul><p class="rec-check">How to check it: <a class="inline-link" href="record">the track record</a> links every source.${same}</p></section><!--/record-->`
}

/**
 * The page with a block written into its slot; markup without the slot, or no block, is left as it is.
 * @param {unknown} html
 * @param {RegExp} slot
 * @param {string | null | undefined} block
 */
export function withSlot (html, slot, block) {
  return block ? String(html).replace(slot, () => block) : String(html)
}
