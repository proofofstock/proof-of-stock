// apps/stocks-pools.test.mjs: the site serves the life of each pool, read-only: /api/history/pools, the passport's
// deepest_pool_life and pool_events_24h, and the sentence simulate_buy says about them.
// Run: node apps/stocks-pools.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { createPoolStore, POOL_KEEP_DAYS } from './stocks-pools.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { leadOf } from '../evm/core/stocks/simulate.mjs'
import { tempDir } from '../scripts/lib/test-tmp.mjs' // removed on exit, red or green (scripts/run-tests.mjs fails a leftover)

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const A = '0x' + 'aa'.repeat(20), B = '0x' + 'bb'.repeat(20)
const P1 = '0x' + '11'.repeat(20), P2 = '0x' + '22'.repeat(20), P3 = '0x' + '33'.repeat(20)
const NOW = Date.parse('2026-12-02T14:00:00Z')
const iso = (ms) => new Date(ms).toISOString()
const tmp = tempDir('stocks-pools-')
const baseRoot = path.join(tmp, 'base'), rhRoot = path.join(tmp, 'rh')
const sp = path.join(baseRoot, 'stock-peg'), hist = path.join(sp, 'history')
fs.mkdirSync(hist, { recursive: true })
const peg = (addr, at) => ({ token_address: addr, observed_at: at, multiplier: 1, multiplier_pending: null, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-12-02T13:00:00Z', age_s: 3600, halted: null }, pools: { seen: 2, eligible: 1, capped: false, top: [{ pair_address: P1, dex_id: 'uniswap', quote_symbol: 'USDC', price_usd: 181, liquidity_usd: 40000, volume_h24_usd: 5e3 }] }, dex_price_usd: 181, dex_pool: P1, premium: 0.005, premium_refused: null })
fs.writeFileSync(path.join(sp, 'stock-peg-2026-12-02.jsonl'), JSON.stringify(peg(A, '2026-12-02T13:45:00Z')) + '\n')
const rec = (o) => ({ dex_id: 'uniswap', born_at: '2026-12-01T00:00:00.000Z', born_source: 'already_live', peak_usd: 300000, peak_at: '2026-12-01T06:00:00.000Z', last_usd: 40000, last_at: '2026-12-02T13:45:00.000Z', recent: [], missing_runs: 0, state: 'alive', last_drop_at: null, ...o })
fs.writeFileSync(path.join(sp, 'pool-life.json'), JSON.stringify({ _schema_version: '1.0', chain_id: 8453, started_at: '2026-12-01T00:00:00.000Z', tokens: {
  [A]: { [P1]: rec({}), [P2]: rec({ state: 'drained', last_usd: 900, peak_usd: 20000, pending: { kind: 'revived', basis: 'chain', before: 900, readings: 1, since: '2026-12-02T13:30:00.000Z', deepest: false } }), [P3]: rec({ last_usd: 15000, peak_usd: 15000, pending: { kind: 'drop', basis: 'chain', before: 32000, readings: 1, since: '2026-12-02T13:30:00.000Z', deepest: false } }) },
} }))
const ev = (event, pool, at, o = {}) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, event, at, source: 'observed', rule_version: 'pool-life-v1', token_address: A, symbol: 'NVDAc', pool, dex_id: 'uniswap', before_usd: 280000, after_usd: 40000, peak_usd: 300000, peak_at: '2026-12-01T06:00:00.000Z', born_at: '2026-12-01T00:00:00.000Z', born_source: 'already_live', token_deepest: true, ...o })
fs.writeFileSync(path.join(hist, 'pools-2026-10-01.jsonl'), ev('drop', P1, '2026-10-01T10:00:00.000Z') + '\n') // past POOL_KEEP_DAYS
fs.writeFileSync(path.join(hist, 'pools-2026-12-01.jsonl'), [ev('born', P1, '2026-12-01T00:00:00.000Z', { source: 'already_live', before_usd: null, after_usd: 250000 }), ev('drained', P2, '2026-12-01T09:00:00.000Z', { before_usd: 20000, after_usd: 900, token_deepest: false, peak_usd: 20000 })].join('\n') + '\n')
fs.writeFileSync(path.join(hist, 'pools-2026-12-02.jsonl'), ev('drop', P1, '2026-12-02T13:30:00.000Z') + '\n{"torn')

