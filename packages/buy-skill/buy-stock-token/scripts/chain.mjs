// packages/buy-skill/buy-stock-token/scripts/chain.mjs: the little of Ethereum the limit mode needs, with nothing but
// @noble: ABI words, Keccak, RLP, an EIP-1559 transaction signed by the agent's own key, and a JSON-RPC client for Base.
//
// ⚠ THE KEY NEVER LEAVES ITS CLOSURE. `signerFromFile` reads the agent's key file and returns { address, sign }: no
//   property, error, log line or JSON holds the key. The key is the agent's own, made for this (agent-wallet.mjs), never
//   the user's wallet: it holds a little ETH for gas and, for a few seconds per buy, the USDC it was allowed to pull.
// ⚠ BASE ONLY. Every transaction names chain 8453, and the RPC is asked its chain before anything is sent.
import fs from 'node:fs'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { SEALED, unsealKey } from './key-store.mjs'

export const BASE_CHAIN_ID = 8453
export const DEFAULT_RPC = 'https://mainnet.base.org'
const ADDRESS = /^0x[0-9a-fA-F]{40}$/

const strip = (h) => String(h).replace(/^0x/i, '')
export const toHex = (b) => '0x' + Buffer.from(b).toString('hex')
export const fromHex = (h) => {
  const s = strip(h)
  if (!/^[0-9a-fA-F]*$/.test(s) || s.length % 2) throw new Error('bad_hex')
  return Uint8Array.from(Buffer.from(s, 'hex'))
}
/** Keccak-256 of bytes, or of a hex string's bytes, as 0x hex. */
export const keccak = (data) => toHex(keccak_256(typeof data === 'string' ? fromHex(data) : data))
/** The 4-byte selector of a canonical signature such as "transfer(address,uint256)". */
export const selector = (signature) => keccak(new TextEncoder().encode(signature)).slice(0, 10)
/** One ABI word (no 0x) of an unsigned integer. */
export const word = (n) => {
  const v = BigInt(n)
  if (v < 0n || v >= 2n ** 256n) throw new Error('word_range')
  return v.toString(16).padStart(64, '0')
}
/** One ABI word (no 0x) of an address. */
export const addressWord = (a) => {
  if (!ADDRESS.test(String(a))) throw new Error('bad_address')
  return strip(a).toLowerCase().padStart(64, '0')
}
/** ABI `bytes` as its tail: length, then the data padded to whole words (no 0x). */
export const bytesTail = (h) => {
  const s = strip(h).toLowerCase()
  if (!/^[0-9a-f]*$/.test(s) || s.length % 2) throw new Error('bad_hex')
  return word(s.length / 2) + s.padEnd(Math.ceil(s.length / 64) * 64, '0')
}

// ── RLP ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const concat = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length } return out }
const beBytes = (n) => { let v = BigInt(n); if (v < 0n) throw new Error('negative'); const b = []; while (v > 0n) { b.unshift(Number(v & 0xffn)); v >>= 8n } return Uint8Array.from(b) }
const rlpLength = (len, offset) => (len < 56 ? Uint8Array.of(offset + len) : (() => { const l = beBytes(len); return concat([Uint8Array.of(offset + 55 + l.length), l]) })())
/** RLP of a nested list of byte arrays. */
export function rlp (x) {
  if (Array.isArray(x)) { const body = concat(x.map(rlp)); return concat([rlpLength(body.length, 0xc0), body]) }
  if (x.length === 1 && x[0] < 0x80) return x
  return concat([rlpLength(x.length, 0x80), x])
}

/** The address of a private key (32 bytes). */
export function addressOfKey (key) {
  const pub = secp256k1.getPublicKey(key, false)
  return '0x' + keccak(pub.slice(1)).slice(-40)
}

/**
 * Sign an EIP-1559 transaction (type 2). tx: { chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gas, to, value, data }.
 * Returns { raw, hash }. Not exported on its own: only a signer made by signerFromFile/signerFromKey calls it.
 */
function signType2 (tx, key) {
  if (tx.chainId !== BASE_CHAIN_ID) throw new Error('base_only')
  if (!ADDRESS.test(String(tx.to))) throw new Error('bad_address')
  const fields = [beBytes(tx.chainId), beBytes(tx.nonce), beBytes(tx.maxPriorityFeePerGas), beBytes(tx.maxFeePerGas), beBytes(tx.gas), fromHex(tx.to), beBytes(tx.value || 0n), fromHex(tx.data || '0x'), []]
  const digest = keccak_256(concat([Uint8Array.of(2), rlp(fields)]))
  const sig = secp256k1.Signature.fromBytes(secp256k1.sign(digest, key, { prehash: false, format: 'recovered' }), 'recovered')
  const raw = concat([Uint8Array.of(2), rlp([...fields, beBytes(sig.recovery), beBytes(sig.r), beBytes(sig.s)])])
  return { raw: toHex(raw), hash: keccak(raw) }
}

/** A signer from 32 key bytes. Tests make one from a made-up key; the CLI only from a file (signerFromFile). */
export function signerFromKey (key) {
  if (!(key instanceof Uint8Array) || key.length !== 32 || !secp256k1.utils.isValidSecretKey(key)) throw new Error('bad_key')
  const k = Uint8Array.from(key)
  const address = addressOfKey(k)
  return Object.freeze({ address, sign: (tx) => signType2(tx, k), toJSON: () => ({ address }) })
}

