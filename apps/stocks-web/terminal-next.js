// @ts-check
// apps/stocks-web/terminal-next.js: the new terminal's screen (apps/stocks-terminal-next-page.ts writes its frame).
//
//   open()       a token by its chain and address: asks once, draws two verdicts, the amount, the scale, the facts
//   gaps()       the tokens furthest from their issuer's price (api/overview), the view the page starts with
//   suggest()    the search under the line: api/find for issuers' tokens and look-alikes, every issuer named
//   run()        the words the line takes beside a search: now, impostors, help, a chain; the arrows bring back the last ones
//   agent()      the same answer as an agent gets it, with the request that asks for it; nothing is asked again
//
// ⚠ EVERY VALUE GOES IN AS TEXT (terminal-next-dom.js): a look-alike's name is its creator's.
// ⚠ IT SIGNS, CONNECTS AND BUYS NOTHING. The swap buttons are plain links to the exchanges' own pages, built by the same
//   module the rest of the site uses (apps/stocks-wallet-links.mjs), for the issuer's own token only, and none without a
//   quote. "Swap on" and blue is the quoted exchange alone, under an allow that holds now; any other is "Open".
// ⚠ A REDRAW NEVER TOUCHES WHAT SOMEONE IS TYPING IN (put, below): the amount field stays in the page and is written to only
//   once it has lost the focus.
// What the words say and when to ask are apart, without a page: terminal-next-model.js and terminal-next-ask.js;
// "All fields" is terminal-next-more.js, and the way an element is made is terminal-next-dom.js.

import * as M from './terminal-next-model.js'
import { createAsk, TYPING_MS } from './terminal-next-ask.js'
import { h, icon, put, copyButton } from './terminal-next-dom.js'
import { allFields } from './terminal-next-more.js'

/** @typedef {import('./terminal-next-model.js').Answer} Answer */
/** @typedef {import('./terminal-next-model.js').Identity} Identity */
/** @typedef {import('./terminal-next-ask.js').View} View */
/** @typedef {import('./terminal-next-ask.js').Kept} Kept */
/** @typedef {{ chain: string, token: string, symbol: string|null, name: string|null, tone: 'good'|'wait'|'bad'|'plain'|'none' }} Token */

/** @type {import('./terminal-next-model.js').Words & { links: string }} */
const W = JSON.parse(document.getElementById('tn-data')?.textContent || '{}')
/** @type {typeof import('../stocks-wallet-links.mjs')} */
const { walletLinks, ROBINHOOD_NO_LINK } = await import(new URL(W.links, document.baseURI).href)

/** @param {string} id @returns {any} */
const $ = (id) => document.getElementById(id)
/** The home page's section around the terminal; null on the preview page. */
const landing = document.getElementById('terminal')
/** The longest a linked page is held at the terminal while what is above it grows. */
const HOLD_MS = 6000
/** What was done, as a kind, for our own counter (beacon.js; the server keeps only known kinds). Never the text. @param {string} x @param {string} v */
const act = (x, v) => { document.dispatchEvent(new CustomEvent('pos:act', { detail: { x, v } })) }

// ---------- state: this tab only, stored nowhere ----------
let chain = 'base'
let who = 'human'
/** What stands where a token does while none is open. @type {'gaps'|'impostors'|'help'} */
let place = 'gaps'
/** @type {Token|null} */
let now = null
/** @type {Token[]} */
const tabs = []
let usd = 100
/** @type {View|null} */
let view = null
/** @type {any} */
let expiry = null
/** The first verdict by /verify, for a token whose check was refused before any answer came. @type {{ key: string, id: Identity|null }|null} */
let first = null
/** "All fields" of the open token: one element for as long as it is open, so a redraw neither closes it nor reads it again. @type {{ key: string, el: HTMLElement }|null} */
let more = null
/** @param {string} c @param {string} a */
function moreOf (c, a) {
  const key = c + a
  if (more?.key !== key) more = { key, el: allFields({ chain: c, token: a }, { labels: Object.fromEntries(Object.entries(W.chains).map(([k, v]) => [k, v.label])), look, open: (t) => open(t, true), linkTo }) }
  return more.el
}
/** A chain of ours, whatever an address bar or an answer calls one. @param {unknown} c @returns {c is string} */
const known = (c) => M.own(W.chains, c) !== undefined
/** @param {string} c */
const chainLabel = (c) => M.own(W.chains, c)?.label ?? c
/** @param {Token} t */
const labelOf = (t) => t.symbol ?? M.short(t.token)
/** @param {Token} a @param {{ chain: string, token: string }} b */
const same = (a, b) => a.chain === b.chain && a.token === b.token

// ---------- asking ----------
/** @type {Map<string, { at: number, wall: number, p: Promise<any> }>} */
const looked = new Map()
/** One read of the site's own API, kept a minute by both clocks. A failure is never kept. @param {string} path @returns {Promise<any>} */
function look (path) {
  const k = looked.get(path)
  if (k && performance.now() - k.at < 60e3 && Math.abs(Date.now() - k.wall) < 60e3) return k.p
  const p = fetch(path, { headers: { accept: 'application/json' } }).then(async (r) => {
    const b = await r.json().catch(() => null)
    if (!r.ok || !b) throw new Error(r.status === 429 || r.status === 402 ? 'Too many requests in a minute. Wait a minute and try again.' : 'The server could not answer right now. Try again in a minute.')
    return b
  }, () => { throw new Error('Could not reach the server. Check your connection and try again.') })
  looked.set(path, { at: performance.now(), wall: Date.now(), p })
  p.catch(() => looked.delete(path))
  while (looked.size > 40) looked.delete(/** @type {string} */ (looked.keys().next().value))
  return p
}
const ask = createAsk({
  request: async (q) => {
    const r = await fetch(`api/terminal_check?chain=${encodeURIComponent(q.chain)}&token=${encodeURIComponent(q.token)}&usd=${q.usd}`, { headers: { accept: 'application/json' }, cache: 'no-store' })
    const body = await r.json().catch(() => null), wait = Number(r.headers.get('retry-after'))
    return { status: r.status, body: r.ok || !(wait > 0) ? body : { retry_after_s: wait, ...body } }
  },
  show: (v) => { view = v; learn(v); if (v.state === 'trouble' && !v.answer) void whose(); draw() },
  now: () => performance.now(), wall: () => Date.now(), later: (f, ms) => setTimeout(f, ms), cancel: (t) => clearTimeout(t),
})
/** Whether an answer's time has run out, by either clock. @param {Kept} k */
const over = (k) => ask.left(k) <= 0
/** Whether the answer on the screen is the one asked for, holds now, and nothing is on its way or refused. @param {View} v @param {Kept} k */
const live = (v, k) => v.state === 'answered' && !over(k)
/** The first verdict alone, by the free /verify: whose token it is does not have to wait for a place in the amount's limit. */
async function whose () {
  if (!now) return
  const t = now, key = t.chain + t.token
  if (first?.key === key && first.id) return
  first = { key, id: null }
  const r = await fetch(`verify?chain=${t.chain}&address=${t.token}`, { headers: { accept: 'application/json' } }).then(async (x) => ({ status: x.status, body: await x.json().catch(() => null) }), () => ({ status: 0, body: null }))
  const id = M.identityOfVerify(r, t, W)
  if (!id || first?.key !== key) return
  first.id = id; t.tone = id.tone
  if (id.symbol) t.symbol = id.symbol
  if (r.body?.name && !t.name) t.name = cleanName(r.body.name)
  if (now === t) draw()
}
/** What an answer tells about its token, kept on the tab. @param {View} v */
function learn (v) {
  if (!v.answer || !now) return
  const a = /** @type {Answer} */ (v.answer.body), id = M.identityOf(a, W, now)
  now.tone = id.tone
  if (id.symbol) now.symbol = id.symbol
}

