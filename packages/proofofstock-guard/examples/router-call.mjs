// packages/proofofstock-guard/examples/router-call.mjs: KyberSwap's router call read whole, held to a policy, and the
// final transaction run from the signer's own address before it is handed over (adversarial review, 12.12).
//
// agent-buy.mjs hands a wallet an unsigned swap(SwapExecutionParams) call to KyberSwap's MetaAggregationRouterV2 on
// Base. Before 12.12 it read six words of it (the tokens, the recipient, the amount, the minimum, the fee lists' lengths)
// and trusted the rest. Here every field is decoded, the call must re-encode to the very same bytes (so nothing hides in
// padding, a dirty word, an overlapping region or trailing data), and each field that can move funds or grant authority
// is held to what live builds carry:
//   callTarget      KyberSwap's executor on Base, nothing else (the router also holds it to its own whitelist);
//   approveTarget   nothing (0x0) or that executor: no other contract is approved by the router;
//   srcReceivers    the executor or a pool the checked route names, each paid > 0, the sum exactly the amount asked;
//   feeReceivers    empty, and feeAmounts empty: no fee to anyone;
//   flags           only the bits live builds use (0x200, and 0x20 for a simple swap); never a partial fill;
//   permit          empty: the swap spends the exact USDC approval this example builds, never a signature;
//   targetData      the executor's program: present and bounded, NOT decoded. It is KyberSwap's own compact, versioned
//                   format; what it can do is bounded instead (below);
//   clientData      bounded; the router only emits it.
// What bounds the executor's program: the router pays it only srcAmounts (exactly the amount, from the signer), the
// signer approves only the router and only that amount, and the router reverts unless dstReceiver's balance of dstToken
// rises by at least minReturnAmount. And the final transaction, these exact bytes, is run from the signer's own address
// on Base (eth_simulateV1, transfers traced) before it is handed over: the signer must lose exactly the USDC asked and
// nothing else, grant nothing else, and the recipient must receive at least the minimum of the checked token.
//
// No dependency: the page at /demo imports agent-buy.mjs in a browser. keccak256 is written out below for the one
// storage key the simulation needs.

const ZERO = '0x' + '0'.repeat(40)
/** swap(SwapExecutionParams) on MetaAggregationRouterV2. */
export const SWAP_SELECTOR = '0xe21fd0e9'
/** KyberSwap's executor on Base, the callTarget of every live build (seen 08.12 and 12.12; the buy skill pins it too). */
export const KYBER_EXECUTOR = '0x8f10b468b06c6fd214b65f87778827f7d113f996'
/** The flags live builds carry: 0x200 on every build seen, 0x20 (simple swap) on some. Any other bit is refused. */
export const SWAP_FLAGS_OK = 0x220n
/** Bounds on the dynamic parts: lists of at most 16, byte strings of at most 64 KiB. */
export const MAX_LIST = 16
export const MAX_BYTES = 65536
const ADDRESS = /^0x[0-9a-f]{40}$/

const W = (x) => { const v = BigInt(x); if (v < 0n || v >> 256n) throw new Error('word'); return v.toString(16).padStart(64, '0') }
const encBytes = (hex) => { const b = String(hex).slice(2); return W(b.length / 2) + b.padEnd(Math.ceil(b.length / 64) * 64, '0') }
const encList = (xs) => W(xs.length) + xs.map(W).join('')

/** The canonical ABI encoding of swap(SwapExecutionParams), as KyberSwap's build lays it out. */
export function encodeSwapCall (s) {
  const lists = [s.srcReceivers, s.srcAmounts, s.feeReceivers, s.feeAmounts].map(encList)
  const permit = encBytes(s.permit)
  const offs = []
  let off = 11 * 32
  for (const part of [...lists, permit]) { offs.push(off); off += part.length / 2 }
  const desc = W(s.srcToken) + W(s.dstToken) + W(offs[0]) + W(offs[1]) + W(offs[2]) + W(offs[3]) + W(s.dstReceiver) + W(s.amount) + W(s.minReturnAmount) + W(s.flags) + W(offs[4]) + lists.join('') + permit
  const td = encBytes(s.targetData), cd = encBytes(s.clientData)
  const oT = 5 * 32, oD = oT + td.length / 2, oC = oD + desc.length / 2
  return SWAP_SELECTOR + W(32) + W(s.callTarget) + W(s.approveTarget) + W(oT) + W(oD) + W(oC) + td + desc + cd
}

