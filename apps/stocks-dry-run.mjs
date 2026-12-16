// apps/stocks-dry-run.mjs: the live example in the landing's "What a real dry run means" section (owner, 08.12): one
// real simulate_buy answer, asked by this server of itself and written into the page in three layers (prototype v2 of
// 16.12): what you pay, get and sell straight back; seven plain questions, a typical checker's answer beside ours; and
// the proof, collapsed.
//
// ⚠ THE VISITOR'S BROWSER CALLS NO ONE, AND A PAGE VIEW NEVER WAITS. The page gets whatever answer is held in memory, or
//   none. A view only notes that the held one is due; the ask then runs on its own, and its failure is a log line.
// ⚠ MINUTES, NOT PAGE VIEWS. At most one ask per EXAMPLE_TTL_MS, however many read the page, and none while nobody
//   does. It goes through the same simulator as every caller, under a client key of its own, so the quote source's
//   per-client share and the server-wide cap hold for it as for anyone (apps/stocks-simulate.mjs).
// ⚠ SHOWN AS ANSWERED. A thin pool is shown as thin, an unknown as unknown with its reason, a refusal as a refusal:
//   nothing is picked, retried for a better one or rounded in our favour. An answer older than EXAMPLE_MAX_AGE_MS is not
//   shown at all: an old quote under the word "live" would be the estimate this section argues against.
// ⚠ NO WALLET, SO NO DRY RUN. The example asks without a wallet: it is quotes, and the card says so. Nobody's address
//   is sent anywhere for it.
// ⚠ EVERY CHARACTER IS ESCAPED, AND ONLY OUR OWN FIELDS ARE SHOWN. Codes are shown only if they are plain codes, hashes
//   only if they are hashes; the route's text, which a pool's creator wrote, is never shown.
// ⚠ NO SESSION WORDS ON THE LANDING (owner, 12.12). The block shows fields, not the answer's sentence: no "market
//   closed", no after-hours, no reference held. A limit that was not compared says so without saying why.
// ⚠ EVERY NUMBER IS THE ANSWER'S, WITH ITS SOURCE AND TIME (prototype v2 of 16.12). A field the answer lacks (no wallet,
//   so no dry run; a venue not read; no sell-back; no size probe) is said to be missing, never shown as a zero or a tick.

import { EXITS_APART, ageWords } from '../evm/core/stocks/simulate.mjs'

/** What the example asks: the issuer's NVDA token on Base, for one hundred dollars, without a wallet. */
export const EXAMPLE = Object.freeze({ chain: 'base', token: 'NVDAc', usd: 100 })
export const EXAMPLE_CLIENT = 'landing-example'
export const EXAMPLE_TTL_MS = 10 * 60e3
export const EXAMPLE_MAX_AGE_MS = 30 * 60e3
/** The landing's side-by-side: between these two marks stands the block naming what an answer carries, until an answer
 *  is held; then the block with that answer stands there. Both come from ledgerHtml. */
