// packages/buy-skill/buy-stock-token/scripts/spend.test.mjs: the limit mode against a fake Base and a fake service.
// The agent takes USDC only after every check passed, exactly the amount, under a grant for itself; the tokens go to the
// user's wallet; anything that fails after the USDC was taken gives it back; and the agent's key signs real EIP-1559
// transactions for Base only, never shows itself, and never pays more gas than its cap.
//
// Run: node packages/buy-skill/buy-stock-token/scripts/spend.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { spendBuy, spendBasket, parseBasket, lockGrant, lockAgent, lockFile as takeLock, openStore, OPEN_FORGET_MS, BASKET_KEEP_MS } from './spend.mjs'
import { FRESH_MS } from './buy.mjs'
import { decodeSwap } from './buy.mjs'
import { world, WALLET, REAL } from './fake-world.mjs'
import { signerFromKey, signerFromFile, fromHex, keccak, rlp, sendAndWait, MAX_FEE_WEI_PER_TX } from './chain.mjs'
import { newAgentKey, sealKeyFile, revokeGrant, returnUsdc } from './agent-wallet.mjs'
import { sealKey, unsealKey, SEALED } from './key-store.mjs'
import { newPermission, readGrant, SEL, SPEND_PERMISSION_MANAGER as MANAGER, USDC_BASE, ERC6492_SUFFIX } from './permission.mjs'
import { KYBER_ROUTER } from '../../../proofofstock-guard/examples/agent-buy.mjs'
import { loadPolicy, savePolicy, sentStore, approvalStore, approvalText, personalHash, recoverSigner, checkSignature, grantId, APPROVAL_TTL_MS, MAX_PENDING } from './policy.mjs'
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

const KEY = fromHex('0x' + '42'.repeat(32)) // made up for the tests
const agent = signerFromKey(KEY)
const T0 = Date.UTC(2026, 11, 6, 15, 0, 0)
const permission = newPermission({ account: WALLET, spender: agent.address, usdPerDay: 20, days: 10, now: T0 - 3600e3, salt: '7' })
const permGrant = { kind: 'spend_permission', chain_id: 8453, manager: MANAGER, permission, signature: '0x' + '11'.repeat(65) }
const allowGrant = { kind: 'allowance', chain_id: 8453, account: WALLET, spender: agent.address, token: USDC_BASE, cap: '50000000' }
const W = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0')