/**
 * Every field of a swap(SwapExecutionParams) call, or null: { callTarget, approveTarget, targetData, clientData,
 * srcToken, dstToken, srcReceivers, srcAmounts (BigInt), feeReceivers, feeAmounts, dstReceiver, amount, minReturnAmount,
 * flags, permit }, addresses in lower case, byte strings as 0x hex. Null for another selector, an offset or length out
 * of range, a list or byte string past its bound, a word that is not an address where one is due, and any call that
 * does not re-encode to exactly its own bytes: the decoder reads only the layout it checks.
 */
export function decodeSwapCall (data) {
  const h = String(data || '').toLowerCase()
  if (!/^0x[0-9a-f]*$/.test(h) || h.length < 10 || (h.length - 10) % 64 || h.slice(0, 10) !== SWAP_SELECTOR) return null
  const body = h.slice(10), n = body.length / 64
  const word = (i) => { if (!Number.isSafeInteger(i) || i < 0 || i >= n) throw new Error('range'); return BigInt('0x' + body.slice(i * 64, i * 64 + 64)) }
  const ptr = (base, i) => { const x = word(base + i); if (x % 32n || x >= BigInt(n * 32)) throw new Error('offset'); return base + Number(x / 32n) }
  const addr = (x) => { if (x >> 160n) throw new Error('address'); return '0x' + x.toString(16).padStart(40, '0') }
  const len = (x, max) => { if (x > BigInt(max)) throw new Error('length'); return Number(x) }
  const list = (at, f) => { const k = len(word(at), MAX_LIST); if (at + k > n - 1) throw new Error('range'); return Array.from({ length: k }, (_, i) => f(word(at + 1 + i))) }
  const bytes = (at) => { const k = len(word(at), MAX_BYTES); if (at + Math.ceil(k / 32) > n - 1) throw new Error('range'); return '0x' + body.slice((at + 1) * 64, (at + 1) * 64 + k * 2) }
  try {
    if (word(0) !== 32n) return null
    const t = 1, d = ptr(t, 3)
    const sw = {
      callTarget: addr(word(t)), approveTarget: addr(word(t + 1)), targetData: bytes(ptr(t, 2)), clientData: bytes(ptr(t, 4)),
      srcToken: addr(word(d)), dstToken: addr(word(d + 1)), srcReceivers: list(ptr(d, 2), addr), srcAmounts: list(ptr(d, 3), (x) => x),
      feeReceivers: list(ptr(d, 4), addr), feeAmounts: list(ptr(d, 5), (x) => x), dstReceiver: addr(word(d + 6)), amount: word(d + 7),
      minReturnAmount: word(d + 8), flags: word(d + 9), permit: bytes(ptr(d, 10)),
    }
    return encodeSwapCall(sw) === h ? sw : null
  } catch (_) { return null }
}

/** The pools a KyberSwap route summary names (route[][].pool), as addresses; names that are not addresses are dropped. */
export function routePools (rs) {
  const hops = rs && Array.isArray(rs.route) ? rs.route.flat() : []
  return hops.map((x) => String((x && x.pool) || '').toLowerCase()).filter((a) => ADDRESS.test(a))
}

/**
 * Why a decoded swap is outside the policy, as a code, or null when every field is held: the executor, what the router
 * approves, where the USDC goes and how much, the fees, the flags, the permit and the executor's program being there.
 */
export function swapPolicyRefusal (sw, { pools = [] } = {}) {
  if (!sw) return 'unreadable'
  if (sw.callTarget !== KYBER_EXECUTOR) return 'executor_not_known'
  if (sw.approveTarget !== ZERO && sw.approveTarget !== KYBER_EXECUTOR) return 'approve_target'
  if ((sw.flags & ~SWAP_FLAGS_OK) !== 0n) return 'flags'
  if (sw.permit !== '0x') return 'permit'
  if (sw.feeReceivers.length || sw.feeAmounts.length) return 'fee'
  if (!sw.srcReceivers.length || sw.srcReceivers.length !== sw.srcAmounts.length) return 'src_split'
  const allowed = new Set([KYBER_EXECUTOR, ...pools])
  if (!sw.srcReceivers.every((a) => allowed.has(a))) return 'src_receiver'
  if (sw.srcAmounts.some((x) => x === 0n) || sw.srcAmounts.reduce((a, b) => a + b, 0n) !== sw.amount) return 'src_amounts'
  if (sw.targetData === '0x') return 'no_program'
  return null
}

