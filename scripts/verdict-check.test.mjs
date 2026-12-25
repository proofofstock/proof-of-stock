// scripts/verdict-check.test.mjs: the verify CLI's exit codes, run as a person runs it, on the committed golden vectors.
//
// Run: node scripts/verdict-check.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { run, statementOf, DEFAULT_KEYS_URL } from './verdict-check.mjs'
import { addressLine } from './verdict-key-address.mjs'
import { highSTwin } from '../evm/core/stocks/eip712.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const V = JSON.parse(fs.readFileSync(path.join(here, '../evm/core/stocks/verdict-vectors.json'), 'utf8'))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-check-'))
try {
  const put = (name, j) => { const p = path.join(tmp, name); fs.writeFileSync(p, typeof j === 'string' ? j : JSON.stringify(j)); return p }
  const keys = put('keys.json', V.keys)
  // The statement that allows a buy: since 24.12 only buy_allowed carries buy_ok (the first vector, issuer_listed, asks
  // for check_before_buy and is checked below to exit 5).
  const v = V.vectors.find((x) => x.statement.message.code === 'buy_allowed' && x.statement.message.action === 'buy_ok')
  const st = v.statement
  const now = v.nowS
  const cli = (...a) => spawnSync(process.execPath, [path.join(here, 'verdict-check.mjs'), ...a], { encoding: 'utf8' })
  // Every key file we serve today is stage "test", as the vectors' is: the checks below trust it explicitly.
  const T = '--allow-test-keys'

  console.log('the CLI, as a person runs it')
  const ok = cli(put('ok.json', st), '--keys', keys, '--now', now, '--expect-token', st.message.token, '--expect-chain', 'base', T)
  check('a valid statement: exit 0, and it says valid', ok.status === 0 && /^valid \(exit 0\): ok/.test(ok.stdout), ok.stdout + ok.stderr)
  check('...it says the key is a test key, and that a signature is not truth', /stage "test"/.test(ok.stdout) && /not that it is true/.test(ok.stdout))
  check('a whole answer carrying it: exit 0', cli(put('answer.json', { listed: true, signed_verdict: { statement: st } }), '--keys', keys, '--now', now, T).status === 0)
  const noT = cli(put('ok-nt.json', st), '--keys', keys, '--now', now)
  check('the same statement without --allow-test-keys: exit 3, and it says why', noT.status === 3 && /test_stage/.test(noT.stdout) && /--allow-test-keys/.test(noT.stdout), noT.stdout)
  const bad = structuredClone(st); bad.message.blockNumber = '1'
  check('a field changed: exit 1 or 3', [1, 3].includes(cli(put('bad.json', bad), '--keys', keys, '--now', now).status))
  check('a high-s twin: exit 1', cli(put('twin.json', { ...st, signature: highSTwin(st.signature) }), '--keys', keys, '--now', now).status === 1)
  check('expired: exit 2', cli(put('ok2.json', st), '--keys', keys, '--now', String(Number(st.message.expiresAt) + 31), T).status === 2)
  const other = put('other-keys.json', { ...V.keys, keys: [{ ...V.keys.keys[0], keyId: '0x' + '11'.repeat(20) }] })
  check('a key not in the file: exit 3', cli(put('ok3.json', st), '--keys', other, '--now', now, T).status === 3)
  check('another token expected: exit 1', cli(put('ok4.json', st), '--keys', keys, '--now', now, T, '--expect-token', '0x' + '22'.repeat(20)).status === 1)
  check('another chain expected: exit 1', cli(put('ok5.json', st), '--keys', keys, '--now', now, T, '--expect-chain', 'robinhood').status === 1)
  for (const flag of ['--expect-token', '--expect-chain', '--expect-nonce', '--now', '--keys']) {
    const atEnd = cli(put('m1.json', st), '--keys', keys, T, ...(flag === '--keys' ? [] : ['--now', now]), flag)
    const empty = cli(put('m2.json', st), '--keys', keys, T, ...(flag === '--now' || flag === '--keys' ? [] : ['--now', now]), flag, '')
    const beforeFlag = cli(put('m3.json', st), flag, T, '--keys', keys)
    check(`${flag} with no value (at the end, empty as an unset shell variable gives it, or followed by a flag): exit 4, never a pass`, atEnd.status === 4 && empty.status === 4 && beforeFlag.status === 4 && /needs a value/.test(atEnd.stdout + empty.stdout + beforeFlag.stdout), [atEnd.status, empty.status, beforeFlag.status].join())
  }
  check('a flag given twice: exit 4', cli(put('m4.json', st), '--keys', keys, '--keys', keys, T).status === 4)
  const listedOnly = V.vectors.find((x) => x.statement.message.code === 'issuer_listed')
  const lo = cli(put('lo.json', listedOnly.statement), '--keys', keys, '--now', listedOnly.nowS, T)
  check('an issuer_listed statement: valid, exit 5, never 0: the issuer\'s list alone allows no buy', listedOnly.statement.message.action === 'check_before_buy' && lo.status === 5 && /its action is check_before_buy/.test(lo.stdout), lo.stdout)
  const notBuy = V.vectors.find((x) => x.statement.message.action !== 'buy_ok')
  const nb = cli(put('nb.json', notBuy.statement), '--keys', keys, '--now', notBuy.nowS, T)
  check('a valid statement that does not allow a buy: exit 5, never 0, and it says the action', nb.status === 5 && /^valid \(exit 5\)/.test(nb.stdout) && /does not allow a buy: its action is /.test(nb.stdout), nb.stdout)
  const nbExp = cli(put('nbx.json', notBuy.statement), '--keys', keys, '--now', String(Number(notBuy.statement.message.expiresAt) + 31), T)
  check('...expired as well: exit 2, the worse fault first', nbExp.status === 2, nbExp.stdout)
  check('...with --expect-buy-ok: exit 1, expect_buy_ok', /expect_buy_ok/.test(cli(put('nb2.json', notBuy.statement), '--keys', keys, '--now', notBuy.nowS, T, '--expect-buy-ok').stdout) && cli(put('nb3.json', notBuy.statement), '--keys', keys, '--now', notBuy.nowS, T, '--expect-buy-ok').status === 1)
  check('...a buy_ok statement with --expect-buy-ok: exit 0', cli(put('b1.json', st), '--keys', keys, '--now', now, T, '--expect-buy-ok').status === 0)
  const withNonce = V.vectors.find((x) => x.statement.message.requestNonce !== '0x' + '0'.repeat(64))
  check('--expect-nonce: the nonce sent gives 0, another gives 1', cli(put('n1.json', withNonce.statement), '--keys', keys, '--now', withNonce.nowS, T, '--expect-nonce', withNonce.statement.message.requestNonce).status === 0 && cli(put('n2.json', withNonce.statement), '--keys', keys, '--now', withNonce.nowS, T, '--expect-nonce', '0x' + '9'.repeat(64)).status === 1)
  const crash = await run([put('crash.json', st), '--now', now, T], { fetchImpl: async () => ({ ok: true, body: null, text: async () => 'null' }) })
  check('a key file that is JSON null: exit 4, never Node\'s own exit 1', crash.exit === 4, JSON.stringify(crash))
  check('no such file: exit 4', cli(path.join(tmp, 'missing.json'), '--keys', keys).status === 4)
  check('a key file that is not JSON: exit 4', cli(put('ok6.json', st), '--keys', put('k.txt', 'nope')).status === 4)
  check('no arguments: exit 4 with the usage', /usage/.test(cli().stdout) && cli().status === 4)
  const inv = cli(put('inv.json', { ...st, signature: '0x' }), '--keys', keys, '--now', now)
  check('an invalid statement prints its reason and nothing of its own text', inv.status === 1 && !inv.stdout.includes(st.message.token) && /signature_malformed/.test(inv.stdout))

  console.log('the key file is pinned')
  check('the default key file is ours', DEFAULT_KEYS_URL === 'https://proofofstock.com/.well-known/pos-verdict-keys.json')
  let asked = null
  const r = await run([put('ok7.json', { ...st, keys_url: 'https://evil.example/keys.json' }), '--now', now], { fetchImpl: async (u) => { asked = String(u); return { ok: true, text: async () => JSON.stringify(V.keys) } } })
  check('a key URL inside the file is never used; the pinned one is (and an extra field is invalid)', asked === DEFAULT_KEYS_URL && r.exit === 1)
  let fetched = false
  const r2 = await run([put('ok8.json', st), '--now', now, '--keys', 'http://proofofstock.com/k.json'], { fetchImpl: async () => { fetched = true; return { ok: true, text: async () => JSON.stringify(V.keys) } } })
  check('a plain-http key URL is refused before any fetch: exit 4, "must be https"', r2.exit === 4 && !fetched && /must be https/.test(r2.lines[0]), JSON.stringify(r2))
  const big = new ReadableStream({ pull (c) { c.enqueue(new Uint8Array(16 * 1024).fill(32)) } })
  const r3 = await run([put('ok9.json', st), '--now', now, '--keys', 'https://example.test/k.json'], { fetchImpl: async () => ({ ok: true, body: big, text: async () => { throw new Error('buffered whole') } }) })
  check('a key URL that streams without end: cut at 64 KB, exit 4, too large', r3.exit === 4 && /too large/.test(r3.lines[0]), JSON.stringify(r3))
  check('statementOf: the statement, a signed_verdict, an answer', statementOf(st) === st && statementOf({ statement: st }) === st && statementOf({ signed_verdict: { statement: st } }) === st)

  console.log('the key address script prints the address only')
  const seedKey = '11'.repeat(32)
  const credDir = path.join(tmp, 'cred')
  fs.mkdirSync(credDir)
  fs.writeFileSync(path.join(credDir, 'pos-testnet-signer'), seedKey + '\n')
  const al = addressLine({ env: { CREDENTIALS_DIRECTORY: credDir } })
  check('a credential: exit 0, the address, never the key', al.exit === 0 && /^0x[0-9a-f]{40}$/.test(al.line) && !al.line.includes('11'.repeat(8)))
  check('a key in the environment is not read: exit 1', addressLine({ env: { STP_VERDICT_KEY: '0x' + seedKey } }).exit === 1)
  const badDir = path.join(tmp, 'bad'); fs.mkdirSync(badDir); fs.writeFileSync(path.join(badDir, 'pos-testnet-signer'), '2'.repeat(63) + 'z')
  const badKey = addressLine({ env: { CREDENTIALS_DIRECTORY: badDir } })
  check('a malformed key: exit 1, and the message does not quote it', badKey.exit === 1 && !badKey.line.includes('2222'))
  const canaryDir = path.join(tmp, 'canary'); fs.mkdirSync(canaryDir); fs.writeFileSync(path.join(canaryDir, 'pos-testnet-signer'), 'CANARY' + 'ab'.repeat(29) + '\nsecond line')
  const cz = spawnSync(process.execPath, [path.join(here, 'verdict-key-address.mjs')], { encoding: 'utf8', env: { ...process.env, CREDENTIALS_DIRECTORY: canaryDir } })
  check('run as a script on a malformed file: exit 1, and neither stream carries any of it', cz.status === 1 && !/CANARY|abab|second/i.test(cz.stdout + cz.stderr), cz.stdout + cz.stderr)
  const missing = spawnSync(process.execPath, [path.join(here, 'verdict-key-address.mjs')], { encoding: 'utf8', env: { ...process.env, CREDENTIALS_DIRECTORY: path.join(tmp, 'none') } })
  check('run as a script with no credential: exit 1', missing.status === 1 && /no pos-testnet-signer credential/.test(missing.stdout))
  const sp = spawnSync(process.execPath, [path.join(here, 'verdict-key-address.mjs')], { encoding: 'utf8', env: { ...process.env, CREDENTIALS_DIRECTORY: credDir } })
  check('run as a script: the address line alone', sp.status === 0 && sp.stdout.trim() === al.line && !sp.stdout.includes('11'.repeat(8)) && !sp.stderr.includes('11'.repeat(8)))
} finally { fs.rmSync(tmp, { recursive: true, force: true }) }

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