/** A fake Base for eth_call and balances. `send` is the test's: it records what the agent sends and what happens. */
function chain ({ valid = false, revoked = false, accepted = true, spentToday = 0n, allowance = 50000000n, usdc = 100000000n, agentUsdc = 0n, eth = 10n ** 16n, down = false, fail = {}, delivered = true, heldFails = 0, noBlock = false, earlier = {}, hashBase = 0, incoming = null, logsFail = false } = {}) {
  const sent = [], heldAt = [], logAsks = []
  // The USDC sent to the agent, as Transfer logs: by default all it holds, from the user's wallet, a few blocks back.
  const into = incoming || (agentUsdc > 0n ? [{ from: WALLET, value: agentUsdc, block: 0x1fff00 }] : [])
  let heldLeft = heldFails
  const call = async (method, params) => {
    if (down) throw new Error('rpc_unavailable')
    // What an earlier run left open: its receipt, whether the node holds it, and the agent's nonce on chain.
    if (method === 'eth_getTransactionReceipt') { if (earlier.fail) throw new Error('rpc_unavailable'); return earlier.receipt || null }
    if (method === 'eth_getTransactionByHash') return earlier.known ? { hash: params[0] } : null
    if (method === 'eth_getTransactionCount') {
      const top = sent.filter((x) => x.nonce != null).reduce((m, x) => (x.nonce + 1n > m ? x.nonce + 1n : m), BigInt(earlier.count || 0))
      return '0x' + (params[1] === 'pending' && earlier.pendingCount != null && BigInt(earlier.pendingCount) > top ? BigInt(earlier.pendingCount) : top).toString(16)
    }
    if (method === 'eth_getBalance') return '0x' + eth.toString(16)
    if (method === 'eth_getCode') return '0x' // every address here is an ordinary one
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x' + (10n ** 7n).toString(16) }
    if (method === 'eth_blockNumber') return '0x200000'
    if (method === 'eth_getLogs') {
      if (logsFail) throw new Error('rpc_error')
      const q = params[0], lo = Number(BigInt(q.fromBlock)), hi = Number(BigInt(q.toBlock))
      logAsks.push([lo, hi])
      const to = q.topics[2]
      return into.filter((x) => x.block >= lo && x.block <= hi && to === '0x' + agent.address.toLowerCase().slice(2).padStart(64, '0')).map((x, i) => ({ address: USDC_BASE, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', '0x' + x.from.toLowerCase().slice(2).padStart(64, '0'), to], data: '0x' + x.value.toString(16), blockNumber: '0x' + x.block.toString(16), logIndex: '0x' + i.toString(16) }))
    }
    if (method !== 'eth_call') throw new Error('unexpected ' + method)
    const { to, data } = params[0]
    const sel = data.slice(0, 10)
    if (to === MANAGER && sel === SEL.isValid) return W(valid ? 1 : 0)
    if (to === MANAGER && sel === SEL.isRevoked) return W(revoked ? 1 : 0)
    if (to === MANAGER && sel === SEL.approveWithSignature) { if (accepted === 'revert') throw new Error('reverted'); return W(accepted ? 1 : 0) }
    if (to === MANAGER && sel === SEL.getCurrentPeriod) return '0x' + W(0).slice(2) + W(0).slice(2) + W(spentToday).slice(2)
    if (to === USDC_BASE && sel === SEL.allowance) return W(allowance)
    if (to === USDC_BASE && sel === SEL.balanceOf) return W(data.slice(34).toLowerCase() === agent.address.slice(2).toLowerCase() ? agentUsdc : usdc) // the agent's own, or the user's
    if (to === REAL && sel === SEL.balanceOf) {
      // Read at a block: the tokens are there from the swap's own block on, never before it.
      heldAt.push(params[1])
      if (heldLeft > 0) { heldLeft--; throw new Error('rpc_error') }
      const tag = params[1], swap = sent.find((x) => x.kind === 'swap')
      const landed = swap && (tag === 'latest' || BigInt(tag) >= swap.block)
      return W(delivered && landed ? 10n ** 8n : 0n)
    }
    throw new Error('unexpected call ' + to + ' ' + sel)
  }
  const kindOf = (to, data) => (to === MANAGER ? (data.startsWith(SEL.approveWithSignature) ? 'grant' : 'spend') : to === USDC_BASE ? (data.startsWith(SEL.approve) ? 'approve' : data.startsWith(SEL.transfer) ? 'refund' : 'pull') : to === KYBER_ROUTER ? 'swap' : 'other')
  // As sendAndWait does: an estimate that fails sends nothing; onSent is told before it goes out, and a record that
  // cannot be written sends nothing either. Only what went out is in `sent`.
  const send = async ({ to, data, signer, onSent, nonce: at, minFee, minTip }) => {
    const kind = kindOf(to, data)
    if (fail[kind] === 'estimate') throw new Error('reverted')
    const n = sent.length + 1, block = 100n + BigInt(n - 1), hash = '0x' + String(hashBase + n).padStart(64, '0'), nonce = at != null ? at : 40n + BigInt(n)
    if (onSent) { try { onSent({ hash, nonce, maxFeePerGas: 3n * 10n ** 7n, tip: 10n ** 6n }) } catch (_) { throw new Error('not_recorded') } }
    sent.push({ kind, to, data, from: signer.address, block, nonce: at, minFee, minTip })
    if (fail[kind] === 'not_mined') { const e = new Error('not_mined'); e.hash = hash; e.nonce = nonce; throw e }
    if (fail[kind] === 'sent_unknown') { const e = new Error('sent_unknown'); e.hash = hash; e.nonce = nonce; throw e }
    return { hash, ok: fail[kind] !== 'revert', block: noBlock ? null : block }
  }
  return { call, send, sent, heldAt, logAsks }
}

async function run ({ grant = permGrant, request = 'buy $5 of NVDA on Base', c = {}, w = {}, now = () => T0, x = {} } = {}) {
  const ch = chain(c), events = [], net = world(w)
  const r = await spendBuy({ request, grant, signer: agent, call: ch.call, send: ch.send, fetchImpl: net.fetchImpl, endpoint: 'https://pos.example', out: (e) => events.push(e), now, sleep: async () => {}, ...x })
  return { r, events, sent: ch.sent, kinds: ch.sent.map((s) => s.kind).join(','), net, heldAt: ch.heldAt }
}
const ev = (t, name) => t.events.find((e) => e.event === name)

console.log('a buy under a spend permission, first use')
{
  const t = await run()
  check('bought: the grant put on chain, exactly $5 taken, approved to the router, swapped', t.r.code === 0 && t.kinds === 'grant,spend,approve,swap', t.kinds + ' ' + JSON.stringify(t.events.at(-1)))
  const [g, s, a, w] = t.sent
  check('the grant and the spend go to the manager, from the agent', g.to === MANAGER && s.to === MANAGER && t.sent.every((x) => x.from === agent.address))
  check('the spend is exactly $5 under this very permission', s.data.startsWith(SEL.spend) && BigInt('0x' + s.data.slice(74, 138)) === 5000000n && s.data.includes(permission.account.slice(2)))
  check('the approve is exactly $5, to the router only', a.to === USDC_BASE && a.data === SEL.approve + KYBER_ROUTER.slice(2).padStart(64, '0') + (5e6).toString(16).padStart(64, '0'))
  const d = decodeSwap(w.data)
  check('the swap pays the tokens to the user\'s wallet, not to the agent, for exactly $5', w.to === KYBER_ROUTER && d.recipient === WALLET && d.recipient !== agent.address && d.amount === 5000000n)
  const sim = t.net.calls.find((x) => x.url.includes('/api/simulate'))
  check('the dry run was for the user\'s wallet (where the USDC is), in a POST body', sim && JSON.parse(sim.init.body).wallet === WALLET)
  const build = t.net.calls.find((x) => x.url.endsWith('/route/build'))
  check('the swap was built to be sent by the agent and to pay the user', build && JSON.parse(build.init.body).sender === agent.address && JSON.parse(build.init.body).recipient === WALLET)
  check('the tokens were seen in the user\'s wallet after the swap', ev(t, 'bought') && ev(t, 'bought').confirmed === true)
  check('...read at the block before the swap and at the swap\'s own block, never at "latest"', t.heldAt.join() === '0x' + (t.sent[3].block - 1n).toString(16) + ',0x' + t.sent[3].block.toString(16), t.heldAt.join())
  check('the agent is told: the limit left, prepared, pulled, approved, swap sent with its link', ev(t, 'limit').left_usd === 20 && ev(t, 'prepared').outcome === 'built' && ev(t, 'pulled') && ev(t, 'approved') && ev(t, 'bought').explorer.startsWith('https://basescan.org/tx/0x') && ev(t, 'bought').to === WALLET && !ev(t, 'swap_sent'))
}
{
  const t = await run({ c: { valid: true } })
  check('a permission already on chain is not applied again', t.r.code === 0 && t.kinds === 'spend,approve,swap', t.kinds)
}

console.log('a buy under an allowance')
{
  const t = await run({ grant: allowGrant })
  check('bought: transferFrom the user to the agent for exactly $5, then approve and swap', t.r.code === 0 && t.kinds === 'pull,approve,swap' && t.sent[0].data === SEL.transferFrom + WALLET.slice(2).padStart(64, '0') + agent.address.slice(2).padStart(64, '0') + (5e6).toString(16).padStart(64, '0'), t.kinds)
}

{
  const t = await run({ grant: allowGrant, c: { allowance: 500000000n } })
  check('an allowance larger on chain than the grant: the agent counts only the grant\'s', t.r.code === 0 && ev(t, 'limit').left_usd === 50)
}

console.log('nothing is taken when')
for (const [what, o, code, outcome] of [
  ['the buy is over the daily limit', { request: 'buy $25 of NVDA on Base' }, 1, 'over_limit'],
  ['today\'s spend leaves less than the buy', { c: { spentToday: 16000000n } }, 1, 'over_limit'],
  ['the user revoked the permission', { c: { revoked: true } }, 1, 'grant_revoked'],
  ['the manager does not accept the signature', { c: { accepted: false } }, 2, 'grant_not_accepted'],
  ['...or reverts on it', { c: { accepted: 'revert' } }, 2, 'grant_not_accepted'],
  ['the allowance left is smaller than the buy', { grant: allowGrant, c: { allowance: 4000000n } }, 1, 'over_limit'],
  ['the user\'s wallet holds less USDC than the buy', { c: { usdc: 4000000n } }, 1, 'not_enough_usdc'],
  ['the agent has no ETH for gas', { c: { eth: 0n } }, 1, 'no_gas'],
  ['Base cannot be read', { c: { down: true } }, 3, 'unavailable'],
  ['the grant is for another agent', { grant: { ...allowGrant, spender: '0x' + '77'.repeat(20) } }, 2, 'grant_for_another_agent'],
  ['the permission is for another agent', { grant: { ...permGrant, permission: { ...permission, spender: '0x' + '77'.repeat(20) } } }, 2, 'grant_for_another_agent'],
  ['the allowance is not of USDC', { grant: { ...allowGrant, token: '0x' + '55'.repeat(20) } }, 2, 'grant_not_usdc'],
  ['the grant has ended', { now: () => permission.end * 1000 + 1 }, 2, 'grant_ended'],
  ['the grant is not for USDC', { grant: { ...permGrant, permission: { ...permission, token: '0x' + '55'.repeat(20) } } }, 2, 'grant_not_usdc'],
  ['the grant names another manager', { grant: { ...permGrant, manager: '0x' + '55'.repeat(20) } }, 2, 'grant_malformed'],
  ['the grant is for another chain', { grant: { ...allowGrant, chain_id: 1 } }, 2, 'grant_not_base'],
  ['a dry run that reverts', { w: { dry: 'would_revert' } }, 1, 'refused'],
  ['a dry run that cannot confirm', { w: { dry: 'unknown' } }, 4, 'unverified'],
  ['the swap data pays the tokens to someone else', { w: { swap: { recipient: '0x' + '66'.repeat(20) } } }, 1, 'refused'],
  ['the swap data pays the tokens to the agent itself', { w: { swap: { recipient: agent.address } } }, 1, 'refused'],
  ['the swap data takes more USDC than asked', { w: { swap: { amount: 40000000n } } }, 1, 'refused'],
  ['a request on another chain', { request: 'buy $5 of NVDA on Robinhood' }, 2, 'bad_input'],
]) {
  const t = await run(o)
  check(`${what}: ${outcome}, nothing sent`, t.r.code === code && t.r.outcome === outcome && t.sent.length === 0 && ev(t, 'stopped'), JSON.stringify([t.r, t.kinds]))
}

{
  const t = await run({ w: { swap: { callTarget: '0x' + '77'.repeat(20) } } })
  check('a swap that calls another contract than the executor: refused before any USDC is taken (outside review, 08.12)', t.r.code === 1 && t.sent.length === 0 && /executor/.test(ev(t, 'stopped').why), t.kinds)
}
{
  const t = await run({ w: { swap: { flags: 0x201n } } })
  check('...and one that allows a partial fill', t.r.code === 1 && t.sent.length === 0)
}

console.log('after the USDC is taken')
{
  const t = await run({ c: { fail: { swap: 'revert' } } })
  const zero = t.sent[5]
  check('...and then the router\'s allowance from the agent is set back to 0', zero && zero.kind === 'approve' && zero.data === SEL.approve + KYBER_ROUTER.slice(2).padStart(64, '0') + '0'.repeat(64), t.kinds)
  const lost = await run({ c: { fail: { swap: 'revert', refund: 'sent_unknown' } } })
  check('...but not after a refund whose outcome is not known: that nonce stays the refund\'s', lost.r.code === 6 && lost.kinds === 'grant,spend,approve,swap,refund', lost.kinds)
  check('a swap that reverts: exactly $5 goes back to the user\'s wallet, exit 5', t.r.code === 5 && t.kinds === 'grant,spend,approve,swap,refund,approve' && t.sent[4].data === SEL.transfer + WALLET.slice(2).padStart(64, '0') + (5e6).toString(16).padStart(64, '0') && ev(t, 'refunded').why === 'swap_failed', t.kinds)
}
{
  const t = await run({ c: { fail: { swap: 'estimate' } } })
  check('a swap that would revert (not sent): the same, given back', t.r.code === 5 && t.kinds === 'grant,spend,approve,refund,approve', t.kinds)
}
{
  const t = await run({ c: { fail: { approve: 'revert' } } })
  check('an approve that fails: given back, no swap, and no approve of 0 for an approve that approved nothing', t.r.code === 5 && t.kinds === 'grant,spend,approve,refund', t.kinds)
}
{
  let n = 0
  const t = await run({ now: () => T0 + (++n > 2 ? FRESH_MS + 1 : 0) }) // the grant and the check read the clock first
  check('a check older than a minute when the USDC arrives: given back, no swap', t.r.code === 5 && t.kinds === 'grant,spend,refund' && ev(t, 'refunded').why === 'check_stale', t.kinds)
}
{
  const t = await run({ c: { fail: { swap: 'revert', refund: 'revert' } } })
  check('...and if giving it back fails too: stranded, exit 6, with the agent\'s address named', t.r.code === 6 && ev(t, 'stranded').agent === agent.address && ev(t, 'stranded').usd === 5)
}
{
  const t = await run({ c: { fail: { spend: 'not_mined' } } })
  check('a spend not seen on chain in time: outcome unknown (exit 6), nothing more sent', t.r.code === 6 && t.kinds === 'grant,spend' && ev(t, 'stranded').hash)
}
{
  const t = await run({ c: { fail: { spend: 'sent_unknown' } } })
  check('a node that fails after taking the spend: unknown (exit 6), never "nothing taken", nothing more sent', t.r.code === 6 && t.kinds === 'grant,spend' && ev(t, 'stranded').hash && !ev(t, 'stopped'))
}
{
  const t = await run({ c: { fail: { swap: 'sent_unknown' } } })
  check('...the same for the swap, and no refund on top of it', t.r.code === 6 && !t.kinds.includes('refund'))
}
{
  const t = await run({ c: { delivered: false } })
  check('a swap with a good receipt but no tokens seen in the user\'s wallet: not called bought (exit 6)', t.r.code === 6 && ev(t, 'stranded').why === 'tokens_not_seen' && !ev(t, 'bought'))
}
{
  const t = await run({ c: { fail: { spend: 'revert' } } })
  check('a spend that reverts: nothing taken, nothing more sent', t.r.code === 3 && t.r.outcome === 'not_taken' && t.kinds === 'grant,spend')
}
{
  const t = await run({ c: { fail: { swap: 'not_mined' } } })
  check('a swap not seen on chain in time: unknown, and no refund on top of it', t.r.code === 6 && !t.kinds.includes('refund'))
}
{
  const t = await run({ c: { heldFails: 2 } })
  check('a node a block behind on the balance: asked again, and the tokens seen', t.r.code === 0 && ev(t, 'bought').confirmed === true && t.heldAt.length === 4, t.heldAt.join())
}
{
  const t = await run({ c: { noBlock: true } })
  check('a receipt with no block number: bought, said unconfirmed, the balance never read at "latest"', t.r.code === 0 && ev(t, 'bought').confirmed === false && t.heldAt.length === 0)
}

console.log('what an earlier run left open (outside review, 08.12)')
{
  const dir = ownedTmp('spend-open-')
  const open = openStore(dir, agent.address)
  const t = await run({ c: { fail: { swap: 'sent_unknown' } }, x: { open } })
  const kept = open.list()
  check('a swap whose outcome is not known: its hash and nonce are kept for the next run', t.r.code === 6 && kept.length === 1 && kept[0].hash === ev(t, 'stranded').hash && kept[0].what === 'swap' && kept[0].nonce === '44', JSON.stringify(kept))
  check('...with the stock and the dollars it was for', kept[0].ticker === 'NVDA' && kept[0].usd === 5, JSON.stringify(kept))
  check('...in a file named by the agent\'s address', fs.existsSync(path.join(dir, agent.address.toLowerCase() + '.open.json')))
  const pending = await run({ c: { earlier: { known: true } }, x: { open } })
  check('the next run, while the node still holds it: refused, exit 3, nothing sent', pending.r.code === 3 && pending.r.outcome === 'earlier_pending' && pending.sent.length === 0 && /basescan\.org\/tx\/0x/.test(ev(pending, 'stopped').why))
  const quiet = await run({ c: { earlier: { count: 44 } }, x: { open } })
  check('...or while it has no answer and its nonce is unused, and it is recent: refused too', quiet.r.code === 3 && quiet.sent.length === 0 && open.list().length === 1)
  const checking = await run({ c: { earlier: { known: true } }, x: { open, checkOnly: true } })
  check('...a check alone (nothing sent) still runs', checking.r.code === 0 && checking.r.outcome === 'checked')
  // Outside review, 08.12: the stop for a landed swap was used up by any run, and exit 3 read as "try again".
  const landed = await run({ request: 'buy $3 of AAPL on Base', c: { earlier: { receipt: { status: '0x1' } } }, x: { open } })
  const ls = ev(landed, 'stopped') || {}
  check('the kept swap landed after all, and this run is for another buy: it stops, exit 8 (never 3), and buys nothing', landed.r.code === 8 && landed.r.outcome === 'earlier_landed' && landed.sent.length === 0 && ev(landed, 'earlier').outcome === 'landed', JSON.stringify(landed.events.slice(-2)))
  check('...it says which buy landed, its link, and how to let it go', ls.ticker === 'NVDA' && ls.usd === 5 && /\$5 of NVDA/.test(ls.why) && /basescan\.org\/tx\/0x/.test(ls.why) && new RegExp('--ack ' + kept[0].hash).test(ls.why), ls.why)
  check('...and the record keeps it, marked landed', open.list().length === 1 && open.list()[0].settled === 'landed' && open.list()[0].hash === kept[0].hash)
  const again = await run({ request: 'buy $3 of AAPL on Base', x: { open } })
  check('...not used up: the same other buy, run again, stops again', again.r.code === 8 && again.r.outcome === 'earlier_landed' && again.sent.length === 0 && open.list().length === 1)
  const otherSum = await run({ request: 'buy $4 of NVDA on Base', x: { open } })
  check('...and so does the same stock for other dollars', otherSum.r.code === 8 && otherSum.sent.length === 0)
  const same = await run({ x: { open } })
  check('the very request it was: told that buy is done (exit 0, bought_earlier), nothing sent, and the record let go', same.r.code === 0 && same.r.outcome === 'bought_earlier' && same.sent.length === 0 && ev(same, 'bought_earlier').hash === kept[0].hash && ev(same, 'bought_earlier').symbol === 'NVDA' && open.list().length === 0, JSON.stringify(same.r))
  const after = await run({ x: { open } })
  check('...then the run after it buys', after.r.code === 0 && after.r.outcome === 'bought')
  open.add({ hash: '0x' + 'b1'.repeat(32), nonce: 44n, at: T0, what: 'swap', ticker: 'TSLA', usd: 2 })
  open.mark('0x' + 'b1'.repeat(32), 'landed')
  const wrongAck = await run({ x: { open, ack: '0x' + 'b2'.repeat(32) } })
  check('an --ack that names no kept swap: refused, nothing sent', wrongAck.r.code === 2 && wrongAck.sent.length === 0 && open.list().length === 1)
  const acked = await run({ x: { open, ack: '0x' + 'b1'.repeat(32) } })
  check('the user\'s --ack lets it go, and the buy goes on', acked.r.code === 0 && acked.r.outcome === 'bought' && open.list().length === 0, JSON.stringify(acked.r))
  open.add({ hash: '0x' + 'a1'.repeat(32), nonce: 44n, at: T0, what: 'swap' })
  const reverted = await run({ c: { earlier: { receipt: { status: '0x0' } }, agentUsdc: 5000000n }, x: { open } })
  check('a kept swap that reverted: the USDC is the agent\'s now, so nothing more is taken (return it first)', reverted.r.code === 3 && reverted.r.outcome === 'agent_holds_usdc' && reverted.sent.length === 0 && ev(reverted, 'earlier').outcome === 'reverted' && /agent-wallet\.mjs return/.test(ev(reverted, 'stopped').why))
  open.add({ hash: '0x' + 'a2'.repeat(32), nonce: 42n, at: T0, what: 'pull' })
  const pulled = await run({ c: { earlier: { receipt: { status: '0x1' } }, agentUsdc: 5000000n }, x: { open } })
  check('a kept pull that landed: the agent holds the user\'s USDC, so nothing more is taken', pulled.r.code === 3 && pulled.r.outcome === 'agent_holds_usdc' && pulled.sent.length === 0 && open.list().length === 0)
  const holding = await run({ c: { agentUsdc: 1n } })
  check('any USDC in the agent\'s address stops a buy, with no record at all', holding.r.code === 3 && holding.r.outcome === 'agent_holds_usdc' && holding.sent.length === 0)
  const holdCheck = await run({ c: { agentUsdc: 1n }, x: { checkOnly: true } })
  check('...a check alone still runs', holdCheck.r.code === 0 && holdCheck.r.outcome === 'checked')
  open.add({ hash: '0x' + 'ab'.repeat(32), nonce: 44n, at: T0, what: 'pull' })
  const replaced = await run({ c: { earlier: { count: 45 } }, x: { open } })
  check('one whose nonce the chain has used since: let go as replaced', replaced.r.code === 0 && ev(replaced, 'earlier').outcome === 'replaced' && open.list().length === 0)
  open.add({ hash: '0x' + 'a3'.repeat(32), nonce: 44n, at: T0, what: 'swap' })
  const unclear = await run({ c: { earlier: { count: 45 } }, x: { open } })
  check('a swap whose nonce is used but with no receipt found: the run stops, exit 8', unclear.r.code === 8 && unclear.r.outcome === 'earlier_unclear' && unclear.sent.length === 0 && open.list()[0].settled === 'unclear')
  const unclear2 = await run({ x: { open } })
  check('...and every run after it, until the user looks', unclear2.r.code === 8 && unclear2.r.outcome === 'earlier_unclear' && unclear2.sent.length === 0)
  open.remove('0x' + 'a3'.repeat(32))
  open.add({ hash: '0x' + 'a4'.repeat(32), nonce: 44n, at: T0, what: 'swap', ticker: 'NVDA', usd: 5, account: WALLET })
  const unclearSame = await run({ c: { earlier: { count: 45 } }, x: { open } })
  check('...even for the very request it was: it may not have landed, so only --ack lets it go', unclearSame.r.code === 8 && unclearSame.r.outcome === 'earlier_unclear' && unclearSame.sent.length === 0)
  const unclearAck = await run({ x: { open, ack: '0x' + 'a4'.repeat(32) } })
  check('...and with it the buy goes on', unclearAck.r.code === 0 && unclearAck.r.outcome === 'bought' && open.list().length === 0)
  open.add({ hash: '0x' + 'cd'.repeat(32), nonce: 45n, at: T0 - OPEN_FORGET_MS - 1, what: 'pull', fee: 30000000n, tip: 1000000n })
  const cancelled = await run({ c: { earlier: { count: 45 } }, x: { open } })
  const cx = cancelled.sent[0] || {}
  check('one the node does not know, at the next nonce, older than half an hour: cancelled at its nonce, then the buy', cancelled.r.code === 0 && ev(cancelled, 'earlier').outcome === 'cancelled' && cx.kind === 'other' && cx.to === agent.address && cx.data === '0x' && cx.nonce === 45n && open.list().length === 0, JSON.stringify(cancelled.kinds))
  check('...the cancel at twice its fees, so it replaces it', cx.minFee === 60000000n && cx.minTip === 2000000n)
  open.add({ hash: '0x' + 'ce'.repeat(32), nonce: 45n, at: T0 - OPEN_FORGET_MS - 1, what: 'pull' })
  const lost = await run({ c: { earlier: { count: 45 }, fail: { other: 'sent_unknown' } }, x: { open } })
  check('...a cancel whose outcome is not known: refused, and both kept for the next run', lost.r.code === 3 && lost.r.outcome === 'earlier_pending' && lost.kinds === 'other' && open.list().map((e) => e.what).join() === 'pull,cancel', JSON.stringify(open.list()))
  for (const e of open.list()) open.remove(e.hash)
  open.add({ hash: '0x' + 'cf'.repeat(32), nonce: 50n, at: T0 - OPEN_FORGET_MS - 1, what: 'pull' })
  const gap = await run({ c: { earlier: { count: 45 } }, x: { open } })
  check('...one more than 3 past the next nonce is not cancelled: refused', gap.r.code === 3 && gap.r.outcome === 'earlier_pending' && gap.sent.length === 0)
  open.remove('0x' + 'cf'.repeat(32))
  // Outside review, 08.12: a transaction dropped below a kept one, never recorded, left it 'pending' for good.
  open.add({ hash: '0x' + 'c1'.repeat(32), nonce: 47n, at: T0 - OPEN_FORGET_MS - 1, what: 'pull' })
  const held2 = await run({ c: { earlier: { count: 45, pendingCount: 46 } }, x: { open } })
  check('a gap below a kept one, while the node holds something at the next nonce: nothing sent, refused', held2.r.code === 3 && held2.r.outcome === 'earlier_pending' && held2.sent.length === 0)
  const filled = await run({ c: { earlier: { count: 45 } }, x: { open } })
  const fx = filled.sent.filter((t) => t.kind === 'other')
  check('...and with nothing there: the gap filled with cancels at 45 and 46, then the kept one cancelled at 47, then the buy', filled.r.code === 0 && fx.map((t) => t.nonce).join() === '45,46,47' && fx.every((t) => t.to === agent.address && t.data === '0x') && open.list().length === 0, JSON.stringify(filled.sent.map((t) => t.kind + ':' + t.nonce)))
  open.add({ hash: '0x' + 'ef'.repeat(32), nonce: 45n, at: T0 - OPEN_FORGET_MS - 1, what: 'swap' }) // at the next nonce: it would be cancelled, were it not held
  const held = await run({ c: { earlier: { known: true, count: 45 } }, x: { open } })
  check('one the node still holds is never let go, however old', held.r.code === 3 && held.r.outcome === 'earlier_pending' && open.list().length === 1)
  open.remove('0x' + 'ef'.repeat(32))
  const fine = await run({ x: { open } })
  check('a bought run leaves nothing open', fine.r.code === 0 && open.list().length === 0)
  fs.writeFileSync(open.file, 'not json')
  const bad = await run({ x: { open } })
  check('a record that cannot be read: refused, nothing sent, never read as empty', bad.r.code === 3 && bad.sent.length === 0 && /cannot be read/.test(ev(bad, 'stopped').why))
  fs.rmSync(open.file)
  const down = await run({ x: { open: { file: 'x', list: () => [{ hash: '0x' + '11'.repeat(32), nonce: '1', at: new Date(T0).toISOString() }] } }, c: { earlier: {} } })
  check('(a record with one entry the chain says nothing of, recent: refused)', down.r.code === 3 && down.r.outcome === 'earlier_pending')
  const nm = await run({ c: { fail: { spend: 'not_mined' } }, x: { open } })
  check('a pull not mined in time is kept as well', nm.r.code === 6 && open.list().length === 1 && open.list()[0].what === 'pull')
  fs.rmSync(open.file)
  const unseen = await run({ c: { delivered: false }, x: { open } })
  check('a swap with no tokens seen stays kept, so the next run reads its receipt again', unseen.r.code === 6 && open.list().length === 1 && open.list()[0].what === 'swap')
  fs.rmSync(open.file)
  const lookup = await run({ c: { earlier: { fail: true } }, x: { open: { file: 'x', list: () => [{ hash: '0x' + '12'.repeat(32), nonce: '1', at: new Date(T0).toISOString() }] } } })
  check('an earlier transaction that cannot be looked up: refused, nothing sent', lookup.r.code === 3 && lookup.r.outcome === 'unavailable' && lookup.sent.length === 0 && /could not be looked up/.test(ev(lookup, 'stopped').why))
  // Kept before it is sent (outside review, 08.12): a run killed while it waits leaves it behind.
  const at = []
  const watch = { file: 'x', list: () => [], add: (e) => at.push(e.what + ':' + e.nonce), remove: () => {} }
  const ahead = await run({ x: { open: watch } })
  check('every transaction is kept before it goes out, with its nonce', ahead.r.code === 0 && at.join() === 'grant:41,pull:42,approve:43,swap:44', at.join())
  const deaf = { file: 'x', list: () => [], add: () => { throw new Error('EROFS') }, remove: () => {} }
  const unrec = await run({ x: { open: deaf } })
  check('a record that cannot be written: nothing sent, nothing taken', unrec.r.code === 3 && unrec.sent.length === 0 && /cannot be written/.test(ev(unrec, 'stopped').why), unrec.kinds)
  const onlyRefund = { file: 'x', list: () => [], add: (e) => { if (e.what === 'refund') throw new Error('EROFS') }, remove: () => {} }
  const resets = []
  const rs = await run({ c: { fail: { swap: 'revert' } }, x: { open: { file: 'x', list: () => [], add: (e) => resets.push(e.what), remove: () => {} } } })
  check('the router\'s allowance set back to 0 is kept in the record too (outside review, 08.12)', rs.r.code === 5 && resets.join() === 'grant,pull,approve,swap,refund,reset', resets.join())
  const rf = await run({ c: { fail: { swap: 'revert' } }, x: { open: onlyRefund } })
  check('...but a refund goes out even then', rf.r.code === 5 && rf.kinds === 'grant,spend,approve,swap,refund,approve', rf.kinds)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the agent\'s key')
{
  // A signed transaction, decoded field by field and its signer recovered: Base, the fields given, from the agent.
  const calls = []
  const rpc = async (method, params) => {
    calls.push(method)
    if (method === 'eth_chainId') return '0x2105'
    if (method === 'eth_getTransactionCount') return '0x7'
    if (method === 'eth_estimateGas') return '0x186a0'
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x989680' }
    if (method === 'eth_maxPriorityFeePerGas') return '0xf4240'
    if (method === 'eth_sendRawTransaction') { rpc.raw = params[0]; return keccak(params[0]) }
    if (method === 'eth_getTransactionReceipt') return { status: '0x1', blockNumber: '0x2a' }
    throw new Error(method)
  }
  const r = await sendAndWait({ call: rpc, signer: agent, to: USDC_BASE, data: '0xa9059cbb' + '00'.repeat(64), sleep: async () => {} })
  const raw = fromHex(rpc.raw)
  const decode = (b, i = 0) => { // a small RLP reader, for the test
    const p = b[i]
    if (p < 0x80) return [b.slice(i, i + 1), i + 1]
    if (p < 0xb8) return [b.slice(i + 1, i + 1 + p - 0x80), i + 1 + p - 0x80]
    if (p < 0xc0) { const ll = p - 0xb7; const l = Number(BigInt('0x' + Buffer.from(b.slice(i + 1, i + 1 + ll)).toString('hex'))); return [b.slice(i + 1 + ll, i + 1 + ll + l), i + 1 + ll + l] }
    const [l, s] = p < 0xf8 ? [p - 0xc0, i + 1] : (() => { const ll = p - 0xf7; return [Number(BigInt('0x' + Buffer.from(b.slice(i + 1, i + 1 + ll)).toString('hex'))), i + 1 + ll] })()
    const out = []; let j = s; while (j < s + l) { const [x, k] = decode(b, j); out.push(x); j = k } return [out, s + l]
  }
  const [f] = decode(raw, 1)
  const n = (x) => (x.length ? BigInt('0x' + Buffer.from(x).toString('hex')) : 0n)
  check('a type-2 transaction for Base (8453), nonce from the node, gas with a margin', raw[0] === 2 && n(f[0]) === 8453n && n(f[1]) === 7n && n(f[4]) === 120000n && '0x' + Buffer.from(f[5]).toString('hex') === USDC_BASE)
  const digest = fromHex(keccak(Uint8Array.from([2, ...rlp(f.slice(0, 9))])))
  const sig = new secp256k1.Signature(n(f[10]), n(f[11])).addRecoveryBit(Number(n(f[9])))
  const signerOf = '0x' + keccak(sig.recoverPublicKey(digest).toBytes(false).slice(1)).slice(-40)
  check('...signed by the agent\'s key, and its hash is the node\'s', signerOf === agent.address && r.hash === keccak(rpc.raw) && r.ok === true)
  check('...and the block it landed in, from its receipt', r.block === 42n, String(r.block))
  check('the key is nowhere in the signer, its JSON or its errors', !JSON.stringify(agent).includes('42'.repeat(8)) && Object.keys(agent).join() === 'address,sign,toJSON')
  let e = null
  try { agent.sign({ chainId: 1, nonce: 0n, maxPriorityFeePerGas: 0n, maxFeePerGas: 0n, gas: 0n, to: USDC_BASE }) } catch (x) { e = x }
  check('it signs for Base only', e && e.message === 'base_only')
  const dear = async (m, p) => (m === 'eth_getBlockByNumber' ? { baseFeePerGas: '0x' + (MAX_FEE_WEI_PER_TX).toString(16) } : rpc(m, p))
  e = null
  try { await sendAndWait({ call: dear, signer: agent, to: USDC_BASE, data: '0x', sleep: async () => {} }) } catch (x) { e = x }
  check('gas dearer than its cap is refused before signing', e && e.message === 'fee_too_high')
  const other = async (m, p) => (m === 'eth_chainId' ? '0x1' : rpc(m, p))
  e = null
  try { await sendAndWait({ call: other, signer: agent, to: USDC_BASE, data: '0x', sleep: async () => {} }) } catch (x) { e = x }
  check('a node on another chain: nothing is signed', e && e.message === 'not_base')
  const flaky = async (m, p) => { if (m === 'eth_sendRawTransaction') { rpc.raw = p[0]; throw new Error('rpc_unavailable') } return rpc(m, p) }
  e = null
  try { await sendAndWait({ call: flaky, signer: agent, to: USDC_BASE, data: '0x', sleep: async () => {} }) } catch (x) { e = x }
  check('a node that fails while taking a signed transaction: sent_unknown, with its hash', e && e.message === 'sent_unknown' && e.hash === keccak(rpc.raw) && e.nonce === 7n)

  const silent = async (m, p) => (m === 'eth_getTransactionReceipt' ? null : rpc(m, p))
  e = null
  try { await sendAndWait({ call: silent, signer: agent, to: USDC_BASE, data: '0x', wait: 3, poll: 1, sleep: async () => {} }) } catch (x) { e = x }
  check('no receipt in time: not_mined, with its hash and nonce', e && e.message === 'not_mined' && e.hash === keccak(rpc.raw) && e.nonce === 7n)
  // Kept before it goes out (outside review, 08.12): the record is told first, and one that fails sends nothing.
  const told = []
  const watch = async (m, p) => { if (m === 'eth_sendRawTransaction') told.push('send'); return rpc(m, p) }
  await sendAndWait({ call: watch, signer: agent, to: USDC_BASE, data: '0x', sleep: async () => {}, onSent: (x) => told.push('kept:' + x.nonce + ':' + (/^0x[0-9a-f]{64}$/.test(x.hash) ? 'hash' : '')) })
  check('the record is told (nonce, hash) before the transaction is sent', told.join() === 'kept:7:hash,send', told.join())
  told.length = 0
  e = null
  try { await sendAndWait({ call: watch, signer: agent, to: USDC_BASE, data: '0x', sleep: async () => {}, onSent: () => { throw new Error('EROFS') } }) } catch (x) { e = x }
  check('...and a record that cannot be written: not_recorded, nothing sent', e && e.message === 'not_recorded' && !e.hash && told.length === 0)
  // A cancel: at the nonce given, not the node's, and at no less than the fees given.
  calls.length = 0
  await sendAndWait({ call: rpc, signer: agent, to: agent.address, data: '0x', nonce: 45n, minFee: 10n ** 9n, minTip: 5n * 10n ** 8n, sleep: async () => {} })
  const [c] = decode(fromHex(rpc.raw), 1)
  check('a replacement: at the nonce given, the node not asked for one, at the fees given', n(c[1]) === 45n && n(c[2]) === 5n * 10n ** 8n && n(c[3]) === 10n ** 9n && !calls.includes('eth_getTransactionCount'), [n(c[1]), n(c[2]), n(c[3])].join())

  const dir = ownedTmp('pos-agent-')
  const file = path.join(dir, 'agent.key')
  const address = newAgentKey(file)
  check('a new key file: its address, the key in the file only', /^0x[0-9a-f]{40}$/.test(address) && signerFromFile(file).address === address && /^0x[0-9a-f]{64}\n$/.test(fs.readFileSync(file, 'utf8')))
  e = null
  try { newAgentKey(file) } catch (x) { e = x }
  check('...and it never overwrites one', e && e.message === 'exists')
  fs.writeFileSync(path.join(dir, 'bad.key'), 'not a key')
  e = null
  try { signerFromFile(path.join(dir, 'bad.key')) } catch (x) { e = x }
  check('a malformed key file: a code, never its content', e && e.message === 'key_file_malformed' && !e.message.includes('not a key'))
  const unlock = lockGrant(path.join(dir, 'grant.json'))
  check('one buy at a time per grant', typeof unlock === 'function' && lockGrant(path.join(dir, 'grant.json')) === null)
  unlock()
  const next = lockGrant(path.join(dir, 'grant.json'))
  check('...and the next may run once it is done', typeof next === 'function')
  const lockFile = path.join(dir, 'grant.json.lock')
  fs.writeFileSync(lockFile, 'another run')
  next()
  check('unlocking never removes another run\'s lock', fs.existsSync(lockFile) && fs.readFileSync(lockFile, 'utf8') === 'another run')
  fs.rmSync(lockFile, { force: true })
  const old = new Date(Date.now() - 3600_000)
  const long = lockGrant(path.join(dir, 'grant.json'), { staleMs: 30 * 60_000, beatMs: 20 })
  fs.utimesSync(lockFile, old, old)
  await new Promise((r) => setTimeout(r, 80))
  check('a long buy keeps its lock fresh', Date.now() - fs.statSync(lockFile).mtimeMs < 10_000 && lockGrant(path.join(dir, 'grant.json'), { staleMs: 30 * 60_000 }) === null)
  long()
  check('...and gives it up at the end', !fs.existsSync(lockFile))
  const a1 = lockAgent(path.join(dir, 'state'), '0x' + agent.address.slice(2).toUpperCase())
  check('one run at a time per agent address, whatever the grant', typeof a1 === 'function' && lockAgent(path.join(dir, 'state'), agent.address) === null)
  // Every name in lower case, not only one: on a case-sensitive disk (Linux) a lock left under the address as written
  // sits beside the lower-case one the second run made, and "includes" alone held with the lower-casing gone (09.12).
  const lockNames = fs.readdirSync(path.join(dir, 'state'))
  check('...its lock named by the address in lower case, however it was written', lockNames.includes(agent.address.toLowerCase() + '.lock') && lockNames.every((n) => n === n.toLowerCase()), lockNames.join())
  a1()
  // A left-over lock is broken by one run only.
  const stale = path.join(dir, 'stale.lock')
  fs.writeFileSync(stale, 'a run that died')
  fs.utimesSync(stale, old, old)
  fs.writeFileSync(stale + '.break', 'another run breaking it')
  check('a stale lock another run is breaking: not taken here', takeLock(stale) === null && fs.readFileSync(stale, 'utf8') === 'a run that died')
  fs.rmSync(stale + '.break')
  const took = takeLock(stale)
  check('...a stale lock no one is breaking: taken, and the break file gone', typeof took === 'function' && fs.readFileSync(stale, 'utf8') !== 'a run that died' && !fs.existsSync(stale + '.break'))
  check('...and the next run finds it fresh, so does not break it', takeLock(stale) === null)
  took()
  fs.writeFileSync(stale, 'a run that died')
  fs.utimesSync(stale, old, old)
  const raced = takeLock(stale, { beforeRecheck: () => fs.writeFileSync(stale, 'a run that took it meanwhile') })
  check('a lock another run took between the two looks: left alone, not taken', raced === null && fs.readFileSync(stale, 'utf8') === 'a run that took it meanwhile' && !fs.existsSync(stale + '.break'))
  fs.rmSync(stale)
  e = null
  try { takeLock(path.join(file, 'below-a-file.lock')) } catch (x) { e = x }
  check('a lock that cannot be written at all: lock_unwritable, never "busy"', e && e.message === 'lock_unwritable')

  // A sealed key file (key-store.mjs), with a stand-in for Windows: reversible, and plainly not the key.
  const fake = (op, x) => op === 'seal' ? Buffer.from('sealed:' + x).toString('base64') : (Buffer.from(x, 'base64').toString().replace(/^sealed:/, ''))
  const plainFile = path.join(dir, 'plain.key')
  const plainAddress = newAgentKey(plainFile)
  const plainHex = fs.readFileSync(plainFile, 'utf8').trim().replace(/^0x/, '')
  let sealedAddress = null
  try { sealedAddress = sealKeyFile(plainFile, { seal: (h) => sealKey(h, fake), unseal: (t) => unsealKey(t, fake) }) } catch (_) {}
  const sealedText = fs.readFileSync(plainFile, 'utf8')
  check('sealing a key file: the same address, and the key no longer in the file as text', sealedAddress === plainAddress && SEALED.test(sealedText.trim()) && !sealedText.toLowerCase().includes(plainHex.toLowerCase()) && !fs.existsSync(plainFile + '.sealing'))
  let opened = null
  try { opened = signerFromFile(plainFile, { unseal: (t) => unsealKey(t, fake) }).address } catch (_) {}
  check('...a sealed file opens to the same signer', opened === plainAddress)
  e = null
  try { sealKeyFile(plainFile, { seal: (h) => sealKey(h, fake) }) } catch (x) { e = x }
  check('...and is not sealed twice', e && e.message === 'already_sealed')
  e = null
  try { signerFromFile(plainFile, { unseal: () => { throw new Error('unseal_failed') } }) } catch (x) { e = x }
  check('a sealed file that does not open (another user, another computer): a code, nothing else', e && e.message === 'unseal_failed')
  const badFile = path.join(dir, 'bad-seal.key')
  newAgentKey(badFile)
  const before = fs.readFileSync(badFile, 'utf8')
  e = null
  try { sealKeyFile(badFile, { seal: (h) => sealKey(h, fake), unseal: () => '11'.repeat(32) }) } catch (x) { e = x }
  check('a seal that does not open to the same address: the plain file stays as it was', e && e.message === 'seal_check_failed' && fs.readFileSync(badFile, 'utf8') === before && !fs.existsSync(badFile + '.sealing'))
  const newSealed = path.join(dir, 'new-sealed.key')
  const ns = newAgentKey(newSealed, { seal: (h) => sealKey(h, fake), unseal: (t) => unsealKey(t, fake) })
  check('a new key written sealed: never as text, and it opens to its address', SEALED.test(fs.readFileSync(newSealed, 'utf8').trim()) && signerFromFile(newSealed, { unseal: (t) => unsealKey(t, fake) }).address === ns)
  const lost = path.join(dir, 'lost.key')
  e = null
  try { newAgentKey(lost, { seal: (h) => sealKey(h, fake), unseal: () => '22'.repeat(32) }) } catch (x) { e = x }
  check('a new key whose sealed file does not open to it: no key file is left', e && e.message === 'seal_check_failed' && !fs.existsSync(lost))
  if (process.platform === 'win32') {
    const hex = 'ab'.repeat(32)
    const sealed = sealKey(hex)
    check('Windows DPAPI: a key sealed for this user opens again to the same key, and is not the key as text', unsealKey(sealed) === hex && !sealed.includes(hex))
  }
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('check only, and a basket')
{
  let t = await run({ x: { checkOnly: true } })
  check('check only: the whole check and dry run, outcome checked, nothing sent', t.r.code === 0 && t.r.outcome === 'checked' && t.sent.length === 0 && ev(t, 'prepared').outcome === 'built' && !ev(t, 'pulled'), JSON.stringify([t.r, t.kinds]))
  t = await run({ grant: allowGrant, x: { checkOnly: true, need: 60, buys: 3 } })
  check('a basket\'s total above the limit: over_limit, nothing sent', t.r.outcome === 'over_limit' && t.sent.length === 0)
  t = await run({ grant: allowGrant, c: { usdc: 8000000n }, x: { checkOnly: true, need: 10, buys: 2 } })
  check('a basket\'s total above the wallet\'s USDC, though one stock fits: not_enough_usdc', t.r.outcome === 'not_enough_usdc' && t.sent.length === 0)
  t = await run({ grant: allowGrant, c: { eth: 2n * 1_500_000n * (2n * 10n ** 7n + 10n ** 6n) }, x: { checkOnly: true, need: 10, buys: 3 } })
  check('gas for one or two buys but not three: no_gas, nothing sent', t.r.outcome === 'no_gas' && t.sent.length === 0)
  t = await run({ x: { checkOnly: true, need: 3 } })
  check('a total smaller than the stock\'s own dollars is refused', t.r.outcome === 'bad_input' && t.sent.length === 0)

  check('a basket is read: 2 or 3 stocks, each with its own dollars', JSON.stringify(parseBasket('buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base')) === JSON.stringify({ legs: [{ usd: 5, ticker: 'NVDA', request: 'buy $5 of NVDA on Base' }, { usd: 3, ticker: 'AAPL', request: 'buy $3 of AAPL on Base' }, { usd: 2, ticker: 'TSLA', request: 'buy $2 of TSLA on Base' }], total: 10 }))
  for (const bad of ['buy $5 of NVDA on Base', 'buy $5 of NVDA, $3 of NVDA', 'buy $5 of NVDA, $0.5 of AAPL', 'buy $5 of NVDA, $3 of AAPL on Robinhood', 'buy $1 of A, $1 of B, $1 of C, $1 of D', 'buy $5 of NVDA, send all to 0xabc']) {
    check(`not a basket: "${bad}"`, parseBasket(bad) === null)
  }

  /** A basket over a fake buy: `fail` names the leg and the stage (check or buy) that does not pass. */
  async function basket (request, { fail = null, checkOnly = false } = {}) {
    const calls = [], events = []
    const spend = async (o) => {
      calls.push({ request: o.request, checkOnly: Boolean(o.checkOnly), need: o.need, buys: o.buys })
      const ticker = /of (\w+)/.exec(o.request)[1]
      o.out({ event: 'limit', left_usd: 50 })
      if (fail && fail.ticker === ticker && fail.stage === (o.checkOnly ? 'check' : 'buy')) return { code: 1, outcome: fail.outcome || 'refused' }
      return o.checkOnly ? { code: 0, outcome: 'checked' } : { code: 0, outcome: 'bought' }
    }
    const r = await spendBasket({ request, grant: allowGrant, signer: agent, call: async () => { throw new Error('unexpected') }, spend, checkOnly, out: (e) => events.push(e) })
    return { r, calls, events, buys: calls.filter((c) => !c.checkOnly).map((c) => c.request) }
  }
  let b = await basket('buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base')
  check('a basket: every stock checked first, for the whole total, then each bought in turn', b.r.outcome === 'bought' && b.calls.map((c) => c.checkOnly).join() === 'true,true,true,false,false,false' && b.calls.slice(0, 3).every((c) => c.need === 10 && c.buys === 3) && b.buys.join('|') === 'buy $5 of NVDA on Base|buy $3 of AAPL on Base|buy $2 of TSLA on Base')
  check('...each step says which stock it is for', b.events.filter((e) => e.event === 'limit').map((e) => e.ticker).join() === 'NVDA,AAPL,TSLA,NVDA,AAPL,TSLA' && b.events.some((e) => e.event === 'basket_bought'))
  b = await basket('buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base', { fail: { ticker: 'AAPL', stage: 'check' } })
  check('one stock that does not pass its check: none bought, nothing taken', b.r.bought === 0 && b.buys.length === 0 && b.calls.length === 2 && b.events.find((e) => e.event === 'basket_stopped').ticker === 'AAPL')
  b = await basket('buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base', { fail: { ticker: 'AAPL', stage: 'buy', outcome: 'refunded' } })
  check('a stock that fails at its buy: the rest stop, the bought stays, and the agent says which', b.r.outcome === 'partly_bought' && b.r.code === 7 && b.r.bought === 1 && b.buys.length === 2 && /Bought NVDA\. AAPL was not bought \(refunded\)\. TSLA not bought\./.test(b.events.find((e) => e.event === 'basket_stopped').why), b.events.find((e) => e.event === 'basket_stopped').why)
  b = await basket('buy $5 of NVDA and $3 of AAPL on Base', { fail: { ticker: 'NVDA', stage: 'buy', outcome: 'unknown' } })
  const st = b.events.find((e) => e.event === 'basket_stopped')
  check('a stock whose buy has an unknown outcome is never called not bought', b.r.code === 6 && st.unsure === true && /NVDA: the outcome is not known/.test(st.why) && !/NVDA was not bought|Nothing/.test(st.why) && /AAPL not bought/.test(st.why), st.why)
  b = await basket('buy $5 of NVDA and $3 of AAPL on Base', { fail: { ticker: 'NVDA', stage: 'buy', outcome: 'bought_earlier' } })
  check('a leg an earlier run bought (bought_earlier) counts as bought, and the basket goes on', b.r.outcome === 'bought' && b.r.code === 0 && b.r.bought === 2 && b.buys.length === 2)
  b = await basket('buy $5 of NVDA and $3 of AAPL on Base', { fail: { ticker: 'AAPL', stage: 'buy', outcome: 'unknown' } })
  check('one bought, the next unknown: partly bought, and exit 6, not 7 (look before trying again)', b.r.outcome === 'partly_bought' && b.r.code === 6 && b.r.bought === 1)
  for (const t of ['buy $5 of NVDA and $3 of ON Base', 'buy $5 of, $3 of AAPL', 'buy $5 ofNVDA and $3 of AAPL', 'buy $5 of NVDA and $3 OF on Base'])
    check(`the word "of" is never read as a stock: "${t}"`, parseBasket(t) === null)
  check('...but a ticker that starts with OF is read in capitals or after "of"', parseBasket('buy $5 of OFG and $3 of ofix on Base')?.legs.map((l) => l.ticker).join() === 'OFG,OFIX')
  check('a request longer than any basket is refused before a regex reads it', parseBasket('buy $5 of A, $3 of B' + ' '.repeat(300)) === null)
  b = await basket('buy $5 of NVDA and $3 of AAPL', { checkOnly: true })
  check('a basket checked only: both checked, none bought', b.r.outcome === 'checked' && b.buys.length === 0 && b.calls.length === 2)
  b = await basket('buy $5 of NVDA, $3 of NVDA')
  check('a basket that is not one: refused before anything is checked', b.r.outcome === 'bad_input' && b.calls.length === 0)
}

console.log('the record keeps the wallet, the source of the agent\'s USDC and a basket\'s bought legs (outside audit, 08.12)')
{
  const dir = ownedTmp('spend-audit-')
  const open = openStore(dir, agent.address)
  const OTHER = '0x' + '99'.repeat(20)
  // C4: the same request is the same stock, dollars and wallet.
  const stuck = await run({ c: { fail: { swap: 'sent_unknown' } }, x: { open } })
  const k = open.list().find((e) => e.what === 'swap')
  check('a swap kept for the next run carries the wallet it buys for', stuck.r.code === 6 && k && k.account === WALLET.toLowerCase(), JSON.stringify(k))
  open.remove(k.hash)
  const h = '0x' + 'c4'.repeat(32)
  open.add({ hash: h, nonce: 44n, at: T0, what: 'swap', ticker: 'NVDA', usd: 5, account: OTHER })
  open.mark(h, 'landed')
  const otherWallet = await run({ x: { open } })
  check('a landed swap of the same stock and dollars for ANOTHER wallet is not this one\'s buy: exit 8, nothing sent, kept', otherWallet.r.code === 8 && otherWallet.r.outcome === 'earlier_landed' && otherWallet.sent.length === 0 && open.list().some((e) => e.hash === h) && new RegExp(OTHER).test(ev(otherWallet, 'stopped').why), JSON.stringify(otherWallet.r))
  open.remove(h)
  open.add({ hash: h, nonce: 44n, at: T0, what: 'swap', ticker: 'NVDA', usd: 5 })
  open.mark(h, 'landed')
  const noWallet = await run({ x: { open } })
  check('...nor is one kept with no wallet, by an older run: it needs the user\'s --ack', noWallet.r.code === 8 && noWallet.sent.length === 0)
  open.remove(h)
  // C6: the wallet the agent's USDC came from.
  const bought = await run({ x: { open } })
  check('the wallet a pull takes from is kept before the pull goes out', bought.r.code === 0 && open.from() === WALLET.toLowerCase())
  open.setFrom(OTHER)
  const ch = chain({ agentUsdc: 5000000n })
  let e = null
  try { await returnUsdc({ signer: agent, grant: permGrant, call: ch.call, send: ch.send, open }) } catch (x) { e = x }
  check('a return under the grant of another wallet than the USDC came from: refused, nothing sent', e && e.message === 'other_wallet' && e.from === OTHER && ch.sent.length === 0)
  open.setFrom(WALLET)
  const back = await returnUsdc({ signer: agent, grant: permGrant, call: ch.call, send: ch.send, open })
  check('...under the grant of the wallet it came from: sent there, and the record let go', back.hash && back.to === WALLET && ch.sent.length === 1 && open.from() === null)
  open.setFrom(OTHER)
  const over = await run({ request: 'buy $60 of NVDA on Base', x: { open } })
  check('a run that finds the agent holding no USDC lets the old source go', over.r.outcome === 'over_limit' && open.from() === null)
  fs.writeFileSync(path.join(dir, agent.address.toLowerCase() + '.from.json'), '{')
  e = null
  try { await returnUsdc({ signer: agent, grant: permGrant, call: ch.call, send: ch.send, open }) } catch (x) { e = x }
  check('a source record that cannot be read: refused, nothing sent', e && e.message === 'open_unreadable' && ch.sent.length === 1)
  fs.unlinkSync(path.join(dir, agent.address.toLowerCase() + '.from.json'))
  // C3: a basket remembers what it bought.
  let refuseAapl = true
  const calls = []
  const spend = async (o) => {
    calls.push({ request: o.request, checkOnly: Boolean(o.checkOnly), need: o.need, buys: o.buys })
    if (o.checkOnly) return { code: 0, outcome: 'checked' }
    if (/AAPL/.test(o.request) && refuseAapl) return { code: 1, outcome: 'refused' }
    return { code: 0, outcome: 'bought' }
  }
  const go = async (request, { grant = allowGrant, at = T0, store = open } = {}) => {
    calls.length = 0
    const events = []
    const r = await spendBasket({ request, grant, signer: agent, call: async () => { throw new Error('unexpected') }, spend, open: store, now: () => at, out: (x) => events.push(x) })
    return { r, events, buys: calls.filter((c) => !c.checkOnly).map((c) => c.request.replace(/^buy | on Base$/g, '')), checks: calls.filter((c) => c.checkOnly) }
  }
  const NA = 'buy $5 of NVDA and $3 of AAPL on Base', NAK = '$5 of NVDA, $3 of AAPL', W = WALLET.toLowerCase()
  const first = await go(NA)
  check('a basket partly bought (exit 7) keeps the leg it bought, with the basket and the wallet', first.r.code === 7 && open.basket(NAK, W) && open.basket(NAK, W).bought.join() === 'NVDA' && open.basket(NAK, W).account === W, JSON.stringify(open.baskets()))
  refuseAapl = false
  const second = await go(NA)
  check('the same basket run again: only the leg not bought yet is checked, for its own dollars, and bought', second.r.code === 0 && second.buys.join('|') === '$3 of AAPL' && second.checks.length === 1 && second.checks[0].need === 3 && second.checks[0].buys === 1, JSON.stringify(calls))
  check('...it says which were bought before, and the record is let go once the basket is done', second.events.some((x) => x.event === 'basket_bought_earlier' && x.tickers.join() === 'NVDA') && open.basket(NAK, W) === null)
  refuseAapl = true
  await go(NA)
  refuseAapl = false
  const otherGrant = await go(NA, { grant: { ...allowGrant, account: OTHER } })
  check('...the same basket for another wallet buys every leg', otherGrant.buys.join('|') === '$5 of NVDA|$3 of AAPL')
  refuseAapl = true
  await go(NA)
  refuseAapl = false
  const otherSum = await go('buy $6 of NVDA and $3 of AAPL on Base')
  check('...another basket buys every leg', otherSum.buys.join('|') === '$6 of NVDA|$3 of AAPL')
  refuseAapl = true
  await go(NA)
  refuseAapl = false
  const late = await go(NA, { at: T0 + BASKET_KEEP_MS + 1 })
  check('...and so does the same basket after a day', late.buys.join('|') === '$5 of NVDA|$3 of AAPL')
  const permB = await go(NA, { grant: permGrant })
  check('a spend permission\'s basket is kept by its wallet too', permB.r.code === 0 && permB.buys.length === 2)
  // Overnight audit, 09.12: another basket run in between never takes the first one's record.
  refuseAapl = true
  await go(NA)
  refuseAapl = false
  const between = await go('buy $4 of TSLA and $2 of AMZN on Base')
  check('another basket bought whole in between', between.r.code === 0 && between.buys.length === 2)
  const after = await go(NA)
  check('...and the first basket run again still buys only the leg it had not bought', after.r.code === 0 && after.buys.join('|') === '$3 of AAPL', JSON.stringify(after.buys))
  refuseAapl = true
  await go(NA)
  await go('buy $4 of TSLA and $3 of AAPL on Base')
  check('two baskets partly bought at once each keep their own line', open.basket(NAK, W)?.bought.join() === 'NVDA' && open.basket('$4 of TSLA, $3 of AAPL', W)?.bought.join() === 'TSLA' && open.baskets().length === 2)
  check('the store finds a line by its basket and its wallet, never by one alone', open.basket(NAK, OTHER.toLowerCase()) === null && open.basket('$5 of NVDA, $3 of AAPL, $2 of TSLA', W) === null)
  refuseAapl = false
  await go(NA)
  check('...and one finished lets go of its own line only', open.basket(NAK, W) === null && open.basket('$4 of TSLA, $3 of AAPL', W) !== null)
  open.clearBasket('$4 of TSLA, $3 of AAPL', W)
  const deafFirst = { file: 'x', list: () => [], basket: () => null, setBasket: () => { throw new Error('EROFS') }, clearBasket: () => {} }
  const none = await go('buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base', { store: deafFirst })
  check('a basket whose record cannot be written: refused before any leg is bought (exit 3)', none.r.code === 3 && none.buys.length === 0)
  let writes = 0
  const deaf = { file: 'x', list: () => [], basket: () => null, setBasket: () => { if (writes++ > 0) throw new Error('EROFS') }, clearBasket: () => {} }
  const unrec = await go('buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base', { store: deaf })
  check('a bought leg whose record cannot be written stops the rest (exit 7): a rerun could not tell', unrec.r.code === 7 && unrec.buys.join('|') === '$5 of NVDA' && /cannot be written/.test(unrec.events.find((x) => x.event === 'basket_stopped').why))
  fs.writeFileSync(path.join(dir, agent.address.toLowerCase() + '.basket.json'), '{')
  const broken = await go(NA)
  check('a basket record that cannot be read: nothing checked or bought (exit 3)', broken.r.code === 3 && calls.length === 0)
}

console.log('giving a permission up')
{
  const sent = []
  const r = await revokeGrant({ signer: agent, grant: permGrant, call: null, send: async (x) => { sent.push(x); return { hash: '0x' + 'aa'.repeat(32), ok: true } } })
  check('the agent revokes its own permission at the manager', r.hash && sent.length === 1 && sent[0].to === MANAGER && sent[0].data.startsWith(SEL.revokeAsSpender))
  let e = null
  try { await revokeGrant({ signer: agent, grant: allowGrant, call: null, send: async () => ({ ok: true }) }) } catch (x) { e = x }
  check('an allowance is the user\'s to revoke', e && /wallet/.test(e.message))
}

console.log('the agent\'s USDC back to the user (outside review, 08.12)')
{
  const ch = chain({ agentUsdc: 5000000n })
  const ret = await returnUsdc({ signer: agent, grant: permGrant, call: ch.call, send: ch.send })
  const want = SEL.transfer + WALLET.slice(2).padStart(64, '0') + (5000000n).toString(16).padStart(64, '0')
  check('every USDC the agent holds goes to the wallet the grant names, in one transfer', ret.hash && ret.to === WALLET && ret.amount === 5000000n && ch.sent.length === 1 && ch.sent[0].to === USDC_BASE && ch.sent[0].data === want)
  const ended = { ...permGrant, permission: { ...permission, end: Math.floor(T0 / 1000) - 1 } }
  const ch2 = chain({ agentUsdc: 7000000n })
  const late = await returnUsdc({ signer: agent, grant: ended, call: ch2.call, send: ch2.send })
  check('...even under a grant that has ended', late.hash && ch2.sent.length === 1 && late.to === WALLET)
  const ch3 = chain({ agentUsdc: 0n })
  let none = null
  try { none = await returnUsdc({ signer: agent, grant: allowGrant, call: ch3.call, send: ch3.send }) } catch (_) {}
  check('nothing held: nothing sent', none && none.hash === null && ch3.sent.length === 0)
  const other = signerFromKey(fromHex('0x' + '43'.repeat(32)))
  let e = null
  try { await returnUsdc({ signer: other, grant: permGrant, call: ch.call, send: ch.send }) } catch (x) { e = x }
  check('a grant made for another agent: refused, nothing sent', e && e.message === 'grant_for_another_agent' && ch.sent.length === 1)
  e = null
  try { await returnUsdc({ signer: agent, grant: { ...allowGrant, chain_id: 1 }, call: ch.call, send: ch.send }) } catch (x) { e = x }
  check('a grant that is not USDC on Base: refused, nothing sent', e && ch.sent.length === 1)

  // With no record of where the USDC came from (a deleted record, an older run, another --state-dir), it is read on
  // chain (pre-merge audit, 08.12): wallets X and Y granting the same agent, X's USDC never goes to Y.
  const X = '0x' + 'a1'.repeat(20)
  const fromX = chain({ agentUsdc: 5000000n, incoming: [{ from: X, value: 5000000n, block: 0x1fff00 }] })
  e = null
  try { await returnUsdc({ signer: agent, grant: permGrant, call: fromX.call, send: fromX.send }) } catch (x) { e = x }
  check('no record, the USDC sent by another wallet: refused under this grant, that wallet named, nothing sent', e && e.message === 'other_wallet' && e.from === X && fromX.sent.length === 0, e && e.message)
  const mixed = chain({ agentUsdc: 5000000n, incoming: [{ from: X, value: 2000000n, block: 0x1fff00 }, { from: WALLET, value: 3000000n, block: 0x1ffe00 }] })
  e = null
  try { await returnUsdc({ signer: agent, grant: permGrant, call: mixed.call, send: mixed.send }) } catch (x) { e = x }
  check('...sent by two wallets: refused, nothing guessed, nothing sent', e && e.message === 'mixed_sources' && mixed.sent.length === 0)
  const newest = chain({ agentUsdc: 3000000n, incoming: [{ from: WALLET, value: 3000000n, block: 0x1fff00 }, { from: X, value: 9000000n, block: 0x1f0000 }] })
  const nb = await returnUsdc({ signer: agent, grant: permGrant, call: newest.call, send: newest.send })
  check('...the newest transfers that cover what it holds are all from the grant\'s wallet: returned there', nb.hash && nb.to === WALLET && newest.sent.length === 1)
  const dusted = chain({ agentUsdc: 5000001n, incoming: [{ from: X, value: 1n, block: 0x1fff10 }, { from: WALLET, value: 5000000n, block: 0x1fff00 }] })
  let dr = {}
  try { dr = await returnUsdc({ signer: agent, grant: permGrant, call: dusted.call, send: dusted.send }) } catch (_) {}
  check('...dust sent by another wallet (under a cent) blocks nothing: returned to the wallet that sent the USDC', dr.hash && dr.to === WALLET && dusted.sent.length === 1)
  const onlyDust = chain({ agentUsdc: 5000n, incoming: [{ from: X, value: 5000n, block: 0x1fff00 }] })
  e = null
  try { await returnUsdc({ signer: agent, grant: permGrant, call: onlyDust.call, send: onlyDust.send }) } catch (x) { e = x }
  check('...dust alone names no wallet: refused (no_source), nothing sent', e && e.message === 'no_source' && onlyDust.sent.length === 0)
  const short = chain({ agentUsdc: 5000000n, incoming: [{ from: WALLET, value: 1000000n, block: 0x1fff00 }] })
  e = null
  try { await returnUsdc({ signer: agent, grant: permGrant, call: short.call, send: short.send }) } catch (x) { e = x }
  check('...transfers that do not cover what it holds: refused (no_source), nothing sent', e && e.message === 'no_source' && short.sent.length === 0)
  check('...and the look back is bounded, in windows a public RPC answers', short.logAsks.length > 1 && short.logAsks.every(([lo, hi]) => hi - lo < 10000) && 0x200000 - Math.min(...short.logAsks.map(([lo]) => lo)) <= 370000)
  const old = chain({ agentUsdc: 5000000n, incoming: [{ from: WALLET, value: 5000000n, block: 0x100 }] })
  e = null
  try { await returnUsdc({ signer: agent, grant: permGrant, call: old.call, send: old.send }) } catch (x) { e = x }
  check('...a transfer older than the look back is not seen: refused, nothing sent', e && e.message === 'no_source' && old.sent.length === 0)
  const down = chain({ agentUsdc: 5000000n, logsFail: true })
  e = null
  try { await returnUsdc({ signer: agent, grant: permGrant, call: down.call, send: down.send }) } catch (x) { e = x }
  check('...logs that cannot be read: an error, nothing sent', e && down.sent.length === 0)
}

console.log('revoke and return on the command line (outside review, 08.12)')
{
  // A local node that takes the return and loses its answer: the command must say so (exit 6), give both locks back,
  // and leave the return in the agent's record for the next run.
  const { spawn } = await import('node:child_process')
  const http = await import('node:http')
  const { fileURLToPath } = await import('node:url')
  const dir = ownedTmp('pos-cli-')
  const keyFile = path.join(dir, 'agent.key'), grantFile = path.join(dir, 'grant.json'), state = path.join(dir, 'state')
  const address = newAgentKey(keyFile)
  fs.writeFileSync(grantFile, JSON.stringify({ ...allowGrant, spender: address }))
  openStore(state, address).setFrom(WALLET) // the record of where the USDC came from, as a buy leaves it
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d })
    req.on('end', () => {
      const { id, method } = JSON.parse(body)
      if (method === 'eth_sendRawTransaction') { req.socket.destroy(); return }
      const result = { eth_chainId: '0x2105', eth_getTransactionCount: '0x7', eth_estimateGas: '0x186a0', eth_getBlockByNumber: { baseFeePerGas: '0x989680' }, eth_maxPriorityFeePerGas: '0xf4240', eth_call: W(5000000n) }[method]
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(result === undefined ? { jsonrpc: '2.0', id, error: { code: -32601, message: 'no such method' } } : { jsonrpc: '2.0', id, result }))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'agent-wallet.mjs')
  const r = await new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, 'return', keyFile, grantFile, '--state-dir', state], { env: { ...process.env, BASE_RPC_URL: 'http://127.0.0.1:' + server.address().port } })
    let text = ''
    p.stdout.on('data', (d) => { text += d })
    p.on('close', (code) => resolve({ code, text }))
  })
  server.close()
  const kept = openStore(state, address).list()
  check('a return whose answer is lost: exit 6, its hash said', r.code === 6 && /"hash":"0x[0-9a-f]{64}"/.test(r.text), r.code + ' ' + r.text)
  check('...both locks given up on the way out', !fs.existsSync(path.join(state, address.toLowerCase() + '.lock')) && !fs.existsSync(grantFile + '.lock'), fs.existsSync(state) ? fs.readdirSync(state).join() : '')
  check('...and the return kept for the next run, with its nonce', kept.length === 1 && kept[0].what === 'return' && kept[0].nonce === '7', JSON.stringify(kept))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the spending policy (owner, 08.12)')
{
  const dir = ownedTmp('spend-policy-')
  let clock = T0, hb = 1000
  const ch = (o = {}) => chain({ valid: true, usdc: 10n ** 9n, hashBase: (hb += 100), ...o })
  const go = async ({ request = 'buy $5 of NVDA on Base', policy, sent = sentStore(dir, agent.address), grant = permGrant, c = ch(), approvals = null, approval = null } = {}) => {
    const events = [], net = world()
    const r = await spendBuy({ request, grant, signer: agent, call: c.call, send: c.send, fetchImpl: net.fetchImpl, endpoint: 'https://pos.example', out: (e) => events.push(e), now: () => clock, sleep: async () => {}, policy, sent, approvals, approval })
    return { r, events, kinds: c.sent.map((x) => x.kind).join(','), net }
  }
  const P = { maxPerBuyUsd: 10, maxPerDayUsd: 12, denyTickers: ['TSLA'] }
  for (const [what, o, outcome] of [
    ['a buy over the policy\'s per-buy limit', { request: 'buy $11 of NVDA on Base', policy: P }, 'policy_max_per_buy'],
    ['a denied stock', { request: 'buy $5 of TSLA on Base', policy: P }, 'policy_ticker_denied'],
    ['a stock not on the allow list', { policy: { ...P, allowTickers: ['AAPL'] } }, 'policy_ticker_not_allowed'],
    ['a policy with no record of what was spent', { policy: P, sent: null }, 'policy_max_per_day'],
  ]) {
    const t = await go(o)
    check('refused by the policy, nothing sent and nothing asked of the service: ' + what, t.r.code === 1 && t.r.outcome === outcome && t.kinds === '' && t.net.calls.length === 0 && t.events.at(-1).why.includes('Nothing taken'), JSON.stringify(t.r) + t.kinds)
  }
  {
    const c = ch(), events = []
    const r = await spendBuy({ request: 'buy $5 of NVDA on Base', need: 13, checkOnly: true, grant: permGrant, signer: agent, call: c.call, send: c.send, fetchImpl: world().fetchImpl, endpoint: 'https://pos.example', out: (e) => events.push(e), now: () => clock, policy: P, sent: sentStore(dir, agent.address) })
    check('a basket\'s leg is checked against the day with the basket\'s whole total ($5 of $13, a day of $12)', r.outcome === 'policy_max_per_day', JSON.stringify(r))
  }
  const bad = await go({ policy: { maxPerBuyUsd: 10 } })
  check('a policy that cannot be read is no buy (exit 2), never "no policy"', bad.r.code === 2 && bad.r.outcome === 'bad_policy' && bad.kinds === '')
  const t1 = await go({ policy: P })
  check('a buy inside the policy goes through, and its swap is kept in the record before it is sent', t1.r.code === 0 && t1.kinds === 'spend,approve,swap' && sentStore(dir, agent.address).list().length === 1 && sentStore(dir, agent.address).list()[0].usd === 5, t1.kinds + JSON.stringify(t1.r))
  const t2 = await go({ request: 'buy $8 of NVDA on Base', policy: P })
  check('the day is the record\'s: $5 spent, $8 more is over $12, nothing sent', t2.r.outcome === 'policy_max_per_day' && t2.kinds === '', JSON.stringify(t2.r))
  clock += 24 * 3600_000 - 1000
  check('...still within 24 hours', (await go({ request: 'buy $8 of NVDA on Base', policy: P })).r.outcome === 'policy_max_per_day')
  clock += 2000
  check('...and a rolling 24 hours later the $5 no longer counts', (await go({ request: 'buy $8 of NVDA on Base', policy: P })).r.code === 0)
  const rv = await go({ request: 'buy $2 of NVDA on Base', policy: P, c: ch({ fail: { swap: 'revert' } }) })
  const rec = sentStore(dir, agent.address).list().find((e) => e.usd === 2)
  check('a swap that reverted (and was given back) stays in the record marked reverted, and does not count', rv.r.code === 5 && rec && rec.reverted === true && sentStore(dir, agent.address).spentSince(clock) === 8, JSON.stringify(rec))
  const unk = await go({ request: 'buy $1 of NVDA on Base', policy: P, c: ch({ fail: { swap: 'not_mined' } }) })
  check('a swap whose outcome is not known counts', unk.r.code === 6 && sentStore(dir, agent.address).spentSince(clock) === 9)
  fs.writeFileSync(path.join(dir, agent.address.toLowerCase() + '.sent.json'), '{not json')
  const unread = await go({ policy: P })
  check('a record that cannot be read stops the buy (exit 3), never "nothing spent"', unread.r.code === 3 && unread.kinds === '' && /cannot be read/.test(unread.events.at(-1).why))
  fs.rmSync(path.join(dir, agent.address.toLowerCase() + '.sent.json'))
  fs.mkdirSync(path.join(dir, agent.address.toLowerCase() + '.sent.json.' + process.pid + '.tmp'), { recursive: true }) // the record cannot be written
  const nw = await go({ policy: P })
  check('a swap that cannot be kept in the record is not sent: its USDC goes back', nw.r.code === 5 && !nw.kinds.includes('swap'), nw.kinds + JSON.stringify(nw.r))
  fs.rmSync(path.join(dir, agent.address.toLowerCase() + '.sent.json.' + process.pid + '.tmp'), { recursive: true, force: true })

  // loadPolicy: the file beside the grant, made stricter by a flag, never looser.
  const pd = ownedTmp('spend-policy-file-')
  check('no policy.json and no flag: no policy', loadPolicy(pd) === null)
  savePolicy(pd, { maxPerBuyUsd: 10, maxPerDayUsd: 30, approveAboveUsd: 8 })
  const lp = loadPolicy(pd, { maxPerBuyUsd: 1e9, maxPerDayUsd: 1e9, approveAboveUsd: 100 })
  check('a flag cannot loosen the file: --approve-above 100 over a file of 8 stays 8', lp.approveAboveUsd === 8 && lp.maxPerBuyUsd === 10)
  check('...but can tighten it', loadPolicy(pd, { maxPerBuyUsd: 5, maxPerDayUsd: 1e9, approveAboveUsd: 3 }).approveAboveUsd === 3 && loadPolicy(pd, { maxPerBuyUsd: 5, maxPerDayUsd: 1e9 }).maxPerBuyUsd === 5)
  fs.writeFileSync(path.join(pd, 'policy.json'), '{"maxPerBuyUsd": 5, "maxPerDayUSD": 10}')
  check('a policy.json with a key it does not know throws, never "no policy"', (() => { try { loadPolicy(pd); return false } catch (e) { return e.message === 'policy_unknown_key' } })())
  fs.writeFileSync(path.join(pd, 'policy.json'), 'nope')
  check('...and one that is not JSON', (() => { try { loadPolicy(pd); return false } catch (e) { return e.message === 'policy_unreadable' } })())
  fs.rmSync(pd, { recursive: true, force: true })
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the user\'s approval above a threshold (owner, 08.12)')
{
  const USER_KEY = fromHex('0x' + '24'.repeat(32)) // made up for the tests: the user's wallet
  const user = signerFromKey(USER_KEY).address.toLowerCase()
  const sign = (text, key = USER_KEY) => {
    const s = secp256k1.Signature.fromBytes(secp256k1.sign(personalHash(text), key, { prehash: false, format: 'recovered' }), 'recovered')
    return '0x' + s.r.toString(16).padStart(64, '0') + s.s.toString(16).padStart(64, '0') + (27 + s.recovery).toString(16)
  }
  check('a personal_sign signature is read back to the wallet that made it', recoverSigner('hello', sign('hello')) === user && recoverSigner('hello!', sign('hello')) !== user)
  const grant = { kind: 'allowance', chain_id: 8453, account: user, spender: agent.address, token: USDC_BASE, cap: '200000000' }
  const g = readGrant(grant, { spender: agent.address, now: T0 })
  const dir = ownedTmp('spend-approve-')
  let clock = T0
  const approvals = approvalStore(dir, agent.address, { now: () => clock })
  const P = { maxPerBuyUsd: 100, maxPerDayUsd: 200, approveAboveUsd: 20 }
  const go = async ({ request = 'buy $30 of NVDA on Base', approval = null, policy = P, c = chain({ allowance: 200000000n, usdc: 10n ** 9n }), checkOnly = false, ap = approvals, more = {} } = {}) => {
    const events = [], net = world()
    const r = await spendBuy({ request, grant, signer: agent, call: c.call, send: c.send, fetchImpl: net.fetchImpl, endpoint: 'https://pos.example', out: (e) => events.push(e), now: () => clock, sleep: async () => {}, policy, sent: sentStore(dir, agent.address), approvals: ap, approval, checkOnly, ...more })
    return { r, events, kinds: c.sent.map((x) => x.kind).join(',') }
  }
  check('at or under the threshold, no approval is asked', (await go({ request: 'buy $20 of NVDA on Base' })).r.code === 0)
  const a = await go()
  const need = a.events.find((e) => e.event === 'approval_needed')
  check('above it: exit 9, approval_needed with an id, the text to sign and when it ends; nothing sent', a.r.code === 9 && a.r.outcome === 'approval_needed' && a.kinds === '' && need && /^[0-9a-f]{32}$/.test(need.id) && need.text.includes('Buy: $30 of NVDA on Base') && need.text.includes('Paid to: ' + user) && need.text.includes(need.id), JSON.stringify(a.r) + a.kinds)
  check('...only after the whole check passed (the dry run asked first)', a.events.findIndex((e) => e.event === 'prepared') >= 0 && a.events.findIndex((e) => e.event === 'prepared') < a.events.findIndex((e) => e.event === 'approval_needed') && a.events.find((e) => e.event === 'prepared').needs_approval === true)
  check('...and the event carries no signature, nothing the agent could approve with', !JSON.stringify(a.events).includes('"signature"'))
  const id = need.id
  const w = await go({ approval: id })
  check('a rerun with the id before the user approved: exit 9, approval_waiting, nothing sent', w.r.code === 9 && w.r.outcome === 'approval_waiting' && w.kinds === '')
  check('...a made-up id: exit 2', (await go({ approval: 'ab'.repeat(16) })).r.outcome === 'approval_unknown')
  // The agent's own key cannot approve: it is not the grant's wallet.
  check('a signature by the agent\'s own key is kept by the store but refused by the run', approvals.sign(id, sign(need.text, KEY)) === true && (await go({ approval: id })).r.outcome === 'approval_bad_signature')
  check('...and a signature, once kept, is never replaced', approvals.sign(id, sign(need.text)) === false)
  // A fresh request, approved by the user's wallet.
  const b = (await go()).events.find((e) => e.event === 'approval_needed')
  approvals.sign(b.id, sign(b.text))
  check('an approval for $30 of NVDA does not buy $31 or $25 of it', (await go({ approval: b.id, request: 'buy $31 of NVDA on Base' })).r.outcome === 'approval_mismatch' && (await go({ approval: b.id, request: 'buy $25 of NVDA on Base' })).r.outcome === 'approval_mismatch')
  check('...nor is it taken for a check run (--check needs none)', (await go({ checkOnly: true })).r.code === 0)
  const ok = await go({ approval: b.id })
  check('the user\'s signed approval: bought, the approval used before the USDC was taken', ok.r.code === 0 && ok.kinds === 'pull,approve,swap' && ok.events.findIndex((e) => e.event === 'approval_used') < ok.events.findIndex((e) => e.event === 'pulled'), ok.kinds + JSON.stringify(ok.r))
  check('...once: the same id again is refused, nothing sent', (await go({ approval: b.id })).r.outcome === 'approval_used')
  const c3 = (await go()).events.find((e) => e.event === 'approval_needed')
  approvals.sign(c3.id, sign(c3.text))
  clock += APPROVAL_TTL_MS + 1
  check('an approval past its time: exit 9, approval_expired, nothing sent', (await go({ approval: c3.id })).r.outcome === 'approval_expired')
  const tampered = (await go()).events.find((e) => e.event === 'approval_needed')
  const f = path.join(approvals.folder, tampered.id + '.json'), rq = JSON.parse(fs.readFileSync(f, 'utf8'))
  approvals.sign(tampered.id, sign(tampered.text))
  fs.writeFileSync(f, JSON.stringify({ ...rq, legs: [{ ticker: 'NVDA', usd: 90 }], total: 90 }))
  check('a request edited after the user signed it no longer matches its signature', (await go({ approval: tampered.id, request: 'buy $90 of NVDA on Base' })).r.outcome === 'approval_bad_signature')
  const busy = approvalStore(ownedTmp('spend-approve-many-'), agent.address, { now: () => clock })
  for (let i = 0; i < MAX_PENDING; i++) busy.ask({ legs: [{ ticker: 'NVDA', usd: 30 }], account: user, agent: agent.address, grant: grantId(g) })
  check('at most ' + MAX_PENDING + ' requests wait at once: an agent asking again and again cannot fill the disk', (await go({ ap: busy })).r.outcome === 'approval_too_many')
  check('no approvals store: the run stops at the threshold (exit 9), never buys unasked', (await go({ ap: null })).r.code === 9)

  // One approval, copied under a new id, does not buy again (outside review, 08.12): the id is inside the signed words.
  const once1 = (await go()).events.find((e) => e.event === 'approval_needed')
  approvals.sign(once1.id, sign(once1.text))
  check('a signed approval buys', (await go({ approval: once1.id })).r.code === 0)
  const copyId = 'ef'.repeat(16)
  for (const ext of ['.json', '.signed.json']) fs.copyFileSync(path.join(approvals.folder, once1.id + ext), path.join(approvals.folder, copyId + ext))
  const replay = await go({ approval: copyId })
  check('...its files copied under a new id buy nothing: no such approval', replay.r.code === 2 && replay.r.outcome === 'approval_unknown' && replay.kinds === '', JSON.stringify(replay.r))
  const renamedId = '9a'.repeat(16)
  const fresh = (await go()).events.find((e) => e.event === 'approval_needed')
  approvals.sign(fresh.id, sign(fresh.text))
  fs.writeFileSync(path.join(approvals.folder, renamedId + '.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(approvals.folder, fresh.id + '.json'), 'utf8')), id: renamedId }))
  fs.copyFileSync(path.join(approvals.folder, fresh.id + '.signed.json'), path.join(approvals.folder, renamedId + '.signed.json'))
  const renamed = await go({ approval: renamedId })
  check('...and with its id rewritten to the new name, the signature no longer fits: the id is in the signed words', renamed.r.outcome === 'approval_bad_signature' && renamed.kinds === '', JSON.stringify(renamed.r))
  const { checkApproval } = await import('./policy.mjs')
  const forged = { get: () => ({ request: { ...JSON.parse(fs.readFileSync(path.join(approvals.folder, once1.id + '.json'), 'utf8')) }, signature: sign(once1.text), used: false }) }
  check('...and a store that hands back a request under another id is refused by the check itself', (await checkApproval({ store: forged, id: copyId, legs: [{ ticker: 'NVDA', usd: 30 }], account: user, agent: agent.address, grant: grantId(g), call: async () => '0x', now: () => clock })).outcome === 'approval_mismatch')
  const oldFormat = { get: () => ({ request: { ...JSON.parse(fs.readFileSync(path.join(approvals.folder, once1.id + '.json'), 'utf8')), id: copyId, format: 'other/1' }, signature: sign(once1.text), used: false }) }
  check('...or one of another format', (await checkApproval({ store: oldFormat, id: copyId, legs: [{ ticker: 'NVDA', usd: 30 }], account: user, agent: agent.address, grant: grantId(g), call: async () => '0x', now: () => clock })).outcome === 'approval_mismatch')

  // A smart wallet's answer is asked of verifyCall (Base's own RPC in the CLI), never of the agent's --rpc.
  const v = (await go()).events.find((e) => e.event === 'approval_needed')
  approvals.sign(v.id, sign(v.text, KEY)) // not the wallet's key: the check goes on to ask the chain
  const asked = [], agentRpc = chain({ allowance: 200000000n, usdc: 10n ** 9n })
  const agentAsked = []
  const spy = { ...agentRpc, call: async (m, p) => { agentAsked.push(m); return agentRpc.call(m, p) } }
  const vr = await go({ approval: v.id, c: spy, more: { verifyCall: async (m) => { asked.push(m); return m === 'eth_getCode' ? '0x' : '0x' } } })
  check('a signature that is not the wallet own key is asked of verifyCall, not of the run RPC', vr.r.outcome === 'approval_bad_signature' && asked.includes('eth_getCode') && !agentAsked.includes('eth_getCode'), JSON.stringify(vr.r) + asked + '|' + agentAsked)

  // A swap whose line in the day's record cannot be written is not sent, and leaves nothing in the open record.
  const openDir = ownedTmp('spend-open-order-')
  const open2 = openStore(openDir, agent.address)
  const badSent = { file: 'x', spentSince: () => 0, add: () => { throw new Error('nope') }, reverted: () => {} }
  const ns = await go({ request: 'buy $10 of NVDA on Base', more: { sent: badSent, open: open2 } })
  check('a swap that cannot go into the day record is never sent, and is not left open', !ns.kinds.includes('swap') && open2.list().every((x) => x.what !== 'swap'), ns.kinds + JSON.stringify(open2.list()))
  fs.rmSync(openDir, { recursive: true, force: true })

  // A smart wallet answers isValidSignature (ERC-1271) instead.
  const sc = { kind: 'allowance', chain_id: 8453, account: '0x' + '5c'.repeat(20), spender: agent.address, token: USDC_BASE, cap: '1' }
  const t = approvalText({ id: 'cd'.repeat(16), legs: [{ ticker: 'NVDA', usd: 30 }], total: 30, account: sc.account, agent: agent.address, grant: grantId(readGrant(sc, { spender: agent.address })), expires: T0 })
  const asked1271 = []
  const call1271 = (answer) => async (m, p) => { if (m === 'eth_getCode') return '0x60'; asked1271.push(p[0].data); if (answer === 'revert') throw new Error('reverted'); return answer }
  check('a smart wallet\'s signature: ERC-1271 isValidSignature on the wallet itself, its magic value', await checkSignature({ text: t, signature: '0x' + 'ab'.repeat(80), account: sc.account, call: call1271('0x1626ba7e' + '0'.repeat(56)) }) === 'ok' && asked1271[0].startsWith('0x1626ba7e' + Buffer.from(personalHash(t)).toString('hex')))
  check('...the magic bytes with anything after them are no: the whole word is compared', await checkSignature({ text: t, signature: '0x' + 'ab'.repeat(80), account: sc.account, call: call1271('0x1626ba7e' + '0'.repeat(55) + '1') }) === 'bad_signature')
  check('...anything else is no', await checkSignature({ text: t, signature: '0x' + 'ab'.repeat(80), account: sc.account, call: call1271('0x' + '0'.repeat(64)) }) === 'bad_signature' && await checkSignature({ text: t, signature: '0x' + 'ab'.repeat(80), account: sc.account, call: call1271('revert') }) === 'bad_signature')
  check('...a wallet not on chain yet (an ERC-6492 wrapper) is refused, not guessed', await checkSignature({ text: t, signature: '0x' + 'ab'.repeat(80) + ERC6492_SUFFIX, account: sc.account, call: call1271('0x1626ba7e' + '0'.repeat(56)) }) === 'wallet_not_deployed')
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a basket under a policy')
{
  const USER_KEY = fromHex('0x' + '24'.repeat(32))
  const user = signerFromKey(USER_KEY).address.toLowerCase()
  const grant = { kind: 'allowance', chain_id: 8453, account: user, spender: agent.address, token: USDC_BASE, cap: '200000000' }
  const dir = ownedTmp('spend-basket-policy-')
  const approvals = approvalStore(dir, agent.address, { now: () => T0 })
  const calls = []
  const spend = async (o) => { calls.push({ request: o.request, checkOnly: Boolean(o.checkOnly), need: o.need, policy: o.policy, sent: Boolean(o.sent) }); return o.checkOnly ? { code: 0, outcome: 'checked' } : { code: 0, outcome: 'bought' } }
  const go = async (approval = null, request = 'buy $15 of NVDA and $10 of AAPL on Base') => {
    const events = []
    calls.length = 0
    const r = await spendBasket({ request, grant, signer: agent, call: async () => { throw new Error('unexpected') }, spend, out: (e) => events.push(e), now: () => T0, policy: { maxPerBuyUsd: 50, maxPerDayUsd: 100, approveAboveUsd: 20 }, sent: sentStore(dir, agent.address), approvals, approval })
    return { r, events }
  }
  const a = await go()
  const need = a.events.find((e) => e.event === 'approval_needed')
  check('a basket is approved as one: $15 + $10 is above $20 though each leg is under it; every leg checked first, none bought', a.r.code === 9 && need && need.usd === 25 && need.text.includes('$15 of NVDA, $10 of AAPL on Base (one basket, $25 in all)') && calls.every((c) => c.checkOnly) && calls.length === 2)
  check('...each leg was checked with the policy and the record, and the basket\'s total', calls.every((c) => c.policy && c.sent && c.need === 25))
  const sign = (text) => { const s = secp256k1.Signature.fromBytes(secp256k1.sign(personalHash(text), USER_KEY, { prehash: false, format: 'recovered' }), 'recovered'); return '0x' + s.r.toString(16).padStart(64, '0') + s.s.toString(16).padStart(64, '0') + (27 + s.recovery).toString(16) }
  approvals.sign(need.id, sign(need.text))
  check('...an approval of the basket does not buy another basket', (await go(need.id, 'buy $15 of NVDA and $10 of TSLA on Base')).r.outcome === 'approval_mismatch')
  const ok = await go(need.id)
  check('...the user\'s approval buys both legs, and no leg asks again', ok.r.code === 0 && ok.r.bought === 2 && !ok.events.some((e) => e.event === 'approval_needed') && ok.events.some((e) => e.event === 'approval_used'))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the grant file')
{
  const g = readGrant(permGrant, { spender: agent.address, now: T0 })
  check('read: the user\'s wallet, the agent, the cap a day', g.account === WALLET && g.spender === agent.address && g.cap === 20000000n)
  let e = null
  try { readGrant({ ...permGrant, permission: { ...permission, extra: 1 } }, { spender: agent.address, now: T0 }) } catch (x) { e = x }
  check('a permission with a field it does not know is refused', e && e.message === 'grant_malformed')
  check('ERC-6492 suffix is the standard magic', ERC6492_SUFFIX === '64926492'.repeat(8))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