// keccak-256 (the original padding, as Ethereum uses it), over bytes given as hex. Only the simulation's storage key uses it.
const RC = ['0x1', '0x8082', '0x800000000000808a', '0x8000000080008000', '0x808b', '0x80000001', '0x8000000080008081', '0x8000000000008009', '0x8a', '0x88', '0x80008009', '0x8000000a', '0x8000808b', '0x800000000000008b', '0x8000000000008089', '0x8000000000008003', '0x8000000000008002', '0x8000000000000080', '0x800a', '0x800000008000000a', '0x8000000080008081', '0x8000000000008080', '0x80000001', '0x8000000080008008'].map(BigInt)
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14]
const M64 = (1n << 64n) - 1n
const rotl = (x, r) => (r === 0 ? x : ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M64)
function keccakF (s) {
  for (let round = 0; round < 24; round++) {
    const c = [0, 1, 2, 3, 4].map((x) => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20])
    for (let x = 0; x < 5; x++) { const d = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) s[x + y] ^= d }
    const b = new Array(25)
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x + 5 * y])
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) s[x + 5 * y] = b[x + 5 * y] ^ (~b[(x + 1) % 5 + 5 * y] & M64 & b[(x + 2) % 5 + 5 * y])
    s[0] ^= RC[round]
  }
}
export function keccak256 (hex) {
  const h = String(hex).replace(/^0x/, '')
  const bytes = []
  for (let i = 0; i < h.length; i += 2) bytes.push(parseInt(h.slice(i, i + 2), 16))
  const rate = 136
  bytes.push(0x01)
  while (bytes.length % rate) bytes.push(0)
  bytes[bytes.length - 1] |= 0x80
  const s = new Array(25).fill(0n)
  for (let off = 0; off < bytes.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) { let lane = 0n; for (let k = 7; k >= 0; k--) lane = (lane << 8n) | BigInt(bytes[off + i * 8 + k]); s[i] ^= lane }
    keccakF(s)
  }
  let out = ''
  for (let i = 0; i < 4; i++) for (let k = 0; k < 8; k++) out += Number((s[i] >> BigInt(8 * k)) & 0xffn).toString(16).padStart(2, '0')
  return '0x' + out
}

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925'
/** The pseudo-token eth_simulateV1's traceTransfers logs ETH moves under. */
const ETH_PSEUDO = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
/** USDC on Base keeps a wallet's balance in mapping slot 9, its top bit the blocklist flag (FiatToken v2.2). */
export const USDC_BALANCE_SLOT = 9n
const HIGH_BIT = 1n << 255n
const topicAddr = (t) => (typeof t === 'string' && /^0x0{24}[0-9a-f]{40}$/i.test(t) ? '0x' + t.slice(26).toLowerCase() : null)
const hexInt = (x) => (typeof x === 'string' && /^0x[0-9a-f]{1,64}$/i.test(x) ? BigInt(x) : null)

async function rpcBatch (rpcUrl, fetchImpl, calls, ms) {
  try {
    const r = await fetchImpl(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, ...c }))), signal: AbortSignal.timeout(ms) })
    if (!r || r.status !== 200) return null
    const body = await r.json()
    if (!Array.isArray(body)) return null
    return calls.map((_, i) => body.find((x) => x && x.id === i + 1) || null)
  } catch (_) { return null }
}

/** A token's decimals() read from Base itself, or null when it cannot be read. */
export async function readDecimals (token, { rpcUrl, fetchImpl, ms = 10000 }) {
  const r = await rpcBatch(rpcUrl, fetchImpl, [{ method: 'eth_call', params: [{ to: token, data: '0x313ce567' }, 'latest'] }], ms)
  const v = r && r[0] && typeof r[0].result === 'string' && /^0x[0-9a-f]{64}$/i.test(r[0].result) ? BigInt(r[0].result) : null
  return v != null && v <= 255n ? Number(v) : null
}

