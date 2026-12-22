// apps/scan-page-browser.test.mjs: /scan in a real browser against a stubbed api/scan (owner, 18.12: pressing Scan said
// "The scan could not reach the server" and scrolled the page down, while the live nginx refused POST /api/scan with
// a 403). This holds:
//   - a refused scan moves nothing: the page stays where it was, and the error is said under the form;
//   - a 403, 404 or 405 from our own route says the scan is not available right now; "could not reach" is kept for a
//     request that never got an answer;
//   - a scan with results shows them, and the page moves only when they are off screen;
//   - a company logo (apps/stocks-logos.mjs) is drawn on an ORIGINAL card only, from the line's own data: URI: never on
//     a look-alike or an unlisted card even if a line carried one, never from a URL, and no request is made for it.
// A headless Chrome (or Edge, or Chromium) loads the app on the loopback, as apps/landing-rhythm-browser.test.mjs does;
// every request off the loopback is failed before it is sent. With no browser the suite says SKIP and passes, unless
// POS_BROWSER_TEST=required or --required is given: the lock manifests pass --required, so a runner with no browser
// fails them instead of reading a skip as green.
//
// Run: node apps/scan-page-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'
import { sanitiseLogo, encodePng } from './stocks-logos.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const CANDIDATES = [
  process.env.CHROME_BIN,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)
const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--required')
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-scanpage-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let PAGE = null
for (const p of ['/stocks/scan', '/scan']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="sc-form"/.test(await r.text())) { PAGE = ORIGIN + p; break } }

