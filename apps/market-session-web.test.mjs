// apps/market-session-web.test.mjs: Spec C (owner 11.12), "US market closed" said everywhere, plainly. The site on the
// loopback with a fixed clock, a minute before Friday's close and ten minutes after it: every answer with a price or a
// gap carries `market: {session, reference_frozen_since, note}` (/verify and its batch and receipt, the passport,
// /api/overview, verify_stock_tokens, get_stock_passport, list_largest_gaps, simulate_buy, check_before_buy), the
// summaries put the session's line first once it is not the regular session, and the landing and the token page show
// the banner then and only then. Nothing leaves the loopback.
//
// Run: node apps/market-session-web.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { receiptHash } from '../evm/core/stocks/receipt.mjs'
import { marketBannerHtml, gapBadgeHtml, withMarketBanner, BADGE_WORDS } from './stocks-market-banner.mjs'
import { marketBlock } from '../evm/core/stocks/market-block.mjs'
import { passportLead, gapsLead } from './stocks-mcp-http.mjs'
import { tokenPage } from './stocks-token-page.mjs'
import { nowPage } from './stocks-now-page.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const KEYS = 'note,reference_frozen_since,session'
const keysOf = (m) => (m ? Object.keys(m).sort().join() : '')

console.log('the banner and the badge')
{
  const sat = marketBlock(Date.parse('2026-12-12T15:00:00Z'), { referenceUpdatedAt: '2026-12-11T21:05:00Z' }), tue = marketBlock(Date.parse('2026-12-08T15:00:00Z'))
  check('the banner outside the regular session: the session\'s word and the line', marketBannerHtml(sat).startsWith('<p class="mk-banner" role="status" data-session="closed"><b>closed</b> US market closed:') && marketBannerHtml(sat).includes('not a depeg'))
  check('no banner in the regular session, or with no block', marketBannerHtml(tue) === '' && marketBannerHtml(null) === '')
  check('the badge beside a gap against a frozen reference', gapBadgeHtml(sat).includes('class="mk-badge"') && gapBadgeHtml(sat).includes('>closed</span>') && gapBadgeHtml(marketBlock(Date.parse('2026-12-08T22:00:00Z'), { referenceUpdatedAt: '2026-12-08T20:30:00Z' })).includes('>after-hours</span>'))
  check('no badge with no reference time of its own: frozen is per token, never per clock', gapBadgeHtml(marketBlock(Date.parse('2026-12-12T15:00:00Z'))) === '' && marketBlock(Date.parse('2026-12-12T15:00:00Z')).reference_frozen_since === null)
  check('no badge in the session, nor against a reference the issuer is still quoting', gapBadgeHtml(tue) === '' && gapBadgeHtml(marketBlock(Date.parse('2026-12-09T06:00:00Z'), { referenceUpdatedAt: '2026-12-09T05:59:30Z' })) === '')
  check('the badge words are after-hours, pre-market and closed', BADGE_WORDS.post === 'after-hours' && BADGE_WORDS.pre === 'pre-market' && BADGE_WORDS.closed === 'closed')
  check('withMarketBanner fills the landing\'s slot and leaves a page without one alone', withMarketBanner('<a><!--market-banner--><b>', sat).includes('mk-banner') && withMarketBanner('<a><b>', sat) === '<a><b>' && withMarketBanner('<a><!--market-banner--><b>', tue) === '<a><!--market-banner--><b>')
}

console.log('the token page and /now')
{
  const v = { chain: 'base', symbol: 'NVDAc', issuer: 'coinbase', address: '0x' + 'ab'.repeat(20), status: 'listed', priced: true, reference_price_usd: 180, reference_age_s: 64800, dex_price_usd: 183.6, premium: 0.02, premium_refused: null, reading_age_s: 300, observed_at: '2026-12-12T14:55:00Z', name: 'NVIDIA' }
  const page = (now) => tokenPage({ ticker: 'NVDA', versions: [v], lookalikes: { items: [], unavailable: [] }, faq: [], dataAt: now, now, assets: { css: 'a', docsCss: 'b' } })
  const sat = page(Date.parse('2026-12-12T15:00:00Z'))
  check('a Saturday: the token page shows the banner, first in main', /<main class="nw-main tk-main">\s*<p class="mk-banner"[^>]*data-session="closed"/.test(sat))
  check('...and the gap carries the closed badge', /<b class="nw-gap">\+2\.00%<\/b> <span class="mk-badge" data-session="closed"[^>]*>closed<\/span>/.test(sat))
  const tue = page(Date.parse('2026-12-08T15:00:00Z'))
  check('a Tuesday in the session: no banner, no badge', !tue.includes('mk-banner') && !tue.includes('mk-badge'))
  const row = { symbol: 'NVDAc', address: v.address, premium: 0.02, reference_age_s: 64800, observed_at: '2026-12-12T14:55:00Z', liquidity_usd: 1e6, dex_price_usd: 183.6, reference_price_usd: 180 }
  const now = nowPage({ chains: { base: { issuer: 'coinbase', rows: [row], listed: 1 } }, market: { session: 'closed' }, now: Date.parse('2026-12-12T15:00:00Z'), assets: { css: 'a', docsCss: 'b' } })
  check('/now: the gap carries the closed badge on a Saturday', /data-label="Chain vs issuer">\+2\.00% <span class="mk-badge" data-session="closed"/.test(now))
}

