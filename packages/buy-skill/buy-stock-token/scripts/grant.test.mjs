// packages/buy-skill/buy-stock-token/scripts/grant.test.mjs: the grant server, against a fake Base. It asks the wallet
// only for the limit set on the command line, to the agent's own address, for USDC on Base; and it writes the grant file
// only once Base accepts it (the manager takes the signature from this agent, from a smart wallet that can be spent
// from; or the allowance is there), never over another file.
//
// Run: node packages/buy-skill/buy-stock-token/scripts/grant.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createGrantServer } from './grant.mjs'
import { readGrant, newPermission, limitAllowed, SEL, SPEND_PERMISSION_MANAGER as MANAGER, USDC_BASE, ERC6492_SUFFIX, DAY_S, MAX_GRANT_USD, MAX_GRANT_DAYS, MAX_GRANT_TOTAL_USD } from './permission.mjs'
import { WALLET } from './fake-world.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const AGENT = '0x' + 'a9'.repeat(20)
const W = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-grant-'))
// Removed on exit, red or green: a red run exits before the cleanup at the end, and mutation locks run this red on purpose.
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch (_) {} })
let n = 0
const fresh = () => path.join(dir, `grant-${++n}.json`)

function raw (port, { method = 'GET', path: p = '/', host, origin, body = null } = {}) {
  return new Promise((resolve) => {
    const headers = { host: host || `127.0.0.1:${port}` }
    if (origin !== undefined) headers.origin = origin
    if (body != null) { headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(body) }
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      let s = ''; res.on('data', (c) => { s += c }); res.on('end', () => { let j = null; try { j = JSON.parse(s) } catch (_) {} resolve({ status: res.statusCode, text: s, json: j }) })
    })
    req.on('error', () => resolve({ status: 0 }))
    if (body != null) req.write(body)
    req.end()
  })
}

/** A fake Base: the user's wallet code, whether the manager is its owner, the manager's answer, the allowance. */
function base ({ code = '0x6000', owner = true, accepted = true, allowance = 0n, down = false } = {}) {
  const seen = [], state = { allowance }
  const call = async (method, params) => {
    if (down) throw new Error('rpc_unavailable')
    if (method === 'eth_getCode') return code
    const { to, data, from } = params[0]
    seen.push({ to, sel: data.slice(0, 10), from })
    if (to === WALLET && data.startsWith(SEL.isOwnerAddress)) { if (owner === 'revert') throw new Error('reverted'); return W(owner ? 1 : 0) }
    if (to === MANAGER && data.startsWith(SEL.approveWithSignature)) { if (accepted === 'revert') throw new Error('reverted'); return W(accepted ? 1 : 0) }
    if (to === USDC_BASE && data.startsWith(SEL.allowance)) return W(state.allowance)
    throw new Error('unexpected')
  }
  return { call, seen, state }
}

async function up (o = {}) {
  const b = base(o.base || {}), events = [], outFile = o.outFile || fresh()
  const s = createGrantServer({ spender: AGENT, usdPerDay: 20, days: 10, outFile, call: b.call, out: (e) => events.push(e), ...o.server })
  const { port, url } = await s.start(0)
  const p = new URL(url).pathname, origin = `http://127.0.0.1:${port}`
  const post = (name, body, x = {}) => raw(port, { method: 'POST', path: p + name, origin, body: JSON.stringify(body), ...x })
  return { s, port, p, post, events, outFile, b }
}
const SIG = '0x' + '5a'.repeat(65)

