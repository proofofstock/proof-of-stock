// apps/input-first.test.mjs: a request its query alone refuses is refused before the rate gate (apps/input-first.mjs,
// answeredEarly in apps/stocks-web.mjs). Before, /verify with an unknown chain or a malformed address, /api/passport
// with an unknown chain, and the other metered routes listed in EARLY_ROUTES reached limitGate first: a partner key was
// charged a unit, a pass holder's minute was counted, a client past its free minute was shown the pass's 402, and a
// payment it carried bought a pass, all for an answer that could only be a 400.
//
// What must hold:
//   - an unknown chain or a malformed address is the same 400 as before, in the same words, with or without a pass,
//     a key or a payment, and past the free minute too: never a 402, never a payment taken;
//   - a partner key is charged nothing for it, and a pass holder's minute is not counted;
//   - a client without a key or a pass has it counted on its free minute, as before (each bad request uses a unit), but
//     is answered the 400 even once the minute is used up;
//   - a key the gate refuses is still its own 401, before the 400;
//   - a well-formed request is gated exactly as before: the 402 past the free minute, a pass bought with a payment.
//
// The same holds where the route checks its chain itself (audit of the chain checks, 25.12):
//   - a /verify batch's refusals (unknown chain, empty list, bad address, both forms, too many) are refused before
//     passGate and limitGate and charged by the same rule: no key unit, no pass minute, no payment, one unit of the free
//     minute otherwise; a key the gate refuses is its 401 first, whatever the batch's size;
//   - /api/check_before_buy with an unknown chain is answered by the same rule as above (earlyAllowed), not through its
//     one-unit refusal; its other refusals still cost their unit through the gate;
//   - /api/history/registry with a date and no chain is refused before the gate.
//
// Run: node apps/input-first.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { createStocksWeb, PASSPORT_UNITS, FREE_PER_MINUTE } from './stocks-web.mjs'
import { refusalBeforeGate, EARLY_ROUTES } from './input-first.mjs'
import { newKey, writeKeysFile } from './partner-keys.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'
import { FIX_HTTP_OF } from './next-steps-web.mjs'
import { OBO_ERRORS, OBO_HEADER } from './on-behalf-log.mjs'
import { TICKER } from '../evm/core/stocks/ticker-arg.mjs'
import { MAX_VERIFY_BATCH } from './stocks-mcp-http.mjs'
import { PAID_VERIFY_BATCH } from './key-opens.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
  stopAtExpect(line)
}

const NOW = Date.parse('2026-11-20T12:00:00Z')
const A = '0x' + 'aa'.repeat(20)
const FREE = FREE_PER_MINUTE

