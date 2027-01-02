// apps/key-opens-pass.test.mjs: a key opens what a pass opens (owner, 22.12: option 1). Before, passGate
// saw only the address's pass, so a 30-day key bought for 50 USDC got the pass's 402 on the big batch and on History.
// Synthetic rows only: no reading of the real archive is in this file.
//
// What must hold:
//   - a key that opens (a 30-day key's session, or a partner key the owner issued with --opens-pass) gets a batch of up
//     to PAID_VERIFY_BATCH and History with no pass and no payment, and its units are charged to the key's own minute,
//     never to the address's free minute;
//   - a partner key issued without --opens-pass opens nothing new: the pass's 402, and a pass bought then serves it;
//   - its History credits are SERIES_CREDITS_PER_PASS every KEY_SERIES_WINDOW_MIN minutes: past them a 429 with
//     Retry-After, never a 402, and the next window has them again;
//   - with no key and no pass, both stay the pass's 402; a key sent and refused (revoked, expired, unknown, a 30-day key
//     without its session, an ended session) is its own 401 or 403 before any 402, and nothing is bought even when the
//     request carries a payment (coordinator review of #713, 22.12: a pass sold there could never be used);
//   - the sentence every surface uses (KEY_OPENS_PASS) is on each of them, and its figures are the constants.
//
// Run: node apps/key-opens-pass.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { newKey, writeKeysFile, opensPass, SOLD_KEY_DAYS, SOLD_UNITS_PER_MINUTE } from './partner-keys.mjs'
import { run as keyCli } from '../scripts/stocks/partner-key.mjs'
import { MAX_VERIFY_BATCH } from './stocks-mcp-http.mjs'
import { SERIES_CREDITS_PER_PASS, SERIES_UNITS, SERIES_OLD_FACTOR } from './stocks-series.mjs'
import { PAID_VERIFY_BATCH, KEY_SERIES_WINDOW_MIN, KEY_SERIES_WINDOW_MS, keySeriesUntil, KEY_OPENS_PASS, KEY_SERIES_SPENT } from './key-opens.mjs'
import { openApiOf } from './x402-discovery.mjs'
import { personalDigest, payerHashOf } from './stocks-key-session.mjs'
import { signDigest } from '../evm/core/stocks/eip712.mjs'
import { addressOfKey } from '../evm/core/stocks/evm-tx.mjs'
import { main as dailyMain } from '../scripts/stocks/peg-daily.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')

// The clock starts on a window's edge, so the windows below are whole.
const NOW = keySeriesUntil(Date.parse('2026-11-20T12:00:00Z'))
let clock = NOW
const A = '0x' + 'aa'.repeat(20)
const TOKEN = '0x' + 'ab'.repeat(20)

// Five days of readings of one token, summarized as the daily job does.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'key-opens-'))
try {
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const row = (at, premium = 0.01) => ({ run_id: at, observed_at: at, token_address: TOKEN, symbol: 'TSTc', reference: { age_s: 60 }, pools: { eligible: 2, top: [{ liquidity_usd: 50000, quote_symbol: 'USDC' }] }, premium, premium_refused: null })
for (const d of ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14']) {
  fs.writeFileSync(path.join(roots.base, 'stock-peg', `stock-peg-${d}.jsonl`), [row(`${d}T10:00:00Z`), row(`${d}T10:15:00Z`, 0.02)].map((x) => JSON.stringify(x)).join('\n') + '\n')
}
await dailyMain(['--chain=base', `--root=${roots.base}`, '--max-days=5'], { now: Date.parse('2026-11-20T12:00:00Z'), print: () => {} })

const fetchImpl = async (url) => {
  if (String(url).startsWith(COINBASE_URL)) return { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-19T21:00:00Z', total_supply: '5' }] }) }
  return { ok: false, status: 503, json: async () => ({}) }
}
// A payment module stand-in: a pass is bought by any request that carries X-PAYMENT, for 10 minutes; purchases counted.
const fakeX402 = () => {
  const passes = new Map(), state = { purchases: 0 }
  const mod = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: (k) => clock < (passes.get(k) || 0), passRateOf: () => 600,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    purchase: async (header, k) => { state.purchases++; passes.set(k, clock + 600e3); return { ok: true, header: 'r' } },
  })
  return { mod, state }
}