// One answer per wallet from the stubbed route; 'drop' is a request that never gets an answer.
const W = (b) => '0x' + b.repeat(20)
const T_REAL = W('11')
const BIG = { base: 2039, robinhood: 4210 }
const SCANS = {
  [W('a1')]: { status: 403, body: '<html>403 Forbidden</html>', type: 'text/html' },
  [W('a2')]: { status: 404, body: '{"error":"not found"}', type: 'application/json' },
  [W('a3')]: { status: 405, body: '', type: 'text/plain' },
  [W('a4')]: 'drop',
  [W('a5')]: { status: 502, body: 'bad gateway', type: 'text/plain' },
  [W('b2')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain_error', chain: 'base', error: 'busy' },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 0, unread: 0, chains: { base: { error: 'busy' } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  // The verdict's rule (outside review of #654, 18.12): a chain read in full only; a look-alike found always said.
  [W('d1')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'chain', chain: 'robinhood', targets: 4 },
    { t: 'read', chain: 'base', done: 3, of: 3, hits: [] },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { targets: 3, read: 3, held: 0, unread: 0 }, robinhood: { targets: 4, read: 0, held: 0, unread: 0 } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  [W('d2')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [1] },
    { t: 'holding', chain: 'base', address: '0x' + '22'.repeat(20), state: 'lookalike', imitates: 'NVDA', report: './impostors' },
    { t: 'done', original: 0, lookalike: 1, unlisted: 0, read: 3, unread: 0, chains: { base: { targets: 3, read: 3, held: 1, unread: 0 } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  [W('d3')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [] },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { targets: 3, read: 3, held: 0 } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  // A scan whose lists changed, or went stale, while it ran (outside review of #696, round 14): never "every token we know".
  [W('f1')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [] },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, unread_lookalikes: 0, list_stale: 0, chains: { base: { targets: 3, read: 3, held: 0, unread: 0, unread_lookalikes: 0, inventory_changed: true } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  [W('f2')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [] },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, unread_lookalikes: 0, list_stale: 0, chains: { base: { targets: 3, read: 3, held: 0, unread: 0, unread_lookalikes: 0, list_stale: true } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  [W('f3')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [] },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, unread_lookalikes: 0, list_stale: 0, chains: { base: { targets: 3, read: 3, held: 0, unread: 0, unread_lookalikes: 0 } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  // A summary with no read count (round 15): a look-alike is said, the footer never prints "Read undefined" or "every token".
  [W('f4')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [1] },
    { t: 'holding', chain: 'base', address: '0x' + '44'.repeat(20), state: 'lookalike', imitates: 'NVDA', report: './impostors' },
    { t: 'done', original: 0, lookalike: 1, unlisted: 0, unknown: 0, unread: 0, chains: { base: { targets: 3, read: 3, held: 1, unread: 0 } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  // A holding on a chain whose lists changed under the scan (rounds 16, 17): sent once, already unknown, said why.
  [W('f5')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [1] },
    { t: 'holding', chain: 'base', address: '0x' + '55'.repeat(20), state: 'unknown', reason: 'inventory_changed', passport: './p' },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 1, read: 3, unread: 0, unread_lookalikes: 0, list_stale: 0, chains: { base: { targets: 3, read: 3, held: 1, unread: 0, unread_lookalikes: 0, inventory_changed: true } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  [W('b1')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 },
    { t: 'read', chain: 'base', done: 3, of: 3, hits: [0] },
    { t: 'holding', chain: 'base', address: T_REAL, state: 'original', symbol: 'NVDAc', name: 'NVIDIA', issuer: 'Coinbase', passport: `./?chain=base&address=${T_REAL}` },
    { t: 'done', original: 1, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, unread_lookalikes: 0, chains: { base: { read: 3, held: 1, unread: 0 } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  // Price and health per original (apps/scan-health.mjs, owner 19.12): one with every number, one with none to give.
  [W('e1')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 },
    { t: 'read', chain: 'base', done: 3, of: 3, hits: [0, 1] },
    { t: 'holding', chain: 'base', address: T_REAL, state: 'original', symbol: 'NVDAc', name: 'NVIDIA', issuer: 'Coinbase', passport: `./?chain=base&address=${T_REAL}`, amount: '2',
      health: { value: { usd: 360, price_usd: 180, source: 'Coinbase: net asset value per token, from the issuer\'s list', at: '2026-12-18T14:50:00Z', age_s: 600, market_open: false, market_session: 'post', why: null },
        pool_vs_issuer: { ratio: -0.0123, source: 'the deepest pool\'s price against the issuer\'s price per token, read every 15 minutes', pool: '0x' + 'ab'.repeat(20), at: '2026-12-18T14:45:00Z', why: null },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: ['MINT'], paused_why: null, halted: null, halted_why: 'halt_not_reported', paused_on_chain: null, transfers_paused: null, transfers_restricted: null, restricted_why: 'chain_not_read', chain_why: 'chain_not_read', multiplier: 1, multiplier_pending: 8, multiplier_pending_at: '2026-12-22T14:30:00Z', source: 'Coinbase\'s own list', at: '2026-12-18T14:58:00Z' } } },
    { t: 'holding', chain: 'base', address: '0x' + '33'.repeat(20), state: 'original', symbol: 'TSLAc', name: 'Tesla', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: null, why: 'passport_unavailable' },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'passport_unavailable' },
        reserve: { attested_at: null, source: null, issuer: null, why: 'passport_unavailable' },
        status: { paused: null, paused_why: 'passport_unavailable', halted: null, paused_on_chain: null, transfers_paused: null, transfers_restricted: null, restricted_why: 'passport_unavailable', chain_why: 'passport_unavailable', multiplier: null, split_why: 'passport_unavailable', multiplier_pending: null, multiplier_pending_at: null, source: null, at: null } } },
    { t: 'holding', chain: 'base', address: '0x' + '44'.repeat(20), state: 'original', symbol: 'AAPLc', name: 'Apple', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: 200, price_usd: 200, source: 'Coinbase: net asset value per token, from the issuer\'s list', at: null, age_s: null, market_open: true, why: null },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'no_reading' },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: [], paused_why: null, halted: false, halted_why: null, halted_source: 'Coinbase\'s price feed', halted_at: '2026-12-18T14:40:00Z', split_why: null, paused_on_chain: false, transfers_paused: false, transfers_restricted: false, restricted_why: null, chain_why: null, multiplier: 1, multiplier_pending: null, multiplier_pending_at: null, source: 'Coinbase\'s own list', at: null, chain: { source: 'the token contract, read from Base', block: 4100, at: '2026-12-18T15:01:00Z' } } } },
    { t: 'holding', chain: 'base', address: '0x' + '55'.repeat(20), state: 'original', symbol: 'SPYon', name: 'SPDR', issuer: 'Ondo', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, why: 'no_reference' },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'no_reference' },
        reserve: { attested_at: null, source: null, issuer: 'Ondo', why: 'not_published' },
        status: { paused: null, paused_why: 'pause_not_reported', halted: false, paused_on_chain: null, transfers_paused: null, transfers_restricted: null, restricted_why: 'chain_not_read_here', chain_why: 'chain_not_read_here', multiplier: 1, split_why: 'split_not_reported', multiplier_pending: null, multiplier_pending_at: null, source: 'Ondo\'s own list', at: '2026-12-18T14:58:00Z' } } },
    { t: 'holding', chain: 'base', address: '0x' + '66'.repeat(20), state: 'original', symbol: 'MSFTc', name: 'Microsoft', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, why: 'no_reference' },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'no_reference' },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: [], paused_why: null, halted: false, paused_on_chain: null, transfers_paused: true, transfers_restricted: null, restricted_why: 'chain_not_read', chain_why: 'chain_not_read', multiplier: 1, split_why: 'split_not_reported', multiplier_pending: null, multiplier_pending_at: null, source: 'Coinbase\'s own list', at: '2026-12-18T14:58:00Z', chain: { source: 'the token contract, read from Base', block: 4242, at: '2026-12-18T15:07:00Z' } } } },
    { t: 'holding', chain: 'base', address: '0x' + '77'.repeat(20), state: 'original', symbol: 'NFLXc', name: 'Netflix', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, why: 'no_reference' },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'no_reference' },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: [], paused_why: null, halted: false, halted_why: null, paused_on_chain: null, transfers_paused: null, transfers_restricted: null, restricted_why: 'chain_not_read', chain_why: 'chain_not_read', chain_earlier: { transfers_paused: true, paused_on_chain: false, at: '2026-12-18T09:00:00Z' }, multiplier: 1, split_why: 'split_not_reported', multiplier_pending: null, multiplier_pending_at: null, source: 'Coinbase\'s own list', at: '2026-12-18T14:58:00Z' } } },
    { t: 'holding', chain: 'base', address: '0x' + '88'.repeat(20), state: 'original', symbol: 'AMZNc', name: 'Amazon', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, why: 'no_reference' },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'no_reference' },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: ['MINT'], paused_why: null, halted: false, halted_why: null, halted_source: 'Coinbase\'s price feed', halted_at: '2026-12-18T15:00:00Z', split_why: null, paused_on_chain: true, transfers_paused: false, transfers_restricted: false, restricted_why: null, chain_why: null, chain_earlier: null, multiplier: 1, multiplier_pending: null, multiplier_pending_at: null, source: 'Coinbase\'s own list', at: '2026-12-18T14:58:00Z', chain: { source: 'the token contract, read from Base', block: 4300, at: '2026-12-18T15:10:00Z' } } } },
    { t: 'holding', chain: 'base', address: '0x' + '99'.repeat(20), state: 'original', symbol: 'GOOGc', name: 'Alphabet', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, why: 'no_reference' },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'no_reference' },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: [], paused_why: null, halted: false, halted_why: null, split_why: null, paused_on_chain: null, transfers_paused: false, transfers_restricted: null, restricted_why: 'chain_not_read', chain_why: 'chain_not_read', chain_earlier: null, multiplier: 1, multiplier_pending: null, multiplier_pending_at: null, source: 'Coinbase\'s own list', at: '2026-12-18T14:58:00Z', chain: { source: 'the token contract, read from Base', block: 4400, at: '2026-12-18T15:12:00Z' } } } },
    { t: 'holding', chain: 'base', address: '0x' + 'aa'.repeat(20), state: 'original', symbol: 'METAc', name: 'Meta', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, why: 'no_reference' },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'no_reference' },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: null, paused_why: 'pause_not_reported', halted: null, halted_why: 'halt_not_reported', halted_source: null, halted_at: null, split_why: 'split_not_reported', paused_on_chain: null, transfers_paused: null, transfers_restricted: null, restricted_why: 'chain_not_read', chain_why: 'chain_not_read', chain_earlier: { transfers_paused: false, paused_on_chain: false, transfers_restricted: true, at: '2026-12-18T09:00:00Z' }, multiplier: null, multiplier_pending: null, multiplier_pending_at: null, source: 'Coinbase\'s own list', at: '2026-12-18T14:58:00Z', chain: null } } },
    { t: 'holding', chain: 'base', address: '0x' + 'bb'.repeat(20), state: 'original', symbol: 'AMDc', name: 'AMD', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, why: 'no_reference' },
        pool_vs_issuer: { ratio: 0.00003, source: 'the deepest pool\'s price against the issuer\'s price per token, read every 15 minutes', pool: '0x' + 'cd'.repeat(20), at: '2026-12-18T14:45:00Z', why: null },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: [], paused_why: null, halted: false, halted_why: null, halted_source: 'Coinbase\'s price feed', halted_at: '2026-12-18T15:00:00Z', split_why: null, paused_on_chain: false, transfers_paused: false, transfers_restricted: true, restricted_why: null, chain_why: null, chain_earlier: null, multiplier: 1, multiplier_pending: null, multiplier_pending_at: null, source: 'Coinbase\'s own list', at: '2026-12-18T14:58:00Z', chain: { source: 'the token contract, read from Base', block: 4500, at: '2026-12-18T15:14:00Z' } } } },
    { t: 'done', original: 10, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, unread_lookalikes: 0, chains: { base: { targets: 3, read: 3, held: 10, unread: 0 } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  // Every contract we know on both chains, about as many as live (owner, 18.12: a cell per contract made the page screens
  // long): five holdings, read in batches as the server reads them.
  [W('c1')]: { status: 200, type: 'application/x-ndjson', body: bigScan().map((l) => JSON.stringify(l)).join('\n') + '\n' },
}
// A scan whose lines carry logos where the server never would: the page must still draw one on the original card only.
const LOGO = 'data:image/png;base64,' + sanitiseLogo(encodePng({ width: 4, height: 4, rgba: Buffer.alloc(64, 180) })).toString('base64')
const T = (b) => '0x' + b.repeat(20)
SCANS[W('e2')] = { status: 200, type: 'application/x-ndjson', body: [
  { t: 'chain', chain: 'base', targets: 6 }, { t: 'read', chain: 'base', done: 6, of: 6, hits: [0, 1, 2, 3, 4, 5] },
  { t: 'holding', chain: 'base', address: T('31'), state: 'original', symbol: 'NVDAc', name: 'NVIDIA Corporation', issuer: 'Coinbase', passport: './p1', logo: LOGO },
  { t: 'holding', chain: 'base', address: T('32'), state: 'original', symbol: 'TSLAc', name: 'Tesla Inc.', issuer: 'Coinbase', passport: './p2' },
  { t: 'holding', chain: 'base', address: T('33'), state: 'original', symbol: 'MSTRc', name: 'Strategy Inc.', issuer: 'Coinbase', passport: './p3', logo: 'https://logos.example/mstr.png' },
  { t: 'holding', chain: 'base', address: T('34'), state: 'lookalike', imitates: 'NVDAc', original: T('31'), original_passport: './p1', report: './r', passport: './p4', logo: LOGO },
  { t: 'holding', chain: 'base', address: T('35'), state: 'unlisted', passport: './p5', logo: LOGO },
  // The issuer's list gave no name (the server sends name: null): the logo's alt falls back to the ticker.
  { t: 'holding', chain: 'base', address: T('36'), state: 'original', symbol: 'CRCLc', name: null, issuer: 'Coinbase', passport: './p6', logo: LOGO },
  { t: 'done', original: 4, lookalike: 1, unlisted: 1, unknown: 0, read: 6, unread: 0, unread_lookalikes: 0, chains: { base: { targets: 6, read: 6, held: 6, unread: 0 } } },
].map((l) => JSON.stringify(l)).join('\n') + '\n' }
function bigScan () {
  const out = [], of = { base: BIG.base, robinhood: BIG.robinhood }, held = { base: [7, 1500, 2030], robinhood: [12, 4000] }
  for (const chain of ['base', 'robinhood']) {
    out.push({ t: 'chain', chain, targets: of[chain] })
    for (let done = 0; done < of[chain];) { const from = done; done = Math.min(of[chain], done + 400); out.push({ t: 'read', chain, done, of: of[chain], hits: held[chain].filter((i) => i >= from && i < done) }) }
    for (const i of held[chain]) { const a = '0x' + String(i).padStart(40, '7'); out.push({ t: 'holding', chain, address: a, state: 'original', symbol: 'T' + i + 'c', name: 'Token ' + i, issuer: chain === 'base' ? 'Coinbase' : 'Robinhood', passport: `./?chain=${chain}&address=${a}` }) }
  }
  out.push({ t: 'done', original: 5, lookalike: 0, unlisted: 0, unknown: 0, read: BIG.base + BIG.robinhood, unread: 0, unread_lookalikes: 0, chains: { base: { read: BIG.base, held: 3, unread: 0 }, robinhood: { read: BIG.robinhood, held: 2, unread: 0 } } })
  return out
}

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
const requested = [] // every URL the page asked for, through the Fetch domain
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-scanpage-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile) })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : ''))
  const devPort = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json()
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; setTimeout(() => reject(new Error('the DevTools socket did not open in 10 s')), 10e3) })
  ws.onclose = () => { for (const { reject } of pending.values()) reject(new Error('the DevTools socket closed')); pending.clear() }
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result) }
    else if (msg.method) for (const h of handlers) h(msg)
  }
}
const dropBrowser = async () => {
  try { ws && ws.close() } catch (_) {}
  ws = null
  await closeBrowser(proc, profile)
}
const send = (method, params = {}) => new Promise((resolve, reject) => {
  if (!ws || ws.readyState !== 1) { reject(new Error('the DevTools socket is not open')); return }
  const id = nextId++
  const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error(method + ' got no answer in 30 s')) }, 30e3)
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
  ws.send(JSON.stringify({ id, method, params }))
})
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(50) } return false }