console.log('a spend permission')
{
  const t = await up()
  const info = (await t.post('info', {})).json
  check('the page is told the limit: $20 a day for 10 days, $200 at most in all, to this agent, USDC on Base', info.kind === 'spend_permission' && info.usd === 20 && info.days === 10 && info.most_usd === 200 && info.spender === AGENT && info.usdc === USDC_BASE && info.chain_id === 8453 && info.manager === MANAGER)
  const before = Date.now()
  const a = (await t.post('ask', { account: WALLET })).json
  const m = a.typed.message
  check('the permission to sign: this wallet, this agent, USDC, $20, a day, ending in 10 days', m.account === WALLET && m.spender === AGENT && m.token === USDC_BASE && m.allowance === '20000000' && m.period === DAY_S && m.end - m.start === 10 * DAY_S && Math.abs(m.start * 1000 - before) < 5000 && m.extraData === '0x')
  check('...under the manager\'s own domain on Base', a.typed.domain.verifyingContract === MANAGER && a.typed.domain.chainId === 8453 && a.typed.domain.name === 'Spend Permission Manager' && a.typed.primaryType === 'SpendPermission')
  const a2 = (await t.post('ask', { account: WALLET })).json
  check('a random salt each time', /^\d+$/.test(m.salt) && a2.typed.message.salt !== m.salt)
  check('the page cannot change the limit: the server ignores anything but the wallet', JSON.stringify((await t.post('ask', { account: WALLET, usd: 1e6, spender: '0x' + '66'.repeat(20) })).json.typed.message.allowance) === '"20000000"')
  const g = await t.post('granted', { account: WALLET, signature: SIG })
  check('a signature the manager accepts from this agent: granted', g.status === 200 && g.json.ok && t.b.seen.some((x) => x.to === MANAGER && x.from === AGENT))
  const file = JSON.parse(fs.readFileSync(t.outFile, 'utf8'))
  check('the grant file holds the permission and signature, and the agent can read it', file.kind === 'spend_permission' && file.signature === SIG && readGrant(file, { spender: AGENT }).cap === 20000000n)
  check('the agent is told: granted, the wallet, the end date, the file', t.events.some((e) => e.event === 'granted' && e.wallet === WALLET && e.until && e.file === path.resolve(t.outFile)))
  check('once granted, nothing more is asked', (await t.post('ask', { account: WALLET })).status === 409)
  await t.s.stop()
}

console.log('nothing is written when')
for (const [what, o, body, status, error] of [
  ['the wallet is not a smart wallet (no code, no ERC-6492)', { base: { code: '0x' } }, { signature: SIG }, 422, 'not_smart_wallet'],
  ['a smart wallet without the manager as an owner', { base: { owner: false } }, { signature: SIG }, 422, 'not_smart_wallet'],
  ['a contract that is not a Coinbase wallet at all', { base: { owner: 'revert' } }, { signature: SIG }, 422, 'not_smart_wallet'],
  ['the manager does not accept the signature', { base: { accepted: false } }, { signature: SIG }, 422, 'signature_not_accepted'],
  ['...or reverts on it', { base: { accepted: 'revert' } }, { signature: SIG }, 422, 'signature_not_accepted'],
  ['Base cannot be read', { base: { down: true } }, { signature: SIG }, 503, 'unavailable'],
  ['a signature that is not one', {}, { signature: '0xzz' }, 400, 'bad_signature'],
]) {
  const t = await up(o)
  await t.post('ask', { account: WALLET })
  const r = await t.post('granted', { account: WALLET, ...body })
  check(`${what}: ${error}`, r.status === status && r.json.error === error && !fs.existsSync(t.outFile) && !t.events.some((e) => e.event === 'granted'), JSON.stringify([r.status, r.json]))
  await t.s.stop()
}
{
  const t = await up({ base: { code: '0x' } })
  await t.post('ask', { account: WALLET })
  const r = await t.post('granted', { account: WALLET, signature: '0x' + 'ab'.repeat(100) + ERC6492_SUFFIX })
  check('a smart wallet not deployed yet, its signature carrying its setup (ERC-6492): granted', r.status === 200 && fs.existsSync(t.outFile))
  await t.s.stop()
}
{
  const t = await up()
  check('a grant before the wallet was asked is refused', (await t.post('granted', { account: WALLET, signature: SIG })).status === 409)
  await t.post('ask', { account: WALLET })
  check('...and a grant for another wallet than the one asked', (await t.post('granted', { account: '0x' + 'dd'.repeat(20), signature: SIG })).status === 409)
  check('the agent\'s own address cannot grant itself', (await t.post('ask', { account: AGENT })).status === 400)
  check('a wallet that is not an address is refused', (await t.post('ask', { account: 'me.eth' })).status === 400)
  check('a POST from another site is refused', (await t.post('ask', { account: WALLET }, { origin: 'https://evil.example' })).status === 403)
  await t.s.stop()
}
{
  const outFile = fresh()
  fs.writeFileSync(outFile, 'an older grant')
  const t = await up({ outFile })
  await t.post('ask', { account: WALLET })
  const r = await t.post('granted', { account: WALLET, signature: SIG })
  check('an existing grant file is never overwritten', r.status === 500 && fs.readFileSync(outFile, 'utf8') === 'an older grant')
  await t.s.stop()
}

