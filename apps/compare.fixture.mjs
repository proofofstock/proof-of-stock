// @ts-check
// apps/compare.fixture.mjs: a made-up world for /compare/<TICKER>: one stock (EXA) on both issuers' lists with a pool on
// each chain, and one (ONE) on Coinbase's alone. Every number and address in it is invented. Used by
// apps/compare-switch.test.mjs and apps/compare-layout-browser.test.mjs. Nothing leaves the machine: the issuer lists are
// answered by fetchImpl.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

/**
 * Whether this Node runs the page's TypeScript as it is: 22.18 or newer. The rest of the site runs on Node 20, where the
 * comparison's suites say SKIP; a skip is never a pass of the page.
 */
export const RUNS_TYPESCRIPT = Boolean(/** @type {{ typescript?: unknown }} */ (process.features).typescript)
/** @param {string} what */
export const skipLine = (what) => `  SKIP ${what}: the page is TypeScript that Node runs as it is, from 22.18. This is ${process.version}.`

const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20), T = '0x' + 'bb'.repeat(20)
const ISIN = 'US0000000001'

/** @param {string} address @param {number} multiplier @param {number} dex @param {number} ref @param {string} kind */
const row = (address, multiplier, dex, ref, kind) => ({
  token_address: address, observed_at: '2026-11-08T13:50:00Z', multiplier, multiplier_pending: null, paused: [],
  reference: { kind, price_usd: ref, updated_at: '2026-11-06T21:00:00Z', age_s: 147000, halted: null },
  pools: { seen: 1, eligible: 1, capped: false, top: [{ pair_address: '0xp', liquidity_usd: 100000 }] },
  dex_price_usd: dex, dex_pool: '0xp', premium: dex / ref - 1, premium_refused: null,
})

/** The options of a server over that world (a Sunday, the US market closed), how often it called out, and its clean-up. */
export function compareWorld () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-world-'))
  const roots = { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') }
  const readings = { base: row(A, 2, 200, 199, 'nav_total_return'), robinhood: row(R, 1, 100, 101, 'token_bid_ask_mid') }
  for (const c of /** @type {(keyof typeof readings)[]} */ (Object.keys(readings))) {
    fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
    fs.writeFileSync(path.join(roots[c], 'stock-peg', 'stock-peg-2026-11-08.jsonl'), JSON.stringify(readings[c]) + '\n')
    fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: c, items: [] }))
  }
  let calls = 0
  const fetchImpl = async (/** @type {unknown} */ url) => {
    calls++
    const u = String(url), ok = (/** @type {unknown} */ body) => ({ ok: true, status: 200, json: async () => body })
    const nav = { nav_price_updated_at: '2026-11-06T21:00:00Z', total_supply: '5' }
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'EXAc', name: 'Example', isin: ISIN, multiplier: '2', nav_price: '199', ...nav }, { contract_address: T, symbol: 'ONEc', name: 'Lonely', isin: 'US0000000009', multiplier: '1', nav_price: '10', ...nav }] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'EXA', tokenName: 'Example Robinhood Token', isin: ISIN, currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const options = { listingHold: { enabled: false }, listLocks: false, roots, fetchImpl, now: () => Date.parse('2026-11-08T14:00:00Z'), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } }
  return { options, calls: () => calls, clean: () => fs.rmSync(root, { recursive: true, force: true }) }
}
