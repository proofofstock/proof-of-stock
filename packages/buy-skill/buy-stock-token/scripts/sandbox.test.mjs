// packages/buy-skill/buy-stock-token/scripts/sandbox.test.mjs: the sandbox talks only to a local development fork of
// Base, funds a made-up wallet there the way a real approve and a real balance would read, and its grant never runs
// against Base. The fake fork keeps USDC's storage and answers balanceOf and allowance from it, at the keys the
// service's own dry run uses (apps/simulate/sim-evm.mjs): an independent reading of the same slots.
//
// Run: node packages/buy-skill/buy-stock-token/scripts/sandbox.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setupSandbox, approveInSandbox, forkKind, isLoopbackRpc, mapKey, allowanceKey, USDC_BALANCE_SLOT, USDC_ALLOWANCE_SLOT } from './sandbox.mjs'
import { approvalStore, checkApproval, grantId } from './policy.mjs'
import { readGrant, USDC_BASE, SEL } from './permission.mjs'
import { mapKey as simMapKey, allowanceKey as simAllowanceKey, STABLES } from '../../../../apps/simulate/sim-evm.mjs'
// Every temp dir of this file is removed on exit, red or green: a red run exits before the cleanups below, and mutation
// locks run this file red on purpose, many times a pass (the CI host's /tmp is a RAM tmpfs shared with production).
const ownedTemps = []
const ownedTmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); ownedTemps.push(d); return d }
process.on('exit', () => { for (const d of ownedTemps) { try { fs.rmSync(d, { recursive: true, force: true }) } catch (_) {} } })

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const W = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0')

/** A fake node: `dev` answers anvil_nodeInfo (or hardhat_metadata), `chainId` its chain. USDC reads its own storage. */
function node ({ dev = 'anvil', chainId = 8453, blocked = false } = {}) {
  const storage = new Map(), balances = new Map(), calls = []
  const at = (k) => BigInt(storage.get(k.toLowerCase()) || '0x0')
  const call = async (method, params = []) => {
    calls.push(method)
    if (method === 'eth_chainId') return '0x' + chainId.toString(16)
    if (method === 'anvil_nodeInfo') { if (dev === 'anvil') return { forkConfig: {} }; throw new Error('rpc_error') }
    if (method === 'hardhat_metadata') { if (dev === 'hardhat') return { chainId }; throw new Error('rpc_error') }
    if (method === 'anvil_setBalance' || method === 'hardhat_setBalance') { balances.set(params[0], params[1]); return true }
    if (method === 'anvil_setStorageAt' || method === 'hardhat_setStorageAt') { if (params[0] === USDC_BASE) storage.set(String(params[1]).toLowerCase(), params[2]); return true }
    if (method === 'eth_getStorageAt') return W(at(params[1]))
    if (method === 'eth_call') {
      const { to, data } = params[0]
      if (to !== USDC_BASE) throw new Error('unexpected')
      // As FiatToken v2.2 reads them: the low 255 bits of the balance word; the allowance word whole.
      if (data.startsWith(SEL.balanceOf)) return W(at(simMapKey('0x' + data.slice(34, 74), STABLES.base.balanceSlot)) & ((1n << 255n) - 1n))
      if (data.startsWith(SEL.allowance)) return W(at(simAllowanceKey('0x' + data.slice(34, 74), '0x' + data.slice(98, 138), STABLES.base.allowanceSlot)))
      throw new Error('unexpected')
    }
    throw new Error('unexpected ' + method)
  }
  if (blocked) storage.set('blocked', true)
  return { call, storage, balances, calls, at }
}

