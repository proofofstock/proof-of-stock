// apps/refusals-before-pay.test.mjs: a request that can only be refused is refused before any payment, and still uses
// the caller's minute (follow-up of the chain audit, 26.12; the chain itself is apps/input-first.test.mjs).
//
// What must hold:
//   - /api/check_before_buy: every refusal that is not about the chain (a wallet in the URL, signed or nonce, a POST with
//     a query, a body that is not JSON or too large, a malformed token, usd, a policy field, an unknown argument) is
//     answered with its own status and words past the free minute too: never the pass's 402, and a payment it carries
//     is never taken. It still costs its unit: a key is charged it, and a client with neither key nor pass has it counted
//     on its free minute, so refusals cannot be sent for free without end. A key the server does not hold is its 401.
//   - /verify's signed and nonce, the registry's date, the cases' and pools' since, until and event, and the archive's
//     date are refused before the gate, by the rule of every refusal answered there (earlyAllowed): never a 402, no
//     payment, no unit of a key, the free minute counted otherwise.
//   - case events older than the free window, asked with no key: their 403 before the gate, never a pass sold that could
//     not open them; with a key the request goes through the gate as before.
//   - the paid history series: a malformed query is counted on the free minute (it was free to send without end).
//   - /api/simulate: its refusals of a request's form (a wallet in the URL, a POST with a query, a body that is not JSON
//     or too large, arguments its parser refuses) are counted by the same rule (review of #790): one unit of the free
//     minute with neither key nor pass, nothing on a key or a pass, never a 402, no payment; each answer unchanged.
//   - the refusal counts (apps/limit-refusals.mjs): a pass that ends between refusalGate's look and the gate's leaves its
//     429 counted as the pass's refusal, not the free minute's; a key past its minute is the key's (review of #790).
//   - MCP: a tools/call the tool's own parser refuses (usd's two decimals, a policy field's range) is refused before a
//     held payment is taken, as a schema refusal is; a well-formed call still buys the pass.
//
// Run: node apps/refusals-before-pay.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { createStocksWeb, FREE_PER_MINUTE } from './stocks-web.mjs'
import { newKey, writeKeysFile } from './partner-keys.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'
import { CASES_FREE_DAYS } from './stocks-history.mjs'
import { createMcpHttp } from './stocks-mcp-http.mjs'
import { FIX_OF } from './next-steps-web.mjs'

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