console.log('the summaries')
{
  const pct = (x) => (x * 100).toFixed(2) + '%', usd = (x) => '$' + x
  const sat = marketBlock(Date.parse('2026-12-12T15:00:00Z'), { referenceUpdatedAt: '2026-12-11T21:00:00Z' })
  const pp = { in_registry: true, issuer: { name: 'coinbase', symbol: 'NVDAc' }, reference: { price_usd: 180, age_s: 64800 }, latest: { dex_price_usd: 183.6, premium: 0.02, age_s: 300 }, notes: [], market: sat }
  check('a listed passport\'s lead puts the session\'s line first', passportLead(pp, 'Base', pct, usd).startsWith(sat.note + ' ISSUER-LISTED: NVDAc'))
  check('...and none in the regular session', passportLead({ ...pp, market: marketBlock(Date.parse('2026-12-08T15:00:00Z')) }, 'Base', pct, usd).startsWith('ISSUER-LISTED'))
  check('a look-alike\'s passport carries no price: its lead is unchanged', passportLead({ in_registry: false, address: '0x' + '44'.repeat(20), resembles: null, market: sat }, 'Base', pct, usd).startsWith('NOT an issuer token'))
  const g = gapsLead({ chains: {}, missing: [], market_now: { session: 'closed', reason: 'weekend' }, market: sat }, pct)
  check('the largest gaps put the session\'s line first, and do not say the session twice', g.startsWith(sat.note) && !g.includes('The US stock market is closed now'), g)
  const g2 = gapsLead({ chains: {}, missing: [], market_now: { session: 'regular' }, market: marketBlock(Date.parse('2026-12-08T15:00:00Z')) }, pct)
  check('...in the session, the old sentence stays', g2.includes('The US stock market is open (regular session) now.'))
}