console.log('only a local fork of Base')
{
  check('loopback http only: 127.0.0.1, localhost, [::1]', isLoopbackRpc('http://127.0.0.1:8545') && isLoopbackRpc('http://localhost:8545/') && isLoopbackRpc('http://[::1]:8545'))
  check('...never https, another host, or a host that starts like one', !isLoopbackRpc('https://127.0.0.1:8545') && !isLoopbackRpc('http://mainnet.base.org') && !isLoopbackRpc('http://127.0.0.1.evil.example:8545') && !isLoopbackRpc('http://127.0.0.1:8545/@mainnet.base.org') && !isLoopbackRpc(''))
  check('a fork that answers anvil_nodeInfo, or hardhat_metadata, on chain 8453', await forkKind(node().call) === 'anvil' && await forkKind(node({ dev: 'hardhat' }).call) === 'hardhat')
  const refused = async (n) => { try { await forkKind(n.call); return null } catch (e) { return e.message } }
  check('a node with no development method (a public Base node) is refused', await refused(node({ dev: null })) === 'not_a_fork')
  check('...and a fork of another chain', await refused(node({ chainId: 1 })) === 'not_base')
}

console.log('setup')
{
  check('the slots match the service\'s own dry run (sim-evm.mjs)', USDC_BALANCE_SLOT === BigInt(STABLES.base.balanceSlot) && USDC_ALLOWANCE_SLOT === BigInt(STABLES.base.allowanceSlot) &&
    mapKey('0x' + 'ab'.repeat(20), 9n) === simMapKey('0x' + 'ab'.repeat(20), 9) && allowanceKey('0x' + 'ab'.repeat(20), '0x' + 'cd'.repeat(20), 10n) === simAllowanceKey('0x' + 'ab'.repeat(20), '0x' + 'cd'.repeat(20), 10))
  const dir = ownedTmp('pos-sandbox-')
  const n = node()
  const events = []
  const s = await setupSandbox({ call: n.call, dir, usd: 100, limit: 40, out: (e) => events.push(e) })
  const grant = JSON.parse(fs.readFileSync(s.grantFile, 'utf8'))
  check('a fresh agent, a made-up wallet, and an allowance grant between them, marked sandbox', grant.kind === 'allowance' && grant.sandbox === true && grant.account === s.wallet && grant.spender === s.agent && grant.cap === '40000000' && s.agent !== s.wallet && fs.existsSync(path.join(dir, 'sandbox.json')))
  check('...the grant reads as any other (spend.mjs takes it as it is)', readGrant(grant, { spender: s.agent }).cap === 40000000n)
  check('on the fork: ETH for the agent\'s gas, USDC in the wallet, the wallet\'s allowance to the agent', n.balances.get(s.agent) === '0x' + (10n ** 18n).toString(16) && n.at(simMapKey(s.wallet, 9)) === 100000000n && n.at(simAllowanceKey(s.wallet, s.agent, 10)) === 40000000n)
  check('...and nothing but the fork\'s own methods wrote it', n.calls.filter((m) => /set/i.test(m)).every((m) => m.startsWith('anvil_')))
  check('the event names the agent, the wallet and the grant, never a key', events[0].event === 'sandbox_ready' && events[0].agent === s.agent && !JSON.stringify(events).match(/[0-9a-f]{64}/))
  const again = await setupSandbox({ call: n.call, dir, usd: 50, limit: 20 })
  check('a second setup in the same folder keeps the keys and funds them again', again.agent === s.agent && again.wallet === s.wallet && n.at(simMapKey(s.wallet, 9)) === 50000000n)

  // A blocklisted word keeps its flag: the sandbox writes only the balance bits.
  const b = node()
  const d2 = ownedTmp('pos-sandbox-')
  const pre = await setupSandbox({ call: b.call, dir: d2, usd: 1, limit: 1 })
  b.storage.set(simMapKey(pre.wallet, 9).toLowerCase(), W(1n << 255n))
  await setupSandbox({ call: b.call, dir: d2, usd: 7, limit: 1 })
  check('the high (blocklist) bit of the balance word is kept as it was', b.at(simMapKey(pre.wallet, 9)) === (1n << 255n) + 7000000n)

  const moved = node()
  const realCall = moved.call
  const d3 = ownedTmp('pos-sandbox-')
  let err = null
  try { await setupSandbox({ call: async (m, p) => (m === 'eth_call' ? W(0) : realCall(m, p)), dir: d3 }) } catch (e) { err = e.message }
  check('a USDC that does not read back what was written is an error, never a guess', err === 'usdc_layout_changed')
  let err2 = null
  try { await setupSandbox({ call: node({ dev: null }).call, dir: ownedTmp('pos-sandbox-') }) } catch (e) { err2 = e.message }
  check('setup against a node that is not a fork writes nothing on it and stops', err2 === 'not_a_fork')
  const d4 = ownedTmp('pos-sandbox-')
  fs.writeFileSync(path.join(d4, 'agent.key'), '0x' + '11'.repeat(32) + '\n')
  let err3 = null
  try { await setupSandbox({ call: node().call, dir: d4 }) } catch (e) { err3 = e.message }
  check('a folder holding a key the sandbox did not make is refused (never a real agent\'s key in a sandbox)', err3 === 'not_a_sandbox_folder')
  const d5 = ownedTmp('pos-sandbox-')
  const realGrantText = JSON.stringify({ kind: 'allowance', chain_id: 8453, account: '0x' + 'ee'.repeat(20) })
  fs.writeFileSync(path.join(d5, 'grant.json'), realGrantText)
  let err5 = null
  try { await setupSandbox({ call: node().call, dir: d5 }) } catch (e) { err5 = e.message }
  check('...and a folder holding a grant.json that is not a sandbox\'s, which is left as it was', err5 === 'not_a_sandbox_folder' && fs.readFileSync(path.join(d5, 'grant.json'), 'utf8') === realGrantText)
  fs.rmSync(d5, { recursive: true, force: true })

  // The approval, as the sandbox's own "user".
  let clock = Date.UTC(2026, 11, 8, 12)
  const store = approvalStore(path.join(dir, 'state'), s.agent, { now: () => clock })
  const g = readGrant(grant, { spender: s.agent })
  const asked = store.ask({ legs: [{ ticker: 'NVDA', usd: 30 }], account: s.wallet, agent: s.agent, grant: grantId(g) })
  approveInSandbox({ dir, id: asked.id, now: () => clock })
  const ok = await checkApproval({ store, id: asked.id, legs: [{ ticker: 'NVDA', usd: 30 }], account: s.wallet, agent: s.agent, grant: grantId(g), call: null, now: () => clock })
  check('sandbox.mjs approve signs as the sandbox\'s wallet, and the run takes it as a wallet\'s approval', ok.ok === true, JSON.stringify(ok))
  const realWallet = store.ask({ legs: [{ ticker: 'NVDA', usd: 30 }], account: '0x' + 'ee'.repeat(20), agent: s.agent, grant: grantId(g) })
  let err4 = null
  try { approveInSandbox({ dir, id: realWallet.id, now: () => clock }) } catch (e) { err4 = e.message }
  check('...but never a request for any other wallet', err4 === 'not_the_sandbox_wallet' && store.get(realWallet.id).signature === null)
  for (const d of [dir, d2, d3, d4]) fs.rmSync(d, { recursive: true, force: true })
}

