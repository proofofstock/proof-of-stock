// apps/stocks-impostor-card.mjs: the link-preview pictures of the Impostor Report (/impostors), 1200 by 630 PNG, drawn
// by the server from what it already holds: one for the report, one per case ("this look-alike against the issuer's
// token"). A repost on X, Telegram or Farcaster then shows a picture, not a bare link.
//
// How: a background prepared once in a browser (every frame, label and the logo; no figure, no ticker, no date) and a
// glyph atlas in the site's typefaces, both made by scripts/og/impostor-assets.mjs from LAYOUT below and kept under
// apps/stocks-web/og/. At serve time apps/stocks-png.mjs writes the changing text onto a copy of the background. One
// LAYOUT for both halves, so the text lands where the frames were drawn.
//
// ⚠ NEVER A LOOK-ALIKE'S OWN TEXT. A picture is a sentence of ours that a repost carries anywhere, read by people and by
//   models that read images. A look-alike appears by its contract address, what it copies (the issuer's symbol) and our
//   own words; its symbol and name, its creator's text (evm/core/stocks/untrusted-text.mjs), are never drawn.
// ⚠ NO DEPLOYER. Only the count of other listed look-alikes from the same deployer, as /api/impostors publishes it.
// ⚠ NO BUYER. A case whose look-alike was bought carries one line of ours, "M LIKELY REAL BUYERS PAID $X" (11.12: the
//   dollars of the likely real buyers only; boughtShort), from the
//   counts /api/impostors publishes (apps/stocks-impostor-buyers.mjs); nothing else of who bought it is drawn.
// ⚠ The atlas holds printable ASCII and … · ×; a character outside it is drawn as '?' (apps/stocks-png.mjs).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Canvas, loadAtlas } from './stocks-png.mjs'
import { boughtShort } from './stocks-impostor-buyers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ASSET_DIR = path.join(HERE, 'stocks-web', 'og')

export const W = 1200, H = 630
export const COLOURS = Object.freeze({ bg: '#08090c', panel: '#0e1015', line: '#1d2433', text: '#f2f4f8', dim: '#8b94a8', faint: '#788194', bad: '#ff6b6b', ok: '#4fd18b', accent: '#4d8bff' })

/**
 * The atlas styles: CSS font, and the characters each holds. The display and figure styles hold only what a ticker or a
 * count is written in, and the … that ends a cut one; every other style the printable ASCII, … · and ×.
 */
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '…·×'
export const STYLES = Object.freeze({
  display: { font: '700 104px Onest', chars: ' $?.-…ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' },
  figure: { font: '700 64px Onest', chars: ' ?,.+-%$…0123456789KMx' },
  title: { font: '500 40px Onest', chars: ASCII },
  value: { font: '500 27px Onest', chars: ASCII },
  mono: { font: '500 22px "Martian Mono"', chars: ASCII },
  small: { font: '500 17px "Martian Mono"', chars: ASCII },
  // The small capitals of every label, spaced as the background's own labels are (CSS letter-spacing, canvas letterSpacing).
  caps: { font: '600 16px "Martian Mono"', spacing: '1.6px', chars: ASCII },
})

/** Where everything is. The background draws the frames and the static words; the server writes the rest at these points. */
export const LAYOUT = Object.freeze({
  pad: 56,
  header: { h: 88, baseline: 54 },
  footer: { rule: 566, baseline: 608 },
  case: {
    kicker: 136, headline: 238,
    // The stamp beside the ticker: "not the issuer's token", drawn by the background.
    stamp: { x: 822, y: 160, w: 322, h: 58 },
    // Who bought it, under the stamp, right-aligned, only when someone did (drawn by the server, not the background).
    bought: 254,
    panels: { top: 274, h: 262, gap: 24, rows: [352, 404, 456, 508], labelDx: 30, valueDx: 216 },
  },
  report: {
    title: 196, sub: 246,
    stats: { top: 286, h: 132, gap: 16, value: 362, label: 400 },
    top: { label: 470, chips: 520 },
  },
})

