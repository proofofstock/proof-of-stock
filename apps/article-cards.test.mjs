// @ts-check
// apps/article-cards.test.mjs: each article's own link-preview picture (apps/stocks-article-cards.mjs, made by
// scripts/og/article-cards.mjs): every article file has one, 1200 by 630, no older than its words or its drawing; the
// page names it in og:image, twitter:image and its JSON-LD with the picture in words, and the server gives that file; an
// article without a picture keeps the site's shared one.
// Run: node apps/article-cards.test.mjs
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CARD_DIR, CARD_TEXT, W, H, loadArticleCards } from './stocks-article-cards.mjs'
import { MOTIFS, cardHtml, esc, madeFrom } from '../scripts/og/article-cards.mjs'
import { publishedArticles } from './stocks-articles.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const sha = (/** @type {Buffer} */ b) => crypto.createHash('sha256').update(b).digest('hex')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

console.log('the pictures')
/** @type {Record<string, { from: string, sha256: string }>} */
const made = JSON.parse(fs.readFileSync(path.join(CARD_DIR, 'cards.json'), 'utf8'))
// Published ones only: an article that waits behind a gate has no words or picture until it is out, because the public
// export leaves out its text and would still carry its headline.
const slugs = publishedArticles().map((a) => a.slug).sort()
check('every published article has words for its picture, and no words are left without an article', JSON.stringify(Object.keys(CARD_TEXT).sort()) === JSON.stringify(slugs), `words: ${Object.keys(CARD_TEXT).filter((s) => !slugs.includes(s)).join(', ') || 'none too many'}; articles without: ${slugs.filter((s) => !Object.hasOwn(CARD_TEXT, s)).join(', ') || 'none'}`)
check('cards.json names those pictures and no others, and so does the folder', JSON.stringify(Object.keys(made).sort()) === JSON.stringify(slugs) && JSON.stringify(fs.readdirSync(CARD_DIR).filter((n) => n !== 'cards.json').sort()) === JSON.stringify(slugs.map((s) => `${s}.png`)))
for (const [slug, c] of Object.entries(CARD_TEXT)) {
  const png = fs.readFileSync(path.join(CARD_DIR, `${slug}.png`))
  check(`${slug}: a PNG of ${W} by ${H}`, png.subarray(0, 8).equals(PNG) && png.readUInt32BE(16) === W && png.readUInt32BE(20) === H)
  check(`${slug}: the picture is the one made from today's words and drawing (else: node scripts/og/article-cards.mjs ${slug})`, made[slug]?.from === madeFrom(slug) && made[slug]?.sha256 === sha(png))
  check(`${slug}: a category, at most four short lines, a drawing, and the picture in words that carry every line`, c.label.length > 0 && c.quiet >= 1 && c.quiet < c.lines.length && c.lines.length >= 2 && c.lines.length <= 4 && c.lines.every((l) => l.length <= 16) && Object.hasOwn(MOTIFS, c.motif) && c.alt.startsWith(c.lines.join(' ')) && c.alt.length > c.lines.join(' ').length + 10)
}
check('each article has a drawing of its own', new Set(Object.values(CARD_TEXT).map((c) => c.motif)).size === slugs.length)
check('a word with markup is text on the picture, never markup', esc('<b title="a">&') === '&lt;b title=&quot;a&quot;&gt;&amp;' && Object.entries(CARD_TEXT).every(([s, c]) => c.lines.every((l) => cardHtml(s).includes(esc(l)))))

console.log('a picture that is not there')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-article-cards-'))
const one = slugs[0]
check('no folder: no pictures, no failure', loadArticleCards(path.join(tmp, 'none')).size === 0)
fs.writeFileSync(path.join(tmp, 'cards.json'), JSON.stringify({ [one]: made[one], [slugs[1]]: made[slugs[1]], [slugs[2]]: { from: 'x', sha256: 'not a hash' } }))
fs.copyFileSync(path.join(CARD_DIR, `${one}.png`), path.join(tmp, `${one}.png`))
fs.copyFileSync(path.join(CARD_DIR, `${slugs[2]}.png`), path.join(tmp, `${slugs[2]}.png`))
check('only a picture that is on disk and named with its hash is used', JSON.stringify([...loadArticleCards(tmp).keys()]) === JSON.stringify([one]))

console.log('served')
/** @type {any} */
const fetchImpl = async (/** @type {unknown} */ url) => {
  const u = String(url), ok = (/** @type {unknown} */ body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }, fetchImpl, now: () => Date.UTC(2030, 0, 10), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
const { port } = /** @type {{ port: number }} */ (await app.start(0, '127.0.0.1'))
const get = (/** @type {string} */ p) => fetch(`http://127.0.0.1:${port}/stocks${p}`, { redirect: 'manual', headers: { accept: 'text/html' } })
try {
  for (const a of publishedArticles()) {
    const html = await (await get(`/articles/${a.slug}`)).text()
    const metas = [...html.matchAll(/<meta (?:property|name)="(og:image|twitter:image)" content="([^"]+)"/g)].map((m) => m[2])
    const v = made[a.slug].sha256.slice(0, 12)
    const own = metas.length === 2 && metas.every((m) => m.endsWith(`/articles/${a.slug}/card.png?v=${v}`))
    check(`${a.slug}: the page names its own picture, with the picture's version, for X and for the rest`, own, metas.join(' '))
    const alt = html.match(/<meta property="og:image:alt" content="([^"]+)"/)?.[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    check(`${a.slug}: the picture in words is its own`, alt === CARD_TEXT[a.slug].alt, alt)
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] || '{}')
    check(`${a.slug}: the Article data names the same picture`, ld['@graph']?.find((/** @type {any} */ n) => n['@type'] === 'Article')?.image === metas[0])
    const r = await get(`/articles/${a.slug}/card.png?v=${v}`)
    const body = Buffer.from(await r.arrayBuffer())
    check(`${a.slug}: its link gives that file as a picture a cache may keep`, r.status === 200 && r.headers.get('content-type') === 'image/png' && /public, max-age=\d+/.test(r.headers.get('cache-control') || '') && sha(body) === made[a.slug].sha256)
  }
  check('no picture for an article that is not there, nor for the index', (await get('/articles/no-such-article/card.png')).status === 404 && (await get('/articles/card.png')).status === 404 && (await get('/articles//card.png')).status === 404)
  check('no other file name is a picture', (await get(`/articles/${one}/other.png`)).status === 404 && (await get(`/articles/${one}/x/card.png`)).status === 404)
  const index = await (await get('/articles/')).text()
  check('the index keeps the site\'s shared picture', /<meta property="og:image" content="[^"]*\/og\.png\?v=/.test(index))
} finally { await app.stop?.(); fs.rmSync(tmp, { recursive: true, force: true }) }

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
