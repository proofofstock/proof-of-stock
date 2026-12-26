// evm/guard/ops/drill.mjs: the four drills of Spec A §5 on the Base Sepolia TESTNET guard, as scripted steps, each
// recorded with its transaction hash or the block its reads were made at, in deployments/base-sepolia-drills.json,
// from which the public page docs/guard-drills.md is written (`page`).
//
//   stolen-halter   a halter key halts everything; the guardian revokes it; the halt cannot be lifted, only run out.
//   stolen-beater   what a beater key can do (beat: keep the guard looking fresh) and everything it cannot.
//   dead-recorder   the beats stop; within 30 min every token reads STALE, deposits stop, exits still work.
//   reorg-resend    a halt the recorder intends is not at the safe head (as after a reorg dropped it): the beat job
//                   refuses to beat until the halt is sent again. A real reorg cannot be ordered on a testnet; the
//                   drill makes the state a reorg leaves, which is the state the reconcile exists for.
//
// Steps are of four kinds. `send`: this script runs `cast send --account <name>` and the owner types the keystore
// password in the terminal (this script never sees a key or a password). `guardian`: the guardian's browser wallet
// sends it (Blockscout write tab); `tx --tx <hash>` records it after checking it on chain. `host`: an operator
// command on the host, recorded with its time. `observe`: eth_calls at one block, recorded with their answers.
//
//   node ops/drill.mjs plan <drill>                       the steps, with the exact commands and calldata
//   node ops/drill.mjs send <drill> <step> --account <keystore name>
//   node ops/drill.mjs tx <drill> <step> --tx <hash>      record a transaction sent elsewhere (the guardian's)
//   node ops/drill.mjs host <drill> <step>                record that the operator ran the host step now
//   node ops/drill.mjs observe <drill> <step>
//   node ops/drill.mjs page                               rewrite docs/guard-drills.md from the record
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PUBLIC_RPCS, BASE_SEPOLIA, HALTER, BEATER, ISSUERS, calldata, selector, decodeCheck, decodeGlobal, decodeLease, rpc, readRecord, refuseOldGuard } from './guard-chain.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const DRILLS_FILE = path.resolve(HERE, '..', 'deployments', 'base-sepolia-drills.json')
export const PAGE_FILE = path.resolve(HERE, '..', '..', '..', 'docs', 'guard-drills.md')
export const EXPLORER = 'https://base-sepolia.blockscout.com'
const OPERATOR = 5
const FLAG_NAMES = Object.freeze({ 1: 'NOT_LISTED', 2: 'STALE', 4: 'HALTED', 8: 'PAUSED', 16: 'CODE_CHANGED', 32: 'ZERO_ADDRESS', 64: 'IDENTITY_UNREADABLE', 128: 'NEW_IDENTITY' })
export const flagNames = (f) => Object.entries(FLAG_NAMES).filter(([b]) => f & Number(b)).map(([, n]) => n)
export const ERRORS = Object.freeze({ [selector('MissingRole(bytes32)')]: 'MissingRole', [selector('NotGuardian()')]: 'NotGuardian', [selector('NotAcquirable(address,uint256,uint16,uint64)')]: 'NotAcquirable', [selector('NotYet(uint64)')]: 'NotYet', [selector('RoleConflict(address)')]: 'RoleConflict' })
const u256 = (v) => BigInt(v).toString(16).padStart(64, '0')
const addr = (a) => a.slice(2).toLowerCase().padStart(64, '0')
const vaultCall = {
  deposit: (assets, receiver) => selector('deposit(uint256,address)') + u256(assets) + addr(receiver),
  redeem: (shares, receiver, owner) => selector('redeem(uint256,address,address)') + u256(shares) + addr(receiver) + addr(owner),
  balanceOf: (a) => selector('balanceOf(address)') + addr(a),
}
const erc20 = { approve: (s, v) => selector('approve(address,uint256)') + addr(s) + u256(v), mint: (to, v) => selector('mint(address,uint256)') + addr(to) + u256(v) }
const requireAcquirable = (t) => selector('requireAcquirable(address)') + addr(t)
const ONE = 10n ** 18n

