// @ts-check
// apps/token-card.test.mjs: a share's own link-preview picture (apps/stocks-token-card.mjs), /token/<T>/card.png. Pins:
//   - the verdict is a closed set, and the signature is of what the picture shows: a price is not in it, a new look-alike is;
//   - a picture is drawn once per verdict, kept on disk under its signature, and a restart draws nothing it drew before;
//   - the first day of a verdict stays when the server restarts; a changed verdict replaces the old file;
//   - past the drawing budget nothing is drawn, and the route serves the site's shared og.png, never a broken image;
//   - the page's og:image and twitter:image carry the share's picture and its signature; with no assets, the shared one;
//   - the module, its background script and this test opt in to the type check (scripts/typecheck.test.mjs runs it).
//
// All fixtures here are synthetic. Run: node apps/token-card.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStocksWeb } from './stocks-web.mjs'
import { tokenVerdict, verdictSig, createTokenCards, tokenCard, tokenCardAssets, verdictAlt, VERDICT_CODES, lookalikeWords, uncheckedWords, W, H, LAYOUT, COLUMN_LABELS, DRAWS_PER_MIN, REDRAW_EVERY_MS, MEM_MAX, cardTones, COLOURS, TICKER_RE as CARD_TICKER_RE } from './stocks-token-card.mjs'
import { TICKER_RE as PAGE_TICKER_RE } from './stocks-token-page.mjs'
import { decodePng } from './stocks-png.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + String(detail) : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-11-08T14:00:00Z')
const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20)
const ISIN = 'US67066G1040'
/** @param {string} status @param {string} [chain] @param {string} [address] */
const ver = (status, chain = 'base', address = A) => ({ chain, issuer: chain === 'base' ? 'coinbase' : 'robinhood', symbol: 'NVDAc', address, status, name: 'NVIDIA' })
const NONE = { items: [], unavailable: [] }
/** A verdict with every list read (missing and staleCo empty), unless the case says otherwise. */
const tv = (/** @type {Parameters<typeof tokenVerdict>[0]} */ o) => tokenVerdict({ missing: [], staleCo: [], ...o })
/** The port of a started server (its address is an AddressInfo when it listens on a port). */
const portOf = (/** @type {unknown} */ a) => /** @type {{ port: number }} */ (a).port