/** The two panels of a case: the look-alike on the left, the issuer's token on the right. */
export function panelBoxes () {
  const { pad } = LAYOUT, p = LAYOUT.case.panels
  const w = (W - pad * 2 - p.gap) / 2
  return [{ x: pad, y: p.top, w, h: p.h }, { x: pad + w + p.gap, y: p.top, w, h: p.h }]
}
/** The three boxes of figures on the report card. */
export function statBoxes () {
  const { pad } = LAYOUT, s = LAYOUT.report.stats
  const w = (W - pad * 2 - s.gap * 2) / 3
  return [0, 1, 2].map((i) => ({ x: pad + i * (w + s.gap), y: s.top, w, h: s.h }))
}

export const CASE_LABELS = Object.freeze({ left: ['Contract', 'Copies', 'First seen', 'Same deployer'], right: ['Contract', 'Symbol', 'Listed by', 'Name'] })
export const STAT_LABELS = Object.freeze(['Look-alikes on the list', 'Flagged in the last 7 days', 'Stocks imitated'])

let assets = null
/** The background pictures and the atlas, read once. null when they are missing: the page then has no picture. */
export function cardAssets (dir = ASSET_DIR) {
  if (assets && assets.dir === dir) return assets.value
  let value = null
  try {
    const atlas = loadAtlas(fs.readFileSync(path.join(dir, 'glyphs.png')), JSON.parse(fs.readFileSync(path.join(dir, 'glyphs.json'), 'utf8')))
    value = { atlas, case: fs.readFileSync(path.join(dir, 'impostor-case.png')), report: fs.readFileSync(path.join(dir, 'impostor-report.png')) }
  } catch (_) { value = null }
  assets = { dir, value }
  return value
}

