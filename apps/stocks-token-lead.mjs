// @ts-check
// apps/stocks-token-lead.mjs: the short lead at the top of /token/<TICKER>, for a person on a phone: which issuers list a
// token and on which chain, how many look-alikes were flagged, and when that was checked. No addresses: the cards below
// carry them, and the full paragraph stays lower on the page (apps/stocks-token-page.mjs). Words only: what counts as
// listed or counted is decided by the page, by the same rules as that paragraph.
import { escapeHtml as esc } from '../evm/core/stocks/page-meta.mjs'

/**
 * A token on an issuer's own list, read lately.
 * @typedef {{ issuer: string, chain: string, paused: boolean }} ListedToken  issuer and chain as the page names them
 */

/** @param {string[]} a @returns {string} "x", "x and y", "x, y and z" */
const joined = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`)

/**
 * @param {ListedToken[]} tokens
 * @returns {{ issuers: number, words: string }}
 */
function whoWhere (tokens) {
  /** @type {Map<string, Map<string, boolean>>} issuer → chain → every token of it there is paused */
  const by = new Map()
  for (const t of tokens) {
    const chains = by.get(t.issuer) || new Map()
    chains.set(t.chain, t.paused && chains.get(t.chain) !== false)
    by.set(t.issuer, chains)
  }
  const words = [...by].map(([issuer, chains]) => `${issuer} on ${joined([...chains].map(([chain, paused]) => (paused ? `${chain} (reported paused)` : chain)))}`)
  return { issuers: by.size, words: joined(words) }
}

/**
 * How many look-alikes, or that they could not be counted: a list not read never reads as zero.
 * @param {{ n: number, on: string[] | null } | null} count  on: null when every chain was counted, else the counted ones
 * @param {number} days
 * @returns {string}
 */
function lookalikeWords (count, days) {
  if (!count || (count.on && !count.on.length)) return 'Look-alikes could not be counted right now.'
  const where = count.on ? ` on ${joined(count.on)}, the only chains that could be counted` : ''
  return count.n
    ? `<a href="#lookalikes">${count.n} look-alike${count.n === 1 ? '' : 's'}</a> flagged in the last ${days} days${esc(where)}.`
    : `No look-alike flagged in the last ${days} days${esc(where)}.`
}

/**
 * The lead, as HTML.
 * @param {object} p
 * @param {string} p.share          the company's name, or the ticker
 * @param {ListedToken[]} p.tokens  on an issuer's list that was read lately
 * @param {boolean} p.unread        a token is listed, but no list it is on was read lately
 * @param {number} p.held           listings held with no verdict
 * @param {string[]} p.unchecked    the lists not checked, in words
 * @param {{ n: number, on: string[] | null } | null} p.lookalikes
 * @param {number} p.days           the window the look-alike count covers
 * @param {string | null} p.checked when the data was read, in words
 * @param {boolean} p.cards         there are cards below
 * @returns {string}
 */
export function tokenLead ({ share, tokens, unread, held, unchecked, lookalikes, days, checked, cards }) {
  const { issuers, words } = whoWhere(tokens)
  const first = issuers
    ? `${issuers} ${issuers === 1 ? 'issuer lists' : 'issuers list'} a token of ${share}: ${words}.`
    : unread
      ? `No token of ${share} is confirmed on an issuer's list right now: the list was not read lately.`
      : `No issuer list we read has a token of ${share} with a verdict right now.`
  const rest = [
    held ? `${held} ${tokens.length ? 'more ' : ''}${held === 1 ? 'listing is' : 'listings are'} held with no verdict yet.` : '',
    unchecked.length ? `Not checked right now: ${joined(unchecked)}.` : '',
  ].filter(Boolean).join(' ')
  const when = [checked ? `Checked ${checked}.` : '', cards ? 'Full contracts are on the cards below.' : ''].filter(Boolean).join(' ')
  return `<div class="tk-lead">
      <p>${esc(first)}${rest ? ` ${esc(rest)}` : ''}</p>
      <p>${lookalikeWords(lookalikes, days)}</p>
      ${when ? `<p class="tk-when">${esc(when)}</p>` : ''}
    </div>`
}
