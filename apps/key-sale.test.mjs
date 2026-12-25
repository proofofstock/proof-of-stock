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
import { KEY_RE, KEYS_FILE, readKeysFile, writeKeysFile, hashKey, newKey, createPartnerKeys, SOLD_KEY_DAYS, SOLD_UNITS_PER_MINUTE, SOLD_WEBHOOKS_MAX } from './partner-keys.mjs'
import { addressOfKey } from '../evm/core/stocks/evm-tx.mjs'
import { run as runPartnerKey } from '../scripts/stocks/partner-key.mjs'
import { signDigest } from '../evm/core/stocks/eip712.mjs'
import { personalDigest, createKey30Sessions, SESSION_MS, FREEZE_AFTER, FREEZE_WINDOW_MS, FREEZE_HOLD_MS, CHALLENGES_PER_MINUTE, BAD_SIGNATURES_PER_MINUTE, payerHashOf, signerOf } from './stocks-key-session.mjs'
const FREEZE_WINDOW_TEST_MS = FREEZE_WINDOW_MS / 4
import { issueKey30, markKey30Delivered, keysFileReads, KEY30_PATH, KEY30_USE_LINE, KEY30_REISSUE_GAP_MS, key30Answer, key30NotWritten, freezeKey30, key30ReissueHeld } from './stocks-key-sale.mjs'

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
      offerAcceptsV2: (o, { resource, error, extensions }) => (o === 'key30' || o === 'pass' ? { x402Version: 2, error, resource: { url: resource }, ...(extensions ? { extensions } : {}), accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: o === 'pass' ? '10000' : atomic, asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: PAY_TO, maxTimeoutSeconds: 120, extra: { name: 'USD Coin', version: '2' } }] } : null),
    } : {}),
    purchase: async (raw, k, offer) => {
      const header = outcomeOf(raw)
      state.purchases.push({ header, offer })
      if (header === 'pending') return { ok: false, status: 402, pending: true, code: 'payment_unknown', error: 'the payment was broadcast and is not confirmed yet' }
      if (header === 'refused') return { ok: false, status: 402, error: 'the payment is not the amount this pass asked for' }
      if (header === 'noref') return { ok: true, header: 'r', headerV2: 'r2' }
      // A settlement that takes a while: the buyer may be gone by the time it answers.
      if (header === 'slow') { await new Promise((res) => setTimeout(res, 400)); return { ok: true, header: 'r', headerV2: 'r2', offer: offer && offer.name, ref: '5e'.repeat(16), payer: PAYER.toLowerCase() } }
      // A settled named offer whose module names no payer: the route writes no key it could never bind.
      if (header === 'nopayer') return { ok: true, header: 'r', headerV2: 'r2', offer: offer && offer.name, ref: '6f'.repeat(16) }
      // A pass settlement: ok and a ref, and not the key30 offer.
      if (header === 'passref') return { ok: true, header: 'r', headerV2: 'r2', ref: 'ef'.repeat(16) }
      // A payer named in checksum case: the same wallet.
      if (header === 'checksum') return { ok: true, header: 'r', headerV2: 'r2', offer: offer && offer.name, ref: '4d'.repeat(16), payer: '0x' + PAYER.slice(2).toUpperCase() }
      const ref = header === 'ok2' ? 'cd'.repeat(16) : header === 'frozenref' ? 'ab'.repeat(16) : REF
      return { ok: true, header: 'r', headerV2: 'r2', offer: offer && offer.name, ref, payer: PAYER.toLowerCase() }
    },
  })
  return { mod, state }
}
// The owner's keys, apart from the sold ones (owner, 20.12): read only to the site, as on the host.
const ownerDirOf = (keysDir) => (keysDir ? keysDir + '-owner' : null)
const serve = async (x402Module, keysDir, fn, clock = () => NOW, { ownerDir = ownerDirOf(keysDir) } = {}) => {
  const logs = []
  const app = createStocksWeb({ listLocks: false, roots, now: () => clock(), fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: (m) => logs.push(String(m)), analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, signals: { dir: keysDir, keysDir: ownerDir, key30KeysDir: keysDir } })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await fn(`http://127.0.0.1:${port}/stocks`, logs) } finally { await app.stop() }
}
// A payment header as the route reads its payer (authorization.from) once the module settled it; `o` names the outcome
// for the module stand-in.
const SK = Buffer.alloc(32, 0x11), OTHER_SK = Buffer.alloc(32, 0x22)
const PAYER = addressOfKey(SK)
const H = (o, from = PAYER) => Buffer.from(JSON.stringify({ o, payload: { authorization: { from } } })).toString('base64')
const outcomeOf = (h) => { try { const j = JSON.parse(Buffer.from(String(h), 'base64').toString('utf8')); return typeof j.o === 'string' ? j.o : String(h) } catch (_) { return String(h) } }
const pay = (h) => ({ headers: { 'payment-signature': H(h) } })
// A reissue as the buyer asks for it: the server's challenge, signed by the paying wallet (SK), then the same request
// with the proof. Returns the final answer.
const reissueSigned = async (url, headers, sk = SK) => {
  const c = await fetch(url, { headers: { ...headers, 'x-pos-reissue': '1' } })
  if (c.status !== 401) return c
  const j = await c.json()
  if (j.key_status !== 'reissue_signature_required') return { status: c.status, json: async () => j, headers: c.headers }
  return fetch(url, { headers: { ...headers, 'x-pos-reissue': '1', 'x-pos-reissue-nonce': j.nonce, 'x-pos-reissue-signature': signDigest(personalDigest(j.message), sk) } })
}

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
  // The sale is in the /impostors key (pages are kept until their inputs change, 23.12): a sale that closes with no
  // refresh, within one minute, is not served from a page built while it was open.
  {
    const flip = path.join(tmp, 'k-flip-sale')
    fs.mkdirSync(flip, { recursive: true })
    let at = NOW + 1000
    await serve(fakeX402().mod, flip, async (o) => {
      const open = await (await fetch(`${o}/impostors`)).text()
      fs.writeFileSync(path.join(flip, KEYS_FILE), '{ torn')
      at = NOW + 12e3 // past keySale's 10 s, the same minute
      const closed = await (await fetch(`${o}/impostors`)).text()
      check('a sale that closes between two refreshes: the page built while it was open is not served', /data-buy-key/.test(open) && /not on sale yet/.test(closed) && !/data-buy-key/.test(closed))
    }, () => at)
  }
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
    // The whole way of use rides in the 402's body (coordinator audit, 20.12): agents on rotating egress must learn the
    // client id and its format before paying; the header carries the offer alone, under nginx's 4 KB.
    const how = (ob.how_to_use || []).join('\n')
    check('the 402 body says how to use the key: the session calls, the client id, its format and that it is signed, the signature, takeovers, the claim', Array.isArray(ob.how_to_use) && /POST \/api\/key30\/session/.test(how) && /\{"client": "<id>"\}/.test(how) && /16 to 64 characters of A-Z a-z 0-9 _ -/.test(how) && /signed in the message/.test(how) && /personal_sign \(EIP-191\)/.test(how) && /0x and 130 hex/.test(how) && /takeover/.test(how) && /X-POS-Claim/.test(how) && /resend it/.test(how), how.slice(0, 120))
    check('...in the body only: the PAYMENT-REQUIRED header carries the offer alone', hdr.how_to_use === undefined)
    // Asking again with the claim never shows the key again (coordinator audit, 25.12): the how-to said the paid answer
    // came again from any address, while the route answers 409 not_received until the key is confirmed or reissued.
    check('...and it says asking again gets 409 not_received, the receipt goes back in X-POS-Key-Received, a new key needs X-POS-Reissue: 1, signed by the paying wallet (401, then the nonce and signature headers), and after the receipt 409 already_shown', /409 not_received/.test(how) && /X-POS-Key-Received/.test(how) && /X-POS-Reissue: 1/.test(how) && /401/.test(how) && /X-POS-Reissue-Nonce/.test(how) && /X-POS-Reissue-Signature/.test(how) && /409 already_shown/.test(how) && !/paid answer comes again/.test(how), how)
    check('asking the price buys nothing', f.state.purchases.length === 0)
    const bz = ob.extensions && ob.extensions.bazaar
    check('the 402 carries the key\'s own Bazaar extension (a GET with no query, the key back in JSON), in the body and the header, the header under nginx\'s 4 KB', Boolean(bz) && bz.info.input.method === 'GET' && /^POST \/api\/key30\/session, key in X-POS-Key, no body: \{nonce,message\}; personal_sign it with the paying wallet \(no contract wallets\); POST \{nonce,signature\}: \{session\} for X-POS-Key, 1 h;.*another client is a takeover/.test(bz.info.output.example.session) && bz.info.output.example.valid_days === 30 && hdr.extensions?.bazaar?.info?.output?.example?.session === bz.info.output.example.session && (offer.headers.get('payment-required') || '').length < 4096, `${(offer.headers.get('payment-required') || '').length} bytes`)

    const paid = await fetch(`${o}${KEY30_PATH}`, pay('ok'))
    const pb = await paid.json()
    check('a confirmed settlement: 200 with one key, its header, the use line, 30 days, no renewal, the ref, never stored', paid.status === 200 && KEY_RE.test(pb.key) && pb.header === 'X-POS-Key' && pb.use === KEY30_USE_LINE && pb.valid_days === 30 && pb.renewal === false && pb.ref === REF && pb.shown_once === true && Date.parse(pb.expires_at) === NOW + 30 * 86400e3 && paid.headers.get('cache-control') === 'no-store', JSON.stringify({ ...pb, key: KEY_RE.test(pb.key) }))
    check('the module was asked for the key30 offer, on its own route', f.state.purchases.length === 1 && f.state.purchases[0].offer.name === 'key30' && /\/api\/key30$/.test(f.state.purchases[0].offer.resource))
    check('...with the same Bazaar extension its 402 named, for the settle', /personal_sign/.test(f.state.purchases[0].offer.extensions?.bazaar?.info?.output?.example?.session))
    // Read only if it is there: a sale that wrote elsewhere fails the checks below rather than stopping the test.
    const file = fs.existsSync(path.join(keysDir, KEYS_FILE)) ? readKeysFile(keysDir) : { keys: [{}] }
    const rec = file.keys[0]
    check('...and noted as delivered once its answer was handed over', typeof rec.delivered_at === 'string')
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
    await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('pending'), 'x-pos-claim': CLAIM.toUpperCase() } })
    const n = f.state.purchases.length
    const short = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('pending'), 'x-pos-claim': 'short' } })
    await fetch(`${o}${KEY30_PATH}`, pay('pending'))
    const last2 = f.state.purchases.slice(-2).map((x) => x.offer.claim)
    check('the buyer\'s claim (X-POS-Claim, 64 hex, any case) is handed to the module; none sent is none; a malformed one is a 400 that reaches no module', last2[0] === CLAIM && last2[1] === null && short.status === 400 && f.state.purchases.length === n + 1, JSON.stringify(last2))
    return pb.key
  }).then(async (key) => {
    let t = NOW
    await serve(fakeX402().mod, keysDir, async (o, logs) => {
      const CASES = `${o}/api/history/cases?chain=base&since=2026-11-25T00:00:00Z`
      const S = `${o}/api/key30/session`
      const data = (k) => fetch(CASES, { headers: { 'x-pos-key': k } })
      const bare = await data(key)
      const bj = await bare.json()
      check('a leaked key alone opens nothing: 401, told to start a session with the paying wallet', bare.status === 401 && /wallet that paid/.test(bj.error), String(bare.status))
      // `ip`: the client, as the loopback proxy names it (X-Real-IP), so a test can be two consumers at once.
      const from = (ip) => (ip ? { 'x-real-ip': ip } : {})
      const ch = async (k = key, ip) => { const r = await fetch(S, { method: 'POST', headers: { 'x-pos-key': k, ...from(ip) } }); return { status: r.status, j: await r.json() } }
      const post = (body, k = key, ip) => fetch(S, { method: 'POST', headers: { 'x-pos-key': k, 'content-type': 'application/json', ...from(ip) }, body: JSON.stringify(body) })
      const start = async (sk, ip) => { const c = (await ch(key, ip)).j; const sig = signDigest(personalDigest(c.message), sk); const r = await post({ nonce: c.nonce, signature: sig }, key, ip); return { status: r.status, j: await r.json(), c, sig } }
      const c0 = await ch()
      const id = key.split('_')[2]
      check('the challenge names this site and its route (the host and URI), the key id, a nonce and its end, and no address', c0.status === 200 && /^[0-9a-f]{60}$/.test(c0.j.nonce) && c0.j.message.startsWith(`proofofstock.com asks you to sign in with the wallet that paid for the 30-day key ${id}.`) && c0.j.message.includes('\nURI: https://proofofstock.com/api/key30/session\n') && !c0.j.message.includes('127.0.0.1') && c0.j.message.includes(`Key: ${id}`) && c0.j.message.includes(`Nonce: ${c0.j.nonce}`) && /Expiration Time: /.test(c0.j.message) && !/0x[0-9a-f]{40}/i.test(c0.j.message), c0.j.message)
      const noKey = await fetch(S, { method: 'POST' })
      check('no key, no challenge: 401', noKey.status === 401)
      const other = await start(OTHER_SK)
      check('a signature from another wallet: 401 not_the_payer, no session', other.status === 401 && other.j.key_status === 'not_the_payer' && !other.j.session, JSON.stringify(other.j))
      const s1 = await start(SK)
      check('a signature from the wallet that paid: a session token for an hour, in X-POS-Key', s1.status === 200 && /^pos_ps_[0-9a-f]{8}_/.test(s1.j.session) && s1.j.header === 'X-POS-Key' && s1.j.valid_s === 3600 && s1.j.replaced === false, JSON.stringify(s1.j).slice(0, 200))
      const replay = await post({ nonce: s1.c.nonce, signature: s1.sig })
      check('the same nonce and signature again: 401, the nonce is spent', replay.status === 401 && (await replay.json()).key_status === 'bad_nonce')
      const wrongNonce = await start(OTHER_SK)
      const later = await post({ nonce: wrongNonce.c.nonce, signature: signDigest(personalDigest(wrongNonce.c.message), SK) })
      const lj = await later.json()
      check('...a nonce another wallet signed is not spent by it: the payer can still sign that same challenge (a signature that is not the payer\'s costs the key nothing)', later.status === 200 && /^pos_ps_/.test(lj.session), JSON.stringify(lj).slice(0, 160))
      const s1b = await start(SK)
      s1.j.session = s1b.j.session
      const d1 = await data(s1.j.session)
      check('the session opens the 30-day window', d1.status === 200 && (await d1.json()).keyed === true, String(d1.status))
      const s2 = await start(SK)
      check('a second session for the same key: started, and says it replaced the first; from the same client it is no takeover, and all the takeovers are left', s2.status === 200 && s2.j.replaced === true && s2.j.takeover === false && s2.j.takeovers_left === FREEZE_AFTER)
      const old = await data(s1.j.session)
      const oj = await old.json()
      check('...and the first one is refused at once: 401 session replaced', old.status === 401 && /^session replaced/.test(oj.error), JSON.stringify(oj))
      check('...while the new one works', (await data(s2.j.session)).status === 200)
      check('a replacement from the same client is not logged as one', !logs.some((l) => /session replaced for key/.test(l)))
      const s3 = await start(SK, '192.0.2.44')
      check('a session started from another client says it was a takeover, and how many are left before the key freezes', s3.j.takeover === true && s3.j.takeovers_left === FREEZE_AFTER - 1, JSON.stringify(s3.j))
      check('the replacement from another client is logged with a hashed client and never the address, a key or a token', s3.status === 200 && logs.some((l) => /session replaced for key [0-9a-f]{8} from another client: client [0-9a-f]{12}/.test(l)) && !logs.some((l) => l.includes('192.0.2.44')) && !logs.some((l) => l.includes(key) || l.includes(s1.j.session) || l.includes(s2.j.session) || l.toLowerCase().includes(PAYER.slice(2)) || l.includes('127.0.0.1')))
      t += SESSION_MS + 1000
      const late = await data(s3.j.session)
      check('a session past its hour: 401 session_expired', late.status === 401 && /session expired/.test((await late.json()).error))
      let last = null
      let renewed = true
      for (let i = 0; i <= FREEZE_AFTER + 1; i++) { const x = await start(SK); renewed = renewed && x.status === 200 }
      check(`the payer renewing from the same client ${FREEZE_AFTER + 2} times within the hour: every renewal works, never a freeze`, renewed)
      for (let i = 0; i <= FREEZE_AFTER + 1; i++) last = await start(SK, i % 2 ? '198.51.100.7' : '203.0.113.9')
      check(`more than ${FREEZE_AFTER} replacements in an hour freeze the key: 403 frozen`, last.status === 403 && last.j.key_status === 'frozen', JSON.stringify(last.j))
      const rec = readKeysFile(keysDir).keys.find((k) => k.id === id)
      check('...noted in its record, so a restart keeps it frozen', typeof rec.frozen_at === 'string')
      const after = await start(SK)
      check('...and no new session starts, even from the wallet that paid', after.status === 403 && after.j.key_status === 'frozen')
      check('...logged as an ALERT naming the key id only', logs.some((l) => new RegExp(`\\[key30\\] ALERT key ${id} frozen`).test(l)))
    }, () => t)
    await serve(fakeX402().mod, keysDir, async (o) => {
      const c = await fetch(`${o}/api/key30/session`, { method: 'POST', headers: { 'x-pos-key': key } })
      check('a restarted server reads the freeze from the record: 403', c.status === 403 && (await c.json()).key_status === 'frozen')
    })
    // Only the owner thaws it, on the host: the CLI clears frozen_at, and the key starts sessions again (from its payer).
    const id30 = key.split('_')[2]
    const thaw = runPartnerKey(['thaw', id30, '--dir', ownerDirOf(keysDir), '--key30-dir', keysDir], { env: {} })
    const again = runPartnerKey(['thaw', id30], { env: { STP_PARTNER_KEYS_DIR: ownerDirOf(keysDir), STP_KEY30_KEYS_DIR: keysDir } })
    check('the owner\'s CLI thaws the key: frozen_at cleared, thawed_at noted, a second thaw says not frozen', thaw.code === 0 && /thawed/.test(thaw.out) && !readKeysFile(keysDir).keys.find((k) => k.id === id30).frozen_at && typeof readKeysFile(keysDir).keys.find((k) => k.id === id30).thawed_at === 'string' && /not frozen/.test(again.out))
    await serve(fakeX402().mod, keysDir, async (o) => {
      const c = await (await fetch(`${o}/api/key30/session`, { method: 'POST', headers: { 'x-pos-key': key } })).json()
      const r = await fetch(`${o}/api/key30/session`, { method: 'POST', headers: { 'x-pos-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ nonce: c.nonce, signature: signDigest(personalDigest(c.message), SK) }) })
      check('...and a thawed key starts a session again, from the wallet that paid', r.status === 200 && /^pos_ps_/.test((await r.json()).session))
      let last = null
      for (let i = 0; i <= CHALLENGES_PER_MINUTE; i++) last = await fetch(`${o}/api/key30/session`, { method: 'POST', headers: { 'x-pos-key': key, 'x-real-ip': '198.18.0.1' } })
      check(`the route caps challenges for one key from one client at ${CHALLENGES_PER_MINUTE} a minute: 429 with Retry-After`, last.status === 429 && Number(last.headers.get('retry-after')) > 0 && (await last.json()).key_status === 'challenge_wait')
    })
  })
}

console.log('the key is bound to the payer the payment module recovered, never to a client header')
{
  const dir = path.join(tmp, 'payer-source')
  fs.mkdirSync(dir, { recursive: true })
  await serve(fakeX402().mod, dir, async (o, logs) => {
    // A v2 PAYMENT-SIGNATURE whose authorization names another wallet: the module's payer is the one bound.
    const r = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('ok', '0x' + 'ee'.repeat(20)) } })
    const rec = readKeysFile(dir).keys[0]
    check('a header naming another wallet: the key is bound to the module\'s payer (v2 header)', r.status === 200 && rec.payer_hash === payerHashOf(rec.payer_salt, PAYER) && rec.payer_hash !== payerHashOf(rec.payer_salt, '0x' + 'ee'.repeat(20)))
    const n = await fetch(`${o}${KEY30_PATH}`, { headers: { 'x-payment': H('nopayer') } })
    const nb = await n.json()
    check('a settled payment the module names no payer for (v1 header): no key written, 503 payer_unknown with the ref and the code payment_unknown (money taken, do not pay again), an ALERT', n.status === 503 && nb.key_status === 'payer_unknown' && nb.code === 'payment_unknown' && nb.ref === '6f'.repeat(16) && /never pay again/.test(nb.error) && Number(n.headers.get('retry-after')) > 0 && !nb.key && !readKeysFile(dir).keys.some((k) => k.paid_ref === '6f'.repeat(16)) && logs.some((l) => /ALERT 30-day key not written for ref 6f/.test(l)), `${n.status}`)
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
  const a = issueKey30({ payer: PAYER, dir, ref: REF, now: NOW })
  markKey30Delivered({ dir, ref: REF, id: a.record.id, hash: a.record.hash, now: NOW })
  const b = issueKey30({ payer: PAYER, dir, ref: REF, now: NOW })
  const j = JSON.parse(fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8'))
  check('first: a key; delivered, then again: already, the same id; the owner\'s keys and fields kept', 'key' in a && 'already' in b && b.id === a.record.id && j.keys.length === 2 && j.note === 'kept' && j.keys[0].name === 'owner key')
  let threw = null
  try { issueKey30({ payer: PAYER, dir, ref: 'not-a-ref', now: NOW }) } catch (e) { threw = e.message }
  check('a ref that is not 32 hex is refused', /32 hex/.test(String(threw)))
  fs.writeFileSync(path.join(dir, KEYS_FILE + '.lock'), '')
  let busy = null
  try { issueKey30({ payer: PAYER, dir, ref: 'ef'.repeat(16), now: NOW }) } catch (e) { busy = e.message }
  check('a held lock: it throws (the route answers "send the same request again"), nothing written', /lock/.test(String(busy)) && JSON.parse(fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8')).keys.length === 2, String(busy))
  check('the answer for "already" carries no key', !('key' in key30Answer({ already: true, id: 'x' }, REF).body))
}

console.log('a key issued and not received is replaced only at the buyer\'s ask, not sooner than the gap; a delivered one never is')
{
  const dir = path.join(tmp, 'reissue')
  fs.mkdirSync(dir, { recursive: true })
  const a = issueKey30({ payer: PAYER, dir, ref: REF, now: NOW })
  const before = fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8')
  const plain = issueKey30({ payer: PAYER, dir, ref: REF, now: NOW + 3600e3 })
  check('a plain retry of a key not received: "not received", no new key, the file not rewritten', 'notReceived' in plain && fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8') === before && key30Answer(plain, REF).status === 409 && key30Answer(plain, REF).body.key_status === 'not_received' && /X-POS-Reissue: 1/.test(key30Answer(plain, REF).body.error))
  const soon = issueKey30({ payer: PAYER, dir, ref: REF, now: NOW + KEY30_REISSUE_GAP_MS - 1000, reissue: true })
  check('...a re-issue asked within the gap: 429 wait with its seconds, the file not rewritten', 'wait' in soon && soon.wait === 1 && key30Answer(soon, REF).status === 429 && key30Answer(soon, REF).body.key_status === 'reissue_wait' && fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8') === before)
  const b = issueKey30({ payer: PAYER, dir, ref: REF, now: NOW + 3600e3, reissue: true })
  const j = readKeysFile(dir)
  const soon2 = issueKey30({ payer: PAYER, dir, ref: REF, now: NOW + 3600e3 + 60e3, reissue: true })
  check('...the gap runs from the last key issued, not the first', 'wait' in soon2)
  check('every keyless answer of the sale carries its code and the action for it, from the shared list', [key30Answer(plain, REF), key30Answer(soon, REF), key30Answer({ already: true, id: 'x' }, REF), key30NotWritten(REF)].every((x) => typeof x.body.code === 'string' && typeof x.body.action === 'string' && x.body.action.length > 0))
  check('not delivered: the same payment gets a new key in the same record, the same expiry, the first key\'s hash gone', 'key' in b && b.reissued === true && b.key !== a.key && j.keys.length === 1 && j.keys[0].hash === hashKey(b.key) && j.keys[0].expires_at === a.record.expires_at && j.keys[0].paid_ref === REF && typeof j.keys[0].reissued_at === 'string', JSON.stringify(j.keys[0]).slice(0, 200))
  check('...and the answer says it was issued again', key30Answer(b, REF).body.reissued === true && key30Answer(a, REF).body.reissued === undefined)
  check('a replacement keeps the key\'s id (its sessions and freeze stay its own), with a new secret', b.record.id === a.record.id && b.record.hash !== a.record.hash)
  check('noting delivery: only the record of that id and key, once', markKey30Delivered({ dir, ref: REF, id: a.record.id, hash: a.record.hash, now: NOW }) === false && markKey30Delivered({ dir, ref: REF, id: b.record.id, hash: b.record.hash, now: NOW }) === true && markKey30Delivered({ dir, ref: REF, id: b.record.id, hash: b.record.hash, now: NOW }) === false)
  check('...a key issued again keeps the paying wallet\'s salt and hash, so the payer still starts its sessions', readKeysFile(dir).keys[0].payer_salt === a.record.payer_salt && readKeysFile(dir).keys[0].payer_hash === payerHashOf(a.record.payer_salt, PAYER))
  let noPayer = null
  try { issueKey30({ dir, ref: 'fe'.repeat(16), now: NOW }) } catch (e) { noPayer = e.message }
  check('a key without its paying wallet is never issued (it could start no session)', /paying wallet/.test(String(noPayer)) && !readKeysFile(dir).keys.some((k) => k.paid_ref === 'fe'.repeat(16)))
  const c = issueKey30({ payer: PAYER, dir, ref: REF, now: NOW + 7200e3, reissue: true })
  check('delivered: the same payment is "already", even asked for a re-issue, no key, and the file is unchanged', 'already' in c && readKeysFile(dir).keys[0].hash === hashKey(b.key))
  // A replacement never undoes what is noted on the key (coordinator audit, 19.12, r6).
  {
    const d = path.join(tmp, 'reissue-held')
    const put = (ref, extra) => {
      const x = issueKey30({ payer: PAYER, dir: d, ref, now: NOW })
      const j = readKeysFile(d)
      fs.writeFileSync(path.join(d, KEYS_FILE), JSON.stringify({ ...j, keys: j.keys.map((k) => (k.paid_ref === ref ? { ...k, ...extra } : k)) }))
      return x
    }
    const fz = put('a1'.repeat(16), { frozen_at: '2026-12-18T00:00:00.000Z' })
    const rv = put('a2'.repeat(16), { revoked_at: '2026-12-18T00:00:00.000Z' })
    const mem = put('a3'.repeat(16), {})
    const th = put('a4'.repeat(16), { thawed_at: '2026-12-18T01:00:00.000Z' })
    const later = NOW + 3600e3
    const a1 = issueKey30({ payer: PAYER, dir: d, ref: 'a1'.repeat(16), now: later, reissue: true })
    const a2 = issueKey30({ payer: PAYER, dir: d, ref: 'a2'.repeat(16), now: later, reissue: true })
    const a3 = issueKey30({ payer: PAYER, dir: d, ref: 'a3'.repeat(16), now: later, reissue: true, isFrozen: (id) => id === mem.record.id })
    const a4 = issueKey30({ payer: PAYER, dir: d, ref: 'a4'.repeat(16), now: later, reissue: true })
    const rec = (ref) => readKeysFile(d).keys.find((k) => k.paid_ref === ref)
    check('a frozen key is not replaced: frozen, its record unchanged, 403 frozen', 'frozen' in a1 && rec('a1'.repeat(16)).hash === fz.record.hash && key30Answer(a1, REF).status === 403 && key30Answer(a1, REF).body.key_status === 'frozen')
    check('a revoked key is not replaced: revoked, its record unchanged, 403 revoked', 'revoked' in a2 && rec('a2'.repeat(16)).hash === rv.record.hash && key30Answer(a2, REF).body.key_status === 'revoked')
    check('a key frozen only by this process is not replaced either', 'frozen' in a3 && rec('a3'.repeat(16)).hash === mem.record.hash)
    check('a replacement keeps the id, the first created_at and what the owner noted (thawed_at)', 'key' in a4 && a4.record.id === th.record.id && rec('a4'.repeat(16)).thawed_at === '2026-12-18T01:00:00.000Z' && rec('a4'.repeat(16)).created_at === th.record.created_at && rec('a4'.repeat(16)).hash !== th.record.hash)
    check('...and the probe the route runs before a signature says the same, changing nothing', key30ReissueHeld({ dir: d, ref: 'a1'.repeat(16), now: later }).frozen === true && key30ReissueHeld({ dir: d, ref: 'a2'.repeat(16), now: later }).revoked === true && key30ReissueHeld({ dir: d, ref: 'a4'.repeat(16), now: later }).wait > 0 && key30ReissueHeld({ dir: d, ref: 'ff'.repeat(16), now: later }) === null)
  }
  // Through the route: the process stopped between the write and the answer (a key on file, never delivered).
  const routeDir = path.join(tmp, 'reissue-route')
  fs.mkdirSync(routeDir, { recursive: true })
  const lost = issueKey30({ payer: PAYER, dir: routeDir, ref: REF, now: NOW })
  let clock = NOW
  await serve(fakeX402().mod, routeDir, async (o) => {
    const r0 = await fetch(`${o}${KEY30_PATH}`, pay('ok')), b0 = await r0.json()
    check('the same payment after a key was written and never delivered: 409 not_received, no key, the ref', r0.status === 409 && b0.key_status === 'not_received' && !('key' in b0) && b0.ref === REF && readKeysFile(routeDir).keys[0].hash === lost.record.hash, `${r0.status}`)
    const w = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('ok'), 'x-pos-reissue': '1' } })
    const wj = await w.json()
    check('a re-issue asked at once: 429 with Retry-After and reissue_wait, said before any signature is asked for (no challenge)', w.status === 429 && Number(w.headers.get('retry-after')) > 0 && wj.key_status === 'reissue_wait' && !('nonce' in wj), `${w.status}`)
    clock = NOW + KEY30_REISSUE_GAP_MS
    const bare = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('ok'), 'x-pos-reissue': '1' } })
    const bj = await bare.json()
    check('a re-issue without the payer\'s signature: 401 with a challenge naming the payment, the site and the route, nothing issued', bare.status === 401 && bj.key_status === 'reissue_signature_required' && bj.message.startsWith(`proofofstock.com asks you to sign with the wallet that paid for payment ${REF},`) && bj.message.includes('URI: https://proofofstock.com/api/key30') && readKeysFile(routeDir).keys[0].hash === lost.record.hash, JSON.stringify(bj).slice(0, 200))
    const stranger = await reissueSigned(`${o}${KEY30_PATH}`, { 'payment-signature': H('ok') }, OTHER_SK)
    check('...signed by another wallet: 401 not_the_payer, nothing issued', stranger.status === 401 && (await stranger.json()).key_status === 'not_the_payer' && readKeysFile(routeDir).keys[0].hash === lost.record.hash)
    const r1 = await reissueSigned(`${o}${KEY30_PATH}`, { 'payment-signature': H('ok') })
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
  const h = (extra = {}) => ({ headers: { 'payment-signature': H('ok'), 'x-pos-claim': C, ...extra } })
  await serve(fakeX402().mod, dir, async (o, logs) => {
    const r1 = await fetch(`${o}${KEY30_PATH}`, h()), b1 = await r1.json()
    await new Promise((res) => setTimeout(res, 100))
    check('a claimed payment: 200 with the key, and not noted as delivered by the answer leaving (a proxy may hold a reloaded tab\'s connection)', r1.status === 200 && KEY_RE.test(b1.key) && !readKeysFile(dir).keys[0].delivered_at, `${r1.status}`)
    const file0 = fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8')
    for (let i = 0; i < 3; i++) await fetch(`${o}${KEY30_PATH}`, h())
    const r1b = await fetch(`${o}${KEY30_PATH}`, h()), b1b = await r1b.json()
    check('...the same payment and claim again before the receipt, four times: 409 not_received each time, the keys file never rewritten, the first key still the live one', r1b.status === 409 && b1b.key_status === 'not_received' && fs.readFileSync(path.join(dir, KEYS_FILE), 'utf8') === file0, `${r1b.status}`)
    clock = NOW + KEY30_REISSUE_GAP_MS
    const r2 = await reissueSigned(`${o}${KEY30_PATH}`, h().headers), b2 = await r2.json()
    check('...asked for a new key: a new key in its place, reissued', r2.status === 200 && KEY_RE.test(b2.key) && b2.key !== b1.key && b2.reissued === true && readKeysFile(dir).keys.length === 1)
    const old = await fetch(`${o}${KEY30_PATH}`, h({ 'x-pos-key-received': b1.key })), ob = await old.json()
    check('...the replaced key sent back: 409 not_this_key, nothing noted', old.status === 409 && ob.key_status === 'not_this_key' && !readKeysFile(dir).keys[0].delivered_at, `${old.status}`)
    const got = await fetch(`${o}${KEY30_PATH}`, h({ 'x-pos-key-received': b2.key })), gb = await got.json()
    const rec = readKeysFile(dir).keys[0]
    check('...the live key sent back: 200 received, delivered_at noted, the key in no log', got.status === 200 && gb.received === true && typeof rec.delivered_at === 'string' && rec.hash === hashKey(b2.key) && !logs.some((l) => l.includes(b2.key) || l.includes(b1.key)), `${got.status}`)
    const r3 = await fetch(`${o}${KEY30_PATH}`, h())
    check('...then the same payment again: 409 already shown, never a third key', r3.status === 409 && readKeysFile(dir).keys[0].hash === hashKey(b2.key))
    const noClaim = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('ok'), 'x-pos-key-received': b2.key } })
    check('a key sent back without a claim is not a receipt: the usual answer (409 here)', noClaim.status === 409 && (await noClaim.json()).key_status === 'already_shown')
    const bad = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('ok'), 'x-pos-claim': 'zz' } })
    check('a malformed X-POS-Claim: 400 bad_arguments before any payment is read, nothing bought', bad.status === 400 && (await bad.json()).code === 'bad_arguments')
    const empty = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('ok'), 'x-pos-claim': '' } })
    check('an X-POS-Claim sent empty: 400 as well, never read as "no claim"', empty.status === 400 && (await empty.json()).code === 'bad_arguments', String(empty.status))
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
  const page = ({ answers, storage, offer = OFFER, wallet = true, hash = '', fold = { open: false } }) => {
    const el = (attrs = {}, kids = {}) => ({ hidden: true, disabled: false, textContent: '', bad: false, attrs, kids, listeners: {},
      classList: { toggle (c, v) { if (c === 'bad') this.owner.bad = Boolean(v) } },
      addEventListener (t, f) { this.listeners[t] = f }, getAttribute (n) { return this.attrs[n] ?? null }, querySelector (q) { return this.kids[q] ?? null } })
    const go = el(), status = el(), out = el(), keyEl = el(), copy = el()
    status.classList.owner = status
    const box = el({ 'data-buy-key': 'api/key30', 'data-pay-to': PAY_TO, 'data-atomic': '50000000', 'data-chain': '8453', 'data-asset': USDC }, { '[data-buy]': go, '[data-buy-status]': status, '[data-buy-out]': out, '[data-key]': keyEl, '[data-copy-key]': copy })
    box.closest = (q) => (q === 'details[data-key-offer]' ? fold : null)
    const st = { signs: 0, paid: [], offers: 0, go, status, keyEl, out, fold }
    const queue = [...answers]
    const fetchFake = async (url, init) => {
      const h = (init && init.headers) || {}
      if (!h['payment-signature']) { st.offers++; return { status: 402, json: async () => offer, headers: { get: () => null } } }
      st.paid.push({ header: h['payment-signature'], claim: h['x-pos-claim'], received: h['x-pos-key-received'], reissue: h['x-pos-reissue'], rnonce: h['x-pos-reissue-nonce'], rsig: h['x-pos-reissue-signature'] })
      if (!queue.length) return new Promise(() => {})
      const a = queue.shift()
      if (a === 'throw') throw new TypeError('Failed to fetch')
      return { status: a.status, json: async () => { if (a.text !== undefined) throw new SyntaxError('not JSON'); return a.body }, headers: { get: (n) => (a.headers || {})[n] ?? null } }
    }
    const ethereum = { request: async ({ method, params }) => {
      if (method === 'personal_sign') { st.personal = [...(st.personal || []), params[0]]; return '0x' + 'cd'.repeat(65) }
      if (method === 'eth_requestAccounts') return ['0x' + '11'.repeat(20)]
      if (method === 'eth_chainId') return '0x2105'
      if (method === 'eth_signTypedData_v4') { st.signs++; return '0x' + 'ab'.repeat(65) }
      throw new Error('unexpected ' + method)
    } }
    const sessionStorage = { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) }
    const ctx = vm.createContext({ document: { querySelector: (q) => (q === '[data-buy-key]' ? box : null) }, window: { ethereum: wallet ? ethereum : undefined, sessionStorage, location: { hash }, addEventListener: () => {} }, fetch: fetchFake, crypto: globalThis.crypto, TextEncoder, btoa, navigator: {}, setTimeout: (f) => setImmediate(f), Promise, Date, JSON, Math, Number, String, Uint8Array, Error })
    vm.runInContext(BUY_JS, ctx)
    return st
  }
  // A click whose handler throws is a failure of the script, said by the check that follows, never a crash of this file.
  const click = async (st) => { try { await st.go.listeners.click() } catch (e) { st.threw = e } }
  const settled = async (st, ok) => { for (let i = 0; i < 5000 && !ok(); i++) await new Promise((r) => setImmediate(r)) }
  const SHAPE = (j) => ({ status: 200, body: { key: MINTED, ref: REF, ...j } })
  const GOT = { status: 200, body: { received: true, ref: REF, key_status: 'received' } }
  const asks = (st) => st.paid.filter((p) => !p.received)

  // The folded card (owner, 20.12): opened by the #key30 link, by a payment kept in this tab, and by anything the
  // purchase says or shows; the load-time "no wallet" line alone leaves it folded.
  {
    const open = (o) => page({ answers: [], storage: new Map(), ...o }).fold.open
    const kept = new Map([['pos-key30-payment', JSON.stringify({ route: 'api/key30', header: 'h', claim: 'a'.repeat(64) })]])
    check('the folded card: the #key30 link opens it, a plain visit with no wallet leaves it folded, a payment kept in this tab opens it',
      open({ hash: '#key30', wallet: false }) === true && open({ wallet: false }) === false && open({ storage: kept, wallet: false }) === true)
    // The paid request never answers: only the status is shown, no key yet.
    const st = page({ storage: new Map(), answers: [] })
    const before = st.fold.open
    st.go.listeners.click().catch(() => {})
    await settled(st, () => st.paid.length >= 1)
    check('...a purchase started in a folded card opens it at its first status, so nothing it says is hidden', before === false && st.fold.open === true && st.status.hidden === false && st.out.hidden === true)
  }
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
  // A new key is signed for by the paying wallet (coordinator audit, 19.12): the server's challenge, personal_sign, the
  // same request with the proof; never the payment signed again.
  {
    const storage = new Map()
    const st = page({ storage, answers: [SHAPE({})] })
    await click(st)
    await settled(st, () => st.paid.length >= 2)
    const MSG = 'proofofstock.com asks you to sign with the wallet that paid for payment ' + REF
    const NONCE = '9'.repeat(60)
    const again = page({ storage, answers: [{ status: 409, body: { code: 'refused', key_status: 'not_received', ref: REF } }, { status: 401, body: { code: 'refused', key_status: 'reissue_signature_required', ref: REF, nonce: NONCE, message: MSG } }, SHAPE({ reissued: true }), GOT] })
    await settled(again, () => again.go.hidden === false && again.go.disabled === false)
    await click(again)
    await settled(again, () => storage.size === 0)
    check('the buyer asks for a new key: the server\'s message is signed with personal_sign, and the same payment is asked again with the proof; the payment is never signed again', (again.personal || []).length === 1 && again.personal[0] === '0x' + Buffer.from(MSG, 'utf8').toString('hex') && again.paid[2]?.reissue === '1' && again.paid[2]?.rnonce === NONCE && again.paid[2]?.rsig === '0x' + 'cd'.repeat(65) && again.paid[2]?.header === again.paid[0]?.header && again.keyEl.textContent === MINTED && again.signs === 0, JSON.stringify(again.paid.map((p) => [p.reissue, Boolean(p.rnonce)])))
    const refused = page({ storage: new Map(storage.size ? storage : [['pos-key30-payment', JSON.stringify({ route: 'api/key30', header: again.paid[0].header, claim: again.paid[0].claim })]]), answers: [{ status: 409, body: { code: 'refused', key_status: 'not_received', ref: REF } }, { status: 401, body: { code: 'refused', key_status: 'reissue_signature_required', ref: REF, nonce: NONCE, message: MSG } }, { status: 401, body: { code: 'refused', key_status: 'not_the_payer', error: 'this signature is not from the wallet that paid for this payment', ref: REF } }] })
    await settled(refused, () => refused.go.hidden === false && refused.go.disabled === false)
    await click(refused)
    await settled(refused, () => refused.paid.length >= 3 && refused.go.disabled === false)
    check('...signed by another wallet: it says so and that the earlier key still works, offers to try again, asks nothing more', /not from the wallet that paid/.test(refused.status.textContent) && /still works/.test(refused.status.textContent) && refused.paid.length === 3)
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
    const box = (page.match(/<section class="ir-key"[^>]*>[\s\S]*?<\/section>/) || [''])[0]
    check('the key card is folded until asked for: a closed details carries the #key30 anchor, its summary names the price', /<details class="ir-key-offer" id="key30" data-key-offer>\s*<summary class="ir-key-offer-open">Older look-alikes: get a 30-day key, 50 USDC<\/summary>\s*<section class="ir-key" aria-labelledby/.test(page) && (page.match(/id="key30"/g) || []).length === 1)
    check('the order summary names the price and network, with no renewal or account', ['Price</dt><dd>50 USDC', 'Network</dt><dd>Base', 'Renewal</dt><dd>None', 'Account</dt><dd>None'].every((item) => box.includes(item)))
    check('the order card explains the three steps, says before payment that a smart wallet cannot use the key, and puts the payee then status just after Buy', /<ol class="ir-order-steps">\s*<li>Connect a plain wallet <span>\(MetaMask, Rabby, Coinbase Wallet\)\. The key works only with signatures from the wallet that paid: a smart \(contract\) wallet can't use it\.<\/span><\/li>\s*<li>Sign the 50 USDC payment<\/li>\s*<li>Copy your key <span>\(shown once\)<\/span><\/li>/.test(box) && /data-buy>Buy for 50 USDC<\/button>\s*<p class="ir-buy-payee">Pays to <code>0x[0-9a-fA-F]{40}<\/code> on Base<\/p>\s*<p [^>]+data-buy-status role="status"/.test(box))
    const details = (box.match(/<details class="ir-order-details">\s*<summary>Details<\/summary>([\s\S]*?)<\/details>/) || [])[1] || ''
    check('the Buy button names the price; the full payee sits right under it, before the wallet', /<button type="button" class="ir-buy-go" data-buy>Buy for 50 USDC<\/button>/.test(box) && box.includes(`Pays to <code>${PAY_TO}</code>`) && box.includes(`data-pay-to="${PAY_TO}"`) && /data-atomic="50000000"/.test(box) && /data-chain="8453"/.test(box))
    check('the use line beside the key, and Details lists x402, help and free checks', box.includes(KEY30_USE_LINE) && /Help: <a href="mailto:hello@proofofstock\.com/.test(details) && details.includes('Agents buy the same key over x402 at <code>/api/key30</code>') && details.includes('/api/verify?addresses='))
    check('mainnet says no test network', !/Base Sepolia|ir-testnet/.test(box))
    check('the page\'s own last line says what the wallet is asked for, instead of "never asks for a wallet"', /asks a wallet only to sign: the 30-day key(&#39;|')s payment when you press Buy, then messages that move no funds \(personal_sign\) to start or renew a session of that key or to replace a key that did not reach you\./.test(page) && !/for one thing only/.test(page), (page.match(/class="st-note">[^<]*/) || [''])[0])
    const src = page.match(/<script src="(buy-key\.js\?v=[0-9a-f]+)" defer><\/script>/)
    check('the Buy script is on the page, same origin, versioned', Boolean(src))
    const js = await (await fetch(`${o}/${src ? src[1] : 'buy-key.js'}`)).text()
    check('the Buy script asks the route for its 402, checks it, and signs with the wallet only (no key held, no localStorage)', /eth_signTypedData_v4/.test(js) && /TransferWithAuthorization/.test(js) && /payment-signature/.test(js) && /String\(a\.amount\) !== wantAtomic/.test(js) && /toLowerCase\(\) !== payTo/.test(js) && !/localStorage|console\.|privateKey|mnemonic|seed phrase/i.test(js) && /data-asset/.test(js))
    const qrSrc = page.match(/<script src="(key-qr\.js\?v=[0-9a-f]+)" defer><\/script>/)
    const qrPayload = box.match(/data-key-qr="([^"]+)"/)?.[1]
    const pageUrl = 'https://proofofstock.com/impostors#key30'
    check('the QR opens only the HTTPS order card, without a payment URI or payee', qrPayload === pageUrl && !/ethereum:/i.test(qrPayload) && !qrPayload.toLowerCase().includes(PAY_TO.toLowerCase()))
    check('the QR has an accessible name and loads through a versioned same-origin script before Buy', Boolean(qrSrc && src && qrSrc.index < src.index) && box.includes('aria-label="QR code: open this page on your phone"'))
    const qrResponse = await fetch(`${o}/${qrSrc?.[1] || 'key-qr.js'}`)
    const qrJs = await qrResponse.text()
    const pixels = new Set()
    const canvas = { getContext: () => ({ fillRect: (x, y, width, height) => { if (width === 4 && height === 4) pixels.add(`${x},${y}`) } }) }
    const phone = { hidden: true, getAttribute: () => qrPayload, querySelector: () => canvas }
    const button = { addEventListener () {} }
    const selectors = { '[data-buy]': button, '[data-buy-status]': { classList: { toggle () {} } }, '[data-buy-out]': {}, '[data-key]': {} }
    const attrs = { 'data-buy-key': 'api/key30', 'data-pay-to': PAY_TO, 'data-atomic': '50000000', 'data-chain': '8453', 'data-asset': USDC }
    const order = { getAttribute: (name) => attrs[name], querySelector: (name) => selectors[name] }
    const ctx = vm.createContext({ window: {}, URL, TextEncoder, document: { querySelector: (name) => name === '[data-buy-key]' ? order : name === '[data-key-qr]' ? phone : null } })
    if (qrResponse.ok) vm.runInContext(qrJs, ctx)
    vm.runInContext(js, ctx)
    // Read the byte segment back from the rendered version 4 matrix (level L, mask 0).
    const size = 33
    const bits = []
    const reserved = (x, y) => x === 6 || y === 6 || (x < 9 && y < 9) || (x >= 25 && y < 9) || (x < 9 && y >= 25) || (x >= 24 && x <= 28 && y >= 24 && y <= 28)
    for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right--
      for (let row = 0; row < size; row++) {
        const y = up ? size - 1 - row : row
        for (const x of [right, right - 1]) {
          if (!reserved(x, y)) bits.push(+pixels.has(`${4 * (x + 4)},${4 * (y + 4)}`) ^ +((x + y) % 2 === 0))
        }
      }
    }
    const readBits = (offset, width) => parseInt(bits.slice(offset, offset + width).join(''), 2)
    const decoded = Buffer.from(Array.from({ length: readBits(4, 8) }, (_, i) => readBits(12 + 8 * i, 8))).toString('utf8')
    check('the rendered QR byte segment decodes to the page URL', !phone.hidden && canvas.width === 164 && readBits(0, 4) === 4 && decoded === pageUrl, decoded)
    check('the page names the USDC contract the Buy script holds the offer to', box.includes(`data-asset="${USDC}"`))
  })
}

