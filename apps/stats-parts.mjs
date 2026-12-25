// @ts-check
// apps/stats-parts.mjs: the pieces /stats is built from, shared by apps/stocks-stats.mjs, apps/stocks-product.mjs and
// apps/stocks-server-timings.mjs (owner's spec of 23.12, stages 1 to 3).
//
// Everything here is HTML with classes and geometry attributes only: the CSP has no 'unsafe-inline', so no style
// attribute and no script. A switch (the page's tabs, its period, a card's views) is a radio input and CSS. A list
// scrolls inside its own box (.sx-list, up to 280 px) and a table inside its own (.sx-tscroll, up to 360 px, with a
// sticky head); each is a keyboard stop and shows a shadow at the edge that has more. Nothing else on the page scrolls,
// and no scrolling box holds another. apps/stats-layout-browser.test.mjs holds all of it.

/** @param {unknown} s */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
/** @param {unknown} v */
export const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
/** A number with its thousands grouped, "12,345"; "·" for none. @param {unknown} v */
export const fullNum = (v) => (v == null || !Number.isFinite(Number(v)) ? '·' : Number(v).toLocaleString('en-US'))

/**
 * A number short enough to sit under a day's bar: 999, 1.2k, 12k, 123k, 1.2M. The exact value is in the bar's title
 * and in the label's tooltip. "·" for none.
 * @param {unknown} v
 */
export function shortNum (v) {
  if (v == null || !Number.isFinite(Number(v))) return '·'
  const n = Number(v), a = Math.abs(n)
  if (a < 1000) return String(Math.round(n * 10) / 10)
  for (const [d, s] of /** @type {[number, string][]} */ ([[1e9, 'B'], [1e6, 'M'], [1e3, 'k']])) {
    if (a < d) continue
    const x = n / d, r = Math.abs(x) < 9.95 ? Math.round(x * 10) / 10 : Math.round(x)
    // 999.6k rounds to 1000k: say 1M instead.
    if (Math.abs(r) >= 1000 && s !== 'B') return `${Math.sign(n) * 1}${s === 'k' ? 'M' : 'B'}`
    return `${r}${s}`
  }
  return String(n)
}

/**
 * A small line of values, drawn here with geometry and classes only. A null is a gap with no dot. `partial`: the last
 * value is a day not finished (today), drawn as a hollow dot so it does not read as a fall.
 * @param {(number|null)[]} values
 * @param {string} label  its accessible name
 * @param {{ partial?: boolean }} [o]
 */
export function spark (values, label, { partial = false } = {}) {
  const pts = values.map((v, i) => /** @type {[number, number|null]} */ ([i, v]))
  const known = /** @type {[number, number][]} */ (pts.filter(([, v]) => v != null))
  const max = Math.max(1e-9, ...known.map(([, v]) => v))
  /** @param {number} i */
  const x = (i) => (values.length < 2 ? 50 : (i / (values.length - 1)) * 100).toFixed(1)
  /** @param {number} v */
  const y = (v) => (28 - (v / max) * 24).toFixed(1)
  const line = known.length > 1 ? `<polyline class="px-ln" points="${known.map(([i, v]) => `${x(i)},${y(v)}`).join(' ')}" vector-effect="non-scaling-stroke"/>` : ''
  const dots = known.map(([i, v]) => `<circle class="px-pt${i === values.length - 1 ? ` last${partial ? ' part' : ''}` : ''}" cx="${x(i)}" cy="${y(v)}" r="1.6"${i === values.length - 1 && partial ? ' vector-effect="non-scaling-stroke"' : ''}/>`).join('')
  return `<svg class="px-spark" viewBox="-2 0 104 30" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${line}${dots}</svg>`
}

/**
 * A tile: its name and what it covers, the value, a small line, the change and one more line. 112 px tall.
 * `value`, `change` and `foot` are HTML (escaped by the caller); `label` and `tag` are text.
 * @param {{ label: string, tag: string, value: string, line: string, change: string, foot?: string, cls?: string, title?: string }} t
 */
export const kpi = (t) => `<div class="sx-kpi ${esc(t.cls || '')}"${t.title ? ` title="${esc(t.title)}"` : ''}>${kpiParts(t)}</div>`
/**
 * A tile's insides, for a tile whose content changes with the period (perPeriod inside one .sx-kpi).
 * @param {{ label: string, tag: string, value: string, line: string, change: string, foot?: string }} t
 */