export const EXAMPLE_SLOT = /<!--cmp-live-->[\s\S]*?<!--\/cmp-live-->/
const COMPARE = /<!--cmp-->([\s\S]*?)<!--\/cmp-->/

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]))
const code = (s) => (typeof s === 'string' && /^[a-z0-9_]{1,40}$/.test(s) ? s : null)
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const money = (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dollars = (x) => '$' + Math.round(x).toLocaleString('en-US')
const amount = (x) => (x >= 1 ? x.toLocaleString('en-US', { maximumFractionDigits: 4 }) : x.toPrecision(4))
const pct = (x) => (x * 100).toFixed(2) + '%'
const signed = (x) => (x >= 0 ? '+' : '−') + pct(Math.abs(x))
const SOURCES = Object.freeze({ aerodrome: 'Aerodrome\'s quoter, on chain', kyberswap: 'KyberSwap\'s router', uniswap: 'Uniswap\'s quoter, on chain' })
const VENUES = Object.freeze({ aerodrome: 'Aerodrome', kyberswap: 'KyberSwap', uniswap: 'Uniswap' })
const VENUE_ORDER = Object.freeze(['aerodrome', 'uniswap', 'kyberswap'])
const ISSUERS = Object.freeze({ coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari' })
const CHAIN_ISSUER = Object.freeze({ base: 'coinbase', robinhood: 'robinhood' })
const CHAIN_NAMES = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
const when = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : null }
const HASH = /^0x[0-9a-f]{64}$/
const SHA = /^[0-9a-f]{64}$/
const symbolOf = (s) => (typeof s === 'string' && /^[A-Za-z0-9.]{1,16}$/.test(s) ? s : EXAMPLE.token)
const stableOf = (s) => (typeof s === 'string' && /^[A-Za-z]{2,8}$/.test(s) ? s : 'USDC')
const sourceOf = (s) => (Object.hasOwn(VENUES, s) ? s : null)

/** A result that is not `ok`, in the answer's own words: `unknown: aggregator_busy`, `no_route`. */
const notOk = (b) => [code(b && b.result) || 'unknown', code(b && b.reason)].filter(Boolean).join(': ')
const blockOk = (b) => b && Number.isSafeInteger(b.number) && typeof b.hash === 'string' && HASH.test(b.hash)

/**
 * A hash as a chip: keyboard-reachable, its whole value in its name, shown cut in the middle until it is opened
 * (app.js: a click or Enter opens it and copies it). `full` is checked by the caller against HASH or SHA.
 */
function chip (full, label) {
  const head = 8
  return `<button type="button" class="cmp-hash" aria-expanded="false" aria-label="${esc(label)}: ${esc(full)}. Show in full and copy"><span class="cmp-hash-v"><span class="cmp-hash-a">${esc(full.slice(0, head))}</span><span class="cmp-hash-m">${esc(full.slice(head, -6))}</span><span class="cmp-hash-z">${esc(full.slice(-6))}</span></span></button>`
}

const slot = (html) => `<p class="cmp-slot">${html}</p>`
const note = (html) => `<p class="cmp-note">${html}</p>`
const src = (html) => `<p class="cmp-src">${html}</p>`

/** The price ruler: the fill against the issuer's reference, the limit on either side. Its words are the line above it. */
function ruler (premium, limit) {
  const x = Math.min(996, Math.max(4, 500 + (premium / limit) * 400))
  return `<svg class="cmp-ruler" viewBox="0 0 1000 36" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="cmp-out" x="0" y="13" width="1000" height="10"/><rect class="cmp-in" x="100" y="13" width="800" height="10"/><rect class="cmp-tick" x="99" y="8" width="2" height="20"/><rect class="cmp-tick cmp-tick-ref" x="499" y="6" width="2" height="24"/><rect class="cmp-tick" x="899" y="8" width="2" height="20"/><rect class="cmp-mark" x="${(x - 2).toFixed(1)}" y="0" width="4" height="36"/></svg>`
}

/** The size meter: this trade against the largest size probed to fit. Its words are the labels under it. */
function meter (asked, fits, next) {
  const top = Math.max(asked, fits || 0, next || 0) * 1.12
  const at = (v) => Math.min(1000, (v / top) * 1000).toFixed(1)
  return `<svg class="cmp-meter" viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="cmp-track" x="0" y="7" width="1000" height="10"/>${fits ? `<rect class="cmp-fit" x="0" y="7" width="${at(fits)}" height="10"/>` : ''}${next ? `<rect class="cmp-tick" x="${at(next)}" y="3" width="2" height="18"/>` : ''}<rect class="cmp-mark" x="${Math.max(0, at(asked) - 2)}" y="0" width="4" height="24"/></svg>`
}

/** What one answer gives the three layers: everything read once, so the hero, the table and the proof agree. */
function facts (body) {
  const q = body.quote || null, sb = body.sell_back || null, v = body.verdict || {}, lp = v.list_proof || null
  const issuer = (lp && Object.hasOwn(ISSUERS, lp.issuer) && lp.issuer) || CHAIN_ISSUER[body.chain] || 'coinbase'
  const usd = num(body.amount_in?.usd) ?? EXAMPLE.usd
  const quoted = !!q && q.result === 'ok' && num(q.tokens_out) > 0 && num(q.effective_price_usd) > 0
  const sold = !!sb && sb.result === 'ok' && num(sb.usd_back) != null
  return { q, sb, v, lp, usd, quoted, sold, sym: symbolOf(v.symbol), who: ISSUERS[issuer], chainName: CHAIN_NAMES[body.chain] || 'Base' }
}

/** What the round trip leaves you, in plain words, from the dollars in and the dollars back: a loss, a gain or neither. */
export function roundTripWords (paid, back) {
  const cents = Math.round((paid - back) * 100)
  const say = (c) => (c < 100 ? `${c}¢` : money(c / 100))
  if (cents > 0) return `You'd <b>lose ${say(cents)}</b>`
  if (cents < 0) return `You'd <b>get ${say(-cents)} more</b> than you paid`
  if (paid > back) return 'You\'d <b>lose less than 1¢</b>'
  if (back > paid) return 'You\'d <b>get less than 1¢ more</b> than you paid'
  return 'You\'d <b>get back what you paid</b>'
}

/** Above or below the issuer's own price, in plain words; a gap that rounds to nothing is said as such. */
function premiumWords (prem, ref) {
  const r = `<span class="cmp-sub">which is <span class="cmp-num">${esc(money(ref))}</span></span>`
  if (Math.abs(prem) < 0.00005) return `That's <b>about the real share price</b>, ${r}`
  return `That's <b>${esc(pct(Math.abs(prem)))} ${prem > 0 ? 'above' : 'below'}</b> the real share price, ${r}`
}

const step = (lbl, big, cap = '', cls = '') => `<div class="cmp-step${cls}"><p class="cmp-lbl">${lbl}</p>${big}${cap ? `<p class="cmp-cap">${cap}</p>` : ''}</div>`
const bigNum = (x, unit = '') => `<p class="cmp-big cmp-num">${esc(x)}${unit ? `<small> ${esc(unit)}</small>` : ''}</p>`
/** A figure motion.js may count up to: the final value is the text, there from the first paint; the script only
 *  lays aria-hidden digits over it for the count and takes them away again. `key` names it across a fresh answer. */
const rollNum = (key, x, unit = '') => `<p class="cmp-big cmp-num"><span class="cmp-val" data-roll="${key}">${esc(x)}</span>${unit ? `<small> ${esc(unit)}</small>` : ''}</p>`
const bigSay = (words) => `<p class="cmp-big cmp-big-say">${words}</p>`
const ARROW = '<span class="cmp-arrow" aria-hidden="true"></span>'

/** Layer 1: you pay, you get, you sell straight back. Every number is the answer's; a missing one is said in words. */
function heroHtml (body, f, at) {
  const asked = `<p class="cmp-asked"><span class="cmp-q"><span class="cmp-prompt" aria-hidden="true">›</span> ${esc(dollars(EXAMPLE.usd))} of ${esc(EXAMPLE.token)} on Base</span>${body ? `<span class="cmp-live">Live</span><span class="cmp-when">answered <time datetime="${esc(new Date(Date.parse(body.generated_at)).toISOString())}">${esc(at)}</time></span>` : '<span class="cmp-when">no live answer on the page right now</span>'}</p>`
  if (!body) {
    return `<div class="cmp-hero">${asked}<div class="cmp-flow">${step('You pay', bigNum(dollars(EXAMPLE.usd)), '', ' cmp-step-pay')}${ARROW}${step('You get', bigSay('the tokens, quoted live'), 'and how far that is from the real share price', ' cmp-step-get')}${ARROW}${step('Sell straight back', bigSay('the dollars back'), 'and what the round trip would cost you', ' cmp-step-back')}</div></div>`
  }
  const { q, sb, usd, quoted, sold, sym, v, who } = f
  let get
  if (quoted) {
    const p = body.premium || {}
    const prem = num(p.effective_premium), ref = num(p.reference_usd)
    get = step('You get', rollNum('get', amount(q.tokens_out), sym), prem != null && ref != null && ref > 0 ? premiumWords(prem, ref) : 'No real share price to compare it with right now', ' cmp-step-get')
  } else if (body.outcome === 'refused') {
    get = step('You get', bigSay('no quote'), 'the answer refused this trade; why is in the proof below', ' cmp-step-get')
  } else if (v.listed === false) {
    get = step('You get', bigSay(`not on ${esc(who)}&#39;s list`), 'so no quote is given', ' cmp-step-get')
  } else {
    get = step('You get', bigSay('no quote for this size'), 'right now', ' cmp-step-get')
  }
  const back = sold ? step('Sell straight back', rollNum('back', money(sb.usd_back)), roundTripWords(usd, sb.usd_back), ' cmp-step-back') : step('Sell straight back', bigSay('sell-back not available'), quoted ? 'it could not be read for this answer' : '', ' cmp-step-back')
  return `<div class="cmp-hero">${asked}<div class="cmp-flow">${step('You pay', bigNum(Number.isInteger(usd) ? dollars(usd) : money(usd)), '', ' cmp-step-pay')}${ARROW}${get}${ARROW}${back}</div></div>`
}

/** The dash a checker shows where it gives nothing; written as an escape, since the tree holds no dash characters. */
const DASH = '\u2014'
/** Layer 2: seven plain questions, a typical token checker's answer beside ours. */
const QUESTIONS = Object.freeze([
  { key: 'listed', q: 'Is it listed?', mark: '✓', them: 'yes', idle: 'on the issuer’s own list, or not' },
  { key: 'issuer', q: 'Who issues it?', mark: '✓', them: 'named', idle: 'from the issuer list' },
  { key: 'price', q: 'What price would I get?', mark: '~', them: 'sometimes', idle: 'the price for your size' },
  { key: 'size', q: 'Does my size fit?', mark: DASH, them: 'not asked', idle: 'yes or no, and up to what size' },
  { key: 'sell', q: 'Can I sell it back?', mark: DASH, them: 'not given', idle: 'the dollars you’d get back' },
  { key: 'dry', q: 'Can I test the exact trade?', mark: DASH, them: 'not given', idle: null },
  { key: 'proof', q: 'Can I verify it?', mark: DASH, them: 'not given', idle: 'proof on chain' },
])
const MARKS = Object.freeze({ '✓': 'cmp-m-yes', '✗': 'cmp-m-no', '~': 'cmp-m-some', [DASH]: 'cmp-m-none' })
const said = (mark, words) => `${mark ? `<span class="cmp-m ${MARKS[mark]}" aria-hidden="true">${mark === DASH ? '&#8212;' : mark}</span>` : ''}<span class="cmp-w">${words}</span>`
const WALLET = '<span class="cmp-wallet">with a wallet</span>'

function ourAnswers (body, f) {
  const { q, sb, v, lp, usd, quoted, sold, who } = f
  const sim = body.simulation
  const fit = !quoted ? said(DASH, 'no price, so no fit')
    : q.fit === true && q.exit_measured === false ? said('~', 'by the buy alone')
      : q.fit === true ? said('✓', `yes, ${esc(dollars(usd))} fits`)
        : q.fit === false ? said('✗', `no, not at ${esc(dollars(usd))}`)
          : said(DASH, 'not judged here')
  const proofs = (quoted && blockOk(q.block)) || (sold && blockOk(sb.block))
  return {
    listed: v.listed === true ? said('✓', `on ${esc(who)}&#39;s list`) : v.listed === false ? said('✗', `not on ${esc(who)}&#39;s list`) : said(DASH, 'not in this answer'),
    issuer: lp ? said('✓', 'from the issuer list') : said(DASH, 'no issuer list here'),
    price: quoted ? said('✓', `<span class="cmp-num">${esc(money(q.effective_price_usd))}</span> each`) : said(DASH, 'no price for this size'),
    size: fit,
    sell: sold ? said('✓', `<span class="cmp-num">${esc(money(sb.usd_back))}</span> back`) : said(DASH, 'not available'),
    dry: !sim ? WALLET : sim.result === 'would_succeed' ? said('✓', 'it would go through') : code(sim.result) === 'would_revert' || code(sim.result) === 'would_fail' ? said('✗', 'it would fail') : said(DASH, 'not known'),
    proof: proofs ? said('✓', 'proof on chain') : lp && SHA.test(lp.addresses_sha256 || '') ? said('✓', 'the issuer list’s hash') : said(DASH, 'no proof here'),
  }
}

function tableHtml (body, f) {
  const ours = body ? ourAnswers(body, f) : null
  const rows = QUESTIONS.map((r) => {
    const us = ours ? ours[r.key] : r.idle == null ? WALLET : said('', esc(r.idle))
    return `<tr><th scope="row">${esc(r.q)}</th><td class="cmp-them">${said(r.mark, esc(r.them))}</td><td class="cmp-us">${us}</td></tr>`
  }).join('')
  return `<table class="cmp-vs"><caption class="cmp-hide">A typical token checker and Proof of Stock, on the same question</caption><thead><tr><th scope="col" class="cmp-ask">Before you buy</th><th scope="col" class="cmp-them">Typical token checker</th><th scope="col" class="cmp-us">Proof of Stock</th></tr></thead><tbody>${rows}</tbody></table><p class="cmp-take">A checker tells you what the token is. <b>We tell you what your trade will do.</b></p>`
}

/* Layer 3, behind "Show the proof": the instruments, each source and time, each block and hash. */

function priceSec (body, f) {
  const { q, sym, who, usd, quoted, v } = f
  if (!q && body.outcome === 'refused') return `<p class="cmp-lead"><span class="cmp-warn">refused${code(v.reason) ? ': ' + esc(code(v.reason)) : ''}</span>no quote is given.</p>`
  if (!q) return slot(v.listed === false ? `no quote: the token is not on ${esc(who)}&#39;s list.` : 'no quote: the answer stops before the price.')
  if (!quoted) return `<p class="cmp-lead"><span class="cmp-warn">${esc(notOk(q))}</span>no price for this size.</p>`
  const source = sourceOf(q.source)
  const parts = [source ? 'from ' + esc(SOURCES[source]) : 'from a source not named', num(q.age_s) != null ? `quoted ${esc(ageWords(q.age_s).replace(/ ago$/, ''))} before the answer` : 'quoted at a time not given', blockOk(q.block) ? `block <span class="cmp-num">${q.block.number}</span>` : 'this source names no block']
  if (source === 'aerodrome' || source === 'uniswap') parts.push('one pool')
  let html = `<p class="cmp-lead"><span class="cmp-num">${esc(money(usd))}</span> of ${esc(stableOf(body.amount_in?.asset))} → <span class="cmp-num">${esc(amount(q.tokens_out))}</span> ${esc(sym)} at effective <span class="cmp-num">${esc(money(q.effective_price_usd))}</span> each</p>${src(parts.join(' · '))}`
  const p = body.premium || {}, pc = body.premium_check || null
  const prem = num(p.effective_premium), ref = num(p.reference_usd), limit = pc ? num(pc.limit) : null
  if (prem != null && ref != null && limit != null && limit > 0) {
    const lim = `the ${pct(limit)} ${pc.limit_source === 'caller' ? 'limit given' : 'default limit'}`
    const verdict = pc.within === true ? `within ${lim}` : pc.within === false && pc.caution ? `outside ${lim}: a caution, not a block` : pc.within === false ? `outside ${lim}` : `not compared with ${lim}`
    html += `<div class="cmp-instr"><p class="cmp-fill"><b class="cmp-num">${esc(money(q.effective_price_usd))}</b> your fill · <span class="cmp-num">${esc(signed(prem))}</span> over ${esc(who)}&#39;s reference · <span class="${pc.within === true ? 'cmp-ok' : 'cmp-warn'}">${esc(verdict)}</span></p>${ruler(prem, limit)}<p class="cmp-scale"><span class="cmp-num">−${esc(pct(limit))}</span><span><span class="cmp-num">${esc(money(ref))}</span> reference · updated ${esc(ageWords(num(p.reference_age_s)))}</span><span class="cmp-num">+${esc(pct(limit))}</span></p></div>`
  } else {
    html += note(`No premium over ${esc(who)}&#39;s reference is computed${code(p.premium_refused) ? ' (' + esc(code(p.premium_refused)) + ')' : ''}, so there is no ruler.`)
  }
  // The venues asked: the one that is the price first, then every other line the answer carries, as it carries it.
  const cells = []
  if (source) cells.push(`<li class="cmp-v cmp-v-used"><span class="cmp-v-name">${esc(VENUES[source])}</span><span class="cmp-v-val">${esc(amount(q.tokens_out))} ${esc(sym)}</span><span class="cmp-v-why">the price${source === 'kyberswap' ? ' · across venues' : ' · one pool'}</span></li>`)
  for (const k of VENUE_ORDER) {
    const l = body.venues && body.venues[k]
    if (k === source || !l || l.result === undefined) continue
    if (l.result === 'ok' && num(l.tokens_out) > 0) {
      const why = l.fit === false ? `not the price: ${(l.unfit || []).map(code).filter(Boolean).join(', ') || 'unfit'}` : k === 'kyberswap' ? `across venues${l.same_route ? ', the same pool' : ''}` : 'best single pool would give'
      cells.push(`<li class="cmp-v"><span class="cmp-v-name">${esc(VENUES[k])}</span><span class="cmp-v-val">${esc(amount(l.tokens_out))} ${esc(sym)}</span><span class="cmp-v-why">${esc(why)}</span></li>`)
    } else {
      cells.push(`<li class="cmp-v cmp-v-unk"><span class="cmp-v-name">${esc(VENUES[k])}</span><span class="cmp-v-val">${esc(code(l.reason) || code(l.result) || 'unknown')}</span><span class="cmp-v-why">${l.result === 'no_route' ? 'no route for this size' : 'line not read'}</span></li>`)
    }
  }
  if (cells.length) html += `<ul class="cmp-venues" aria-label="Venues asked">${cells.join('')}</ul>`
  return html
}

function sizeSec (body, f) {
  const { q, quoted } = f
  if (!quoted) return slot('no fit to judge without a quote.')
  const fr = q.fit_rule || {}
  const trip = num(fr.min_sell_back_share) != null && fr.min_sell_back_share > 0 && fr.min_sell_back_share <= 1 ? Math.round((1 - fr.min_sell_back_share) * 100) : null
  const moves = num(fr.max_pool_impact) != null && fr.max_pool_impact > 0 ? Math.round(fr.max_pool_impact * 100) : null
  const rule = [trip != null ? `round trip costs at most ${trip}%` : null, moves != null ? `buy at most ${moves}% over the pool's own price` : null].filter(Boolean)
  let html
  if (q.fit === true && q.exit_measured === false) html = '<p class="cmp-lead"><span class="cmp-warn">on the quote alone</span>no sell-back was measured, so the round trip is not known.</p>'
  else if (q.fit === true) html = '<p class="cmp-lead"><span class="cmp-yes">fits</span>Fit for this size: yes</p>'
  else if (q.fit === false) html = `<p class="cmp-lead"><span class="cmp-warn">no</span>${esc((q.unfit || []).map(code).filter(Boolean).join(', ') || 'unfit')}${trip != null && (q.unfit || []).includes('sell_back_low') ? esc(` (the round trip costs more than ${trip}%)`) : ''}</p>`
  else html = slot('whether this size fits is not in this answer.')
  if (rule.length) html += note(esc('Quote rule: ' + rule.join(', ') + '.'))
  const sz = body.sizes
  const asked = sz ? num(sz.requested_usd) : null
  const fits = sz ? num(sz.max_fit_usd) : null
  const bound = sz && sz.max_fit ? sz.max_fit.bound : null
  const next = sz && sz.max_fit ? num(sz.max_fit.next_unfit_usd) : null
  if (!sz || asked == null) return html + note('No size probe in this answer, so the largest size that fits is not shown.')
  const cut = sz.max_fit && sz.max_fit.complete === false ? ' (the probes were cut short)' : ''
  if (bound === 'at_least' && fits != null) return html + `<div class="cmp-instr">${meter(asked, fits, null)}<p class="cmp-scale cmp-scale-2"><span><span class="cmp-num">${esc(dollars(asked))}</span> · this trade</span><span class="cmp-ok">fits up to at least <span class="cmp-num">${esc(dollars(fits))}</span>${esc(cut)}</span></p></div>`
  if (bound === 'between' && fits != null && next != null) return html + `<div class="cmp-instr">${meter(asked, fits, next)}<p class="cmp-scale cmp-scale-2"><span><span class="cmp-num">${esc(dollars(asked))}</span> · this trade</span><span class="cmp-ok">fits up to <span class="cmp-num">${esc(dollars(fits))}</span>; <span class="cmp-num">${esc(dollars(next))}</span> did not${esc(cut)}</span></p></div>`
  if (bound === 'below_smallest') return html + note('Even the smallest size probed did not fit the quote rule.')
  return html + note('The largest size that fits is not known' + esc(cut) + '.')
}

function sellSec (body, f) {
  const { sb, usd } = f
  if (!sb) return slot('no sell-back in this answer.')
  if (!f.sold) return slot(`no sell-back: <b>${esc(notOk(sb))}</b>.`)
  const sellVia = sourceOf(sb.source) ? VENUES[sb.source] : null
  // The best exit with its venue, and the other venue's own exit beside it when the two are more than EXITS_APART of the
  // input apart (09.12: one pool's thin side is shown, and is not taken as the round trip).
  const other = Array.isArray(sb.exits) ? sb.exits.find((x) => x && x.source !== sb.source && sourceOf(x.source) && x.result === 'ok' && num(x.usd_back) != null) : null
  const apart = other && Math.abs(sb.usd_back - other.usd_back) / usd > EXITS_APART ? ` ${VENUES[other.source]} would return ${money(other.usd_back)}.` : ''
  const unread = !other && Array.isArray(sb.exits) ? sb.exits.find((x) => x && x.source !== sb.source && sourceOf(x.source) && x.result === 'unknown') : null
  const cost = num(sb.round_trip_cost) != null ? `<span class="cmp-cost">Round trip costs <span class="cmp-num">${esc(pct(sb.round_trip_cost))}</span>.</span>` : 'The round trip&#39;s cost is not in this answer.'
  return `<p class="cmp-lead">Sell-back now${sellVia ? ' via ' + esc(sellVia) : ''} returns <span class="cmp-num">${esc(money(sb.usd_back))}</span></p>` +
    note(`${cost}${esc(apart)}${unread ? esc(` ${VENUES[unread.source]}'s exit not read.`) : ''} Sell-back read ${blockOk(sb.block) ? `at block <span class="cmp-num">${sb.block.number}</span>` : 'from a source that names no block'}.`)
}

function drySec (body) {
  const sim = body.simulation
  if (!sim) return slot('<b>not in this example</b>: it gives no wallet address. With one, the very swap is run on the chain&#39;s node, unsigned.')
  return `<p class="cmp-lead"><span class="${sim.result === 'would_succeed' ? 'cmp-yes' : 'cmp-warn'}">${esc(code(sim.result) || 'unknown')}</span>${code(sim.reason) ? esc(code(sim.reason)) : ''}${Number.isSafeInteger(sim.head_block) ? ` at block <span class="cmp-num">${sim.head_block}</span>` : ''}</p>`
}

function proofSec (body, f, at) {
  const { q, sb, lp, quoted, sold, who } = f
  const items = []
  const blockItem = (what, b) => (blockOk(b)
    ? `<li><span class="cmp-k">${esc(what)} · block <span class="cmp-num">${b.number}</span></span><span>${chip(b.hash, `${what}, block ${b.number}, hash`)}</span></li>`
    : `<li><span class="cmp-k">${esc(what)}</span><span class="cmp-src">this source names no block</span></li>`)
  if (quoted) items.push(blockItem('buy quote', q.block))
  if (sold) items.push(blockItem('sell-back', sb.block))
  if (lp) {
    const read = when(lp.read_at)
    const k = `issuer list · ${esc(who)} · read ${read ? `<span class="cmp-num">${esc(read)}</span>` : 'at a time not given'}${lp.stale ? ' (the last good copy)' : ''}`
    items.push(SHA.test(lp.addresses_sha256 || '')
      ? `<li><span class="cmp-k">${k} · sha256</span><span>${chip(lp.addresses_sha256, 'issuer list, sha256 of its sorted addresses')}</span></li>`
      : `<li><span class="cmp-k">${k}</span><span class="cmp-src">no hash given</span></li>`)
  } else items.push('<li><span class="cmp-k">issuer list</span><span class="cmp-src">its proof is not in this answer</span></li>')
  let html = `<ul class="cmp-proof">${items.join('')}</ul>`
  if (lp && typeof lp.reproduce === 'string' && lp.reproduce) html += `<p class="cmp-note">Compute that hash from the issuer yourself:</p><pre class="dry-cmd">${esc(lp.reproduce)}</pre>`
  else if (lp && typeof lp.reproduce_unavailable === 'string' && lp.reproduce_unavailable) html += note(`No one-line command for this list: ${esc(lp.reproduce_unavailable)}.`)
  return html + src(`answered ${esc(at)} by our own server, about every ${EXAMPLE_TTL_MS / 60e3} minutes · no wallet given, so quotes and no dry run`)
}

const SECTIONS = Object.freeze([
  { key: 'price', h: 'Price', idle: 'Tokens out and the price for this size, from the source that quoted it, against the issuer’s reference and the limit, on each venue asked.' },
  { key: 'size', h: 'Your size', idle: 'Whether this size fits the quote rule, and the largest size probed that does.' },
  { key: 'sell', h: 'Sell-back', idle: 'The dollars back if sold right away, from which venue, and what the round trip costs.' },
  { key: 'dry', h: 'Dry run', idle: 'With a wallet address, the very swap run on the chain’s node, unsigned.' },
  { key: 'proof', h: 'Proof', idle: 'Each quote’s block by number and hash, and the issuer list’s hash with the command that computes it again.' },
])

/**
 * The landing's side-by-side (prototype v2 of 16.12): three layers. A hero with what you pay, what you get and what
 * selling straight back returns; a table of seven plain questions, a typical token checker's answer beside ours; and,
 * collapsed behind "Show the proof", the instruments with every source, time, block and hash. With no answer it names
 * what an answer carries and holds no figure but the question's size; with one, every number is that answer's, and a
 * field it lacks is said, never shown as a zero or a tick. Pure: the same body gives the same block.
 * @param {object|null} body  a simulate_buy answer, or null for the block the page carries without one
 */
export function ledgerHtml (body) {
  const at = body ? when(body.generated_at) : null
  const f = body ? facts(body) : null
  const secs = { price: () => priceSec(body, f), size: () => sizeSec(body, f), sell: () => sellSec(body, f), dry: () => drySec(body), proof: () => proofSec(body, f, at) }
  const proof = SECTIONS.map((s) => `<section class="cmp-sec"><h4>${esc(s.h)}</h4><div>${body ? secs[s.key]() : `<p class="cmp-idle-say">${esc(s.idle)}</p>`}</div></section>`).join('')
  return `<!--cmp-live--><div class="cmp-sim" id="dry-live">${heroHtml(body, f, at)}${tableHtml(body, f)}<details class="cmp-more"><summary>Show the proof</summary>${proof}</details><p class="cmp-fine">Facts with their time and source, not advice.</p></div><!--/cmp-live-->`
}

/**
 * The block for one simulate_buy answer, or null when the body is not one: it must carry its lead sentence and the
 * time it was answered.
 * @param {object} body  the answer of /api/simulate
 */
export function exampleHtml (body) {
  if (!body || typeof body !== 'object' || typeof body.summary !== 'string' || !body.summary) return null
  if (!when(body.generated_at)) return null
  return ledgerHtml(body)
}

/** Write the held answer into the side-by-side's right column; without one the page keeps its plain list of fields. */
export function withExample (html, cardHtml) {
  if (!cardHtml) return html
  return String(html).replace(EXAMPLE_SLOT, () => cardHtml)
}

/**
 * The side-by-side alone on a 1200×675 page, for a picture: the landing's own block, cut from the landing's markup, with
 * the held answer if there is one. Null when the landing has no such block.
 * @param {string} landingHtml
 * @param {{ css: string, tagline: string, host: string, liveHtml: string|null }} o
 */
export function cardPage (landingHtml, { css, tagline, host, liveHtml }) {
  const m = String(landingHtml).match(COMPARE)
  if (!m) return null
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta name="viewport" content="width=1200">
<title>Identity check or trade simulation · Proof of Stock</title>
<link rel="stylesheet" href="${esc(css)}">
</head>
<body class="card-page">
<main class="shot"><p class="shot-brand">Proof of Stock</p><h1 class="shot-line">${esc(tagline)}</h1>${withExample(m[1], liveHtml)}<p class="shot-foot">${esc(host)} · read-only · nothing here trades or signs · not advice</p></main>
</body>
</html>
`
}

/**
 * The held example. `html()` answers at once with the card held, or null; when the held one is due and nothing is in
 * flight it starts one ask and does not wait for it.
 * @param {object} o
 * @param {() => Promise<{status:number, body:object}>} o.run  asks the simulator (apps/stocks-web.mjs)
 * @param {() => number} o.now
 * @param {(line:string) => void} [o.log]
 * @param {boolean|(() => boolean)} [o.enabled]  off unless true: a server built for a test or a script asks no one
 */
export function createExample ({ run, now, log = () => {}, enabled = false }) {
  const on = () => (typeof enabled === 'function' ? enabled() : enabled) === true
  let held = { at: -Infinity, html: null }, asked = -Infinity, flying = null
  function refresh () {
    asked = now()
    flying = Promise.resolve().then(run).then((r) => {
      const html = r && r.status === 200 ? exampleHtml(r.body) : null
      if (html) held = { at: now(), html }
      else log(`[example] no answer to show (status ${r ? r.status : 'none'})`)
    }).catch((e) => { log(`[example] ${e && e.message}`) }).finally(() => { flying = null })
  }
  return {
    html () {
      if (!on()) return null
      if (!flying && now() - asked >= EXAMPLE_TTL_MS) refresh()
      return now() - held.at < EXAMPLE_MAX_AGE_MS ? held.html : null
    },
    /** The card held, if it is still fresh; never starts an ask (the picture page shows what the landing shows). */
    held: () => (on() && now() - held.at < EXAMPLE_MAX_AGE_MS ? held.html : null),
    /** For tests and for stop(): the ask in flight, if any. */
    settled: () => flying || Promise.resolve(),
  }
}