// ---------- the answer for a person ----------
/** @param {string} ic @param {string} tone @param {string} title @param {string} text */
const verdict = (ic, tone, title, text) => h('div', { class: 'tn-vd tn-b-' + tone }, icon(ic, tone), h('div', null, h('h2', { class: 'tn-h' }, title), h('p', { class: 'tn-sub' }, text)))
/** @param {string} what @param {Node|string} text */
const checking = (what, text) => h('div', { class: 'tn-vd tn-b-plain', 'aria-busy': 'true' }, icon('wait', 'plain'), h('div', null, h('h2', { class: 'tn-h' }, `Checking ${what}\u2026`), typeof text === 'string' ? h('p', { class: 'tn-sub' }, text) : text))
// ---------- the room of an answer on its way ----------
// ⚠ NOTHING OF ANOTHER QUESTION IS READ WHILE ONE IS ASKED. A placeholder (.tn-ph, terminal-next.css) is `visibility:hidden`
//   with a bar over it: it takes the room, and its words are neither seen, read out, focused nor clicked.
/** The second verdict of a check on its way: its words, then, after a while, that it is slow, with a way to ask again. @param {View} v @param {string} what @param {Node|string} text */
const pending = (v, what, text) => checking(what, v.slow ? h('p', { class: 'tn-sub' }, 'No answer after 6 seconds. ', h('button', { type: 'button', class: 'tn-link', 'data-k': 'slow', onclick: () => refresh(true) }, 'Try again')) : text)
/** One placeholder as wide as a share of its place. @param {string} tag @param {string} [cls] */
const blank = (tag, cls = '') => h(tag, { class: ('tn-ph ' + cls).trim(), 'aria-hidden': 'true' }, '\u00a0')
/** The cards with the amount field in them: the field stays where it is, whatever stands around it. @param {(Node|null)[]} under @param {Node} [beside] */
function amountCard (under, beside) {
  put(pay, [field.el, ...under])
  put(two, [pay, beside ?? null])
  return two
}
/** A refused amount: whose token it is, and the field to name another. @param {View} v @param {Identity} id @param {Token} t */
function refusedCard (v, id, t) {
  const card = firstCard(v, id, t)
  card.splice(1, 0, amountCard([]))
  return card
}
/** An answer's shape with nothing in it, for a token or words whose answer is not here yet. @param {View|null} v @param {string} what @param {string} text */
const skeleton = (v, what, text) => [
  h('div', { class: 'tn-vs' }, v ? pending(v, what, text) : checking(what, text), h('div', { class: 'tn-vd tn-b-plain', 'aria-hidden': 'true' }, blank('p', 'tn-ph-w'))),
  amountCard([blank('div', 'tn-ph-big'), blank('div', 'tn-ph-big')], h('div', { class: 'tn-card tn-facts', 'aria-hidden': 'true' }, [0, 1, 2, 3, 4].map(() => blank('p')))),
  blank('div', 'tn-ph-big'), blank('div', 'tn-ph-big'),
]
const PRICE_READS = 'A live quote, the pool and the issuer\'s price'
/** @param {string} href @param {string} text @param {string} [cls] @param {string} [key] its name while its words change */
const out = (href, text, cls = '', key = text) => h('a', { 'data-k': key, class: ('tn-btn ' + cls).trim(), href, target: '_blank', rel: 'noopener noreferrer nofollow' }, text, h('span', { class: 'i i-ext', 'aria-hidden': 'true' }))
/** @param {string} c @param {string} a */
const linkTo = (c, a) => new URL(`./?chain=${c}&address=${a}`, document.baseURI).href
/** The full address in the text, and beside it the two copies. @param {string} c @param {string} a */
const addressRow = (c, a) => h('div', { class: 'tn-addr' }, h('span', { class: 'tn-k' }, 'Contract'), h('code', { class: 'tn-mono' }, a),
  h('span', { class: 'tn-addr-b' }, copyButton(a, 'Copy address', { 'aria-label': 'Copy address ' + a }), copyButton(linkTo(c, a), 'Copy link', { 'aria-label': 'Copy the link to this result' })))
/** @param {string} c @param {string} a */
const outside = (c, a) => [out(W.chains[c].token + a, 'Chart'), W.chains[c].explorer ? out(W.chains[c].explorer + a, 'Contract') : null]

/** "Try again", which waits for as long as the refusal said. @param {View} v */
function retry (v) {
  const b = h('button', { type: 'button', class: 'tn-btn', onclick: () => refresh() }, 'Try again'), left = v.trouble ? ask.waitLeft(v.trouble) : 0
  if (left > 0) { b.setAttribute('disabled', ''); setTimeout(() => b.removeAttribute('disabled'), left) }
  return b
}
/** @param {NonNullable<View['trouble']>} t */
const whenAgain = (t) => (t.waitMs != null ? `Try again after ${M.clock(t.from.wall + t.waitMs, Date.now())}.` : 'Try again in a minute.')
/** What went wrong, as a sentence. @param {NonNullable<View['trouble']>} t */
const said = (t) => (t.limited ? t.message : t.message + '.')
/** The part above the cards that says an answer is not the one asked for. @param {View} v */
function banner (v) {
  if (v.state !== 'trouble' || !v.trouble) return null
  const t = v.trouble, a = v.answer
  return h('div', { class: 'tn-note tn-b-wait', role: 'status' }, h('p', null, h('b', null, said(t)), ' ',
    a ? `This is the answer for ${M.amount(a.q.usd)} from ${M.clock(a.at, Date.now())}. ` : '', t.limited ? '' : whenAgain(t)), retry(v))
}

/** The amount field, kept as one element and never written to while someone is in it. */
const field = (() => {
  const input = /** @type {HTMLInputElement} */ (h('input', { id: 'tn-usd', class: 'tn-usd', inputmode: 'decimal', autocomplete: 'off', maxlength: 24, 'aria-describedby': 'tn-usd-e' }))
  const err = h('p', { class: 'tn-err', id: 'tn-usd-e', role: 'alert' })
  const chips = [100, 1000, 10000].map((n) => h('button', { type: 'button', class: 'tn-chip', 'data-usd': n, 'aria-label': 'Pay ' + M.amount(n) }, n < 1000 ? '$' + n : '$' + n / 1000 + 'K'))
  const read = () => M.parseAmount(input.value, W)
  const say = (/** @type {string} */ why) => { err.textContent = why; input.setAttribute('aria-invalid', String(why !== '')) }
  const paint = () => { for (const c of chips) c.setAttribute('aria-pressed', String(Number(c.dataset.usd) === usd)) }
  const write = (/** @type {number} */ n) => { input.value = M.amount(n).slice(1); say('') }
  /** The amount in the field, asked after `wait` ms; 0 is Enter or a button, which asks again where the answer is over or was refused. @param {number} wait */
  const take = (wait) => {
    const p = read()
    say('error' in p ? p.error : '')
    if (!now) return
    // What cannot be read as an amount asks nothing, and takes back what was not sent yet: the last answer stands, under its own amount.
    // The answer is drawn again either way: its links to the exchanges stand only while the field holds its amount.
    if ('error' in p) { ask.hold(); if (view?.q) usd = view.q.usd; paint(); return draw() }
    if (p.usd === usd && wait) return draw()
    usd = p.usd; paint()
    ask.ask({ chain: now.chain, token: now.token, usd }, { wait })
  }
  input.addEventListener('input', () => take(TYPING_MS))
  // Its own commas go when someone comes in: a digit deleted from "1,600" would leave "1,60". The caret and the selection stay.
  input.addEventListener('focus', () => {
    if ('error' in read()) return
    const all = input.value, bare = (/** @type {number|null} */ to) => all.slice(0, to ?? 0).replaceAll(',', '').length
    if (!all.includes(',')) return
    const from = bare(input.selectionStart), to = bare(input.selectionEnd)
    input.value = all.replaceAll(',', ''); input.setSelectionRange(from, to)
  })
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); take(0) } })
  input.addEventListener('blur', () => { const p = read(); if (!('error' in p)) write(p.usd) })
  for (const c of chips) c.addEventListener('click', () => { write(Number(c.dataset.usd)); take(0) })
  const el = h('div', { class: 'tn-pay' }, h('label', { for: 'tn-usd' }, 'You pay'), h('span', { class: 'tn-amt' }, '$', input), h('span', { class: 'tn-chips' }, chips), err)
  write(usd); paint()
  return {
    el,
    /** The amount the field holds now, or null when it is none. */
    amount: () => { const p = read(); return 'error' in p ? null : p.usd },
    reset: () => { if (document.activeElement !== input) write(usd); paint() },
  }
})()
/** The cards the field stands in: kept with it, so that a redraw moves neither. */
const pay = h('div', { class: 'tn-card' }, field.el), two = h('div', { class: 'tn-two' }, pay)

