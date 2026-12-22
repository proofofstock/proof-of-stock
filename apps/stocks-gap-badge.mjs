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

// /now (owner, 22.12: the column "does not look good"): a pill on half the rows pushed their numbers left, and the
// session, the same for every row, was said once per row. There the session is said once, in the table's caption, and a
// row keeps only a small muted mark in a slot of fixed width that every row has, so every number ends at the same edge.
/** The mark of a row whose gap is measured against a frozen reference, and the caption's word for the session. */
export const GAP_MARK = '*'
export const SESSION_LABEL = Object.freeze({ post: 'After hours', pre: 'Pre-market', closed: 'Market closed' })
/** What a screen reader says for the mark: an aria-label on a bare span is mostly not read, so it is text, shown to none. */
export const GAP_MARK_SPOKEN = '(issuer price held)'

/** Whether a gap gets the mark: the same rule as the badge. */
export const gapMarked = (m) => isFrozen(m) && Boolean(BADGE_WORDS[m.session])

/** The mark's slot, on every row: the mark when the gap is against a frozen reference, else the same slot empty. */
export function gapMarkHtml (m) {
  if (!gapMarked(m)) return '<span class="nw-mk" aria-hidden="true"></span>'
  return `<span class="nw-mk" data-session="${esc(m.session)}" title="${esc(m.note || '')}"><span aria-hidden="true">${GAP_MARK}</span><span class="sr-only"> ${GAP_MARK_SPOKEN}</span></span>`
}

/** The one line that says the session for a table whose rows carry the mark; '' when none does. */
export function gapCaptionHtml (session) {
  if (!SESSION_LABEL[session]) return ''
  return `<caption class="nw-cap"><span class="nw-mk" aria-hidden="true">${GAP_MARK}</span> ${esc(SESSION_LABEL[session])}: on a marked row the issuer's price is its last quote, held while the pool trades on, so the gap is expected and is not a depeg.</caption>`
}
