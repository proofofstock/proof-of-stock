// @ts-check
// apps/free-minute-wait.test.mjs: the 402 of a used-up free minute says how long to wait without paying, and that wait
// is true: a second sooner the same call is refused again, at it the call goes through. A server with a clock of our
// own and a stand-in for the payment module; every count below is made up.
//
// Run: node apps/free-minute-wait.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { secondsUntilRoom } from './free-minute-wait.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

console.log('the seconds')
{
  /** @param {Record<number, number>} at @param {number} nowMs @param {number} units */
  const wait = (at, nowMs, units) => secondsUntilRoom({ unitsAt: (t) => at[t] || 0, sec: Math.floor(nowMs / 1000), nowMs, units, cap: 60, windowS: 60 })
  check('a full minute used in one second: the rest of that second\'s minute', wait({ 1000: 60 }, 1010e3, 1) === 50, String(wait({ 1000: 60 }, 1010e3, 1)))
  check('...a part of a second is rounded up, never early', wait({ 1000: 60 }, 1010.4e3, 1) === 50 && wait({ 1000: 60 }, 1059.9e3, 1) === 1)
  check('the oldest units leave first: only as long as this call needs', wait({ 1000: 5, 1030: 55 }, 1040e3, 5) === 20 && wait({ 1000: 5, 1030: 55 }, 1040e3, 6) === 50)
  check('a call that costs more than the whole minute: null, no wait helps', wait({ 1000: 60 }, 1010e3, 61) === null)
  check('room already: a second, never 0', wait({}, 1010e3, 1) === 1)
}

console.log('on the wire')
{
  let clock = Date.parse('2026-12-01T15:00:00.000Z')
  /** @type {any} */
  const x402Module = () => ({ enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass',
    pausedUntil: () => 0, passActive: () => false, passRateOf: () => null, settleQueue: () => 0,
    accepts: () => ({ x402Version: 1, accepts: [], error: 'the free minute is used up' }), purchase: async () => ({ ok: false, status: 402, error: 'refused by the stand-in' }) })
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'free-minute-wait-'))
  const app = createStocksWeb(/** @type {any} */ ({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, now: () => clock,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module }))
  const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
  const base = `http://127.0.0.1:${port}/stocks`
  /** @param {string} ip */
  const get = async (ip) => { const r = await fetch(base + '/api/status', { headers: { 'x-real-ip': ip } }); await r.arrayBuffer(); return r }
  /** @param {string} ip @param {number} n */
  const use = async (ip, n) => { for (let i = 0; i < n; i++) await get(ip) }
  /** @param {string} ip */
  const mcp = async (ip) => { const r = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': ip }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_before_buy', arguments: { chain: 'base', token: '0x' + 'a1'.repeat(20), usd: 25 } } }) }); await r.arrayBuffer(); return r }
  /** @param {Response} r */
  const after = (r) => r.headers.get('retry-after')
  try {
    const A = '198.51.100.21', t0 = clock
    await use(A, 60)
    clock = t0 + 12_000
    const no = await get(A)
    check('past the free minute: 402 with Retry-After, the seconds until the oldest units leave', no.status === 402 && after(no) === '48', `${no.status} ${after(no)}`)
    check('...a browser may read it, beside the payment headers', /(^|, )retry-after(,|$)/.test(no.headers.get('access-control-expose-headers') || '') && /payment-required/.test(no.headers.get('access-control-expose-headers') || ''), String(no.headers.get('access-control-expose-headers')))
    clock = t0 + 59_000
    const early = await get(A)
    check('a second sooner: refused still, one second to go', early.status === 402 && after(early) === '1', `${early.status} ${after(early)}`)
    clock = t0 + 60_000
    check('at the time it named: served', (await get(A)).status === 200)
    // An MCP call is counted once for itself and again for its further units: its first unit is spent when the rest is
    // refused, and a retry costs both, so the wait covers the whole call.
    const B = '198.51.100.22', t1 = clock
    await use(B, 5); clock = t1 + 10_000; await use(B, 50); clock = t1 + 20_000
    const m = await mcp(B)
    check('over MCP the wait is the whole call\'s, not only the part refused', m.status === 402 && after(m) === '50', `${m.status} ${after(m)}`)
    clock = t1 + 70_000
    check('...and at it the call goes through', (await mcp(B)).status !== 402)
  } finally {
    await app.stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