console.log('the pure checks (apps/input-first.mjs)')
{
  const ctx = {
    known: (c) => c === 'base' || c === 'robinhood',
    chains: ['base', 'robinhood'],
    verifyArgs: (c, a) => (/^0x[0-9a-f]{40}$/.test(String(a || '').toLowerCase()) ? null : { status: 'bad_address', body: { error: 'address must be 0x followed by 40 hex characters' } }),
    bareVerify: () => ({ error: 'bare', example: 'e', docs: 'd' }),
    ticker: TICKER,
    signed: (p) => (p.has('signed') && p.get('signed') !== '1' ? { error: 'signed takes 1' } : null),
    registryDate: (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? null : 'date must be YYYY-MM-DD'),
    archiveDate: (d) => (d === '2026-01-01' ? null : 'date must be a real calendar day, YYYY-MM-DD'),
    poolEvents: ['born', 'gone'],
  }
  const q = (s) => new URLSearchParams(s)
  const r = (sub, s) => refusalBeforeGate(sub, q(s), ctx)
  check('verify: a bare request, an unknown chain and a bad address are refused, in that order', r('/verify', '')?.body.error === 'bare' && r('/api/verify', 'chain=solana&address=0x1')?.body.error === 'chain must be one of base, robinhood' && r('/verify', 'chain=base&address=0x1')?.decorate === 'verify_fix' && r('/verify', 'chain=base&address=0x1')?.cors === true)
  check('...a well-formed one and a batch are left to the route', r('/verify', `chain=base&address=${A}`) === null && r('/verify', 'chain=solana&addresses=0x1') === null)
  check('passport: an unknown chain carries the passport\'s next steps; by ticker, both given, the chain, then the form', r('/api/passport', `chain=solana&address=${A}`)?.decorate === 'passport_next' && r('/api/passport', 'chain=base&ticker=T&address=x')?.body.code === 'bad_arguments' && r('/api/passport', 'chain=solana&ticker=TSLA')?.body.error.startsWith('chain must be one of') && /^ticker must be/.test(String(r('/api/passport', 'chain=base&ticker=%24%24')?.body.error)))
  check('...a malformed address on the passport is left after the gate (its list state answers first)', r('/api/passport', 'chain=base&address=0x1') === null)
  check('find, overview, impostors, history: only a chain given and unknown', ['/api/find', '/api/overview', '/api/impostors', '/api/history/cases', '/api/history/registry', '/api/history/pools'].every((s) => r(s, 'chain=solana')?.status === 400 && r(s, '') === null && r(s, 'chain=base') === null))
  check('registry: a date needs a chain; the cases take no date rule here', r('/api/history/registry', 'date=2026-11-01')?.body.error === 'date needs a chain' && r('/api/history/registry', 'date=2026-11-01')?.cors === true && r('/api/history/registry', 'chain=&date=2026-11-01')?.body.error === 'date needs a chain' && r('/api/history/registry', 'chain=base&date=2026-11-01') === null && r('/api/history/cases', 'date=2026-11-01') === null)
  check('registry: a date that is not a day, in the registry\'s own words, after the chain rules; an empty date is none', r('/api/history/registry', 'chain=base&date=bad')?.body.error === 'date must be YYYY-MM-DD' && r('/api/history/registry', 'chain=base&date=bad')?.cors === true && r('/api/history/registry', 'date=bad')?.body.error === 'date needs a chain' && r('/api/history/registry', 'chain=solana&date=bad')?.body.error.startsWith('chain must be') && r('/api/history/registry', 'chain=base&date=') === null)
  check('cases: since, until and event in the route\'s words and order; well-formed ones pass', r('/api/history/cases', 'since=x&until=y&event=z')?.body.error === 'since must be an ISO time' && r('/api/history/cases', 'until=y&event=z')?.body.error === 'until must be an ISO time' && r('/api/history/cases', 'event=z')?.body.error === 'event must be one of opened, kind_changed, listed, gone' && r('/api/history/cases', 'event=z')?.cors === true && r('/api/history/cases', 'chain=solana&since=x')?.body.error.startsWith('chain must be') && r('/api/history/cases', 'since=2026-11-01T00:00:00Z&until=2026-11-02&event=listed') === null && r('/api/history/registry', 'since=x&event=z') === null)
  check('pools: since and event after the token rules; a token\'s pools read neither', r('/api/history/pools', 'since=x&event=z')?.body.error === 'since must be an ISO time' && r('/api/history/pools', 'event=z')?.body.error === 'event must be one of born, gone' && r('/api/history/pools', 'event=z')?.cors === true && r('/api/history/pools', `chain=base&token=${A}&since=x&event=z`) === null && r('/api/history/pools', 'token=0x1&since=x')?.body.error === 'token needs a chain' && r('/api/history/pools', 'since=2026-11-01&event=born') === null)
  check('verify: signed and nonce after the address, its 400 as the route sends it; a batch is left to its own checks', r('/verify', `chain=base&address=${A}&signed=2`)?.body.error === 'signed takes 1' && r('/verify', `chain=base&address=${A}&signed=2`)?.cors === true && r('/verify', `chain=base&address=${A}&signed=2`)?.decorate === null && r('/verify', 'chain=base&address=0x1&signed=2')?.decorate === 'verify_fix' && r('/verify', `chain=base&address=${A}&signed=1`) === null && r('/verify', `chain=base&addresses=${A}&signed=2`) === null)
  check('archive: the date after the address, in the archive\'s words', r('/api/archive/at', `chain=base&address=${A}&date=2026-02-30`)?.body.error === 'date must be a real calendar day, YYYY-MM-DD' && r('/api/archive/at', `chain=base&address=${A}`)?.cors === true && r('/api/archive/at', 'chain=base&address=0x1&date=bad')?.body.error === 'address must be 0x followed by 40 hex characters')
  check('pools: a token needs a chain and a 0x form', r('/api/history/pools', `token=${A}`)?.body.error === 'token needs a chain' && r('/api/history/pools', 'chain=base&token=0x1')?.body.error === 'token must be a 0x address' && r('/api/history/pools', `chain=base&token=${A}`) === null)
  check('archive: the chain, then the address', r('/api/archive/at', '')?.body.error.startsWith('chain must be') && r('/api/archive/at', 'chain=base&address=0x1')?.body.error === 'address must be 0x followed by 40 hex characters' && r('/api/archive/at', `chain=base&address=${A.toUpperCase().replace('0X', '0x')}&date=2026-01-01`) === null)
  check('any other route is never answered here', r('/api/status', 'chain=solana') === null && r('/api/signals', 'chain=solana') === null && EARLY_ROUTES.length === 10)
}