console.log('the Buy script: a session for the key shown, signed by the same wallet, against the real route, the key and token kept nowhere')
{
  // The real button against the real route (coordinator audit, 19.12, r7: a nonce check of the wrong length made the
  // button fail every time, and a stand-in server agreed with it). The wallet signs with the paying key.
  const dir = path.join(tmp, 'buy-session')
  fs.mkdirSync(dir, { recursive: true })
  const issued = issueKey30({ payer: PAYER, dir, ref: 'b5'.repeat(16), now: NOW })
  let t = NOW
  await serve(fakeX402().mod, dir, async (o) => {
    const el = (kids = {}) => ({ hidden: true, disabled: false, textContent: '', listeners: {}, attrs: {}, kids, classList: { toggle () {} },
      addEventListener (tp, f) { this.listeners[tp] = f }, getAttribute (n) { return this.attrs[n] ?? null }, querySelector (q) { return this.kids[q] ?? null } })
    const go = el(), status = el(), out = el(), keyEl = el(), copy = el(), sBtn = el(), sOut = el(), sEl = el(), sCopy = el()
    keyEl.textContent = issued.key
    const box = el({ '[data-buy]': go, '[data-buy-status]': status, '[data-buy-out]': out, '[data-key]': keyEl, '[data-copy-key]': copy, '[data-start-session]': sBtn, '[data-session-out]': sOut, '[data-session]': sEl, '[data-copy-session]': sCopy })
    box.attrs = { 'data-buy-key': 'api/key30', 'data-pay-to': PAY_TO, 'data-atomic': '50000000', 'data-chain': '8453', 'data-asset': USDC }
    const calls = [], signed = []
    const fetchReal = async (url, init) => {
      calls.push({ url, body: init && init.body ? JSON.parse(init.body) : null })
      return fetch(`${o}/${url}`, init)
    }
    const ethereum = { request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts') return [PAYER.toLowerCase()]
      if (method === 'personal_sign') { const msg = Buffer.from(String(params[0]).slice(2), 'hex').toString('utf8'); signed.push(msg); return signDigest(personalDigest(msg), SK) }
      throw new Error('unexpected ' + method)
    } }
    const storage = new Map()
    const timers = []
    const ctx = vm.createContext({ document: { querySelector: (q) => (q === '[data-buy-key]' ? box : null) }, window: { ethereum, sessionStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) } }, fetch: fetchReal, crypto: globalThis.crypto, TextEncoder, btoa, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length }, clearTimeout: () => {}, Date: { now: () => t, parse: Date.parse }, navigator: {} })
    vm.runInContext(BUY_JS, ctx)
    await sBtn.listeners.click()
    const first = sEl.textContent
    const cid = calls[0]?.body?.client
    const CASES = `${o}/api/history/cases?chain=base&since=2026-11-25T00:00:00Z`
    const used = await fetch(CASES, { headers: { 'x-pos-key': first } })
    check('the session button, against the real route: a challenge asked with this tab\'s client id, signed with personal_sign by the paying wallet, a session token shown that the data routes take', /^pos_ps_/.test(first) && used.status === 200 && calls.length === 2 && calls.every((c) => c.url === 'api/key30/session') && /^[0-9a-f]{32}$/.test(String(cid)) && calls[1].body.client === cid && signed.length === 1 && signed[0].includes(`Client: ${cid}`) && /^[0-9a-f]{60}$/.test(calls[1].body.nonce), `${status.textContent} ${used.status}`)
    const renew = timers.filter((x) => x.ms > 0).pop()
    check('...and sets its own renewal five minutes before the hour is out', Boolean(renew) && renew.ms === 55 * 60e3, JSON.stringify(timers.map((x) => x.ms)))
    t += 55 * 60e3
    if (renew) await renew.f()
    const second = sEl.textContent
    const old = await fetch(CASES, { headers: { 'x-pos-key': first } })
    check('...which, when it fires, signs a new challenge with the same wallet and client id, with no click: a new token, the old one replaced', signed.length === 2 && calls.length === 4 && calls[2].body.client === cid && second !== first && /^pos_ps_/.test(second) && old.status === 401 && /renewed/.test(status.textContent), status.textContent)
    check('...and shows the session token, storing neither it nor the key', sOut.hidden === false && ![...storage.values()].some((v) => String(v).includes(second) || String(v).includes(issued.key)))
  }, () => t)
}

