// @ts-check
// apps/stocks-hero-card.mjs: the compact evidence card beside the landing's headline (hero variant C, "live evidence",
// owner 23.12). It is the live $100 answer the landing holds (apps/stocks-dry-run.mjs keeps it), said in short rows:
// the issuer list, what you get, your fill against the real share price, the sell-back, how far the size fits, and one
// line that sums it up. Since the home cut (owner, 24.12) the proof, the issuer list's hash, the block the price was
// read at and the daily public exam, is folded under "Proof" at the card's foot, and the card's link is to a dry run
// on /demo (the comparison it pointed at left the page). motion.js plays its rows in once and renews it while open.
//
// ⚠ NO NEW ASK. The card is built from the answer the landing already holds (apps/stocks-web.mjs keeps the body the
//   held block was made from); it never asks the simulator, a node or anyone else, and adds no job.
// ⚠ NO WALLET, SO NO DRY RUN AND NOTHING SIGNED. The example gives no wallet: the card says "no wallet given" and only
//   says what a wallet would add. It never says a swap was run or anything was signed.
// ⚠ EVERY NUMBER IS THE ANSWER'S. A field the answer lacks is said in words ("no quote for this size"), never shown as
//   a zero or a tick; with no answer held the page keeps its own short line (FALLBACK below), with no figure in it.
// ⚠ EVERY CHARACTER IS ESCAPED, and only our own fields are shown: a symbol only if it is a plain symbol, a hash only if
//   it is a hash; the route's text, which a pool's creator wrote, is never read.
// ⚠ IT GOES STALE WHERE THE SERVER WOULD DROP IT. The card carries the time its answer stops being live (data-stale:
//   answered + EXAMPLE_MAX_AGE_MS, the age past which the server shows the short line instead). An open page whose
//   motion.js gets no fresher answer by then marks it .ev-stale: "Live answer" gives way to "Earlier answer" and the card
//   dims. A fresh answer from /live-example brings a fresh card with the block (outside review of #746). Its
//   aria-label never says "live", so a screen reader is not told a stale card is live; the visible label says which.

import { EXAMPLE, EXAMPLE_MAX_AGE_MS, CHAIN_NAMES } from './stocks-dry-run.mjs'
import { EXAM_REPORTS_URL } from './stocks-exam.mjs'

/** Between these two marks in apps/stocks-web/index.html stands the card: the short line until an answer is held. */
export const HERO_SLOT = /<!--hero-ev-->[\s\S]*?<!--\/hero-ev-->/

/**
 * The parts of a simulate_buy answer the card reads. Every field is optional: an answer that lacks one is said so.
 * @typedef {{ number?: unknown, hash?: unknown }} Block
 * @typedef {{
 *   generated_at?: unknown, chain?: unknown, outcome?: unknown,
 *   amount_in?: { usd?: unknown },
 *   verdict?: { listed?: unknown, symbol?: unknown, list_proof?: { issuer?: unknown, addresses_sha256?: unknown } | null },
 *   quote?: { result?: unknown, tokens_out?: unknown, effective_price_usd?: unknown, fit?: unknown, exit_measured?: unknown, block?: Block } | null,
 *   premium?: { effective_premium?: unknown, reference_usd?: unknown } | null,
 *   sell_back?: { result?: unknown, usd_back?: unknown, block?: Block } | null,
 *   sizes?: { max_fit_usd?: unknown, max_fit?: { bound?: unknown, next_unfit_usd?: unknown } | null } | null,
 * }} Answer
 */

