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
import { chromeEnv, closeBrowser, killOnExit, BROWSER_SPAWN } from './browser-teardown.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { sanitiseLogo, encodePng } from './stocks-logos.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); console.log(l)
  stopAtExpect(l) // under a mutation lock, the required line ends the run (scripts/lib/stop-at-expect.mjs)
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
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, market_session: 'closed', why: 'reference_closed', last: { value_usd: 175.5, price_usd: 175.5, price_source: 'issuer_last', as_of: '2026-12-18T21:00:00Z' } },
        pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why: 'no_reference' },
        reserve: { attested_at: null, source: null, issuer: 'Coinbase', why: 'not_published' },
        status: { paused: [], paused_why: null, halted: false, halted_why: null, split_why: null, paused_on_chain: null, transfers_paused: false, transfers_restricted: null, restricted_why: 'chain_not_read', chain_why: 'chain_not_read', chain_earlier: null, multiplier: 1, multiplier_pending: null, multiplier_pending_at: null, source: 'Coinbase\'s own list', at: '2026-12-18T14:58:00Z', chain: { source: 'the token contract, read from Base', block: 4400, at: '2026-12-18T15:12:00Z' } } } },
    { t: 'holding', chain: 'base', address: '0x' + 'aa'.repeat(20), state: 'original', symbol: 'METAc', name: 'Meta', issuer: 'Coinbase', passport: './', amount: '1',
      health: { value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: true, market_session: 'pre', why: 'reference_closed', last: { value_usd: 0.004, price_usd: 0.004, price_source: 'issuer_last', as_of: '2025-12-18T21:00:00Z' } },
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
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile), ...BROWSER_SPAWN })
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
// A run ended there or by a signal, with the browser still up, takes the browser and its helpers with it, and its profile
// and short /tmp scratch (apps/browser-teardown.mjs killOnExit). After dropBrowser this finds nothing left to do.
killOnExit(() => [proc, profile])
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

  console.log('one row per original: its dollar value, and a line only for something found')
  const ph = await scan(W('e1'))
  const hp = await js(`[...document.querySelectorAll('#sc-rows .sc-row')].map((r) => ({ val: (r.querySelector('.sc-val') || {}).textContent || null, note: (r.querySelector('.sc-val-note') || {}).textContent || '', title: (r.querySelector('.sc-val') || {}).title || '', none: !!r.querySelector('.sc-val.is-none'), warn: [...r.querySelectorAll('.sc-warn')].map((w) => w.className + ' | ' + w.textContent), text: r.textContent }))`)
  const [full, gaps, undated, ondo, onchain, earlier, minted, closed, pre, restricted] = hp
  check('an original shows its value in dollars, from the issuer\'s current price', full.val === '≈ $360.00' && undated.val === '≈ $200.00' && !full.note && !undated.note, JSON.stringify([full.val, undated.val]))
  check('market closed: the issuer\'s last price, said so, its price and time on hover', closed.val === '≈ $175.50last price, market closed' && closed.note === 'last price, market closed' && /\$175\.50 a token/.test(closed.title) && /21:00 UTC, 18 Dec( 2026)?\. A halt is not confirmed while the market is closed$/.test(closed.title), JSON.stringify(closed))
  check('...a date of another year says its year', /18 Dec 2025/.test(pre.title), pre.title)
  check('...the session by name: pre-market, never "market closed" outside the closed session; dust is "< $0.01", never $0.00', pre.val === '< $0.01last price, pre-market' && !/\$0\.00/.test(pre.text), JSON.stringify(pre))
  check('no price at all: a dash, never "Not shown", never $0.00', gaps.val === '\u2014' && gaps.none && ondo.val === '\u2014' && !hp.some((r) => /Not shown|\$0\.00/.test(r.text)), JSON.stringify([gaps.val, ondo.val]))
  check('the grid is gone: no reserve report, no "not checked", no block numbers or sources on the card', (await js(`document.querySelector('.sc-health, .sc-h') == null`)) && !hp.some((r) => /reserve|not checked|Not checked|block \d|own list|price feed|net asset value|premium/i.test(r.text)), JSON.stringify(hp.map((r) => r.text)))
  check('nothing found: no line at all', [gaps, undated, ondo, closed].every((r) => r.warn.length === 0), JSON.stringify([gaps.warn, undated.warn, ondo.warn, closed.warn]))
  check('at most one line under any original', hp.every((r) => r.warn.length <= 1), JSON.stringify(hp.map((r) => r.warn)))
  check('a mint pause by the issuer and a pending split: one amber line with both (minting stopped, transfers open)', full.warn[0] === 'sc-warn is-amber | Paused by the issuer: mint · Split pending: 1 token = 8 shares from 22 Dec', JSON.stringify(full.warn))
  check('a transfer pause on chain: red', onchain.warn[0] === 'sc-warn is-red | Transfers paused on chain', JSON.stringify(onchain.warn))
  check('a pause only an earlier read saw: amber, with that read\'s day', earlier.warn[0] === 'sc-warn is-amber | An earlier read saw a pause on chain (18 Dec)', JSON.stringify(earlier.warn))
  check('a mint or burn pause on chain and a mint pause on the list: one amber line with both', minted.warn[0] === 'sc-warn is-amber | Minting or burning paused on chain · Paused by the issuer: mint', JSON.stringify(minted.warn))
  check('a restriction only an earlier read saw: amber, said as a restriction', pre.warn[0] === 'sc-warn is-amber | An earlier read saw transfers restricted on chain (18 Dec)', JSON.stringify(pre.warn))
  check('transfers restricted on chain: red; a pool a hair off the issuer\'s price says nothing', restricted.warn[0] === 'sc-warn is-red | Transfers restricted on chain', JSON.stringify(restricted.warn))
  check('the originals\' total at the top of the result, the rows with no price counted, never as $0', /≈ \$735\.50 in originals, 2 at last price, 6 more not priced/.test(ph.verdict), ph.verdict)
  {
    // A pool far off the issuer's price, and a halt: the two other findings (owner, 22.12).
    const one = (o) => ({ t: 'holding', chain: 'base', address: '0x' + 'cc'.repeat(20), state: 'original', symbol: 'NVDAc', name: 'NVIDIA', issuer: 'Coinbase', passport: './', amount: '2', health: o })
    const base = JSON.parse(SCANS[W('e1')].body.split('\n')[2]).health
    const far = { ...base, pool_vs_issuer: { ...base.pool_vs_issuer, ratio: 0.0412 }, status: { ...base.status, paused: [], multiplier_pending: null } }
    const halt = { ...base, status: { ...base.status, paused: [], multiplier_pending: null, halted: true } }
    const frozen = { ...base, pool_vs_issuer: { ...base.pool_vs_issuer, ratio: null, why: 'reference_closed', frozen: true }, status: { ...base.status, paused: [], multiplier_pending: null } }
    const both = { ...base, status: { ...base.status, paused: ['TRANSFER'], multiplier_pending: null } }
    const earlyBoth = { ...base, status: { ...base.status, paused: [], multiplier_pending: null, chain_earlier: { transfers_paused: true, paused_on_chain: false, transfers_restricted: true, at: '2026-12-18T09:00:00Z' } } }
    const dust = { ...base, value: { ...base.value, usd: 0.003 }, status: { ...base.status, paused: [], multiplier_pending: null } }
    SCANS[W('e3')] = { status: 200, type: 'application/x-ndjson', body: [{ t: 'chain', chain: 'base', targets: 1 }, one(far), one(halt), one(frozen), one(both), one(earlyBoth), { t: 'done', original: 5, lookalike: 0, unlisted: 0, unknown: 0, read: 1, unread: 0, unread_lookalikes: 0, chains: { base: { targets: 1, read: 1, held: 5, unread: 0 } } }].map((l) => JSON.stringify(l)).join('\n') + '\n' }
    await scan(W('e3'))
    const w = await js(`[...document.querySelectorAll('#sc-rows .sc-row')].map((r) => [...r.querySelectorAll('.sc-warn')].map((x) => x.className + ' | ' + x.textContent).join())`)
    check('a pool past the signal line: amber, how far and which way', w[0] === "sc-warn is-amber | Pool 4.1% above the issuer's price", JSON.stringify(w))
    check('a halt reported by the issuer: red', w[1] === 'sc-warn is-red | Trading halted by the issuer', JSON.stringify(w))
    check('a pool that has stopped trading: amber, even with no ratio', w[2] === 'sc-warn is-amber | The deepest pool has stopped trading', JSON.stringify(w))
    check('a pause on the list beyond minting or burning: red', w[3] === 'sc-warn is-red | Paused by the issuer: transfer', JSON.stringify(w))
    check('a pause and a restriction an earlier read saw: both said', w[4] === 'sc-warn is-amber | An earlier read saw a pause and transfers restricted on chain (18 Dec)', JSON.stringify(w))
    SCANS[W('e4')] = { status: 200, type: 'application/x-ndjson', body: [{ t: 'chain', chain: 'base', targets: 1 }, one(dust), one(dust), { t: 'done', original: 2, lookalike: 0, unlisted: 0, unknown: 0, read: 1, unread: 0, unread_lookalikes: 0, chains: { base: { targets: 1, read: 1, held: 2, unread: 0 } } }].map((l) => JSON.stringify(l)).join('\n') + '\n' }
    const d = await scan(W('e4'))
    check('a dust wallet\'s total: "< $0.01 in originals", never "$0.00"', /< \$0\.01 in originals/.test(d.verdict) && !/\$0\.00/.test(d.verdict), d.verdict)
  }
  for (const [width, most] of [[1280, 140], [375, 230]]) {
    // Compact (owner, 22.12): an original card stays a row, warning line and all, on a wide screen and a phone.
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1600, deviceScaleFactor: 1, mobile: width < 768 })
    await load()
    await scan(W('e1'))
    const hs = await js(`[...document.querySelectorAll('#sc-rows .sc-row')].map((r) => Math.round(r.getBoundingClientRect().height))`)
    check(`at ${width} px every original card stays compact (under ${most} px tall)`, hs.length === 10 && hs.every((h) => h > 0 && h < most), JSON.stringify(hs))
  }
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
