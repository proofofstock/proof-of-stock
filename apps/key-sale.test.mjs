// apps/key-sale.test.mjs: the 30-day key on sale (owner, 17.12 and 18.12: "x402 + Buy button").
// The payment module is a stand-in here (the real one is a host file, evm/core/stocks/x402.mjs, with its own tests of
// the key30 offer: the exact 50 USDC, 49.99 and 50.01 refused, a replayed settlement, pending and restarts). What this
// file holds is the route's side:
//   - no key is sold unless the module names the key30 offer at exactly 50 USDC and the keys directory can be written;
//     the page then keeps "write to us", and /api/key30 is a 404;
//   - the 402 asks exactly 50 USDC, as x402 v2, in the body and in PAYMENT-REQUIRED;
//   - a confirmed settlement writes one key, shown once in the answer, stored as a hash with the payment's ref, never
//     logged; the same payment again is a 409 with no key; a pending or refused payment writes nothing;
//   - a key that could not be written is written by the same payment's retry, once;
//   - the page shows the price and the payee before any wallet opens, the Buy button, and hello@ as the help line.
//
// Run: node apps/key-sale.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { createStocksWeb } from './stocks-web.mjs'
import { KEY_RE, KEYS_FILE, readKeysFile, hashKey, newKey } from './partner-keys.mjs'
import { issueKey30, markKey30Delivered, keysFileReads, KEY30_PATH, KEY30_USE_LINE, KEY30_REISSUE_GAP_MS, key30Answer } from './stocks-key-sale.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BUY_JS = fs.readFileSync(path.join(HERE, 'stocks-web', 'buy-key.js'), 'utf8')
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-18T12:00:00Z')
const PAY_TO = '0xd68824b1386B5DF3c8503DEfEA9085EE23ab4B6F'
const REF = 'ab'.repeat(16)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'key-sale-'))
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })

// The module stand-in: the header names the outcome ("ok", "pending", "refused", "noref"); purchases counted.
const fakeX402 = ({ named = true, atomic = '50000000', net = { v1: 'base', v2: 'eip155:8453', chainId: 8453, testnet: false, usdc: USDC } } = {}) => {
  const state = { purchases: [], settledRefs: new Set() }
  const mod = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => null,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    ...(named ? {
      offers: { pass: { usd: 0.01, atomic: '10000' }, key30: { usd: Number(atomic) / 1e6, atomic }, case: { usd: 0.05, atomic: '50000' } },
      network: net,
      payTo: PAY_TO,
      offerAcceptsV2: (o, { resource, error }) => (o === 'key30' || o === 'pass' ? { x402Version: 2, error, resource: { url: resource }, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: o === 'pass' ? '10000' : atomic, asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: PAY_TO, maxTimeoutSeconds: 120, extra: { name: 'USD Coin', version: '2' } }] } : null),
    } : {}),
    purchase: async (header, k, offer) => {
      state.purchases.push({ header, offer })
      if (header === 'pending') return { ok: false, status: 402, pending: true, code: 'payment_unknown', error: 'the payment was broadcast and is not confirmed yet' }
      if (header === 'refused') return { ok: false, status: 402, error: 'the payment is not the amount this pass asked for' }
      if (header === 'noref') return { ok: true, header: 'r', headerV2: 'r2' }
      // A settlement that takes a while: the buyer may be gone by the time it answers.
      if (header === 'slow') { await new Promise((res) => setTimeout(res, 400)); return { ok: true, header: 'r', headerV2: 'r2', offer: offer && offer.name, ref: '5e'.repeat(16) } }
      // A pass settlement: ok and a ref, and not the key30 offer.
      if (header === 'passref') return { ok: true, header: 'r', headerV2: 'r2', ref: 'ef'.repeat(16) }
      const ref = header === 'ok2' ? 'cd'.repeat(16) : REF
      return { ok: true, header: 'r', headerV2: 'r2', offer: offer && offer.name, ref }
    },
  })
  return { mod, state }
}
const serve = async (x402Module, keysDir, fn, clock = () => NOW) => {
  const logs = []
  const app = createStocksWeb({ listLocks: false, roots, now: () => clock(), fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: (m) => logs.push(String(m)), analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, signals: { dir: keysDir, keysDir } })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await fn(`http://127.0.0.1:${port}/stocks`, logs) } finally { await app.stop() }
}
const pay = (h) => ({ headers: { 'payment-signature': h } })

console.log('not on sale: an old payment module, a wrong price, or no keys directory')
for (const [what, mod, dir] of [['a module without named offers', fakeX402({ named: false }).mod, path.join(tmp, 'k0')], ['a key30 offer that is not exactly 50 USDC', fakeX402({ atomic: '49990000' }).mod, path.join(tmp, 'k1')], ['no keys directory', fakeX402().mod, null]]) {
  await serve(mod, dir, async (o) => {
    const r = await fetch(`${o}${KEY30_PATH}`, pay('ok'))
    const page = await (await fetch(`${o}/impostors`)).text()
    check(`${what}: /api/key30 is a 404 that names hello@, and the page keeps "not on sale yet" and "never asks for a wallet"`, r.status === 404 && /hello@proofofstock\.com/.test((await r.json()).error) && /not on sale yet/.test(page) && !/data-buy-key/.test(page) && !/buy-key\.js/.test(page) && /never trades and never asks for a wallet\./.test(page))
  })
}