const tmp = tempDir('refusals-before-pay-')
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const fetchImpl = async (url) => {
  if (String(url).startsWith(COINBASE_URL)) return { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-19T21:00:00Z', total_supply: '5' }] }) }
  return { ok: false, status: 503, json: async () => ({}) }
}
// A payment module stand-in: any request that carries X-PAYMENT buys a pass; purchases counted.
const passes = new Map(), state = { purchases: 0 }
// A pass that ends mid-request: live for the next `n` looks at it, then gone (the race between refusalGate's look and the
// gate's own). Set per client key just before a request.
const ending = new Map()
const passLive = (k) => { if (ending.has(k)) { const n = ending.get(k); if (n <= 0) return false; ending.set(k, n - 1); return true } return NOW < (passes.get(k) || 0) }
const fakeX402 = () => ({
  enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 120, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: passLive, passRateOf: () => 120,
  accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async (header, k) => { state.purchases++; passes.set(k, NOW + 600e3); return { ok: true, header: 'r' } },
})
const keysDir = path.join(tmp, 'keys')
const kCheck = newKey({ name: 'Slow partner, check refusals', unitsPerMinute: 3, now: NOW })
const kEarly = newKey({ name: 'Slow partner, early refusals', unitsPerMinute: 3, now: NOW })
const kOlder = newKey({ name: 'Partner, older cases', unitsPerMinute: 600, now: NOW })
const kSeries = newKey({ name: 'Slow partner, series', unitsPerMinute: 3, now: NOW })
const kSim = newKey({ name: 'Slow partner, simulate refusals', unitsPerMinute: 3, now: NOW })
writeKeysFile(keysDir, { keys: [kCheck.record, kEarly.record, kOlder.record, kSeries.record, kSim.record] })

let n = 0
const newIp = () => `198.18.9.${++n}`
const H = (ip, more = {}) => ({ 'x-real-ip': ip, ...more })
const PAY = { 'x-payment': 'e30=' }

try {
  const app = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, roots, now: () => NOW, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module: fakeX402, signals: { dir: keysDir } })
  const { port } = await app.start(0, '127.0.0.1')
  const base = `http://127.0.0.1:${port}/stocks`
  const req = async (p, { method = 'GET', headers = {}, body } = {}) => { const r = await fetch(base + p, { method, headers, body }); const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (_) {} return { status: r.status, j, t, h: r.headers } }
  const get = (p, h) => req(p, { headers: h })
  const useMinute = async (ip) => { for (let i = 0; i < FREE; i++) await get('/api/status', H(ip)) }
  const GOOD = '/api/verify?chain=base&address=' + A
  // A key's three units a minute after a run of requests: untouched when three valid requests pass and the fourth is 429.
  const keyAfter = async (key) => { const after = []; for (let i = 0; i < 4; i++) after.push((await get(GOOD, H(newIp(), { 'x-pos-key': key }))).status); return { after, untouched: after.slice(0, 3).every((s) => s !== 429) && after[3] === 429, spent: after.every((s) => s === 429) } }
  const JSON_H = { 'content-type': 'application/json' }

  try {
    // Each of /api/check_before_buy's refusals that is not the chain: [label, request, status, words].
    const CBB = '/api/check_before_buy'
    const CHECK_REFUSALS = [
      ['a wallet in the URL', { p: `${CBB}?chain=base&token=${A}&usd=25&wallet=${A}` }, 400, /wallet/],
      ['signed on a server that does not sign', { p: `${CBB}?chain=base&token=${A}&usd=25&signed=1` }, 400, /signing_off|does not sign/],
      ['a malformed token', { p: `${CBB}?chain=base&token=0x1234&usd=25` }, 400, /a ticker never starts with 0x/],
      ['no usd', { p: `${CBB}?chain=base&token=${A}` }, 400, /^usd is required/],
      ['usd with three decimals', { p: `${CBB}?chain=base&token=${A}&usd=25.125` }, 400, /usd/],
      ['a policy field out of range', { p: `${CBB}?chain=base&token=${A}&usd=25&max_premium=9` }, 400, /^policy\.max_premium/],
      ['an unknown argument', { p: `${CBB}?chain=base&token=${A}&usd=25&colour=red` }, 400, /^unknown argument/],
      ['a POST with a query', { p: `${CBB}?chain=base`, method: 'POST', headers: JSON_H, body: JSON.stringify({ chain: 'base', token: A, usd: 25 }) }, 400, /JSON body, with nothing in the URL/],
      ['a POST body that is not JSON', { p: CBB, method: 'POST', headers: JSON_H, body: '{not json' }, 400, /./],
      ['a POST body over its cap', { p: CBB, method: 'POST', headers: JSON_H, body: JSON.stringify({ chain: 'base', token: A, usd: 25, pad: 'x'.repeat(2000) }) }, 413, /./],
      ['signed in a POST to a server that does not sign', { p: CBB, method: 'POST', headers: JSON_H, body: JSON.stringify({ chain: 'base', token: A, usd: 25, signed: true }) }, 400, /signing_off|does not sign/],
    ]
    const send = (r, h) => req(r.p, { method: r.method || 'GET', headers: { ...(r.headers || {}), ...h }, body: r.body })

    console.log('/api/check_before_buy: a refusal past the free minute is its 400, never the 402, and takes no payment')
    {
      const rows = []
      for (const [label, r, status, words] of CHECK_REFUSALS) {
        const ip = newIp()
        await useMinute(ip)
        const before = state.purchases
        const bare = await send(r, H(ip))
        const paid = await send(r, H(ip, PAY))
        rows.push([label, bare.status === status && paid.status === status && words.test(String(bare.j?.error || '')) && state.purchases === before && !passes.has(ip), bare.status, paid.status, state.purchases - before])
      }
      for (const [label, ok, s1, s2, bought] of rows) check(`check_before_buy, ${label}, past the free minute: its ${s1} without a payment and with one, no pass bought`, ok, `${s1} / ${s2}, purchases ${bought}`)
      const forged = await send(CHECK_REFUSALS[2][1], H(newIp(), { 'x-pos-key': kCheck.key.slice(0, -4) + 'AAAA' }))
      check('check_before_buy, a refusal with a key the server does not hold: its 401 first', forged.status === 401, String(forged.status))
    }

    console.log('/api/check_before_buy: a refusal still costs its unit')
    {
      const ip = newIp()
      const codes = []
      for (let i = 0; i < FREE; i++) codes.push((await send(CHECK_REFUSALS[i % CHECK_REFUSALS.length][1], H(ip))).status)
      const g = await get(GOOD, H(ip))
      check('check_before_buy refusals, no key: counted on the free minute (after a minute of them a valid request is the 402)', codes.every((s) => s === 400 || s === 413) && g.status === 402, codes.join(',') + ' then ' + g.status)
      const kc = []
      for (let i = 0; i < 3; i++) kc.push((await send(CHECK_REFUSALS[i][1], H(newIp(), { 'x-pos-key': kCheck.key }))).status)
      const ka = await keyAfter(kCheck.key)
      check('check_before_buy refusals, with a key: charged to its minute, one unit each (three use a three-unit key)', kc.every((s) => s === 400) && ka.spent, kc.join(',') + ' then ' + ka.after.join(','))
      // A pass that ends between refusalGate's look and the gate's: the gate is asked never to sell, so the plain 429,
      // never the 402 and never a purchase, whatever the gate's own order.
      const race = newIp()
      await useMinute(race)
      const raceBefore = state.purchases
      const countsBefore = app.limitLog.totals()
      ending.set(race, 1)
      const raced = await send(CHECK_REFUSALS[2][1], H(race, PAY))
      ending.delete(race)
      const countsAfter = app.limitLog.totals()
      check('check_before_buy refusal, a pass that ends mid-request past the free minute with a payment: 429 with no offer, no pass bought', raced.status === 429 && !Array.isArray(raced.j?.accepts) && state.purchases === raceBefore && !passes.has(race), raced.status + ' purchases ' + (state.purchases - raceBefore) + ' ' + raced.t.slice(0, 120))
      check('...and that 429 is counted as the pass\'s refusal, not the free minute\'s', countsAfter.pass_refused === countsBefore.pass_refused + 1 && countsAfter.free_refused === countsBefore.free_refused, JSON.stringify([countsBefore, countsAfter]))
      const keyCounts = app.limitLog.totals()
      const past = await send(CHECK_REFUSALS[3][1], H(newIp(), { 'x-pos-key': kCheck.key }))
      const keyCountsAfter = app.limitLog.totals()
      check('...and a key past its minute is its 429, as through the gate', past.status === 429, String(past.status))
      check('...counted as the key\'s refusal, never the free minute\'s or a pass\'s', keyCountsAfter.partner_refused === keyCounts.partner_refused + 1 && keyCountsAfter.free_refused === keyCounts.free_refused && keyCountsAfter.pass_refused === keyCounts.pass_refused, JSON.stringify([keyCounts, keyCountsAfter]))
      // The control: a client that never had a pass, past its free minute, is still the free minute's refusal on the plain
      // 429 the gate answers where no pass lifts the limit (the race above is the only change).
      const freeIp = newIp()
      await useMinute(freeIp)
      const freeBefore = app.limitLog.totals()
      const freeOffer = await get(GOOD, H(freeIp))
      const freeAfter = app.limitLog.totals()
      check('...while a client with no pass past its free minute is still counted on the free minute', freeOffer.status === 402 && freeAfter.free_refused === freeBefore.free_refused + 1 && freeAfter.pass_refused === freeBefore.pass_refused, freeOffer.status + ' ' + JSON.stringify([freeBefore, freeAfter]))
      // The positive control: a well-formed check past the free minute is still the pass's 402, and a payment buys it.
      const okIp = newIp()
      await useMinute(okIp)
      const before = state.purchases
      const offer = await get(`${CBB}?chain=base&token=${A}&usd=25`, H(okIp))
      const bought = await get(`${CBB}?chain=base&token=${A}&usd=25`, H(okIp, PAY))
      check('check_before_buy, well-formed past the free minute: the 402, and a payment buys the pass', offer.status === 402 && state.purchases === before + 1 && bought.status !== 402 && bought.status !== 400, `${offer.status} then ${bought.status}, purchases ${state.purchases - before}`)
    }

    // The refusals moved before the gate: [label, path, words].
    const EARLY = [
      ['/verify, signed on a server that does not sign', `/api/verify?chain=base&address=${A}&signed=1`, /does not sign|signing_off/],
      ['/verify, a malformed nonce', `/api/verify?chain=base&address=${A}&signed=2`, /./],
      ['registry, a date that is not a day', '/api/history/registry?chain=base&date=2026-02-30', /^date must be YYYY-MM-DD$/],
      ['cases, since not an ISO time', '/api/history/cases?since=yesterday', /^since must be an ISO time$/],
      ['cases, until not an ISO time', '/api/history/cases?until=later', /^until must be an ISO time$/],
      ['cases, an unknown event', '/api/history/cases?event=closed', /^event must be one of opened, kind_changed, listed, gone$/],
      ['pools, since not an ISO time', '/api/history/pools?since=yesterday', /^since must be an ISO time$/],
      ['pools, an unknown event', '/api/history/pools?event=closed', /^event must be one of born/],
      ['archive, a date that is not a day', `/api/archive/at?chain=base&address=${A}&date=2026-02-30`, /^date must be a real calendar day/],
      ['archive, a day in the future', `/api/archive/at?chain=base&address=${A}&date=2026-12-01`, /^date is in the future$/],
    ]

    console.log('history, archive and /verify: refusals answered before the gate')
    {
      const rows = []
      for (const [label, p, words] of EARLY) {
        const ip = newIp()
        await useMinute(ip)
        const before = state.purchases
        const bare = await get(p, H(ip)), paid = await get(p, H(ip, PAY))
        rows.push([label, bare.status === 400 && paid.status === 400 && words.test(String(bare.j?.error || '')) && bare.h.get('access-control-allow-origin') === '*' && state.purchases === before && !passes.has(ip), bare.status, paid.status, bare.t.slice(0, 100)])
      }
      for (const [label, ok, s1, s2, t] of rows) check(`${label}, past the free minute: 400 in its words, open to any origin, without a payment and with one, no pass bought`, ok, `${s1} / ${s2} ${t}`)
      const kc = []
      for (const [, p] of EARLY.slice(0, 5)) kc.push((await get(p, H(newIp(), { 'x-pos-key': kEarly.key }))).status)
      const ka = await keyAfter(kEarly.key)
      check('...with a key: no unit charged', kc.every((s) => s === 400) && ka.untouched, kc.join(',') + ' then ' + ka.after.join(','))
      const ip = newIp()
      const codes = []
      for (let i = 0; i < FREE; i++) codes.push((await get(EARLY[i % EARLY.length][1], H(ip))).status)
      const g = await get(GOOD, H(ip))
      check('...no key: counted on the free minute (after a minute of them a valid request is the 402), each still a 400', codes.every((s) => s === 400) && g.status === 402, codes.join(',') + ' then ' + g.status)
      const pass = newIp()
      passes.set(pass, NOW + 600e3)
      const pc = []
      for (let i = 0; i < 130; i++) pc.push((await get(EARLY[i % EARLY.length][1], H(pass))).status)
      const gp = await get(GOOD, H(pass))
      check('...with a pass: its minute is not counted', pc.every((s) => s === 400) && gp.status !== 429 && gp.status !== 402, pc.filter((s) => s !== 400).join(',') + ' then ' + gp.status)
      // Positive controls: the same routes asked well past the free minute are still gated.
      const ctl = newIp()
      await useMinute(ctl)
      const okRows = []
      for (const p of ['/api/history/registry?chain=base&date=2026-11-01', '/api/history/cases?since=2026-11-19T00:00:00Z&event=opened', '/api/history/pools?since=2026-11-19&event=born', `/api/archive/at?chain=base&address=${A}&date=2026-11-01`]) okRows.push([p, (await get(p, H(ctl))).status])
      check('...the same routes asked well past the free minute: still the pass\'s 402', okRows.every(([, s]) => s === 402), JSON.stringify(okRows))
    }

    console.log('case events older than the free window, asked with no key: the 403 before the gate')
    {
      const OLD = `/api/history/cases?since=${new Date(NOW - (CASES_FREE_DAYS + 5) * 86400e3).toISOString()}`
      const UNTIL = '/api/history/cases?until=2026-11-01T00:00:00Z'
      const ip = newIp()
      await useMinute(ip)
      const before = state.purchases
      const a = await get(OLD, H(ip)), b = await get(UNTIL, H(ip, PAY))
      check('older cases with no key past the free minute: the 403 that names the key, not the 402; no pass bought for it', a.status === 403 && b.status === 403 && /30-day key/.test(a.j?.error || '') && a.j?.free_window_days === CASES_FREE_DAYS && 'with_key' in (a.j || {}) && a.h.get('access-control-allow-origin') === '*' && a.h.get('cache-control') === 'no-store' && state.purchases === before && !passes.has(ip), `${a.status} ${b.status} purchases ${state.purchases - before} ${a.t.slice(0, 120)}`)
      const anon = newIp()
      const codes = []
      for (let i = 0; i < FREE; i++) codes.push((await get(OLD, H(anon))).status)
      const g = await get(GOOD, H(anon))
      check('...counted on the free minute like every refusal answered before the gate', codes.every((s) => s === 403) && g.status === 402, codes.join(',') + ' then ' + g.status)
      const keyed = await get(OLD, H(newIp(), { 'x-pos-key': kOlder.key }))
      check('...with a key: through the gate and served, as before', keyed.status === 200, keyed.status + ' ' + keyed.t.slice(0, 120))
      const forged = await get(OLD, H(newIp(), { 'x-pos-key': kOlder.key.slice(0, -4) + 'AAAA' }))
      check('...a key the server does not hold: its 401', forged.status === 401, String(forged.status))
      const fresh = await get('/api/history/cases?since=2026-11-19T00:00:00Z', H(newIp()))
      check('...a since inside the free window, no key: served', fresh.status === 200, String(fresh.status))
    }

    console.log('the history series: a malformed query uses the free minute')
    {
      const BAD = '/api/history/series?chain=solana&token=' + A + '&from=2026-11-10'
      const one = await get(BAD, H(newIp()))
      check('a malformed series query: its 400 and words, open to any origin', one.status === 400 && /^chain must be one of/.test(one.j?.error || '') && one.h.get('access-control-allow-origin') === '*', one.status + ' ' + one.t.slice(0, 120))
      const ip = newIp()
      const codes = []
      for (let i = 0; i < FREE; i++) codes.push((await get(BAD, H(ip))).status)
      const g = await get(GOOD, H(ip))
      check('...counted on the free minute: after a minute of them a valid request is the 402', codes.every((s) => s === 400) && g.status === 402, codes.join(',') + ' then ' + g.status)
      const kc = []
      for (let i = 0; i < 5; i++) kc.push((await get(BAD, H(newIp(), { 'x-pos-key': kSeries.key }))).status)
      const ka = await keyAfter(kSeries.key)
      check('...with a key: no unit charged', kc.every((s) => s === 400) && ka.untouched, kc.join(',') + ' then ' + ka.after.join(','))
      const probe = await get('/api/history/series', H(newIp()))
      check('...a bare probe is still the offer', probe.status === 402, String(probe.status))
    }

    console.log('/api/simulate: its refusals are counted on the free minute, by the rule of every refusal before the gate')
    {
      const SIM = '/api/simulate'
      const SIM_REFUSALS = [
        ['a wallet in the URL', { p: `${SIM}?chain=base&token=${A}&usd=25&wallet=${A}` }, 400, /wallet/],
        ['a malformed token', { p: `${SIM}?chain=base&token=0x1234&usd=25` }, 400, /./],
        ['usd with three decimals', { p: `${SIM}?chain=base&token=${A}&usd=25.125` }, 400, /usd/],
        ['a POST with a query', { p: `${SIM}?chain=base`, method: 'POST', headers: JSON_H, body: JSON.stringify({ chain: 'base', token: A, usd: 25 }) }, 400, /JSON body, with nothing in the URL/],
        ['a POST body that is not JSON', { p: SIM, method: 'POST', headers: JSON_H, body: '{not json' }, 400, /not JSON/],
        ['a POST body not declared JSON', { p: SIM, method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ chain: 'base', token: A, usd: 25 }) }, 415, /must be JSON/],
        ['a POST body over its cap', { p: SIM, method: 'POST', headers: JSON_H, body: JSON.stringify({ chain: 'base', token: A, usd: 25, pad: 'x'.repeat(2000) }) }, 413, /too large/],
      ]
      const one = await send(SIM_REFUSALS[0][1], H(newIp()))
      check('/api/simulate, a wallet in the URL: its 400 in its words, open to any origin, as before', one.status === 400 && /wallet/.test(one.j?.error || '') && one.h.get('access-control-allow-origin') === '*', one.status + ' ' + one.t.slice(0, 120))
      const rows = []
      for (const [label, r, status, words] of SIM_REFUSALS) {
        const ip = newIp()
        await useMinute(ip)
        const before = state.purchases
        const bare = await send(r, H(ip)), paid = await send(r, H(ip, PAY))
        rows.push([label, bare.status === status && paid.status === status && words.test(String(bare.j?.error || '')) && state.purchases === before && !passes.has(ip), bare.status, paid.status])
      }
      for (const [label, ok, s1, s2] of rows) check(`/api/simulate, ${label}, past the free minute: its ${s1} without a payment and with one, no pass bought`, ok, `${s1} / ${s2}`)
      const ip = newIp()
      const codes = []
      for (let i = 0; i < FREE; i++) codes.push((await send(SIM_REFUSALS[i % SIM_REFUSALS.length][1], H(ip))).status)
      const g = await get(GOOD, H(ip))
      check('/api/simulate refusals, no key: counted on the free minute (after a minute of them a valid request is the 402), each still its refusal', codes.every((s) => s === 400 || s === 413 || s === 415) && g.status === 402, codes.join(',') + ' then ' + g.status)
      const kc = []
      for (const [, r] of SIM_REFUSALS.slice(0, 5)) kc.push((await send(r, H(newIp(), { 'x-pos-key': kSim.key }))).status)
      const ka = await keyAfter(kSim.key)
      check('...with a key: no unit charged, as every refusal before the gate', kc.every((s) => s === 400) && ka.untouched, kc.join(',') + ' then ' + ka.after.join(','))
      const pass = newIp()
      passes.set(pass, NOW + 600e3)
      const pc = []
      for (let i = 0; i < 130; i++) pc.push((await send(SIM_REFUSALS[i % SIM_REFUSALS.length][1], H(pass))).status)
      const gp = await get(GOOD, H(pass))
      check('...with a pass: its minute is not counted', pc.every((s) => s === 400 || s === 413 || s === 415) && gp.status !== 429 && gp.status !== 402, pc.filter((s) => s !== 400 && s !== 413 && s !== 415).join(',') + ' then ' + gp.status)
      const forged = await send(SIM_REFUSALS[1][1], H(newIp(), { 'x-pos-key': kSim.key.slice(0, -4) + 'AAAA' }))
      check('...a key the server does not hold: its 401 first', forged.status === 401, String(forged.status))
    }

    console.log('MCP: arguments the tool\'s own parser refuses are refused before a held payment is taken')
    {
      const mcp = (args, name, h) => req('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }) })
      const CASES = [
        ['check_before_buy, usd with three decimals', 'check_before_buy', { chain: 'base', token: A, usd: 25.125 }, /usd takes at most 2 decimals/],
        ['check_before_buy, a policy number out of range', 'check_before_buy', { chain: 'base', token: A, usd: 25, policy: { min_liquidity_usd: 1e15 } }, /policy\.min_liquidity_usd must be/],
        ['check_before_buy, a whole-number policy field with a fraction', 'check_before_buy', { chain: 'base', token: A, usd: 25, policy: { max_reference_age_s: 3600.5 } }, /policy\.max_reference_age_s must be a whole number/],
        ['simulate_buy, usd with three decimals', 'simulate_buy', { chain: 'base', token: A, usd: 25.125 }, /usd takes at most 2 decimals/],
      ]
      for (const [label, name, args, words] of CASES) {
        const r = await mcp(args, name, H(newIp()))
        check(`MCP ${label}: -32602 bad_arguments in the parser's words with a call that works and the fix line, never a result`, r.status === 200 && r.j?.error?.code === -32602 && r.j?.error?.data?.code === 'bad_arguments' && words.test(r.j?.error?.message || '') && /Arguments that work: \{/.test(r.j?.error?.message || '') && String(r.j?.error?.message).endsWith(FIX_OF[name]) && !r.j?.result, r.t.slice(0, 300))
      }
      const ip = newIp()
      await useMinute(ip)
      const before = state.purchases
      const held = []
      for (const [, name, args] of CASES) held.push((await mcp(args, name, H(ip, PAY))).j?.error?.code)
      check('MCP, past the free minute with a payment: each refused before the payment is taken, no pass bought', held.every((c) => c === -32602) && state.purchases === before && !passes.has(ip), held.join(',') + ' purchases ' + (state.purchases - before))
      const ok = await mcp({ chain: 'base', token: A, usd: 25 }, 'check_before_buy', H(ip, PAY))
      check('...while a well-formed call with the payment buys the pass and reaches the tool', state.purchases === before + 1 && passes.has(ip) && ok.j?.error?.code !== -32602, `purchases ${state.purchases - before} ${ok.t.slice(0, 160)}`)
      const fine = await mcp({ chain: 'base', token: A, usd: 25.5, policy: { max_reference_age_s: 3600 } }, 'check_before_buy', H(newIp()))
      check('...and a call the parser takes (two decimals, a whole number) is not refused by this check', !(fine.j?.error?.code === -32602), fine.t.slice(0, 200))
    }
  } finally {
    await app.stop()
  }

  console.log('MCP precheck on a server that signs: signed and nonce are the server\'s own, not the parser\'s')
  {
    const signing = createMcpHttp({ maxHours: 72, signed: { verifyAll: async () => [], check: async () => ({}) } })
    const msg = (args) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_before_buy', arguments: args } })
    const plain = signing.precheck(msg({ chain: 'base', token: A, usd: 25, signed: true, nonce: '0x' + '1f'.repeat(32) }))
    check('check_before_buy with signed and a nonce, signing on: not refused by the parser check', plain === null, JSON.stringify(plain).slice(0, 200))
    const bad = signing.precheck(msg({ chain: 'base', token: A, usd: 25.125, signed: true }))
    check('...and with usd of three decimals beside them: still refused in the parser\'s words', bad?.json?.error?.code === -32602 && /usd takes at most 2 decimals/.test(bad.json.error.message), JSON.stringify(bad).slice(0, 200))
  }
} catch (e) {
  check('the run', false, e && e.stack)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