// The owner's keys: two issued to open what a pass opens (one at the default rate, one slow, to see its units charged),
// one plain partner key (no opt-in: the free keys given to integrators), one revoked, one expired.
const ownerDir = path.join(tmp, 'owner'), soldDir = path.join(tmp, 'sold')
const owner = newKey({ name: 'Partner', now: NOW, opensPass: true })
const slow = newKey({ name: 'Slow partner', unitsPerMinute: 20, now: NOW, opensPass: true })
const plain = newKey({ name: 'Integrator', now: NOW })
const revoked = newKey({ name: 'Revoked', now: NOW, opensPass: true })
const expired = newKey({ name: 'Expired', now: NOW - 40 * 86400e3, expiresAt: new Date(NOW - 86400e3).toISOString(), opensPass: true })
writeKeysFile(ownerDir, { keys: [owner.record, slow.record, plain.record, { ...revoked.record, revoked_at: new Date(NOW - 3600e3).toISOString() }, expired.record] })
// A 30-day key sold here, bound to the wallet that paid: it opens nothing alone, only through a session.
const SK = Buffer.alloc(32, 0x11), PAYER = addressOfKey(SK)
const sold = newKey({ name: '30-day key', expiresAt: new Date(NOW + SOLD_KEY_DAYS * 86400e3).toISOString(), now: NOW, source: 'x402', unitsPerMinute: SOLD_UNITS_PER_MINUTE })
const salt = 'aa'.repeat(16)
writeKeysFile(soldDir, { keys: [{ ...sold.record, webhooks_max: 0, payer_salt: salt, payer_hash: payerHashOf(salt, PAYER) }] })

const serve = async (x402Module, fn) => {
  const app = createStocksWeb({ listLocks: false, roots, now: () => clock, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, signals: { dir: soldDir, keysDir: ownerDir, key30KeysDir: soldDir } })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await fn(`http://127.0.0.1:${port}/stocks`) } finally { await app.stop() }
}
// Each caller its own address (the loopback proxy's X-Real-IP), so no free minute is shared between the cases.
let ipN = 0
const ip = () => ({ 'x-real-ip': `198.18.${Math.floor(++ipN / 250)}.${ipN % 250 + 1}` })
const addrs = (n) => Array.from({ length: n }, (_, i) => '0x' + (i + 1).toString(16).padStart(40, '0'))
const BIG = addrs(PAID_VERIFY_BATCH).join(',')
const batch = (o, h = {}) => fetch(`${o}/api/verify?chain=base&addresses=${BIG}`, { headers: { ...ip(), ...h } })
const SERIES = (o) => `${o}/api/history/series?chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-11`
const series = (o, h = {}) => fetch(SERIES(o), { headers: { ...ip(), ...h } })
const K = (k) => ({ 'x-pos-key': k })