console.log('an allowance')
{
  const t = await up({ server: { usdPerDay: null, days: null, total: 50 } })
  const info = (await t.post('info', {})).json
  check('the page is told: $50 in total, no days', info.kind === 'allowance' && info.usd === 50 && info.days === null)
  const a = (await t.post('ask', { account: WALLET })).json
  check('the approve to send: USDC, to the agent, exactly $50, on Base', a.approve.to === USDC_BASE && a.approve.data === SEL.approve + AGENT.slice(2).padStart(64, '0') + (50e6).toString(16).padStart(64, '0') && a.approve.chainId === 8453 && a.approve.value === '0')
  const early = await t.post('granted', { account: WALLET })
  check('before the approve is on Base: not yet, nothing written', early.status === 409 && early.json.error === 'not_on_chain_yet' && !fs.existsSync(t.outFile))
  t.b.state.allowance = 500000000n
  const larger = await t.post('granted', { account: WALLET })
  check('a larger allowance already there (from before, or edited): refused, nothing written', larger.status === 422 && larger.json.error === 'allowance_larger' && !fs.existsSync(t.outFile))
  t.b.state.allowance = 50000000n
  const r = await t.post('granted', { account: WALLET })
  check('once it is: granted, and the agent can read the file', r.status === 200 && readGrant(JSON.parse(fs.readFileSync(t.outFile, 'utf8')), { spender: AGENT }).cap === 50000000n)
  await t.s.stop()
}