/** @type {Readonly<Record<string, string>>} */
const ISSUERS = Object.freeze({ coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari' })
/** @type {Readonly<Record<string, string>>} */
const CHAIN_ISSUER = Object.freeze({ base: 'coinbase', robinhood: 'robinhood' })
/** @param {unknown} c */
const chainName = (c) => (typeof c === 'string' && Object.hasOwn(CHAIN_NAMES, c) ? CHAIN_NAMES[c] : CHAIN_NAMES[EXAMPLE.chain])
const HASH = /^0x[0-9a-f]{64}$/
const SHA = /^[0-9a-f]{64}$/

/** @param {unknown} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c])
/** @param {unknown} x @returns {number | null} */
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
/** @param {number} x */
const money = (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** @param {number} x */
const dollars = (x) => '$' + Math.round(x).toLocaleString('en-US')
/** @param {number} x */
const amount = (x) => (x >= 1 ? x.toLocaleString('en-US', { maximumFractionDigits: 4 }) : x.toPrecision(4))
/** @param {number} x */
const signedPct = (x) => (x >= 0 ? '+' : '−') + (Math.abs(x) * 100).toFixed(2) + '%'
/** @param {unknown} s */
const symbolOf = (s) => (typeof s === 'string' && /^[A-Za-z0-9.]{1,16}$/.test(s) ? s : EXAMPLE.token)
/** @param {Block | undefined | null} b @returns {b is { number: number, hash: string }} */
const blockOk = (b) => !!b && Number.isSafeInteger(b.number) && typeof b.hash === 'string' && HASH.test(b.hash)
/** @param {unknown} iso @returns {{ iso: string, words: string, stale: string } | null} */
const when = (iso) => {
  const t = typeof iso === 'string' ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return null
  const d = new Date(t).toISOString()
  return { iso: d, words: d.slice(0, 16).replace('T', ' ') + ' UTC', stale: new Date(t + EXAMPLE_MAX_AGE_MS).toISOString() }
}

/**
 * What selling straight back leaves you, in plain words and without markup: a loss, a gain, or neither.
 * @param {number} paid
 * @param {number} back
 */
export function backWords (paid, back) {
  const cents = Math.round((paid - back) * 100)
  /** @param {number} c */
  const say = (c) => (c < 100 ? `${c}¢` : money(c / 100))
  if (cents > 0) return `you'd lose ${say(cents)}`
  if (cents < 0) return `you'd get ${say(-cents)} more`
  if (paid > back) return 'you\'d lose less than 1¢'
  if (back > paid) return 'you\'d get less than 1¢ more'
  return 'you\'d get back what you paid'
}

const OK = '<span class="ev-ok" aria-hidden="true">✓</span> '
const NO = '<span class="ev-no" aria-hidden="true">✗</span> '
const SOME = '<span class="ev-some" aria-hidden="true">~</span> '
/** @param {string} dt @param {string} dd */
const row = (dt, dd) => `<dt>${dt}</dt><dd>${dd}</dd>`
/** @param {string} words */
/* The quiet second line under a row's value. It stands on its own line, so a leading "· " would hang there alone
 * (lead, 23.12): the dot stays for a screen reader and for copied text, hidden from the eye (.ev-sep). */
const quiet = (words) => words.startsWith('· ') ? `<em><span class="ev-sep">· </span>${words.slice(2)}</em>` : `<em>${words}</em>`

/**
 * The card with no answer held: what it is, and a short line in place of any figure.
 */
export const FALLBACK = `<!--hero-ev--><aside class="ev ev-none" id="hero-ev" aria-label="The live ${esc(dollars(EXAMPLE.usd))} example"><div class="ev-top"><span>Live answer</span></div><p class="ev-q">${esc(dollars(EXAMPLE.usd))} of ${esc(EXAMPLE.token)} on ${esc(chainName(EXAMPLE.chain))}<small>no live answer on the page right now</small></p><p class="ev-foot"><a href="demo">See a dry run</a></p></aside><!--/hero-ev-->`

/**
 * An issuer list on another chain, as the landing already holds it in memory (apps/stocks-web.mjs issuerLists): records
 * is the count while the list is fresh, else null. Nothing is asked for it.
 * @typedef {{ chain: string, issuer: string, records: number | null, error?: string | null }} OtherList
 */

/**
 * The line under the checklist that names the other chain's own issuer list we read too (owner, 23.12: "we are
 * cross-chain, and the card shows Coinbase alone"). Only a list held fresh, read without error and with a whole count
 * is named; otherwise no line, never a count we did not read. No second live answer on that chain: that would be a new
 * ask (not approved).
 * @param {OtherList[] | null | undefined} lists
 * @param {unknown} chain  the chain the answer is on
 * @returns {string}
 */
export function alsoLine (lists, chain) {
  const on = typeof chain === 'string' && Object.hasOwn(CHAIN_ISSUER, chain) ? chain : EXAMPLE.chain
  const ls = (Array.isArray(lists) ? lists : []).filter((l) => l && typeof l.chain === 'string' && l.chain !== on && Object.hasOwn(CHAIN_NAMES, l.chain) &&
    CHAIN_ISSUER[l.chain] === l.issuer && Number.isSafeInteger(l.records) && /** @type {number} */ (l.records) > 0 && !l.error)
  return ls.map((l) => `<p class="ev-also">${esc(CHAIN_NAMES[l.chain])}: ${esc(ISSUERS[l.issuer])}&#39;s list read too ${quiet(`· ${esc(Number(l.records).toLocaleString('en-US'))} tokens`)}</p>`).join('')
}

/**
 * The card for one simulate_buy answer, or null when the body is not one (no time it was answered). Pure: the same
 * body and lists give the same card.
 * @param {Answer | null | undefined} body
 * @param {{ also?: OtherList[] | null, exam?: boolean }} [opts]  also: the other chains' own issuer lists, for the line
 *   under the checklist; exam: name the daily public exam in the Proof (app.js fills its figure from api/exam)
 * @returns {string | null}
 */
export function heroCardHtml (body, opts = {}) {
  if (!body || typeof body !== 'object') return null
  const at = when(body.generated_at)
  if (!at) return null
  const v = body.verdict || {}, lp = v.list_proof || null, q = body.quote || null, sb = body.sell_back || null
  const issuerKey = (lp && typeof lp.issuer === 'string' && Object.hasOwn(ISSUERS, lp.issuer) && lp.issuer) || (typeof body.chain === 'string' && CHAIN_ISSUER[body.chain]) || 'coinbase'
  const who = ISSUERS[issuerKey]
  const sym = symbolOf(v.symbol)
  const on = chainName(body.chain)
  const usd = num(body.amount_in?.usd) ?? EXAMPLE.usd
  const size = Number.isInteger(usd) ? dollars(usd) : money(usd)
  const tokens = q && q.result === 'ok' ? num(q.tokens_out) : null
  const price = q && q.result === 'ok' ? num(q.effective_price_usd) : null
  const quoted = tokens != null && tokens > 0 && price != null && price > 0
  const back = sb && sb.result === 'ok' ? num(sb.usd_back) : null
  const sha = lp && typeof lp.addresses_sha256 === 'string' && SHA.test(lp.addresses_sha256) ? lp.addresses_sha256 : null

  const listed = v.listed === true
    ? OK + esc(who)
    : v.listed === false ? NO + `not on ${esc(who)}&#39;s list` : quiet('not in this answer')
  const get = quoted ? `${esc(amount(tokens))} ${esc(sym)}` : quiet('no quote for this size')
  let fill = quiet('no price for this size')
  if (quoted) {
    const prem = num(body.premium?.effective_premium), ref = num(body.premium?.reference_usd)
    fill = esc(money(price)) + (prem != null && ref != null && ref > 0 ? ' ' + quiet(`· ${esc(signedPct(prem))} vs ${esc(money(ref))}`) : '')
  }
  const sell = back != null ? `${esc(money(back))} ${quiet('· ' + esc(backWords(usd, back)))}` : quiet('not available')
  // How far the size fits: the probe's edge when it found one, else the fit of this size alone; a fit on the quote alone
  // (no sell-back measured) is never a plain tick.
  let fits = quiet('not judged here')
  if (quoted && q && q.fit === true && q.exit_measured === false) fits = SOME + 'by the buy alone'
  else if (quoted && q && q.fit === true) {
    const mf = body.sizes?.max_fit || null, top = num(body.sizes?.max_fit_usd)
    fits = OK + (mf && mf.bound === 'at_least' && top != null ? `up to at least ${esc(dollars(top))}` : mf && mf.bound === 'between' && top != null ? `up to ${esc(dollars(top))}` : `${esc(size)} fits`)
  } else if (quoted && q && q.fit === false) fits = NO + `not at ${esc(size)}`
  const qb = q && blockOk(q.block) ? q.block : null, sbb = sb && blockOk(sb.block) ? sb.block : null
  const blk = quoted && qb ? qb : back != null && sbb ? sbb : null
  // The proof, folded at the card's foot (owner, 24.12): the issuer list by its hash, the price at its block, and the
  // daily public exam, whose figure app.js writes in from api/exam only while a report is fresh (hidden until then).
  const proofParts = [sha ? `Issuer list sha256 <code>${esc(sha)}</code>` : '', blk ? `price at block ${blk.number}` : ''].filter(Boolean)
  const exam = opts.exam ? `<span class="ev-exam" hidden> · <a href="${esc(EXAM_REPORTS_URL)}" target="_blank" rel="noopener noreferrer">daily public exam <span class="ev-exam-n"></span></a></span>` : ''
  const proof = `<details class="ev-proof"><summary>Proof</summary><p>${proofParts.length ? proofParts.join(' · ') : 'no proof in this answer'}${exam}</p></details>`

  const fitYes = quoted && q && q.fit === true && q.exit_measured !== false
  const verdict = v.listed === false ? `<p class="ev-verdict ev-verdict-bad">${NO}Not on ${esc(who)}&#39;s list</p>`
    : v.listed === true && fitYes ? `<p class="ev-verdict">${OK}The issuer&#39;s token, and ${esc(size)} fits</p>`
      : v.listed === true && quoted && q && q.fit === false ? `<p class="ev-verdict ev-verdict-warn">The issuer&#39;s token; ${esc(size)} does not fit right now</p>`
        : v.listed === true ? `<p class="ev-verdict ev-verdict-warn">The issuer&#39;s token; no fit judged for ${esc(size)}</p>` : ''

  return `<!--hero-ev--><aside class="ev" id="hero-ev" data-stale="${esc(at.stale)}" aria-label="The ${esc(dollars(EXAMPLE.usd))} answer: ${esc(size)} of ${esc(sym)} on ${esc(on)}"><div class="ev-top"><span class="ev-live">Live answer</span><span class="ev-old">Earlier answer</span><time datetime="${esc(at.iso)}">${esc(at.words)}</time></div>` +
    `<p class="ev-q">${esc(size)} of ${esc(sym)} on ${esc(on)}<small>quotes for this size · no wallet given</small></p>` +
    `<dl>${row('Issuer list', listed)}${row('You get', get)}${row('Your fill', fill)}${row('Sell straight back', sell)}${row('Size fits', fits)}</dl>${alsoLine(opts.also, body.chain)}` +
    `${verdict}<p class="ev-foot">Add a wallet address and the very swap is dry-run, unsigned. <a href="demo">See a dry run</a></p>${proof}</aside><!--/hero-ev-->`
}

/**
 * The page with the card written in; without one the page keeps its short line.
 * @param {string | Buffer} html
 * @param {string | null | undefined} cardHtml
 */
export function withHeroCard (html, cardHtml) {
  if (!cardHtml) return String(html)
  return String(html).replace(HERO_SLOT, () => cardHtml)
}
