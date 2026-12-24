// apps/key-terms-surfaces.test.mjs: every answer that names the 30-day key's terms says them as the sale stands
// (#703 review). With the key on sale, no surface says "planned at" or "until it is on sale" while /pricing says "on
// sale"; with it not on sale, none says the key "is 50 USDC" as if sold. The surfaces, each read from the real server:
//   /pricing (the #key card and its fold), /api/impostors (older), /denylist.json (history), the 403 of /api/history/cases (with_key),
//   /api/history/cases (older_note), MCP list_recent_impostors (no terms of its own, swept), /impostors, /llms.txt,
//   /llms-full.txt (the docs, in one file, less the changelog page: see currentDocsOf), and /openapi.json, whose text is
//   written once at start and so says the terms in a way true in either state (KEY_TERMS_ANY_STATE).
// All fixtures here are synthetic. Run: node apps/key-terms-surfaces.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs' // removed on exit, red or green
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { KEY_TERMS, KEY_TERMS_ANY_STATE, KEY_PRICE_USDC, keyTermsOf, keyOnlyOf } from './stocks-impostors-public.mjs'
import { olderPassNoteOf } from './stocks-history.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { openApiOf } from './x402-discovery.mjs'
import { SOLD_UNITS_PER_MINUTE } from './partner-keys.mjs'
import { BULK_WINDOW_DAYS, CASES_FREE_DAYS } from './stocks-history.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  console.log(line)
  stopAtExpect(line)
}
const NOW = Date.parse('2026-12-18T12:00:00Z')
const hex = (b) => '0x' + b.repeat(20)
const daysAgo = (d) => new Date(NOW - d * 86400e3).toISOString()
const REAL = '0xb200000000000000000000' + 'a1'.repeat(9), RH_REAL = hex('b5')
const lookalike = (address, d) => ({ address, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: REAL, first_seen_at: daysAgo(d) })
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'

const tmp = tempDir('key-terms-surfaces-')
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const c of Object.keys(roots)) {
  const d = path.join(roots[c], 'stock-peg'); fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, 'impostors.json'), JSON.stringify({ generated_at: daysAgo(0.01), chain: c, counts: { registry_symbol: 2 }, listed: 2, items: [lookalike(hex(c === 'base' ? 'c1' : 'c5'), 2), lookalike(hex(c === 'base' ? 'c3' : 'c6'), 20)] }))
}
const fetchImpl = async (url) => {
  const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: REAL, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: daysAgo(0.1), total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'NVDA', tokenName: 'NVIDIA Robinhood Token', isin: 'US67066G1040', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: RH_REAL }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
// The payment module stand-in (as apps/key-sale.test.mjs): the key30 offer at exactly 50 USDC puts the key on sale once
// its keys directory can be written; nothing is bought here.
const x402Of = () => () => ({
  enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => null,
  accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  offers: { pass: { usd: 0.01, atomic: '10000' }, key30: { usd: 50, atomic: '50000000' }, case: { usd: 0.05, atomic: '50000' } },
  network: { v1: 'base', v2: 'eip155:8453', chainId: 8453, testnet: false, usdc: USDC },
  payTo: '0x' + 'd6'.repeat(20),
  offerAcceptsV2: () => null,
  purchase: async () => ({ ok: false, status: 402, error: 'nothing is bought in this test' }),
})

// /llms-full.txt carries every docs page, the changelog among them (docs/changelog.md, from CHANGELOG.md). The
// changelog is history: its entries say what a surface used to say, the pre-sale words included ("It said 'planned,
// not on sale yet' after the sale opened"), and the public export folds every changelog.d fragment into it (22.12: the
// public CI went red on exactly that). The terms as they stand are every other page's: the changelog page is cut, from
// its marker up to the next page's, and nothing else.
const CHANGELOG_PAGE = /<!-- [^\n]*\/docs\/changelog\.md -->[\s\S]*?(?=\n---\n\n<!-- |$)/
const currentDocsOf = (full) => full.replace(CHANGELOG_PAGE, '')

// Synthetic: the changelog between two pages, as it would sit were it not served last; page B says pre-sale words.
const synthPage = (k, t) => `<!-- https://x.test/stocks/docs/${k} -->\n\n${t}\n`
const SYNTH_FULL = [synthPage('a.md', '# A\nfirst'), synthPage('changelog.md', '# Changelog\n\n---\n\nsaid planned at 50 USDC'), synthPage('b.md', '# B\nuntil it is on sale')].join('\n---\n\n')