console.log('the figures')
{
  check('the paid batch is 150 and the key window the length of a pass (10 minutes)', PAID_VERIFY_BATCH === 150 && KEY_SERIES_WINDOW_MIN === 10 && KEY_SERIES_WINDOW_MS === 600e3)
  check('a window ends on the clock, after the moment it holds', keySeriesUntil(NOW) === NOW + KEY_SERIES_WINDOW_MS && keySeriesUntil(NOW + KEY_SERIES_WINDOW_MS - 1) === NOW + KEY_SERIES_WINDOW_MS)
  check('the sentence says the constants', KEY_OPENS_PASS.includes(`${SOLD_UNITS_PER_MINUTE} units a minute`) && KEY_OPENS_PASS.includes(`up to ${PAID_VERIFY_BATCH} addresses`) && KEY_OPENS_PASS.includes(`${SERIES_CREDITS_PER_PASS} token-days every ${KEY_SERIES_WINDOW_MIN} minutes`), KEY_OPENS_PASS)
  check('...and never a price, nor the banned word', !/USDC|\$|checker/i.test(KEY_OPENS_PASS))
  check('...it says a 30-day key opens through its wallet-signed session, and the rate as the key\'s own', /session the wallet that paid for it signs \(POST \/api\/key30\/session\)/.test(KEY_OPENS_PASS) && KEY_OPENS_PASS.includes(`the key's own ${SOLD_UNITS_PER_MINUTE} units a minute`), KEY_OPENS_PASS)
  // The fake payment module below runs passes at the key's rate, as the configured module does on the host; the server
  // logs an ALERT when they differ (stocks-web.mjs), since the sentence does not equate them.
  const webSrc = read('./stocks-web.mjs')
  // Four hand-offs: the batch's limit, the batch's early refusal that the gate must answer (refuseEarly), History's
  // malformed query that the gate must answer (refuseSeries), History's limit.
  check('the batch and History resolve the key once and hand it to limitGate', (webSrc.match(/keyRead: sentKey/g) || []).length === 4 && /const pk = keyRead !== undefined \? keyRead : signals\.keys\.fromRequest\(req\)/.test(webSrc))
  // Reached only by two requests of one key at once whose answers are built side by side: a test server answers them
  // one by one, so the branch is pinned by its source.
  check('a key window running out mid-answer has its own words, never a pass\'s', /if \(!seriesBudget\.take\(key, until\(\), q\.cost\)\) return opener\s*\?\s*send\(res, 429, \{ error: KEY_SERIES_SPENT/.test(read('./stocks-web.mjs')) && !/pass/i.test(KEY_SERIES_SPENT), KEY_SERIES_SPENT)
}

console.log('the opt-in: who opens what a pass opens')
{
  check('a sold 30-day key always does', newKey({ name: 's', source: 'x402', now: NOW }).record.opens_pass === true && opensPass({ source: 'x402' }) === true)
  check('an owner\'s partner key does not by default', newKey({ name: 'p', now: NOW }).record.opens_pass === false && opensPass({ source: 'owner' }) === false && opensPass({}) === false)
  check('...only when the owner sets it, as true and nothing else', opensPass({ source: 'owner', opens_pass: true }) === true && opensPass({ source: 'owner', opens_pass: 'true' }) === false && opensPass({ source: 'owner', opens_pass: 1 }) === false)
  const cliDir = path.join(tmp, 'cli')
  const a = keyCli(['issue', '--name', 'Integrator'], { env: { STP_PARTNER_KEYS_DIR: cliDir }, now: NOW })
  const b = keyCli(['issue', '--name', 'Paid partner', '--opens-pass'], { env: { STP_PARTNER_KEYS_DIR: cliDir }, now: NOW })
  const recs = JSON.parse(fs.readFileSync(path.join(cliDir, 'partner-keys.json'), 'utf8')).keys
  check('the CLI: issue without the flag writes opens_pass false; with --opens-pass, true, and says so', a.code === 0 && b.code === 0 && recs.find((r) => r.name === 'Integrator')?.opens_pass === false && recs.find((r) => r.name === 'Paid partner')?.opens_pass === true && /opens what a pass opens/.test(b.out) && !/opens what a pass opens/.test(a.out), JSON.stringify(recs.map((r) => [r.name, r.opens_pass])))
  const l = keyCli(['list'], { env: { STP_PARTNER_KEYS_DIR: cliDir }, now: NOW })
  check('...and list marks it', /opens pass {2}Paid partner/.test(l.out) && !/opens pass {2}Integrator/.test(l.out), l.out)
}

console.log('a key opens the big batch and History, with no pass and no payment')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const b = await batch(o, K(owner.key))
    const bj = await b.json()
    check(`a partner key: a batch of ${PAID_VERIFY_BATCH} answers 200, one verdict each`, b.status === 200 && bj.results?.length === PAID_VERIFY_BATCH, `${b.status} ${JSON.stringify(bj).slice(0, 160)}`)
    const s = await series(o, K(owner.key))
    const sj = await s.json()
    check('a partner key: History answers 200 with its credits', s.status === 200 && sj.credits?.per_pass === SERIES_CREDITS_PER_PASS && sj.credits?.left === SERIES_CREDITS_PER_PASS - sj.credits?.cost, `${s.status} ${JSON.stringify(sj).slice(0, 200)}`)
    check('...and nothing was bought for either', f.state.purchases === 0, String(f.state.purchases))
    const over = await fetch(`${o}/api/verify?chain=base&addresses=${addrs(PAID_VERIFY_BATCH + 1).join(',')}`, { headers: { ...ip(), ...K(owner.key) } })
    check(`...a key does not lift the ceiling: ${PAID_VERIFY_BATCH + 1} is a 400`, over.status === 400 && f.state.purchases === 0, String(over.status))
  })
}