const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-02T13:00:00Z', total_supply: '5' }, { contract_address: B, symbol: 'AAPLc', name: 'Apple', multiplier: '1', nav_price: '230', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}

console.log('the store')
{
  const s = createPoolStore({ roots: { base: baseRoot }, now: () => NOW })
  s.refresh('base')
  const t = s.token('base', A)
  check('a token\'s pools: alive deepest first, then the drained one', t.pools.map((p) => p.pool).join() === [P1, P3, P2].join(), JSON.stringify(t.pools.map((p) => p.pool)))
  check(`its events, newest first, none older than ${POOL_KEEP_DAYS} days, the torn line skipped`, t.events.map((e) => e.event).join() === 'drop,drained,born', t.events.map((e) => e.event).join())
  check('the answer says what each event means', t.rules && /half/.test(t.rules.drop) && t.rules.tracked_from_usd === 10000)
  const l = s.lifeOf('base', A, { pool: P1 })
  check('lifeOf: the named pool with its last event', l.pool.pool === P1 && l.pool.peak_usd === 300000 && l.pool.last_event.event === 'drop')
  check('...and the token\'s drop, drained, gone events of the last 24 hours (not the birth, not older)', l.recent.length === 1 && l.recent[0].event === 'drop', JSON.stringify(l.recent))
  check('a fall pool life is still holding is said (pending_fall), so no silence is taken from it; none is null', l.pool.pending_fall === null && JSON.stringify(s.lifeOf('base', A, { pool: P3 }).pool.pending_fall) === JSON.stringify({ kind: 'drop', since: '2026-12-02T13:30:00.000Z' }))
  check('...a revival being held is not a fall', s.lifeOf('base', A, { pool: P2 }).pool.pending_fall === null)
  check('a pool it does not track falls back to the deepest alive one', s.lifeOf('base', A, { pool: '0x' + '99'.repeat(20) }).pool.pool === P1)
  check('a token with nothing tracked: no pool, no events', s.lifeOf('base', B).pool === null && s.lifeOf('base', B).recent.length === 0)
  // Every tracked pool's life (owner, 15.12, option 2): check_before_buy judges each stock pool of a route by it.
  const lp = s.lifeOf('base', A).pools
  check('lifeOf serves every tracked pool with its life: alive deepest first, then the drained one, each with its pending fall', lp.map((x) => x.pool).join() === [P1, P3, P2].join() && lp.every((x) => Object.hasOwn(x, 'pending_fall') && typeof x.state === 'string' && Object.hasOwn(x, 'last_at')) && lp[1].pending_fall?.kind === 'drop' && lp[0].pending_fall === null, JSON.stringify(lp))
  check('...a token with nothing tracked serves an empty list, never null', JSON.stringify(s.lifeOf('base', B).pools) === '[]')
  {
    // 01.12, Robinhood Chain: a managed pool written drained, full again the next hour (a synthetic shape). The passport
    // and simulate_buy must not keep warning of a drain the pool came back from; the events stay in the archive.
    const r2 = path.join(tmp, 'blink'), sp2 = path.join(r2, 'stock-peg'), h2 = path.join(sp2, 'history')
    fs.mkdirSync(h2, { recursive: true })
    fs.writeFileSync(path.join(sp2, 'pool-life.json'), JSON.stringify({ _schema_version: '1.0', chain_id: 8453, started_at: '2026-12-01T00:00:00.000Z', tokens: {
      [A]: { [P1]: rec({ last_usd: 200000, peak_usd: 200000, bounced_at: '2026-12-02T12:10:00.000Z' }), [P2]: rec({ last_usd: 60000, peak_usd: 100000 }), [P3]: rec({ last_usd: 30000, peak_usd: 100000 }) },
    } }))
    fs.writeFileSync(path.join(h2, 'pools-2026-12-02.jsonl'), [
      ev('drained', P1, '2026-12-02T11:24:00.000Z', { before_usd: 200000, after_usd: 8000, token_deepest: false, peak_usd: 200000 }),
      ev('revived', P1, '2026-12-02T12:10:00.000Z', { before_usd: 8000, after_usd: 200000, token_deepest: false, peak_usd: 200000 }),
      ev('drop', P2, '2026-12-02T12:30:00.000Z', { before_usd: 100000, after_usd: 40000 }), // back to $60k: above the drop's line
      ev('drop', P3, '2026-12-02T12:45:00.000Z', { before_usd: 100000, after_usd: 30000 }), // still at $30k: a warning
    ].join('\n') + '\n')
    const s2 = createPoolStore({ roots: { base: r2 }, now: () => NOW })
    s2.refresh('base')
    const l2 = s2.lifeOf('base', A)
    check('a drain the pool revived from, and a drop it came back above, are not recent warnings; a drop it stays under is', l2.recent.length === 1 && l2.recent[0].pool === P3, JSON.stringify(l2.recent.map((e) => [e.event, e.pool])))
    check('...and the archive still holds every event', s2.token('base', A).events.length === 4)
  }
  const bad = createPoolStore({ roots: { base: baseRoot }, now: () => NOW, log: () => {} })
  bad.refresh('base')
  fs.writeFileSync(path.join(sp, 'pool-life.json.bak'), fs.readFileSync(path.join(sp, 'pool-life.json')))
  fs.writeFileSync(path.join(sp, 'pool-life.json'), '{"tokens":')
  bad.refresh('base')
  check('a torn state keeps the last good copy and says so', bad.token('base', A).pools.length === 3 && bad.token('base', A).error === 'the pool archive could not be read')
  // check_before_buy's pool rule reads lifeOf: the failed refresh must reach it, or its silence would count (audit, 05.12).
  check('...and lifeOf says so too, so the guard never counts the old copy silence as evidence', bad.lifeOf('base', A).error === 'the pool archive could not be read' && s.lifeOf('base', A).error === null)
  fs.renameSync(path.join(sp, 'pool-life.json.bak'), path.join(sp, 'pool-life.json'))
}

