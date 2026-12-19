// scripts/stocks/fetch-logos.mjs: the company logos /scan shows on ORIGINAL cards, fetched from the issuers' own lists
// into apps/stocks-web/logos/ (apps/stocks-logos.mjs says how they are used and why only there).
//
// Run by hand when the lists grow: node scripts/stocks/fetch-logos.mjs [--dry]
// Then commit the folder. It never reaches the public repository (scripts/export-public.sh drops it).
//
// For every ISIN on Coinbase's list on Base, Robinhood's list and Ondo's list for Robinhood Chain, the image is, in order:
//   1. Coinbase's own `icon_url` for that ISIN (the issuer's image of the share)
//   2. Ondo's own png link for that ISIN (any row of its list)
//   3. none: the card keeps its plain look.
// Robinhood's `logoUrl` is one generic image for every token (read 20.12.2026), so it is never used.
//
// ⚠ ONLY THE ISSUERS' OWN HOSTS. An image URL is fetched only over https from a host in IMAGE_HOSTS, with a size cap and a
//   timeout; a redirect elsewhere is refused. Every image is decoded and written again (apps/stocks-logos.mjs
//   sanitiseLogo): nothing of the source file is stored but its pixels, at 64×64.
// ⚠ NO THIRD-PARTY URL IS KEPT. manifest.json names, per ISIN, the file, the source issuer and the file's hash: never the
//   URL it came from, so nothing in the page or the folder points at another host.
// ⚠ A FAILED LIST IS NO RUN. A list that does not read stops the run before anything is written: a short run would
//   silently drop logos that were fine.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ONDO_ADDRESSES_URL, ondoCsvUrlOf, parseCsv } from '../../evm/core/stocks/registries.mjs'
import { LOGO_DIR, SIZE, SOURCE_MAX_BYTES, ISIN_RE, sanitiseLogo } from '../../apps/stocks-logos.mjs'

export const IMAGE_HOSTS = Object.freeze({ coinbase: ['api.coinbase.com', 'metadata.coinbase.com'], ondo: ['cdn.ondo.finance'] })
const TIMEOUT_MS = 20_000
const JSON_MAX = 8 * 1024 * 1024

/** An image URL from an issuer's list, if it may be fetched: https, on that issuer's own host. Pure. */
export function imageUrlOk (source, url) {
  try { const u = new URL(url); return u.protocol === 'https:' && !u.username && !u.password && (IMAGE_HOSTS[source] || []).includes(u.hostname) } catch (_) { return false }
}

/**
 * Which image each ISIN takes. Pure: the lists in, { isin → { source, url } } out, Coinbase before Ondo, and only ISINs
 * some list we read names for a token we show (Coinbase on Base, Robinhood, Ondo on Robinhood Chain).
 * @param {{coinbase: Array<{isin, icon_url}>, robinhood: Array<{isin}>, ondo: Array<object>}} lists
 */
export function pickLogos ({ coinbase = [], robinhood = [], ondo = [] }) {
  const want = new Set()
  const cb = new Map(), on = new Map()
  for (const t of coinbase) if (ISIN_RE.test(t.isin || '')) { want.add(t.isin); if (!cb.has(t.isin) && imageUrlOk('coinbase', t.icon_url)) cb.set(t.isin, t.icon_url) }
  for (const t of robinhood) if (ISIN_RE.test(t.isin || '')) want.add(t.isin)
  for (const r of ondo) {
    const isin = r.ISIN
    if (!ISIN_RE.test(isin || '')) continue
    if (/^0x[0-9a-fA-F]{40}$/.test(r['Robinhood Chain Deployed Address'] || '')) want.add(isin)
    if (!on.has(isin) && imageUrlOk('ondo', r['Link to image (png)'])) on.set(isin, r['Link to image (png)'])
  }
  const out = {}
  for (const isin of [...want].sort()) {
    if (cb.has(isin)) out[isin] = { source: 'coinbase', url: cb.get(isin) }
    else if (on.has(isin)) out[isin] = { source: 'ondo', url: on.get(isin) }
  }
  return { picked: out, wanted: want.size }
}

