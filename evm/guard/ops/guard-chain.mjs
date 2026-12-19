// evm/guard/ops/guard-chain.mjs: the few PosGuard calls the operating jobs make, encoded by hand (no ABI library), and
// a JSON-RPC call with a timeout. Shared by the beat job (beat.mjs), the drills (drill.mjs) and the health check.
//
// TESTNET: the only deployment is Base Sepolia (deployments/base-sepolia.json). Every read names the block it is made
// at; the reconcile before a beat reads at the "safe" head (Spec A §5).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { keccak_256 } from '@noble/hashes/sha3.js'

export const BASE_SEPOLIA = 84532
/** Public Base Sepolia nodes only, two operators: Base's own endpoint (which forwards to the sequencer) and publicnode. */
export const PUBLIC_RPCS = Object.freeze(['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com'])
export const RECORD_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'deployments', 'base-sepolia.json')

const hex = (b) => Buffer.from(b).toString('hex')
export const selector = (sig) => '0x' + hex(keccak_256(Buffer.from(sig))).slice(0, 8)
export const roleId = (name) => '0x' + hex(keccak_256(Buffer.from(name)))
export const HALTER = roleId('HALTER')
export const BEATER = roleId('BEATER')
const word = (v) => BigInt(v).toString(16).padStart(64, '0')
const addrWord = (a) => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(a))) throw new Error('not an address: ' + a)
  return a.slice(2).toLowerCase().padStart(64, '0')
}

export const ISSUERS = Object.freeze({ robinhood: 1, coinbase: 2, dinari: 3 })

/** Calldata for the calls the jobs make. */
export const calldata = Object.freeze({
  global: () => selector('global()'),
  tokenLease: (token) => selector('tokenLease(address)') + addrWord(token),
  issuerLease: (issuer) => selector('issuerLease(uint8)') + word(issuer),
  hasRole: (role, account) => selector('hasRole(bytes32,address)') + role.slice(2).padStart(64, '0') + addrWord(account),
  beat: () => selector('beat()'),
  check: (token, maxAge) => selector('check(address,uint32)') + addrWord(token) + word(maxAge),
  halt: (tokens, reason, duration) => selector('halt(address[],uint16,uint32)') + word(96) + word(reason) + word(duration) + word(tokens.length) + tokens.map(addrWord).join(''),
  haltIssuer: (issuer, reason, duration) => selector('haltIssuer(uint8,uint16,uint32)') + word(issuer) + word(reason) + word(duration),
  haltAll: (reason, duration) => selector('haltAll(uint16,uint32)') + word(reason) + word(duration),
  proposeRole: (role, account) => selector('proposeRole(bytes32,address)') + role.slice(2).padStart(64, '0') + addrWord(account),
  executeRole: (role, account) => selector('executeRole(bytes32,address)') + role.slice(2).padStart(64, '0') + addrWord(account),
  revokeRole: (role, account) => selector('revokeRole(bytes32,address)') + role.slice(2).padStart(64, '0') + addrWord(account),
  roleEta: (role, account) => selector('roleEta(bytes32,address)') + role.slice(2).padStart(64, '0') + addrWord(account),
})

/** The 32-byte words of a reply, as BigInts; null for anything that is not whole words. */
export function words (reply) {
  if (typeof reply !== 'string' || !/^0x([0-9a-fA-F]{64})+$/.test(reply)) return null
  const out = []
  for (let i = 2; i < reply.length; i += 64) out.push(BigInt('0x' + reply.slice(i, i + 64)))
  return out
}

export function decodeGlobal (reply) {
  const w = words(reply)
  if (!w || w.length !== 3) throw new Error('global(): not three words')
  return { lastBeat: Number(w[0]), allUntil: Number(w[1]), allReason: Number(w[2]) }
}
export function decodeLease (reply) {
  const w = words(reply)
  if (!w || w.length !== 2) throw new Error('lease: not two words')
  return { until: Number(w[0]), reason: Number(w[1]) }
}
export function decodeBool (reply) {
  const w = words(reply)
  if (!w || w.length !== 1 || w[0] > 1n) throw new Error('not a bool')
  return w[0] === 1n
}
export function decodeCheck (reply) {
  const w = words(reply)
  if (!w || w.length !== 4) throw new Error('check(): not four words')
  return { ok: w[0] === 1n, flags: Number(w[1]), haltReason: Number(w[2]), haltedUntil: Number(w[3]) }
}

/** One JSON-RPC call. The URL is never printed: an error names its host only. */
export async function rpc (url, method, params = [], { fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
  let r
  try {
    r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) { throw new Error(`${hostOf(url)}: ${method} failed (${e && e.name || 'error'})`) }
  if (!r.ok) throw new Error(`${hostOf(url)}: ${method} answered HTTP ${r.status}`)
  const j = await r.json()
  if (j.error) throw new Error(`${hostOf(url)}: ${method}: ${String(j.error.message || j.error.code).slice(0, 120)}`)
  return j.result
}
export const hostOf = (url) => { try { return new URL(url).host } catch (_) { return 'rpc' } }
export const ethCall = (url, to, data, block = 'latest', opts = {}) => rpc(url, 'eth_call', [{ to, data, ...(opts.from ? { from: opts.from } : {}) }, block], opts)

/** The deployment record, or null when this network has none. */
/**
 * Nothing is sent to a guard a redeploy replaces (GUARD-OPS §2): the record of the guard before the fixes of 18.12
 * (pre_audit) and a superseded record are read, never written to. Throws for such a record; returns it otherwise.
 */
export function refuseOldGuard (rec) {
  if (rec && (rec.pre_audit === true || rec.superseded)) {
    throw new Error('the record is the previous guard (pre_audit or superseded): nothing is sent to it; redeploy first (GUARD-OPS §2)')
  }
  return rec
}

export function readRecord (file = RECORD_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { if (e && e.code === 'ENOENT') return null; throw e }
}