/** The scale: the issuer's price in the middle, the price for this amount as the point, the rule's limit at both ends. @param {ReturnType<typeof M.quoteOf>} q @param {string} own */
function gauge (q, own) {
  if (q.reference == null || q.limit == null) return null
  const theirs = `${own}'s${q.held ? ' last' : ''}`
  const end = (q.limit * 100).toFixed(q.limit * 100 % 1 ? 1 : 0) + '%'
  const g = h('div', { class: 'tn-gauge', role: 'img', 'aria-label': q.at == null || q.price == null ? `${theirs} price is ${M.usd(q.reference)}` : `Your price ${M.usd(q.price)} against ${theirs} ${M.usd(q.reference)}: ${M.pct(q.gap ?? 0)}. The scale ends at ${end} either way` },
    h('span', { class: 'tn-track' }), h('span', { class: 'tn-mid' }), h('span', { class: 'tn-end' }, '\u2212' + end), h('span', { class: 'tn-ref' }, `${theirs} ${M.usd(q.reference)}`), h('span', { class: 'tn-end tn-right' }, '+' + end))
  if (q.at != null && q.price != null) {
    const pin = h('span', { class: 'tn-pin' }), lab = h('span', { class: 'tn-your' + (q.at > 56 ? ' tn-left' : '') }, 'your price ', h('b', null, M.usd(q.price)))
    pin.style.left = q.at + '%'
    if (q.at > 56) lab.style.right = 100 - q.at + '%'; else lab.style.left = q.at + '%'
    g.append(lab, pin)
  }
  return g
}

/** " for $100" where the field holds another amount than the answer, or none: what is said then says for which. @param {Kept} k */
const forWhich = (k) => (field.amount() === k.q.usd ? '' : ` for ${M.amount(k.q.usd)}`)
/** When the answer came, and until when its quote holds, or that it has run out. @param {View} v @param {Kept} k */
function asOf (v, k) {
  const old = over(k), quoted = Boolean(k.body.quote), at = M.clock(k.at, Date.now())
  return h('p', { class: 'tn-asof', 'aria-live': 'off' }, `Checked ${at}.` + (!quoted ? '' : old ? ' The quote has run out since.' : ` The quote holds until ${M.clock(k.sent.wall + k.life, Date.now())}.`),
    // Beside a refusal its own button asks again, for the amount that was refused.
    old && v.state === 'answered' ? h('button', { type: 'button', class: 'tn-link', onclick: () => refresh() }, 'Check again') : null)
}
/**
 * The links to the exchanges: none without a quote for the amount in the field now (another one typed, asked or refused
 * has none yet), none on a deny. Blue and "Swap on" for the exchange that was quoted,
 * under an allow that holds now; every other one is a plain "Open".
 * @param {View} v @param {Kept} k
 */
function swaps (v, k) {
  const a = /** @type {Answer} */ (k.body)
  if (v.state === 'asking') return swapRoom(k)
  if (v.state !== 'answered' || field.amount() !== k.q.usd) return []
  if (!a.quote || a.decision === 'deny') return []
  const good = a.decision === 'allow' && live(v, k), quoted = a.quote.source
  return walletLinks({ chain: a.chain, address: a.token.toLowerCase(), listed: true }).map((s) => ({ ...s, on: s.venue.toLowerCase() === quoted }))
    .sort((x, y) => Number(y.on) - Number(x.on) || x.venue.localeCompare(y.venue))
    .map((s) => out(s.href, `${good && s.on ? 'Swap on' : 'Open'} ${s.venue}`, good && s.on ? 'tn-main-b' : '', s.venue))
}