/** Who and what the drills act on, from the deployment record. Missing roles are null: their steps say so. */
export function contextOf (rec) {
  if (!rec || rec.testnet !== true || rec.chain_id !== BASE_SEPOLIA) throw new Error('no Base Sepolia testnet record')
  const r = rec.roles || {}
  return {
    guard: rec.contracts.PosGuard.address.toLowerCase(),
    testds: rec.test_tokens.dinari_standin.address.toLowerCase(),
    vault: rec.examples?.GuardedVault?.address?.toLowerCase() || null,
    deployer: (r.deployer || '').toLowerCase() || null,
    guardian: (r.guardian || '').toLowerCase() || null,
    halter: ((r.halters || r.halters_intended || [])[1] || '').toLowerCase() || null,
    beater: ((r.beaters || r.beaters_intended || [r.beater || r.beater_intended])[0] || '').toLowerCase() || null,
  }
}

/**
 * The log entry of a step this tool sent, from cast's receipt: only a mined, successful transaction from the account
 * the step names is recorded (review of #660: the send path now requires status 1, as the tx path does).
 */
export function sentEntryOf (rc, s, n, at, from) {
  if (String(rc.from || '').toLowerCase() !== from) throw new Error(`sent from ${rc.from}, the step needs ${from}`)
  if (Number(rc.status) !== 1) throw new Error(`the transaction ${rc.transactionHash} reverted`)
  return { step: n, at, what: s.what, tx: rc.transactionHash, block: Number(rc.blockNumber), from: from, status: 1 }
}

