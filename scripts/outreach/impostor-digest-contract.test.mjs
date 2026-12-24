// scripts/outreach/impostor-digest-contract.test.mjs: the weekly digest reads /api/impostors as the site serves it.
//
// 22.12: the route had answered new_last_7_days per chain for a while, the digest still read only window_days === 7 and
// in_window (the public window is 14 days), and an issue printed "n/a" for the week. Each side had its own tests, with
// its own idea of the other. This one serves the real route (apps/stocks-web.mjs) from a synthetic list and hands its
// answer to digestOf: a rename on either side turns it red. Every field the digest reads is here (review, 22.12): the
// published count, the week, each bought.* figure with its distinct flags and time, the "fewer than 3" shape, a chain's
// error shape, and the /impostors page's share text (the most copied and the page's own count).
//
// Synthetic fixtures only. Run: node scripts/outreach/impostor-digest-contract.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from '../../apps/stocks-web.mjs'
import { digestOf as digestOrThrow, topFromPage, listedFromPage, CHAINS } from './impostor-digest.mjs'
import { BUYERS_FILE, buyerStatsOf, boughtTotals, boughtPublic } from '../../apps/stocks-impostor-buyers.mjs'
import { BULK_WINDOW_DAYS } from '../../apps/stocks-history.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-17T14:00:00Z')
// The digest refuses an answer it cannot read whole; here a refusal is a red check, not a crash before the others.
const digestOf = (...a) => { try { return digestOrThrow(...a) } catch (e) { console.log('  digestOf refused: ' + e.message); return { read: [], unread: [], error: String(e) } } }
const iso = (msAgo) => new Date(NOW - msAgo).toISOString()
const DAY = 86400e3
const A = (k) => '0x' + k.repeat(40)
// Base: three look-alikes, two first seen within 7 days, one 10 days ago (inside the 14-day window, outside the week),
// all three bought (so its totals are published), and one dated a day ahead (a fast clock): never in the week. Robinhood Chain: two, first seen 3 and 12 days ago, one bought (fewer
// than 3: no totals published).
const lists = {
  base: [['a1', 1 * DAY], ['b2', 5 * DAY], ['c3', 10 * DAY], ['96', -DAY]],
  rh: [['d4', 3 * DAY], ['15', 12 * DAY]],
}
/** One look-alike's purchases, as scripts/stocks/impostor-buyers.mjs writes them. */
const boughtItem = (/** @type {number} */ k, extra = {}) => ({ buyers: 2 * k, buys: 3 * k, usd_spent: 100 * k, likely_real_buyers: k, likely_real_buys: k, likely_real_usd: 50 * k, left_out: { creator: 1, bot: 0, round_trip: k - 1 }, rereading: false, first_buy_at: iso(5 * DAY), last_buy_at: iso(DAY), complete: true, ...extra })
const buyersFile = (/** @type {Record<string, object>} */ items, /** @type {object} */ totals) => ({ as_of: iso(3600e3), totals, items })
const BUYERS = {
  base: buyersFile({ [A('a')]: boughtItem(1), [A('b')]: boughtItem(2), [A('c')]: boughtItem(3, { complete: false }) }, { lookalikes_bought: 3, buyers: 10, buys: 18, usd_spent: 600, likely_real_buyers: 5 }),
  rh: buyersFile({ [A('d')]: boughtItem(4) }, { lookalikes_bought: 1, buyers: 8, buys: 12, usd_spent: 400, likely_real_buyers: 4 }),
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'digest-contract-'))
for (const [dir, chain] of [['base', 'base'], ['rh', 'robinhood']]) {
  fs.mkdirSync(path.join(root, dir, 'stock-peg'), { recursive: true })
  const items = lists[dir].map(([k, ago]) => ({ address: A(k[0]), symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: A('e'), first_seen_at: iso(ago) }))
  fs.writeFileSync(path.join(root, dir, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(2 * 3600e3), chain, listed: items.length, counts: { total: items.length }, items }))
  fs.writeFileSync(path.join(root, dir, 'stock-peg', BUYERS_FILE), JSON.stringify(BUYERS[dir]))
}
// A third root with no list at all: the chain's error shape.
fs.mkdirSync(path.join(root, 'empty', 'stock-peg'), { recursive: true })
// The issuers' lists, read fresh (a look-alike list is given only beside a fresh issuer list): one share each.
const R = '0x' + 'f'.repeat(40)
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A('e'), symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: iso(2 * 3600e3), total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla  Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const opts = { listingHold: { enabled: false }, listLocks: false, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } }
const app = createStocksWeb({ ...opts, roots: { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') } })
const { port } = await app.start(0, '127.0.0.1')
const broken = createStocksWeb({ ...opts, roots: { base: path.join(root, 'base'), robinhood: path.join(root, 'empty') } })
const { port: brokenPort } = await broken.start(0, '127.0.0.1')
try {
  const r = await fetch(`http://127.0.0.1:${port}/stocks/api/impostors`)
  const api = await r.json()
  check('the route answers 200 with every chain the digest expects', r.status === 200 && CHAINS.every((c) => api.chains && api.chains[c] && !api.chains[c].error), JSON.stringify(Object.keys(api.chains || {})))
  // The fields the digest reads, by name, as the route writes them.
  for (const c of CHAINS) {
    const x = api.chains[c] || {}
    check(`${c}: generated_at, published and new_last_7_days are there, with the types the digest reads`, typeof x.generated_at === 'string' && Number.isInteger(x.published) && Number.isInteger(x.new_last_7_days), JSON.stringify({ g: x.generated_at, p: x.published, w: x.new_last_7_days }))
  }
  // The field is named for 7 days; the route counts by BULK_WINDOW_DAYS. A change there would make the name lie.
  check('new_last_7_days counts 7 days: BULK_WINDOW_DAYS is 7', BULK_WINDOW_DAYS === 7, String(BULK_WINDOW_DAYS))
  const d = digestOf(api, [], NOW, { builtAt: NOW })
  check('the digest reads every chain', d.read.length === CHAINS.length && d.unread.length === 0, JSON.stringify(d.unread))
  check('the week is a number, never "n/a": the look-alikes first seen in the last 7 days, over both chains', d.week === 3, String(d.week))
  check('the list is the sum of the published counts', d.listed === 6, String(d.listed))
  check('...and a look-alike older than 7 days but inside the public window is not in the week', d.week < d.listed)

  // bought.*, Base: three bought look-alikes, so its totals are published, by the names the digest reads.
  const b = api.chains.base.bought || {}
  check('base: bought gives buyers, both distinct flags, likely_real_buyers and _usd, reading_history and as_of, typed', Number.isInteger(b.buyers) && b.buyers_distinct === true && Number.isInteger(b.likely_real_buyers) && b.likely_real_distinct === true && typeof b.likely_real_usd === 'number' && Number.isInteger(b.reading_history) && typeof b.as_of === 'string', JSON.stringify(b))
  const one = digestOf({ chains: { base: api.chains.base } }, [], NOW, { builtAt: NOW, chains: ['base'] })
  check('base alone: the digest says its distinct buyers, likely real buyers and dollars', one.buyers === 10 && one.realBuyers === 5 && one.realUsd === 300 && one.buyersDistinct === true && one.boughtAsOf === iso(3600e3), JSON.stringify(one))
  check('...and the history still being read is counted, so no "since" is said this week', one.readingHistory === 1)
  // Robinhood Chain: one bought look-alike, so "fewer than 3" and no figure; the issue then says no buyer figure at all.
  const rh = api.chains.robinhood.bought || {}
  check('robinhood: one bought look-alike gives fewer_than and no figure', rh.fewer_than === 3 && rh.buyers === undefined && rh.likely_real_usd === undefined, JSON.stringify(rh))
  check('...and the digest says no buyer figure for the issue, with the reason', d.realUsd === null && d.realBuyers === null && d.buyers === null && String(d.boughtLeftOut).includes('1 or 2') && d.boughtAsOf === null, JSON.stringify(d))

  // B1: a look-alike read again for its second count. The route's own totals, from the same module, as the route builds them.
  const again = buyersFile({ [A('a')]: boughtItem(1), [A('b')]: boughtItem(2, { rereading: true }), [A('c')]: boughtItem(3) }, { lookalikes_bought: 3, buyers: 10, buys: 18, usd_spent: 600, likely_real_buyers: 5 })
  const reread = boughtPublic(boughtTotals(buyerStatsOf(again), lists.base.map(([k]) => A(k[0]))))
  check('a look-alike read again: the route says likely_real_distinct false', reread.likely_real_distinct === false && reread.buyers_distinct === true, JSON.stringify(reread))
  const rr = digestOf({ chains: { base: { ...api.chains.base, bought: reread } } }, [], NOW, { builtAt: NOW, chains: ['base'] })
  check('...and the digest says no likely real buyer count, the dollars still', rr.realBuyers === null && rr.realUsd != null && rr.buyers === 10, JSON.stringify(rr))

  // The page the post links to: the most copied and its own count, from its share text, as the digest reads them.
  const page = await (await fetch(`http://127.0.0.1:${port}/stocks/impostors`)).text()
  check('/impostors: the share text gives the count the digest says', listedFromPage(page) === d.listed, String(listedFromPage(page)))
  check('/impostors: the share text gives the most copied as cashtags', topFromPage(page).join() === '$NVDA', JSON.stringify(topFromPage(page)))

  // A chain whose list cannot be read: { error }, named by the digest as not read, never a zero.
  const half = await (await fetch(`http://127.0.0.1:${brokenPort}/stocks/api/impostors`)).json()
  check('a chain with no list: the route gives its error', typeof half.chains?.robinhood?.error === 'string' && !('published' in half.chains.robinhood), JSON.stringify(half.chains?.robinhood))
  const h = digestOf(half, [], NOW, { builtAt: NOW })
  check('...and the digest names it not read, counting only the other', h.unread.join() === 'robinhood' && h.read.join() === 'base' && h.listed === 4, JSON.stringify(h))
} finally {
  await app.stop?.()
  await broken.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
// The exit code, not process.exit: on Windows an exit called while the server's last sockets close aborts in libuv.
if (failed) { for (const f of failures) console.log(f); process.exitCode = 1 }
