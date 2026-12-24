// scripts/loadtest/synthetic.mjs: the made-up world a capacity run uses (scripts/loadtest/README.md). Issuer lists
// cloned from the shapes in tests/fixtures/issuers with made-up addresses and symbols, and readings in the recorder's
// format for the passport window. Nothing here comes from a real list or a real reading.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chainsFor } from '../../evm/core/stocks/chains.mjs'

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests', 'fixtures', 'issuers')
const read = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'))
const hex = (prefix, i) => '0x' + prefix + i.toString(16).padStart(40 - prefix.length, '0')

/** Made-up listed addresses: `base` on Coinbase's list, `robinhood` on Robinhood's. */
export function addresses ({ base = 450, robinhood = 170 } = {}) {
  return {
    base: Array.from({ length: base }, (_, i) => hex('c0ffee', i + 1)),
    robinhood: Array.from({ length: robinhood }, (_, i) => hex('abba', i + 1)),
  }
}
const sym = (i) => 'LT' + i.toString(36).toUpperCase().padStart(3, '0')

/** The issuers' answers for these addresses, in the fixtures' shapes: { coinbase, robinhoodAssets, robinhoodPrices }. */
export function registries (addr, at = new Date().toISOString()) {
  const cb = read('coinbase-tokenized-stocks.json').tokens[0]
  const ra = read('robinhood-assets.json').assets[0]
  const rp = read('robinhood-prices.json').quotes[0]
  const rhChain = String(ra.deployments[0].chainId)
  return {
    coinbase: { tokens: addr.base.map((a, i) => ({ ...cb, contract_address: a, symbol: sym(i) + 'c', name: 'Loadtest ' + i, isin: 'US' + String(1e9 + i).padStart(10, '0'), nav_price_updated_at: at })) },
    robinhoodAssets: { assets: addr.robinhood.map((a, i) => ({ ...ra, id: 'lt-' + i, tokenSymbol: sym(i), tokenName: 'Loadtest ' + i + ' Robinhood Token', isin: 'US' + String(2e9 + i).padStart(10, '0'), deployments: [{ ...ra.deployments[0], chainId: Number(rhChain), contractAddress: a }] })) },
    robinhoodPrices: { quotes: addr.robinhood.map((a, i) => ({ ...rp, tokenSymbol: sym(i), deployments: [{ ...(rp.deployments?.[0] || {}), chainId: Number(rhChain), contractAddress: a }], generatedAt: at })) },
  }
}

/**
 * Readings roots for the passport window: one row per token every `everyMin` minutes over `hours`, as the recorder's
 * stock-peg-YYYY-MM-DD.jsonl files, plus the runs manifest, the names file and an empty impostor list.
 */
export function writeRoots (dir, addr, { now = Date.now(), hours = 72, everyMin = 15 } = {}) {
  const roots = {}
// peg: the load test replays the price recorder's reads, so the chains it records.
  for (const chain of chainsFor('peg')) {
    const root = path.join(dir, chain), peg = path.join(root, 'stock-peg')
    fs.mkdirSync(peg, { recursive: true })
    const byDay = new Map()
    for (let t = now - hours * 3600e3; t <= now; t += everyMin * 60e3) {
      const iso = new Date(t).toISOString(), day = iso.slice(0, 10)
      if (!byDay.has(day)) byDay.set(day, [])
      const rows = byDay.get(day)
      addr[chain].forEach((a, i) => {
        const prem = Math.sin(t / 3.6e6 + i) * 0.004
        rows.push(JSON.stringify({ token_address: a, observed_at: iso, multiplier: 1, multiplier_pending: null, paused: [],
          reference: { kind: chain === 'base' ? 'nav_total_return' : 'issuer_mid', price_usd: 100 + i, updated_at: iso, age_s: 60, halted: false },
          pools: { seen: 2, eligible: 1, capped: false, top: [{ pair_address: hex('900d', i + 1), dex_id: 'uniswap', quote_symbol: 'USDC', price_usd: (100 + i) * (1 + prem), liquidity_usd: 2e6, volume_h24_usd: 5e5 }] },
          dex_price_usd: (100 + i) * (1 + prem), dex_pool: hex('900d', i + 1), premium: prem, premium_refused: null }))
      })
    }
    for (const [day, rows] of byDay) {
      fs.writeFileSync(path.join(peg, `stock-peg-${day}.jsonl`), rows.join('\n') + '\n')
      fs.writeFileSync(path.join(peg, `stock-peg-runs-${day}.jsonl`), '{"run_id":"loadtest"}\n')
    }
    fs.writeFileSync(path.join(peg, 'stock-names.json'), JSON.stringify({ generated_at: new Date(now).toISOString(), chain, count: 0, names: {} }))
    fs.writeFileSync(path.join(peg, 'impostors.json'), JSON.stringify({ generated_at: new Date(now).toISOString(), chain, items: [] }))
    roots[chain] = root
  }
  return roots
}
