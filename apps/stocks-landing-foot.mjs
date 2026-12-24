// @ts-check
// apps/stocks-landing-foot.mjs: the landing's footer links, one row of about ten (owner, 23.12: the home page after the
// hero C prototype). Every other page keeps the four columns of apps/stocks-nav.mjs; the landing names a short list of
// them by id, so each link keeps the one label and address the columns give it, and none appears twice.
//
// Status keeps what it has on the landing: the live dot app.js colours and, right after it, the exam chip's
// placeholder (apps/stocks-exam.mjs). Contact is the Email icon at the bottom, so it is not in the row.

import { FOOT_COLUMNS } from './stocks-nav.mjs'
import { SECURITY_PAGE_ON } from './stocks-security-page.mjs'

/** The landing's footer links, by their id in FOOT_COLUMNS, in the order they read. */
// Guides, Proofs and Integrators (outside review of #746): the home page's only way to them. security.txt stays in the
// columns while /security links it; without that page it stands in the row in Security's place.
export const LANDING_FOOT_IDS = Object.freeze(['now', 'impostors', 'demo', 'guides', 'docs', 'api', 'proofs', 'record', 'status', 'pricing', 'integrators', 'security', 'legal', 'privacy'])

/** @param {unknown} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c])

/**
 * The row of links for the landing's footer.
 * @param {{ root?: string, security?: boolean }} [o]  security: false where the tree has no SECURITY.md to serve
 * @returns {string}
 */
export function landingFootRow ({ root = './', security = SECURITY_PAGE_ON } = {}) {
  /** @type {Map<string, { id: string, label: string, href: string }>} */
  const byId = new Map()
  for (const c of FOOT_COLUMNS) for (const l of c.links) byId.set(l.id, l)
  // Without the /security page (no SECURITY.md in the tree), security.txt takes its place: the home page links it either way.
  const links = LANDING_FOOT_IDS.map((id) => (id === 'security' && !security ? 'security-txt' : id)).map((id) => {
    const l = byId.get(id)
    if (!l) throw new Error(`landing footer: no footer link "${id}"`)
    const href = /^(https:|mailto:)/.test(l.href) ? l.href : root + l.href
    if (id === 'status') return `<a class="sf-link" href="${esc(href)}" id="foot-status"><span class="foot-dot" aria-hidden="true"></span>${esc(l.label)}</a><!--exam-->`
    return `<a class="sf-link" href="${esc(href)}">${esc(l.label)}</a>`
  })
  return `<nav class="sf-row" aria-label="Footer">${links.join('')}</nav>`
}