/** The steps of each drill. Pure: from the context alone, so `plan` and the tests see exactly what `send` sends. */
export function drillsOf (c) {
  const need = (k) => { if (!c[k]) throw new Error(`the record names no ${k} yet`); return c[k] }
  const g = c.guard
  return {
    'stolen-halter': {
      title: 'A stolen halter key',
      shows: 'A halter key can halt everything, and nothing more. The guardian revokes it at once; the halt it sent cannot be lifted by anyone and runs out at its own end (at most 6 h). Getting the role back takes the 48 h delay.',
      steps: [
        { kind: 'send', who: 'halter (halter-2)', from: () => need('halter'), to: g, data: () => calldata.haltAll(OPERATOR, 900), what: 'the "stolen" halter halts everything for 15 min (haltAll, reason OPERATOR)' },
        { kind: 'observe', what: 'every token is HALTED; acquiring reverts', calls: () => [checkCall(g, c.testds), { label: 'requireAcquirable(TESTDS)', to: g, data: requireAcquirable(c.testds) }] },
        { kind: 'guardian', fn: 'revokeRole(bytes32,address)', args: () => ['HALTER = ' + HALTER, need('halter')], to: g, data: () => calldata.revokeRole(HALTER, need('halter')), what: 'the guardian revokes the halter, effective at once' },
        { kind: 'observe', what: 'the revoked key can no longer halt; the halt it sent still stands', calls: () => [{ label: 'haltAll from the revoked key', to: g, from: need('halter'), data: calldata.haltAll(OPERATOR, 900) }, checkCall(g, c.testds), { label: 'global()', to: g, data: calldata.global(), decode: 'global' }] },
        { kind: 'observe', what: 'after its 15 min the halt is gone by itself', wait: 'run 15 min after step 1', calls: () => [checkCall(g, c.testds)] },
        { kind: 'guardian', fn: 'proposeRole(bytes32,address)', args: () => ['HALTER = ' + HALTER, need('halter')], to: g, data: () => calldata.proposeRole(HALTER, need('halter')), what: 'the guardian proposes the halter again; anyone may execute it 48 h later' },
        { kind: 'send', who: 'any key (the deployer)', from: () => need('deployer'), to: g, data: () => calldata.executeRole(HALTER, need('halter')), what: 'executeRole after the 48 h delay', wait: 'run 48 h after step 6' },
      ],
    },
    'stolen-beater': {
      title: 'A stolen beater key',
      shows: 'Everything a beater key can do: beat, which keeps the guard looking fresh and so could hide a dead recorder until the guardian revokes it. Everything it cannot: halt, lift a halt, grant or revoke a role, touch identity.',
      steps: [
        { kind: 'observe', what: 'each call from the beater key, simulated at one block (nothing is sent)', calls: () => {
          const b = need('beater')
          return [
            { label: 'beat()', to: g, from: b, data: calldata.beat() },
            { label: 'haltAll', to: g, from: b, data: calldata.haltAll(OPERATOR, 900) },
            { label: 'halt([TESTDS])', to: g, from: b, data: calldata.halt([c.testds], OPERATOR, 900) },
            { label: 'haltIssuer(dinari)', to: g, from: b, data: calldata.haltIssuer(ISSUERS.dinari, OPERATOR, 900) },
            { label: 'proposeRole(HALTER, beater)', to: g, from: b, data: calldata.proposeRole(HALTER, b) },
            { label: 'revokeRole(BEATER, beater)', to: g, from: b, data: calldata.revokeRole(BEATER, b) },
          ]
        } },
      ],
    },
    'dead-recorder': {
      title: 'A dead recorder',
      shows: 'The beats stop. Within 30 min every token reads STALE: the vault refuses deposits, and a holder still redeems. Exits are never gated by a missing beat.',
      steps: [
        { kind: 'send', who: 'the deployer (owner of the test dShare)', from: () => need('deployer'), to: c.testds, data: () => erc20.mint(need('deployer'), 10n * ONE), what: 'setup: mint 10 TESTDS to the deployer' },
        { kind: 'send', who: 'the deployer', from: () => need('deployer'), to: c.testds, data: () => erc20.approve(need('vault'), 10n * ONE), what: 'setup: approve the vault' },
        { kind: 'send', who: 'the deployer', from: () => need('deployer'), to: () => need('vault'), data: () => vaultCall.deposit(5n * ONE, need('deployer')), what: 'setup: deposit 5 TESTDS while beats are fresh' },
        { kind: 'host', cmd: 'ssh "$STP_HOST" sudo systemctl stop pos-guard-beat-1.timer pos-guard-beat-2.timer', what: 'the recorder "dies": the beat timer is stopped' },
        { kind: 'observe', what: 'STALE; deposits refused; redeem still works', wait: 'run 31 min after step 4', calls: () => [checkCall(g, c.testds), { label: 'global()', to: g, data: calldata.global(), decode: 'global' }, { label: 'vault.deposit from the deployer', to: need('vault'), from: need('deployer'), data: vaultCall.deposit(ONE, need('deployer')) }, { label: 'vault.redeem from the deployer', to: need('vault'), from: need('deployer'), data: vaultCall.redeem(ONE, need('deployer'), need('deployer')) }] },
        { kind: 'send', who: 'the deployer', from: () => need('deployer'), to: () => need('vault'), data: () => vaultCall.redeem(ONE, need('deployer'), need('deployer')), what: 'a real exit while STALE: redeem 1 share' },
        { kind: 'host', cmd: 'ssh "$STP_HOST" sudo systemctl start pos-guard-beat-1.timer pos-guard-beat-2.timer', what: 'the recorder comes back' },
        { kind: 'observe', what: 'fresh again after the next beat', wait: 'run 6 min after step 7', calls: () => [checkCall(g, c.testds), { label: 'global()', to: g, data: calldata.global(), decode: 'global' }] },
      ],
    },
    'reorg-resend': {
      title: 'A halt lost to a reorg is sent again before the next beat',
      shows: 'The recorder intends a halt that is not on chain at the safe head. The beat job refuses to beat (and alerts) until a halter sends it again; then the beats resume. A guard never reads fresh while a halt it should hold is missing.',
      steps: [
        { kind: 'host', cmd: `ssh "$STP_HOST" 'echo {\\"v\\":1,\\"halts\\":[{\\"scope\\":\\"token\\",\\"token\\":\\"${c.testds}\\",\\"reason\\":5,\\"until\\":'$(( $(date +%s) + 1200 ))'}]} | sudo -u posguard tee /var/lib/posguard/intended-halts.json'`, what: 'the recorder intends a 20-min halt of TESTDS that never reached the chain' },
        { kind: 'observe', what: 'no beat since: the last beat stands still (journalctl -u pos-guard-beat@1 -u pos-guard-beat@2 says halt_missing)', wait: 'run 6 min after step 1', calls: () => [{ label: 'global()', to: g, data: calldata.global(), decode: 'global' }, { label: 'tokenLease(TESTDS)', to: g, data: calldata.tokenLease(c.testds), decode: 'lease' }] },
        { kind: 'send', who: 'halter (halter-2)', from: () => need('halter'), to: g, data: () => calldata.halt([c.testds], OPERATOR, 1200), what: 'the halt is sent again (20 min, so it ends no earlier than intended)' },
        { kind: 'observe', what: 'the halt is on chain and the beats resume', wait: 'run 6 min after step 3', calls: () => [{ label: 'global()', to: g, data: calldata.global(), decode: 'global' }, { label: 'tokenLease(TESTDS)', to: g, data: calldata.tokenLease(c.testds), decode: 'lease' }, checkCall(g, c.testds)] },
        { kind: 'host', cmd: 'ssh "$STP_HOST" sudo -u posguard rm /var/lib/posguard/intended-halts.json', what: 'clean up after the halt ends' },
      ],
    },
  }
}
const checkCall = (g, t) => ({ label: 'check(TESTDS, 30 min)', to: g, data: calldata.check(t, 1800), decode: 'check' })
const val = (x) => (typeof x === 'function' ? x() : x)