console.log('one consumer per key: a freeze the record cannot take, a frozen key never replaced, a revoked key\'s session')
{
  const dir = path.join(tmp, 'freeze-unwritten')
  fs.mkdirSync(dir, { recursive: true })
  const outbox = path.join(tmp, 'paid-outbox-freeze.jsonl')
  const saved = process.env.STP_X402_PAID_OUTBOX
  process.env.STP_X402_PAID_OUTBOX = outbox
  // The keys file is read again at most every 10 s of the server's clock: the test moves it on where a write must show.
  let t = NOW
  const later = () => { t += 11e3 }
  try {
    await serve(fakeX402().mod, dir, async (o, logs) => {
      const cs = await fetch(`${o}${KEY30_PATH}`, pay('checksum'))
      const csRec = fs.existsSync(path.join(dir, KEYS_FILE)) ? readKeysFile(dir).keys.find((k) => k.paid_ref === '4d'.repeat(16)) : null
      check('a payer the module names in checksum case is the same wallet: the key is written and bound to it', cs.status === 200 && csRec && csRec.payer_hash === payerHashOf(csRec.payer_salt, PAYER.toLowerCase()))
      const key = (await (await fetch(`${o}${KEY30_PATH}`, pay('ok2'))).json()).key, id = key.split('_')[2]
      const S = `${o}/api/key30/session`
      const CASES = `${o}/api/history/cases?chain=base&since=2026-11-25T00:00:00Z`
      const start = async (ip) => {
        const c = await (await fetch(S, { method: 'POST', headers: { 'x-pos-key': key, 'x-real-ip': ip } })).json()
        const q = await fetch(S, { method: 'POST', headers: { 'x-pos-key': key, 'x-real-ip': ip, 'content-type': 'application/json' }, body: JSON.stringify({ nonce: c.nonce, signature: signDigest(personalDigest(c.message), SK) }) })
        return { status: q.status, j: await q.json() }
      }
      // The keys lock held by another run: the freeze cannot go into the record.
      const lock = path.join(dir, KEYS_FILE + '.lock')
      fs.writeFileSync(lock, '')
      let last = null
      for (let i = 0; i < FREEZE_AFTER + 4 && (!last || last.status === 200); i++) last = await start(i % 2 ? '198.51.100.7' : '203.0.113.9')
      const lines = fs.existsSync(outbox) ? fs.readFileSync(outbox, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'key30_frozen') : []
      check('a freeze the record cannot take (the keys lock held): 403 frozen, and the owner is still told once, the alert saying it is not written', last.status === 403 && last.j.key_status === 'frozen' && lines.length === 1 && lines[0].id === id && lines[0].written === false && lines[0].paid_ref === 'cd'.repeat(16))
      check('...the record has no freeze yet, the journal says so, and the key stays frozen in this process', !readKeysFile(dir).keys.find((k) => k.id === id).frozen_at && logs.some((l) => /ALERT the freeze of key [0-9a-f]{8} could not be written/.test(l)) && (await start('192.0.2.1')).status === 403)
      fs.unlinkSync(lock)
      await fetch(S, { method: 'POST', headers: { 'x-pos-key': key } })
      const after = fs.readFileSync(outbox, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'key30_frozen')
      check('...once the lock is free, the next request writes the freeze to the record (the owner\'s thaw can then see it), with no second alert', typeof readKeysFile(dir).keys.find((k) => k.id === id).frozen_at === 'string' && after.length === 1)
      // Thawed and frozen again: a new alert, its ref carrying the freeze's own time, never taken for the first one.
      runPartnerKey(['thaw', id, '--dir', dir], { env: {} })
      t += FREEZE_HOLD_MS + 11e3
      let again = null
      for (let i = 0; i < FREEZE_AFTER + 4 && (!again || again.status === 200); i++) again = await start(i % 2 ? '198.51.100.8' : '203.0.113.10')
      const twice = fs.readFileSync(outbox, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'key30_frozen' && e.id === id)
      check('a key frozen again after the owner thawed it is a second alert with its own ref', again.status === 403 && twice.length === 2 && twice[0].ref !== twice[1].ref && twice[0].paid_ref === twice[1].paid_ref, JSON.stringify([again.status, twice.length]))
      // A frozen key that was never received is not replaced: said before any signature is asked for.
      const lost = issueKey30({ payer: PAYER, dir, ref: 'ab'.repeat(16), now: NOW - 3600e3 })
      freezeKey30({ dir, id: lost.record.id, now: NOW })
      const rf = await fetch(`${o}${KEY30_PATH}`, { headers: { 'payment-signature': H('frozenref'), 'x-pos-reissue': '1' } })
      const rfj = await rf.json()
      check('a frozen key is never replaced, even by its payer: 403 frozen, no challenge, the record unchanged', rf.status === 403 && rfj.key_status === 'frozen' && !('nonce' in rfj) && readKeysFile(dir).keys.find((k) => k.paid_ref === 'ab'.repeat(16)).hash === lost.record.hash)
      // A session token of a key revoked (or expired) since: refused, as the key is.
      const revDir = dir
      const live = issueKey30({ payer: PAYER, dir: revDir, ref: 'ac'.repeat(16), now: NOW })
      later()
      const c = await (await fetch(S, { method: 'POST', headers: { 'x-pos-key': live.key } })).json()
      const tok = (await (await fetch(S, { method: 'POST', headers: { 'x-pos-key': live.key, 'content-type': 'application/json' }, body: JSON.stringify({ nonce: c.nonce, signature: signDigest(personalDigest(c.message), SK) }) })).json()).session
      const okBefore = (await fetch(CASES, { headers: { 'x-pos-key': tok } })).status
      runPartnerKey(['revoke', live.record.id, '--dir', revDir], { env: {} })
      later()
      const revoked = await fetch(CASES, { headers: { 'x-pos-key': tok } })
      check('a live session of a key revoked since is refused at once: 401 revoked', okBefore === 200 && revoked.status === 401 && /revoked/.test((await revoked.json()).error), `${okBefore} ${revoked.status}`)
    }, () => t)
  } finally {
    if (saved === undefined) delete process.env.STP_X402_PAID_OUTBOX
    else process.env.STP_X402_PAID_OUTBOX = saved
  }
}
console.log('one consumer per key: the sessions on their own clock')
{
  let t = NOW
  const frozenIds = []
  let writes = true
  const mk = () => createKey30Sessions({ host: 'proofofstock.com', origin: 'https://proofofstock.com', now: () => t, onFreeze: (id) => { frozenIds.push(id); return writes } })
  const ss = mk()
  const salt = 'c3'.repeat(16)
  const rec = { id: 'a1b2c3d4', payer_salt: salt, payer_hash: payerHashOf(salt, PAYER) }
  const sign = (c, sk = SK) => signDigest(personalDigest(c.message), sk)
  const go = (o = {}) => { const c = (o.ss || ss).challenge({ kind: 'session', subject: (o.rec || rec).id, ip: o.ip || '10.0.0.1' }); return (o.ss || ss).open({ record: o.rec || rec, nonce: c.nonce, signature: sign(c, o.sk), ip: o.ip || '10.0.0.1' }) }
  check('the signer of a personal_sign signature is read back, v 0/1 as 27/28', signerOf('hi', signDigest(personalDigest('hi'), SK)) === PAYER.toLowerCase() && signerOf('hi', signDigest(personalDigest('hi'), SK).slice(0, 130) + (parseInt(signDigest(personalDigest('hi'), SK).slice(130), 16) - 27).toString(16).padStart(2, '0')) === PAYER.toLowerCase())
  check('the paying wallet starts a session', go().ok === true)
  const late = ss.challenge({ kind: 'session', subject: rec.id, ip: '10.0.0.1' })
  t += 5 * 60e3 + 1
  check('a challenge signed after its five minutes: 401 bad_nonce', ss.open({ record: rec, nonce: late.nonce, signature: sign(late), ip: '10.0.0.1' }).key_status === 'bad_nonce')
  const forOther = ss.challenge({ kind: 'session', subject: 'ffffffff', ip: '10.0.0.1' })
  check('a nonce of another key: 401 bad_nonce', ss.open({ record: rec, nonce: forOther.nonce, signature: sign(forOther), ip: '10.0.0.1' }).key_status === 'bad_nonce')
  const fresh = ss.challenge({ kind: 'session', subject: rec.id, ip: '10.0.0.1' })
  const forged = fresh.nonce.slice(0, 28) + 'f'.repeat(32)
  check('a nonce not made by this process (its HMAC wrong): 401 bad_nonce', ss.open({ record: rec, nonce: forged, signature: sign({ message: fresh.message.replace(fresh.nonce, forged) }), ip: '10.0.0.1' }).key_status === 'bad_nonce')
  check('...and a nonce of another process is not ours either', ss.open({ record: rec, nonce: mk().challenge({ kind: 'session', subject: rec.id }).nonce, signature: sign(fresh), ip: '10.0.0.1' }).key_status === 'bad_nonce')
  const reissueNonce = ss.challenge({ kind: 'reissue', subject: rec.id, ip: '10.0.0.1' })
  check('a reissue challenge never starts a session (its kind is part of the nonce)', ss.open({ record: rec, nonce: reissueNonce.nonce, signature: sign(reissueNonce), ip: '10.0.0.1' }).key_status === 'bad_nonce')
  check('a record with no paying wallet starts no session: 403 no_payer_on_record, a clear code', go({ rec: { id: 'a1b2c3d4' } }).key_status === 'no_payer_on_record')
  check('a session is refused once its hour is out', (() => { const b = go(); t += SESSION_MS; const v = ss.verify(b.session); return v.ok === false && v.key_status === 'session_expired' })())
  check('a token never issued: 401, as no key of this server', ss.verify('pos_ps_a1b2c3d4_' + 'A'.repeat(43)).key_status === 'session_unknown' && ss.verify('nope').ok === false)
  // Challenges: capped per key and client, never stored, so asking many cannot push the payer's out.
  t += 120e3
  const payerC = ss.challenge({ kind: 'session', subject: rec.id, ip: '10.0.0.1' })
  let flood = 0, refused = null
  for (let i = 0; i < 500; i++) { const c = ss.challenge({ kind: 'session', subject: rec.id, ip: '10.9.' + (i >> 8) + '.' + (i & 255) }); if (c.ok) flood++ }
  for (let i = 0; i < CHALLENGES_PER_MINUTE; i++) refused = ss.challenge({ kind: 'session', subject: rec.id, ip: '10.66.0.1' })
  const over = ss.challenge({ kind: 'session', subject: rec.id, ip: '10.66.0.1' })
  check(`challenges for one key from one client are capped at ${CHALLENGES_PER_MINUTE} a minute: then 429`, refused.ok === true && over.ok === false && over.status === 429 && over.key_status === 'challenge_wait')
  check('a flood of challenges from other clients never pushes the payer\'s own challenge out: it still starts the session', flood === 500 && ss.open({ record: rec, nonce: payerC.nonce, signature: sign(payerC), ip: '10.0.0.1' }).ok === true)
  check('...and challenges never count toward a freeze', !ss.isFrozen(rec.id) && frozenIds.length === 0)
  // Renewals from the same client never count; takeovers from different clients do.
  t += 60e3
  let allOk = true
  for (let i = 0; i < FREEZE_AFTER * 3; i++) { t += 61e3 / 10; allOk = allOk && go().ok === true }
  check(`the payer renewing ${FREEZE_AFTER * 3} times within the hour from one client never freezes the key`, allOk && !ss.isFrozen(rec.id) && frozenIds.length === 0)
  let r = null
  for (let n = 0; n < FREEZE_AFTER + 3 && (!r || r.ok); n++) { t += 61e3; r = go({ ip: n % 2 ? '10.1.1.1' : '10.2.2.2' }) }
  check(`takeovers from different clients past ${FREEZE_AFTER} within an hour freeze the key once, and every session of it ends`, r.ok === false && r.key_status === 'frozen' && frozenIds.length === 1 && frozenIds[0] === rec.id && ss.isFrozen(rec.id))
  t += FREEZE_HOLD_MS + 1
  check('a freeze written to the record is held by the process only for its hold, then the record decides (a thaw on the host takes effect)', !ss.isFrozen(rec.id) && go({ rec: { ...rec, frozen_at: 'x' } }).key_status === 'frozen' && go({ ip: '10.3.3.3' }).ok === true)
  writes = false
  const ss2 = mk()
  for (let n = 0; n < FREEZE_AFTER + 3; n++) { t += 61e3; go({ ss: ss2, ip: n % 2 ? '10.4.4.4' : '10.5.5.5' }) }
  t += 24 * 3600e3
  check('a freeze the record could not take is held by the process until it restarts', ss2.isFrozen(rec.id))
  const t2 = mk()
  for (let i = 0; i < FREEZE_AFTER + 3; i++) { go({ ss: t2, ip: i % 2 ? '10.6.6.6' : '10.7.7.7' }); t += FREEZE_WINDOW_TEST_MS }
  check('takeovers spread wider than the hour never freeze', !t2.isFrozen(rec.id))
  // A replaced key keeps its id: its live session ends, and its count toward a freeze is never reset.
  {
    let u = NOW
    const fz = []
    let w = false
    const s3 = createKey30Sessions({ host: 'proofofstock.com', origin: 'https://proofofstock.com', now: () => u, onFreeze: (id) => { fz.push(id); return w } })
    const g = (ip) => { const c = s3.challenge({ kind: 'session', subject: rec.id, ip }); return s3.open({ record: rec, nonce: c.nonce, signature: sign(c), ip }) }
    let tok = null
    for (let n = 0; n <= FREEZE_AFTER; n++) { u += 61e3; tok = g(n % 2 ? '10.8.8.8' : '10.9.9.9').session }
    check('the key\'s replacement ends its live session at once', s3.endSessions(rec.id) === true && s3.verify(tok).key_status === 'session_replaced')
    u += 61e3
    g('10.8.8.8')
    u += 61e3
    const f = g('10.9.9.9')
    check('...and keeps its count toward a freeze: the next takeover after it still freezes the key', f.ok === false && f.key_status === 'frozen' && fz.length === 1)
    // The record could not be written: held, and written again until it is.
    check('...a freeze not written is held by this process and retried; once written, the record decides after the hold', s3.isFrozen(rec.id) && s3.retryFreezes() === 1 && (w = true) && s3.retryFreezes() === 0 && fz.length === 3 && (u += FREEZE_HOLD_MS + 1) && !s3.isFrozen(rec.id))
    const rn = s3.challenge({ kind: 'reissue', subject: REF, ip: '10.0.0.1' })
    const first = s3.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rn.nonce, signature: sign(rn) })
    check('a reissue proof given back (its answer not written) is good again until its end; never otherwise', first.ok === true && s3.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rn.nonce, signature: sign(rn) }).key_status === 'bad_nonce' && s3.release(rn.nonce) === true && s3.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rn.nonce, signature: sign(rn) }).ok === true)
  }
  // A client that names itself in the signed challenge is one consumer from any address (outside review, 19.12, r7).
  {
    let u = NOW
    const fz = []
    const s4 = createKey30Sessions({ host: 'proofofstock.com', origin: 'https://proofofstock.com', now: () => u, onFreeze: (id) => { fz.push(id); return true } })
    const CID = 'agent-' + 'a'.repeat(20), OTHER = 'agent-' + 'b'.repeat(20)
    const g = (ip, client) => { const c = s4.challenge({ kind: 'session', subject: rec.id, ip, client }); return c.ok ? s4.open({ record: rec, nonce: c.nonce, signature: sign(c), ip, client }) : c }
    const c0 = s4.challenge({ kind: 'session', subject: rec.id, ip: '10.0.0.1', client: CID })
    check('the client id is named in the text signed', c0.message.includes(`\nClient: ${CID}\n`))
    check('...and a challenge asked with one client id opens no session for another or none', s4.open({ record: rec, nonce: c0.nonce, signature: sign(c0), ip: '10.0.0.1', client: OTHER }).key_status === 'bad_nonce')
    check('a malformed client id: 400 bad_client', s4.challenge({ kind: 'session', subject: rec.id, ip: '10.0.0.1', client: 'short' }).key_status === 'bad_client')
    u += 600e3
    let same = true
    for (let n = 0; n < FREEZE_AFTER + 3; n++) { u += 61e3; same = same && g(n % 2 ? '2001:db8::1' : '192.0.2.10', CID).ok === true }
    check('one client id renewing from changing addresses (dual stack, rotating egress) never counts as a takeover', same && fz.length === 0)
    let r = null
    for (let n = 0; n < FREEZE_AFTER + 3 && (!r || r.ok); n++) { u += 61e3; r = g('192.0.2.10', n % 2 ? CID : OTHER) }
    check('...while two client ids from one address do', r.ok === false && r.key_status === 'frozen' && fz.length === 1)
    // Spent nonces are held for five minutes and capped: past the cap a session waits (503 busy), never forgets one.
    const s5 = createKey30Sessions({ host: 'proofofstock.com', origin: 'https://proofofstock.com', now: () => u, spentMax: 2 })
    const g5 = (ip) => { const c = s5.challenge({ kind: 'session', subject: rec.id, ip }); return s5.open({ record: rec, nonce: c.nonce, signature: sign(c), ip }) }
    const ok2 = g5('10.0.0.1').ok && g5('10.0.0.1').ok
    const full = g5('10.0.0.1')
    u += 5 * 60e3 + 1
    check('spent nonces are capped: past the cap a session waits (503 busy) rather than forget one; once they age out, sessions start again', ok2 && full.status === 503 && full.key_status === 'busy' && g5('10.0.0.1').ok === true)
  }
  // The spent-nonce cap is per key too: one key using up its share leaves the others free (outside review, 19.12, r8).
  {
    let u = NOW
    const s6 = createKey30Sessions({ host: 'proofofstock.com', origin: 'https://proofofstock.com', now: () => u, spentPerKey: 2 })
    const rec2 = { id: 'b2c3d4e5', payer_salt: rec.payer_salt, payer_hash: rec.payer_hash }
    const g6 = (r, ip) => { const c = s6.challenge({ kind: 'session', subject: r.id, ip }); return s6.open({ record: r, nonce: c.nonce, signature: sign(c), ip }) }
    const two = g6(rec, '10.0.0.1').ok && g6(rec, '10.0.0.1').ok
    const third = g6(rec, '10.0.0.1')
    const other = g6(rec2, '10.0.0.1')
    u += 5 * 60e3 + 1
    check('one key\'s spent nonces are capped on their own: past its share it waits (503 busy), another key still starts, and it starts again once they age out', two && third.key_status === 'busy' && other.ok === true && g6(rec, '10.0.0.1').ok === true)
  }
  // Someone holding only the key, not the wallet, cannot use up the payer's share with bad signatures (coordinator
  // audit, 20.12): a signature that is not the payer's spends nothing of the key's, and is capped per client.
  {
    let u = NOW
    const s7 = createKey30Sessions({ host: 'proofofstock.com', origin: 'https://proofofstock.com', now: () => u, spentPerKey: 2 })
    let refused = 0, waited = null
    for (let i = 0; i < 40; i++) {
      const c = s7.challenge({ kind: 'session', subject: rec.id, ip: '10.66.' + (i >> 3) + '.' + (i & 7) })
      const r = s7.open({ record: rec, nonce: c.nonce, signature: sign(c, OTHER_SK), ip: '10.66.' + (i >> 3) + '.' + (i & 7) })
      if (r.key_status === 'not_the_payer') refused++
    }
    for (let i = 0; i <= BAD_SIGNATURES_PER_MINUTE; i++) {
      const kid = 'c0ffee' + i.toString(16).padStart(2, '0')
      const c = s7.challenge({ kind: 'session', subject: kid, ip: '10.77.0.1' })
      waited = s7.open({ record: { ...rec, id: kid }, nonce: c.nonce, signature: sign(c, OTHER_SK), ip: '10.77.0.1' })
    }
    const p1 = s7.challenge({ kind: 'session', subject: rec.id, ip: '10.0.0.1' })
    const p2 = s7.challenge({ kind: 'session', subject: rec.id, ip: '10.0.0.1' })
    const payerOk = s7.open({ record: rec, nonce: p1.nonce, signature: sign(p1), ip: '10.0.0.1' }).ok && s7.open({ record: rec, nonce: p2.nonce, signature: sign(p2), ip: '10.0.0.1' }).ok
    check('bad signatures from many clients, holding the key only, spend nothing of its share: the payer still starts its sessions', refused === 40 && payerOk)
    check(`...and one client sending more than ${BAD_SIGNATURES_PER_MINUTE} signatures that are not the payer's in a minute gets 429 signature_wait`, waited.status === 429 && waited.key_status === 'signature_wait')
    // A shared address (carrier-grade NAT): others filled its bucket, and the payer's own signature still goes through
    // (coordinator audit, 20.12, r10).
    const cg = s7.challenge({ kind: 'session', subject: 'c0ffeeff', ip: '10.77.0.1' })
    const cgOk = s7.open({ record: { ...rec, id: 'c0ffeeff' }, nonce: cg.nonce, signature: sign(cg), ip: '10.77.0.1' })
    check('...while from that same full address the payer\'s own signature still starts a session', cgOk.ok === true, JSON.stringify(cgOk).slice(0, 160))
    const rc = s7.challenge({ kind: 'reissue', subject: REF, ip: '10.0.0.2' })
    check('...a reissue challenge another wallet signed stays good for the payer', s7.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rc.nonce, signature: sign(rc, OTHER_SK), ip: '10.0.0.2' }).key_status === 'not_the_payer' && s7.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rc.nonce, signature: sign(rc), ip: '10.0.0.2' }).ok === true)
  }
  // A reissue is signed for by the payment's own payer.
  const rc = ss.challenge({ kind: 'reissue', subject: REF, ip: '10.0.0.1' })
  check('a reissue proof from another wallet: 401 not_the_payer', ss.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rc.nonce, signature: sign(rc, OTHER_SK) }).key_status === 'not_the_payer')
  const rc2 = ss.challenge({ kind: 'reissue', subject: REF, ip: '10.0.0.1' })
  check('a reissue proof from the payer: ok, once', ss.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rc2.nonce, signature: sign(rc2) }).ok === true && ss.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rc2.nonce, signature: sign(rc2) }).key_status === 'bad_nonce')
  const rc3 = ss.challenge({ kind: 'reissue', subject: 'ef'.repeat(16), ip: '10.0.0.1' })
  check('a reissue proof for another payment, or with no payer known: refused', ss.proveReissue({ ref: REF, payer: PAYER.toLowerCase(), nonce: rc3.nonce, signature: sign(rc3) }).key_status === 'bad_nonce' && ss.proveReissue({ ref: REF, payer: null, nonce: rc3.nonce, signature: sign(rc3) }).key_status === 'no_payer_on_record')
}