console.log('the changelog page cut from /llms-full.txt, and nothing else')
{
  const cut = currentDocsOf(SYNTH_FULL)
  check('a page after the changelog is still swept, and the one before', /# A\nfirst/.test(cut) && /# B\nuntil it is on sale/.test(cut) && !/changelog\.md|planned at/.test(cut), JSON.stringify(cut))
}

const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
const textOf = (html) => unesc(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')

/** Every surface, as a map of name → the text it says about the key. */
async function surfaces (onSale) {
  const keysDir = path.join(tmp, onSale ? 'keys-on' : 'keys-off')
  fs.mkdirSync(keysDir, { recursive: true })
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { enabled: false }, roots, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module: onSale ? x402Of() : null, agentTestDir: path.join(tmp, 'at'), signals: { dir: keysDir, keysDir: keysDir + '-owner', key30KeysDir: onSale ? keysDir : null } })
  const { port } = await app.start(0, '127.0.0.1')
  const base = `http://127.0.0.1:${port}/stocks`
  const get = (u, h = {}) => fetch(base + u, { headers: { accept: 'application/json', 'x-real-ip': '198.51.100.' + (onSale ? 7 : 8), ...h } })
  try {
    const out = {}
    const pricing = await (await get('/pricing', { accept: 'text/html' })).text()
    out.pricingHeading = textOf((/<section[^>]*id="key"[\s\S]*?<\/section>/.exec(pricing) || [''])[0])
    // The key's card and its fold under the row, where its terms sit since 23.12 (the row half as tall).
    out['/pricing #key'] = out.pricingHeading + ' ' + textOf((/<details[^>]*id="key-how"[\s\S]*?<\/details>/.exec(pricing) || [''])[0])
    out['/api/impostors older'] = (await (await get('/api/impostors')).json()).chains?.base?.older
    out['/denylist.json history'] = (await (await get('/denylist.json')).json()).history
    out['/api/history/cases 403 with_key'] = (await (await get('/api/history/cases?chain=base&since=2026-09-01T00:00:00Z')).json()).with_key
    out['/api/history/cases older_note'] = (await (await get('/api/history/cases?chain=base')).json()).older_note
    const mcp = await (await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '198.51.100.9' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_recent_impostors', arguments: { chain: 'base' } } }) })).json()
    out['MCP list_recent_impostors'] = JSON.stringify(mcp.result?.structuredContent ?? mcp.result ?? mcp)
    out['/impostors'] = textOf(await (await get('/impostors', { accept: 'text/html' })).text())
    out['/llms.txt'] = await (await get('/llms.txt', { accept: 'text/plain' })).text()
    const full = await (await get('/llms-full.txt', { accept: 'text/plain' })).text()
    out['/llms-full.txt'] = currentDocsOf(full)
    out.llmsFullRaw = full
    const oa = await get('/openapi.json')
    out['/openapi.json'] = oa.status === 200 ? await oa.text() : null
    return out
  } finally { await app.stop() }
}

const SALE = { usd: KEY_PRICE_USDC, path: '/api/key30' }
const ON_TERMS = 'A 30-day key is a partner key sent in the X-POS-Key header, valid for 30 days and reaching back 30 days, at 600 units a minute shared by every address it is used from, and is 50 USDC as one x402 payment with no renewal: buy it at /api/key30 (or see /pricing); a pass does not open older records. A partner key you already hold works the same.'
// Every way a text has said the key is not sold yet: "planned at", "planned, 50 USDC", "planned and not on sale",
// "not on sale yet", "until it is on sale". ("planned as a separate paid call" is another product, and stays.)
const PRE = /planned at|planned, \d|planned and not on sale|not on sale yet|until it is on sale|planned: \d/i
const SOLD = `is ${KEY_PRICE_USDC} USDC as one x402 payment`
// The cut never hides a current page's pre-sale words: page B's are still found by the sweep's own pattern (#724 review).
check('the sweep still finds pre-sale words on a page after the changelog', PRE.test(currentDocsOf(SYNTH_FULL)))
const ANSWERS = ['/api/impostors older', '/denylist.json history', '/api/history/cases 403 with_key', '/api/history/cases older_note']

console.log('the sentences')
// Written out here, never built by the function under test (outside review of #703): a clause dropped from either branch,
// or from the sale-neutral text, is red against these.
const EXPECT_ON = 'A 30-day key is a partner key sent in the X-POS-Key header, valid for 30 days and reaching back 30 days, at 600 units a minute shared by every address it is used from, and is 50 USDC as one x402 payment with no renewal: buy it at /api/key30 (or see /pricing); a pass does not open older records. A partner key you already hold works the same.'
const EXPECT_TESTNET = 'A 30-day key is a partner key sent in the X-POS-Key header, valid for 30 days and reaching back 30 days, at 600 units a minute shared by every address it is used from, and is 10 USDC as one x402 payment with no renewal (Base Sepolia test network, test USDC): buy it at /api/key30 (or see /pricing); a pass does not open older records. A partner key you already hold works the same.'
const EXPECT_OFF = 'A 30-day key is a partner key sent in the X-POS-Key header, valid for 30 days and reaching back 30 days, at 600 units a minute shared by every address it is used from, planned at 50 USDC as one x402 payment with no renewal; a pass does not open older records. Until it is on sale, write to hello@proofofstock.com; a partner key you already hold works the same.'
const EXPECT_ANY = 'A 30-day key is a partner key sent in the X-POS-Key header, valid for 30 days and reaching back 30 days, at 600 units a minute shared by every address it is used from, for 50 USDC as one x402 payment with no renewal; /pricing says whether it is on sale now, and while it is not, write to hello@proofofstock.com. A pass does not open older records; a partner key you already hold works the same.'
check('the on-sale terms, word for word, with where to buy it', keyTermsOf({ usd: 50, path: '/api/key30' }) === EXPECT_ON, keyTermsOf({ usd: 50, path: '/api/key30' }))
check('...on the test network, marked as such at its test price', keyTermsOf({ usd: 10, path: '/api/key30', testnet: true }) === EXPECT_TESTNET, keyTermsOf({ usd: 10, path: '/api/key30', testnet: true }))
check('the not-on-sale terms, word for word', keyTermsOf(null) === EXPECT_OFF && KEY_TERMS === EXPECT_OFF, keyTermsOf(null))
check('the sale-neutral terms, word for word', KEY_TERMS_ANY_STATE === EXPECT_ANY, KEY_TERMS_ANY_STATE)
check('on sale, the terms name the price it is sold at and nothing planned; KEY_TERMS is the not-on-sale sentence', ON_TERMS.includes(SOLD) && !PRE.test(ON_TERMS) && KEY_TERMS === keyTermsOf(null) && PRE.test(KEY_TERMS) && !KEY_TERMS.includes(SOLD))
check('the sale-neutral terms say neither "planned" nor that the key is sold today', !PRE.test(KEY_TERMS_ANY_STATE) && !KEY_TERMS_ANY_STATE.includes(SOLD) && /\/pricing says whether it is on sale now/.test(KEY_TERMS_ANY_STATE))
check('the key\'s rate in the terms is the sold key\'s constant, in both states, never a figure written in', keyTermsOf.toString().includes('${SOLD_UNITS_PER_MINUTE} units a minute') && !/\b600 units/.test(keyTermsOf.toString()) && keyTermsOf(SALE).includes(`at ${SOLD_UNITS_PER_MINUTE} units a minute shared by every address`) && keyTermsOf(null).includes(`at ${SOLD_UNITS_PER_MINUTE} units a minute shared by every address`))
check('keyOnlyOf and olderPassNoteOf carry keyTermsOf of the same sale', keyOnlyOf(SALE).includes(ON_TERMS) && olderPassNoteOf(SALE).includes(ON_TERMS) && keyOnlyOf(null).includes(KEY_TERMS) && olderPassNoteOf(null).includes(KEY_TERMS))

console.log('on sale: every surface')
{
  const s = await surfaces(true)
  check('/pricing says the key is sold, one payment, in its heading (the state every other surface must match)', /^ ?30-day key one payment /.test(s.pricingHeading) && !/not on sale/.test(s.pricingHeading), s.pricingHeading.slice(0, 120))
  const missing = ['/pricing #key', ...ANSWERS].filter((k) => typeof s[k] !== 'string' || !s[k].includes(ON_TERMS))
  check('every answer that names the key carries the on-sale terms, word for word: /pricing, /api/impostors, /denylist.json, the 403, the history note', missing.length === 0, missing.join(', '))
  check('MCP list_recent_impostors answered (it names no key terms; the sweep below reads it too)', typeof s['MCP list_recent_impostors'] === 'string' && /window_days/.test(s['MCP list_recent_impostors']))
  const pre = Object.entries(s).filter(([k, v]) => k !== 'pricingHeading' && k !== 'llmsFullRaw' && typeof v === 'string' && PRE.test(v)).map(([k]) => k)
  check('no surface says "planned at" or "until it is on sale" while the key is on sale', pre.length === 0, pre.join(', '))
  // The cut is the changelog page alone: it was there to cut, and every other page is still swept.
  const pages = (t) => (t.match(/^<!-- [^\n]*\/docs\/[^\n]*\.md -->$/gm) || []).length
  check('.../llms-full.txt is swept less its changelog page only: the page was there, and every other page is still read', /\/docs\/changelog\.md -->/.test(s.llmsFullRaw) && !/\/docs\/changelog\.md -->/.test(s['/llms-full.txt']) && pages(s['/llms-full.txt']) === pages(s.llmsFullRaw) - 1 && pages(s['/llms-full.txt']) > 10, `${pages(s['/llms-full.txt'])} of ${pages(s.llmsFullRaw)}`)
  check('/llms.txt says the key is on sale, at its price, in both places it names it', (s['/llms.txt'].match(/on sale: 50 USDC/g) || []).length === 2, (s['/llms.txt'].match(/.{40}30-day key.{60}/g) || []).join(' | '))
  check('/openapi.json is served, with the sale-neutral terms', typeof s['/openapi.json'] === 'string' && JSON.parse(s['/openapi.json']) && s['/openapi.json'].includes(KEY_TERMS_ANY_STATE.replace(/"/g, '\\"')))
  const api = JSON.parse(s['/openapi.json']), k30 = api.paths?.['/api/key30']?.get
  check('/openapi.json sells the key while it is on sale: /api/key30 in its paths at the key\'s own price, a 402 and a 200', Boolean(k30) && k30['x-payment-info']?.price?.amount === String(KEY_PRICE_USDC) && Boolean(k30.responses?.[402]) && Boolean(k30.responses?.[200]) && k30.summary.includes(`${SOLD_UNITS_PER_MINUTE} units a minute shared by every address`), JSON.stringify(k30 || null).slice(0, 300))
  check('...and its description and guidance say where to buy it, at the sold key\'s rate, and never "ask for one"', [api.info.description, api.info['x-guidance']].every((x) => x.includes(`at ${SOLD_UNITS_PER_MINUTE} units a minute shared by every address it is used from: buy it at GET /api/key30 over x402 for ${KEY_PRICE_USDC} USDC`) && !/ask for one/.test(x)), api.info.description.slice(-400))
  check('/llms.txt keeps the two free windows apart: the MCP list\'s 7 days, the case events\' 14', s['/llms.txt'].includes(`\`list_recent_impostors\` is a ${BULK_WINDOW_DAYS}-day window`) && s['/llms.txt'].includes(`\`/api/history/cases\` gives the last ${BULK_WINDOW_DAYS} days by default and back to ${CASES_FREE_DAYS} free`) && !/and `\/api\/history\/cases` are a \d+-day window/.test(s['/llms.txt']))
}

console.log('not on sale: every surface')
{
  const s = await surfaces(false)
  check('/pricing says "not on sale yet" in its heading', /^ ?30-day key not on sale yet /.test(s.pricingHeading), s.pricingHeading.slice(0, 120))
  const missing = ['/pricing #key', ...ANSWERS].filter((k) => typeof s[k] !== 'string' || !s[k].includes(EXPECT_OFF))
  check('every answer that names the key carries the not-on-sale terms, word for word: /pricing and the rest', missing.length === 0, missing.join(', '))
  check('/llms.txt says the key is planned and not on sale yet', /30-day key, planned and not on sale yet/.test(s['/llms.txt']) && /planned, 50 USDC, one x402 payment, not on sale yet/.test(s['/llms.txt']) && !/on sale: 50 USDC/.test(s['/llms.txt']))
  const sold = Object.entries(s).filter(([k, v]) => k !== 'llmsFullRaw' && typeof v === 'string' && v.includes(SOLD)).map(([k]) => k)
  check('no surface says the key is sold at a price while it is not on sale', sold.length === 0, sold.join(', '))
  // This server sells no pass either, so it serves no /openapi.json: the builder, as a server with passes and no key sale has it.
  const api = openApiOf({ origin: 'https://x', priceUsd: 0.01, passMinutes: 10, passRate: 600, freeRate: 60, version: '0', keySale: null })
  check('/openapi.json sells no key while none is on sale: no /api/key30, and its text says it is not on sale yet and where to write', !api.paths['/api/key30'] && [api.info.description, api.info['x-guidance']].every((x) => x.includes('; it is not on sale yet: write to hello@proofofstock.com. The pass does not open them.')))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