/** An eth_call that keeps a revert's selector instead of throwing. */
export async function callAt (url, { to, from, data }, block, fetchImpl = fetch) {
  const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data, ...(from ? { from } : {}) }, block] }), signal: AbortSignal.timeout(15_000) })
  const j = await r.json()
  if (!j.error) return { ok: true, result: j.result }
  const d = typeof j.error.data === 'string' ? j.error.data : j.error.data?.data
  const sel = typeof d === 'string' && d.length >= 10 ? d.slice(0, 10) : null
  return { ok: false, revert: sel ? (ERRORS[sel] || sel) : String(j.error.message || 'reverted').slice(0, 80) }
}

export function describeAnswer (call, a) {
  if (!a.ok) return `reverts (${a.revert})`
  if (call.decode === 'check') { const c = decodeCheck(a.result); return `ok=${c.ok}, flags ${c.flags} [${flagNames(c.flags).join(', ') || 'none'}]${c.haltedUntil ? `, halted until ${c.haltedUntil}` : ''}` }
  if (call.decode === 'global') { const g = decodeGlobal(a.result); return `lastBeat ${g.lastBeat}, all halted until ${g.allUntil}` }
  if (call.decode === 'lease') { const l = decodeLease(a.result); return `until ${l.until}, reason ${l.reason}` }
  return 'succeeds'
}

function readDrills (file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e }
  return { testnet: true, network: 'base-sepolia', chain_id: BASE_SEPOLIA, notice: 'TESTNET ONLY. Drills of Spec A §5 against the Base Sepolia PosGuard; every entry is a transaction or a read at a block anyone can check.', drills: {} }
}
/** Appends one step's entry to the drill's current run (a new run starts at step 1). */
export function addEntry (log, drill, entry) {
  const runs = (log.drills[drill] ||= { runs: [] }).runs
  if (entry.step === 1 || !runs.length) runs.push({ started_at: entry.at, steps: [] })
  runs[runs.length - 1].steps.push(entry)
  return log
}

/** The public page, from the record. Pure. */
export function renderPage (log, defs) {
  const out = ['# PosGuard drills on Base Sepolia (testnet)', '',
    '> **TESTNET ONLY.** These drills run against the PosGuard deployed on Base Sepolia (chain 84532) with stand-in tokens. Nothing here is on a mainnet, and nothing here is a product. See [the guard registry](guard-registry.md#posguard-on-base-sepolia-testnet).', '',
    'Spec A asks for four drills before any mainnet step. Each step below is a transaction (linked) or a set of reads made at one block (linked), so anyone can check it. The page is written from `evm/guard/deployments/base-sepolia-drills.json` by `node evm/guard/ops/drill.mjs page`.', '']
  for (const [name, d] of Object.entries(defs)) {
    out.push(`## ${d.title}`, '', d.shows, '', `Script: \`node evm/guard/ops/drill.mjs plan ${name}\``, '')
    const runs = log.drills[name]?.runs || []
    if (!runs.length) { out.push('Not run yet.', ''); continue }
    runs.forEach((run, i) => {
      out.push(`### Run ${i + 1}, ${run.started_at.slice(0, 16).replace('T', ' ')} UTC`, '', '| Step | What | Evidence |', '|---|---|---|')
      for (const s of run.steps) {
        const ev = s.tx ? `[tx ${s.tx.slice(0, 10)}…](${EXPLORER}/tx/${s.tx}) (block ${s.block})`
          : s.block ? `reads at [block ${s.block}](${EXPLORER}/block/${s.block}): ${s.answers.map((a) => `${a.label}: ${a.answer}`).join('; ')}`
            : `operator, ${s.at.slice(0, 16).replace('T', ' ')} UTC: \`${s.cmd}\``
        out.push(`| ${s.step} | ${s.what.replace(/\|/g, '/')} | ${ev.replace(/\|/g, '/')} |`)
      }
      out.push('')
    })
  }
  return out.join('\n')
}

async function receiptOf (hash) {
  for (let i = 0; i < 45; i++) {
    const r = await rpc(PUBLIC_RPCS[0], 'eth_getTransactionReceipt', [hash]).catch(() => null)
    if (r) return r
    await new Promise((res) => setTimeout(res, 2000))
  }
  throw new Error(hash + ' not in a block after 90 s')
}