// The owner's keys directory is read only to the site, as on the host (stp-web cannot write /var/lib/stp-partner-keys);
// the sale writes only the sold-keys directory (owner, 20.12: the case the earlier tests missed, all of them having
// given the site one writable directory).
{
  const soldDir = path.join(tmp, 'sold-ro'), ownerDir = path.join(tmp, 'sold-ro-owner')
  const partner = newKey({ name: 'a partner', now: NOW - 86400e3 })
  writeKeysFile(ownerDir, { keys: [partner.record] })
  const snap = () => fs.readdirSync(ownerDir).map((f) => f + ':' + fs.statSync(path.join(ownerDir, f)).size + ':' + fs.statSync(path.join(ownerDir, f)).mtimeMs).join('|')
  const before = snap()
  if (process.platform !== 'win32') fs.chmodSync(ownerDir, 0o500)
  try {
    await serve(fakeX402().mod, soldDir, async (o) => {
      const offer = await fetch(`${o}${KEY30_PATH}`)
      check('with the owner\'s directory read only, the key is on sale (402)', offer.status === 402, String(offer.status))
      const paid = await fetch(`${o}${KEY30_PATH}`, pay('ok'))
      const pb = await paid.json()
      check('...a confirmed payment gets its key, written to the sold-keys directory only', paid.status === 200 && KEY_RE.test(pb.key) && readKeysFile(soldDir).keys.some((k) => k.hash === hashKey(pb.key)), JSON.stringify(pb).slice(0, 160))
      check('...and the owner\'s directory is untouched: no file added, none changed', snap() === before && !readKeysFile(ownerDir).keys.some((k) => k.source === 'x402'))
      const r = await fetch(`${o}/api/history/cases?chain=base&since=2026-11-25T00:00:00Z`, { headers: { 'x-pos-key': partner.key } })
      check('...while the owner\'s own key still opens the routes, read from its own directory', r.status === 200, String(r.status))
    }, () => NOW, { ownerDir })
  } finally { if (process.platform !== 'win32') fs.chmodSync(ownerDir, 0o700) }
  // Without a sold-keys directory nothing is sold, and the owner's directory is never used for it.
  const app = createStocksWeb({ listLocks: false, roots, now: () => NOW, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module: fakeX402().mod, signals: { dir: soldDir, keysDir: ownerDir, key30KeysDir: null } })
  const { port } = await app.start(0, '127.0.0.1')
  try {
    check('with no sold-keys directory the key is not on sale (404), though the owner\'s directory is there', (await fetch(`http://127.0.0.1:${port}/stocks${KEY30_PATH}`)).status === 404 && snap() === before)
  } finally { await app.stop() }
}