{
  const torn = path.join(tmp, 'k-torn-sale')
  fs.mkdirSync(torn, { recursive: true })
  fs.writeFileSync(path.join(torn, KEYS_FILE), '{ torn')
  await serve(fakeX402().mod, torn, async (o) => {
    const r = await fetch(`${o}${KEY30_PATH}`), page = await (await fetch(`${o}/impostors`)).text()
    check('a keys file that does not read: not on sale (404), the page keeps "not on sale yet"', r.status === 404 && /not on sale yet/.test(page) && !/data-buy-key/.test(page), String(r.status))
  })
  const notDir = path.join(tmp, 'k-not-a-dir')
  fs.writeFileSync(notDir, 'a file where the keys directory should be')
  await serve(fakeX402().mod, notDir, async (o) => {
    const r = await fetch(`${o}${KEY30_PATH}`)
    check('a keys directory that cannot be written: not on sale (404)', r.status === 404, String(r.status))
  })
  check('keysFileReads: no file reads (nothing to break), a torn file does not, a whole one does', keysFileReads(path.join(tmp, 'k-none')) === true && keysFileReads(torn) === false && keysFileReads(null) === false)
}

console.log('the test price: only on Base Sepolia')
{
  const SEPOLIA = { v1: 'base-sepolia', v2: 'eip155:84532', chainId: 84532, testnet: true, usdc: '0x036cbd53842c5426634e7929541ec2318f3dcf7e' }
  await serve(fakeX402({ atomic: '10000000' }).mod, path.join(tmp, 'kt0'), async (o) => {
    const r = await fetch(`${o}${KEY30_PATH}`)
    check('mainnet with a key30 offer of 10 USDC: the sale stays closed', r.status === 404, String(r.status))
  })
  await serve(fakeX402({ atomic: '10000000', net: { ...SEPOLIA, chainId: 8453 } }).mod, path.join(tmp, 'kt1'), async (o) => {
    const r = await fetch(`${o}${KEY30_PATH}`)
    check('a module calling itself a testnet on chain 8453 with 10 USDC: the sale stays closed', r.status === 404, String(r.status))
  })
  await serve(fakeX402({ atomic: '10000000', net: SEPOLIA }).mod, path.join(tmp, 'kt2'), async (o) => {
    const r = await fetch(`${o}${KEY30_PATH}`), page = await (await fetch(`${o}/impostors`)).text()
    check('Base Sepolia with the test price: on sale at that price, the page says 10 USDC and the test network', r.status === 402 && /Buy for 10 USDC/.test(page) && /data-atomic="10000000"/.test(page) && /Base Sepolia/.test(page), String(r.status))
  })
  await serve(fakeX402({ atomic: '60000000', net: SEPOLIA }).mod, path.join(tmp, 'kt3'), async (o) => {
    const r = await fetch(`${o}${KEY30_PATH}`)
    check('Base Sepolia above 50 USDC: the sale stays closed', r.status === 404, String(r.status))
  })
}

