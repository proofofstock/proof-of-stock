// @ts-check
// apps/landing-return.fixture.mjs: a whole made-up world for the home page's three returned blocks (owner, 25.12):
// issuer lists on Base and Robinhood Chain, price readings for the tape, a look-alike list on each chain with fresh
// first-seen times, and a buyers' file for what wallets paid. Every number in it is invented; a test that finds one on
// the page found it because the page read it from here. Used by apps/landing-return.test.mjs and
// apps/landing-return-browser.test.mjs. Nothing leaves the machine: the issuer lists are answered by fetchImpl.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { BUYERS_FILE } from './stocks-impostor-buyers.mjs'

/** @param {string} pair two hex digits @returns {string} */
const addr = (pair) => '0x' + pair.repeat(20)

/** The issuer tokens on Base, with the premium each reads at, and one on Robinhood Chain (hidden while no-rh is on). */
export const BASE_TOKENS = Object.freeze([
  { symbol: 'NVDAc', address: addr('a1'), premium: 0.0312 },
  { symbol: 'TSLAc', address: addr('a2'), premium: -0.0121 },
  { symbol: 'AAPLc', address: addr('a3'), premium: 0.0041 },
  { symbol: 'MSTRc', address: addr('a4'), premium: -0.0263 },
  { symbol: 'AMDc', address: addr('a5'), premium: 0.0087 },
  { symbol: 'COINc', address: addr('a6'), premium: -0.0019 },
])
export const RH_TOKEN = Object.freeze({ symbol: 'TSLA', address: addr('c1'), premium: 0.0444 })

/** The look-alikes on Base: seven first seen within the week (hours ago given), one older than the week. */
export const BASE_FAKES = Object.freeze([
  { address: addr('f1'), registry_symbol: 'NVDAc', ticker: 'NVDA', kind: 'registry_symbol', hours: 2 },
  { address: addr('f2'), registry_symbol: 'TSLAc', ticker: 'TSLA', kind: 'registry_name', hours: 9 },
  { address: addr('f3'), registry_symbol: 'AAPLc', ticker: 'AAPL', kind: 'ticker', hours: 20 },
  { address: addr('f4'), registry_symbol: 'MSTRc', ticker: 'MSTR', kind: 'name_and_symbol', hours: 40 },
  { address: addr('f5'), registry_symbol: 'AMDc', ticker: 'AMD', kind: 'registry_symbol', hours: 70 },
  { address: addr('f6'), registry_symbol: 'COINc', ticker: 'COIN', kind: 'registry_symbol', hours: 100 },
  { address: addr('f7'), registry_symbol: 'NVDAc', ticker: 'NVDA', kind: 'registry_name', hours: 130 },
  { address: addr('f8'), registry_symbol: 'TSLAc', ticker: 'TSLA', kind: 'registry_symbol', hours: 24 * 10 },
])
/** A look-alike on Robinhood Chain, the freshest of all: it must never reach a page that hides that chain. */
export const RH_FAKE = Object.freeze({ address: addr('e1'), registry_symbol: 'TSLA', ticker: 'TSLA', kind: 'registry_symbol', hours: 1 })

/** What wallets paid, per look-alike on Base (the file's own fields; never shown per look-alike). */
export const BASE_BOUGHT = Object.freeze({ buyers: 1234, likely_real_buyers: 321, likely_real_usd: 45678 })

/**
 * Builds the world under a temporary directory, its times counted back from `now`.
 * @param {{ now?: number, bought?: boolean }} [o]
 * @returns {{ roots: { base: string, robinhood: string }, fetchImpl: (url: unknown) => Promise<any>, now: number, opts: Record<string, unknown>, cleanup: () => void }}
 */
