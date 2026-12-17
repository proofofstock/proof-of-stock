// evm/core/stocks/verdict-key.mjs: the testnet signing key, held so nothing but a signature ever leaves it.
//
// One testnet key signs both the verdict statements (apps/signed-verdicts.mjs) and the EAS offchain attestations of
// receipts (another EIP-712 domain, so neither can be read as the other). It reaches the process as a systemd
// credential: a root-only file under /etc/pos, linked from /etc/credstore, that a drop-in hands to stp-web with
// ImportCredential=, which systemd copies into $CREDENTIALS_DIRECTORY/pos-testnet-signer for this process alone
// (deployment/SIGNED-VERDICTS.md). Never in the environment, never sourced by a shell, never on a command line, never in
// git. A missing file means no credential (null here, signing off), never a failed start.
//
// ⚠ THE KEY NEVER LEAVES THIS CLOSURE. loadSignerCredential reads the file once and returns an object that holds the
//   bytes only in a closure: { address, sign(digest) }. Its JSON, its inspect form and its string form are the address
//   alone. An error about a bad key never quotes the file's content.
//
// It is the testnet signer and nothing else: never the anchor key, the settlement key or a wallet. It holds no funds;
// the EIP-712 prefix (0x19 0x01) makes what it signs useless as a transaction.
import { signDigest } from './eip712.mjs'
import { addressOfKey } from './evm-tx.mjs'
import fs from 'node:fs'
import path from 'node:path'

/** The credential's name, as ImportCredential= takes it (the file /etc/credstore/<name>). */
export const SIGNER_CREDENTIAL = 'pos-testnet-signer'

/** A held key: the address, and a sign function over 32-byte digests. */
export function holdKey (bytes) {
  // Bytes only, and copied: a string would be read as UTF-8 (a different, valid key), and a view over the caller's
  // buffer would leave the caller a writable alias of the key.
  if (!(bytes instanceof Uint8Array)) throw new Error('the verdict key must be given as bytes')
  const sk = Buffer.alloc(bytes.length)
  sk.set(bytes)
  if (sk.length !== 32) throw new Error('the verdict key must be 32 bytes')
  let address
  try { address = addressOfKey(sk) } catch (_) { throw new Error('the verdict key is not a valid secp256k1 key') }
  const shown = { address }
  const held = {
    address,
    sign: (digest) => signDigest(digest, sk),
    toJSON: () => shown,
    toString: () => `verdict key ${address}`,
    [Symbol.for('nodejs.util.inspect.custom')]: () => `VerdictKey(${address})`,
  }
  return Object.freeze(held)
}

/** The only messages loadSignerCredential and holdKey throw: fixed, never a part of the file. */
const KEY_ERRORS = [/^the [a-z0-9-]+ credential could not be read$/, /^the [a-z0-9-]+ credential is not 64 hex digits$/, /^the verdict key must be (32 bytes|given as bytes)$/, /^the verdict key is not a valid secp256k1 key$/]
/**
 * A loading error as a line safe to log or print: its own message when it is one of the fixed ones above, else a fixed
 * line. Whatever a future change or a library puts into a message, no part of the key file reaches a log this way.
 */
export const keyErrorLine = (e, name = SIGNER_CREDENTIAL) => {
  const m = e && typeof e.message === 'string' ? e.message : ''
  return KEY_ERRORS.some((re) => re.test(m)) ? m : `the ${name} credential could not be loaded`
}

/**
 * The key from $CREDENTIALS_DIRECTORY/<name>, or null when the process has no such credential. The file holds 64 hex
 * digits, with or without 0x, and nothing else but surrounding whitespace. Throws (with no part of the content in the
 * message) when it is there but is not a valid key.
 */
export function loadSignerCredential ({ env = process.env, name = SIGNER_CREDENTIAL, readFile = (p) => fs.readFileSync(p, 'utf8') } = {}) {
  const dir = env.CREDENTIALS_DIRECTORY
  if (!dir) return null
  let text
  try { text = String(readFile(path.join(dir, name))) } catch (e) { if (e && e.code === 'ENOENT') return null; throw new Error(`the ${name} credential could not be read`) }
  const s = text.trim().replace(/^0x/i, '')
  text = null
  if (!/^[0-9a-fA-F]{64}$/.test(s)) throw new Error(`the ${name} credential is not 64 hex digits`)
  const b = Buffer.from(s, 'hex')
  try { return holdKey(b) } finally { b.fill(0) }
}
