// @ts-check
// apps/stocks-web/terminal-next-more.js: "All fields" under a token in the new terminal: the last 24 hours, the same share on
// the other chain, the pools, the badge and the token's details. All of it from one read of api/passport, made when the
// block is first opened and not before: a passport costs an agent's free units.
//
// ⚠ A FIELD THE PASSPORT DOES NOT HAVE IS NOT DRAWN, or is said to be missing. Nothing is worked out here.
// ⚠ THE SAME SHARE ELSEWHERE IS A DIFFERENT TOKEN, and the block always says so.

import * as M from './terminal-next-model.js'
import { h, svg, copyButton } from './terminal-next-dom.js'

/** @typedef {{ chain: string, token: string }} Where */
/** @typedef {{ labels: Record<string, string>, look: (path: string) => Promise<any>, open: (t: { chain: string, token: string, symbol: string|null }) => void, linkTo: (c: string, a: string) => string }} Tools */

/** @param {string} title @param {(Node|string|null)[]} kids */
const block = (title, ...kids) => h('section', { class: 'tn-sec' }, h('h3', { class: 'tn-k' }, title), kids)
/** @param {string[]} head @param {(Node|string)[][]} rows */
const table = (head, rows) => h('div', { class: 'tn-scroll', tabindex: '0', role: 'group', 'aria-label': head[0] }, h('table', { class: 'tn-tbl' }, h('thead', null, h('tr', null, head.map((x) => h('th', { scope: 'col' }, x)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((x) => h('td', null, x)))))))

const HOLE_MS = 2 * 3600e3
/**
 * The gap to the issuer's price over the window: a line, dashed zero, a hole where no price was read.
 * @param {[number, number|null, string][]} points @param {string} own @param {number} W its width in px: the letters keep their size
 */
export function chart (points, own, W) {
  const pts = points.filter((p) => Number.isFinite(p[0])), read = /** @type {[number, number, string][]} */ (pts.filter((p) => typeof p[1] === 'number'))
  if (read.length < 2) return null
  const H = 170, L = 58, B = 22, t0 = pts[0][0], t1 = pts[pts.length - 1][0]
  const vs = read.map((p) => p[1])
  let lo = Math.min(0, ...vs), hi = Math.max(0, ...vs)
  if (hi - lo < 0.002) { lo -= 0.001; hi += 0.001 }
  const pad = (hi - lo) * 0.08
  lo -= pad; hi += pad
  const x = (/** @type {number} */ t) => L + (W - L - 6) * (t1 === t0 ? 0 : (t - t0) / (t1 - t0)), y = (/** @type {number} */ v) => 6 + (H - 6 - B) * (1 - (v - lo) / (hi - lo))
  let d = '', at = -Infinity
  // A reading without a price, or two hours without a reading, breaks the line.
  for (const [t, v] of pts) { if (typeof v !== 'number') { at = -Infinity; continue } d += (t - at > HOLE_MS ? 'M' : 'L') + x(t).toFixed(1) + ' ' + y(v).toFixed(1); at = t }
  const when = (/** @type {number} */ t) => new Date(t).toISOString().slice(11, 16) + ' UTC'
  const last = read[read.length - 1][1]
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'tn-chart', role: 'img', 'aria-label': `The pool price against ${own}'s, ${read.length} readings: from ${M.pct(Math.min(...vs))} to ${M.pct(Math.max(...vs))}, the last ${M.pct(last)}` },
    svg('line', { x1: L, x2: W - 6, y1: y(0), y2: y(0), class: 'tn-zero' }), svg('path', { d, class: 'tn-line' }),
    ...[[M.pct(hi), L - 8, 14, 'end'], ['0%', L - 8, y(0) + 4, 'end'], [M.pct(lo), L - 8, H - B, 'end'], [when(t0), L, H - 4, 'start'], [when(t1), W - 6, H - 4, 'end']]
      .filter(([s, , yy]) => s === '0%' || Math.abs(Number(yy) - y(0) - 4) > 14 || Number(yy) > H - 6)
      .map(([s, xx, yy, a]) => svg('text', { x: xx, y: yy, 'text-anchor': a }, String(s))))
}

const SESSIONS = Object.freeze({ regular: 'Market open', extended: 'Before and after hours', closed: 'Market closed', unknown: 'Not known' })
const DEX = Object.freeze({ uniswap: 'Uniswap', aerodrome: 'Aerodrome', aero: 'Aerodrome', 'aero-slipstream-base': 'Aerodrome', 'uniswap-v4-base': 'Uniswap v4', 'uniswap-v3-base': 'Uniswap v3', pancakeswap: 'PancakeSwap' })
/** @param {unknown} v @param {(n: number) => string} say */
const or = (v, say) => (typeof v === 'number' && Number.isFinite(v) ? say(v) : 'not read')

