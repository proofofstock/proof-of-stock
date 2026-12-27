// packages/buy-skill/buy-stock-token/scripts/agent-wallet.mjs: the agent's own address for the limit mode.
//
//   node agent-wallet.mjs new <file>       make a new key in <file> (refuses to overwrite) and print its address
//   node agent-wallet.mjs address <file>   print the address of the key in <file>
//   node agent-wallet.mjs seal <file>      seal a plain key file with Windows (DPAPI, this user on this computer): the
//                                          same key, the same address, no longer readable as text (key-store.mjs).
//                                          On Windows `new` seals the file it writes
//   node agent-wallet.mjs revoke <file> <grant.json>   give a spend permission up from the agent's side (the manager's
//                                          revokeAsSpender): after it, no spend under that grant goes through. An
//                                          allowance is revoked by the user, by approving 0 in the wallet
//   node agent-wallet.mjs return <file> <grant.json>   send every USDC the agent's address holds back to the wallet
//                                          that grant names, and nowhere else: after a run that ended with the USDC
//                                          in the agent's address (exit 6, `stranded`)
//   [--state-dir <dir>]                    revoke and return take the agent's lock there, as a buy does
//
// ⚠ It prints the address only, never the key. The key file is written once, readable by its owner only where the
//   system allows it. It is the agent's key, not the user's: send it a little ETH on Base for gas and nothing else; the
//   USDC of each buy is taken under the user's limit and leaves it within seconds.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { signerFromFile, signerFromKey, toHex, rpcClient, sendAndWait, ethCall, DEFAULT_RPC } from './chain.mjs'
import { sealKey, SEALED } from './key-store.mjs'
import { readGrant, revokeAsSpenderData, SPEND_PERMISSION_MANAGER, USDC_BASE, balanceOfData, usdcTransferData, decodeUint } from './permission.mjs'