console.log('the units are charged to the key\'s own minute')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const units = Math.ceil(PAID_VERIFY_BATCH / 10)
    const first = await batch(o, K(slow.key))
    const second = await batch(o, K(slow.key))
    const sj = await second.json()
    check(`a key at 20 units a minute: one batch of ${PAID_VERIFY_BATCH} (${units} units) answers, the next is the key's 429`, first.status === 200 && second.status === 429 && /this key allows 20 units a minute/.test(sj.error), `${first.status} ${second.status} ${JSON.stringify(sj)}`)
    check('...never a 402, nothing bought', f.state.purchases === 0)
    clock += 61e3
    const h1 = await series(o, K(slow.key)), h2 = await series(o, K(slow.key)), h3 = await series(o, K(slow.key))
    check(`History takes ${SERIES_UNITS} units of the key's minute: two answer, the third is the key's 429`, h1.status === 200 && h2.status === 200 && h3.status === 429 && /this key allows 20 units/.test((await h3.json()).error), `${h1.status} ${h2.status} ${h3.status}`)
    clock = NOW
  })
}

console.log('a key\'s History credits come per window, and run out with a 429, never a 402')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const cost = 2 * SERIES_OLD_FACTOR // two days older than the recent week
    const n = Math.floor(SERIES_CREDITS_PER_PASS / cost)
    const ok = []
    for (let i = 0; i < n; i++) ok.push((await series(o, K(owner.key))).status)
    const spent = await series(o, K(owner.key))
    const spj = await spent.json()
    check(`${n} requests of ${cost} credits answer; the next is a 429 with Retry-After to the window's end`, ok.every((s) => s === 200) && spent.status === 429 && spj.code === 'rate_limited' && Number(spent.headers.get('retry-after')) === KEY_SERIES_WINDOW_MS / 1000 && /History credits/.test(spj.error), `${ok} ${spent.status} ${JSON.stringify(spj)} ${spent.headers.get('retry-after')}`)
    check('...and nothing is bought, nor offered', f.state.purchases === 0 && !spent.headers.get('payment-required'))
    clock = NOW + KEY_SERIES_WINDOW_MS
    const next = await series(o, K(owner.key))
    check('the next window has the credits again', next.status === 200 && (await next.json()).credits?.left === SERIES_CREDITS_PER_PASS - cost)
    clock = NOW
  })
}

console.log('with no key and no pass, both stay the pass\'s 402')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const b = await batch(o), s = await series(o)
    check('no key: the big batch is the pass\'s 402 and History the pass\'s 402', b.status === 402 && s.status === 402 && !('results' in await b.json()), `${b.status} ${s.status}`)
    check('...and nothing was bought', f.state.purchases === 0)
  })
}

