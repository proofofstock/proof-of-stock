// @ts-check
// apps/pass-under-free.test.mjs: a pass is never sold where it buys nothing (coordinator review of #707, 23.12).
//
// The owner may raise the free minute for a while (stocks-web.mjs freeRateOf, up to 600), which can reach the pass's own
// rate. Then a caller past its free minute would be shown the pass's 402, pay, and be refused again by the same limit:
// paid for nothing. While the pass rate is not above the free minute, the limit answers 429 with no offer and takes no
// payment, and a live pass is never measured below the free minute. Below the pass rate, the 402 is offered as before.
//
// The free rate is read when stocks-web.mjs loads, so each case runs in a child process with its own environment.
//
// GET /api/pass is held to the same rule: it sells a pass only where the pass lifts the limit.
//
// Run: node apps/pass-under-free.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const PASS_RATE = 600
const UNTIL = '2099-01-01T00:00:00Z'
// 1 unit, and answered: a refused call takes no payment and gives a live pass its units back (apps/answer-first.mjs).
const ONE = '/api/status'

if (process.env.PASS_UNDER_FREE_CASE) {
  // The child: a server with the raise as the environment gives it, and a fake payment module that counts purchases.
  const { createStocksWeb, freeRateOf } = await import('./stocks-web.mjs')
  const free = freeRateOf().perMinute
  let bought = 0
  const rate = Number(process.env.PASS_UNDER_FREE_RATE || PASS_RATE), live = process.env.PASS_UNDER_FREE_LIVE === '1'
  /** @type {any} */
  const fakeX402 = () => ({ enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: rate, description: 'a pass',
    pausedUntil: () => 0, passActive: () => live, passRateOf: () => (live ? rate : null), settleQueue: () => 0,
    accepts: () => ({ x402Version: 1, accepts: [], error: 'the free minute is used up' }),
    purchase: async () => { bought++; return { ok: false, status: 402, error: 'refused by the fake' } } })
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pass-under-free-'))
  const app = createStocksWeb(/** @type {any} */ ({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') },
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: fakeX402 }))
  const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
  const url = `http://127.0.0.1:${port}/stocks${ONE}`
  try {
    let served = 0
    for (let i = 0; i < free; i++) { const r = await fetch(url); await r.arrayBuffer(); if (r.status === 200) served++ }
    const bare = await fetch(url)
    const bareBody = await bare.text()
    const paid = await fetch(url, { headers: { 'x-payment': Buffer.from(JSON.stringify({ x402Version: 1, scheme: 'exact', network: 'base', payload: {} })).toString('base64') } })
    await paid.arrayBuffer()
    // GET /api/pass, the pass on its own (no unit charged): offered and bought only where it lifts the limit.
    const boughtAtLimit = bought, passUrl = `http://127.0.0.1:${port}/stocks/api/pass`
    const passBare = await fetch(passUrl), passBareBody = await passBare.text()
    const passPaid = await fetch(passUrl, { headers: { 'x-payment': Buffer.from(JSON.stringify({ x402Version: 1, scheme: 'exact', network: 'base', payload: {} })).toString('base64') } })
    await passPaid.arrayBuffer()
    // What the site says about a pass, as the free minute stands: /pricing, /openapi.json and /llms.txt.
    const base = `http://127.0.0.1:${port}/stocks`
    const pricing = await (await fetch(base + '/pricing')).text()
    const openapi = await (await fetch(base + '/openapi.json')).json()
    const llms = await (await fetch(base + '/llms.txt')).text()
    const says = { pricingPass: /data-pass-rate=|Past that, a pass/.test(pricing), openapiPass: '/api/pass' in openapi.paths, guidance402: /answer 402/.test(openapi.info['x-guidance']), describesLift: /a pass lifts that/.test(openapi.info.description), llmsPass: /buy one up front at|past it, paid per call/.test(llms),
      pricingOff: /Passes are not sold on this server/.test(pricing), pricingRaise: /No pass is sold for its rate right now/.test(pricing) && /History and batch checks of more than \d+ addresses still come with a pass/.test(pricing),
      pricingHistory: /id="pass"[^]*History: one token/.test(pricing) && /History &amp; batches/.test(pricing) }
    console.log(JSON.stringify({ free, served, bare: bare.status, offer: bare.headers.get('payment-required') != null || /x402Version/.test(bareBody), paid: paid.status, bought: boughtAtLimit,
      passBare: passBare.status, passOffer: passBare.headers.get('payment-required') != null || /x402Version/.test(passBareBody), passPaid: passPaid.status, passBought: bought - boughtAtLimit, ...says }))
  } finally {
    await app.stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
  process.exit(0)
}

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
/** @param {string} perMinute @param {Record<string, string>} [more] @returns {{ free: number, served: number, bare: number, offer: boolean, paid: number, bought: number, passBare: number, passOffer: boolean, passPaid: number, passBought: number, pricingPass: boolean, openapiPass: boolean, guidance402: boolean, describesLift: boolean, llmsPass: boolean, pricingOff: boolean, pricingRaise: boolean, pricingHistory: boolean } | null} */
const run = (perMinute, more = {}) => {
  const env = { ...process.env, PASS_UNDER_FREE_CASE: '1', STP_FREE_PER_MINUTE: perMinute, STP_FREE_UNTIL: UNTIL, ...more }
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env, encoding: 'utf8', timeout: 120_000 })
  const line = String(r.stdout || '').trim().split('\n').pop() || ''
  try { return JSON.parse(line) } catch (_) { console.log(String(r.stderr || '').slice(-800)); return null }
}