const short = (a) => (/^0x[0-9a-f]{40}$/.test(String(a)) ? `${a.slice(0, 6)}…${a.slice(-4)}` : 'n/a')
const day = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : 'unknown' }
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** "08 DEC 2026", the date stamp in the header. */
export const stamp = (t) => { const d = new Date(t); return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` }
/** A ticker as a cashtag when it is plain letters, else as written. Issuer text only. */
export const cashtag = (t) => (/^[A-Z]{1,6}$/.test(String(t || '')) ? '$' + t : String(t || '?'))

function header (c, { now }) {
  const { pad, header: h } = LAYOUT
  c.text('caps', 'AS OF ' + stamp(now), W - pad, h.baseline, COLOURS.dim, { align: 'right' })
}
function footer (c, { host }) {
  const { pad, footer: f } = LAYOUT
  c.text('mono', `${host}/impostors`, W - pad, f.baseline, COLOURS.accent, { align: 'right', max: 560 })
}

/** What a look-alike copies, in our words: the issuer's symbol, never the look-alike's own. */
export function copiesWords (kind, imitates) {
  if (kind === 'registry_symbol') return `the symbol ${imitates || '?'}`
  if (kind === 'registry_name') return 'the company name'
  if (kind === 'issuer_name_suffix') return 'the issuer\'s naming'
  return 'a listed token'
}

/**
 * One case: the look-alike against the issuer's token.
 * @param {object} p
 * @param {object} p.row     reportRows()'s row (apps/stocks-impostors-page.mjs)
 * @param {string} p.host    the site's host, for the footer
 * @param {number} p.now
 * @param {object} [p.assets] cardAssets()
 * @returns {Buffer|null}    PNG bytes, or null without the assets
 */
export function caseCard ({ row, host, now, assets: a = cardAssets() }) {
  if (!a) return null
  const c = new Canvas(a.case, a.atlas)
  const { pad } = LAYOUT, L = LAYOUT.case
  header(c, { now })
  c.text('caps', `LOOK-ALIKE ON ${String(row.chain_label).toUpperCase()}`, pad, L.kicker, COLOURS.bad)
  const bought = boughtShort(row)
  const boughtW = bought ? Math.min(c.measure('caps', bought.toUpperCase()), W - pad * 2 - 360) : 0
  c.text('display', cashtag(row.ticker || row.imitates), pad - 4, L.headline, COLOURS.text, { max: Math.min(L.stamp.x, W - pad - boughtW) - pad - 24 })
  if (bought) c.text('caps', bought.toUpperCase(), W - pad, L.bought, COLOURS.bad, { align: 'right', max: W - pad * 2 - 360 })
  const [left, right] = panelBoxes()
  const p = L.panels
  const lv = [short(row.address), copiesWords(row.kind, row.imitates), day(row.first_seen_at), row.same_deployer == null ? 'not known' : row.same_deployer === 0 ? 'no other on the list' : `${row.same_deployer} more on the list`]
  const rv = row.real
    ? [short(row.real.address), row.real.symbol || '?', row.issuer_label, String(row.real.name || '?').replace(/\s+Robinhood Token$/i, '')]
    : ['not on the list now', row.imitates || '?', row.issuer_label, '?']
  const mono = [true, false, true, false]
  for (let i = 0; i < 4; i++) {
    c.text(mono[i] ? 'mono' : 'value', lv[i], left.x + p.valueDx, p.rows[i], i === 0 ? COLOURS.bad : COLOURS.text, { max: left.w - p.valueDx - 24 })
    c.text(mono[i] && row.real ? 'mono' : 'value', rv[i], right.x + p.valueDx, p.rows[i], i === 0 && row.real ? COLOURS.ok : COLOURS.text, { max: right.w - p.valueDx - 24 })
  }
  footer(c, { host })
  return c.png()
}

/**
 * The report: three figures and the most copied stocks.
 * @param {object} p
 * @param {object} p.summary  reportSummary() (apps/stocks-impostors-page.mjs)
 * @param {string[]} [p.read]   the chains whose list was read, by name
 * @param {string[]} [p.unread] the chains whose list was not: named on the picture, which then never says "no look-alike"
 *                              (post-deploy audit of #439, 09.12)
 */
export function reportCard ({ summary, host, now, read = [], unread = [], assets: a = cardAssets() }) {
  if (!a) return null
  const c = new Canvas(a.report, a.atlas)
  const { pad } = LAYOUT, R = LAYOUT.report
  header(c, { now })
  const figures = [summary.listed, summary.week, summary.stocks].map((n) => (Number.isFinite(n) ? n.toLocaleString('en-US') : '?'))
  statBoxes().forEach((b, i) => c.text('figure', figures[i], b.x + 28, R.stats.value, i === 1 && summary.week ? COLOURS.bad : COLOURS.text, { max: b.w - 56 }))
  let x = pad
  for (const t of (summary.top || []).slice(0, 5)) {
    const chip = `${cashtag(t.ticker)} ×${t.count}`
    const w = c.measure('mono', chip)
    if (x + w + 28 > W - pad) break
    c.fill(x, R.top.chips - 30, w + 28, 44, COLOURS.panel, 1)
    c.fill(x, R.top.chips - 30, 3, 44, COLOURS.bad, 1)
    c.text('mono', chip, x + 15, R.top.chips, COLOURS.text)
    x += w + 28 + 12
  }
  if (unread.length) c.text('caps', `${unread.join(' and ')} not read: figures for ${read.join(' and ') || 'none'} only`.toUpperCase(), W - pad, R.top.label, COLOURS.bad, { align: 'right', max: W - pad * 2 - 300 })
  if (!(summary.top || []).length) c.text('value', unread.length ? `Not known right now: ${unread.join(' and ')} is not read.` : 'No look-alike on the list right now.', pad, R.top.chips, COLOURS.dim)
  footer(c, { host })
  return c.png()
}
