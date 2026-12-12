// apps/stocks-dry-run.mjs: the live example in the landing's "What a real dry run means" section (owner, 08.12): one
// real simulate_buy answer, asked by this server of itself and written into the page.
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
// ⚠ EVERY CHARACTER IS ESCAPED, AND ONLY OUR OWN FIELDS ARE SHOWN. The summary is the service's own sentence; codes are
//   shown only if they are plain codes; the route's text, which a pool's creator wrote, is never shown.
// ⚠ NO SESSION WORDS ON THE LANDING (owner, 12.12). The sentence shown is the answer's own lead, rebuilt from the answer's
//   fields with the session's lines left out (leadOf, session: false): no "market closed", no after-hours, no reference
//   held. The gap and every number stay. The API and MCP answers keep their summary as it is; only this card differs.

import { EXITS_APART, leadOf } from '../evm/core/stocks/simulate.mjs'

/**
 * The sentence the card shows. An answer that carries the session (its market block or its context) gets its lead
 * rebuilt without it; one that cannot be rebuilt gives no card rather than the sentence with the session in it.
 */
function landingSummary (body) {
  if (!body.market && !body.context) return body.summary
  try { const s = leadOf(body, { session: false }); return typeof s === 'string' && s ? s : null } catch { return null }
}

/** What the example asks: the issuer's NVDA token on Base, for one hundred dollars, without a wallet. */
export const EXAMPLE = Object.freeze({ chain: 'base', token: 'NVDAc', usd: 100 })
export const EXAMPLE_CLIENT = 'landing-example'
export const EXAMPLE_TTL_MS = 10 * 60e3
export const EXAMPLE_MAX_AGE_MS = 30 * 60e3
/** The right column of the landing's side-by-side: between these two marks stands the plain list of fields, until an
 *  answer is held; then the answer stands there. */
export const EXAMPLE_SLOT = /<!--cmp-live-->[\s\S]*?<!--\/cmp-live-->/
const COMPARE = /<!--cmp-->([\s\S]*?)<!--\/cmp-->/

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]))
const code = (s) => (typeof s === 'string' && /^[a-z0-9_]{1,40}$/.test(s) ? s : null)
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const money = (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const amount = (x) => (x >= 1 ? x.toLocaleString('en-US', { maximumFractionDigits: 4 }) : x.toPrecision(4))
const pct = (x) => (x * 100).toFixed(2) + '%'
const SOURCES = Object.freeze({ aerodrome: 'Aerodrome\'s quoter, on chain', kyberswap: 'KyberSwap\'s router', uniswap: 'Uniswap\'s quoter, on chain' })
const VENUES = Object.freeze({ aerodrome: 'Aerodrome', kyberswap: 'KyberSwap', uniswap: 'Uniswap' })
const when = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : null }
const HASH = /^0x[0-9a-f]{64}$/

/** A result that is not `ok`, in the answer's own words: `unknown: aggregator_busy`, `no_route`. */
const notOk = (b) => [code(b && b.result) || 'unknown', code(b && b.reason)].filter(Boolean).join(': ')
const row = (k, v, cls = '') => `<div class="dry-row"><dt>${esc(k)}</dt><dd${cls ? ` class="${cls}"` : ''}>${v}</dd></div>`
function blockWords (b) {
  return b && Number.isSafeInteger(b.number) && typeof b.hash === 'string' && HASH.test(b.hash)
    ? `block ${b.number} <code class="dry-hash">${esc(b.hash)}</code>` : 'this source names no block'
}

/**
 * The card for one simulate_buy answer, or null when the body is not one. Pure: the same body gives the same card.
 * @param {object} body  the answer of /api/simulate
 */
