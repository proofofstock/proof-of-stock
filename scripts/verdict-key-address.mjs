#!/usr/bin/env node
// Prints the ADDRESS of the testnet signer key, and nothing else. Run it through systemd, which hands the root-only key
// file over as a credential, never by reading the file in a shell (deployment/SIGNED-VERDICTS.md):
//   sudo systemd-run --pipe --wait --quiet --collect -p User=pos -p WorkingDirectory=/opt/stp/current \
//     -p ImportCredential=pos-testnet-signer /usr/bin/node scripts/verdict-key-address.mjs
// Exit 0 with the address, 1 when there is no credential or it is malformed (the message never quotes the content).
import { loadSignerCredential, keyErrorLine } from '../evm/core/stocks/verdict-key.mjs'

export function addressLine (opts) {
  let key
  try { key = loadSignerCredential(opts) } catch (e) { return { exit: 1, line: keyErrorLine(e) } }
  if (!key) return { exit: 1, line: 'no pos-testnet-signer credential' }
  // Only a well-formed address is printed: what is printed here is what goes into the published key list.
  if (typeof key.address !== 'string' || !/^0x[0-9a-f]{40}$/.test(key.address)) return { exit: 1, line: 'the pos-testnet-signer credential gave no address' }
  return { exit: 0, line: key.address }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const { exit, line } = addressLine({ env: process.env })
  console.log(line)
  process.exit(exit)
}
