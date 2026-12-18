// @ts-check
// apps/stocks-token-card.mjs: the link-preview picture of one share's page (/token/NVDA), 1200 by 630 PNG: the ticker,
// the verdict on the issuers' lists, the look-alikes flagged for it and the date the verdict was drawn (17.12, owner:
// "4: per-token OG images"). Until then every /token page shared the site's og.png, so a repost of $NVDA and of $TSLA
// looked the same.
//
// Drawn the way the Impostor Report's pictures are (apps/stocks-impostor-card.mjs): a background made once in a browser
// (scripts/og/token-assets.mjs → apps/stocks-web/og/token.png) and the same glyph atlas, with the changing text written
// on a copy by apps/stocks-png.mjs. One LAYOUT for both halves.
//
// ⚠ DRAWN ONCE PER VERDICT, NEVER PER REQUEST. What the picture shows is reduced to a verdict (tokenVerdict), and the
//   verdict to a signature (its hash). A picture is drawn only for a signature not drawn before, kept on disk under that
//   signature, and its link carries the signature (?v=), so a changed verdict is a new link that X and Telegram fetch
//   again, and an unchanged one is never drawn twice. The price and the premium are left out on purpose: they move by
//   the minute, and a picture that carried them would be redrawn by the minute.
// ⚠ A CRAWLER CANNOT KEEP THE PROCESS DRAWING. At most DRAWS_PER_MIN fresh drawings a minute; past that the caller
//   serves the site's shared picture (og.png), which is what every token page showed before.
// ⚠ OUR WORDS AND THE ISSUER'S ONLY. A look-alike is counted, never named: its symbol and name are its creator's text
//   (evm/core/stocks/untrusted-text.mjs). The ticker, the symbols and the company name come from the issuers' lists.
// ⚠ The date is the day this verdict was first drawn (kept in the index beside the picture), not the day it is served.
// ⚠ NO CONTRACT ADDRESS ON THE PICTURE (outside audit, 17.12). A shortened address (6 + 4 hex) can be matched by a
//   vanity address in hours, and a screenshot of the card would then vouch for a fake; the whole address is unreadable
//   in a preview. The picture shows the ticker, the issuers, the chains and our verdict; the address is on the page,
//   where it can be copied. The address stays in the verdict, so a contract the issuer rotates is a new link.
// ⚠ NO ALL-CLEAR FROM A LIST NOT READ. "None flagged in the last 14 days" is drawn only when every chain's issuer list and every
//   chain's look-alike list was read lately; otherwise the line says not checked, and the badge is never green.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Canvas, loadAtlas } from './stocks-png.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ASSET_DIR = path.join(HERE, 'stocks-web', 'og')

export const W = 1200, H = 630
/** A layout change bumps this, so every picture drawn with the old one is drawn again once. */
export const CARD_VERSION = 1
export const COLOURS = Object.freeze({ bg: '#08090c', panel: '#0e1015', line: '#1d2433', text: '#f2f4f8', dim: '#8b94a8', faint: '#788194', bad: '#ff6b6b', ok: '#4fd18b', warn: '#f5b94a', accent: '#4d8bff' })

/** Fresh drawings a minute, at most, across all tokens. */
export const DRAWS_PER_MIN = 20
/** A verdict drawn before whose picture is no longer kept (memory evicted it, the disk lost it) is drawn again at most
 *  this often per ticker, so cycling signed links can never keep the process drawing (outside audit, 17.12). */
export const REDRAW_EVERY_MS = 10 * 60e3
/** Pictures kept in memory beside the disk; without a disk this many are all that is kept. */
export const MEM_MAX = 64
/** Versions of a share drawn as rows; more are summed up on the last row. */
export const ROWS_MAX = 4

export const LAYOUT = Object.freeze({
  pad: 56,
  header: { h: 88, baseline: 54 },
  footer: { rule: 566, baseline: 608 },
  kicker: 136,
  headline: 238,
  badge: { x: 740, y: 150, w: 404, h: 64, baseline: 192 },
  lookalikes: 254,
  panel: { top: 278, h: 262, labels: 318, rows: [370, 416, 462, 508] },
  // The columns of the versions' table, by their left edge; the status is right-aligned to the panel's inner edge.
  cols: { token: 86, issuer: 340, chain: 600, statusRight: 1114 },
})
export const COLUMN_LABELS = Object.freeze({ token: 'Token', issuer: 'Issuer', chain: 'Chain', statusRight: 'Status' })