/** The room of the last answer's swap links, with no link in it. @param {Kept} k */
function swapRoom (k) {
  const a = /** @type {Answer} */ (k.body)
  if (a.decision === 'deny' || !a.quote) return []
  return walletLinks({ chain: a.chain, address: a.token.toLowerCase(), listed: true }).map((s) => h('span', { class: 'tn-btn tn-ph', 'aria-hidden': 'true' }, `Open ${s.venue}`))
}
/** @param {View} v @param {Kept} k @param {Identity} id */
function realCard (v, k, id) {
  const a = /** @type {Answer} */ (k.body), own = W.chains[a.chain].issuer, asking = v.state === 'asking', of = forWhich(k), p = M.priceOf(a, W, id, Date.now(), over(k))
  const ph = asking ? ' tn-ph' : ''
  // While another amount is asked the card keeps its shape: what the amount changes stands as a placeholder.
  const right = asking ? pending(v, M.amount(usd), h('p', { class: 'tn-sub tn-ph' }, p ? p.text : PRICE_READS))
    : p == null ? null : verdictOf(a, calm(v, of && !`${p.title} ${p.text}`.includes(M.amount(a.usd)) ? { ...p, text: `For ${M.amount(a.usd)}: ${p.text}` } : p))
  const q = M.quoteOf(a, W)
  // The amount is always named: the field may hold another one by now.
  const got = h('div', { class: 'tn-get' }, `For ${M.amount(asking ? usd : a.usd)} you get `, h('strong', { class: ph.trim() }, q.out == null ? 'no quote' : `${M.tokens(q.out)} ${a.symbol ?? ''}`), h('em', { class: ph.trim() }, q.words))
  const rows = M.unreadRows(a, W, p)
  const scale = gauge(q, own)
  scale?.classList.toggle('tn-ph', asking)
  put(pay, [field.el, got, scale])
  put(two, [pay, h('div', { class: 'tn-card tn-facts' }, h('dl', null, M.factsOf(a).map((f) => h('div', null, h('dt', null, f.k + (!asking && f.k === 'Least you get' ? of : '')), h('dd', { class: 'tn-c-' + f.tone + ph }, f.v)))))])
  return [
    h('div', { class: 'tn-vs' }, verdict('real', 'good', id.title, id.text), right),
    two,
    unknownMultiplier(a),
    h('div', { class: 'tn-act' }, swaps(v, k), outside(a.chain, a.token), sharePage(a.symbol, own)),
    addressRow(a.chain, a.token),
    rows.length ? h('details', { class: 'tn-more tn-not' }, h('summary', null, h('span', { class: 'i i-chev', 'aria-hidden': 'true' }), 'Also not confirmed' + (asking ? '' : of)), h('ul', { class: 'tn-unread' + ph }, rows.map((r) => h('li', null, h('b', null, r.what), h('span', null, r.clears))))) : null,
    moreOf(a.chain, a.token),
    asking ? h('p', { class: 'tn-asof tn-ph', 'aria-hidden': 'true' }, `Checked ${M.clock(k.at, Date.now())}.`) : asOf(v, k),
    fine(a.chain),
  ]
}
/** While a check is refused, an earlier answer is never drawn as passed. @param {View} v @param {import('./terminal-next-model.js').Verdict} p @returns {import('./terminal-next-model.js').Verdict} */
const calm = (v, p) => (v.state === 'trouble' && p.tone === 'good' ? { ...p, tone: 'wait' } : p)
/** The safety line where the issuer gave no multiplier. @param {Answer} a */
const unknownMultiplier = (a) => (M.multiplierUnknown(a) ? h('p', { class: 'tn-note tn-b-wait' }, M.MULTIPLIER_UNKNOWN) : null)
/** The share's own page, for the issuer's token. @param {string|null|undefined} symbol @param {string} issuer */
function sharePage (symbol, issuer) {
  const t = M.tickerOf(symbol, issuer)
  return t ? h('a', { class: 'tn-btn', href: 'token/' + encodeURIComponent(t) }, `Every issuer version of ${t}`) : null
}
/** The second verdict: its mark is what clears it, waiting or asking. @param {Answer} a @param {import('./terminal-next-model.js').Verdict} p */
const verdictOf = (a, p) => verdict(p.tone === 'good' ? 'pass' : p.tone === 'bad' ? 'no' : a.decision === 'allow' || (a.unchecked_detail ?? []).some((x) => x.clears === 'market_open' || x.clears === 'retry') ? 'wait' : 'ask', p.tone, p.title, p.text)
/** @param {string} c */
const fine = (c) => h('p', { class: 'tn-fine' }, `Real means the contract is ${W.chains[c].issuer}'s, not that the price is fair or that it is safe to buy. ` + (c === 'base' ? 'Only outside the US. Keep your wallet on Base. ' : ROBINHOOD_NO_LINK + ' ') + 'Not advice.')
/** The first verdict where the check for the amount was refused: whose token it is, and that the price has to wait. @param {View} v @param {Identity} id @param {Token} t */
function firstCard (v, id, t) {
  const tr = v.trouble
  if (id.kind === 'imitates') return fakeCard(v, t, null, id)
  return [
    h('div', { class: 'tn-vs' }, verdict(id.kind === 'real' ? 'real' : id.kind === 'contradicted' ? 'no' : 'ask', id.tone, id.title, id.text),
      tr ? verdict('wait', 'wait', `The price for ${M.amount(usd)} has to wait`, tr.limited ? said(tr) : `${said(tr)} ${whenAgain(tr)}`) : pending(v, M.amount(usd), PRICE_READS)),
    h('div', { class: 'tn-act' }, tr ? retry(v) : null, outside(t.chain, t.token), id.kind === 'real' ? sharePage(t.symbol, W.chains[t.chain].issuer) : null),
    addressRow(t.chain, t.token),
    moreOf(t.chain, t.token),
    id.kind === 'real' ? fine(t.chain) : null,
  ]
}

/** Two addresses under each other, the start they share dimmed. @param {string} x @param {string} other @param {string} cls */
function address (x, other, cls) {
  const n = M.sameStart(x, other)
  return h('code', { class: 'tn-mono ' + cls }, n > 4 ? [h('span', { class: 'tn-same' }, x.slice(0, n)), x.slice(n)] : x)
}
/** A link to a look-alike's page opens only after it was said what it is. @param {string} href @param {string} label @param {string} copies */
function guarded (href, label, copies) {
  const box = h('span', { class: 'tn-guarded' })
  const first = () => h('button', { type: 'button', class: 'tn-btn', onclick: () => { box.replaceChildren(out(href, `Not ${copies}: open it anyway`, 'tn-bad-b'), h('button', { type: 'button', class: 'tn-btn', onclick: () => box.replaceChildren(first()) }, 'Cancel')) } }, label)
  box.append(first())
  return box
}
/** @param {View} v @param {Token} t @param {Kept|null} k @param {Identity} id */
function fakeCard (v, t, k, id) {
  const a = t, copies = id.copies || 'a listed token', own = W.chains[a.chain].issuer, real = id.realAddress
  const says = h('ul', { class: 'tn-ev' }, h('li', null, `Not on ${own}'s official list`))
  // The other two facts are the passport's: asked for a look-alike alone, once, and each shown only if it is there.
  look(`api/passport?chain=${a.chain}&address=${a.token}&series=1`).then((p) => {
    const f = p.issuer_factory
    if (f && f.applies !== false && f.created === false) says.append(h('li', null, `${own} never created it`, h('span', { class: 'tn-dim' }, ` (checked on the blockchain to block ${Number(f.checked_to_block).toLocaleString('en-US')})`)))
    if (p.impostor_listing?.first_seen_at) says.append(h('li', null, `On our look-alike list since ${M.day(String(p.impostor_listing.first_seen_at))}`))
    const s = p.identity?.symbol
    if (typeof s === 'string' && s) { calls.textContent = ` \u00b7 calls itself ${s.slice(0, 24)}`; if (!t.symbol) { t.symbol = s.slice(0, 16); drawTabs() } }
  }).catch(() => {})
  const calls = h('span')
  const start = real ? M.sameStart(real, a.token) : 0
  return [
    h('div', { class: 'tn-head' }, icon('fake', 'bad'), h('div', null, h('h2', { class: 'tn-h tn-h-big' }, id.title), h('p', { class: 'tn-sub' }, id.text, calls)), real ? h('button', { type: 'button', class: 'tn-btn tn-main-b', onclick: () => open({ chain: a.chain, token: real, symbol: copies, name: null }) }, `Open the real ${copies}`) : null),
    real ? h('div', { class: 'tn-card' }, h('p', { class: 'tn-sub' }, start > 4 ? 'Both addresses start the same. The start proves nothing.' : 'The name can be copied. The address cannot.'),
      h('div', { class: 'tn-cmp' }, h('span', null, 'Real'), address(real, a.token, 'tn-c-good'), h('span', null, 'This one'), address(a.token, real, 'tn-c-bad'))) : null,
    h('div', { class: 'tn-card' }, says),
    h('div', { class: 'tn-act' }, guarded(W.chains[a.chain].token + a.token, 'Look-alike on GeckoTerminal', copies), W.chains[a.chain].explorer ? guarded(W.chains[a.chain].explorer + a.token, 'Contract on ' + W.chains[a.chain].explorerName, copies) : null, copyButton(linkTo(a.chain, a.token), 'Copy link', { 'aria-label': 'Copy the link to this result' })),
    moreOf(a.chain, a.token),
    k ? asOf(v, k) : null,
  ]
}
/** Another issuer's token, one on no list, one the chain contradicts, or one whose list was not read: what is known, and no swap. @param {View} v @param {Kept} k @param {Identity} id */
function otherCard (v, k, id) {
  const a = /** @type {Answer} */ (k.body), p = M.priceOf(a, W, id, Date.now(), over(k))
  const c = a.chain, t = tickerOnly(id.symbol)
  const sib = h('div', { class: 'tn-sib' })
  // The same ticker from the chain's own issuer, when the search knows one.
  if (id.kind === 'other_issuer' && t) {
    look(`api/find?q=${encodeURIComponent(t)}&chain=${c}`).then((r) => {
      const m = r.match === 'exact' ? (r.matches ?? []).find((/** @type {any} */ x) => x.chain === c && x.address !== a.token.toLowerCase()) : null
      if (m) sib.append(h('button', { type: 'button', class: 'tn-btn tn-main-b', onclick: () => open({ chain: c, token: m.address, symbol: m.symbol, name: m.name }) }, `Open ${W.chains[c].issuer}'s ${m.symbol}`))
    }).catch(() => {})
  }
  return [
    h('div', { class: 'tn-vs' + (p ? '' : ' tn-one') }, verdict(id.kind === 'contradicted' ? 'no' : 'ask', id.tone, id.title, id.text), !p ? null : v.state === 'asking' ? pending(v, M.amount(usd), h('p', { class: 'tn-sub tn-ph' }, p.text)) : verdictOf(a, p)),
    h('div', { class: 'tn-act' }, sib, outside(c, a.token)),
    addressRow(c, a.token),
    moreOf(c, a.token),
    asOf(v, k),
    h('p', { class: 'tn-fine' }, 'Only the address says whose token it is. A name or a ticker can be anyone\'s. Not advice.'),
  ]
}
/** @param {string|null} s */
const tickerOnly = (s) => (s && /^[A-Za-z0-9.\-]{1,16}$/.test(s) ? s : null)