console.log('the verdict')
{
  const v = (/** @type {string[]} */ ss) => tv({ ticker: 'NVDA', versions: ss.map((s, i) => ver(s, i ? 'robinhood' : 'base', i ? R : A)), lookalikes: NONE })?.code
  check('listed, listed_paused, listed_held, paused, held: a closed set', v(['listed']) === 'listed' && v(['listed', 'paused']) === 'listed_paused' && v(['paused']) === 'paused' && v(['held']) === 'held' && VERDICT_CODES.join() === 'listed,listed_paused,listed_held,paused,held')
  check('a held version beside a live one is never plain "listed"; a paused one outranks a held one', v(['listed', 'held']) === 'listed_held' && v(['paused', 'held']) === 'paused' && v(['listed', 'paused', 'held']) === 'listed_paused')
  check('no version: no verdict, no picture', tv({ ticker: 'NVDA', versions: [], lookalikes: NONE }) === null)
  const base = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed')], lookalikes: NONE })
  // Only the look-alike list unread (the collector stopped, the issuers' lists fresh): the colours say so too.
  const lookUnread = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed')], lookalikes: { items: [], unavailable: ['robinhood'] } })
  check('all read and listed: a green badge and green rows', base !== null && cardTones(base).badge === 'ok' && cardTones(base).rows.every((x) => x === 'ok'))
  // Read from the drawn picture itself: the badge's left bar, at full colour.
  const { decodePng } = await import('./stocks-png.mjs')
  const barOf = (/** @type {any} */ v) => { const png = tokenCard({ verdict: v, host: 'proofofstock.com', at: NOW }); if (!png) return ''; const img = decodePng(png); const i = ((LAYOUT.badge.y + 32) * img.width + LAYOUT.badge.x + 1) * 3; return '#' + [...img.data.subarray(i, i + 3)].map((x) => x.toString(16).padStart(2, '0')).join('') }
  // A row's status word, read from the drawn picture: the share of its pixels in full green against full amber, in the
  // status column of the first row.
  const rowTone = (/** @type {any} */ v) => {
    const png = tokenCard({ verdict: v, host: 'proofofstock.com', at: NOW }); if (!png) return ''
    const img = decodePng(png), y0 = LAYOUT.panel.rows[0] - 22, y1 = LAYOUT.panel.rows[0] + 4, x0 = LAYOUT.cols.statusRight - 260, x1 = LAYOUT.cols.statusRight
    let ok = 0, warn = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 3, hex = '#' + [...img.data.subarray(i, i + 3)].map((q) => q.toString(16).padStart(2, '0')).join('')
      if (hex === '#4fd18b') ok++; else if (hex === '#f5b94a') warn++
    }
    return ok > warn ? 'ok' : warn > ok ? 'warn' : ''
  }
  const coStale = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed')], lookalikes: NONE, staleCo: [{ chain: 'robinhood', issuer: 'ondo' }] })
  check('a stale co-issuer list (Ondo on Robinhood Chain) is in what was not read: badge and rows amber', coStale !== null && coStale.unchecked.some((u) => u.startsWith('Ondo')) && cardTones(coStale).badge === 'warn' && barOf(coStale) === '#f5b94a', coStale && coStale.unchecked)
  check('the drawn row status is green when all is read, amber when only the look-alike list is not, or a co-issuer list', rowTone(base) === 'ok' && rowTone(lookUnread) === 'warn' && rowTone(coStale) === 'warn', [rowTone(base), rowTone(lookUnread), rowTone(coStale)])
  // A co-issuer source not read at all (staleCo not an array), every other list read: no count, the badge amber.
  const coUnread = tokenVerdict({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed')], lookalikes: NONE, missing: [] })
  check('the co-issuer source not read at all, every other list read: "Co-issuer lists" not checked, no count, badge amber', coUnread !== null && coUnread.unchecked.join() === 'Co-issuer lists' && coUnread.lookalikes === null && cardTones(coUnread).badge === 'warn' && barOf(coUnread) === '#f5b94a', coUnread && [coUnread.unchecked.join(), barOf(coUnread)])
  // "None flagged" covers the public window only, so the look-alike line is never drawn green (outside audit, 17.12).
  const lineGreen = (/** @type {any} */ v) => {
    const img = decodePng(/** @type {Buffer} */ (tokenCard({ verdict: v, host: 'proofofstock.com', at: NOW }))); let ok = 0
    for (let y = LAYOUT.lookalikes - 24; y < LAYOUT.lookalikes + 6; y++) for (let x = Math.floor(img.width / 2); x < img.width; x++) {
      const i = (y * img.width + x) * 3; if ('#' + [...img.data.subarray(i, i + 3)].map((q) => q.toString(16).padStart(2, '0')).join('') === COLOURS.ok) ok++
    }
    return ok
  }
  check('"None flagged in the last 14 days" is not drawn green', base?.lookalikes === 0 && lineGreen(base) === 0, String(lineGreen(base)))
  check('the drawn badge bar is green when all is read, amber when only the look-alike list is not', barOf(base) === '#4fd18b' && barOf(lookUnread) === '#f5b94a', [barOf(base), barOf(lookUnread)])
  check('only the look-alike list unread: the badge and the rows amber, never green', lookUnread !== null && lookUnread.lookalikes === null && lookUnread.unchecked.length === 0 && cardTones(lookUnread).badge === 'warn' && cardTones(lookUnread).rows.every((x) => x === 'warn'), lookUnread && cardTones(lookUnread))
  const priced = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [{ ...ver('listed'), premium: 0.05, dex_price_usd: 190 }], lookalikes: NONE })
  const flagged = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed')], lookalikes: { items: [{}], unavailable: [] } })
  const unread = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed')], lookalikes: NONE, missing: ['robinhood'] })
  if (!base || !priced || !flagged || !unread) throw new Error('verdicts expected')
  check('a price is not in the signature: a moving premium never redraws the picture', verdictSig(base) === verdictSig(priced))
  check('a new look-alike, or a chain not read, is a new signature', verdictSig(flagged) !== verdictSig(base) && verdictSig(unread) !== verdictSig(base))
  check('a look-alike list not given is "not checked", never a zero', tv({ ticker: 'NVDA', versions: [ver('listed')], lookalikes: { items: [], unavailable: ['base'] } })?.lookalikes === null && lookalikeWords(null).includes('not checked') && lookalikeWords(0) === 'None flagged in the last 14 days' && lookalikeWords(1) === '1 look-alike flagged in the last 14 days' && lookalikeWords(2) === '2 look-alikes flagged in the last 14 days')
  check('with one chain\'s look-alikes not given, a count from the other is not drawn as the whole', tv({ ticker: 'NVDA', versions: [ver('listed')], lookalikes: { items: [{}, {}, {}], unavailable: ['base'] } })?.lookalikes === null)
  check('no look-alike answer at all is no count, never a zero', tv({ ticker: 'NVDA', versions: [ver('listed')] })?.lookalikes === null)
  // Outside audit, 17.12: a caller that says nothing of the lists has not checked them; a chain whose issuer list is not
  // read gives no all-clear even when every look-alike list was given.
  const silent = tokenVerdict({ ticker: 'NVDA', versions: [ver('listed')], lookalikes: NONE })
  check('missing and staleCo unset read as not checked: no count, the lists named unchecked', silent?.lookalikes === null && silent.unchecked.join() === 'Issuer lists,Co-issuer lists')
  check('a co-issuer list not read (Ondo on Robinhood Chain): no look-alike count either', tv({ ticker: 'NVDA', versions: [ver('listed')], lookalikes: NONE, staleCo: [{ chain: 'robinhood', issuer: 'ondo' }] })?.lookalikes === null)
  const hidden = tv({ ticker: 'NVDA', versions: [1, 2, 3, 4].map((i) => ({ ...ver('listed'), address: '0x' + String(i).repeat(40) })).concat([{ ...ver('weird'), address: '0x' + '5'.repeat(40) }]), lookalikes: NONE })
  check('a version of no known status past the rows drawn still keeps the badge from green', hidden?.more === 2 && hidden.unchecked.includes('A version'))
  check('a chain whose issuer list is not read: no look-alike count, never "None flagged in the last 14 days"', tv({ ticker: 'NVDA', versions: [ver('listed')], lookalikes: NONE, missing: ['robinhood'] })?.lookalikes === null)
  check('a version of no known status: alone, no picture; beside a listed one, its row says not checked', v(['unknown']) === undefined && tv({ ticker: 'NVDA', versions: [ver('listed'), ver('weird', 'robinhood', R)], lookalikes: NONE })?.rows[1].status === 'unknown')
  // The signature is of the whole verdict: the code, and every row's chain, address and status.
  const sigOf = (/** @type {any[]} */ vs) => { const x = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: vs, lookalikes: NONE }); return x ? verdictSig(x) : '' }
  const s0 = sigOf([ver('listed')])
  check('the issuer pausing it is a new signature', sigOf([ver('paused')]) !== s0)
  check('the issuer rotating it to another contract is a new signature', sigOf([ver('listed', 'base', '0x' + 'ab'.repeat(20))]) !== s0)
  check('the same contract on another chain is a new signature', sigOf([ver('listed', 'robinhood')]) !== s0)
  check('a held row is a new signature', sigOf([ver('held')]) !== s0)
  check('lists not read: one by name, more by count, on a line of their own', uncheckedWords(['Robinhood Chain']) === 'Robinhood Chain not checked now' && uncheckedWords(['Base', 'Ondo on Robinhood Chain']) === '2 lists not checked now')
  const many = tv({ ticker: 'NVDA', versions: [1, 2, 3, 4, 5].map((i) => ({ ...ver('listed'), address: '0x' + String(i).repeat(40) })), lookalikes: NONE })
  check('more versions than rows: three drawn and the rest counted', many?.rows.length === 3 && many.more === 2)
  check('the alt text says the verdict, the look-alikes and the day', verdictAlt(flagged, NOW) === 'NVDA (NVIDIA) stock tokens: Issuer-listed on Base. 1 look-alike flagged in the last 14 days. As of 08 Nov 2026.', verdictAlt(flagged, NOW))
  const png = tokenCard({ verdict: flagged, host: 'proofofstock.com', at: NOW })
  // No contract address is drawn (outside audit, 17.12: a shortened one is forged by a vanity address): two verdicts
  // that differ only in the address draw the same pixels, and the background has no Contract column.
  const other = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed', 'base', '0x' + 'ab'.repeat(20))], lookalikes: { items: [{}], unavailable: [] } })
  const png2 = other ? tokenCard({ verdict: other, host: 'proofofstock.com', at: NOW }) : null
  check('no contract address on the picture: another address draws the same pixels', png && png2 && png.equals(png2))
  check('...and no Contract column in the layout', !('contract' in LAYOUT.cols) && !Object.values(COLUMN_LABELS).some((l) => /contract/i.test(l)))
  check('the ticker rule is one regex, the page\'s, and it is the shape file names assume', CARD_TICKER_RE === PAGE_TICKER_RE && CARD_TICKER_RE.source === '^[A-Z0-9][A-Z0-9.-]{0,11}$' && !CARD_TICKER_RE.flags)
  const img = png ? decodePng(png) : null
  check('the picture is a 1200 by 630 PNG drawn on the background', img && img.width === W && img.height === H && W === 1200 && H === 630)
}