const tmp = tempDir('input-first-')
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const fetchImpl = async (url) => {
  if (String(url).startsWith(COINBASE_URL)) return { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-19T21:00:00Z', total_supply: '5' }] }) }
  return { ok: false, status: 503, json: async () => ({}) }
}
// A payment module stand-in: a pass is bought by any request that carries X-PAYMENT; purchases counted. Passes can be
// given directly too (passes.set), so a case can hold one without buying it.
const passes = new Map(), state = { purchases: 0 }
const fakeX402 = () => ({
  enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 120, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: (k) => NOW < (passes.get(k) || 0), passRateOf: () => 120,
  accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async (header, k) => { state.purchases++; passes.set(k, NOW + 600e3); return { ok: true, header: 'r' } },
})
const keysDir = path.join(tmp, 'keys')
const slow = newKey({ name: 'Slow partner', unitsPerMinute: 3, now: NOW })
const slowObo = newKey({ name: 'Slow partner, on behalf', unitsPerMinute: 3, now: NOW })
const slowBatch = newKey({ name: 'Slow partner, batches', unitsPerMinute: 3, now: NOW })
const slowCheck = newKey({ name: 'Slow partner, check', unitsPerMinute: 3, now: NOW })
const slowCheck2 = newKey({ name: 'Slow partner, check refusals', unitsPerMinute: 3, now: NOW })
const slowBatchObo = newKey({ name: 'Slow partner, batch on behalf', unitsPerMinute: 3, now: NOW })
const slowBatch2 = newKey({ name: 'Slow partner, batch refusals', unitsPerMinute: 3, now: NOW })
const slowReg = newKey({ name: 'Slow partner, registry', unitsPerMinute: 3, now: NOW })
writeKeysFile(keysDir, { keys: [slow.record, slowObo.record, slowBatch.record, slowCheck.record, slowCheck2.record, slowBatch2.record, slowBatchObo.record, slowReg.record] })

let n = 0
const newIp = () => `198.18.7.${++n}`
const H = (ip, more = {}) => ({ 'x-real-ip': ip, ...more })
const PAY = { 'x-payment': 'e30=' }

try {
  const app = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, roots, now: () => NOW, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module: fakeX402, signals: { dir: keysDir } })
  const { port } = await app.start(0, '127.0.0.1')
  const base = `http://127.0.0.1:${port}/stocks`
  const get = async (p, h) => { const r = await fetch(base + p, { headers: h }); const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (_) {} return { status: r.status, j, t, h: r.headers } }
  const useMinute = async (ip) => { for (let i = 0; i < FREE; i++) await get('/api/status', H(ip)) }
  try {
    const BAD_CHAIN = '/api/verify?chain=solana&address=' + A
    const BAD_ADDR = '/api/verify?chain=base&address=0x1234'
    const GOOD = '/api/verify?chain=base&address=' + A

    console.log('the words are the ones the route gave')
    {
      const c = await get(BAD_CHAIN, H(newIp()))
      check('an unknown chain on /verify: 400, chain must be one of..., code bad_arguments, open to any origin', c.status === 400 && /^chain must be one of base\b/.test(c.j?.error || '') && c.j?.code === 'bad_arguments' && c.h.get('access-control-allow-origin') === '*', c.t.slice(0, 200))
      const a = await get(BAD_ADDR, H(newIp()))
      check('a malformed address on /verify: 400 with its words and its fix', a.status === 400 && a.j?.error === 'address must be 0x followed by 40 hex characters' && typeof a.j?.fix === 'string' && a.h.get('access-control-allow-origin') === '*', a.t.slice(0, 200))
      const bare = await get('/verify', H(newIp())), empty = await get('/verify?chain=base&address=', H(newIp()))
      const pp = await get('/api/passport?chain=solana&address=' + A, H(newIp()))
      check('an unknown chain on /api/passport: its 400 carries the passport\'s fix line, as passportOf\'s did', pp.status === 400 && /^chain must be one of/.test(pp.j?.error || '') && pp.j?.fix === FIX_HTTP_OF.get_stock_passport, pp.t.slice(0, 200))
      const pt = await get('/api/passport?chain=solana&ticker=TSLA', H(newIp()))
      check('...by ticker, the plain 400 with no fix line, as the ticker branch gave', pt.status === 400 && /^chain must be one of/.test(pt.j?.error || '') && !('fix' in (pt.j || {})), pt.t.slice(0, 200))
      const cors = []
      for (const p of ['/api/history/cases?chain=solana', '/api/history/registry?chain=solana', '/api/history/pools?chain=base&token=0x1', '/api/archive/at?chain=base&address=0x1&date=2026-11-01', `/api/archive/at?chain=solana&address=${A}&date=2026-11-01`]) { const r = await get(p, H(newIp())); cors.push([p, r.status, r.h.get('access-control-allow-origin')]) }
      check('the history and archive 400s are open to any origin, as their routes send them', cors.every(([, s, o]) => s === 400 && o === '*'), JSON.stringify(cors))
      check('a bare /verify is its example; an empty address is the address error, not the example', bare.status === 400 && typeof bare.j?.example === 'string' && bare.j.error.includes(bare.j.example) && empty.status === 400 && !('example' in (empty.j || {})) && empty.j?.error === 'address must be 0x followed by 40 hex characters', bare.t.slice(0, 120) + ' | ' + empty.t.slice(0, 120))
    }

    console.log('past the free minute, with no pass: a 400, never a 402')
    {
      const ip = newIp()
      await useMinute(ip)
      const before = state.purchases
      const c = await get(BAD_CHAIN, H(ip))
      check('bad chain without a pass past the free minute: 400, not 402', c.status === 400 && /^chain must be one of/.test(c.j?.error || ''), c.status + ' ' + c.t.slice(0, 120))
      const cp = await get(BAD_CHAIN, H(ip, PAY))
      check('...and with a payment attached: 400, and no pass is bought', cp.status === 400 && state.purchases === before && !passes.has(ip), cp.status + ' purchases ' + (state.purchases - before))
      const a = await get(BAD_ADDR, H(ip, PAY))
      check('bad address past the free minute with a payment: 400, and no pass is bought', a.status === 400 && a.j?.error === 'address must be 0x followed by 40 hex characters' && state.purchases === before, a.status + ' ' + a.t.slice(0, 120))
      const pp = await get('/api/passport?chain=solana&address=' + A, H(ip, PAY))
      check('/api/passport with an unknown chain past the free minute: 400, no pass bought', pp.status === 400 && /^chain must be one of/.test(pp.j?.error || '') && state.purchases === before, pp.status + ' ' + pp.t.slice(0, 120))
      const pn = await get('/api/passport?chain=solana&address=' + A, H(ip))
      check('/api/passport with an unknown chain past the free minute, no payment: 400, not 402', pn.status === 400 && /^chain must be one of/.test(pn.j?.error || ''), pn.status + ' ' + pn.t.slice(0, 120))
      const others = []
      for (const p of ['/api/find?chain=solana&q=x', '/api/impostors?chain=solana', '/api/history/cases?chain=solana', '/api/history/pools?chain=base&token=0x1', '/api/archive/at?chain=base&address=0x1&date=2026-11-01']) others.push([p, (await get(p, H(ip, PAY))).status])
      check('the other metered routes with a bad chain or address past the free minute: 400, no pass bought', others.every(([, s]) => s === 400) && state.purchases === before, JSON.stringify(others))
      // The positive control: the same client asking well is gated as before.
      const g = await get(GOOD, H(ip))
      check('a valid chain past the free minute is still the pass\'s 402', g.status === 402 && Array.isArray(g.j?.accepts), g.status + ' ' + g.t.slice(0, 120))
      const gp = await get(GOOD, H(ip, PAY))
      check('...and a payment on it still buys the pass and is served', state.purchases === before + 1 && gp.status !== 402 && gp.status !== 400, gp.status + ' purchases ' + (state.purchases - before))
    }

    console.log('a bad request still uses the free minute (abuse guard, as before)')
    {
      const ip = newIp()
      const codes = []
      for (let i = 0; i < FREE; i++) codes.push((await get(BAD_CHAIN, H(ip))).status)
      const g = await get(GOOD, H(ip))
      check('a bad chain is counted on the free minute: after a minute of them a valid request is the 402', codes.every((s) => s === 400) && g.status === 402, codes.filter((s) => s !== 400).join(',') + ' then ' + g.status)
      const passportIp = newIp()
      const pcodes = []
      for (let i = 0; i < Math.ceil(FREE / PASSPORT_UNITS); i++) pcodes.push((await get('/api/passport?chain=solana&address=' + A, H(passportIp))).status)
      const g2 = await get(GOOD, H(passportIp))
      check('...a refused passport counts its passport units, as before', PASSPORT_UNITS > 1 && pcodes.every((s) => s === 400) && g2.status === 402, pcodes.filter((s) => s !== 400).join(',') + ' then ' + g2.status)
    }

    console.log('a pass holder: its minute is not counted')
    {
      const ip = newIp()
      passes.set(ip, NOW + 600e3)
      const codes = []
      for (let i = 0; i < 130; i++) codes.push((await get(i % 2 ? BAD_ADDR : BAD_CHAIN, H(ip))).status)
      const g = await get(GOOD, H(ip))
      check('bad chain and bad address with a pass: no units charged (a valid request after 130 of them is served)', codes.every((s) => s === 400) && g.status !== 429 && g.status !== 402, codes.filter((s) => s !== 400).join(',') + ' then ' + g.status)
    }

    console.log('a partner key: charged nothing for a bad request')
    {
      const K = { 'x-pos-key': slow.key }
      const codes = []
      for (let i = 0; i < 5; i++) codes.push((await get(i % 2 ? BAD_ADDR : BAD_CHAIN, H(newIp(), K))).status)
      const after = []
      for (let i = 0; i < 4; i++) after.push((await get(GOOD, H(newIp(), K))).status)
      check('bad chain and bad address with a key: no units charged (its three a minute are all there after five)', codes.every((s) => s === 400) && after.slice(0, 3).every((s) => s !== 429) && after[3] === 429, codes.join(',') + ' then ' + after.join(','))
      // A valid key with an on-behalf-of header in the wrong form: the gate's own 400 for it, first, and no unit charged.
      const KO = { 'x-pos-key': slowObo.key }
      const obo = []
      for (let i = 0; i < 4; i++) obo.push(await get(BAD_CHAIN, H(newIp(), { ...KO, [OBO_HEADER]: 'not a token!' })))
      const oboAfter = []
      for (let i = 0; i < 4; i++) oboAfter.push((await get(GOOD, H(newIp(), KO))).status)
      check('a valid key with a malformed on-behalf-of header and a bad chain: the gate\'s on-behalf-of 400, and no unit charged', obo.every((r) => r.status === 400 && r.j?.error === OBO_ERRORS.form) && oboAfter.slice(0, 3).every((s) => s !== 429) && oboAfter[3] === 429, obo.map((r) => r.status + ' ' + r.j?.error).join(' | ') + ' then ' + oboAfter.join(','))
      const forged = await get(BAD_CHAIN, H(newIp(), { 'x-pos-key': slow.key.slice(0, -4) + 'AAAA' }))
      check('a key the server does not hold is still its 401 before the 400', forged.status === 401, String(forged.status))
    }
    // Three keys' minutes after a run of refusals: [the refusals' statuses, then four valid /verify statuses].
    const keyRun = async (key, paths) => {
      const K = { 'x-pos-key': key }
      const codes = [], bodies = []
      for (const p of paths) { const r = await get(p, H(newIp(), K)); codes.push(r.status); bodies.push(r) }
      const after = []
      for (let i = 0; i < 4; i++) after.push((await get(GOOD, H(newIp(), K))).status)
      return { codes, bodies, after, untouched: after.slice(0, 3).every((s) => s !== 429) && after[3] === 429 }
    }
    const CHAIN_WORDS = /^chain must be one of base\b/

    console.log('a /verify batch for an unknown chain: refused before both gates')
    {
      const BATCH = `/api/verify?chain=solana&addresses=${A},${A}`
      const k = await keyRun(slowBatch.key, Array(5).fill(BATCH))
      check('batch, unknown chain, with a key: 400 in the route\'s words, no units charged', k.codes.every((s) => s === 400) && k.bodies.every((r) => CHAIN_WORDS.test(r.j?.error || '') && !('fix' in (r.j || {})) && r.h.get('access-control-allow-origin') === '*') && k.untouched, k.codes.join(',') + ' then ' + k.after.join(',') + ' ' + k.bodies[0].t.slice(0, 160))
      // Every early refusal of the batch, the chain's and the others': charged as answeredEarly charges.
      const REFUSALS = [BATCH, '/api/verify?chain=base&addresses=,', `/api/verify?chain=base&addresses=${A},0x12`, `/api/verify?chain=base&address=${A}&addresses=${A}`, `/api/verify?chain=base&addresses=${Array(PAID_VERIFY_BATCH + 1).fill(A).join(',')}`]
      const kr = await keyRun(slowBatch2.key, REFUSALS)
      check('batch refusals with a key: no units charged (unknown chain, empty list, bad address, both forms, too many)', kr.codes.every((s) => s === 400) && kr.untouched, kr.codes.join(',') + ' then ' + kr.after.join(','))
      const ip = newIp()
      const codes = []
      for (let i = 0; i < FREE; i++) codes.push((await get(REFUSALS[i % REFUSALS.length], H(ip))).status)
      const g = await get(GOOD, H(ip))
      check('batch refusals, no key: counted on the free minute, one unit each (after a minute of them a valid request is the 402), and each still a 400', codes.every((s) => s === 400) && g.status === 402, codes.filter((s) => s !== 400).join(',') + ' then ' + g.status)
      const pass = newIp()
      passes.set(pass, NOW + 600e3)
      const pc = []
      for (let i = 0; i < 130; i++) pc.push((await get(REFUSALS[i % REFUSALS.length], H(pass))).status)
      const gp = await get(GOOD, H(pass))
      check('batch refusals with a pass: its minute is not counted', pc.every((s) => s === 400) && gp.status !== 429 && gp.status !== 402, pc.filter((s) => s !== 400).join(',') + ' then ' + gp.status)
      // The fallback: a request the gate must answer first (a valid key, an on-behalf-of header in the wrong form) gets
      // the gate's own 400 for the header, never the batch's, and no unit of the key.
      const oboRuns = []
      for (const p of [BATCH, '/api/verify?chain=base&addresses=,', `/api/verify?chain=base&addresses=${A},0x12`]) oboRuns.push(await get(p, H(newIp(), { 'x-pos-key': slowBatchObo.key, [OBO_HEADER]: 'not a token!' })))
      const oboAfter = []
      for (let i = 0; i < 4; i++) oboAfter.push((await get(GOOD, H(newIp(), { 'x-pos-key': slowBatchObo.key }))).status)
      check('batch refusal, a valid key with a malformed on-behalf-of header: the header\'s 400 in its words, not the batch\'s, and no unit of the key', oboRuns.every((r) => r.status === 400 && r.j?.error === OBO_ERRORS.form) && oboAfter.slice(0, 3).every((x) => x !== 429) && oboAfter[3] === 429, oboRuns.map((r) => r.status + ' ' + r.j?.error).join(' | ') + ' then ' + oboAfter.join(','))
      const forged = await get(BATCH, H(newIp(), { 'x-pos-key': slowBatch.key.slice(0, -4) + 'AAAA' }))
      check('batch, small, unknown chain, a key the server does not hold: its 401, before the 400', forged.status === 401, String(forged.status))
      const paid = newIp()
      await useMinute(paid)
      const before = state.purchases
      const small = await get(BATCH, H(paid, PAY))
      const big = await get(`/api/verify?chain=solana&addresses=${Array(MAX_VERIFY_BATCH + 1).fill(A).join(',')}`, H(paid, PAY))
      check('batch, unknown chain, past the free minute with a payment, small or big: 400, no pass bought', small.status === 400 && big.status === 400 && CHAIN_WORDS.test(big.j?.error || '') && state.purchases === before && !passes.has(paid), small.status + ' ' + big.status + ' purchases ' + (state.purchases - before))
      const gb = await get(`/api/verify?chain=base&addresses=${A},${A}`, H(paid))
      check('...while a batch for a known chain past the free minute is still the pass\'s 402', gb.status === 402, String(gb.status))
    }

    console.log('/api/check_before_buy with an unknown chain: answered before the gate')
    {
      const CBB = `/api/check_before_buy?chain=solana&token=${A}&usd=25`
      const w = await get(CBB, H(newIp()))
      check('check_before_buy, unknown chain: 400 in the same words, its fix line, CORS and no-store', w.status === 400 && CHAIN_WORDS.test(w.j?.error || '') && typeof w.j?.fix === 'string' && w.h.get('access-control-allow-origin') === '*' && w.h.get('cache-control') === 'no-store', w.t.slice(0, 200))
      const k = await keyRun(slowCheck.key, Array(5).fill(CBB))
      check('check_before_buy, unknown chain, with a key: no units charged', k.codes.every((s) => s === 400) && k.untouched, k.codes.join(',') + ' then ' + k.after.join(','))
      // A refusal that is not the chain still costs its one unit through the gate, as before (a refused call is not a
      // free way to probe the parser): three of them use the key's minute.
      const k2 = await keyRun(slowCheck2.key, Array(3).fill(`/api/check_before_buy?chain=base&token=${A}`))
      check('...a refusal for another reason, with a key, still costs its unit', k2.codes.every((s) => s === 400) && k2.after.every((s) => s === 429), k2.codes.join(',') + ' then ' + k2.after.join(','))
      const pass = newIp()
      passes.set(pass, NOW + 600e3)
      const pc = []
      for (let i = 0; i < 130; i++) pc.push((await get(CBB, H(pass))).status)
      const gpass = await get(GOOD, H(pass))
      check('check_before_buy, unknown chain, with a pass: its minute is not counted', pc.every((s) => s === 400) && gpass.status !== 429 && gpass.status !== 402, pc.filter((s) => s !== 400).join(',') + ' then ' + gpass.status)
      const ip = newIp()
      await useMinute(ip)
      const before = state.purchases
      const c = await get(CBB, H(ip, PAY))
      check('check_before_buy, unknown chain, past the free minute with a payment: 400, not 402, no pass bought', c.status === 400 && CHAIN_WORDS.test(c.j?.error || '') && state.purchases === before && !passes.has(ip), c.status + ' purchases ' + (state.purchases - before))
      const anon = newIp()
      const codes = []
      for (let i = 0; i < FREE; i++) codes.push((await get(CBB, H(anon))).status)
      const g = await get(GOOD, H(anon))
      check('check_before_buy, unknown chain, no key: counted on the free minute as before (abuse guard)', codes.every((s) => s === 400) && g.status === 402, codes.filter((s) => s !== 400).join(',') + ' then ' + g.status)
      const forged = await get(CBB, H(newIp(), { 'x-pos-key': slowCheck.key.slice(0, -4) + 'AAAA' }))
      check('check_before_buy: a key the server does not hold is still its 401 before the 400', forged.status === 401, String(forged.status))
      // The positive control: a well-formed check past the free minute is gated as before.
      const okIp = newIp()
      await useMinute(okIp)
      const okBefore = state.purchases
      const ok = await get(`/api/check_before_buy?chain=base&token=${A}&usd=25`, H(okIp))
      check('check_before_buy, a known chain past the free minute: still the pass\'s 402', ok.status === 402 && Array.isArray(ok.j?.accepts) && state.purchases === okBefore, ok.status + ' ' + ok.t.slice(0, 120))
      const okPaid = await get(`/api/check_before_buy?chain=base&token=${A}&usd=25`, H(okIp, PAY))
      check('...and a payment on it buys the pass and the check runs', state.purchases === okBefore + 1 && passes.has(okIp) && okPaid.status !== 402 && okPaid.status !== 400, okPaid.status + ' purchases ' + (state.purchases - okBefore))
    }

    console.log('/api/history/registry with a date and no chain: refused before the gate')
    {
      const REG = '/api/history/registry?date=2026-11-01'
      const k = await keyRun(slowReg.key, Array(5).fill(REG))
      check('registry, a date with no chain, with a key: 400 date needs a chain, open to any origin, no units charged', k.codes.every((s) => s === 400) && k.bodies.every((r) => r.j?.error === 'date needs a chain' && r.h.get('access-control-allow-origin') === '*') && k.untouched, k.codes.join(',') + ' then ' + k.after.join(','))
      const ip = newIp()
      await useMinute(ip)
      const before = state.purchases
      const r = await get(REG, H(ip, PAY))
      check('registry, a date with no chain, past the free minute with a payment: 400, no pass bought', r.status === 400 && r.j?.error === 'date needs a chain' && state.purchases === before, r.status + ' ' + r.t.slice(0, 120))
    }

    // A cut-off address is a malformed token on both doors of simulate_buy, never a ticker search (live audit, 24.12).
    {
      const cbb = await get('/api/check_before_buy?chain=base&token=0x1234&usd=25', H(newIp()))
      check('/api/check_before_buy with token=0x1234: 400, saying a ticker never starts with 0x', cbb.status === 400 && /a ticker never starts with 0x/.test(cbb.j?.error || ''), JSON.stringify([cbb.status, cbb.j]).slice(0, 300))
      const http = await get('/api/simulate?chain=base&token=0x1234&usd=25', H(newIp()))
      check('/api/simulate with token=0x1234: 400 bad_arguments, saying a ticker never starts with 0x', http.status === 400 && http.j?.code === 'bad_arguments' && /a ticker never starts with 0x/.test(http.j?.error || ''), JSON.stringify([http.status, http.j]).slice(0, 300))
      const r = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...H(newIp()) }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'simulate_buy', arguments: { chain: 'base', token: '0x1234', usd: 25 } } }) })
      const j = await r.json()
      check('MCP simulate_buy with token 0x1234: -32602 bad_arguments, never a result', r.status === 200 && j.error?.code === -32602 && j.error?.data?.code === 'bad_arguments' && /a ticker never starts with 0x/.test(j.error?.message || '') && !j.result, JSON.stringify(j).slice(0, 300))
      const rc = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...H(newIp()) }, body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'check_before_buy', arguments: { chain: 'base', token: '0x1234', usd: 25 } } }) })
      const jc = await rc.json()
      check('...and check_before_buy the same', jc.error?.code === -32602 && jc.error?.data?.code === 'bad_arguments' && !jc.result, JSON.stringify(jc).slice(0, 300))
      const ok = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...H(newIp()) }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'simulate_buy', arguments: { chain: 'base', token: 'NVDA', usd: 25 } } }) })
      check('...while a ticker still reaches the tool', !(await ok.json()).error)
    }
  } finally {
    await app.stop()
  }
} catch (e) {
  check('the run', false, e && e.stack)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
