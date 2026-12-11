// apps/stocks-gap-badge.mjs: the badge beside a gap measured against an issuer's price frozen since the close (Spec C,
// owner 11.12), so a gap after the close is never read as a depeg. Per token: the caller hands in that token's own
// market block (evm/core/stocks/market-block.mjs), built from its own reference time; nothing here reads a clock.
// The site shows no global market banner (owner, 12.12): the session is said per token, where the gap is.

import { isFrozen } from '../evm/core/stocks/market-block.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** The badge's word per session: only a gap against a frozen reference gets one. */
export const BADGE_WORDS = Object.freeze({ post: 'after-hours', pre: 'pre-market', closed: 'closed' })

/** The badge beside a gap, or '' when the reference it is measured against is not frozen. */
export function gapBadgeHtml (m) {
  if (!isFrozen(m) || !BADGE_WORDS[m.session]) return ''
  return ` <span class="mk-badge" data-session="${esc(m.session)}" title="${esc(m.note || '')}">${esc(BADGE_WORDS[m.session])}</span>`
}