console.log('a raise below the pass rate: the pass is offered as before')
{
  const r = run('120')
  check('past the raised free minute, the 402 with the pass offer', r && r.free === 120 && r.bare === 402 && r.offer, JSON.stringify(r))
  check('...and a payment sent goes to the purchase', r && r.bought === 1, JSON.stringify(r))
  check('GET /api/pass offers the pass, and a payment sent with it goes to the purchase', r && r.passBare === 402 && r.passOffer && r.passBought === 1, JSON.stringify(r))
  check('/pricing, /openapi.json and /llms.txt offer the pass and its 402', r && r.pricingPass && r.openapiPass && r.guidance402 && r.describesLift && r.llmsPass, JSON.stringify(r))
  check('/pricing is not in its raise state, and never says passes are off', r && !r.pricingRaise && !r.pricingOff, JSON.stringify(r))
}
console.log('a raise to the pass rate: no pass is sold where it buys nothing')
{
  const r = run(String(PASS_RATE))
  check('past the raised free minute, a plain 429 with no pass offer', r && r.free === PASS_RATE && r.bare === 429 && !r.offer, JSON.stringify(r))
  check('...and a payment sent is not taken: a 429, and no purchase', r && r.paid === 429 && r.bought === 0, JSON.stringify(r))
  check('GET /api/pass sells nothing either: a plain 429 with no offer, and a payment sent with it is not taken', r && r.passBare === 429 && !r.passOffer && r.passPaid === 429 && r.passBought === 0, JSON.stringify(r))
  check('/pricing shows no pass: no pass rate in the calculator, no pass past the free minute', r && !r.pricingPass, JSON.stringify(r))
  check('...but never the passes-off words: no pass for its rate, History and big batches still come with one, the History card kept', r && !r.pricingOff && r.pricingRaise && r.pricingHistory, JSON.stringify(r))
  check('/openapi.json lists no /api/pass, promises no 402 and no lift', r && !r.openapiPass && !r.guidance402 && !r.describesLift, JSON.stringify(r))
  check('/llms.txt names no pass to buy and no paid call past the minute', r && !r.llmsPass, JSON.stringify(r))
}
console.log('a live pass under a raised free minute')
{
  const r = run(String(PASS_RATE), { PASS_UNDER_FREE_RATE: '300', PASS_UNDER_FREE_LIVE: '1' })
  check('a live pass is measured at the free minute when that is higher: every call of the raised minute is served', r && r.free === PASS_RATE && r.served === PASS_RATE, JSON.stringify(r))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