// ── the site, with a fixed clock ────────────────────────────────────────────────────────────────────────────────────
const LISTED = '0xb200000000000000000000' + 'ab'.repeat(9)
const R = '0x' + 'cc'.repeat(20)
const IMP = '0x' + '44'.repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-session-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const [c, items] of [['base', [{ address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-12-09T00:00:00Z' }]], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-11T06:00:00Z', chain: c, counts: {}, items }))
}
// One record on each co-issuer's list, so neither is unread (an unread list makes a look-alike CANNOT TELL).
const ONDO_REC = { issuer: 'ondo', chain_id: 4663, address: '0x' + 'd0'.repeat(20), symbol: 'EXAon', name: 'Example (Ondo Tokenized)', isin: null, underlying_symbol: 'EXA', multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true, supply_known: false, paused: [], reference: null }
const DINARI = Object.assign([{ address: '0x' + 'd1'.repeat(20), symbol: 'EXA.d', name: 'Example - Dinari', isin: null }], { source: 'https://basescan.org/address/0x' + '11'.repeat(20), block: 256 })
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
const fetchImpl = async (url) => {
  const u = String(url)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-11T20:50:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  throw new Error('offline')
}
// A minute before Friday's close (15:59 New York), then ten minutes after it (16:10).
let t = Date.parse('2026-12-11T20:59:00Z')
const AFTER = Date.parse('2026-12-11T21:10:00Z')
const app = createStocksWeb({ listLocks: false, coIssuers: { readers: { ondo: async () => [ONDO_REC], dinari: async () => DINARI } }, b20: { enabled: false }, roots, fetchImpl, now: () => t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), code: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const base = `http://127.0.0.1:${port}/stocks`
const get = async (p) => (await fetch(base + p)).json()
const html = async (p) => (await fetch(base + p, { headers: { accept: 'text/html' } })).text()
const mcp = async (name, args) => (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result

try {
  await app.coRefresh()
  console.log('in the regular session (Friday 15:59 New York)')
  const v0 = await get(`/verify?chain=base&address=${LISTED}`)
  check('/verify carries market: regular, nothing frozen, no line', v0.listed === true && keysOf(v0.market) === KEYS && v0.market.session === 'regular' && v0.market.reference_frozen_since === null && v0.market.note === null, JSON.stringify(v0.market))
  const landing0 = await html('/')
  check('the landing has no banner in the session, and keeps its slot once, under the site bar', !landing0.includes('class="mk-banner"') && landing0.split('<!--market-banner-->').length === 2 && /<\/(?:header|nav)>\s*<!--market-banner-->/.test(landing0), (landing0.match(/[^\n]*\n[^\n]*<!--market-banner-->/) || [''])[0].slice(-200))
  const mv0 = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED] })
  check('verify_stock_tokens: no line first in the session', /^1 of 1 address is issuer-listed/.test(mv0.content[0].text), mv0.content[0].text)

  t = AFTER
  console.log('after the close (Friday 16:10 New York)')
  const FRI = '2026-12-11T21:00:00.000Z'
  const v = await get(`/verify?chain=base&address=${LISTED}`)
  check('/verify: market post, frozen since Friday\'s close, with the line', keysOf(v.market) === KEYS && v.market.session === 'post' && v.market.reference_frozen_since === FRI && v.market.note.startsWith('US market in after-hours'), JSON.stringify(v.market))
  const nl = await get(`/verify?chain=base&address=${IMP}`)
  check('/verify of a look-alike carries it too, and still says impostor', nl.listed === false && nl.impostor && nl.market?.session === 'post', JSON.stringify(nl).slice(0, 600))
  const batch = await get(`/verify?chain=base&addresses=${LISTED},${IMP}`)
  check('a batch: the session at the top, each result its own block (frozen per token)', batch.market?.session === 'post' && batch.market.reference_frozen_since === null && batch.results.find((r) => r.listed)?.market?.reference_frozen_since === FRI && batch.results.find((r) => !r.listed)?.market?.reference_frozen_since === null, JSON.stringify([batch.market, batch.results.map((r) => r.market)]))
  const rc = await get(`/verify?chain=base&address=${LISTED}&receipt=1`)
  check('the receipt carries market inside its hash', rc.receipt?.market?.reference_frozen_since === FRI && receiptHash(rc.receipt) === rc.receipt.sha256 && receiptHash({ ...rc.receipt, market: { ...rc.receipt.market, session: 'regular' } }) !== rc.receipt.sha256)
  const p = await get(`/api/passport?chain=base&address=${LISTED}`)
  check('the passport carries market beside market_now', p.in_registry === true && keysOf(p.market) === KEYS && p.market.session === 'post' && p.market_now?.session === 'post' && p.market.reference_frozen_since === FRI, JSON.stringify(p.market))
  const ov = await get('/api/overview')
  check('/api/overview carries market: the session at the top, each row its own block', ov.market?.session === 'post' && ov.market.reference_frozen_since === null && Object.values(ov.chains).every((c) => c.rows.every((r) => keysOf(r.market) === KEYS)), JSON.stringify([ov.market, Object.values(ov.chains).map((c) => c.rows.length)]))
  const landing = await html('/')
  check('the landing shows the banner, from the server\'s clock', /<p class="mk-banner" role="status" data-session="post"><b>after-hours<\/b> US market in after-hours: a stock token&#39;s pool keeps trading/.test(landing), (landing.match(/mk-banner[^\n]{0,200}/) || [''])[0])
  const tp = await html('/token/NVDA')
  check('the token page shows the banner', tp.includes('class="mk-banner"') && tp.includes('data-session="post"'))

  console.log('the MCP tools')
  const mv = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED] })
  check('verify_stock_tokens: market in the answer, the line first', mv.structuredContent.market?.session === 'post' && mv.structuredContent.market.reference_frozen_since === null && mv.content[0].text.startsWith(batch.market.note + ' 1 of 1 address'), mv.content[0].text)
  const mi = await mcp('verify_stock_tokens', { chain: 'base', addresses: [IMP] })
  check('...a batch of look-alikes alone carries market but leads with the verdict', mi.structuredContent.market?.session === 'post' && /^0 of 1/.test(mi.content[0].text))
  const mp = await mcp('get_stock_passport', { chain: 'base', address: LISTED })
  check('get_stock_passport: market, and the line first', mp.structuredContent.market?.session === 'post' && mp.content[0].text.startsWith(v.market.note + ' ISSUER-LISTED'), mp.content[0].text.slice(0, 200))
  const mg = await mcp('list_largest_gaps', {})
  check('list_largest_gaps: market, and the line first', mg.structuredContent.market?.session === 'post' && mg.content[0].text.startsWith(ov.market.note), mg.content[0].text.slice(0, 200))
  const sb = await mcp('simulate_buy', { chain: 'base', token: IMP, usd: 100 })
  check('simulate_buy: market in every answer, a refusal too; a look-alike is still refused after the close', sb.structuredContent.outcome === 'refused' && sb.structuredContent.verdict.reason === 'impostor' && keysOf(sb.structuredContent.market) === KEYS && sb.structuredContent.market.session === 'post')
  const cb = await mcp('check_before_buy', { chain: 'base', token: IMP, usd: 100 })
  check('check_before_buy: market, and a look-alike still denied after the close, its lead the decision (no issuer price to speak of)', cb.structuredContent.decision === 'deny' && keysOf(cb.structuredContent.market) === KEYS && cb.structuredContent.market.note && cb.content[0].text.startsWith('DENY '), cb.content[0].text.slice(0, 200))
} catch (e) {
  check('the run', false, e && e.stack)
} finally {
  await app.stop()
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