console.log('on sale: the 402, one key per payment, shown once')
{
  const keysDir = path.join(tmp, 'keys')
  const f = fakeX402()
  await serve(f.mod, keysDir, async (o, logs) => {
    const offer = await fetch(`${o}${KEY30_PATH}`)
    const ob = await offer.json()
    const hdr = JSON.parse(Buffer.from(offer.headers.get('payment-required') || '', 'base64').toString('utf8'))
    check('the 402 asks exactly 50 USDC to the payee, x402 v2, in the body and the PAYMENT-REQUIRED header, never stored', offer.status === 402 && ob.x402Version === 2 && ob.accepts[0].amount === '50000000' && ob.accepts[0].payTo === PAY_TO && hdr.accepts[0].amount === '50000000' && /exactly 50 USDC/.test(ob.error) && offer.headers.get('cache-control') === 'no-store', JSON.stringify(ob).slice(0, 200))
    check('asking the price buys nothing', f.state.purchases.length === 0)

    const paid = await fetch(`${o}${KEY30_PATH}`, pay('ok'))
    const pb = await paid.json()
    check('a confirmed settlement: 200 with one key, its header, the use line, 30 days, no renewal, the ref, never stored', paid.status === 200 && KEY_RE.test(pb.key) && pb.header === 'X-POS-Key' && pb.use === KEY30_USE_LINE && pb.valid_days === 30 && pb.renewal === false && pb.ref === REF && pb.shown_once === true && Date.parse(pb.expires_at) === NOW + 30 * 86400e3 && paid.headers.get('cache-control') === 'no-store', JSON.stringify({ ...pb, key: KEY_RE.test(pb.key) }))
    check('the module was asked for the key30 offer, on its own route', f.state.purchases.length === 1 && f.state.purchases[0].offer.name === 'key30' && /\/api\/key30$/.test(f.state.purchases[0].offer.resource))
    const file = readKeysFile(keysDir)
    const rec = file.keys[0]
    check('...and noted as delivered once its answer was handed over', typeof readKeysFile(keysDir).keys[0].delivered_at === 'string')
    check('the keys file holds its hash with the payment ref, 30 days, source x402, never the key', file.keys.length === 1 && rec.hash === hashKey(pb.key) && rec.paid_ref === REF && rec.source === 'x402' && rec.expires_at === pb.expires_at && !fs.readFileSync(path.join(keysDir, KEYS_FILE), 'utf8').includes(pb.key), JSON.stringify({ ...rec, hash: '…' }))
    check('the key is in no log line', !logs.some((l) => l.includes(pb.key)) && logs.some((l) => /30-day key [0-9a-f]{8} written for ref/.test(l)), JSON.stringify(logs.filter((l) => /key/.test(l))))

    const again = await fetch(`${o}${KEY30_PATH}`, pay('ok'))
    const ab = await again.json()
    check('the same payment again: 409, no key, the ref, and still one key in the file', again.status === 409 && !('key' in ab) && ab.key_status === 'already_shown' && ab.ref === REF && ab.code === 'refused' && readKeysFile(keysDir).keys.length === 1, JSON.stringify(ab))

    // The key works where a 30-day key opens the archive (partner keys are read again within seconds; a fresh server here).
    const pend = await fetch(`${o}${KEY30_PATH}`, pay('pending'))
    const pdb = await pend.json()
    check('a pending payment: no key, payment_unknown, pending, nothing written', pend.status === 402 && pdb.pending === true && pdb.code === 'payment_unknown' && !('key' in pdb) && readKeysFile(keysDir).keys.length === 1, JSON.stringify(pdb))
    const ref = await fetch(`${o}${KEY30_PATH}`, pay('refused'))
    check('a refused payment: 402 with the reason, nothing written', ref.status === 402 && !('key' in await ref.json()) && readKeysFile(keysDir).keys.length === 1)
    const odd = await fetch(`${o}${KEY30_PATH}`, pay('noref'))
    check('a module answer without the key30 offer and its ref writes no key', odd.status === 500 && readKeysFile(keysDir).keys.length === 1 && logs.some((l) => /ALERT \/api\/key30/.test(l)))
    const passref = await fetch(`${o}${KEY30_PATH}`, pay('passref'))
    check('a module answer with a ref but not the key30 offer (a pass settlement) writes no key', passref.status === 500 && readKeysFile(keysDir).keys.length === 1, String(passref.status))
    // The buyer's claim reaches the module as is when it is 64 hex, and not at all otherwise.
    const CLAIM = '7a'.repeat(32)
    await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': 'pending', 'x-pos-claim': CLAIM.toUpperCase() } })
    const n = f.state.purchases.length
    const short = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': 'pending', 'x-pos-claim': 'short' } })
    await fetch(`${o}${KEY30_PATH}`, pay('pending'))
    const last2 = f.state.purchases.slice(-2).map((x) => x.offer.claim)
    check('the buyer\'s claim (X-POS-Claim, 64 hex, any case) is handed to the module; none sent is none; a malformed one is a 400 that reaches no module', last2[0] === CLAIM && last2[1] === null && short.status === 400 && f.state.purchases.length === n + 1, JSON.stringify(last2))
    return pb.key
  }).then(async (key) => {
    await serve(fakeX402().mod, keysDir, async (o) => {
      const r = await fetch(`${o}/api/history/cases?chain=base&since=2026-11-25T00:00:00Z`, { headers: { 'x-pos-key': key } })
      check('the key bought opens the 30-day window (a fresh server reads it)', r.status === 200 && (await r.json()).keyed === true, String(r.status))
    })
  })
}

console.log('a key that could not be written is written by the same payment\'s retry, once')
{
  const keysDir = path.join(tmp, 'keys-torn')
  fs.mkdirSync(keysDir, { recursive: true })
  await serve(fakeX402().mod, keysDir, async (o, logs) => {
    // On sale while the file read; torn between the sale's check and the payment.
    check('on sale with no keys file yet', (await fetch(`${o}${KEY30_PATH}`)).status === 402)
    fs.writeFileSync(path.join(keysDir, KEYS_FILE), '{ torn')
    const a = await fetch(`${o}${KEY30_PATH}`, pay('ok2'))
    const ab = await a.json()
    check('settled, not written: 503, payment_unknown (do not pay again), the ref, retry in a minute, no key', a.status === 503 && ab.code === 'payment_unknown' && ab.action === 'do_not_pay_again' && ab.key_status === 'not_written' && ab.ref === 'cd'.repeat(16) && !('key' in ab) && a.headers.get('retry-after') === '60', JSON.stringify(ab))
    check('...the journal names the ref and the reason, never a key', logs.some((l) => /ALERT 30-day key not written for ref c/.test(l)))
    fs.writeFileSync(path.join(keysDir, KEYS_FILE), JSON.stringify({ keys: [] }))
    const b = await fetch(`${o}${KEY30_PATH}`, pay('ok2'))
    const bb = await b.json()
    const c = await fetch(`${o}${KEY30_PATH}`, pay('ok2'))
    check('the retry writes it: 200 with the key; once more, 409; one key in the file', b.status === 200 && KEY_RE.test(bb.key) && c.status === 409 && readKeysFile(keysDir).keys.length === 1, `${b.status} ${c.status}`)
  })
}

