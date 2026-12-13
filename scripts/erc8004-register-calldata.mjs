// scripts/erc8004-register-calldata.mjs: print what the owner sends, from their own wallet, to register Proof of Stock
// in the ERC-8004 Identity Registry on Robinhood Chain: the contract, the chain, the function and the calldata of
// register(string agentURI) for our registration file's URL.
//
// No network, no key, no write: it only encodes. Before sending, open the agentURI in a browser and check it answers
// the file in this repository (it is live only after a deploy that carries apps/erc8004.mjs).
//
// Run: node scripts/erc8004-register-calldata.mjs [agentURI]
//   agentURI defaults to https://proofofstock.com/.well-known/agent-registration.json
import { isEntryPoint } from './lib/invoked-directly.mjs'
import { AGENT_REGISTRATION_PATH, IDENTITY_REGISTRY, ROBINHOOD_CHAIN_ID, REGISTER_SIGNATURE, selectorOf, registerCalldata } from '../apps/erc8004.mjs'
import { DEFAULT_PUBLIC_ORIGIN } from '../apps/stocks-web.mjs'

export const DEFAULT_AGENT_URI = DEFAULT_PUBLIC_ORIGIN + AGENT_REGISTRATION_PATH

export function registerInstructions (agentURI = DEFAULT_AGENT_URI) {
  return [
    'ERC-8004 Identity Registry: register Proof of Stock (nothing here is signed or sent)',
    '',
    `chain:      Robinhood Chain mainnet, chain id ${ROBINHOOD_CHAIN_ID} (0x${ROBINHOOD_CHAIN_ID.toString(16)})`,
    `to:         ${IDENTITY_REGISTRY}  (IdentityRegistry, an upgradeable proxy)`,
    'value:      0',
    `function:   ${REGISTER_SIGNATURE}  selector ${selectorOf(REGISTER_SIGNATURE)}`,
    `agentURI:   ${agentURI}`,
    '',
    'calldata (paste as the transaction data / hex data):',
    registerCalldata(agentURI),
    '',
    'After it is mined: the Registered(agentId, agentURI, owner) event in the receipt names the agentId. Add',
    `{ "agentId": <that id>, "agentRegistry": "eip155:${ROBINHOOD_CHAIN_ID}:${IDENTITY_REGISTRY}" } to "registrations"`,
    'in apps/agent-registration.json and deploy.',
  ].join('\n')
}

if (isEntryPoint(import.meta.url)) console.log(registerInstructions(process.argv[2] || DEFAULT_AGENT_URI))
