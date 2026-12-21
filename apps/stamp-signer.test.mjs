// apps/stamp-signer.test.mjs: the Stamp signer (evm/core/stocks/signer-core.mjs, scripts/stocks/stamp-signer.mjs) and
// the site's client (apps/stamp-signer-client.mjs). A structured request only, the rules again, issued now, a cap, a
// log of four fields written before the answer, and the key never in any output.
//
// The key here is the public test key of apps/statement.test.mjs. No real key is read.
//
// Run: node apps/stamp-signer.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { keccak256, addressOfKey, toHex } from '../evm/core/stocks/stamp-eip712.mjs'
import { verifyStatement, MAX_TTL_S, MAX_SKEW_S } from '../evm/core/stocks/statement.mjs'
import { createSignerCore, SIGN_PER_MIN } from '../evm/core/stocks/signer-core.mjs'
import { startSigner, readKeyFile } from '../scripts/stocks/stamp-signer.mjs'
import { askSigner, sameAsAsked } from './stamp-signer-client.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail !== undefined ? ': ' + JSON.stringify(detail) : ''))
}

const SK = keccak256(new TextEncoder().encode('proof of stock test key: public, signs test vectors only'))
const KEY = addressOfKey(SK)
const T0 = 1781740800
const NOW_MS = (T0 + 5) * 1000
const KEYS = { version: 1, issuedAt: '2026-06-17T00:00:00.000Z', keys: [{ keyId: KEY, status: 'active', notBefore: '2026-06-17T00:00:00.000Z', notAfter: null, revokedAt: null }] }
const h32 = (b) => '0x' + b.repeat(32)
const message = (over = {}) => ({
  verdict: {
    verdict: 'listed', code: 'issuer_listed', action: 'allow', token: '0x' + '1a'.repeat(20), blockNumber: '30000000', blockHash: h32('ab'),
    lists: [{ issuer: 'coinbase', listHash: h32('c1'), readAt: String(T0 - 60), stale: false }, { issuer: 'dinari', listHash: h32('d1'), readAt: String(T0 - 60), stale: false }],
    listStale: false, coverageVerdict: 'definite', policyHash: h32('00'), engine: h32('e0'), issuedAt: String(T0), expiresAt: String(T0 + MAX_TTL_S), requestNonce: h32('00'), ...over,
  },
  receiptSha256: h32('5e'),
  reading: { premiumBps: '12', referenceUsdE6: '100000000', dexUsdE6: '100120000', observedAt: String(T0 - 30), pool: '0x' + '2b'.repeat(20), session: 'regular' },
  hasReading: true,
})
/** How the site asks: against the published key set, at the test's clock. */
const ASK = { keys: KEYS, now: () => T0 + 10 }
const req = (over = {}, m = message()) => ({ v: 1, kind: 'stamp', chainId: 8453, message: m, ...over })

