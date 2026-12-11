// apps/stocks-market-banner.mjs: the US market's session on the pages (Spec C, owner 11.12). A thin banner on the token
// page and the landing outside the regular session, and a badge beside a gap measured against a frozen reference, so a
// gap after the close is never read as a depeg.
//
// The words are evm/core/stocks/market-block.mjs's note, the same line the answers lead with. Nothing here reads a
// clock: the caller hands in the block, built from the server's own time, so a page and its JSON say the same.

import { isFrozen } from '../evm/core/stocks/market-block.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** The badge's word per session: only a gap against a frozen reference gets one. */
export const BADGE_WORDS = Object.freeze({ post: 'after-hours', pre: 'pre-market', closed: 'closed' })

/** The banner, or '' in the regular session (and when there is no block). */
export function marketBannerHtml (m) {
  if (!m || !m.note || m.session === 'regular') return ''
  return `<p class="mk-banner" role="status" data-session="${esc(m.session)}"><b>${esc(BADGE_WORDS[m.session] || 'session unknown')}</b> ${esc(m.note)}</p>`
}

/** The badge beside a gap, or '' when the reference it is measured against is not frozen. */
export function gapBadgeHtml (m) {
  if (!isFrozen(m) || !BADGE_WORDS[m.session]) return ''
  return ` <span class="mk-badge" data-session="${esc(m.session)}" title="${esc(m.note || '')}">${esc(BADGE_WORDS[m.session])}</span>`
}

/** The landing with its banner in the slot index.html keeps for it; a page without the slot is left as it was. */
export function withMarketBanner (html, m) {
  const s = String(html)
  const slot = '<!--market-banner-->'
  return s.includes(slot) ? s.replace(slot, () => marketBannerHtml(m) + slot) : s
}