console.log('issueKey30: one key per ref, under the lock, the rest of the file kept')
{
  const dir = path.join(tmp, 'unit')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, KEYS_FILE), JSON.stringify({ note: 'kept', keys: [{ id: '0000aaaa', hash: 'sha256:' + '0'.repeat(64), name: 'owner key' }] }))
  const a = issueKey30({ dir, ref: REF, now: NOW })
  markKey30Delivered({ dir, ref: REF, id: a.record.id, now: NOW })
  const b = issueKey30({ dir, ref: REF, now: NOW })
  const j = JSON.parse(fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8'))
  check('first: a key; delivered, then again: already, the same id; the owner\'s keys and fields kept', 'key' in a && 'already' in b && b.id === a.record.id && j.keys.length === 2 && j.note === 'kept' && j.keys[0].name === 'owner key')
  let threw = null
  try { issueKey30({ dir, ref: 'not-a-ref', now: NOW }) } catch (e) { threw = e.message }
  check('a ref that is not 32 hex is refused', /32 hex/.test(String(threw)))
  fs.writeFileSync(path.join(dir, KEYS_FILE + '.lock'), '')
  let busy = null
  try { issueKey30({ dir, ref: 'ef'.repeat(16), now: NOW }) } catch (e) { busy = e.message }
  check('a held lock: it throws (the route answers "send the same request again"), nothing written', /lock/.test(String(busy)) && JSON.parse(fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8')).keys.length === 2, String(busy))
  check('the answer for "already" carries no key', !('key' in key30Answer({ already: true, id: 'x' }, REF).body))
}

console.log('a key issued and not received is replaced only at the buyer\'s ask, not sooner than the gap; a delivered one never is')
{
  const dir = path.join(tmp, 'reissue')
  fs.mkdirSync(dir, { recursive: true })
  const a = issueKey30({ dir, ref: REF, now: NOW })
  const before = fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8')
  const plain = issueKey30({ dir, ref: REF, now: NOW + 3600e3 })
  check('a plain retry of a key not received: "not received", no new key, the file not rewritten', 'notReceived' in plain && fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8') === before && key30Answer(plain, REF).status === 409 && key30Answer(plain, REF).body.key_status === 'not_received' && /X-POS-Reissue: 1/.test(key30Answer(plain, REF).body.error))
  const soon = issueKey30({ dir, ref: REF, now: NOW + KEY30_REISSUE_GAP_MS - 1000, reissue: true })
  check('...a re-issue asked within the gap: 429 wait with its seconds, the file not rewritten', 'wait' in soon && soon.wait === 1 && key30Answer(soon, REF).status === 429 && key30Answer(soon, REF).body.key_status === 'reissue_wait' && fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8') === before)
  const b = issueKey30({ dir, ref: REF, now: NOW + 3600e3, reissue: true })
  const j = readKeysFile(dir)
  const soon2 = issueKey30({ dir, ref: REF, now: NOW + 3600e3 + 60e3, reissue: true })
  check('...the gap runs from the last key issued, not the first', 'wait' in soon2)
  check('not delivered: the same payment gets a new key in the same record, the same expiry, the first key\'s hash gone', 'key' in b && b.reissued === true && b.key !== a.key && j.keys.length === 1 && j.keys[0].hash === hashKey(b.key) && j.keys[0].expires_at === a.record.expires_at && j.keys[0].paid_ref === REF && typeof j.keys[0].reissued_at === 'string', JSON.stringify(j.keys[0]).slice(0, 200))
  check('...and the answer says it was issued again', key30Answer(b, REF).body.reissued === true && key30Answer(a, REF).body.reissued === undefined)
  check('noting delivery: only the record of that id, once', markKey30Delivered({ dir, ref: REF, id: a.record.id, now: NOW }) === false && markKey30Delivered({ dir, ref: REF, id: b.record.id, now: NOW }) === true && markKey30Delivered({ dir, ref: REF, id: b.record.id, now: NOW }) === false)
  const c = issueKey30({ dir, ref: REF, now: NOW + 7200e3, reissue: true })
  check('delivered: the same payment is "already", even asked for a re-issue, no key, and the file is unchanged', 'already' in c && readKeysFile(dir).keys[0].hash === hashKey(b.key))
  // Through the route: the process stopped between the write and the answer (a key on file, never delivered).
  const routeDir = path.join(tmp, 'reissue-route')
  fs.mkdirSync(routeDir, { recursive: true })
  const lost = issueKey30({ dir: routeDir, ref: REF, now: NOW })
  let clock = NOW
  await serve(fakeX402().mod, routeDir, async (o) => {
    const r0 = await fetch(`${o}${KEY30_PATH}`, pay('ok')), b0 = await r0.json()
    check('the same payment after a key was written and never delivered: 409 not_received, no key, the ref', r0.status === 409 && b0.key_status === 'not_received' && !('key' in b0) && b0.ref === REF && readKeysFile(routeDir).keys[0].hash === lost.record.hash, `${r0.status}`)
    const w = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': 'ok', 'x-pos-reissue': '1' } })
    check('...a re-issue asked at once: 429 with Retry-After and reissue_wait', w.status === 429 && Number(w.headers.get('retry-after')) > 0 && (await w.json()).key_status === 'reissue_wait', `${w.status}`)
    clock = NOW + KEY30_REISSUE_GAP_MS
    const r1 = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': 'ok', 'x-pos-reissue': '1' } })
    const b1 = await r1.json()
    const r2 = await fetch(`${o}${KEY30_PATH}`, pay('ok'))
    const file = readKeysFile(routeDir)
    check('...asked after the gap: 200 with a new key, reissued, one key on file, delivered; then 409', r1.status === 200 && KEY_RE.test(b1.key) && b1.key !== lost.key && b1.reissued === true && file.keys.length === 1 && file.keys[0].hash === hashKey(b1.key) && typeof file.keys[0].delivered_at === 'string' && r2.status === 409, `${r1.status} ${r2.status}`)
  }, () => clock)
}

console.log('a buyer gone before the settlement answers gets no key written; the same payment writes it')
{
  const dir = path.join(tmp, 'gone')
  fs.mkdirSync(dir, { recursive: true })
  await serve(fakeX402().mod, dir, async (o, logs) => {
    const ac = new AbortController()
    const first = fetch(`${o}${KEY30_PATH}`, { ...pay('slow'), signal: ac.signal }).catch(() => null)
    await new Promise((res) => setTimeout(res, 100))
    ac.abort()
    await first
    await new Promise((res) => setTimeout(res, 700))
    const noKey = !fs.existsSync(path.join(dir, KEYS_FILE)) || readKeysFile(dir).keys.length === 0
    check('the buyer left while it settled (a reload): no key written, and the journal says why', noKey && logs.some((l) => /not written: the buyer's connection closed before the settlement answered/.test(l)), JSON.stringify(logs.filter((l) => /30-day/.test(l))))
    const again = await fetch(`${o}${KEY30_PATH}`, pay('slow'))
    const ab = await again.json()
    check('...the same payment asked again: 200 with a key, first issue (not reissued), delivered', again.status === 200 && KEY_RE.test(ab.key) && ab.reissued === undefined && readKeysFile(dir).keys.length === 1 && typeof readKeysFile(dir).keys[0].delivered_at === 'string', `${again.status} ${JSON.stringify(ab).slice(0, 120)}`)
  })
}

console.log('with a claim, the key counts as delivered when the buyer sends it back, not when an answer left')
{
  const dir = path.join(tmp, 'received')
  fs.mkdirSync(dir, { recursive: true })
  const C = 'c1'.repeat(32)
  let clock = NOW
  const h = (extra = {}) => ({ headers: { 'payment-signature': 'ok', 'x-pos-claim': C, ...extra } })
  await serve(fakeX402().mod, dir, async (o, logs) => {
    const r1 = await fetch(`${o}${KEY30_PATH}`, h()), b1 = await r1.json()
    await new Promise((res) => setTimeout(res, 100))
    check('a claimed payment: 200 with the key, and not noted as delivered by the answer leaving (a proxy may hold a reloaded tab\'s connection)', r1.status === 200 && KEY_RE.test(b1.key) && !readKeysFile(dir).keys[0].delivered_at, `${r1.status}`)
    const file0 = fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8')
    for (let i = 0; i < 3; i++) await fetch(`${o}${KEY30_PATH}`, h())
    const r1b = await fetch(`${o}${KEY30_PATH}`, h()), b1b = await r1b.json()
    check('...the same payment and claim again before the receipt, four times: 409 not_received each time, the keys file never rewritten, the first key still the live one', r1b.status === 409 && b1b.key_status === 'not_received' && fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8') === file0, `${r1b.status}`)
    clock = NOW + KEY30_REISSUE_GAP_MS
    const r2 = await fetch(`${o}${KEY30_PATH}`, h({ 'x-pos-reissue': '1' })), b2 = await r2.json()
    check('...asked for a new key: a new key in its place, reissued', r2.status === 200 && KEY_RE.test(b2.key) && b2.key !== b1.key && b2.reissued === true && readKeysFile(dir).keys.length === 1)
    const old = await fetch(`${o}${KEY30_PATH}`, h({ 'x-pos-key-received': b1.key })), ob = await old.json()
    check('...the replaced key sent back: 409 not_this_key, nothing noted', old.status === 409 && ob.key_status === 'not_this_key' && !readKeysFile(dir).keys[0].delivered_at, `${old.status}`)
    const got = await fetch(`${o}${KEY30_PATH}`, h({ 'x-pos-key-received': b2.key })), gb = await got.json()
    const rec = readKeysFile(dir).keys[0]
    check('...the live key sent back: 200 received, delivered_at noted, the key in no log', got.status === 200 && gb.received === true && typeof rec.delivered_at === 'string' && rec.hash === hashKey(b2.key) && !logs.some((l) => l.includes(b2.key) || l.includes(b1.key)), `${got.status}`)
    const r3 = await fetch(`${o}${KEY30_PATH}`, h())
    check('...then the same payment again: 409 already shown, never a third key', r3.status === 409 && readKeysFile(dir).keys[0].hash === hashKey(b2.key))
    const noClaim = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': 'ok', 'x-pos-key-received': b2.key } })
    check('a key sent back without a claim is not a receipt: the usual answer (409 here)', noClaim.status === 409 && (await noClaim.json()).key_status === 'already_shown')
    const bad = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': 'ok', 'x-pos-claim': 'zz' } })
    check('a malformed X-POS-Claim: 400 bad_arguments before any payment is read, nothing bought', bad.status === 400 && (await bad.json()).code === 'bad_arguments')
  }, () => clock)
}

console.log('the Buy script\'s key form is the one the server mints')
{
  const m = BUY_JS.match(/var KEY = \/(.+)\/\n/)
  const scriptKey = m ? new RegExp(m[1]) : null
  const minted = Array.from({ length: 200 }, () => newKey({ name: 't', now: NOW }).key)
  const near = ['pos_pk_0123abcd_' + 'A'.repeat(42), 'pos_pk_0123ABCD_' + 'A'.repeat(43), 'pos_sk_0123abcd_' + 'A'.repeat(43), ' ' + minted[0]]
  check('every key newKey mints passes the Buy script\'s form, and near misses fail it as they fail KEY_RE', Boolean(scriptKey) && minted.every((k) => scriptKey.test(k) && KEY_RE.test(k)) && near.every((k) => !scriptKey.test(k) && !KEY_RE.test(k)), m ? m[1] : 'no KEY in buy-key.js')
}

console.log('the Buy script: once signed, the payment is asked until a definite answer, with the same header, never signed again')
{
  const PAYEE = PAY_TO.toLowerCase()
  const OFFER = { x402Version: 2, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '50000000', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: PAY_TO, maxTimeoutSeconds: 120, extra: { name: 'USD Coin', version: '2' } }] }
  const MINTED = newKey({ name: 't', now: NOW }).key
  /** One page load of buy-key.js against scripted answers. `answers`: what each paid request gets, in order (an object
   *  { status, body } or { status, text } or 'throw'); past the last, a paid request never answers (the tab closed). */
  const page = ({ answers, storage, offer = OFFER, wallet = true }) => {
    const el = (attrs = {}, kids = {}) => ({ hidden: true, disabled: false, textContent: '', bad: false, attrs, kids, listeners: {},
      classList: { toggle (c, v) { if (c === 'bad') this.owner.bad = Boolean(v) } },
      addEventListener (t, f) { this.listeners[t] = f }, getAttribute (n) { return this.attrs[n] ?? null }, querySelector (q) { return this.kids[q] ?? null } })
    const go = el(), status = el(), out = el(), keyEl = el(), copy = el()
    status.classList.owner = status
    const box = el({ 'data-buy-key': 'api/key30', 'data-pay-to': PAY_TO, 'data-atomic': '50000000', 'data-chain': '8453', 'data-asset': USDC }, { '[data-buy]': go, '[data-buy-status]': status, '[data-buy-out]': out, '[data-key]': keyEl, '[data-copy-key]': copy })
    const st = { signs: 0, paid: [], offers: 0, go, status, keyEl, out }
    const queue = [...answers]
    const fetchFake = async (url, init) => {
      const h = (init && init.headers) || {}
      if (!h['payment-signature']) { st.offers++; return { status: 402, json: async () => offer, headers: { get: () => null } } }
      st.paid.push({ header: h['payment-signature'], claim: h['x-pos-claim'], received: h['x-pos-key-received'], reissue: h['x-pos-reissue'] })
      if (!queue.length) return new Promise(() => {})
      const a = queue.shift()
      if (a === 'throw') throw new TypeError('Failed to fetch')
      return { status: a.status, json: async () => { if (a.text !== undefined) throw new SyntaxError('not JSON'); return a.body }, headers: { get: (n) => (a.headers || {})[n] ?? null } }
    }
    const ethereum = { request: async ({ method }) => {
      if (method === 'eth_requestAccounts') return ['0x' + '11'.repeat(20)]
      if (method === 'eth_chainId') return '0x2105'
      if (method === 'eth_signTypedData_v4') { st.signs++; return '0x' + 'ab'.repeat(65) }
      throw new Error('unexpected ' + method)
    } }
    const sessionStorage = { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) }
    const ctx = vm.createContext({ document: { querySelector: (q) => (q === '[data-buy-key]' ? box : null) }, window: { ethereum: wallet ? ethereum : undefined, sessionStorage }, fetch: fetchFake, crypto: globalThis.crypto, TextEncoder, btoa, navigator: {}, setTimeout: (f) => setImmediate(f), Promise, Date, JSON, Math, Number, String, Uint8Array, Error })
    vm.runInContext(BUY_JS, ctx)
    return st
  }
  // A click whose handler throws is a failure of the script, said by the check that follows, never a crash of this file.
  const click = async (st) => { try { await st.go.listeners.click() } catch (e) { st.threw = e } }
  const settled = async (st, ok) => { for (let i = 0; i < 5000 && !ok(); i++) await new Promise((r) => setImmediate(r)) }
  const SHAPE = (j) => ({ status: 200, body: { key: MINTED, ref: REF, ...j } })
  const GOT = { status: 200, body: { received: true, ref: REF, key_status: 'received' } }
  const asks = (st) => st.paid.filter((p) => !p.received)

  // A 502 page, a dropped connection, a pending answer, a key not written yet, then the key.
  {
    const storage = new Map()
    const st = page({ storage, answers: [{ status: 502, text: '<html>Bad Gateway</html>' }, 'throw', { status: 503, body: { pending: true, code: 'payment_unknown', retry_after_s: 5 } }, { status: 503, body: { code: 'payment_unknown', key_status: 'not_written', ref: REF, retry_after_s: 60 } }, SHAPE({}), { status: 502, text: 'x' }, GOT] })
    await click(st)
    const a = asks(st)
    const same = a.length === 5 && st.paid.every((p) => p.header === a[0].header && p.claim === a[0].claim) && /^[0-9a-f]{64}$/.test(String(a[0].claim))
    check('a 502, a dropped connection, pending and not-written are all "ask again": one signature, the same header and claim five times, then the key', st.signs === 1 && same && st.keyEl.textContent === MINTED && st.out.hidden === false, `${st.signs} signs, ${a.length} asks, key ${st.keyEl.textContent === MINTED}`)
    await settled(st, () => storage.size === 0)
    const back = st.paid.filter((p) => p.received)
    check('...the key is sent back once received, with the same payment and claim, again after a 502, and only then is nothing kept (the key never was)', back.length === 2 && back.every((p) => p.received === MINTED && p.header === a[0].header && p.claim === a[0].claim) && storage.size === 0, `${back.length} sent back, kept ${storage.size}`)
  }
  // The key shown, its receipt not noted yet (the tab closes): the payment is still kept, so a reload asks again.
  {
    const storage = new Map()
    const st = page({ storage, answers: [SHAPE({})] })
    await click(st)
    await settled(st, () => st.paid.length >= 2)
    check('the key shown, its receipt not noted: the payment is still kept in this tab (a reload asks again), never the key', storage.has('pos-key30-payment') && !/pos_pk_/.test(storage.get('pos-key30-payment')), `kept ${storage.size}`)
    const again = page({ storage, answers: [{ status: 409, body: { code: 'refused', key_status: 'not_received', ref: REF } }, SHAPE({ reissued: true }), GOT], wallet: false })
    await settled(again, () => again.go.hidden === false && again.go.disabled === false)
    check('...reloaded: "issued, not received": it says the key may be in hand and works, offers a new key and warns the old one then stops, asks no new key by itself, keeps the payment', /If you copied it, it works/.test(again.status.textContent) && /stops working/.test(again.status.textContent) && again.go.textContent === 'Get a new key' && again.paid.length === 1 && !again.paid[0].reissue && storage.has('pos-key30-payment'))
    await click(again)
    await settled(again, () => storage.size === 0)
    check('...the buyer asks: the same payment and claim with X-POS-Reissue: 1, no signature, the new key shown, said so, and received', again.paid[1]?.reissue === '1' && again.paid[1]?.header === again.paid[0]?.header && again.keyEl.textContent === MINTED && /replaces a key/.test(again.status.textContent) && again.signs === 0 && storage.size === 0)
  }
  // A 429 after signing is "wait": asked again with the same header and claim, never "nothing was taken".
  {
    const storage = new Map()
    const st = page({ storage, answers: [{ status: 429, body: { error: 'a payment was made from here or by this payer recently; nothing was taken; wait before paying again', code: 'rate_limited', retry_after_s: 5 }, headers: { 'retry-after': '5' } }, SHAPE({}), GOT] })
    await click(st)
    await settled(st, () => storage.size === 0)
    check('a 429 after signing: the payment is kept and asked again with the same header and claim, then the key; never "Nothing was taken" said by the page', st.signs === 1 && asks(st).length === 2 && asks(st)[1].header === asks(st)[0].header && asks(st)[1].claim === asks(st)[0].claim && st.keyEl.textContent === MINTED && !/you can buy again/.test(st.status.textContent), `${asks(st).length} asks`)
  }
  // The 402's amount or payee is not the page's: nothing signed (behaviour, not the source).
  for (const [what, edit] of [['an amount of 49.99 USDC', (a) => { a.amount = '49990000' }], ['an amount of 50.01 USDC', (a) => { a.amount = '50010000' }], ['another payee', (a) => { a.payTo = '0x' + '77'.repeat(20) }], ['another chain', (a) => { a.network = 'eip155:84532' }]]) {
    const storage = new Map()
    const bad = JSON.parse(JSON.stringify(OFFER))
    edit(bad.accepts[0])
    const st = page({ storage, answers: [{ status: 402, body: { error: 'x', code: 'refused' } }], offer: bad })
    await click(st)
    check(`an offer with ${what}: nothing signed, nothing sent, nothing kept, Buy offered again, and it says nothing was signed`, st.signs === 0 && st.paid.length === 0 && storage.size === 0 && /nothing was signed/.test(st.status.textContent) && st.go.disabled === false, st.status.textContent)
  }
  // Signed, then the tab is reloaded while it settles: the next load picks it up with no wallet and no signature.
  {
    const storage = new Map()
    const first = page({ storage, answers: [{ status: 502, text: 'x' }] })
    click(first)
    await settled(first, () => first.paid.length >= 2)
    const kept = JSON.parse(storage.get('pos-key30-payment') || '{}')
    check('signed and not settled: the header and the claim are kept in this tab, never a key', first.signs === 1 && kept.header === first.paid[0].header && kept.claim === first.paid[0].claim && !/pos_pk_/.test(storage.get('pos-key30-payment') || ''), JSON.stringify(Object.keys(kept)))
    const again = page({ storage, answers: [SHAPE({}), GOT], wallet: false })
    await settled(again, () => again.keyEl.textContent === MINTED && storage.size === 0)
    check('...reloaded, with no wallet at all: the same header and claim are asked, no signature, and the key is shown', again.signs === 0 && again.offers === 0 && asks(again).length === 1 && again.paid[0].header === first.paid[0].header && again.paid[0].claim === first.paid[0].claim && again.keyEl.textContent === MINTED && storage.size === 0, `${asks(again).length} asks`)
  }
  // A definite refusal: nothing was taken, the payment is dropped and Buy offered again.
  {
    const storage = new Map()
    const st = page({ storage, answers: [{ status: 402, body: { error: 'the payment is not the amount this offer asked for', code: 'refused', action: 'fix_arguments' } }] })
    await click(st)
    check('a refusal that says nothing was taken: the payment is dropped, Buy is offered again, and it says so', storage.size === 0 && st.go.disabled === false && st.status.bad === true && /Nothing was taken/.test(st.status.textContent) && st.paid.length === 1)
  }
  // Already shown: no key, the ref for hello@, nothing kept, no Buy again.
  {
    const storage = new Map()
    const st = page({ storage, answers: [{ status: 409, body: { code: 'refused', key_status: 'already_shown', ref: REF } }] })
    await click(st)
    check('"already shown": the ref and hello@ on the page, nothing kept, no second Buy', storage.size === 0 && st.status.textContent.includes(REF) && /hello@proofofstock\.com/.test(st.status.textContent) && st.go.hidden === true)
  }
  // An offer for another token than the page's USDC: nothing signed, nothing kept.
  {
    const storage = new Map()
    const bad = JSON.parse(JSON.stringify(OFFER))
    bad.accepts[0].asset = '0x' + '99'.repeat(20)
    // Were it signed, the refusal below ends it, so a broken check fails here by name instead of hanging.
    const st = page({ storage, answers: [{ status: 402, body: { error: 'x', code: 'refused' } }], offer: bad })
    await click(st)
    check('an offer whose asset is not the page\'s USDC contract: nothing signed, nothing kept, and it says so', st.signs === 0 && storage.size === 0 && /not USDC/.test(st.status.textContent) && PAYEE === PAY_TO.toLowerCase())
  }
}

console.log('the page: the price and the payee before any wallet opens, the Buy button, hello@ as help')
{
  await serve(fakeX402().mod, path.join(tmp, 'keys-page'), async (o) => {
    const page = await (await fetch(`${o}/impostors`)).text()
    const box = page.slice(page.indexOf('id="key"'), page.indexOf('</section>', page.indexOf('id="key"')))
    check('the box: 50 USDC, one payment on Base, no renewal, no email or account, shown once', /<strong>50 USDC<\/strong>, one payment on Base, no renewal/.test(box) && /No email or account/.test(box) && /shown here once/.test(box) && !/not on sale yet/.test(box), box.slice(0, 300))
    check('the Buy button names the price; the payee is printed in full before the wallet', /<button type="button" class="ir-buy-go" data-buy>Buy for 50 USDC<\/button>/.test(box) && box.includes(`<code>${PAY_TO}</code>`) && box.includes(`data-pay-to="${PAY_TO}"`) && /data-atomic="50000000"/.test(box) && /data-chain="8453"/.test(box))
    check('the use line beside the key, and hello@ stays as the help line', box.includes(KEY30_USE_LINE) && /Help: <a href="mailto:hello@proofofstock\.com/.test(box) && /smart wallets are not supported/.test(box))
    check('mainnet says no test network', !/Base Sepolia|ir-testnet/.test(box))
    check('the page\'s own last line says what the wallet is asked for, instead of "never asks for a wallet"', /asks a wallet for one thing only: your signature on the 30-day key&#39;s payment, when you press Buy\./.test(page) || /asks a wallet for one thing only: your signature on the 30-day key's payment, when you press Buy\./.test(page), (page.match(/class="st-note">[^<]*/) || [''])[0])
    const src = page.match(/<script src="(buy-key\.js\?v=[0-9a-f]+)" defer><\/script>/)
    check('the Buy script is on the page, same origin, versioned', Boolean(src))
    const js = await (await fetch(`${o}/${src ? src[1] : 'buy-key.js'}`)).text()
    check('the Buy script asks the route for its 402, checks it, and signs with the wallet only (no key held, no localStorage)', /eth_signTypedData_v4/.test(js) && /TransferWithAuthorization/.test(js) && /payment-signature/.test(js) && /String\(a\.amount\) !== wantAtomic/.test(js) && /toLowerCase\(\) !== payTo/.test(js) && !/localStorage|console\.|privateKey|mnemonic|seed phrase/i.test(js) && /data-asset/.test(js))
    check('the page names the USDC contract the Buy script holds the offer to', box.includes(`data-asset="${USDC}"`))
  })
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