// ---------- the answer for an agent ----------
/** JSON as text, its keys and numbers coloured. A string is taken whole, so a number inside one stays plain. @param {any} o @param {string} key */
function json (o, key) {
  const pre = h('pre', { class: 'tn-pre', tabindex: '0', 'data-k': key }), parts = JSON.stringify(o, null, 2).split(/("(?:[^"\\]|\\.)*"|-?\d[\d.e+-]*)/)
  parts.forEach((part, i) => {
    const kind = i % 2 === 0 ? '' : !part.startsWith('"') ? 'tn-jn' : parts[i + 1].startsWith(':') ? 'tn-jk' : ''
    pre.append(kind ? h('span', { class: kind }, part) : part)
  })
  return pre
}
/** The request an agent makes itself, within its own limit. @param {{ chain: string, token: string, usd: number }} q */
function requestCard (q) {
  const origin = new URL('.', document.baseURI).href.replace(/\/$/, ''), card = h('div', { class: 'tn-card tn-code' }, h('header', null, h('span', null, `Request for ${M.amount(q.usd)}, no key`), copyButton(M.curlOf(q, origin), 'Copy curl')), json(M.requestOf(q), 'request'))
  card.querySelector('pre')?.prepend('POST /mcp\n\n')
  return card
}
/** @param {View} v @param {Kept} k */
function agentCard (v, k) {
  // An allow is green only while it holds, and never while another amount is on its way or was refused. Every part names its amount.
  const a = /** @type {Answer} */ (k.body), old = over(k), tone = a.decision === 'allow' ? (live(v, k) ? 'good' : 'wait') : a.decision === 'deny' ? 'bad' : 'wait'
  return [
    h('div', { class: 'tn-dec' }, h('h2', { class: 'tn-decision tn-c-' + tone }, a.decision + (a.decision === 'allow' && old ? ', run out' : '')), h('p', null, M.agentLine(a, old), h('span', { class: 'tn-dim' }, ` \u00b7 ${a.symbol ?? M.short(a.token)}, ${M.amount(a.usd)}, ${chainLabel(a.chain)}`))),
    unknownMultiplier(a),
    a.human_question ? h('div', { class: 'tn-card tn-ask' }, h('h3', { class: 'tn-k' }, `What it asks its human for ${M.amount(a.usd)}, word for word`), h('p', null, a.human_question)) : null,
    h('div', { class: 'tn-api' }, requestCard(k.q), h('div', { class: 'tn-card tn-code' }, h('header', null, h('span', null, `Response for ${M.amount(a.usd)}, key fields`), copyButton(JSON.stringify(a, null, 2), 'Copy full JSON')), json(M.keyFields(a), 'response'))),
    v.state === 'asking' ? h('p', { class: 'tn-asof' }, `Checking ${M.amount(usd)}\u2026`) : asOf(v, k),
  ]
}

// ---------- the largest gaps ----------
const GAP_ROWS = 13
async function gaps () {
  const box = $('tn-out')
  /** @type {any} */
  let o
  try { o = await look('api/overview') } catch (e) { if (!now && !seeking && place === 'gaps') box.replaceChildren(h('p', { class: 'tn-dim' }, e instanceof Error ? e.message : 'The list could not be read now.')); return }
  // A link's search started after this list was asked for: the list is not its answer.
  if (now || seeking || place !== 'gaps') return
  const lead = { closed: 'US market closed', pre: 'US market not open yet', post: 'US market closed for the day', regular: 'US market open' }
  const s = String(o.market_now?.session), blocks = Object.entries(o.chains ?? {}).filter(([c]) => known(c) && (chain === 'all' || c === chain))
  box.replaceChildren(...blocks.flatMap(([c, b], n) => {
    const own = W.chains[c].issuer, rows = (b.rows ?? []).filter((/** @type {any} */ r) => typeof r.premium === 'number').slice(0, GAP_ROWS)
    const top = Math.max(0.01, ...rows.map((/** @type {any} */ r) => Math.abs(r.premium)))
    const newest = Date.parse(b.newest_reading_at)
    return [
      h('div', { class: 'tn-head' + (n ? ' tn-next' : '') }, h('div', null, h('h2', { class: 'tn-h tn-h-big' }, `Furthest from ${own}'s price`), h('p', { class: 'tn-sub' }, h('span', { class: s === 'regular' ? 'tn-c-good' : 'tn-c-wait' }, M.own(lead, s) ?? 'US market state not known'),
        ` \u00b7 ${b.priced} of the ${b.listed} tokens on ${own}'s list have a price` + (typeof b.minted === 'number' ? `, ${b.minted} are minted so far` : '')),
        h('p', { class: 'tn-sub' }, 'Pool prices before fees' + (Number.isFinite(newest) ? `, read by ${M.clock(newest, Date.now())}` : '') + `. Under each token, the time of ${own}'s price the gap is measured against. Open a token for what your amount gets now.`))),
      rows.length ? gapList(c, own, rows, top) : h('p', { class: 'tn-dim' }, 'No token has a price to compare here now.'),
    ]
  }))
}
/** One row of the list: a bar each way from the middle, the longest one the list's largest gap. @param {string} c @param {string} own @param {any} r @param {number} top */
function gapRow (c, own, r, top) {
  const bar = h('i', { class: r.premium > 0 ? 'tn-up' : 'tn-dn' })
  bar.style.width = Math.abs(r.premium) / top * 50 + '%'
  // A gap against a price the token's own page calls too old (or of unknown age) is marked, never left to read as today's.
  const { old, when } = M.gapWhen(r, own, Date.now())
  return h('button', { type: 'button', class: 'tn-row tn-gap' + (old ? ' tn-old' : ''), 'aria-label': `Open ${r.symbol}, pool gap ${M.pct(r.premium)}, ${when}`, onclick: () => open({ chain: c, token: r.address, symbol: r.symbol, name: cleanName(r.name) }, true) },
    h('b', null, r.symbol), h('span', { class: 'tn-lane' }, bar), h('b', null, M.pct(r.premium)), h('span', null, typeof r.liquidity_usd === 'number' ? M.big(r.liquidity_usd) : 'not read'), h('span', { class: 'tn-when' + (old ? ' tn-c-wait' : '') }, when))
}
/** The rows against a current price first, then, under their own heading, those against an older one. @param {string} c @param {string} own @param {any[]} rows @param {number} top */
function gapList (c, own, rows, top) {
  const g = M.gapGroups(rows)
  return h('div', { class: 'tn-rows' }, h('div', { class: 'tn-row tn-rh', 'aria-hidden': 'true' }, h('span', null, 'Token'), h('span', { class: 'tn-lh' }, h('span', null, 'costs less'), h('span', null, 'costs more')), h('span', null, 'Pool gap'), h('span', null, 'Liquidity')),
    ...g.current.map((r) => gapRow(c, own, r, top)),
    ...(g.older.length ? [h('h3', { class: 'tn-k tn-older' }, `Against an older ${own} price`), ...g.older.map((r) => gapRow(c, own, r, top))] : []))
}
// ---------- the other two views: our look-alike list, and what the line takes ----------
async function impostors () {
  const box = $('tn-out')
  /** @type {any} */
  let o
  try { o = await look('api/impostors?limit=10') } catch (e) { if (!now && !seeking && place === 'impostors') box.replaceChildren(h('p', { class: 'tn-dim' }, e instanceof Error ? e.message : 'The list could not be read now.')); return }
  if (now || seeking || place !== 'impostors') return
  box.replaceChildren(...Object.entries(o.chains ?? {}).filter(([c]) => known(c) && (chain === 'all' || c === chain)).flatMap(([c, b], n) => [
    h('div', { class: 'tn-head' + (n ? ' tn-next' : '') }, h('div', null, h('h2', { class: 'tn-h tn-h-big' }, `Newest look-alikes on ${chainLabel(c)}`), h('p', { class: 'tn-sub' }, `Tokens that copy the name or the symbol of a token on ${W.chains[c].issuer}'s list and are not on it. Open one to see the evidence.`))),
    (b.items ?? []).length ? h('div', { class: 'tn-rows' }, b.items.map((/** @type {any} */ x) => h('button', { type: 'button', class: 'tn-row tn-fake', onclick: () => open({ chain: c, token: x.address, symbol: typeof x.symbol === 'string' ? x.symbol.slice(0, 16) : null }, true) },
      h('b', null, String(x.symbol ?? 'no symbol').slice(0, 16)), h('span', { class: 'tn-nm' }, x.registry_symbol || x.ticker ? `copies ${x.registry_symbol || x.ticker}` : `copies ${W.chains[c].issuer}'s naming`), h('span', { class: 'tn-nm' }, M.short(String(x.address))), h('span', null, x.first_seen_at ? M.day(String(x.first_seen_at)) : '')))) : h('p', { class: 'tn-dim' }, 'The list has not been read here yet.'),
  ]))
}
function help () {
  /** @type {[string, string][]} */
  const rows = [['NVDA, Tesla, US67066G1040', 'a stock token by its ticker, company or ISIN'], ['0x address', 'any contract: whose token it is'], ['now', 'the tokens furthest from their issuer\'s price'], ['impostors', 'the newest look-alikes on our list'], ['base, robinhood, both', 'the chain to search'], ['\u2191 and \u2193', 'what you typed before']]
  $('tn-out').replaceChildren(h('div', { class: 'tn-head' }, h('div', null, h('h2', { class: 'tn-h tn-h-big' }, 'What the line takes'))), h('div', { class: 'tn-card tn-facts tn-help' }, h('dl', null, rows.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))))))
}
/** @param {unknown} n */
const cleanName = (n) => (typeof n === 'string' && n ? n.replace(/\s*\u2022?\s*Robinhood Token$/i, '') : null)