try {
  check('the app serves /scan', PAGE != null)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && REQUIRED) throw new Error('the browser did not start, and the browser test is required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  // Every way the page can move itself is noted, so a scroll that had nowhere to go is still seen.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { window.__scrolls = []; const note = (k) => function (...a) { window.__scrolls.push(k); return this === window ? orig[k].apply(window, a) : origEl.apply(this, a) }; const orig = { scrollTo: window.scrollTo, scrollBy: window.scrollBy }; const origEl = Element.prototype.scrollIntoView; window.scrollTo = note('scrollTo'); window.scrollBy = note('scrollBy'); Element.prototype.scrollIntoView = note('scrollIntoView') })()` })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const { requestId, request } = msg.params
    const u = new URL(request.url)
    requested.push(request.url)
    if (u.hostname !== '127.0.0.1') { send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {}); return }
    if (u.pathname.endsWith('/api/hit')) return send('Fetch.fulfillRequest', { requestId, responseCode: 204, body: '' }).catch(() => {})
    if (u.pathname.endsWith('/api/scan') && request.method === 'POST') {
      let w = null; try { w = JSON.parse(request.postData || '{}').wallet } catch (_) {}
      const s = SCANS[w]
      if (s === 'drop' || !s) return send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }).catch(() => {})
      return send('Fetch.fulfillRequest', { requestId, responseCode: s.status, responseHeaders: [{ name: 'content-type', value: s.type }], body: Buffer.from(s.body).toString('base64') }).catch(() => {})
    }
    send('Fetch.continueRequest', { requestId }).catch(() => {})
  })
  // A phone: the form near the top, the results below the screen.
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 640, deviceScaleFactor: 1, mobile: true })
  const load = async () => { await send('Page.navigate', { url: PAGE }); if (!(await until(`document.readyState === 'complete' && !!document.getElementById('sc-form')`))) throw new Error('/scan did not load'); await sleep(200) }
  const scan = async (wallet) => {
    await js(`(() => { scrollTo(0, 0); window.__scrolls = []; window.__scope = { h: 0, box: 0, cells: 0 }; if (!window.__seen) { window.__seen = new MutationObserver(() => { const s = document.getElementById('sc-scope'); window.__scope.h = Math.max(window.__scope.h, s.getBoundingClientRect().height); for (const b of s.querySelectorAll('.sc-chain-scope')) window.__scope.box = Math.max(window.__scope.box, b.getBoundingClientRect().height); for (const g of s.querySelectorAll('.sc-grid')) window.__scope.cells = Math.max(window.__scope.cells, g.children.length) }); window.__seen.observe(document.getElementById('sc-stage'), { subtree: true, childList: true, attributes: true, characterData: true }) } const i = document.getElementById('sc-wallet'); i.value = ${JSON.stringify(wallet)}; document.getElementById('sc-form').requestSubmit(); return true })()`)
    await until(`!document.getElementById('sc-go').disabled`, 15000)
    await sleep(300)
    return js(`({ moves: window.__scrolls.length, y: scrollY, err: document.getElementById('sc-err').hidden ? '' : document.getElementById('sc-err').textContent, verdict: document.getElementById('sc-verdict').hidden ? '' : document.getElementById('sc-verdict').innerText, vtop: document.getElementById('sc-verdict').getBoundingClientRect().top, vbot: document.getElementById('sc-verdict').getBoundingClientRect().bottom, h: innerHeight, scope: window.__scope, rowsTop: document.getElementById('sc-rows').getBoundingClientRect().top + scrollY, rows: [...document.querySelectorAll('#sc-rows .sc-row')].filter((r) => r.querySelector('a.sc-link')).length, count: document.getElementById('sc-count').textContent, foot: document.getElementById('sc-foot').textContent, scopeShown: document.getElementById('sc-scope').getBoundingClientRect().height })`)
  }
  await load()
  console.log('refused')
  for (const [b, st] of [['a1', 403], ['a2', 404], ['a3', 405]]) {
    const r = await scan(W(b))
    check(`a ${st} from our route: "not available right now", and the page did not move`, r.err === 'The scan is not available right now; try again later.' && r.y === 0 && r.moves === 0, JSON.stringify(r))
  }
  const net = await scan(W('a4'))
  check('a request that never got an answer: "could not reach", and the page did not move', /^The scan could not reach the server/.test(net.err) && net.y === 0 && net.moves === 0, JSON.stringify(net))
  const gw = await scan(W('a5'))
  check('another failure from the server: neither of those, and the page did not move', gw.err === 'The scan did not work just now; try again in a minute.' && gw.y === 0 && gw.moves === 0, JSON.stringify(gw))
  const none = await scan(W('b2'))
  check('a scan that read no chain says so in its verdict, and the page did not move', /We could not scan right now/.test(none.verdict) && none.y === 0 && none.moves === 0, JSON.stringify(none))
  console.log('the verdict: a chain read in full only, a look-alike always said')
  const zc = await scan(W('d1'))
  check('a chain with no error that read none of its contracts: not the whole answer, never "no tokenized stocks here"', /Not the whole answer/.test(zc.verdict) && !/No tokenized stocks here/.test(zc.verdict), zc.verdict)
  const hs = await scan(W('d2'))
  check('a look-alike found outranks a summary missing a count: the hit is said', /A look-alike is in this wallet/.test(hs.verdict), hs.verdict)
  const oc = await scan(W('d3'))
  check('a chain entry with no unread count, three read: incomplete, never "nothing was read"', /The answer came back incomplete/.test(oc.verdict) && !/Nothing was read/.test(oc.verdict), oc.verdict)
  const every = /every issuer's stock token and every look-alike we have flagged/
  const chg = await scan(W('f1'))
  check('a scan whose list changed while it ran: not the whole answer, and the footer never says it read every token we know', /Not the whole answer/.test(chg.verdict) && !/No tokenized stocks here/.test(chg.verdict) && !every.test(chg.foot) && /changed during the scan; ask again/.test(chg.foot), JSON.stringify({ v: chg.verdict, f: chg.foot }))
  const stl = await scan(W('f2'))
  check('...nor one whose list went stale', /Not the whole answer/.test(stl.verdict) && !every.test(stl.foot) && /past its last successful read/.test(stl.foot), JSON.stringify({ v: stl.verdict, f: stl.foot }))
  const whole = await scan(W('f3'))
  check('...while a whole scan still says it read every token we know', /No tokenized stocks here/.test(whole.verdict) && every.test(whole.foot), JSON.stringify({ v: whole.verdict, f: whole.foot }))
  const nr = await scan(W('f4'))
  check('a summary with no read count: the look-alike is said, and the footer never says "Read undefined" or every token we know', /A look-alike is in this wallet/.test(nr.verdict) && !/undefined/.test(nr.foot) && !every.test(nr.foot), JSON.stringify({ v: nr.verdict, f: nr.foot }))
  const rv = await scan(W('f5'))
  const rvCards = await js(`[...document.querySelectorAll('#sc-rows .sc-row')].map((r) => r.className + ' | ' + r.textContent)`)
  check('a holding whose lists changed under the scan: one card, unknown, the reason said, and the wallet not called a look-alike holder', rvCards.length === 1 && /is-unknown/.test(rvCards[0]) && /changed during the scan; ask again/.test(rvCards[0]) && !/A look-alike is in this wallet/.test(rv.verdict) && /Not the whole answer/.test(rv.verdict), JSON.stringify({ cards: rvCards, v: rv.verdict }))
  console.log('results')
  const ok = await scan(W('b1'))
  check('a scan with results shows its verdict on screen, the page brought down to it', /Everything here is original/.test(ok.verdict) && ok.y > 0 && ok.vtop >= -1 && ok.vbot <= ok.h + 1, JSON.stringify(ok))
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 2400, deviceScaleFactor: 1, mobile: false })
  await load()
  const tall = await scan(W('b1'))
  check('...and on a screen where the results are already in view, the page does not move', /Everything here is original/.test(tall.verdict) && tall.y === 0 && tall.moves === 0, JSON.stringify(tall))

  console.log('price and health per original')
  const ph = await scan(W('e1'))
  const hp = await js(`[...document.querySelectorAll('#sc-rows .sc-row')].map((r) => { const h = r.querySelector('.sc-health'); return h ? [...h.querySelectorAll('.sc-h')].map((d) => ({ k: d.querySelector('.sc-h-k').textContent, v: d.querySelector('.sc-h-v').childNodes[0].textContent, s: (d.querySelector('.sc-h-s') || {}).textContent || '', gap: d.classList.contains('is-gap') })) : null })`)
  const [full, gaps, undated, ondo, onchain, earlier, minted, partial, nothing, restricted] = hp
  const get = (rows, k) => (rows || []).find((x) => x.k === k) || {}
  check('an original shows its value, with the issuer price it rests on and its time', get(full, 'Value').v === '$360.00' && /Coinbase: net asset value/.test(get(full, 'Value').s) && /14:50 UTC, 18 Dec/.test(get(full, 'Value').s) && /after hours/.test(get(full, 'Value').s), JSON.stringify(full))
  check('...the session by name: after hours, never "market closed" outside the closed session', !/market closed/.test(get(full, 'Value').s), get(full, 'Value').s)
  check('...the price per token beside it, with the same source and time', get(full, 'Price per token').v === '$180.00' && /Coinbase: net asset value/.test(get(full, 'Price per token').s) && /14:50 UTC, 18 Dec/.test(get(full, 'Price per token').s), JSON.stringify(full))
  check('...the pool against the issuer\'s price, named as that and never "premium", with its source and time', get(full, 'Pool vs issuer price').v === "1.23% below the issuer's price" && /deepest pool/.test(get(full, 'Pool vs issuer price').s) && /14:45 UTC/.test(get(full, 'Pool vs issuer price').s) && !full.some((x) => /premium|discount/i.test(x.k)), JSON.stringify(full))
  check('...no reserve report: the issuer named, never a date, and not drawn as a gap', get(full, 'Reserve report').v === 'No machine-readable reserve report from Coinbase' && get(full, 'Reserve report').gap === false, JSON.stringify(get(full, 'Reserve report')))
  check('...a pause and a pending split, from the issuer\'s list, with its time', /paused by the issuer: mint/i.test(get(full, 'Status').v) && /one token will stand for 8 shares from 14:30 UTC, 22 Dec/.test(get(full, 'Status').v) && /Coinbase's own list · 14:58 UTC/.test(get(full, 'Status').s), JSON.stringify(get(full, 'Status')))
  check('a passport not read: every number "not shown" with the reason, never $0.00 or 0%', ['Value', 'Pool vs issuer price'].every((k) => get(gaps, k).v === 'Not shown' && /passport could not be read/.test(get(gaps, k).s) && get(gaps, k).gap) && !JSON.stringify(gaps).includes('$0.00') && !/\b0(\.0+)?%/.test(JSON.stringify(gaps)), JSON.stringify(gaps))
  check('...its status "not shown", never "no pause" and never a source that was not read', get(gaps, 'Status').v === 'Not shown' && get(gaps, 'Status').gap && !/issuer's list|own list/.test(get(gaps, 'Status').s), JSON.stringify(get(gaps, 'Status')))
  check('an issuer that reports no pauses: what was read said as clear, the pause "not checked", never "no pause"', get(ondo, 'Status').v === 'No halt reported; not checked: a pause or a pending split' && get(ondo, 'Status').gap === true && /does not report pauses/.test(get(ondo, 'Status').s) && !/^No pause/.test(get(ondo, 'Status').v), JSON.stringify(get(ondo, 'Status')))
  // Fail closed (outside review, 21.12, round 3): a halt the feed does not report is "not checked", even beside a found pause.
  check('a found pause never hides a halt not checked', /not checked: a halt/.test(get(full, 'Status').v) && /does not say whether trading is halted/.test(get(full, 'Status').s), JSON.stringify(get(full, 'Status')))
  check('"No pause, halt or pending split" only when every one was read', get(undated, 'Status').v === 'No pause, halt or pending split' && get(full, 'Status').v !== 'No pause, halt or pending split', JSON.stringify(get(undated, 'Status')))
  // Round 4 (outside review, 21.12): the halt with its feed's own time, never the list's; a split clear only where reported.
  check('a halt read from the feed is dated with the feed\'s own time, beside the list\'s', /halt: Coinbase's price feed · 14:40 UTC, 18 Dec/.test(get(undated, 'Status').s), JSON.stringify(get(undated, 'Status')))
  check('a list that does not report splits: "not checked: a pending split", never clear', get(onchain, 'Status').v === 'No halt or pause reported; not checked: a pending split' && /does not report pending splits/.test(get(onchain, 'Status').s) && get(onchain, 'Status').gap === true, JSON.stringify(get(onchain, 'Status')))
  check('a confirmed transfer pause, in a row of its own, never hides the mint or burn check not read', /^Transfers of the token are paused; not checked: a mint or burn pause or the transfer rules$/.test(get(onchain, 'On chain').v) && /could not be read/.test(get(onchain, 'On chain').s) && get(onchain, 'On chain').gap === false && !/on chain|transfers/.test(get(onchain, 'Status').v), JSON.stringify(onchain))
  check('a pause only an earlier read saw: a warning, its own time, "not re-read", never a current pause', /^An earlier read saw transfers paused \(09:00 UTC, 18 Dec\), not re-read since; not checked: a mint or burn pause or a transfer pause or the transfer rules$/.test(get(earlier, 'On chain').v) && get(earlier, 'On chain').gap === false && !/^Transfers of the token are paused/.test(get(earlier, 'On chain').v), JSON.stringify(get(earlier, 'On chain')))
  check('a confirmed mint or burn pause with transfers read clear: both said, side by side, with the read\'s block and time', get(minted, 'On chain').v === 'The issuer has paused minting or burning on chain; no transfer pause' && /block 4300/.test(get(minted, 'On chain').s) && /15:10 UTC/.test(get(minted, 'On chain').s) && get(minted, 'On chain').gap === false, JSON.stringify(get(minted, 'On chain')))
  check('a list pause found never hides the checks read clear: said beside it', get(minted, 'Status').v === 'Paused by the issuer: mint; no halt or pending split reported' && get(minted, 'Status').gap === false, JSON.stringify(get(minted, 'Status')))
  check('a partial contract read: the transfer pause read clear said beside the mint or burn pause not checked', get(partial, 'On chain').v === 'No transfer pause; not checked: a mint or burn pause or the transfer rules' && /could not be read/.test(get(partial, 'On chain').s) && /block 4400/.test(get(partial, 'On chain').s), JSON.stringify(get(partial, 'On chain')))
  check('nothing on the list read clear: "Not checked" alone, never an empty "No  reported"', get(nothing, 'Status').v === 'Not checked: a halt or a pause or a pending split' && get(nothing, 'Status').gap === true && !/No\s+reported/.test(get(nothing, 'Status').v), JSON.stringify(get(nothing, 'Status')))
  check('a restriction only an earlier read saw: a warning, its own time, "not re-read", never a current refusal', /^An earlier read saw transfer rules refusing an ordinary wallet or a venue \(09:00 UTC, 18 Dec\), not re-read since/.test(get(nothing, 'On chain').v), JSON.stringify(get(nothing, 'On chain')))
  check('transfers restricted with both pauses read clear: the restriction said, never "No pause on chain" alone', get(restricted, 'On chain').v === 'The token\'s transfer rules refuse an ordinary wallet or a venue; no mint or burn pause or transfer pause' && /block 4500/.test(get(restricted, 'On chain').s), JSON.stringify(get(restricted, 'On chain')))
  check('a pool ratio under a hundredth of a percent: "<0.01% above", never "0.00% above"', get(restricted, 'Pool vs issuer price').v === "<0.01% above the issuer's price", JSON.stringify(get(restricted, 'Pool vs issuer price')))
  check('...rules not read on a read that answered the pauses: "not checked: the transfer rules" with its own reason', get(onchain, 'On chain').s.includes('could not be read just now') && /the transfer rules/.test(get(onchain, 'On chain').v), JSON.stringify(get(onchain, 'On chain')))
  check('...with the contract read\'s own source, block and time, never the list\'s', /token contract/.test(get(onchain, 'On chain').s) && /block 4242/.test(get(onchain, 'On chain').s) && /15:07 UTC/.test(get(onchain, 'On chain').s) && !/own list|14:58/.test(get(onchain, 'On chain').s), JSON.stringify(get(onchain, 'On chain')))
  // Fail closed (outside review, 21.12): an unread contract pause is "Not checked" with its reason, never "no pause".
  check('a pause the contract read did not answer: "Not checked", as a gap, with the reason, never "no pause"', get(full, 'On chain').v === 'Not checked' && get(full, 'On chain').gap === true && /could not be read/.test(get(full, 'On chain').s) && !/no pause/i.test(get(full, 'On chain').v), JSON.stringify(get(full, 'On chain')))
  check('...a passport not read: "Not checked" too', get(gaps, 'On chain').v === 'Not checked' && /passport could not be read/.test(get(gaps, 'On chain').s), JSON.stringify(get(gaps, 'On chain')))
  check('...a chain we read no pause on: "Not checked", said why', get(ondo, 'On chain').v === 'Not checked' && /do not read a pause/.test(get(ondo, 'On chain').s), JSON.stringify(get(ondo, 'On chain')))
  check('a current read that said no pause: "No pause on chain", with its block and time', get(undated, 'On chain').v === 'No pause on chain' && /block 4100/.test(get(undated, 'On chain').s) && /15:01 UTC/.test(get(undated, 'On chain').s) && get(undated, 'On chain').gap === false, JSON.stringify(get(undated, 'On chain')))
  check('a reported pause or split is drawn as a fact, not in the muted look of a gap', get(full, 'Status').gap === false && (await js(`document.querySelector('#sc-rows .sc-row .sc-health .sc-h.is-warn') != null`)))
  check('a number with no time says "time not known", never 1 Jan 1970', /time not known/.test(get(undated, 'Value').s) && !/1 Jan/.test(JSON.stringify(undated)), JSON.stringify(undated))
  console.log('company logos')
  {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 2400, deviceScaleFactor: 1, mobile: false })
    await load()
    const errors = []
    handlers.push((msg) => { if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.text || 'exception') })
    const from = requested.length
    await scan(W('e2'))
    await until(`[...document.querySelectorAll('#sc-rows img')].every((i) => i.complete)`, 5000)
    const r = await js(`(() => { const rows = [...document.querySelectorAll('#sc-rows .sc-row')]; return rows.map((row) => ({ cls: row.className, tick: row.querySelector('.sc-tick')?.textContent || '', imgs: [...row.querySelectorAll('img')].map((i) => ({ cls: i.className, alt: i.alt, w: i.getAttribute('width'), h: i.getAttribute('height'), lazy: i.loading, ok: i.complete && i.naturalWidth === 64, data: i.src.startsWith('data:image/png;base64,'), box: Math.round(i.getBoundingClientRect().width) + 'x' + Math.round(i.getBoundingClientRect().height) })) })) })()`)
    const card = (t) => r.find((x) => x.tick === t) || { imgs: [] }
    const nv = card('NVDA').imgs
    check('an original card with a logo shows it: 32 px, width and height set, alt the company\'s name, lazy, decoded from its data: URI', nv.length === 1 && nv[0].cls === 'sc-logo' && nv[0].alt === 'NVIDIA Corporation' && nv[0].w === '32' && nv[0].h === '32' && nv[0].lazy === 'lazy' && nv[0].ok && nv[0].data && nv[0].box === '32x32', JSON.stringify(nv))
    const cr = card('CRCL').imgs
    check('an original card whose list gave no company name: the logo drawn, its alt the ticker', cr.length === 1 && cr[0].alt === 'CRCL' && cr[0].ok, JSON.stringify(cr))
    check('an original card with no logo keeps its plain look: no image at all', card('TSLA').imgs.length === 0, JSON.stringify(card('TSLA')))
    check('a logo given as a URL is never drawn: the page takes only an inline PNG', card('MSTR').imgs.length === 0, JSON.stringify(card('MSTR')))
    const look = r.find((x) => /is-lookalike/.test(x.cls)), unl = r.find((x) => /is-unlisted/.test(x.cls))
    check('a look-alike card never wears a logo, even when its line carries one', look && look.imgs.length === 0, JSON.stringify(look))
    check('...nor an unlisted card', unl && unl.imgs.length === 0, JSON.stringify(unl))
    const asked = requested.slice(from).map((u) => new URL(u)).filter((u) => !/\/api\/(scan|hit)$/.test(u.pathname))
    check('no request is made for any logo: not to this site, not to another', asked.length === 0, asked.map((u) => u.href).join(' '))
    check('...and no error on the page', errors.length === 0, errors.join(' | '))
  }


  // Every contract we know on both chains (owner, 18.12): the strips keep a small fixed height whatever the count, fold
  // away when the scan ends, and the verdict comes up under the form, on screen without a scroll on a laptop.
  console.log('a scan of every contract we know')
  for (const [w, hgt, perChain, label] of [[1366, 768, 160, 'a 1366×768 laptop'], [390, 640, 120, 'a phone']]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 1, mobile: w < 768 })
    await load()
    const big = await scan(W('c1'))
    const all = new RegExp('Base ' + BIG.base + ' / ' + BIG.base + ' · Robinhood Chain ' + BIG.robinhood + ' / ' + BIG.robinhood)
    check(`${label}: the strips stay small while they fill (at most 96 cells a chain, ${perChain} px a chain)`, big.scope.cells > 0 && big.scope.cells <= 96 && big.scope.box > 0 && big.scope.box <= perChain && big.scope.h <= 2 * perChain, JSON.stringify(big.scope))
    check(`${label}: once done the strips fold away and one line keeps every count`, big.scopeShown === 0 && all.test(big.count), JSON.stringify({ shown: big.scopeShown, count: big.count }))
    check(`${label}: the five holdings are a list of rows, each with its link`, big.rows === 5, String(big.rows))
    check(`${label}: the holdings start within 1.5 screens of the top`, big.rowsTop < 1.5 * big.h, JSON.stringify({ rowsTop: big.rowsTop, h: big.h }))
    if (w === 1366) check(`${label}: the verdict is on screen with no scroll`, /Everything here is original/.test(big.verdict) && big.y === 0 && big.vbot <= big.h, JSON.stringify({ y: big.y, vbot: big.vbot, h: big.h }))
  }
} catch (e) {
  check('the browser run', false, e && e.message)
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