console.log('a key sent and refused: its own 401 or 403 before any 402, and nothing bought, even with a payment')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const cases = [['a revoked key', K(revoked.key), 401, null], ['an expired key', K(expired.key), 401, null], ['a 30-day key without its session', K(sold.key), 401, 'session_required'], ['a key this server does not hold', K('pos_pk_00000000_' + 'a'.repeat(43)), 401, null], ['a session this server never gave', K('pos_ps_' + 'a'.repeat(60)), 401, null]]
    for (const [name, h, status, ks] of cases) {
      for (const pay of [{}, { 'x-payment': 'p' }]) {
        const b = await batch(o, { ...h, ...pay }), s = await series(o, { ...h, ...pay })
        const bj = await b.json(), sj = await s.json()
        const said = (j) => typeof j.error === 'string' && j.error.length > 0 && (ks == null || j.key_status === ks)
        check(`${name}${pay['x-payment'] ? ', with a payment' : ''}: the big batch and History are ${status}, with the reason${ks ? ` and key_status ${ks}` : ''}, never a 402`, b.status === status && s.status === status && said(bj) && said(sj) && !b.headers.get('payment-required') && !s.headers.get('payment-required'), `${b.status} ${s.status} ${JSON.stringify(bj)} ${JSON.stringify(sj)}`)
      }
    }
    check('...and nothing was bought, by any of them', f.state.purchases === 0, String(f.state.purchases))
    // /api/pass, the route made to be bought (coordinator review of #713, round 3): the same trap, the same answer.
    for (const [name, h, status] of cases) {
      for (const pay of [{}, { 'x-payment': 'p' }]) {
        const r = await fetch(`${o}/api/pass`, { headers: { ...ip(), ...h, ...pay } })
        check(`/api/pass, ${name}${pay['x-payment'] ? ', with a payment' : ''}: ${status}, never a 402 or a pass`, r.status === status && !r.headers.get('payment-required'), String(r.status))
      }
    }
    check('...and /api/pass sold nothing to any of them', f.state.purchases === 0, String(f.state.purchases))
    const plainPass = await fetch(`${o}/api/pass`, { headers: { ...ip(), ...K(plain.key), 'x-payment': 'p' } })
    check('...while a valid key, or none, still buys a pass there', plainPass.status === 200 && f.state.purchases === 1, `${plainPass.status} ${f.state.purchases}`)
    const free = await fetch(`${o}/api/verify?chain=base&addresses=${addrs(MAX_VERIFY_BATCH).join(',')}`, { headers: ip() })
    check(`the free batch of ${MAX_VERIFY_BATCH} is untouched`, free.status === 200)
  })
}

console.log('a 30-day key opens them through its session')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const S = `${o}/api/key30/session`
    const c = await (await fetch(S, { method: 'POST', headers: K(sold.key) })).json()
    const r = await fetch(S, { method: 'POST', headers: { ...K(sold.key), 'content-type': 'application/json' }, body: JSON.stringify({ nonce: c.nonce, signature: signDigest(personalDigest(c.message), SK) }) })
    const session = (await r.json()).session
    check('the paying wallet starts a session', r.status === 200 && /^pos_ps_/.test(session || ''), String(r.status))
    const b = await batch(o, K(session)), s = await series(o, K(session))
    check(`with the session: a batch of ${PAID_VERIFY_BATCH} and History answer 200, nothing bought`, b.status === 200 && s.status === 200 && f.state.purchases === 0, `${b.status} ${s.status}`)
    clock = NOW + 3 * 3600e3
    const late = await batch(o, { ...K(session), 'x-payment': 'p' }), lateS = await series(o, { ...K(session), 'x-payment': 'p' })
    check('an ended session: its 401 on both, never a 402, and nothing bought though it paid', late.status === 401 && lateS.status === 401 && f.state.purchases === 0, `${late.status} ${lateS.status} ${f.state.purchases}`)
    clock = NOW
  })
}