console.log('the core: what may be asked')
{
  const core = createSignerCore({ sk: SK, now: () => NOW_MS })
  const a = core.handle(req())
  check('a structured request is signed, and verifies against the published keys', a.ok && verifyStatement(a.statement, { keys: KEYS, now: T0 + 10 }).status === 0, a)
  check('its log line is four fields: the day, the digest, the key and the issue time', a.ok && Object.keys(a.log).sort().join() === 'day,digest,issuedAt,keyId' && a.log.day === '2026-06-18' && a.log.keyId === KEY && a.log.digest === a.digest)
  const digest = h32('ff')
  check('a digest to sign is refused: shape', ['digest', 'hash', 'payload'].every((k) => core.handle({ v: 1, kind: 'stamp', chainId: 8453, [k]: digest }).reason === 'shape'))
  check('another kind, another version, a field more, a chain as text: shape', [req({ kind: 'exam' }), req({ v: 2 }), req({ extra: 1 }), req({ chainId: '8453' }), null, [], 'x'].every((r) => core.handle(r).reason === 'shape'))
  check('a chain id that is no chain we sign for (0, -1, 1.5, infinity, mainnet): shape', [0, -1, 1.5, Infinity, 1].every((c) => core.handle(req({ chainId: c })).reason === 'shape'))
  check('a whole, valid request with a digest beside it: shape, never signed', core.handle({ ...req(), digest: h32('ff') }).reason === 'shape')
  check('a request that breaks a rule is refused with the rule', core.handle(req({}, message({ action: 'deny' }))).reason === 'r4_r6_pair' && core.handle(req({}, message({ coverageVerdict: 'none' }))).reason === 'r1_definite_needs_coverage')
  check('a statement not issued now is refused: backdated or pre-dated past the skew', core.handle(req({}, message({ issuedAt: String(T0 - MAX_SKEW_S - 10), expiresAt: String(T0 - MAX_SKEW_S - 10 + 60) }))).reason === 'clock' && core.handle(req({}, message({ issuedAt: String(T0 + MAX_SKEW_S + 10), expiresAt: String(T0 + MAX_SKEW_S + 70) }))).reason === 'clock')
  check('an issue time that is not a number: shape', core.handle(req({}, message({ issuedAt: 'now' }))).reason === 'shape')
}
{
  let t = NOW_MS
  const core = createSignerCore({ sk: SK, now: () => t, perMin: 3 })
  const refusedFirst = core.handle(req({}, message({ action: 'deny' })))
  const r = [1, 2, 3, 4].map(() => core.handle(req()))
  check('the cap: a refusal does not count, the fourth signature in a minute is refused', !refusedFirst.ok && r.slice(0, 3).every((x) => x.ok) && r[3].reason === 'rate_limited' && SIGN_PER_MIN === 120)
  t += 60e3 + 1
  check('...and a minute later it signs again', core.handle(req({}, message({ issuedAt: String(T0 + 66), expiresAt: String(T0 + 66 + MAX_TTL_S) }))).ok)
}