// A record in the sold-keys file can never add or override an owner's key (owner, 20.12): on an id or hash collision
// the owner's wins and the record is logged; only a sold key on a sold key's terms is taken.
{
  const ownerDir = path.join(tmp, 'collide-owner'), soldDir = path.join(tmp, 'collide-sold')
  const partner = newKey({ name: 'a partner', unitsPerMinute: 3000, now: NOW - 86400e3 })
  writeKeysFile(ownerDir, { keys: [partner.record] })
  const sold = (o = {}) => { const m = newKey({ name: '30-day key', expiresAt: new Date(NOW + SOLD_KEY_DAYS * 86400e3).toISOString(), now: NOW, source: 'x402', ...o }); return { key: m.key, record: { ...m.record, payer_salt: 'aa'.repeat(16), payer_hash: 'sha256:' + 'bb'.repeat(32), ...(o.rec || {}) } } }
  const sameId = sold({ id: partner.record.id })
  const sameHash = sold(); sameHash.record.hash = partner.record.hash
  const asOwner = sold({ source: 'owner' })
  // 35 days from its creation, though within 31 days of now: past a sold key's term on its own count.
  const tooLong = sold({ now: NOW - 10 * 86400e3, expiresAt: new Date(NOW + 25 * 86400e3).toISOString() })
  const tooFast = sold({ unitsPerMinute: 6000 })
  const manyHooks = sold({ webhooksMax: 20 })
  // Against the clock (outside review, 20.12): dated far ahead, or ending more than 31 days from now.
  const y2099 = sold({ now: Date.parse('2099-01-01T00:00:00Z'), expiresAt: '2099-01-31T00:00:00.000Z' })
  const aheadOfNow = sold({ now: NOW + 4 * 60e3, expiresAt: new Date(NOW + 4 * 60e3 + 31 * 86400e3).toISOString() })
  const tomorrow = sold({ now: NOW + 86400e3, expiresAt: new Date(NOW + 30 * 86400e3).toISOString() })
  const good = sold()
  writeKeysFile(soldDir, { keys: [sameId.record, sameHash.record, asOwner.record, tooLong.record, tooFast.record, manyHooks.record, y2099.record, aheadOfNow.record, tomorrow.record, good.record] })
  const logs = []
  const pk = createPartnerKeys({ dir: ownerDir, soldDir, now: () => NOW, log: (l) => logs.push(l) })
  const req = (k) => ({ headers: { 'x-pos-key': k } })
  const own = pk.fromRequest(req(partner.key))
  check('an owner\'s key with a sold record under its id: the owner\'s key stands, on its own terms', own.ok === true && own.key.units_per_minute === 3000 && own.key.name === 'a partner')
  check('...and the sold record\'s key under that id opens nothing', pk.fromRequest(req(sameId.key)).ok === false)
  check('a sold record carrying an owner\'s hash under a new id is left out', pk.state(sameHash.record.id) === 'unknown')
  check('sold records off a sold key\'s terms are left out: not x402, past 30 days, more units, more webhooks, dated 2099 or tomorrow, ending past 31 days from now', [asOwner, tooLong, tooFast, manyHooks, y2099, aheadOfNow, tomorrow].every((x) => pk.fromRequest(req(x.key)).ok === false && pk.state(x.record.id) === 'unknown'))
  check('...each one logged as an alert', logs.filter((l) => /\[key30-keys\] ALERT a record in the sold-keys file is left out/.test(l)).length === 9, JSON.stringify(logs).slice(0, 300))
  check('a sold key on its terms is taken, bound to its wallet (its key alone needs a session)', pk.fromRequest(req(good.key)).key_status === 'session_required' && pk.state(good.record.id) === 'active')
  check('a sold key\'s terms are pinned on their own, never the owner\'s defaults: 600 units, 3 webhooks', SOLD_UNITS_PER_MINUTE === 600 && SOLD_WEBHOOKS_MAX === 3 && good.record.webhooks_max <= SOLD_WEBHOOKS_MAX)
  // An id no key has is 'unknown' only once every keys file read; with one unread it is 'unloaded' (outside review, 20.12).
  const lone = path.join(tmp, 'state-owner-missing'), emptySold = path.join(tmp, 'state-sold-empty')
  fs.mkdirSync(emptySold, { recursive: true })
  check('an id on no file, the owner\'s file not read yet: unloaded, though the sold-keys file read', createPartnerKeys({ dir: lone, soldDir, now: () => NOW }).state('ffffffff') === 'unloaded')
  check('...both read (the sold-keys directory there, no sale yet): unknown', createPartnerKeys({ dir: ownerDir, soldDir: emptySold, now: () => NOW }).state('ffffffff') === 'unknown')
  // The owner's CLI: a sold key's id is revoked in the sold-keys directory, an owner's in the owner's; list shows both.
  const ownBefore = fs.readFileSync(path.join(ownerDir, KEYS_FILE), 'utf8')
  const rv = runPartnerKey(['revoke', good.record.id], { env: { STP_PARTNER_KEYS_DIR: ownerDir, STP_KEY30_KEYS_DIR: soldDir } })
  const ls = runPartnerKey(['list'], { env: { STP_PARTNER_KEYS_DIR: ownerDir, STP_KEY30_KEYS_DIR: soldDir } })
  check('the CLI revokes a sold key in the sold-keys directory, leaves the owner\'s file as it was, and lists both', rv.code === 0 && Boolean(readKeysFile(soldDir).keys.find((k) => k.id === good.record.id).revoked_at) && fs.readFileSync(path.join(ownerDir, KEYS_FILE), 'utf8') === ownBefore && ls.out.includes(partner.record.id) && /sold 30-day keys/.test(ls.out) && ls.out.includes(good.record.id), rv.out + ls.out.slice(0, 200))
  const rvo = runPartnerKey(['revoke', partner.record.id], { env: { STP_PARTNER_KEYS_DIR: ownerDir, STP_KEY30_KEYS_DIR: soldDir } })
  check('...and an id on both files is revoked on the owner\'s (its key), never the sold record', rvo.code === 0 && Boolean(readKeysFile(ownerDir).keys[0].revoked_at) && !readKeysFile(soldDir).keys.find((k) => k.id === partner.record.id).revoked_at)
  // A sale never draws an owner's id: its buyer would hold a key the site leaves out.
  const drawn = []
  const out = issueKey30({ dir: path.join(tmp, 'collide-sale'), ref: 'cd'.repeat(16), now: NOW, payer: PAYER.toLowerCase(), takenId: (id) => { drawn.push(id); return drawn.length <= 3 } })
  check('a sale whose drawn id is an owner\'s draws again', drawn.length === 4 && out.record.id === drawn[3] && !drawn.slice(0, 3).includes(out.record.id))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