async function main (argv) {
  const [cmd, drill, stepArg] = argv
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null }
  const recFile = arg('--record') || undefined
  const logFile = arg('--drills') || DRILLS_FILE
  const rec = readRecord(recFile)
  const ctx = contextOf(rec)
  // The page and the plan read the record; a step that sends or records a transaction never goes to an old guard.
  if (cmd === 'send' || cmd === 'tx') refuseOldGuard(rec)
  const defs = drillsOf(ctx)
  if (cmd === 'page') { const page = renderPage(readDrills(logFile), defs); fs.writeFileSync(arg('--page') || PAGE_FILE, page + '\n'); console.log('wrote ' + (arg('--page') || PAGE_FILE)); return }
  const d = defs[drill]
  if (!d) throw new Error('drill is one of ' + Object.keys(defs).join(', '))
  if (cmd === 'plan') {
    console.log(`${d.title} (TESTNET)\n${d.shows}\n`)
    d.steps.forEach((s, i) => {
      let how
      try {
        how = s.kind === 'send' ? `node ops/drill.mjs send ${drill} ${i + 1} --account <keystore of ${s.who}>   (to ${val(s.to)}, data ${val(s.data)})`
          : s.kind === 'guardian' ? `guardian wallet: ${EXPLORER}/address/${s.to}?tab=write_contract  ${s.fn}  ${val(s.args).join(', ')}\n        or: cast send ${s.to} ${val(s.data)} --account <guardian>   then: node ops/drill.mjs tx ${drill} ${i + 1} --tx <hash>`
            : s.kind === 'host' ? `${s.cmd}   then: node ops/drill.mjs host ${drill} ${i + 1}`
              : `node ops/drill.mjs observe ${drill} ${i + 1}`
      } catch (e) { how = '(not yet: ' + e.message + ')' }
      console.log(`${i + 1}. [${s.kind}] ${s.what}${s.wait ? ` (${s.wait})` : ''}\n        ${how}`)
    })
    return
  }
  const n = Number(stepArg)
  const s = d.steps[n - 1]
  if (!s) throw new Error(`${drill} has steps 1 to ${d.steps.length}`)
  const at = new Date().toISOString()
  let entry
  if (cmd === 'send' && s.kind === 'send') {
    const account = arg('--account')
    if (!account) throw new Error('--account <keystore name>: cast asks for its password in this terminal')
    const r = spawnSync('cast', ['send', val(s.to), val(s.data), '--account', account, '--rpc-url', PUBLIC_RPCS[0], '--json'], { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8' })
    if (r.status !== 0) throw new Error('cast send failed')
    entry = sentEntryOf(JSON.parse(r.stdout), s, n, at, val(s.from))
  } else if (cmd === 'tx' && (s.kind === 'guardian' || s.kind === 'send')) {
    const hash = arg('--tx')
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash || '')) throw new Error('--tx <hash>')
    const [t, rc] = [await rpc(PUBLIC_RPCS[0], 'eth_getTransactionByHash', [hash]), await receiptOf(hash)]
    const want = s.kind === 'guardian' ? ctx.guardian : val(s.from)
    if (t.from.toLowerCase() !== want) throw new Error(`the transaction is from ${t.from}, not ${want}`)
    if (t.to.toLowerCase() !== val(s.to) || t.input.toLowerCase() !== val(s.data).toLowerCase()) throw new Error('the transaction is not this step (another target or calldata)')
    if (Number(rc.status) !== 1) throw new Error('the transaction reverted')
    entry = { step: n, at, what: s.what, tx: hash, block: Number(rc.blockNumber), from: t.from.toLowerCase(), status: 1 }
  } else if (cmd === 'host' && s.kind === 'host') {
    entry = { step: n, at, what: s.what, cmd: s.cmd }
  } else if (cmd === 'observe' && s.kind === 'observe') {
    const block = await rpc(PUBLIC_RPCS[0], 'eth_blockNumber')
    const answers = []
    for (const c of s.calls()) answers.push({ label: c.label, answer: describeAnswer(c, await callAt(PUBLIC_RPCS[0], c, block)) })
    entry = { step: n, at, what: s.what, block: Number(block), answers }
  } else throw new Error(`step ${n} of ${drill} is a ${s.kind} step`)
  const log = addEntry(readDrills(logFile), drill, entry)
  fs.writeFileSync(logFile, JSON.stringify(log, null, 2) + '\n')
  console.log(JSON.stringify(entry, null, 2))
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2)).catch((e) => { console.error('[drill] ' + (e && e.message || e)); process.exit(1) })
}