console.log('a partner key without the opt-in opens nothing new')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const h = ip()
    const b = await fetch(`${o}/api/verify?chain=base&addresses=${BIG}`, { headers: { ...h, ...K(plain.key) } }), s = await fetch(SERIES(o), { headers: { ...h, ...K(plain.key) } })
    check('the big batch and History are the pass\'s 402, as before the key could open them', b.status === 402 && s.status === 402 && f.state.purchases === 0, `${b.status} ${s.status}`)
    const buy = await fetch(`${o}/api/verify?chain=base&addresses=${BIG}`, { headers: { ...h, ...K(plain.key), 'x-payment': 'p' } })
    check('...and a pass bought with it serves the batch: the money buys a pass that works', buy.status === 200 && f.state.purchases === 1, `${buy.status} ${f.state.purchases}`)
  })
}

console.log('a keyed batch leaves the address\'s free minute untouched')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const h = ip()
    const units = Math.ceil(PAID_VERIFY_BATCH / 10)
    const n = Math.ceil(61 / units)
    const keyed = []
    for (let i = 0; i < n; i++) keyed.push((await fetch(`${o}/api/verify?chain=base&addresses=${BIG}`, { headers: { ...h, ...K(owner.key) } })).status)
    const free = await fetch(`${o}/api/verify?chain=base&addresses=${addrs(MAX_VERIFY_BATCH).join(',')}`, { headers: h })
    check(`${n} keyed batches (${n * units} units, past the free 60) from one address, then its free batch still answers`, keyed.every((x) => x === 200) && free.status === 200 && f.state.purchases === 0, `${keyed} ${free.status}`)
  })
}

console.log('the IP pass is as before')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const h = ip()
    const buy = await fetch(`${o}/api/verify?chain=base&addresses=${BIG}`, { headers: { ...h, 'x-payment': 'p' } })
    const again = await fetch(SERIES(o), { headers: h })
    check('a pass bought on the batch serves it and then History from the same address', buy.status === 200 && again.status === 200 && f.state.purchases === 1, `${buy.status} ${again.status} ${f.state.purchases}`)
  })
}

console.log('every surface says what a key opens')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const llms = await (await fetch(`${o}/llms.txt`)).text()
    check('llms.txt', llms.includes(KEY_OPENS_PASS))
  })
  const api = openApiOf({ origin: 'https://example.test', priceUsd: 0.01, passMinutes: 10, passRate: 600, freeRate: 60, version: '0' })
  check('/openapi.json: the description, the batch parameter and History', api.info.description.includes(KEY_OPENS_PASS) && api.paths['/verify'].get.parameters.some((p) => p.name === 'addresses' && p.description.includes(`up to ${PAID_VERIFY_BATCH} with a pass or a key that opens what a pass opens`)) && api.paths['/api/history/series'].get.description.includes(`${SERIES_CREDITS_PER_PASS} credits every ${KEY_SERIES_WINDOW_MIN} minutes`))
  const web = read('./stocks-web.mjs')
  check('the key30 402 body carries it (opens)', /bodyMore: \{ opens: KEY_OPENS_PASS, how_to_use: KEY30_HOW_TO_USE \}/.test(web))
  const page = read('./stocks-impostors-page.mjs')
  check('the /impostors key card carries it', /<p class="ir-key-opens">\$\{esc\(KEY_OPENS_PASS\)\}<\/p>/.test(page))
  const doc = read('../docs/reference/http-api.md')
  check('the HTTP reference carries it, and the batch row names the key', doc.includes(KEY_OPENS_PASS) && doc.includes('51 to 150 with a [paid pass](#paid-passes) or a key in `X-POS-Key`'))
  check('...and says a key sent and refused is its own 401 or 403, before any 402', /answered with its own `401` or `403`, the reason and `key_status`, before any 402/.test(doc) && !/answered as if it\s+carried no key/.test(doc))
}
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