/** Write a new file and flush it to disk before going on: a power cut never leaves a key file half written. */
function writeDurable (file, text) {
  const fd = fs.openSync(file, 'wx', 0o600)
  try { fs.writeSync(fd, text); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

/** Make a key file and return its address. Throws 'exists' rather than overwrite one. `seal`: written sealed. */
export function newAgentKey (file, { seal = null, unseal } = {}) {
  let key
  for (;;) { key = crypto.randomBytes(32); try { signerFromKey(Uint8Array.from(key)); break } catch (_) { /* outside the curve's range: draw again */ } }
  const address = signerFromKey(Uint8Array.from(key)).address
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
  if (fs.existsSync(file)) throw new Error('exists')
  let text
  try { text = seal ? seal(toHex(key)) : toHex(key) } finally { key.fill(0) }
  try { writeDurable(file, text + '\n') } catch (e) { throw new Error(e.code === 'EEXIST' ? 'exists' : 'unwritable') }
  let again = null
  try { again = signerFromFile(file, unseal ? { unseal } : {}).address } catch (_) {}
  if (again !== address) { fs.rmSync(file, { force: true }); throw new Error('seal_check_failed') } // never a key file that does not open
  return address
}

/**
 * Seal a plain key file in place and return its address.
 *   1. The sealed text is written beside it (`.sealing`), flushed to disk, and opened again: only if it gives the same
 *      address does anything else happen. Until then the plain file is untouched.
 *   2. The plain file is overwritten in place by the sealed text, which is longer, so every byte of the key in that
 *      file is written over, then flushed; it must open to the same address again.
 *   3. The `.sealing` copy goes.
 * A power cut at any step leaves a file that opens to the key: the plain one, or a sealed one. What it cannot reach:
 * copies made before (where the key came from, backups, shadow copies), and an SSD's own remapping of the old block.
 */
export function sealKeyFile (file, { seal = sealKey, unseal } = {}) {
  let text
  try { text = fs.readFileSync(file, 'utf8').trim() } catch (_) { throw new Error('key_file_unreadable') }
  if (SEALED.test(text)) throw new Error('already_sealed')
  const address = signerFromFile(file).address // a plain key of the right form, or a code
  const opens = (f) => { try { return signerFromFile(f, unseal ? { unseal } : {}).address === address } catch (_) { return false } }
  const next = file + '.sealing'
  fs.rmSync(next, { force: true })
  const sealed = seal(text) + '\n'
  text = null
  try { writeDurable(next, sealed) } catch (_) { throw new Error('unwritable') }
  if (!opens(next)) { fs.rmSync(next, { force: true }); throw new Error('seal_check_failed') }
  try {
    const fd = fs.openSync(file, 'r+')
    try { fs.writeSync(fd, sealed, 0); fs.ftruncateSync(fd, Buffer.byteLength(sealed)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  } catch (_) { throw new Error('key_file_busy') } // held open by another program: the plain file and the sealed copy both stand
  if (!opens(file)) { try { fs.copyFileSync(next, file) } catch (_) {} throw new Error('seal_check_failed') }
  fs.rmSync(next, { force: true })
  return address
}

/**
 * What a revoke or a return sends is kept in the agent's record (spend.mjs openStore) once signed and before it is sent,
 * and let go on its receipt: one whose outcome is not known is read by the next run first, as a buy's is.
 */
const kept = (open, what) => (open ? { onSent: (s) => open.add({ hash: s.hash, nonce: s.nonce, at: Date.now(), what, fee: s.maxFeePerGas, tip: s.tip }) } : {})
const letGo = (open, hash) => { if (open) { try { open.remove(hash) } catch (_) {} } }

/** Revoke a spend permission as its spender. Returns { hash } or throws a code. */
export async function revokeGrant ({ signer, grant, call, send = sendAndWait, open = null }) {
  const g = readGrant(grant, { spender: signer.address, now: grant && grant.permission ? grant.permission.start * 1000 : Date.now() })
  if (g.kind !== 'spend_permission') throw new Error('allowance_is_revoked_in_the_wallet')
  const r = await send({ call, signer, to: SPEND_PERMISSION_MANAGER, data: revokeAsSpenderData(g.permission), ...kept(open, 'revoke') })
  letGo(open, r.hash)
  if (!r.ok) throw new Error('reverted')
  return { hash: r.hash }
}

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
/** How far back a return without the agent's record looks for the USDC sent to the agent: about eight days of Base. */
export const SOURCE_LOOKBACK_BLOCKS = 360_000
const DUST = 10_000n // a cent of USDC
const LOG_WINDOW = 9_000 // under the block range public Base RPCs answer eth_getLogs for

/**
 * The wallets the agent's USDC came from, read on chain: USDC Transfer logs to the agent, newest first, until their sum
 * covers `amount`. Returns { sources: [address], covered }. An answer that cannot be read throws (nothing is sent on a
 * guess).
 */
export async function sourcesOnChain ({ call, agent, amount, lookback = SOURCE_LOOKBACK_BLOCKS }) {
  const head = BigInt(await call('eth_blockNumber', []))
  const to = '0x' + String(agent).toLowerCase().slice(2).padStart(64, '0')
  const sources = new Set()
  let sum = 0n
  for (let hi = head; hi >= 0n && head - hi < BigInt(lookback); hi -= BigInt(LOG_WINDOW)) {
    const lo = hi - BigInt(LOG_WINDOW) + 1n > 0n ? hi - BigInt(LOG_WINDOW) + 1n : 0n
    const logs = await call('eth_getLogs', [{ address: USDC_BASE, topics: [TRANSFER_TOPIC, null, to], fromBlock: '0x' + lo.toString(16), toBlock: '0x' + hi.toString(16) }])
    if (!Array.isArray(logs)) throw new Error('rpc_bad_answer')
    const mine = logs.filter((l) => String(l.address).toLowerCase() === USDC_BASE && Array.isArray(l.topics) && String(l.topics[0]).toLowerCase() === TRANSFER_TOPIC && String(l.topics[2]).toLowerCase() === to && /^0x[0-9a-f]{64}$/i.test(String(l.topics[1])) && /^0x[0-9a-f]{1,64}$/i.test(String(l.data)))
      .sort((a, b) => Number(BigInt(b.blockNumber) - BigInt(a.blockNumber)) || Number(BigInt(b.logIndex || 0) - BigInt(a.logIndex || 0)))
    for (const l of mine) {
      // Under a cent counts toward what is covered, but its sender is not named: anyone can send the agent dust, and it
      // must not block a return. Dust alone names no wallet, so it never returns anything by itself.
      if (BigInt(l.data) >= DUST) sources.add('0x' + String(l.topics[1]).toLowerCase().slice(26))
      sum += BigInt(l.data)
      if (sum >= amount) return { sources: [...sources], covered: true }
    }
    if (lo === 0n) break
  }
  return { sources: [...sources], covered: false }
}

/**
 * The agent's USDC back to the user (outside review, 08.12: a run that ended with the USDC in the agent's address left
 * only "do not retry"). Every USDC the agent holds goes to the wallet the grant names, the grant read as for a buy (for
 * this agent, USDC on Base), at any time in its life, even revoked or ended: nothing is sent anywhere else. With the
 * agent's record, only the grant of the wallet the USDC came from is taken ('other_wallet' for any other). Returns
 * { amount, to, hash } (hash null when there was nothing to send), or throws a code; an error with a hash has an
 * unknown outcome.
 */
export async function returnUsdc ({ signer, grant, call, send = sendAndWait, open = null, lookback = SOURCE_LOOKBACK_BLOCKS }) {
  const g = readGrant(grant, { spender: signer.address, now: grant && grant.permission ? grant.permission.start * 1000 : Date.now() })
  const amount = decodeUint(await ethCall(call, USDC_BASE, balanceOfData(signer.address)))
  if (amount == null) throw new Error('rpc_bad_answer')
  if (amount === 0n) return { amount, to: g.account, hash: null }
  // The wallet the agent's USDC came from, as the record keeps it: a grant of any other wallet is refused, nothing sent
  // (outside audit, 08.12). With no record (an older run, a deleted record, another --state-dir), it is read on chain:
  // the USDC transfers into the agent, newest first, until they cover what it holds; every one of them must be from the
  // grant's wallet (pre-merge audit, 08.12: falling back to the grant's wallet let a grant of wallet Y take X's USDC).
  const src = open && typeof open.from === 'function' ? open.from() : null
  const account = String(g.account).toLowerCase()
  if (src && src !== account) { const e = new Error('other_wallet'); e.from = src; throw e }
  if (!src) {
    const found = await sourcesOnChain({ call, agent: signer.address, amount, lookback })
    // From one other wallet only: that wallet's grant takes it. From several: no grant can, and none is guessed.
    if (found.sources.length > 1) { const e = new Error('mixed_sources'); e.sources = found.sources; throw e }
    if (found.sources.length === 1 && found.sources[0] !== account) { const e = new Error('other_wallet'); e.from = found.sources[0]; throw e }
    if (!found.covered || found.sources.length === 0) throw new Error('no_source')
  }
  const r = await send({ call, signer, to: USDC_BASE, data: usdcTransferData(g.account, amount), ...kept(open, 'return') })
  letGo(open, r.hash)
  if (!r.ok) throw new Error('reverted')
  if (open && typeof open.clearFrom === 'function') { try { open.clearFrom() } catch (_) {} }
  return { amount, to: g.account, hash: r.hash }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
// The command line answers with process.exitCode and lets Node end on its own, never with process.exit(). On Windows,
// process.exit() right after a fetch can race a V8 background thread posting to the main loop while it is torn down:
// libuv asserts (UV_HANDLE_CLOSING, src/win/async.c) and the process dies with 0xC0000409 after printing its answer, so
// a caller reading the exit code (exit 6: sent, outcome unknown) gets a crash instead (spend.test.mjs, 25-26.12).
/** @param {string[]} args @returns {Promise<number>} the exit code */
async function cli (args) {
  const sd = args.indexOf('--state-dir'), stateArg = sd >= 0 ? args.splice(sd, 2)[1] : null
  const [cmd, file, grantFile] = args
  const withGrant = cmd === 'revoke' || cmd === 'return'
  if (!['new', 'address', 'seal', 'revoke', 'return'].includes(cmd) || !file || withGrant !== Boolean(grantFile) || (sd >= 0 && !stateArg)) { console.error('usage: node agent-wallet.mjs new|address|seal <key file>  |  revoke|return <key file> <grant.json> [--state-dir <dir>]'); return 2 }
  try {
    if (withGrant) {
      // The same locks a buy takes: the agent's (its key sends one thing at a time), then the grant's.
      const { lockGrant, lockAgent, openStore, DEFAULT_STATE_DIR } = await import('./spend.mjs')
      const signer = signerFromFile(file)
      const stateDir = stateArg || DEFAULT_STATE_DIR
      const unlockAgent = lockAgent(stateDir, signer.address)
      if (!unlockAgent) throw new Error('busy')
      let unlock
      try { unlock = lockGrant(grantFile) } catch (e) { unlockAgent(); throw e }
      if (!unlock) { unlockAgent(); throw new Error('busy') }
      const call = rpcClient(process.env.BASE_RPC_URL || DEFAULT_RPC)
      const open = openStore(stateDir, signer.address)
      let r, failed = null
      try {
        const grant = JSON.parse(fs.readFileSync(grantFile, 'utf8'))
        r = cmd === 'revoke' ? await revokeGrant({ signer, grant, call, open }) : await returnUsdc({ signer, grant, call, open })
      } catch (e) { failed = e } finally { unlock(); unlockAgent() }
      // Out only once both locks are gone (outside review, 08.12: exit inside the catch skipped the finally, and every
      // run of the agent answered "busy" for ten minutes while nothing ran).
      if (failed && failed.hash) { console.log(JSON.stringify({ event: 'stopped', why: `Sent, but its outcome is not known: look at ${`https://basescan.org/tx/${failed.hash}`} before running it again. The next run of the agent reads it first.`, hash: failed.hash })); return 6 }
      if (failed && failed.message === 'mixed_sources') { console.log(JSON.stringify({ event: 'stopped', outcome: 'mixed_sources', sources: failed.sources, why: 'The USDC the agent holds came from more than one wallet, and the agent keeps no record of whose is whose. Nothing sent: the user splits it by hand with the agent’s key, after looking at the transfers on Basescan.' })); return 2 }
      if (failed && failed.message === 'no_source') { console.log(JSON.stringify({ event: 'stopped', outcome: 'no_source', why: 'The agent keeps no record of the wallet its USDC came from, and the USDC sent to it in about the last eight days does not cover what it holds. Nothing sent: look at the agent’s address on Basescan to see which wallet sent it, then move it with the agent’s key to that wallet.' })); return 2 }
      if (failed && failed.message === 'other_wallet') { console.log(JSON.stringify({ event: 'stopped', why: `The agent's USDC came from ${failed.from}, not from the wallet this grant names. Nothing sent: run it again with the grant of ${failed.from}.`, from: failed.from })); return 2 }
      if (failed) throw failed
      if (cmd === 'revoke') console.log(JSON.stringify({ event: 'revoked', hash: r.hash, explorer: `https://basescan.org/tx/${r.hash}` }))
      else console.log(JSON.stringify({ event: 'returned', usd: Number(r.amount) / 1e6, to: r.to, ...(r.hash ? { hash: r.hash, explorer: `https://basescan.org/tx/${r.hash}` } : { note: 'The agent holds no USDC: nothing sent.' }) }))
      return 0
    }
    if (cmd === 'seal') {
      const address = sealKeyFile(file)
      console.log(JSON.stringify({ event: 'sealed', address, file: path.resolve(file), note: 'Opens only for this Windows user on this computer. A copy of the key elsewhere (where it came from, a backup) is not sealed: delete those you do not need. Before reinstalling Windows, move the ETH out.' }))
      return 0
    }
    const sealIt = cmd === 'new' && process.platform === 'win32' ? sealKey : null
    const address = cmd === 'new' ? newAgentKey(file, { seal: sealIt }) : signerFromFile(file).address
    console.log(JSON.stringify({ event: cmd === 'new' ? 'created' : 'address', address, file: path.resolve(file), ...(cmd === 'new' ? { sealed: Boolean(sealIt) } : {}) }))
    return 0
  } catch (e) {
    const why = { exists: 'That file exists: not overwriting a key.', already_sealed: 'That key file is sealed already.', sealing_needs_windows: 'Sealing uses Windows (DPAPI): run it on Windows.', busy: 'A buy, a revoke or a return of this agent is running: wait for it.', lock_unwritable: 'The state folder (--state-dir) or the grant file\'s folder cannot be written, for the lock. Nothing was sent.', not_recorded: 'The agent\'s record of its open transactions cannot be written. Nothing was sent.', key_file_busy: 'Another program holds the key file open: close it and run seal again. Nothing was changed.' }
    console.log(JSON.stringify({ event: 'stopped', why: why[e.message] || `It could not be done (${e.message}).` }))
    return 2
  }
}
if (isMain) process.exitCode = await cli(process.argv.slice(2))