/** A body, capped. With a source, an image: each redirect (two at most) is followed only to that issuer's own hosts. */
export async function get (fetchImpl, url, accept, max, source = null) {
  let r
  for (let hop = 0; ; hop++) {
    r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept }, redirect: 'manual' })
    if (!source || ![301, 302, 303, 307, 308].includes(r.status)) break
    const next = r.headers.get('location') ? new URL(r.headers.get('location'), url).toString() : null
    if (hop >= 2 || !next || !imageUrlOk(source, next)) throw new Error(`${new URL(url).host} redirected off the issuer's hosts`)
    url = next
  }
  if (r.status !== 200) throw new Error(`${new URL(url).host} answered ${r.status}`)
  const declared = Number(r.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) throw new Error('body larger than the cap')
  const b = Buffer.from(await r.arrayBuffer())
  if (b.length > max) throw new Error('body larger than the cap')
  return b
}

async function readLists (fetchImpl) {
  const coinbase = []
  let token = null
  for (let page = 0; page < 50; page++) {
    const body = JSON.parse(await get(fetchImpl, COINBASE_URL + '?page_size=100' + (token ? '&page_token=' + encodeURIComponent(token) : ''), 'application/json', JSON_MAX))
    if (!Array.isArray(body.tokens)) throw new Error('coinbase: no tokens array')
    coinbase.push(...body.tokens)
    token = typeof body.next_page_token === 'string' && body.next_page_token ? body.next_page_token : null
    if (!token) break
  }
  const rh = JSON.parse(await get(fetchImpl, ROBINHOOD_ASSETS_URL, 'application/json', JSON_MAX))
  if (!Array.isArray(rh.assets)) throw new Error('robinhood: no assets array')
  const md = String(await get(fetchImpl, ONDO_ADDRESSES_URL, 'text/markdown, text/plain', JSON_MAX))
  const csvUrl = ondoCsvUrlOf(md)
  if (!csvUrl) throw new Error('ondo: no CSV link')
  // The CSV link redirects once to the file host (Dropbox): followed here, for the list only, never for an image.
  const r = await fetchImpl(csvUrl, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' })
  if (!r.ok) throw new Error('ondo: the CSV answered ' + r.status)
  const csv = await r.text()
  if (csv.length > JSON_MAX || /^\s*</.test(csv)) throw new Error('ondo: the CSV is not a CSV')
  const rows = parseCsv(csv)
  const head = rows[0] || []
  for (const col of ['ISIN', 'Link to image (png)', 'Robinhood Chain Deployed Address']) if (!head.includes(col)) throw new Error('ondo: no column ' + col)
  const ondo = rows.slice(1).map((row) => Object.fromEntries(head.map((h, i) => [h, row[i]])))
  return { coinbase, robinhood: rh.assets, ondo }
}

export async function fetchLogos ({ fetchImpl = fetch, dir = LOGO_DIR, dry = false, log = console.log } = {}) {
  const lists = await readLists(fetchImpl)
  const { picked, wanted } = pickLogos(lists)
  const logos = {}, failed = []
  const by = { coinbase: 0, ondo: 0 }, why = {}
  for (const [isin, p] of Object.entries(picked)) {
    try {
      const png = sanitiseLogo(await get(fetchImpl, p.url, 'image/png', SOURCE_MAX_BYTES, p.source), SIZE)
      logos[isin] = { file: isin + '.png', source: p.source, sha256: crypto.createHash('sha256').update(png).digest('hex'), png }
      by[p.source]++
    } catch (e) { failed.push(isin); const k = p.source + ': ' + e.message; why[k] = (why[k] || 0) + 1 }
  }
  log(`logos: ${wanted} ISINs on the lists, ${Object.keys(logos).length} with a logo (coinbase ${by.coinbase}, ondo ${by.ondo}), ${failed.length} images refused or failed`)
  if (failed.length) log('why: ' + JSON.stringify(why))
  if (dry) return { logos, failed }
  fs.mkdirSync(dir, { recursive: true })
  for (const f of fs.readdirSync(dir)) if (/\.png$/.test(f) && !logos[f.slice(0, -4)]) fs.rmSync(path.join(dir, f))
  for (const e of Object.values(logos)) fs.writeFileSync(path.join(dir, e.file), e.png)
  const manifest = { size: SIZE, note: 'Company logos for /scan ORIGINAL cards, from the issuer\'s own list (source), matched by ISIN. Written by scripts/stocks/fetch-logos.mjs. The marks belong to their owners.', logos: Object.fromEntries(Object.entries(logos).map(([k, e]) => [k, { file: e.file, source: e.source, sha256: e.sha256 }])) }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')
  return { logos, failed }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchLogos({ dry: process.argv.includes('--dry') }).catch((e) => { console.error('fetch-logos: ' + e.message); process.exit(1) })
}
