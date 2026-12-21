// apps/eas-signer.mjs: the site's EAS attestation signer (evm/core/stocks/eas-attestation.mjs), on or off.
//
// OFF BY DEFAULT. It is on only when the host sets STP_EAS_ATTEST to a network the module makes attestations for (today
// only base-sepolia, a testnet: owner, 17.12) AND hands the unit the shared testnet key through systemd
// ImportCredential=pos-testnet-signer (deployment/SIGNED-VERDICTS.md, deployment/EAS-ATTESTATIONS.md). With it off, /verify?receipt=1 answers byte for byte as before.
//
// ⚠ THE KEY. It is read from $CREDENTIALS_DIRECTORY/pos-testnet-signer, a file systemd copies (through the
// /etc/credstore link into /etc/pos) as root before the sandbox exists; it is never an environment value, never an argument, never logged and never returned.
// It is the one testnet signing key, shared with the signed verdicts (another EIP-712 domain, so neither can be read
// as the other), and it is held by the shared core's holdKey: only its address and signatures leave.
// Every message this file writes or returns is one of the closed strings below, so no error text from a parser can
// carry a byte of it out. It is refused unless its address is the one published in EAS_ATTESTERS: a key a reader
// cannot check against is never used, and a wrong file on the host turns signing off rather than signing with it.
import fs from 'node:fs'
import path from 'node:path'
import { attestReceipt, EAS_NETWORKS, EAS_ATTESTERS } from '../evm/core/stocks/eas-attestation.mjs'
import { checksumAddress } from '../evm/core/stocks/evm-tx.mjs'
import { holdKey, SIGNER_CREDENTIAL } from '../evm/core/stocks/verdict-key.mjs'

export const EAS_KEY_CREDENTIAL = SIGNER_CREDENTIAL
// A cap on signatures across all callers (the TZ's SIGN_PER_MIN, design value). Past it, a receipt goes out unsigned
// and says so; nothing else about the answer changes.
export const SIGN_PER_MIN = 120
// Each caller's share of it, so one caller asking again and again cannot leave everyone else unsigned. The caller is the
// site's own client key, held in memory for the minute only, never written or logged.
export const SIGN_PER_CALLER_PER_MIN = 10

/** Why signing is off, from a closed list. */
export const OFF_REASONS = Object.freeze(['not_asked', 'unknown_network', 'no_key', 'bad_key', 'key_not_published'])

/**
 * The signer the host asked for, or why there is none. `log` gets one line at start, with the network and the public
 * address only.
 * @returns {{ on: true, network: string, attester: string, attest: (receipt: object, now: number) => ({ attestation: object } | { refused: string }) } | { on: false, reason: string }}
 */
export function loadEasSigner ({ env = process.env, readFile = (p) => fs.readFileSync(p, 'utf8'), log = () => {}, attesters = EAS_ATTESTERS } = {}) {
  const off = (reason) => { if (reason !== 'not_asked') log(`[eas] attestations off: ${reason}`); return { on: false, reason } }
  const network = env.STP_EAS_ATTEST
  if (!network) return off('not_asked')
  if (!Object.hasOwn(EAS_NETWORKS, network)) return off('unknown_network')
  if (!env.CREDENTIALS_DIRECTORY) return off('no_key')
  let text
  try { text = String(readFile(path.join(env.CREDENTIALS_DIRECTORY, EAS_KEY_CREDENTIAL))).trim().replace(/^0x/i, '') } catch (_) { return off('no_key') }
  if (!/^[0-9a-f]{64}$/i.test(text)) return off('bad_key')
  let held
  const bytes = Buffer.from(text, 'hex')
  try { held = holdKey(bytes) } catch (_) { return off('bad_key') } finally { bytes.fill(0) }
  const attester = checksumAddress(held.address)
  if (!attesters.some((k) => k.network === network && k.status === 'active' && k.address.toLowerCase() === attester.toLowerCase())) return off('key_not_published')
  log(`[eas] attestations on: ${network}, attester ${attester}`)
  return createEasSigner({ signer: held, network, attester, attesters })
}

/** The signer itself, over a held key already checked. Exported for tests, which pass a test-only key and key list. */
export function createEasSigner ({ signer, network, attester, attesters = EAS_ATTESTERS, perMin = SIGN_PER_MIN, perCaller = SIGN_PER_CALLER_PER_MIN }) {
  let minute = -1, used = 0
  let byCaller = new Map()
  return Object.freeze({
    on: true,
    network,
    attester,
    attest (receipt, now = Date.now(), caller = '') {
      const m = Math.floor(now / 60_000)
      if (m !== minute) { minute = m; used = 0; byCaller = new Map() }
      const who = String(caller)
      if (used >= perMin) return { refused: 'busy' }
      if ((byCaller.get(who) || 0) >= perCaller) return { refused: 'busy' }
      try {
        const attestation = attestReceipt({ receipt, signer, network, attesters })
        used++
        byCaller.set(who, (byCaller.get(who) || 0) + 1)
        return { attestation }
      } catch (e) {
        // Only the closed reason leaves: never the error's text.
        return { refused: e && typeof e.reason === 'string' ? e.reason : 'error' }
      }
    },
  })
}

/**
 * The receipt with its attestation, and the one field the answer gains beside it. Off: the receipt untouched and no
 * new field at all, so an answer is byte for byte what it was before this existed.
 */
export function withAttestation (signer, receipt, now, caller = '', { coverage = null } = {}) {
  if (!signer || !signer.on || !receipt) return { receipt, extra: {} }
  // The answer's own coverage_verdict (evm/core/stocks/coverage.mjs), the field /verify, check_before_buy and the signed
  // verdicts already decide by: 'definite' only when the lists the answer rests on were read fresh, and, for anything
  // but listed, when no other issuer's list on the chain went unread. The receipt does not carry it, so it is decided
  // here, and anything but 'definite' (a missing field included) goes out unsigned.
  if (coverage !== 'definite') return { receipt, extra: { attestation_status: 'refused', attestation_refused: 'coverage_not_definite' } }
  const r = signer.attest(receipt, now, caller)
  if (r.attestation) return { receipt: { ...receipt, attestation: r.attestation }, extra: { attestation_status: 'signed' } }
  return { receipt, extra: { attestation_status: 'refused', attestation_refused: r.refused } }
}