/**
 * The final transactions, these exact bytes, run from the signer on Base in one simulated block: the USDC approve, then
 * the swap, with transfers traced. When the signer holds less USDC than the amount (an agent that is paid under a limit
 * just before it swaps), its USDC balance is set to the amount for the simulation only, the blocklist bit kept.
 * { result: 'ok', debit, credit } when the signer loses exactly `amountIn` of USDC and nothing else, approves nothing but
 * the router for at most that amount, the recipient loses nothing, and it receives at least `minOut` of `token`;
 * { result: 'refused', reason } when the transactions revert or do anything else; { result: 'unknown', reason } when the
 * node cannot run it.
 */
export async function simulateFinal ({ rpcUrl, fetchImpl, usdc, signer, recipient, token, router, amountIn, approveData, swapData, minOut, ms = 15000 }) {
  signer = signer.toLowerCase(); recipient = recipient.toLowerCase(); token = token.toLowerCase(); router = router.toLowerCase(); usdc = usdc.toLowerCase()
  const key = keccak256(W(signer) + W(USDC_BALANCE_SLOT))
  const pre = await rpcBatch(rpcUrl, fetchImpl, [
    { method: 'eth_call', params: [{ to: usdc, data: '0x70a08231' + W(signer) }, 'latest'] },
    { method: 'eth_getStorageAt', params: [usdc, key, 'latest'] },
  ], ms)
  const bal = pre && pre[0] ? hexInt(pre[0].result) : null, slot = pre && pre[1] ? hexInt(pre[1].result) : null
  if (bal == null || slot == null) return { result: 'unknown', reason: 'final_sim_unavailable' }
  const overrides = bal < amountIn ? { [usdc]: { stateDiff: { [key]: '0x' + W((slot & HIGH_BIT) | amountIn) } } } : null
  const block = { ...(overrides ? { stateOverrides: overrides } : {}), calls: [{ from: signer, to: usdc, data: approveData }, { from: signer, to: router, data: swapData }] }
  const r = await rpcBatch(rpcUrl, fetchImpl, [{ method: 'eth_simulateV1', params: [{ blockStateCalls: [block], traceTransfers: true, validation: false }, 'latest'] }], ms)
  const one = r && r[0]
  if (!one) return { result: 'unknown', reason: 'final_sim_unavailable' }
  if (one.error) return { result: 'unknown', reason: one.error.code === -32601 ? 'final_sim_unsupported' : 'final_sim_unavailable' }
  const calls = Array.isArray(one.result) && one.result[0] && Array.isArray(one.result[0].calls) ? one.result[0].calls : null
  if (!calls || calls.length !== 2) return { result: 'unknown', reason: 'final_sim_unavailable' }
  if (calls.some((c) => !c || c.status !== '0x1')) return { result: 'refused', reason: 'final_tx_reverts' }
  let debit = 0n, credit = 0n
  for (const [i, c] of calls.entries()) {
    if (!Array.isArray(c.logs)) return { result: 'unknown', reason: 'final_sim_unavailable' }
    for (const log of c.logs) {
      const at = String(log && log.address || '').toLowerCase(), t = Array.isArray(log && log.topics) ? log.topics.map((x) => String(x).toLowerCase()) : []
      const value = hexInt(log && log.data === '0x' ? '0x0' : log && log.data)
      if (t[0] === TRANSFER) {
        const from = topicAddr(t[1]), to = topicAddr(t[2])
        if (from == null || to == null || value == null) return { result: 'refused', reason: 'final_tx_unreadable_transfer' }
        if (from === signer) { if (at !== usdc) return { result: 'refused', reason: 'final_tx_moves_other_funds' }; debit += value }
        else if (from === recipient) return { result: 'refused', reason: 'final_tx_moves_other_funds' }
        if (to === recipient && at === token) credit += value
      } else if (t[0] === APPROVAL) {
        const owner = topicAddr(t[1]), spender = topicAddr(t[2])
        if (owner === signer || owner === recipient) {
          if (at !== usdc || spender !== router || value == null || value > amountIn || (i === 0 && value !== amountIn)) return { result: 'refused', reason: 'final_tx_grants_other_authority' }
        }
      }
    }
  }
  if (debit !== amountIn) return { result: 'refused', reason: 'final_tx_debit' }
  if (credit < minOut) return { result: 'refused', reason: 'final_tx_credit' }
  return { result: 'ok', debit, credit, funded: Boolean(overrides) }
}