// ---------- drawing ----------
function drawTabs () {
  put($('tn-hist'), [...tabs.map((t) => h('button', { type: 'button', class: 'tn-tab', 'data-k': t.chain + t.token, 'aria-pressed': String(now != null && same(t, now)), 'aria-label': labelOf(t) + (t.tone === 'bad' ? ', look-alike' : '') + (t.chain !== 'base' ? ', ' + chainLabel(t.chain) : ''), onclick: () => open(t) }, h('i', { class: 'tn-dot tn-d-' + t.tone, 'aria-hidden': 'true' }), labelOf(t))),
    h('button', { type: 'button', class: 'tn-tab', 'aria-pressed': String(now == null && place === 'gaps'), onclick: () => home() }, h('i', { class: 'tn-dot tn-d-gaps', 'aria-hidden': 'true' }), 'Biggest gaps')])
  // On a phone the row scrolls sideways: the open tab is brought into it, the page itself stays put.
  const row = $('tn-hist'), on = row.querySelector('[aria-pressed=true]')
  if (on) row.scrollLeft = Math.max(0, Math.min(on.offsetLeft - row.offsetLeft - 8, row.scrollWidth))
}
/** While an answer is on its way the frame is no shorter than the one it replaces, so nothing under it moves up and back.
 *  Called before a redraw, when the old answer still stands; given back with the answer, the refusal or the time-out. */
function holdRoom () {
  const box = $('tn-out'), loading = seeking ? !seeking.done : now != null && view?.state === 'asking'
  box.toggleAttribute('data-loading', loading)
  if (!loading) box.style.minHeight = ''
  else if (box.dataset.card === '1' && !box.style.minHeight) box.style.minHeight = box.offsetHeight + 'px'
}
function draw () {
  holdRoom()
  drawTabs()
  // The list's room is kept while it is read (terminal-next.css): without it everything under the frame moves down.
  $('tn-out').dataset.view = !now && !seeking && place === 'gaps' ? 'gaps' : ''
  for (const b of document.querySelectorAll('#tn [data-who]')) b.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (b).dataset.who === who))
  if (expiry) { clearTimeout(expiry); expiry = null }
  // While words or an address are being looked up, the card that stood is not their answer.
  if (seeking) return void $('tn-out').replaceChildren(...(seeking.done ? [h('p', { class: 'tn-dim' }, `Nothing opened for \u201c${seeking.text}\u201d.` + (hits.length ? ' Choose from the list under the line.' : ''))] : skeleton(null, seeking.text, 'The issuers\u2019 lists')))
  if (!now) { delete $('tn-out').dataset.card; return void (place === 'help' ? help() : place === 'impostors' ? impostors() : gaps()) }
  const v = view, box = $('tn-out')
  if (!v) return
  box.dataset.card = '1'
  const k = v.answer, open_ = Boolean(box.querySelector('.tn-not[open]')), id = k ? M.identityOf(k.body, W, now) : first?.key === now.chain + now.token ? first.id : null
  // A refused amount never leaves another amount's verdict and price under it: whose token it is stays, and the price waits.
  const other = v.state === 'trouble' && who === 'human' && k != null && v.q != null && k.q.usd !== v.q.usd && id != null && id.kind !== 'imitates'
  const reads = `The issuer lists, the pool and a live quote on ${chainLabel(now.chain)}`
  put(box, other && id ? refusedCard(v, id, now)
    : k && id ? [banner(v), ...(who === 'agent' ? agentCard(v, k) : id.kind === 'real' ? realCard(v, k, id) : id.kind === 'imitates' ? fakeCard(v, now, k, id) : otherCard(v, k, id))]
      : id && who === 'human' ? firstCard(v, id, now)
        : v.state === 'asking' && who === 'human' ? skeleton(v, labelOf(now), reads)
          : [v.state === 'asking' ? checking(labelOf(now), reads) : banner(v), who === 'agent' && v.q ? requestCard(v.q) : null])
  if (open_) box.querySelector('.tn-not')?.setAttribute('open', '')
  // Also while another amount is asked for: the answer on the screen runs out meanwhile.
  if (k && !over(k)) watch(k)
}
/** Draws again once an answer is over. It looks each second: a timer alone sleeps with the computer. @param {Kept} k */
function watch (k) { expiry = setTimeout(() => { expiry = null; if (view?.answer !== k) return; if (over(k)) draw(); else watch(k) }, Math.min(1000, ask.left(k) + 20)) }
// Back from sleep, from another tab or from the browser's own store of pages: what has run out meanwhile is said at once.
for (const [on, what] of /** @type {const} */ ([[document, 'visibilitychange'], [window, 'pageshow'], [window, 'focus']])) on.addEventListener(what, () => { if (now && view?.answer && over(view.answer)) draw() })
/** @param {boolean} [restart] */
function refresh (restart = false) { if (now) ask.ask({ chain: now.chain, token: now.token, usd }, { fresh: true, restart }) }
/** @param {{ chain: string, token: string, symbol: string|null, name?: string|null }} t @param {boolean} [focus] */
function open (t, focus = false) {
  const token = t.token.toLowerCase()
  let tab = tabs.find((x) => same(x, { chain: t.chain, token }))
  if (!tab) { tab = { chain: t.chain, token, symbol: t.symbol, name: t.name ?? null, tone: 'none' }; tabs.push(tab); while (tabs.length > 4) tabs.shift() }
  if (t.name) tab.name = t.name
  const changed = !now || !same(now, tab)
  const sought = found()
  now = tab
  going++
  if (changed) { view = null; first = null }
  field.reset()
  hide()
  const u = new URL(location.href); u.search = ''; u.searchParams.set('chain', tab.chain); u.searchParams.set('address', tab.token)
  window.history.replaceState(null, '', u)
  ask.ask({ chain: tab.chain, token: tab.token, usd })
  // The card already open again: nothing new is asked, so the screen is drawn here.
  if (sought) draw()
  if (!tab.name) name(tab)
  if (focus) $('tn-hist').querySelector('[aria-pressed=true]')?.focus({ preventScroll: true })
}
/** The company's name for a token opened by its address, from the issuer's list. @param {Token} t */
function name (t) {
  look(`verify?chain=${t.chain}&address=${t.token}`).then((v) => { if (v.listed === true && v.name && !t.name) { t.name = cleanName(v.name); if (now && same(now, t)) draw() } }).catch(() => {})
}
/** @param {'gaps'|'impostors'|'help'} [to] */
function home (to = 'gaps') { seeking = null; place = to; now = null; first = null; going++; view = null; ask.leave(); hide(); const u = new URL(location.href); u.search = ''; window.history.replaceState(null, '', u); draw() }