console.log('spend.mjs on the command line')
{
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'spend.mjs')
  const dir = ownedTmp('pos-sandbox-cli-')
  const keyFile = path.join(dir, 'agent.key'), grantFile = path.join(dir, 'grant.json')
  fs.writeFileSync(keyFile, '0x' + '42'.repeat(32) + '\n')
  fs.writeFileSync(grantFile, JSON.stringify({ kind: 'allowance', chain_id: 8453, account: '0x' + 'ee'.repeat(20), spender: '0x' + '11'.repeat(20), token: USDC_BASE, cap: '1', sandbox: true }))
  const run = (args) => new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, 'buy $5 of NVDA on Base', '--grant', grantFile, '--key-file', keyFile, '--state-dir', path.join(dir, 'state'), ...args], { env: { ...process.env, BASE_RPC_URL: '' } })
    let out = '', err = ''
    p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d })
    p.on('close', (code) => resolve({ code, out, err }))
  })
  const a = await run(['--rpc', 'https://mainnet.base.org'])
  check('a sandbox grant against Base is refused (exit 2) before anything is read', a.code === 2 && /"outcome":"sandbox_grant"/.test(a.out), a.code + a.out + a.err)
  const b = await run(['--sandbox', '--rpc', 'https://mainnet.base.org'])
  check('--sandbox with an RPC that is not on this machine is refused (exit 2)', b.code === 2 && /usage/.test(b.err), b.code + b.out)
  // --sandbox takes only what sandbox.mjs made: a sandbox grant and a key, each in a folder with its sandbox.json.
  const n1 = await run(['--sandbox', '--rpc', 'http://127.0.0.1:9'])
  check('--sandbox with a folder sandbox.mjs did not mark: refused (exit 2) before the fork is asked', n1.code === 2 && /"outcome":"not_a_sandbox_grant"/.test(n1.out), n1.code + n1.out)
  fs.writeFileSync(path.join(dir, 'sandbox.json'), '{}\n')
  const realGrant = path.join(dir, 'real.json')
  fs.writeFileSync(realGrant, JSON.stringify({ kind: 'allowance', chain_id: 8453, account: '0x' + 'ee'.repeat(20), spender: '0x' + '11'.repeat(20), token: USDC_BASE, cap: '1' }))
  const n2 = await new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, 'buy $5 of NVDA on Base', '--grant', realGrant, '--key-file', keyFile, '--state-dir', path.join(dir, 'state'), '--sandbox', '--rpc', 'http://127.0.0.1:9'], { env: { ...process.env, BASE_RPC_URL: '' } })
    let out = ''; p.stdout.on('data', (x) => { out += x }); p.on('close', (code) => resolve({ code, out }))
  })
  check('...and a real grant, even in a marked folder', n2.code === 2 && /"outcome":"not_a_sandbox_grant"/.test(n2.out), n2.code + n2.out)
  const elsewhere = ownedTmp('pos-real-key-'), realKey = path.join(elsewhere, 'agent.key')
  fs.writeFileSync(realKey, '0x' + '43'.repeat(32) + '\n')
  const n3 = await new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, 'buy $5 of NVDA on Base', '--grant', grantFile, '--key-file', realKey, '--state-dir', path.join(dir, 'state'), '--sandbox', '--rpc', 'http://127.0.0.1:9'], { env: { ...process.env, BASE_RPC_URL: '' } })
    let out = ''; p.stdout.on('data', (x) => { out += x }); p.on('close', (code) => resolve({ code, out }))
  })
  check('...and a key from a folder that is not a sandbox\'s (a real agent\'s)', n3.code === 2 && /"outcome":"not_a_sandbox_grant"/.test(n3.out), n3.code + n3.out)
  // A real run under a policy keeps its day in the user's own folder: --state-dir cannot start a fresh day elsewhere.
  fs.writeFileSync(path.join(elsewhere, 'grant.json'), JSON.stringify({ kind: 'allowance', chain_id: 8453, account: '0x' + 'ee'.repeat(20), spender: '0x' + '11'.repeat(20), token: USDC_BASE, cap: '1' }))
  fs.writeFileSync(path.join(elsewhere, 'policy.json'), JSON.stringify({ maxPerBuyUsd: 5, maxPerDayUsd: 10 }))
  const sd = await new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, 'buy $5 of NVDA on Base', '--grant', path.join(elsewhere, 'grant.json'), '--key-file', realKey, '--state-dir', path.join(elsewhere, 'state'), '--rpc', 'https://127.0.0.1:9'], { env: { ...process.env, BASE_RPC_URL: '' } })
    let out = ''; p.stdout.on('data', (x) => { out += x }); p.on('close', (code) => resolve({ code, out }))
  })
  check('a policy in force and --state-dir elsewhere: refused (exit 2) before anything is asked', sd.code === 2 && /"outcome":"policy_state_dir"/.test(sd.out) && !fs.existsSync(path.join(elsewhere, 'state')), sd.code + sd.out)
  fs.rmSync(elsewhere, { recursive: true, force: true })
  const c = await run(['--sandbox', '--rpc', 'http://127.0.0.1:9'])
  check('--sandbox with nothing at the fork\'s address: exit 3, nothing sent, the event says sandbox', c.code === 3 && /"outcome":"rpc_unavailable"/.test(c.out) && /"sandbox":true/.test(c.out), c.code + c.out)
  const d = await run(['--rpc', 'http://127.0.0.1:8545'])
  check('without --sandbox, an http RPC is refused as before', d.code === 2 && /usage/.test(d.err))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