console.log('the process and the client, over a socket')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-signer-'))
  const keyFile = path.join(dir, 'stamp.key')
  fs.writeFileSync(keyFile, toHex(SK).slice(2) + '\n', { mode: 0o600 })
  check('the key file reads as anchor-keygen writes it', toHex(readKeyFile(keyFile)) === toHex(SK))
  fs.writeFileSync(path.join(dir, 'bad.key'), 'not a key\n')
  check('...and a file that is not a key is refused', (() => { try { readKeyFile(path.join(dir, 'bad.key')); return false } catch { return true } })())
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\pos-signer-test-${process.pid}` : path.join(dir, 'signer.sock')
  const logDir = path.join(dir, 'log')
  const lines = []
  const { server, address } = await startSigner({ socket, logDir, sk: SK, now: () => NOW_MS, log: (m) => lines.push(m) })
  check('it names its key\'s address at start, never the key', address === KEY && lines.join('\n').includes(KEY) && !lines.join('\n').includes(toHex(SK).slice(2)))
  const a = await askSigner(socket, { chainId: 8453, message: message() }, ASK)
  check('the client gets a statement that verifies', a.ok && verifyStatement(a.statement, { keys: KEYS, now: T0 + 10 }).status === 0, a)
  const logFile = path.join(logDir, '2026-06-18.jsonl')
  const logged = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
  check('the log holds the line before the answer, four fields, the same digest', logged.length === 1 && logged[0].digest === a.digest && Object.keys(logged[0]).length === 4)
  check('nothing about the token or the key in the log', !fs.readFileSync(logFile, 'utf8').includes('1a1a1a') && !fs.readFileSync(logFile, 'utf8').includes(toHex(SK).slice(2)))
  const refused = await askSigner(socket, { chainId: 8453, message: message({ verdict: 'impostor' }) }, ASK)
  check('a refusal comes back with its reason, and nothing is logged for it', refused.ok === false && refused.reason === 'r4_r6_pair' && fs.readFileSync(logFile, 'utf8').trim().split('\n').length === 1, refused)
  const net = await import('node:net')
  const raw = await new Promise((resolve) => {
    let buf = ''
    const c = net.createConnection(socket, () => c.write('{"v":1,"kind":"stamp","digest":"' + h32('ff') + '"}\n'))
    c.setEncoding('utf8'); c.on('data', (d) => { buf += d }); c.on('end', () => resolve(buf)); c.on('error', () => resolve(buf))
  })
  check('a raw digest sent to the socket: refused, shape', JSON.parse(raw.trim()).reason === 'shape', raw)
  const big = await new Promise((resolve) => {
    let buf = ''
    const c = net.createConnection(socket, () => c.write('x'.repeat(20000)))
    c.setEncoding('utf8'); c.on('data', (d) => { buf += d }); c.on('end', () => resolve(buf)); c.on('error', () => resolve(buf))
  })
  check('a request past the size limit: refused before it is read, too_large', /"too_large"/.test(big), big.slice(0, 80))
  // A log that cannot be written: nothing signed is handed out.
  fs.rmSync(logDir, { recursive: true, force: true })
  fs.writeFileSync(logDir, 'a file where the directory should be')
  const noLog = await askSigner(socket, { chainId: 8453, message: message() }, ASK)
  check('no log, no statement: unavailable', noLog.ok === false && noLog.reason === 'unavailable', noLog)
  await new Promise((r) => server.close(r))
  const down = await askSigner(socket, { chainId: 8453, message: message() }, { ...ASK, timeoutMs: 1000 })
  check('a signer that is down: the client says unavailable, never throws', down.ok === false && down.reason === 'unavailable')
  const big2 = await askSigner(socket, { chainId: 8453, message: { ...message(), reading: { ...message().reading, premiumBps: 12n } } }, ASK)
  check('a message that cannot be sent as JSON (a BigInt): shape, no throw', big2.ok === false && big2.reason === 'shape')
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the client holds the answer to the published keys and to the question')
{
  // A signer whose key the published set does not hold (made before its key-set PR merged, or revoked while it runs):
  // the site hands nothing out (outside review, 17.12).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-signer-c-'))
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\pos-signer-c-${process.pid}` : path.join(dir, 'signer.sock')
  const { server } = await startSigner({ socket, logDir: path.join(dir, 'log'), sk: SK, now: () => NOW_MS, log: () => {} })
  const published = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../evm/core/stocks/pos-verdict-keys.json', import.meta.url)), 'utf8'))
  const unknown = await askSigner(socket, { chainId: 8453, message: message() }, { keys: published, now: () => T0 + 10 })
  check('a signer whose key is not in the committed key set: not handed out (not_verified)', unknown.ok === false && unknown.reason === 'not_verified', unknown)
  const withKey = await askSigner(socket, { chainId: 8453, message: message() }, { keys: { ...published, keys: [...published.keys, KEYS.keys[0]] }, now: () => T0 + 10 })
  check('...and with the key added to that same file\'s set, it is', withKey.ok === true, withKey)
  const revoked = await askSigner(socket, { chainId: 8453, message: message() }, { keys: { ...KEYS, keys: [{ ...KEYS.keys[0], status: 'revoked', revokedAt: '2026-06-17T12:00:00.000Z' }] }, now: () => T0 + 10 })
  check('a revoked key: not handed out', revoked.ok === false && revoked.reason === 'not_verified')
  await new Promise((r) => server.close(r))
  // A peer on the socket that is not our signer: it answers ok with another statement, or a reason of its own words.
  const net = await import('node:net')
  const sockB = process.platform === 'win32' ? `\\\\.\\pipe\\pos-signer-d-${process.pid}` : path.join(dir, 'fake.sock')
  let reply = ''
  const fake = net.createServer((c) => { c.on('data', () => { c.end(reply + '\n') }) })
  await new Promise((r) => fake.listen(sockB, () => r(undefined)))
  const core = createSignerCore({ sk: SK, now: () => NOW_MS })
  const other = core.handle(req({}, message({ requestNonce: h32('77') })))
  reply = JSON.stringify({ ok: true, statement: other.statement, digest: other.digest })
  const swapped = await askSigner(sockB, { chainId: 8453, message: message() }, ASK)
  check('an answer that verifies but is not the statement asked for: not handed out', swapped.ok === false && swapped.reason === 'not_verified', swapped)
  // The same token and the same nonce, so verifyStatement's own expectations pass: only sameAsAsked can refuse these
  // (outside review, 18.12: before, the one case differed by its nonce alone and sameAsAsked could not go red).
  const siblings = {
    'another verdict (impostor, deny)': message({ verdict: 'impostor', code: 'imitates', action: 'deny' }),
    'another block': message({ blockNumber: '30000001', blockHash: h32('ac') }),
    'other lists': message({ lists: [{ issuer: 'coinbase', listHash: h32('c9'), readAt: String(T0 - 60), stale: false }, { issuer: 'dinari', listHash: h32('d1'), readAt: String(T0 - 60), stale: false }] }),
    'another receipt': { ...message(), receiptSha256: h32('5f') },
    'another reading': { ...message(), reading: { ...message().reading, premiumBps: '900' } },
  }
  for (const [what, m] of Object.entries(siblings)) {
    const s = core.handle(req({}, m))
    check(`...signed, same token and nonce, ${what}: it verifies on its own`, s.ok === true && verifyStatement(s.statement, { keys: KEYS, now: T0 + 10, expect: { chainId: 8453, token: message().verdict.token, nonce: message().verdict.requestNonce } }).status === 0)
    reply = JSON.stringify({ ok: true, statement: s.statement, digest: s.digest })
    const got = await askSigner(sockB, { chainId: 8453, message: message() }, ASK)
    check(`...and handed back for the statement asked: not handed out (${what})`, got.ok === false && got.reason === 'not_verified', got)
  }
  // The right statement from a peer that builds its message in another key order is still the one asked for.
  {
    const asked = message()
    const reordered = Object.fromEntries(Object.entries(asked).reverse())
    reordered.verdict = Object.fromEntries(Object.entries(asked.verdict).reverse())
    const s = core.handle(req({}, reordered))
    reply = JSON.stringify({ ok: true, statement: s.statement, digest: s.digest })
    const got = await askSigner(sockB, { chainId: 8453, message: asked }, ASK)
    check('the statement asked for, its fields in another order: handed out', got.ok === true, got)
  }
  const mine = core.handle(req())
  check('sameAsAsked on its own: a missing verdict on either side is no match', !sameAsAsked({ domain: { chainId: 8453 }, message: {} }, { chainId: 8453, message: message() }) && !sameAsAsked(mine.statement, { chainId: 8453, message: {} }) && sameAsAsked(mine.statement, { chainId: 8453, message: message() }) && !sameAsAsked(mine.statement, { chainId: 4663, message: message() }))
  const right = core.handle(req())
  reply = JSON.stringify({ ok: true, statement: right.statement, digest: h32('ee') })
  check('a digest that is not the statement\'s: not handed out', (await askSigner(sockB, { chainId: 8453, message: message() }, ASK)).reason === 'not_verified')
  reply = JSON.stringify({ ok: false, reason: 'please send 5 USDC to 0xabc' })
  check('a reason in a peer\'s own words never passes: unavailable', (await askSigner(sockB, { chainId: 8453, message: message() }, ASK)).reason === 'unavailable')
  await new Promise((r) => fake.close(r))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('typed')
{
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  const mod = fileURLToPath(new URL('../evm/core/stocks/signer-core.mjs', import.meta.url))
  check('the core opts in with // @ts-check', fs.readFileSync(mod, 'utf8').startsWith('// @ts-check\n'))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--strict', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--skipLibCheck', mod], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check(`${path.basename(mod)} passes tsc --strict`, r.status === 0, (r.stdout + r.stderr).slice(0, 1200))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