// ---------- the words the line takes, and the last ones typed ----------
/** @type {string[]} */
const past = []
let back = 0
/** @param {string} text */
function remember (text) { if (past[past.length - 1] !== text) past.push(text); while (past.length > 50) past.shift(); back = past.length }
const COMMANDS = new Set(['now', 'impostors', 'fakes', 'help', '?', 'both', 'all', ...Object.keys(W.chains)])
/** A word that is a command does it; anything else is a search. @param {string} text */
function run (text) {
  const w = text.toLowerCase()
  if (!COMMANDS.has(w)) return false
  if (w === 'now') home()
  else if (w === 'impostors' || w === 'fakes') home('impostors')
  else if (w === 'help' || w === '?') home('help')
  else if (w === 'both' || w === 'all') setChain('all')
  else setChain(w)
  if (!now) draw()
  return true
}

// ---------- the search ----------
/** @typedef {{ chain: string, token: string, symbol: string|null, name: string|null, by: string, right: string, tone: string }} Hit */
/** @type {Hit[]} */
let hits = []
let mark = -1
let asked = 0
/** The list under the line is for older words than the ones in it: the arrows leave it alone until it is read again. */
let stale = false
/** Which address or token was asked for last: a slower one before it opens nothing. */
let going = 0
/** The words or the address being looked up; `done`: read, and nothing opened by itself. */
/** @type {{ text: string, done: boolean } | null} */
let seeking = null
/** @param {string} text */
function seek (text) { seeking = { text: text.slice(0, 42), done: false }; draw() }
/** Back to the view that stood, or on to the one being opened. */
function found () { if (!seeking) return false; seeking = null; return true }
/** @type {any} */
let typing = null
const q = $('tn-q'), sug = $('tn-sug')
/** Closes the list; one still on its way does not open it again. */
function hide () { if (found()) draw(); if (typing) clearTimeout(typing); typing = null; asked++; sug.hidden = true; mark = -1; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant') }
const ISSUER = { coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari' }
/** @param {unknown} i */
const issuer = (i) => M.own(ISSUER, i) ?? String(i ?? 'unknown issuer')
/** The rows of api/find: the chain's own issuer, the other issuers, then the look-alikes our list names. @param {any} r @returns {Hit[]} */
function hitsOf (r) {
  /** @type {Hit[]} */
  const out = []
  for (const m of r.matches ?? []) out.push({ chain: m.chain, token: m.address, symbol: m.symbol, name: cleanName(m.name), by: issuer(m.issuer), right: m.minted === false ? 'not minted yet' : '', tone: 'good' })
  for (const m of r.co_issuer_matches ?? []) out.push({ chain: m.chain, token: m.address, symbol: m.symbol, name: cleanName(m.name), by: issuer(m.issuer), right: '', tone: 'plain' })
  for (const m of r.impostor_matches ?? []) out.push({ chain: m.chain, token: m.address, symbol: null, name: `Look-alike of ${m.imitates_symbol}`, by: M.short(m.address), right: 'not real', tone: 'bad' })
  return out.filter((x) => known(x.chain) && /^0x[0-9a-fA-F]{40}$/.test(x.token)).slice(0, 14)
}
/** @param {string|null} said */
function drawHits (said) {
  sug.replaceChildren(...(hits.length ? hits.map((x, i) => h('div', { class: 'tn-hit', role: 'option', id: 'tn-o' + i, 'aria-selected': String(i === mark), onmousedown: (e) => e.preventDefault(), onclick: () => pick(i) },
    h('i', { class: 'tn-dot tn-d-' + x.tone, 'aria-hidden': 'true' }), h('b', null, x.symbol ?? 'copy'), h('span', { class: 'tn-nm' }, [x.name, x.by].filter(Boolean).join(' \u00b7 ') + (chain === 'all' ? ' \u00b7 ' + chainLabel(x.chain) : '')), h('em', { class: x.tone === 'bad' ? 'tn-c-bad' : '' }, x.right))) : []),
  ...(said ? [h('p', { class: 'tn-dim' }, said)] : []))
  stale = false
  sug.hidden = false; q.setAttribute('aria-expanded', 'true')
  if (mark >= 0) q.setAttribute('aria-activedescendant', 'tn-o' + mark); else q.removeAttribute('aria-activedescendant')
}
/** @param {number} i */
function pick (i) { const x = hits[i]; if (!x) return; q.value = ''; q.blur(); open(x, true) }
/** The list for the words in the line. False when newer words were typed before it came. */
async function suggest () {
  const text = q.value.trim(), n = ++asked
  mark = -1
  try {
    if (!text) {
      const o = await look('api/overview')
      if (n !== asked) return false
      hits = Object.entries(o.chains ?? {}).filter(([c]) => known(c) && (chain === 'all' || c === chain)).flatMap(([c, b]) => (b.rows ?? []).map((/** @type {any} */ r) => ({ chain: c, token: r.address, symbol: r.symbol, name: cleanName(r.name), by: issuer(b.issuer), right: typeof r.premium === 'number' ? M.pct(r.premium) : '', tone: 'good' })))
      drawHits(hits.length ? null : 'Type a ticker, a company or an address.')
      return true
    }
    if (/^0x[0-9a-f]*$/i.test(text)) { hits = []; drawHits(/^0x[0-9a-f]{40}$/i.test(text) ? 'Press Enter to check this address.' : 'An address is 0x and 40 characters.'); return true }
    if (COMMANDS.has(text.toLowerCase())) { hits = []; drawHits('Press Enter.'); return true }
    if (text.length < 2) { hits = []; drawHits('Type one more character.'); return true }
    const r = await look(`api/find?q=${encodeURIComponent(text)}` + (chain === 'all' ? '' : `&chain=${chain}`))
    if (n !== asked) return false
    hits = hitsOf(r)
    drawHits(hits.length ? null : r.coverage_verdict && r.coverage_verdict !== 'definite' ? 'The issuer lists could not be read reliably right now. Try again in a minute.' : `No issuer lists a token for \u201c${text.slice(0, 40)}\u201d${chain === 'all' ? '' : ' on ' + chainLabel(chain)}.`)
  } catch (e) {
    if (n !== asked) return false
    hits = []; drawHits(e instanceof Error ? e.message : 'The search could not be made now.')
  }
  return true
}
/** An address: on the chosen chain, or on the other one when that is where it is listed or copied. @param {string} a */
async function byAddress (a) {
  const chains = Object.keys(W.chains), here = chain === 'all' ? chains[0] : chain, n = ++going
  seek(a)
  const got = await Promise.all([here, ...chains.filter((c) => c !== here)].map((c) => look(`verify?chain=${c}&address=${a}`).then((v) => ({ c, v }), () => ({ c, v: null }))))
  if (n !== going) return
  const hit = got.find((x) => x.v?.listed === true) ?? got.find((x) => x.v?.impostor) ?? got[0]
  open({ chain: hit.c, token: a, symbol: hit.v?.symbol ?? null, name: cleanName(hit.v?.name) }, true)
}

q.addEventListener('focus', () => { void suggest() })
// New words: a row marked for the old ones is marked no longer, and an old list on its way is not drawn.
q.addEventListener('input', () => { if (found()) draw(); back = past.length; mark = -1; stale = true; asked++; q.removeAttribute('aria-activedescendant'); for (const x of sug.querySelectorAll('[aria-selected=true]')) x.setAttribute('aria-selected', 'false'); if (typing) clearTimeout(typing); typing = setTimeout(() => { void suggest() }, 250) })
q.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
  if (e.key === 'Escape') return hide()
  // Up from the line itself goes back through what was typed, and down comes forward again; in the list both walk the list.
  if (mark < 0 && past.length && (e.key === 'ArrowUp' || (e.key === 'ArrowDown' && back < past.length))) {
    e.preventDefault()
    back = Math.max(0, Math.min(past.length, back + (e.key === 'ArrowUp' ? -1 : 1)))
    q.value = past[back] ?? ''
    return void suggest()
  }
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !sug.hidden && !stale && hits.length) {
    e.preventDefault()
    mark = (mark + (e.key === 'ArrowDown' ? 1 : mark < 0 ? 0 : -1) + hits.length) % hits.length
    drawHits(null)
    $('tn-o' + mark)?.scrollIntoView({ block: 'nearest' })
  }
})
$('tn-form').addEventListener('submit', (/** @type {Event} */ e) => { e.preventDefault(); void byText(q.value.trim()) })
/** What Enter does with the line, and what an old ?q= link asks for. @param {string} text */
async function byText (text) {
  if (text) remember(text)
  if (mark < 0 && run(text)) { const w = text.toLowerCase(); act('command', w === 'fakes' ? 'impostors' : w === 'now' || w === 'impostors' ? w : w === 'help' || w === '?' ? 'help' : 'chain'); q.value = ''; return hide() }
  if (/^0x[0-9a-f]{40}$/i.test(text)) { q.value = ''; hide(); q.blur(); return void byAddress(text.toLowerCase()) }
  if (mark >= 0) return pick(mark)
  if (!text) return
  if (typing) clearTimeout(typing)
  q.value = text
  seek(text)
  if (!await suggest()) return
  // One token for what was typed opens, and so does a symbol typed whole (M.opensOn); the rest is the reader's to choose.
  const real = hits.filter((x) => x.tone !== 'bad')
  act('search', 'ticker:' + (!real.length ? 'none' : real.length === 1 ? 'one' : 'many'))
  if (real.length === 1) return pick(hits.indexOf(real[0]))
  const i = M.opensOn(text, hits)
  if (i >= 0) return pick(i)
  if (seeking) { seeking.done = true; draw() }
}
document.addEventListener('pointerdown', (e) => { if (e.target instanceof Node && !$('tn-form').contains(e.target)) hide() })
/** The chain searched, on both of its controls: the buttons, and on a phone the list. @param {string} c */
function setChain (c) {
  chain = c
  for (const x of document.querySelectorAll('#tn [data-chain]')) x.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (x).dataset.chain === c))
  $('tn-chain').value = c
}
/** @param {string} c */
const chose = (c) => { setChain(c); if (!sug.hidden || q.value) void suggest(); if (!now) draw() }
for (const b of document.querySelectorAll('#tn [data-chain]')) b.addEventListener('click', () => chose(String(/** @type {HTMLElement} */ (b).dataset.chain)))
$('tn-chain').addEventListener('change', () => chose($('tn-chain').value))
for (const b of document.querySelectorAll('#tn [data-who]')) b.addEventListener('click', () => { who = String(/** @type {HTMLElement} */ (b).dataset.who); draw() })