/** The badge of a token, as it renders, with the code for a page and for a README. Built from the chain and the address alone. @param {Where} w @param {Tools} t */
function badge (w, t) {
  const src = new URL(`badge.svg?chain=${w.chain}&address=${w.token}`, document.baseURI).href, page = t.linkTo(w.chain, w.token)
  return block('Badge', h('div', { class: 'tn-badge' }, h('img', { src, alt: 'The Proof of Stock badge for this token', loading: 'lazy' }),
    copyButton(`<a href="${page}"><img src="${src}" alt="Proof of Stock verdict"></a>`, 'Copy HTML'), copyButton(`[![Proof of Stock verdict](${src})](${page})`, 'Copy Markdown')))
}

/** @param {any} p the passport @param {Where} w @param {Tools} t */
export function fields (p, w, t) {
  /** @type {(Node|null)[]} */
  const out = []
  const own = p.issuer?.name === 'robinhood' ? 'Robinhood' : p.issuer?.name === 'coinbase' ? 'Coinbase' : 'the issuer'
  const c = p.in_registry && Array.isArray(p.series_points) ? chart(p.series_points, own, matchMedia('(max-width: 760px)').matches ? 340 : 1040) : null
  if (c) {
    const by = Object.entries(SESSIONS).map(([k, label]) => ({ label, s: p.series?.premium_by_session?.[k] })).filter((x) => x.s?.n > 0)
    out.push(block(`Pool price against ${own}'s, last ${p.series?.window_h ?? 24} hours`, c, by.length > 1 ? table(['Session', 'Readings', 'Middle reading', 'Lowest to highest'], by.map((x) => [x.label, String(x.s.n), M.pct(x.s.median), `${M.pct(x.s.min)} to ${M.pct(x.s.max)}`])) : null))
  }
  const other = Array.isArray(p.same_stock_elsewhere) ? p.same_stock_elsewhere : []
  if (other.length) {
    out.push(block('The same share on the other chain', table(['Token', 'Chain', 'Pool price', "Against its issuer's", 'Shares per token'], [
      ...(p.latest ? [[p.issuer.symbol, t.labels[w.chain], or(p.latest.dex_price_usd, M.usd), or(p.latest.premium, M.pct), or(p.issuer.multiplier, M.tokens)]] : []),
      ...other.map((/** @type {any} */ o) => [h('button', { type: 'button', class: 'tn-link', onclick: () => t.open({ chain: o.chain, token: o.address, symbol: o.symbol }) }, o.symbol), M.own(t.labels, o.chain) ?? String(o.chain), or(o.latest?.dex_price_usd, M.usd), or(o.latest?.premium, M.pct), or(o.multiplier, M.tokens)])]),
    h('p', { class: 'tn-sub' }, 'These are two separate tokens from two issuers. One cannot be swapped for the other as the same thing. Pool prices before fees, as last read.')))
  }
  const pools = p.latest?.pools
  if (p.in_registry && pools?.top?.length) {
    const top = pools.top.slice(0, 5)
    out.push(block(`Pools: the ${top.length} deepest of ${pools.seen}${pools.capped ? ' or more' : ''}`, table(['Exchange', 'Against', 'Price', 'Liquidity', 'Traded in 24 h'], top.map((/** @type {any} */ x) => [M.own(DEX, x.dex_id) ?? String(x.dex_id ?? 'not known').slice(0, 24), String(x.quote_symbol ?? 'not known').slice(0, 12), or(x.price_usd, M.usd), or(x.liquidity_usd, M.big), or(x.volume_h24_usd, M.big)]))))
  }
  out.push(badge(w, t))
  const f = p.issuer_factory
  /** @type {[string, string][]} */
  const rows = []
  if (p.issuer?.isin) rows.push(['ISIN', p.issuer.isin])
  if (typeof p.issuer?.multiplier === 'number') rows.push(['Shares per token', M.tokens(p.issuer.multiplier)])
  else if (p.issuer && ['coinbase', 'robinhood'].includes(p.issuer.name)) rows.push(['Shares per token', 'multiplier unknown: the issuer gave no figure for this token'])
  if (f?.created === true && Number.isFinite(f.block)) rows.push(['Created in block', Number(f.block).toLocaleString('en-US')])
  if (rows.length) out.push(block('Token details', h('dl', { class: 'tn-dl' }, rows.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))))))
  return out.filter((x) => x != null)
}

const KEPT_MS = 5 * 60e3
/** The closed block. What is in it is read when it is opened, and again when it is opened after five minutes. @param {Where} w @param {Tools} t */
export function allFields (w, t) {
  const inner = h('div', { class: 'tn-inner' })
  const el = /** @type {HTMLDetailsElement} */ (h('details', { class: 'tn-more tn-all' }, h('summary', null, h('span', { class: 'i i-chev', 'aria-hidden': 'true' }), 'All fields'), inner))
  let at = -Infinity
  el.addEventListener('toggle', async () => {
    if (!el.open || Math.abs(Date.now() - at) < KEPT_MS) return
    at = Date.now()
    inner.replaceChildren(h('p', { class: 'tn-dim' }, 'Reading…'))
    try { inner.replaceChildren(...fields(await t.look(`api/passport?chain=${w.chain}&address=${w.token}&series=1`), w, t)) } catch (e) {
      at = -Infinity
      inner.replaceChildren(h('p', { class: 'tn-dim' }, e instanceof Error ? e.message : 'This could not be read now.'), badge(w, t))
    }
  })
  return el
}