export function landingWorld ({ now = Date.now(), bought = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-return-'))
  const roots = { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') }
  for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
  const iso = (/** @type {number} */ t) => new Date(t).toISOString()
  const seen = iso(now - 5 * 60e3)
  /** @param {string} a @param {number} premium */
  const peg = (a, premium) => ({ token_address: a, observed_at: seen, multiplier: 1, multiplier_pending: null, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, updated_at: iso(now - 3600e3), age_s: 3300, halted: null }, pools: { seen: 1, eligible: 1, capped: false, top: [{ pair_address: '0xp', dex_id: 'uniswap', quote_symbol: 'USDC', price_usd: 181, liquidity_usd: 2e6, volume_h24_usd: 5e5 }] }, dex_price_usd: 181, dex_pool: '0xp', premium, premium_refused: null })
  const day = seen.slice(0, 10)
  fs.writeFileSync(path.join(roots.base, 'stock-peg', `stock-peg-${day}.jsonl`), BASE_TOKENS.map((t) => JSON.stringify(peg(t.address, t.premium))).join('\n') + '\n')
  fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', `stock-peg-${day}.jsonl`), JSON.stringify(peg(RH_TOKEN.address, RH_TOKEN.premium)) + '\n')
  /** @param {{ address: string, registry_symbol: string, ticker: string, kind: string, hours: number }} f @param {string} listed */
  const item = (f, listed) => ({ address: f.address, symbol: f.registry_symbol + '-X', name: 'Made Up ' + f.ticker, kind: f.kind, ticker: f.ticker, registry_symbol: f.registry_symbol, registry_address: listed, first_seen_at: iso(now - f.hours * 3600e3) })
  const listedOf = (/** @type {string} */ sym) => (BASE_TOKENS.find((t) => t.symbol === sym) || BASE_TOKENS[0]).address
  fs.writeFileSync(path.join(roots.base, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(now - 600e3), chain: 'base', items: BASE_FAKES.map((f) => item(f, listedOf(f.registry_symbol))) }))
  fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(now - 600e3), chain: 'robinhood', items: [item(RH_FAKE, RH_TOKEN.address)] }))
  if (bought) {
    // Spread over four look-alikes, so the chain's total is published (three or more bought).
    const share = (/** @type {number} */ n, /** @type {number} */ i) => Math.floor(n / 4) + (i === 0 ? n % 4 : 0)
    const items = Object.fromEntries(BASE_FAKES.slice(0, 4).map((f, i) => [f.address, { buyers: share(BASE_BOUGHT.buyers, i), buys: share(BASE_BOUGHT.buyers, i) + 3, usd_spent: 1000 + i, likely_real_buyers: share(BASE_BOUGHT.likely_real_buyers, i), likely_real_buys: share(BASE_BOUGHT.likely_real_buyers, i), likely_real_usd: share(BASE_BOUGHT.likely_real_usd, i), left_out: { creator: 0, bot: 0, round_trip: 0 }, complete: true }]))
    fs.writeFileSync(path.join(roots.base, 'stock-peg', BUYERS_FILE), JSON.stringify({ as_of: iso(now - 900e3), items, totals: { lookalikes_bought: 4, buyers: BASE_BOUGHT.buyers, buys: BASE_BOUGHT.buyers + 12, usd_spent: 4006, likely_real_buyers: BASE_BOUGHT.likely_real_buyers } }))
  }
  /** @param {unknown} url */
  const fetchImpl = async (url) => {
    const u = String(url)
    const ok = (/** @type {unknown} */ body) => ({ ok: true, status: 200, json: async () => body })
    const rec = (/** @type {{ symbol: string, address: string }} */ t) => ({ contract_address: t.address, symbol: t.symbol, name: t.symbol, isin: 'US000000' + t.symbol.slice(0, 4).toUpperCase(), multiplier: '1', nav_price: '180', nav_price_updated_at: iso(now - 3600e3), total_supply: '5' })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: BASE_TOKENS.map(rec) })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: RH_TOKEN.symbol, tokenName: 'Tesla', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: RH_TOKEN.address }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    throw new Error('offline')
  }
  // createStocksWeb's options for this world: no listing hold (the made-up contracts have no creation on any chain), no
  // co-issuers, no B20 reads, no exam, no payments, no analytics.
  const opts = { listLocks: false, roots, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false }, listingHold: { enabled: false } }
  return { roots, fetchImpl, now, opts, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}
