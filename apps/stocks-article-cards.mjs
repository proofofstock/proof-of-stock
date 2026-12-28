// @ts-check
// apps/stocks-article-cards.mjs: the link-preview picture of each article (/articles/<slug>/card.png), 1200 by 630. Until
// then every article shared the site's og.png, so a post that linked an article showed the home page (owner, 27.12).
//
// The pictures are fixed files, made once in a browser by scripts/og/article-cards.mjs and kept in the repository
// (apps/stocks-web/og/articles/<slug>.png): the server draws nothing. cards.json beside them says, for each, the hash of
// the page it was photographed from (`from`), so a picture whose words or drawing changed since fails the suite, and the
// hash of the file (`sha256`), whose start is the link's ?v=: a new picture is a new link, which X and Telegram fetch again.
// ⚠ X writes the page's title over the bottom left of the picture: nothing is drawn below SAFE_BOTTOM.
// An article without a picture keeps the site's shared one.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const W = 1200, H = 630
/** The lowest line anything is drawn on, in pixels. */
export const SAFE_BOTTOM = 530
export const CARD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stocks-web', 'og', 'articles')

/**
 * What each picture says: its category at the top right, up to four short lines (from line `quiet` on in the second,
 * quieter colour) and the drawing beside them (MOTIFS in scripts/og/article-cards.mjs). `alt` is the picture in words,
 * for a reader who cannot see it.
 * @typedef {{ label: string, lines: string[], quiet: number, motif: string, alt: string }} CardText
 * @type {Readonly<Record<string, CardText>>}
 */
export const CARD_TEXT = Object.freeze({
  'check-proof-of-stock-answers-yourself': { label: 'Verification', lines: ["Don't trust us.", 'Check the answer', 'yourself.'], quiet: 1, motif: 'overlap', alt: "Don't trust us. Check the answer yourself. Two engraved seals, one white and one blue, laid over each other." },
  'do-i-own-the-stock': { label: 'Ownership', lines: ['I bought', 'a stock token.', 'Do I own', 'the stock?'], quiet: 2, motif: 'certificate', alt: 'I bought a stock token. Do I own the stock? An engraved certificate whose line under "registered holder" is empty.' },
  'issuer-listed-meaning': { label: 'Verification', lines: ['On the', "issuer's list.", 'What does', 'that prove?'], quiet: 2, motif: 'list', alt: "On the issuer's list. What does that prove? A list of nine rows with one of them ticked." },
  'look-alike-wave-usar': { label: 'Look-alikes', lines: ['Same ticker.', 'Same name.', 'Not the same', 'token.'], quiet: 2, motif: 'lookalikes', alt: 'Same ticker. Same name. Not the same token. One large engraved seal and three small red copies in broken rings.' },
  'pay-per-call-or-30-day-key': { label: 'x402', lines: ['Pay per call,', 'or a 30-day', 'key?'], quiet: 1, motif: 'ways', alt: 'Pay per call, or a 30-day key? Separate strokes marked "per call", above one unbroken band marked "30-day key".' },
  'pre-trade-checklist-ai-agents': { label: 'Agents', lines: ['Nine checks', 'before your', 'agent buys.'], quiet: 1, motif: 'gates', alt: 'Nine checks before your agent buys. Nine gates in a row, with a bolt drawn through the first three.' },
  'stock-token-dividends-and-voting': { label: 'Ownership', lines: ['Where did', 'my dividend', 'go?'], quiet: 1, motif: 'steps', alt: 'Where did my dividend go? A line marked "shares per token" climbing in steps.' },
  'stock-token-issuer-bankruptcy': { label: 'Ownership', lines: ['What if', "the token's", 'issuer goes', 'bankrupt?'], quiet: 2, motif: 'layers', alt: "What if the token's issuer goes bankrupt? Three plates one above another: the token, the issuer as a broken red outline, and the shares." },
  'tokenized-stock-price-when-market-closed': { label: 'Markets', lines: ['Wall Street', 'is closed.', 'The token', "isn't."], quiet: 2, motif: 'hours', alt: "Wall Street is closed. The token isn't. Two price lines: while the market is closed the share's stays flat and the token's goes on moving." },
  'tokenized-stocks-agent-economy': { label: 'Agents', lines: ['When the buyer', 'is an agent,', 'who looks', 'first?'], quiet: 2, motif: 'dial', alt: 'When the buyer is an agent, who looks first? A 24-hour dial: agents go all the way round, 24 h, the regular session of the exchange covers a short arc, 6.5 h.' },
  'verify-tokenized-stock-contract': { label: 'Verification', lines: ['Is it the real', 'contract?', 'Compare all', '42 characters.'], quiet: 2, motif: 'characters', alt: "Is it the real contract? Compare all 42 characters. Two addresses of 42 characters, the issuer's and this one, with a single character different." },
  'what-we-got-wrong': { label: 'Track record', lines: ['What we', 'got wrong,', 'on the record.'], quiet: 2, motif: 'ledger', alt: 'What we got wrong, on the record. A ledger in which one entry is struck out and its correction stands under it.' },
  'why-trust-a-pre-trade-layer': { label: 'Track record', lines: ['A track record,', 'not a promise.'], quiet: 1, motif: 'growth', alt: 'A track record, not a promise. Growth rings, layer on layer, one of them red.' },
  'x402-explained-agent-pays-usdc': { label: 'x402', lines: ['How an agent', 'pays for one', 'API call.'], quiet: 1, motif: 'status402', alt: 'How an agent pays for one API call. A large engraved 402 over the words "payment required".' },
})

/** @typedef {{ png: Buffer, version: string, alt: string }} ArticleCard */

/**
 * The pictures on disk, by slug. A picture missing, or not named in cards.json, is left out: its article keeps the
 * site's shared one.
 * @param {string} [dir]
 * @returns {Map<string, ArticleCard>}
 */
export function loadArticleCards (dir = CARD_DIR) {
  /** @type {Map<string, ArticleCard>} */
  const out = new Map()
  /** @type {Record<string, { from: string, sha256: string }>} */
  let made = {}
  try { made = JSON.parse(fs.readFileSync(path.join(dir, 'cards.json'), 'utf8')) } catch (_) { return out }
  for (const [slug, text] of Object.entries(CARD_TEXT)) {
    const m = Object.hasOwn(made, slug) ? made[slug] : null
    if (!m || !/^[0-9a-f]{64}$/.test(m.sha256)) continue
    try { out.set(slug, { png: fs.readFileSync(path.join(dir, `${slug}.png`)), version: m.sha256.slice(0, 12), alt: text.alt }) } catch (_) { /* no picture: the shared one */ }
  }
  return out
}