export const kpiParts = ({ label, tag, value, line, change, foot = '' }) =>
  `<span class="sx-kl">${esc(label)} <span class="sx-kt">· ${esc(tag)}</span></span><b class="sx-kn">${value}</b>${line}<span class="sx-kc">${change}</span>${foot ? `<span class="sx-kf">${foot}</span>` : ''}`

/**
 * A "?" that opens a longer explanation in place; closed, it is one character.
 * @param {string} text  plain text
 */
export const help = (text) => (text ? `<details class="sx-q"><summary aria-label="About this block">?</summary><p>${esc(text)}</p></details>` : '')

/**
 * A card: a heading, one line under it, an optional "?" and the body.
 * @param {string} title
 * @param {string} body  HTML
 * @param {{ sub?: string, cls?: string, more?: string }} [o]  `sub`: the one line; `more`: the longer text under "?"
 */
export const card = (title, body, { sub = '', cls = '', more = '' } = {}) =>
  `<section class="sx-card ${esc(cls)}"><div class="sx-h"><h2>${esc(title)}</h2>${sub ? `<span class="sx-leg">${esc(sub)}</span>` : ''}${help(more)}</div>${body}</section>`

/**
 * A list that scrolls inside its own box past 280 px: every row is in it, none is cut to "+N more".
 * @param {string} inner  the list's HTML
 * @param {string} label  what the list is, for a screen reader
 */
export const listBox = (inner, label) => `<div class="sx-list" tabindex="0" role="region" aria-label="${esc(label)}">${inner}</div>`

/**
 * A table that scrolls inside its own box past 360 px, both ways, its head held at the top.
 * @param {string} table  the table's HTML
 * @param {string} label
 */
export const tableBox = (table, label) => `<div class="sx-tscroll" tabindex="0" role="region" aria-label="${esc(label)}">${table}</div>`

/**
 * A card with views, switched by radios and CSS (no script): the first view is open. A view is a key, its label on
 * the switch, and its body. The radios sit in the card, so a click on its switch never moves the page.
 * `top` is set above the views, for every view. The views sit in a box of their own (.sx-vs), so the CSS that counts
 * them (nth-of-type) counts views only, whatever `top` holds (outside review of #743: a `top` of divs shifted them).
 * @param {{ id: string, title: string, sub?: string, more?: string, cls?: string, top?: string, views: { key: string, label: string, body: string }[] }} o
 */
export function viewCard ({ id, title, sub = '', more = '', cls = '', top = '', views }) {
  if (!views.length) return ''
  const one = views.length === 1
  const radios = one ? '' : views.map((v, i) => `<input class="sx-r sr" type="radio" name="sx-v-${esc(id)}" id="sx-v-${esc(id)}-${esc(v.key)}"${i === 0 ? ' checked' : ''}>`).join('')
  const nav = one ? '' : `<nav class="sx-vt" aria-label="${esc(title)}: views">${views.map((v) => `<label for="sx-v-${esc(id)}-${esc(v.key)}">${esc(v.label)}</label>`).join('')}</nav>`
  return `<section class="sx-card sx-views ${esc(cls)}" aria-label="${esc(title)}">${radios}<header class="sx-h"><h2>${esc(title)}</h2>${sub ? `<span class="sx-leg">${esc(sub)}</span>` : ''}${help(more)}${nav}</header>${top}<div class="sx-vs">${views.map((v) => `<div class="sx-v">${v.body}</div>`).join('')}</div></section>`
}

/** The page's periods: the day-by-day tiles, lists and charts follow the one chosen; weekly numbers never do. */
export const PERIODS = /** @type {const} */ ([['today', 'Today'], ['yday', 'Yesterday'], ['d7', '7 days'], ['d14', '14 days']])
/** @typedef {'today'|'yday'|'d7'|'d14'} Period */
/** The period the page opens on (owner, 24.12): 14 days, the whole span the page reads. @type {Period} */
export const DEFAULT_PERIOD = 'd14'

/**
 * The same block once per period, each shown only while its period is chosen (CSS on the page's period radios).
 * `same` groups periods that show the same HTML: it is written once, with all their classes.
 * @param {(p: Period) => string} f
 * @param {Period[][]} [same]
 */
export function perPeriod (f, same = [['today'], ['yday'], ['d7'], ['d14']]) {
  return same.map((ps) => { const h = f(ps[0]); return h ? `<div class="sx-pv ${ps.map((p) => `pv-${p}`).join(' ')}">${h}</div>` : '' }).join('')
}
