// @ts-check
// apps/stocks-web/terminal-next-dom.js: the few ways the new terminal makes an element. Text and attributes only: nothing
// here takes HTML, so a look-alike's name, which its creator wrote, can never be markup.

/** @typedef {Record<string, string|number|boolean|null|undefined|((e: any) => void)>} Attrs */
/** @typedef {Node|string|number|null|undefined|false} Kid */

/** @param {string} tag @param {Attrs|null} [attrs] @param {(Kid|Kid[])[]} kids @returns {HTMLElement} */
export function h (tag, attrs, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue
    if (typeof v === 'function') el.addEventListener(k.slice(2), v)
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid))
  return el
}
/** What an element is to a reader, to find it again after a redraw. @param {Element} el */
const nameOf = (el) => el.tagName + ' ' + (el.getAttribute('data-k') ?? el.getAttribute('aria-label') ?? el.textContent)
/**
 * The children of a box, in order. One that stays is never taken out and put back: what is typed in it, its caret and its
 * focus stand. A focused button or link that was made anew gets the focus back by its name; one that is gone leaves it to
 * the nearest box that can take it, never to the top of the page.
 * @param {Element} box @param {Kid[]} kids
 */
export function put (box, kids) {
  const want = /** @type {Node[]} */ (kids.filter((x) => x instanceof Node)), had = document.activeElement, inside = had != null && had !== box && box.contains(had), name = had ? nameOf(had) : ''
  for (const x of [...box.childNodes]) if (!want.includes(x)) x.remove()
  let at = box.firstChild
  for (const x of want) { if (x === at) at = at.nextSibling; else box.insertBefore(x, at) }
  if (!inside || document.activeElement === had) return
  const again = /** @type {HTMLElement|undefined} */ ([...box.querySelectorAll('button:not(:disabled), a[href], summary, pre')].find((x) => nameOf(x) === name)) ?? /** @type {HTMLElement|null} */ (box.closest('[tabindex="-1"]'))
  again?.focus({ preventScroll: true })
}
const SVG = 'http://www.w3.org/2000/svg'
/** @param {string} tag @param {Record<string, string|number>} attrs @param {(Node|string)[]} kids */
export function svg (tag, attrs, ...kids) {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  el.append(...kids)
  return el
}
const SHIELD = 'M21 4 35 9v11c0 9-6 15-14 18C13 35 7 29 7 20V9z', RING = 'M21 5a16 16 0 1 0 0 32 16 16 0 0 0 0-32z'
/** @type {Record<string, string[]>} */
const ICONS = { real: [SHIELD, 'm14 21 5 5 9-10'], fake: [SHIELD, 'm15 15 12 12M27 15 15 27'], pass: [RING, 'm14 21 5 5 9-10'], no: [RING, 'm15 15 12 12M27 15 15 27'], wait: [RING, 'M21 12v9l6 4'], ask: [RING, 'M14 21h14'] }
/** @param {string} name @param {string} tone */
export const icon = (name, tone) => svg('svg', { viewBox: '0 0 42 42', class: 'tn-ic tn-c-' + tone, 'aria-hidden': 'true', focusable: 'false' }, ...ICONS[name].map((d) => svg('path', { d })))

/** @param {string} text @param {string} label @param {Attrs} [attrs] */
export function copyButton (text, label, attrs = {}) {
  const b = h('button', { type: 'button', class: 'tn-btn', 'data-k': attrs['aria-label'] ?? label, ...attrs }, label)
  b.addEventListener('click', async () => {
    let said = 'Copied'
    try { await navigator.clipboard.writeText(text) } catch (_) { said = 'Copy failed' }
    b.textContent = said
    setTimeout(() => { b.textContent = label }, 1300)
  })
  return b
}