// The home page's look-alike rows (apps/stocks-home-blocks.mjs): a click opens that token here. Their links lead to the
// landing at that token, which is where a reader without script, or one opening a new tab, goes.
document.addEventListener('click', (ev) => {
  const a = ev.target instanceof Element ? ev.target.closest('a[data-passport]') : null
  if (!a || !landing || ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return
  const c = a.getAttribute('data-passport'), addr = String(a.getAttribute('data-address') || '')
  if (!known(c) || !/^0x[0-9a-fA-F]{40}$/.test(addr)) return
  ev.preventDefault()
  // A click on the price strip is not the board's.
  if (!a.closest('.tape')) act('board', 'open')
  open({ chain: c, token: addr, symbol: null }, true)
  landing.scrollIntoView({ block: 'start' })
})

const at = new URL(location.href).searchParams, a0 = at.get('address'), c0 = at.get('chain')
if (known(c0)) setChain(c0); else setChain(c0 === 'all' ? 'all' : chain)
// The old links: ?q=NVDA, and ?base=NVDAc, a chain's own name with a ticker. An ?address= that is no address is searched.
const named = Object.keys(W.chains).find((c) => at.get(c)), q0 = named ? at.get(named) : at.get('q') ?? a0
if (named) setChain(named)
const isAddress = Boolean(a0 && /^0x[0-9a-f]{40}$/i.test(a0))
// A page opened by a link to a token or a search starts at the terminal.
if (landing && (isAddress || q0)) {
  landing.scrollIntoView({ block: 'start' })
  // What stands above grows after this (the hero's card, the comparison): on a phone by more than a screen. The page is
  // held at the terminal until the reader does anything, and no longer than HOLD_MS.
  const hold = new ResizeObserver(() => landing.scrollIntoView({ block: 'start' })), acts = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  const free = () => { hold.disconnect(); for (const e of acts) window.removeEventListener(e, free, true) }
  for (const e of acts) window.addEventListener(e, free, { capture: true, passive: true })
  hold.observe(document.body)
  // Counted from the first frame drawn: a link opened in a tab behind is held once it is looked at.
  requestAnimationFrame(() => setTimeout(free, HOLD_MS))
}
if (a0 && isAddress) { if (known(c0)) open({ chain: c0, token: a0, symbol: null }); else void byAddress(a0.toLowerCase()) }
else if (q0) { draw(); void byText(q0.slice(0, 80)) }
else if (landing && 'IntersectionObserver' in window) {
  // On the home page the list stands below the first screen: it is read when it comes near, not on every visit.
  drawTabs()
  const near = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { near.disconnect(); if (!now) draw() } }, { rootMargin: '600px' })
  near.observe(landing)
} else draw()
// The script has started: the frame's way out goes now, whether or not the list is read yet.
$('tn-out').querySelector('.tn-stuck')?.remove()