export function exampleHtml (body) {
  if (!body || typeof body !== 'object' || typeof body.summary !== 'string' || !body.summary) return null
  const summary = landingSummary(body)
  if (!summary) return null
  const at = when(body.generated_at)
  if (!at) return null
  const q = body.quote || null, sb = body.sell_back || null, v = body.verdict || {}, lp = v.list_proof || null
  const rows = []
  if (body.outcome === 'refused') rows.push(row('Answer', 'refused' + (code(v.reason) ? ': ' + esc(code(v.reason)) : ''), 't-warn'))
  if (q) {
    const ok = q.result === 'ok' && num(q.tokens_out) > 0 && num(q.effective_price_usd) > 0
    const from = Object.hasOwn(SOURCES, q.source) ? SOURCES[q.source] : null
    rows.push(row('Buy quote', ok ? `${esc(amount(q.tokens_out))} tokens at ${esc(money(q.effective_price_usd))} each${from ? ', from ' + esc(from) : ''}` : esc(notOk(q)), ok ? '' : 't-warn'))
    rows.push(row('Read at', blockWords(q.block)))
    // Fit names the lines it was held to, from the answer's own fit_rule: "yes" alone read as a verdict on the whole trade
    // (09.12: a fair buy beside a costly round trip, under the old 50% sell-back line).
    const fr = q.fit_rule || {}
    const trip = num(fr.min_sell_back_share) != null && fr.min_sell_back_share > 0 && fr.min_sell_back_share <= 1 ? Math.round((1 - fr.min_sell_back_share) * 100) : null
    const moves = num(fr.max_pool_impact) != null && fr.max_pool_impact > 0 ? Math.round(fr.max_pool_impact * 100) : null
    const held = [trip != null ? `the round trip costs at most ${trip}%` : null, moves != null ? `the buy is at most ${moves}% over the pool's own price` : null].filter(Boolean)
    if (q.fit === true && q.exit_measured === false) rows.push(row('Fit for this size', 'on the quote alone' + (moves != null ? esc(`: the buy is at most ${moves}% over the pool's own price`) : '') + '; no sell-back was measured, so the round trip is not known', 't-warn'))
    else if (q.fit === true) rows.push(row('Fit for this size', 'yes' + (held.length ? ': ' + esc(held.join(', and ')) : '')))
    else if (q.fit === false) rows.push(row('Fit for this size', 'no' + ((q.unfit || []).map(code).filter(Boolean).length ? ': ' + esc(q.unfit.map(code).filter(Boolean).join(', ')) : '') + (trip != null && (q.unfit || []).includes('sell_back_low') ? esc(` (the round trip costs more than ${trip}%)`) : ''), 't-warn'))
  }
  if (sb) {
    const ok = sb.result === 'ok' && num(sb.usd_back) != null && num(sb.round_trip_cost) != null
    // The best exit for the bought tokens with its venue named, and the other venue's own exit beside it when the two are
    // more than EXITS_APART of the input apart (09.12: one pool's thin side is shown, and is not taken as the round trip).
    const via = Object.hasOwn(VENUES, sb.source) ? ' via ' + VENUES[sb.source] : ''
    const other = ok && Array.isArray(sb.exits) ? sb.exits.find((x) => x && x.source !== sb.source && Object.hasOwn(VENUES, x.source) && x.result === 'ok' && num(x.usd_back) != null) : null
    const apart = other && Math.abs(sb.usd_back - other.usd_back) / EXAMPLE.usd > EXITS_APART ? `; ${VENUES[other.source]} would return ${money(other.usd_back)}` : ''
    const unread = ok && !other && Array.isArray(sb.exits) ? sb.exits.find((x) => x && x.source !== sb.source && Object.hasOwn(VENUES, x.source) && x.result === 'unknown') : null
    rows.push(row('Sell-back', ok ? `${esc(money(sb.usd_back))} back${esc(via)}; the round trip costs ${esc(pct(sb.round_trip_cost))}${esc(apart)}${unread ? esc(`; ${VENUES[unread.source]}'s exit not read`) : ''}; ${blockWords(sb.block)}` : esc(notOk(sb)), ok ? '' : 't-warn'))
  }
  // The example gives no wallet, so the one thing the section is named for is not in it: said, not left out.
  rows.push(row('Dry run', 'not in this example: it gives no wallet address. With one, the very swap is run on the chain&#39;s node, unsigned.', 'dry-na'))
  if (lp && typeof lp.addresses_sha256 === 'string' && /^[0-9a-f]{64}$/.test(lp.addresses_sha256)) {
    rows.push(row('Issuer list', `sha256 <code class="dry-hash">${esc(lp.addresses_sha256)}</code>${when(lp.read_at) ? ', read ' + esc(when(lp.read_at)) : ''}${lp.stale ? ' (the last good copy)' : ''}`))
  }
  const cmd = lp && typeof lp.reproduce === 'string' && lp.reproduce ? `<p class="dry-cmd-say">Compute that hash from the issuer yourself:</p><pre class="dry-cmd">${esc(lp.reproduce)}</pre>`
    : lp && typeof lp.reproduce_unavailable === 'string' && lp.reproduce_unavailable ? `<p class="dry-cmd-say">No one-line command for this list: ${esc(lp.reproduce_unavailable)}.</p>` : ''
  return `<div class="dry-live" id="dry-live"><div class="dry-live-head"><span class="dry-live-tag">Live</span><b>${esc(money(EXAMPLE.usd).replace('.00', ''))} into ${esc(EXAMPLE.token)} on Base</b><span class="dry-live-when">answered ${esc(at)} by our own server, about every ${EXAMPLE_TTL_MS / 60e3} minutes · no wallet given, so quotes and no dry run</span></div><p class="dry-live-say">${esc(summary)}</p><dl class="dry-rows">${rows.join('')}</dl>${cmd}</div>`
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
