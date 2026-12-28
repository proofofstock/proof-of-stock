// @ts-check
// apps/verify-person.test.mjs: a person who opens /verify in a browser with nothing to check is sent to the home page's
// check box; every program gets the answer it got before. The redirect takes nothing off the free minute and writes no
// use row.
//
// Run: node apps/verify-person.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { createStocksWeb, FREE_PER_MINUTE } from './stocks-web.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const tmp = tempDir('verify-person-')
const NOW = Date.parse('2026-11-08T14:00:00Z')
const statsDir = path.join(tmp, 'analytics')
// The server's inferred option types leave some options out (glama), so the object is handed over as it is.
const app = createStocksWeb(/** @type {any} */ ({
  listLocks: false, listingHold: { enabled: false }, roots: { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') },
  now: () => NOW, log: () => {}, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, analytics: { dir: statsDir },
  signals: { dir: path.join(tmp, 'keys') }, coIssuers: { readers: {} },
  fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 404, json: async () => ({}) })),
}))
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))

/** fetch would add its own Accept, so the requests are made bare. @param {string} p @param {Record<string, string>} [headers] @param {string} [method] */
const get = (p, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path: '/stocks' + p, method, headers }, (res) => {
    let t = ''
    res.on('data', (c) => { t += c })
    res.on('end', () => resolve({ status: res.statusCode, h: res.headers, t }))
  })
  r.on('error', reject); r.end()
})
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
let n = 0
const ip = () => `198.18.9.${++n}`
const rows = () => { try { return fs.readdirSync(statsDir).map((f) => fs.readFileSync(path.join(statsDir, f), 'utf8')).join('') } catch (_) { return '' } }
const settle = () => new Promise((resolve) => setTimeout(resolve, 100))

try {
  console.log('a person')
  const who = { 'x-real-ip': ip(), accept: BROWSER, 'user-agent': 'some-tool/1.0' }
  const a = /** @type {any} */ (await get('/verify', who))
  check('a browser with no parameter is sent to the home page\'s check box, 302 and never stored', a.status === 302 && a.h.location === 'https://proofofstock.com/#terminal' && a.h['cache-control'] === 'no-store' && a.h.vary === 'Accept' && a.t === '', a.status + ' ' + JSON.stringify(a.h))
  const head = /** @type {any} */ (await get('/verify', who, 'HEAD'))
  check('...and a HEAD the same', head.status === 302 && head.h.location === a.h.location)
  for (let i = 0; i < FREE_PER_MINUTE + 5; i++) await get('/verify', who)
  const after = /** @type {any} */ (await get('/verify', { 'x-real-ip': who['x-real-ip'] }))
  check('...which takes nothing off the free minute', after.status === 400, String(after.status))
  await settle()
  check('...and writes no use row for the redirects', !rows().includes('"route":"verify"'), rows().slice(0, 300))

  for (const [label, p] of [['a lone "?"', '/verify?'], ['"?&", which names no parameter', '/verify?&']]) {
    const r = /** @type {any} */ (await get(p, { 'x-real-ip': ip(), accept: BROWSER }))
    check(`${label} is the bare address too`, r.status === 302 && r.h.location === a.h.location, String(r.status))
  }

  console.log('a program')
  for (const [label, p, headers] of /** @type {[string, string, Record<string, string>][]} */ ([
    ['no Accept', '/verify', {}], ['Accept: */*', '/verify', { accept: '*/*' }], ['Accept: application/json', '/verify', { accept: 'application/json' }],
    ['a browser on /api/verify', '/api/verify', { accept: BROWSER }], ['a browser with a chain alone', '/verify?chain=base', { accept: BROWSER }],
    ['a browser with an empty address', '/verify?chain=base&address=', { accept: BROWSER }], ['a browser with an unknown parameter', '/verify?x=1', { accept: BROWSER }],
    ['a browser with one empty parameter', '/verify?address=', { accept: BROWSER }],
    ['JSON and HTML at the same weight', '/verify', { accept: 'application/json, text/html' }], ['HTML refused', '/verify', { accept: 'text/html;q=0' }],
    ['JSON preferred', '/verify', { accept: 'application/json;q=1.0, text/html;q=0.1' }], ['text/htmlx', '/verify', { accept: 'text/htmlx' }],
    ['a browser with an unknown chain', '/verify?chain=solana&address=0x12', { accept: BROWSER }],
  ])) {
    const r = /** @type {any} */ (await get(p, { 'x-real-ip': ip(), ...headers }))
    check(`${label}: the API's own 400, as JSON, with no redirect and no Vary`, r.status === 400 && /^application\/json/.test(r.h['content-type']) && !r.h.location && r.h.vary === undefined && typeof JSON.parse(r.t).error === 'string', r.status + ' ' + r.t.slice(0, 160))
  }
  // Each header alone, beside a browser's Accept: the answer is the one the same request gets with no Accept at all.
  for (const [name, value] of [['x-payment', 'e30='], ['payment-signature', 'e30='], ['x-pos-claim', 'x'], ['authorization', 'Bearer x'], ['x-pos-key', 'not-a-key']]) {
    const old = /** @type {any} */ (await get('/verify', { 'x-real-ip': ip(), [name]: value }))
    const r = /** @type {any} */ (await get('/verify', { 'x-real-ip': ip(), accept: BROWSER, [name]: value }))
    check(`a request with ${name} is a program's whatever it accepts`, !r.h.location && r.status === old.status && r.t === old.t && r.status >= 400, r.status + ' ' + old.status)
  }
} finally {
  await app.stop?.()
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
process.exit(0)