/** The agent's signer from its key file: one line, 64 hex characters (0x optional). The error never quotes the file. */
export function signerFromFile (file, { unseal = unsealKey } = {}) {
  let text
  try { text = fs.readFileSync(file, 'utf8').trim() } catch (_) { throw new Error('key_file_unreadable') }
  if (SEALED.test(text)) text = unseal(text) // sealed by Windows for this user (key-store.mjs)
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(text)) throw new Error('key_file_malformed')
  return signerFromKey(fromHex(text))
}

// ── JSON-RPC ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A JSON-RPC client. Every failure throws an Error whose message is a code; nothing the node says is passed on. */
export function rpcClient (url = DEFAULT_RPC, { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  let id = 0
  return async function call (method, params = []) {
    let r
    try {
      r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(timeoutMs) })
    } catch (_) { throw new Error('rpc_unavailable') }
    const j = await r.json().catch(() => null)
    if (!j || typeof j !== 'object') throw new Error('rpc_unavailable')
    if (j.error) throw new Error(/revert/i.test(String(j.error.message || '')) || j.error.code === 3 ? 'reverted' : 'rpc_error')
    if (!('result' in j)) throw new Error('rpc_unavailable')
    return j.result
  }
}
const quantity = (x) => { if (!/^0x[0-9a-f]+$/i.test(String(x))) throw new Error('rpc_bad_answer'); return BigInt(x) }

/** At most this much ETH (wei) is spent on gas by one transaction: anything dearer is refused before it is signed. */
export const MAX_FEE_WEI_PER_TX = 2n * 10n ** 15n

/**
 * Send one transaction from the agent's signer and wait for its receipt.
 * Returns { hash, ok, block } once mined (ok: status 1; block: the receipt's block number, or null if it gave none), or
 * throws a code: 'reverted' (estimate says so), 'fee_too_high', an RPC code (all of these before anything is sent), or,
 * with `hash` and `nonce` on the error, 'sent_unknown' (the node failed while or after taking it) or 'not_mined' (no
 * receipt in time): the transaction may still land, and the caller must treat the outcome as unknown.
 * onSent({ hash, nonce, maxFeePerGas, tip }): called once it is signed and before it is sent, so the caller can keep it
 * first (outside review, 08.12: a run killed while it waited left no record). If onSent throws, nothing is sent and the
 * error is 'not_recorded'. nonce, minFee, minTip: a replacement at a nonce of the agent's own, at no less than these fees.
 */
export async function sendAndWait ({ call, signer, to, data, value = 0n, wait = 120000, poll = 1500, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onSent = null, nonce: atNonce = null, minFee = 0n, minTip = 0n }) {
  const chain = quantity(await call('eth_chainId'))
  if (chain !== BigInt(BASE_CHAIN_ID)) throw new Error('not_base')
  const nonce = atNonce != null ? BigInt(atNonce) : quantity(await call('eth_getTransactionCount', [signer.address, 'pending']))
  const est = quantity(await call('eth_estimateGas', [{ from: signer.address, to, data, value: '0x' + BigInt(value).toString(16) }]))
  const gas = est + est / 5n
  const block = await call('eth_getBlockByNumber', ['latest', false])
  const base = quantity(block && block.baseFeePerGas)
  let tip = 10n ** 6n
  try { tip = quantity(await call('eth_maxPriorityFeePerGas')) } catch (_) { /* a fixed small tip on Base */ }
  if (tip < minTip) tip = minTip
  let maxFeePerGas = base * 2n + tip
  if (maxFeePerGas < minFee) maxFeePerGas = minFee
  if (gas * maxFeePerGas > MAX_FEE_WEI_PER_TX) throw new Error('fee_too_high')
  const { raw, hash } = signer.sign({ chainId: BASE_CHAIN_ID, nonce, maxPriorityFeePerGas: tip, maxFeePerGas, gas, to, value: BigInt(value), data })
  if (onSent) { try { onSent({ hash, nonce, maxFeePerGas, tip }) } catch (_) { throw new Error('not_recorded') } }
  // From here the transaction may be out: a node that fails or answers oddly does not mean it was not sent, so the
  // error says `sent_unknown` and carries the hash (outside review, 06.12).
  const unknown = () => { const e = new Error('sent_unknown'); e.hash = hash; e.nonce = nonce; return e }
  let sent
  try { sent = await call('eth_sendRawTransaction', [raw]) } catch (_) { throw unknown() }
  if (String(sent).toLowerCase() !== hash) throw unknown()
  for (let t = 0; t < wait; t += poll) {
    const rc = await call('eth_getTransactionReceipt', [hash]).catch(() => null)
    if (rc && rc.status != null) return { hash, ok: String(rc.status).toLowerCase() === '0x1', block: /^0x[0-9a-f]+$/i.test(String(rc.blockNumber)) ? BigInt(rc.blockNumber) : null }
    await sleep(poll)
  }
  const e = new Error('not_mined'); e.hash = hash; e.nonce = nonce; throw e
}

/** eth_call: the returned hex, or a thrown code. `block`: 'latest', or a block number (a bigint) to read the state at. */
export const ethCall = (call, to, data, from = undefined, block = 'latest') => call('eth_call', [{ ...(from ? { from } : {}), to, data }, typeof block === 'bigint' ? '0x' + block.toString(16) : block])