console.log('the cache: once per verdict, on disk')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-cards-'))
  let t = NOW, drawn = 0
  /** @param {{ verdict: any, host: string, at: number, assets: any }} o */
  const draw = (o) => { drawn++; return tokenCard(o) }
  try {
    const one = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed')], lookalikes: NONE })
    const two = tv({ ticker: 'NVDA', name: 'NVIDIA', versions: [ver('listed')], lookalikes: { items: [{}], unavailable: [] } })
    if (!one || !two) throw new Error('verdicts expected')
    const cards = createTokenCards({ dir, host: 'proofofstock.com', now: () => t, draw })
    const a = cards.get(one), b = cards.get(one)
    check('the first ask draws, the second is served from the cache', a?.drawn === true && b?.drawn === false && drawn === 1 && a.png.equals(b?.png || Buffer.alloc(0)))
    const sig1 = cards.stampOf(one).sig, sig2 = cards.stampOf(two).sig
    check('the signature carries what the picture is drawn from: another host is another link', sig1 !== verdictSig(one) && createTokenCards({ dir: null, host: 'example.org', now: () => t }).stampOf(one).sig !== sig1)
    check('kept on disk under the ticker and the signature, with an index', fs.existsSync(path.join(dir, `NVDA-${sig1}.png`)) && JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).tokens.NVDA.sig === sig1 && !fs.readdirSync(dir).some((f) => f.endsWith('.tmp')))
    t = NOW + 3 * 86400e3
    const again = createTokenCards({ dir, host: 'proofofstock.com', now: () => t, draw })
    const c = again.get(one)
    check('a restart draws nothing it drew before, and keeps the verdict\'s first day', c?.drawn === false && drawn === 1 && c.at === NOW && again.stampOf(one).at === NOW)
    const d = again.get(two)
    check('a changed verdict is drawn once, dated the day it changed, and the old file is gone', d?.drawn === true && drawn === 2 && d.at === t && !fs.existsSync(path.join(dir, `NVDA-${sig1}.png`)) && fs.existsSync(path.join(dir, `NVDA-${sig2}.png`)))
    const quiet = createTokenCards({ dir: null, host: 'proofofstock.com', now: () => t, draw })
    check('asked not to draw (an unsigned link), nothing is drawn', quiet.get(one, { draw: false }) === null && drawn === 2)
    const capped = createTokenCards({ dir: null, host: 'proofofstock.com', now: () => t, draw, drawsPerMin: 2 })
    const tick = (/** @type {string} */ T) => tv({ ticker: T, versions: [ver('listed')], lookalikes: NONE })
    const got = ['AAA', 'BBB', 'CCC'].map((T) => { const v = tick(T); return v ? capped.get(v) : null })
    check('past the drawing budget nothing is drawn: the caller falls back', got[0] && got[1] && got[2] === null && drawn === 4)
    t += 61e3
    const later = tick('CCC')
    check('a minute later the budget is back', later && capped.get(later)?.drawn === true)
    // The clock steps back an hour with the budget spent: the stamps ahead of it are no longer the last minute's.
    const stepped = createTokenCards({ dir: null, host: 'proofofstock.com', now: () => t, draw, drawsPerMin: 2 })
    for (const T of ['DDA', 'DDB']) { const v = tick(T); if (v) stepped.get(v) }
    t -= 3600e3
    const back = tick('DDC')
    check('a clock stepped back does not keep the budget spent', back && stepped.get(back)?.drawn === true)
    t += 3600e3
    const bad = tv({ ticker: '../x', versions: [ver('listed')], lookalikes: NONE })
    const before = fs.readdirSync(dir).sort().join()
    check('a ticker the cache cannot name is never a file name: nothing drawn, the folder unchanged', bad && again.get(bad) === null && fs.readdirSync(dir).sort().join() === before)
    // The default budget is the one the site runs with: DRAWS_PER_MIN fresh drawings a minute, then none.
    const stub = () => Buffer.from('png')
    const dflt = createTokenCards({ dir: null, host: 'h', now: () => t, draw: stub })
    const runs = Array.from({ length: DRAWS_PER_MIN + 1 }, (_, i) => { const v = tick(`T${i}`); return v ? dflt.get(v) : null })
    check(`the default budget: ${DRAWS_PER_MIN} drawings a minute, the next is refused`, DRAWS_PER_MIN === 20 && runs.slice(0, -1).every((x) => x?.drawn === true) && runs.at(-1) === null)
    // Without a disk, a kept verdict pushed out of memory is drawn again at most once per REDRAW_EVERY_MS: cycling signed
    // links cannot keep the process drawing (outside audit, 17.12).
    let n2 = 0
    const mem = createTokenCards({ dir: null, host: 'h', now: () => t, draw: (o) => { if (o.verdict.ticker === 'KEEP') n2++; return Buffer.from('png') }, drawsPerMin: 100000 })
    const first = tick('KEEP')
    if (!first) throw new Error('verdict expected')
    const evict = () => { for (let i = 0; i < MEM_MAX; i++) { const v = tick(`E${i}`); if (v) mem.get(v) } }
    mem.get(first); evict()
    const r1 = mem.get(first)
    evict()
    const r2 = mem.get(first)
    t += REDRAW_EVERY_MS
    evict()
    const r3 = mem.get(first)
    check('a verdict lost from memory is drawn again once, then not again for ten minutes, then once more', r1?.drawn === true && r2 === null && r3?.drawn === true && n2 === 3, n2)
    check('without assets there is no picture', createTokenCards({ dir: null, host: 'x', assets: null }).enabled === false && tokenCard({ verdict: one, host: 'x', at: NOW, assets: null }) === null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log('served')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'token-card-'))
  const baseRoot = path.join(root, 'base'), rhRoot = path.join(root, 'rh'), cardsDir = path.join(root, 'cards')
  for (const r of [baseRoot, rhRoot]) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(baseRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'base', items: [] }))
  fs.writeFileSync(path.join(rhRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'robinhood', items: [] }))
  /** @param {unknown} url */
  const fetchImpl = async (url) => {
    const u = String(url)
    const ok = (/** @type {unknown} */ body) => ({ ok: true, status: 200, json: async () => body })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: ISIN, multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-08T12:00:00Z', total_supply: '5' }] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla  Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const common = { listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchImpl)), now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } }
  const app = createStocksWeb({ ...common, tokenCards: { dir: cardsDir } })
  const port = portOf(await app.start(0, '127.0.0.1'))
  const get = (/** @type {string} */ p) => fetch(`http://127.0.0.1:${port}/stocks${p}`, { redirect: 'manual' })
  try {
    const html = await (await get('/token/NVDA')).text()
    const og = (html.match(/<meta property="og:image" content="([^"]+)">/) || [])[1] || ''
    const tw = (html.match(/<meta name="twitter:image" content="([^"]+)">/) || [])[1] || ''
    const m = /^https:\/\/proofofstock\.com\/token\/NVDA\/card\.png\?v=([0-9a-f]{16})$/.exec(og)
    check('og:image is the share\'s own picture, by its verdict\'s signature, and twitter:image the same', m && tw === og, og)
    check('its alt names the verdict and the day; the card is a large summary', /<meta property="og:image:alt" content="NVDA \(NVIDIA\) stock tokens: Issuer-listed on Base\. None flagged in the last 14 days\. As of 08 Nov 2026\.">/.test(html) && html.includes('<meta name="twitter:card" content="summary_large_image">'))
    const r = await get(`/token/NVDA/card.png?v=${m ? m[1] : ''}`)
    const png = Buffer.from(await r.arrayBuffer())
    check('the picture: a PNG, kept five minutes even by its signed link, so a worse verdict is not held a day in caches', r.status === 200 && r.headers.get('content-type') === 'image/png' && r.headers.get('cache-control') === 'public, max-age=300' && png.subarray(1, 4).toString() === 'PNG')
    check('drawn once and kept: the folder holds it', fs.readdirSync(cardsDir).some((f) => f === `NVDA-${m ? m[1] : ''}.png`))
    const stale = await get('/token/NVDA/card.png?v=0000000000000000')
    const plainLink = await get('/token/NVDA/card.png')
    check('the unsigned link to a kept picture is kept five minutes only, never a day', plainLink.status === 200 && plainLink.headers.get('cache-control') === 'public, max-age=300')
    check('an old signature gets the picture already kept, five minutes only', stale.status === 200 && stale.headers.get('cache-control') === 'public, max-age=300' && Buffer.from(await stale.arrayBuffer()).equals(png))
    const shared = fs.readFileSync(fileURLToPath(new URL('./stocks-web/og.png', import.meta.url)))
    const unsigned = await get('/token/TSLA/card.png')
    check('an unsigned link to a picture not drawn yet draws nothing: the shared picture, kept by no cache', unsigned.status === 200 && unsigned.headers.get('cache-control') === 'no-store' && Buffer.from(await unsigned.arrayBuffer()).equals(shared) && !fs.readdirSync(cardsDir).some((f) => f.startsWith('TSLA-')))
    check('a ticker no issuer lists, and a word that is no ticker, are 404s', (await get('/token/NVDQ/card.png')).status === 404 && (await get('/token/..%2F..%2Fetc/card.png')).status === 404)
    check('only GET and HEAD', (await fetch(`http://127.0.0.1:${port}/stocks/token/NVDA/card.png`, { method: 'POST' })).status === 405)
  } finally { await app.stop() }
  const plain = createStocksWeb({ ...common, tokenCards: { dir: null, assets: null } })
  const p2 = portOf(await plain.start(0, '127.0.0.1'))
  try {
    const html = await (await fetch(`http://127.0.0.1:${p2}/stocks/token/NVDA`)).text()
    check('without the picture\'s assets the page keeps the shared og.png', /<meta property="og:image" content="https:\/\/proofofstock\.com\/og\.png\?v=[0-9a-f]{12}">/.test(html))
    const r = await fetch(`http://127.0.0.1:${p2}/stocks/token/NVDA/card.png`)
    check('and its card.png serves the shared picture, kept by no cache', r.status === 200 && r.headers.get('cache-control') === 'no-store')
  } finally {
    await plain.stop()
  }
  // Pages and the card's inputs are kept until their inputs change (23.12): a refresh that takes the ticker off the list,
  // five seconds after the card was served and in the same minute, is seen by the next card request.
  {
    let t = NOW + 1e3, gone = false
    const f = async (/** @type {unknown} */ url) => (gone && String(url).startsWith(COINBASE_URL) ? { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: '0x' + 'a1'.repeat(20), symbol: 'AMDc', name: 'AMD', isin: 'US0079031078', multiplier: '1', nav_price: '150', nav_price_updated_at: '2026-11-08T12:00:00Z', total_supply: '5' }] }) } : fetchImpl(url))
    const a3 = createStocksWeb({ ...common, now: () => t, fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (f)), tokenCards: { dir: cardsDir } })
    const p4 = portOf(await a3.start(0, '127.0.0.1'))
    try {
      const listed = await fetch(`http://127.0.0.1:${p4}/stocks/token/NVDA/card.png`)
      gone = true
      t = NOW + 5e3
      await a3.refreshAll()
      t = NOW + 6e3
      const after = await fetch(`http://127.0.0.1:${p4}/stocks/token/NVDA/card.png`)
      check('a refresh that takes the ticker off the list: its card is a 404 at once, not the inputs read before it', listed.status === 200 && after.status === 404, `${listed.status} → ${after.status}`)
    } finally { await a3.stop() }
  }
  // Outside audit, 17.12: a list not read never gives "None flagged in the last 14 days". (a) The look-alike lists stopped being
  // written six hours ago; the issuer's name carries characters HTML must escape. (b) Robinhood's list cannot be read.
  /** @param {(url: string) => any} f @param {object} [extra] */
  const altOf = async (f, extra = {}) => {
    const a2 = createStocksWeb({ ...common, ...extra, fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (f)), tokenCards: { dir: null } })
    const p3 = portOf(await a2.start(0, '127.0.0.1'))
    try { const h = await (await fetch(`http://127.0.0.1:${p3}/stocks/token/NVDA`)).text(); return (h.match(/<meta property="og:image:alt" content="([^"]*)">/) || [])[1] || '' } finally { await a2.stop() }
  }
  const odd = async (/** @type {unknown} */ url) => String(url).startsWith(COINBASE_URL) ? { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'A"B<C>&D', isin: ISIN, multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-08T12:00:00Z', total_supply: '5' }] }) } : fetchImpl(url)
  for (const r of [baseRoot, rhRoot]) {
    const f = path.join(r, 'stock-peg', 'impostors.json')
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), generated_at: '2026-11-08T08:00:00Z' }))
  }
  try {
  const staleAlt = await altOf(odd)
  check('look-alike lists six hours old: the alt says not checked, never "None flagged in the last 14 days"', staleAlt.includes('Look-alikes: not checked') && !staleAlt.includes('None flagged in the last 14 days'), staleAlt)
  check('an issuer name with HTML in it is escaped in og:image:alt', staleAlt.includes('A&quot;B&lt;C&gt;&amp;D'), staleAlt)
  for (const r of [baseRoot, rhRoot]) {
    const f = path.join(r, 'stock-peg', 'impostors.json')
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), generated_at: '2026-11-08T12:00:00Z' }))
  }
  const freshAgain = await altOf(odd)
  check('...and once they are fresh again, the count is drawn: "None flagged in the last 14 days"', freshAgain.includes('None flagged in the last 14 days'), freshAgain)
  // The public window (owner, 17.12): the page and its picture count look-alikes first seen in the last 14 days only.
  const bf = path.join(baseRoot, 'stock-peg', 'impostors.json'), baseWas = fs.readFileSync(bf, 'utf8')
  const lk = (/** @type {string} */ hex, /** @type {string} */ seen) => ({ address: '0x' + hex.repeat(20), ticker: 'NVDA', kind: 'symbol', first_seen_at: seen })
  fs.writeFileSync(bf, JSON.stringify({ ...JSON.parse(baseWas), items: [lk('e1', '2026-11-07T00:00:00Z'), lk('e2', '2026-10-01T00:00:00Z')] }))
  const windowed = await altOf(odd)
  check('a look-alike first seen within 14 days is counted, one older than that is not (the public window)', windowed.includes('1 look-alike flagged in the last 14 days'), windowed)
  fs.writeFileSync(bf, baseWas)
  // Base's look-alike list fresh, Robinhood Chain's stopped: every chain's list is asked, so not checked.
  const rf = path.join(rhRoot, 'stock-peg', 'impostors.json')
  fs.writeFileSync(rf, JSON.stringify({ ...JSON.parse(fs.readFileSync(rf, 'utf8')), generated_at: '2026-11-08T08:00:00Z' }))
  const oneStale = await altOf(odd)
  check('one chain\'s look-alike list stale, the other fresh: not checked, never a count', oneStale.includes('Look-alikes: not checked') && !oneStale.includes('None flagged in the last 14 days'), oneStale)
  fs.writeFileSync(rf, JSON.stringify({ ...JSON.parse(fs.readFileSync(rf, 'utf8')), generated_at: '2026-11-08T16:00:00Z' }))
  const ahead = await altOf(odd)
  check('a look-alike list dated two hours ahead of our clock: not fresh, not checked', ahead.includes('Look-alikes: not checked'), ahead)
  fs.writeFileSync(rf, JSON.stringify({ ...JSON.parse(fs.readFileSync(rf, 'utf8')), generated_at: '2026-11-08T12:00:00Z' }))
  const rhDown = await altOf(async (/** @type {unknown} */ url) => String(url).startsWith(ROBINHOOD_ASSETS_URL) ? { ok: false, status: 503, json: async () => ({}) } : fetchImpl(url))
  check('Robinhood\'s issuer list not read: not checked, never "None flagged in the last 14 days"', rhDown.includes('Robinhood Chain not checked') && !rhDown.includes('None flagged in the last 14 days'), rhDown)
  // A cache folder that cannot be used as is: an index that does not parse (rebuilt from its pictures), and a path that
  // is a file. The page and its picture still answer.
  const broken = path.join(root, 'broken')
  fs.mkdirSync(broken)
  fs.writeFileSync(path.join(broken, 'index.json'), '{not json')
  fs.writeFileSync(path.join(broken, 'NVDA-0123456789abcdef.png'), 'newest')
  fs.writeFileSync(path.join(broken, 'NVDA-fedcba9876543210.png'), 'older')
  fs.utimesSync(path.join(broken, 'NVDA-0123456789abcdef.png'), new Date('2026-11-05T00:00:00Z'), new Date('2026-11-05T00:00:00Z'))
  fs.utimesSync(path.join(broken, 'NVDA-fedcba9876543210.png'), new Date('2026-11-01T00:00:00Z'), new Date('2026-11-01T00:00:00Z'))
  fs.writeFileSync(path.join(broken, 'notes.txt'), 'kept')
  const logs = /** @type {string[]} */ ([])
  const fromBroken = createTokenCards({ dir: broken, host: 'h', log: (m) => logs.push(m) })
  const bv = tv({ ticker: 'NVDA', versions: [ver('listed')], lookalikes: NONE })
  const rebuilt = JSON.parse(fs.readFileSync(path.join(broken, 'index.json'), 'utf8'))
  check('an index that does not parse: rebuilt from the pictures, the newest kept with its day, an older one of the ticker removed, nothing else touched', logs.some((l) => l.includes('index rebuilt')) && fs.existsSync(path.join(broken, 'NVDA-0123456789abcdef.png')) && !fs.existsSync(path.join(broken, 'NVDA-fedcba9876543210.png')) && fs.existsSync(path.join(broken, 'notes.txt')) && rebuilt.tokens.NVDA?.sig === '0123456789abcdef' && rebuilt.tokens.NVDA.at === Date.parse('2026-11-05T00:00:00Z'), rebuilt)
  check('...and the cache works on', bv && fromBroken.get(bv)?.drawn === true)
  const aFile = path.join(root, 'a-file')
  fs.writeFileSync(aFile, 'x')
  const fileLogs = /** @type {string[]} */ ([])
  const onFile = createTokenCards({ dir: aFile, host: 'h', log: (m) => fileLogs.push(m) })
  check('a cache path that is a file: memory only, said so, still drawn, no throw', bv && onFile.get(bv)?.drawn === true && fileLogs.some((l) => l.includes('memory only')))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
  check('the module ships its background beside the atlas', tokenCardAssets() !== null)
}

console.log('typed')
{
  // The type check itself is scripts/typecheck.test.mjs: one tsc run over every file that opts in.
  const files = ['./stocks-token-card.mjs', '../scripts/og/token-assets.mjs', './token-card.test.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)))
  for (const f of files) check(`${path.basename(f)} opts in with // @ts-check`, fs.readFileSync(f, 'utf8').startsWith('// @ts-check\n'))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