console.log('grant.mjs on the command line')
{
  // The real command line, its node a stand-in loaded before it (--import): once the grant is written it stops its page's
  // server and Node ends on its own, though the page still holds a connection open. It used to end with process.exit,
  // which on Windows can crash Node right after a fetch (25-26.12).
  const { spawn } = await import('node:child_process')
  const { fileURLToPath, pathToFileURL } = await import('node:url')
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'grant.mjs')
  const keyFile = path.join(dir, 'cli-agent.key'), outFile = path.join(dir, 'cli-grant.json'), stub = path.join(dir, 'stub-rpc.mjs')
  fs.writeFileSync(keyFile, '0x' + '42'.repeat(32) + '\n') // made up for the test
  // The stand-in node: every call to https://rpc.invalid/ answers the allowance of exactly $25; nothing leaves the machine.
  fs.writeFileSync(stub, `const real = globalThis.fetch
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://rpc.invalid/')) return real(url, init)
  const { id } = JSON.parse(init.body)
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: '0x' + (25000000n).toString(16).padStart(64, '0') }), { headers: { 'content-type': 'application/json' } })
}
`)
  const p = spawn(process.execPath, ['--import', pathToFileURL(stub).href, cli, '--key-file', keyFile, '--total', '25', '--out', outFile, '--rpc', 'https://rpc.invalid/'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = '', err = ''
  p.stderr.on('data', (d) => { err += d })
  const ended = new Promise((resolve) => p.on('close', (code) => resolve(code)))
  const url = await new Promise((resolve) => {
    p.stdout.on('data', (d) => { out += d; const m = /^open (\S+)$/m.exec(out); if (m) resolve(m[1]) })
    ended.then(() => resolve(null))
  })
  // A browser keeps its connection to the page open: so does this agent.
  const agent = new http.Agent({ keepAlive: true })
  const post = (name, body) => new Promise((resolve) => {
    const u = new URL(name, url), data = JSON.stringify(body)
    const req = http.request(u, { method: 'POST', agent, headers: { host: u.host, origin: 'http://' + u.host, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
      let s = ''; res.on('data', (c) => { s += c }); res.on('end', () => resolve({ status: res.statusCode, text: s }))
    })
    req.on('error', () => resolve({ status: 0 }))
    req.end(data)
  })
  const asked = url ? await post('ask', { account: WALLET }) : { status: 0 }
  const granted = url ? await post('granted', { account: WALLET }) : { status: 0 }
  const t0 = Date.now()
  let timer
  const code = await Promise.race([ended, new Promise((resolve) => { timer = setTimeout(() => resolve('still running'), 7000) })])
  clearTimeout(timer)
  const took = Date.now() - t0
  if (code === 'still running') p.kill()
  agent.destroy()
  check('the command line writes the grant once Base has the allowance', asked.status === 200 && granted.status === 200 && /"event":"granted"/.test(out) && fs.existsSync(outFile), `${asked.status} ${granted.status} ${out}${err}`)
  check('...and ends on its own a few seconds after it (exit 0), the page\'s connection still open', code === 0 && took < 7000, `${code} after ${took} ms ${err}`)
}

console.log('the limits it will ask for')
// The ceiling (permission.mjs): Base holds only the amount, the end and the spender, so whoever holds the agent's key can
// take the whole limit. One grant may never let more than this leave the user's wallet.
check('the ceiling is small: $50 a day, 30 days, $250 in all', MAX_GRANT_USD === 50 && MAX_GRANT_DAYS === 30 && MAX_GRANT_TOTAL_USD === 250)
check('the ceiling holds: $50 a day for 5 days and $250 in total are given, a cent more of either is not',
  limitAllowed({ kind: 'spend_permission', usd: 50, days: 5 }) && limitAllowed({ kind: 'allowance', usd: 250 }) &&
  !limitAllowed({ kind: 'spend_permission', usd: 50, days: 6 }) && !limitAllowed({ kind: 'spend_permission', usd: 41.67, days: 6 }) &&
  !limitAllowed({ kind: 'allowance', usd: 250.01 }) && !limitAllowed({ kind: 'spend_permission', usd: 50.01, days: 1 }))
check('...and its edges are given: exactly 30 days, exactly 1 day, $1 for 30 days, an allowance of $100',
  limitAllowed({ kind: 'spend_permission', usd: 5, days: 30 }) && limitAllowed({ kind: 'spend_permission', usd: 50, days: 1 }) && limitAllowed({ kind: 'spend_permission', usd: 1, days: 30 }) && limitAllowed({ kind: 'allowance', usd: 100 }) &&
  !limitAllowed({ kind: 'spend_permission', usd: 1, days: 31 }) && !limitAllowed({ kind: 'spend_permission', usd: 1, days: 0 }) && !limitAllowed({ kind: 'spend_permission', usd: -5, days: 3 }) && !limitAllowed({ kind: 'allowance', usd: NaN }))
check('...and a limit the ceiling does not know is refused: no kind, no days, a day count on an allowance, not a number',
  !limitAllowed({ kind: 'unlimited', usd: 5 }) && !limitAllowed({ kind: 'spend_permission', usd: 5 }) && !limitAllowed({ kind: 'allowance', usd: 5, days: 3 }) &&
  !limitAllowed({ kind: 'allowance', usd: 'lots' }) && !limitAllowed({ kind: 'allowance', usd: Infinity }))
{
  let e = null
  try { newPermission({ account: WALLET, spender: AGENT, usdPerDay: 9, days: 30, salt: '1' }) } catch (x) { e = x }
  check('the permission itself is never built past the ceiling: $9 a day for 30 days is $270', e && e.message === 'bad_limit')
}
for (const [what, o] of [['$0 a day', { usdPerDay: 0, days: 3 }], ['more than $50 a day', { usdPerDay: 51, days: 1 }], ['more than 30 days', { usdPerDay: 1, days: 31 }], ['more than $250 in all: $50 a day for 6 days', { usdPerDay: 50, days: 6 }], ['part of a day', { usdPerDay: 20, days: 1.5 }], ['more than $250 in total', { usdPerDay: null, days: null, total: 251 }], ['a spender that is not an address', { spender: 'agent' }]]) {
  let e = null
  try { createGrantServer({ spender: AGENT, outFile: fresh(), call: null, ...o }) } catch (x) { e = x }
  check(`${what}: refused before anything listens`, e && /^bad_/.test(e.message))
}

fs.rmSync(dir, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