const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => NOW, log: () => {} })
const { port } = await app.start(0, '127.0.0.1')
const get = (p) => fetch(`http://127.0.0.1:${port}/stocks${p}`)
try {
  console.log('/api/history/pools')
  {
    const r = await get('/api/history/pools?chain=base')
    const j = await r.json()
    check('the week\'s events, newest first, open to every origin', r.status === 200 && r.headers.get('access-control-allow-origin') === '*' && j.events.map((e) => e.event).join() === 'drop,drained,born' && j.tracked === 3, JSON.stringify(j).slice(0, 300))
    const f = await (await get('/api/history/pools?chain=base&event=drained')).json()
    check('filtered by event', f.events.length === 1 && f.events[0].pool === P2 && f.counts.drained === 1)
    const t = await (await get('/api/history/pools?chain=base&token=' + A.toUpperCase().replace('0X', '0x'))).json()
    check('one token, any case of address', t.token === A && t.pools.length === 3)
    const idx = await (await get('/api/history')).json()
    check('the history index says where the pools are', idx.chains?.base?.pools?.list === 'api/history/pools?chain=base' && idx.chains.base.pools.tracked === 3 && idx.chains.base.cases, JSON.stringify(idx.chains?.base?.pools))
    const all = await (await get('/api/history/pools')).json()
    check('every chain without one', all.chains && all.chains.base && all.chains.robinhood)
    for (const [q, why] of [['?chain=solana', 'chain'], ['?token=' + A, 'token needs a chain'], ['?chain=base&token=0x12', 'token'], ['?chain=base&event=died', 'event'], ['?chain=base&since=yesterday', 'since']]) {
      const b = await get('/api/history/pools' + q)
      check(`400 for ${q}`, b.status === 400 && (await b.json()).error.includes(why.split(' ')[0]))
    }
  }

  console.log('the /history page')
  {
    const html = await (await get('/history?chain=base')).text()
    const part = html.slice(html.indexOf('Pool life'), html.indexOf('</section>', html.indexOf('Pool life')))
    check('a short pool life section: drops and drains, newest first, machine fields on each row', part.includes('data-event="drop"') && part.includes('data-event="drained"') && part.indexOf('data-event="drop"') < part.indexOf('data-event="drained"') && part.includes(`data-pool="${P2}"`) && part.includes('data-after-usd="900"') && /<time class="hs-date" datetime="2026-12-02T13:30:00.000Z">/.test(part), part.slice(0, 400))
    check('births are left to the JSON', !part.includes('data-event="born"'))
    check('it links the JSON and says it is not a verdict', part.includes('href="api/history/pools?chain=base"') && part.includes('not a verdict') && part.includes('3 pools tracked'))
    check('the JSON-LD names the pool lists', /"contentUrl":"[^"]*\/api\/history\/pools\?chain=base"/.test(html) && /"contentUrl":"[^"]*\/api\/history\/pools\?chain=robinhood"/.test(html))
    const rh = await (await get('/history?chain=robinhood')).text()
    check('a chain with nothing tracked says so, briefly', rh.includes('No pool lost half its depth'))
  }

  console.log('the passport')
  {
    const p = await (await get('/api/passport?chain=base&address=' + A)).json()
    const L = p.latest?.liquidity
    check('the deepest pool\'s life, beside the depth', L && L.deepest_pool_life && L.deepest_pool_life.pool === P1 && L.deepest_pool_life.peak_usd === 300000 && L.deepest_pool_life.born_source === 'already_live', JSON.stringify(L))
    check('...and every tracked pool\'s life (pool_lives), alive deepest first', Array.isArray(L.pool_lives) && L.pool_lives.map((x) => x.pool).join() === [P1, P3, P2].join() && L.pool_lives[1].pending_fall?.kind === 'drop', JSON.stringify(L.pool_lives))
    check('...and the token\'s pool events of the last 24 hours', Array.isArray(L.pool_events_24h) && L.pool_events_24h.length === 1 && L.pool_events_24h[0].event === 'drop')
    check('the depth itself is unchanged', L.deepest_pool_usd === 40000 && L.thin === true)
    check('...and pool_life_error null: the refresh read, so check_before_buy may take its silence', Object.hasOwn(L, 'pool_life_error') && L.pool_life_error === null)
  }
} finally { await app.stop?.() }

console.log('simulate_buy says it')
{
  const a = { verdict: { verdict: 'listed', symbol: 'NVDAc' }, chain: 'base', outcome: 'checked', amount_in: { usd: 100 }, quote: { source: 'kyberswap', reason: 'no_fit_quote' },
    context: { market: { session: 'regular' }, notes: [], liquidity: { thin: false, deepest_pool_usd: 40000, thin_below_usd: 50000, pool_events_24h: [{ event: 'drop', at: '2026-12-02T13:30:00.000Z', before_usd: 280000, after_usd: 40000, token_deepest: true }] } } }
  let lead = ''
  try { lead = leadOf(a) } catch (e) { lead = 'threw: ' + e.message }
  check('a pool that halved in 24 hours is said, with its depth before and after', /deepest pool lost half its depth \(\$280,000 to \$40,000, at 13:30 UTC 2026-12-02\)/.test(lead), lead)
  const quiet = leadOf({ ...a, context: { ...a.context, liquidity: { ...a.context.liquidity, pool_events_24h: [] } } })
  check('nothing when there was none', !/24 hours/.test(quiet))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