const CHAIN_LABEL = Object.freeze(/** @type {Record<string, string>} */ ({ base: 'Base', robinhood: 'Robinhood Chain' }))
const ISSUER_LABEL = Object.freeze(/** @type {Record<string, string>} */ ({ coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari' }))
/** What the cache accepts as a ticker, and so as part of a file name: the page's own, one regex for both. */
export { TICKER_RE } from './stocks-token-page.mjs'
import { TICKER_RE } from './stocks-token-page.mjs'
import { PUBLIC_WINDOW_DAYS } from './stocks-impostors-public.mjs'

/**
 * The verdict, a closed set (trust rigor, 12.12: closed enums, never free text in a field a machine reads):
 *   listed        every version on an issuer's list is live
 *   listed_paused at least one live, at least one paused by its issuer
 *   paused        every version on a list is paused by its issuer
 *   listed_held   at least one live, at least one a new listing we hold back (and none paused)
 *   held          only new listings we hold back until they are confirmed (evm/core/stocks/listing-hold.mjs)
 * A paused version outranks a held one: "paused" whenever none is live and one is paused.
 * @typedef {'listed' | 'listed_paused' | 'listed_held' | 'paused' | 'held'} VerdictCode
 */
export const VERDICT_CODES = Object.freeze(/** @type {VerdictCode[]} */ (['listed', 'listed_paused', 'listed_held', 'paused', 'held']))
const VERDICT = Object.freeze(/** @type {Record<VerdictCode, { words: string, tone: 'ok' | 'warn' }>} */ ({
  listed: { words: 'Issuer-listed', tone: 'ok' },
  listed_paused: { words: 'Listed, partly paused', tone: 'warn' },
  listed_held: { words: 'Listed, part held back', tone: 'warn' },
  paused: { words: 'Paused by the issuer', tone: 'warn' },
  held: { words: 'On hold: not confirmed', tone: 'warn' },
}))
/** A row's status, closed: anything versionsOf() does not give is "unknown", drawn as not checked, never as held. */
const ROW_STATUSES = Object.freeze(['listed', 'paused', 'held', 'unknown'])
const STATUS_WORDS = Object.freeze(/** @type {Record<string, string>} */ ({ listed: 'listed', paused: 'paused', held: 'on hold', unknown: 'not checked' }))

/**
 * One version as versionsOf() gives it (apps/stocks-token-page.mjs); only these fields are read.
 * @typedef {{ chain: string, issuer: string, symbol: string, address: string, status: string, name?: string | null, [k: string]: unknown }} Version
 */
/**
 * What the picture shows, and nothing else: the signature is the hash of exactly this.
 * @typedef {object} Verdict
 * @property {string} ticker
 * @property {string | null} name
 * @property {VerdictCode} code
 * @property {{ symbol: string, issuer: string, chain: string, address: string, status: string }[]} rows
 * @property {number} more                 versions not drawn as rows
 * @property {number | null} lookalikes    look-alikes flagged; null when any chain's list of them could not be given
 * @property {string[]} unchecked          chains (or "Ondo on Robinhood Chain") whose issuer list was not read lately
 */

/**
 * The verdict of a share from what its page already holds. null when no version is on any list (no page, no picture).
 * @param {object} p
 * @param {string} p.ticker
 * @param {string | null} [p.name]
 * @param {Version[]} p.versions
 * @param {{ items: unknown[], unavailable: string[] }} [p.lookalikes]  lookalikesOf()
 * @param {string[] | null} [p.missing]                  chains whose issuer list is not fresh; unset reads as not checked
 * @param {{ chain: string, issuer: string }[] | null} [p.staleCo]  co-issuer lists not fresh; unset reads as not checked
 * @returns {Verdict | null}
 */
export function tokenVerdict ({ ticker, name = null, versions, lookalikes, missing = null, staleCo = null }) {
  const vs = (Array.isArray(versions) ? versions : []).map((v) => ({ ...v, status: ROW_STATUSES.includes(v.status) ? v.status : 'unknown' }))
  const n = (/** @type {string} */ s) => vs.filter((v) => v.status === s).length
  const listed = n('listed'), paused = n('paused'), held = n('held')
  // A share none of whose versions has a status we know gets no picture: the page says what is known.
  if (!listed && !paused && !held) return null
  /** @type {VerdictCode} */
  const code = listed ? (paused ? 'listed_paused' : held ? 'listed_held' : 'listed') : paused ? 'paused' : 'held'
  const shown = vs.length > ROWS_MAX ? vs.slice(0, ROWS_MAX - 1) : vs
  // A caller that says nothing about the lists' freshness has not checked them (outside audit, 17.12).
  const unchecked = [
    ...(Array.isArray(missing) ? missing.map((c) => CHAIN_LABEL[c] || c) : ['Issuer lists']),
    ...(Array.isArray(staleCo) ? staleCo.map((x) => `${ISSUER_LABEL[x.issuer] || x.issuer} on ${CHAIN_LABEL[x.chain] || x.chain}`) : ['Co-issuer lists']),
    // A version of no known status, drawn or summed up in "+ N more": the badge is never green over it.
    ...(vs.some((v) => v.status === 'unknown') ? ['A version'] : []),
  ]
  // Counted only when every chain's look-alike list was given and every chain's issuer list read: a count with one
  // missing would read as the whole count, and no list at all is no count, never a zero (outside review, 17.12).
  const given = Boolean(lookalikes && Array.isArray(lookalikes.items) && Array.isArray(lookalikes.unavailable) && !lookalikes.unavailable.length && Array.isArray(missing) && !missing.length && Array.isArray(staleCo) && !staleCo.length)
  return {
    ticker: String(ticker),
    name: name ? String(name).replace(/\s+Robinhood Token$/i, '') : null,
    code,
    rows: shown.map((v) => ({ symbol: String(v.symbol || '?'), issuer: String(v.issuer || '?'), chain: String(v.chain || '?'), address: String(v.address || '').toLowerCase(), status: v.status })),
    more: vs.length - shown.length,
    lookalikes: given && lookalikes ? lookalikes.items.length : null,
    unchecked,
  }
}

/**
 * The signature of a verdict: the first 16 hex of the sha256 of its JSON with the layout's version, and `salt`: what
 * else the picture is drawn from (the background, the atlas, the host), so a new look is a new link too.
 */
export function verdictSig (/** @type {Verdict} */ v, salt = '') {
  return crypto.createHash('sha256').update(JSON.stringify([CARD_VERSION, salt, v.ticker, v.name, v.code, v.rows, v.more, v.lookalikes, v.unchecked])).digest('hex').slice(0, 16)
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** "17 DEC 2026". */
export const stamp = (/** @type {number} */ t) => { const d = new Date(t); return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` }
const cashtag = (/** @type {string} */ t) => (/^[A-Z]{1,6}$/.test(t) ? '$' + t : t)

/** The lists not read, short enough for the line above the badge: one by name, more by count. */
export function uncheckedWords (/** @type {string[]} */ u) {
  return u.length === 1 ? `${u[0]} not checked now` : `${u.length} lists not checked now`
}

/**
 * The look-alike line under the badge, in our words. The count covers look-alikes first seen in the public window only
 * (owner, 17.12), so the words say so: an older look-alike still traded is not in it (outside audit, 17.12).
 */
export function lookalikeWords (/** @type {number | null} */ n) {
  if (n == null) return 'Look-alikes: not checked right now'
  const span = `in the last ${PUBLIC_WINDOW_DAYS} days`
  if (n === 0) return `None flagged ${span}`
  return n === 1 ? `1 look-alike flagged ${span}` : `${n} look-alikes flagged ${span}`
}

/** What the picture says, for og:image:alt and twitter:image:alt. */
export function verdictAlt (/** @type {Verdict} */ v, /** @type {number} */ at) {
  const chains = [...new Set(v.rows.filter((r) => r.status === 'listed').map((r) => CHAIN_LABEL[r.chain] || r.chain))]
  return `${v.ticker}${v.name ? ` (${v.name})` : ''} stock tokens: ${VERDICT[v.code].words}${chains.length ? ` on ${chains.join(' and ')}` : ''}. ${lookalikeWords(v.lookalikes)}.${v.unchecked.length ? ` ${v.unchecked.join(' and ')} not checked right now.` : ''} As of ${stamp(at).toLowerCase().replace(/^(\d+) (\w)(\w+)/, (_, d, a, b) => `${d} ${a.toUpperCase()}${b}`)}.`
}

/** @typedef {{ atlas: any, background: Buffer, salt?: string }} CardAssets */
/** @type {{ dir: string, value: CardAssets | null } | null} */
let assets = null
/** The background and the atlas, read once. null when either is missing: the page then keeps the shared picture, and
 *  the reason is logged once (a deploy without token.png or the glyphs is said, never silent). */
export function tokenCardAssets (dir = ASSET_DIR, log = (/** @type {string} */ m) => console.error(m)) {
  if (assets && assets.dir === dir) return assets.value
  /** @type {CardAssets | null} */
  let value = null
  try {
    const glyphs = fs.readFileSync(path.join(dir, 'glyphs.png')), map = fs.readFileSync(path.join(dir, 'glyphs.json'))
    const atlas = loadAtlas(glyphs, JSON.parse(map.toString('utf8')))
    const background = fs.readFileSync(path.join(dir, 'token.png'))
    // The salt of every signature: the bytes the picture is drawn from, so a redrawn atlas of the same size is a new link.
    value = { atlas, background, salt: crypto.createHash('sha256').update(background).update(glyphs).update(map).digest('hex') }
  } catch (e) {
    value = null
    log(`[token-cards] share pictures off, the assets are not readable: ${String(/** @type {Error} */ (e).message).slice(0, 200)}`)
  }
  assets = { dir, value }
  return value
}

/**
 * The colours a verdict is drawn in: green only when everything behind it was read, the issuers' lists and the
 * look-alike lists alike, and every version is listed. Exported so a test reads the colour, not only the alt text.
 * @param {Verdict} v
 * @returns {{ badge: 'ok' | 'warn', rows: ('ok' | 'warn')[] }}
 */
export function cardTones (v) {
  // unchecked already names every list not read: missing issuer lists, stale co-issuer lists (staleCo) and versions of
  // no known status; the look-alike lists are the one not in it.
  const allRead = !v.unchecked.length && v.lookalikes != null
  return {
    badge: VERDICT[v.code].tone === 'ok' && allRead && v.rows.every((r) => r.status === 'listed') ? 'ok' : 'warn',
    rows: v.rows.map((r) => (r.status === 'listed' && allRead ? 'ok' : 'warn')),
  }
}

/**
 * The picture of one verdict.
 * @param {object} p
 * @param {Verdict} p.verdict
 * @param {string} p.host        the site's host, for the footer
 * @param {number} p.at          the day the verdict was first drawn
 * @param {CardAssets | null} [p.assets]
 * @returns {Buffer | null}      PNG bytes, or null without the assets
 */
export function tokenCard ({ verdict: v, host, at, assets: a = tokenCardAssets() }) {
  if (!a) return null
  const c = new Canvas(a.background, a.atlas)
  const L = LAYOUT, { pad } = L, col = L.cols
  // A list not read never leaves the badge green: what it says holds for the lists read only (outside review, 17.12).
  const tones = cardTones(v)
  const tone = COLOURS[tones.badge]
  c.text('caps', 'VERDICT AS OF ' + stamp(at), W - pad, L.header.baseline, COLOURS.dim, { align: 'right' })
  if (v.name) c.text('caps', v.name.toUpperCase(), pad, L.kicker, COLOURS.dim, { max: L.badge.x - pad - 24 })
  if (v.unchecked.length) c.text('caps', uncheckedWords(v.unchecked).toUpperCase(), W - pad, L.kicker, COLOURS.warn, { align: 'right', max: W - L.badge.x })
  c.text('display', cashtag(v.ticker), pad - 4, L.headline, COLOURS.text, { max: L.badge.x - pad - 24 })
  const b = L.badge
  c.fill(b.x, b.y, b.w, b.h, tone, 0.12)
  c.fill(b.x, b.y, 4, b.h, tone, 1)
  c.text('value', VERDICT[v.code].words, b.x + 24, b.baseline, tone, { max: b.w - 40 })
  c.text('caps', lookalikeWords(v.lookalikes).toUpperCase(), W - pad, L.lookalikes, v.lookalikes ? COLOURS.bad : v.lookalikes == null ? COLOURS.warn : COLOURS.dim, { align: 'right', max: W - pad * 2 - 300 })
  v.rows.forEach((r, i) => {
    const y = L.panel.rows[i]
    c.text('value', r.symbol, col.token, y, COLOURS.text, { max: col.issuer - col.token - 16 })
    c.text('value', ISSUER_LABEL[r.issuer] || r.issuer, col.issuer, y, COLOURS.text, { max: col.chain - col.issuer - 16 })
    c.text('value', CHAIN_LABEL[r.chain] || r.chain, col.chain, y, COLOURS.text, { max: col.statusRight - col.chain - 160 })
    // Green only for a listed row on a chain whose lists were read: "Base not checked now" never sits over a green LISTED.
    const rowOk = tones.rows[i] === 'ok'
    c.text('caps', (STATUS_WORDS[r.status] || 'not checked').toUpperCase(), col.statusRight, y, rowOk ? COLOURS.ok : COLOURS.warn, { align: 'right' })
  })
  if (v.more) c.text('value', `+ ${v.more} more on the page`, col.token, L.panel.rows[v.rows.length], COLOURS.dim)
  c.text('mono', `${host}/token/${v.ticker}`, W - pad, L.footer.baseline, COLOURS.accent, { align: 'right', max: 560 })
  return c.png()
}

/**
 * @typedef {object} TokenCards
 * @property {boolean} enabled
 * @property {(v: Verdict) => { sig: string, at: number }} stampOf       the signature, and the day it was first drawn (now when never)
 * @property {(v: Verdict, o?: { draw?: boolean }) => { png: Buffer, at: number, drawn: boolean } | null} get  null: not drawn (not asked to, over budget, no assets)
 * @property {() => { cached: number, drawsLastMinute: number }} stats
 */

/**
 * The cache of token pictures: one per ticker, under the signature of its verdict. With `dir`, on disk (index.json and
 * <TICKER>-<sig>.png), so a restart draws nothing it drew before; without, in memory only, at most MEM_MAX.
 * @param {object} p
 * @param {string | null} [p.dir]
 * @param {string} p.host
 * @param {() => number} [p.now]
 * @param {CardAssets | null} [p.assets]
 * @param {number} [p.drawsPerMin]
 * @param {(m: string) => void} [p.log]
 * @param {(o: { verdict: Verdict, host: string, at: number, assets: CardAssets | null }) => Buffer | null} [p.draw]  for tests
 * @returns {TokenCards}
 */
export function createTokenCards ({ dir = null, host, now = Date.now, assets: a = tokenCardAssets(), drawsPerMin = DRAWS_PER_MIN, log = () => {}, draw = tokenCard }) {
  /** @type {Map<string, { sig: string, at: number }>} */
  const index = new Map()
  /** @type {Map<string, { sig: string, at: number, png: Buffer }>} */
  const mem = new Map()
  /** @type {number[]} */
  const draws = []
  let usable = Boolean(dir)
  const indexFile = dir ? path.join(dir, 'index.json') : ''
  /** @type {Map<string, number>} when each ticker's kept verdict was last drawn again (REDRAW_EVERY_MS) */
  const redrawn = new Map()
  const salt = a ? crypto.createHash('sha256').update(a.salt || a.background).update(host).digest('hex') : ''
  const PNG_NAME = /^[A-Z0-9][A-Z0-9.-]{0,11}-[0-9a-f]{16}\.png$/
  if (dir) {
    try {
      fs.mkdirSync(dir, { recursive: true })
      const j = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
      for (const [t, e] of Object.entries(j && j.tokens || {})) if (TICKER_RE.test(t) && e && /^[0-9a-f]{16}$/.test(e.sig) && Number.isFinite(e.at)) index.set(t, { sig: e.sig, at: e.at })
    } catch (e) {
      const err = /** @type {NodeJS.ErrnoException} */ (e)
      if (err && err.code !== 'ENOENT') {
        log(`[token-cards] index not read: ${String(err.message).slice(0, 200)}`)
        // An index that is there and does not parse is rebuilt from the pictures themselves: each ticker's newest file
        // stays, with its file time as the day it was drawn; an older one of the same ticker is an orphan and goes. A read
        // that failed for another reason (access, a race) touches nothing.
        if (err instanceof SyntaxError) {
          let names = /** @type {string[]} */ ([])
          try { names = fs.readdirSync(/** @type {string} */ (dir)) } catch (_) { /* a folder not listable is not ours */ }
          /** @type {Map<string, { sig: string, at: number, file: string }[]>} */
          const byTicker = new Map()
          for (const f of names) {
            if (!PNG_NAME.test(f)) continue
            const m = /^(.+)-([0-9a-f]{16})\.png$/.exec(f)
            let at = NaN
            try { at = fs.statSync(path.join(/** @type {string} */ (dir), f)).mtimeMs } catch (_) { continue }
            if (!m || !TICKER_RE.test(m[1]) || !Number.isFinite(at)) continue
            byTicker.set(m[1], [...(byTicker.get(m[1]) || []), { sig: m[2], at, file: f }])
          }
          for (const [t, files] of byTicker) {
            files.sort((x, y) => y.at - x.at)
            index.set(t, { sig: files[0].sig, at: Math.floor(files[0].at) })
            for (const old of files.slice(1)) { try { fs.rmSync(path.join(/** @type {string} */ (dir), old.file), { force: true }) } catch (_) { /* the next one */ } }
          }
          log(`[token-cards] index rebuilt from ${index.size} picture(s)`)
          try { saveIndex() } catch (_) { /* written again at the next drawing */ }
        }
      }
      try { fs.mkdirSync(/** @type {string} */ (dir), { recursive: true }) } catch (_) { usable = false; log('[token-cards] no cache folder: memory only') }
    }
  }
  const fileOf = (/** @type {string} */ t, /** @type {string} */ sig) => path.join(/** @type {string} */ (dir), `${t}-${sig}.png`)
  function saveIndex () {
    const tmp = `${indexFile}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: CARD_VERSION, tokens: Object.fromEntries(index) }))
    fs.renameSync(tmp, indexFile)
  }
  function remember (/** @type {string} */ t, /** @type {{ sig: string, at: number, png: Buffer }} */ e) {
    mem.delete(t); mem.set(t, e)
    while (mem.size > MEM_MAX) mem.delete(/** @type {string} */ (mem.keys().next().value))
  }
  function stampOf (/** @type {Verdict} */ v) {
    const sig = verdictSig(v, salt)
    const e = index.get(v.ticker)
    return { sig, at: e && e.sig === sig ? e.at : now() }
  }
  /** The picture: from memory or disk; drawn only when `draw` is true (a request on the signed link) and in budget. */
  function get (/** @type {Verdict} */ v, { draw: mayDraw = true } = {}) {
    if (!a || !TICKER_RE.test(v.ticker)) return null
    const t = v.ticker, sig = verdictSig(v, salt)
    const m = mem.get(t)
    if (m && m.sig === sig) { remember(t, m); return { png: m.png, at: m.at, drawn: false } }
    const e = index.get(t)
    if (usable && e && e.sig === sig) {
      try { const png = fs.readFileSync(fileOf(t, sig)); remember(t, { sig, at: e.at, png }); return { png, at: e.at, drawn: false } } catch (_) { /* drawn again below */ }
    }
    if (!mayDraw) return null
    const tn = now()
    // Drawn before and lost since: drawn again once per REDRAW_EVERY_MS at most; meanwhile the shared picture.
    if (e && e.sig === sig) {
      const last = redrawn.get(t)
      // A clock stepped back is no reason to wait: only a redraw in the last REDRAW_EVERY_MS, by this clock, holds.
      if (last !== undefined && tn >= last && tn - last < REDRAW_EVERY_MS) return null
    } else redrawn.delete(t) // a new verdict starts with no redraw held against it
    // Stamps older than a minute go, and so do stamps ahead of this clock: a clock stepped back (NTP, a suspend) would
    // otherwise keep them as the last minute's and refuse every drawing until it passed them (outside audit, 17.12).
    for (let i = draws.length - 1; i >= 0; i--) if (tn - draws[i] > 60e3 || draws[i] > tn) draws.splice(i, 1)
    if (draws.length >= drawsPerMin) return null
    draws.push(tn)
    if (e && e.sig === sig) { redrawn.set(t, tn); if (redrawn.size > 5000) redrawn.delete(/** @type {string} */ (redrawn.keys().next().value)) }
    // A verdict seen before keeps its first day when only its picture was lost (a file removed by hand).
    const at = e && e.sig === sig ? e.at : tn
    const png = draw({ verdict: v, host, at, assets: a })
    if (!png) return null
    remember(t, { sig, at, png })
    // The index holds every verdict's first day, on disk or not, so a picture redrawn after it left memory keeps its day.
    const old = index.get(t)
    index.set(t, { sig, at })
    if (usable) {
      try {
        fs.writeFileSync(fileOf(t, sig), png)
        saveIndex()
        // The old picture goes only once the index no longer names it.
        if (old && old.sig !== sig) fs.rmSync(fileOf(t, old.sig), { force: true })
      } catch (err) { log(`[token-cards] not kept on disk: ${String(/** @type {Error} */ (err).message).slice(0, 200)}`) }
    }
    return { png, at, drawn: true }
  }
  return { enabled: Boolean(a), stampOf, get, stats: () => ({ cached: usable ? index.size : mem.size, drawsLastMinute: draws.length }) }
}
