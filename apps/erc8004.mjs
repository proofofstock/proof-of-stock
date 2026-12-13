// apps/erc8004.mjs: our entry in the ERC-8004 Identity Registry on Robinhood Chain (https://eips.ethereum.org/EIPS/eip-8004).
//
// Two things live here. The registration file (apps/agent-registration.json), which the site serves
// at /.well-known/agent-registration.json: the path the spec names for an endpoint domain to prove it is the agent's,
// and the agentURI the on-chain entry points to, so one file does both. And the calldata of register(string agentURI),
// which the owner sends from their own wallet (scripts/erc8004-register-calldata.mjs prints it). Nothing here signs,
// sends or reads a key: the encoding is pure, and the only network read is the operator's own, outside this module.
//
// The registry address is the one the official contracts repository lists for Robinhood Chain Mainnet
// (https://github.com/erc-8004/erc-8004-contracts, README, "Contract Addresses"), the same on every mainnet it lists.
import fs from 'node:fs'
import { keccak_256 } from '@noble/hashes/sha3.js'

export const AGENT_REGISTRATION_PATH = '/.well-known/agent-registration.json'
export const AGENT_REGISTRATION_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1'
export const ROBINHOOD_CHAIN_ID = 4663
export const IDENTITY_REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432'
/** The CAIP-10 style name a registrations entry carries: eip155:<chain id>:<registry>. */
export const AGENT_REGISTRY_ID = `eip155:${ROBINHOOD_CHAIN_ID}:${IDENTITY_REGISTRY}`
export const REGISTER_SIGNATURE = 'register(string)'

/** The file as committed, byte for byte, or null when it is missing (the route then answers 404). */
export const AGENT_REGISTRATION_TEXT = (() => { try { return fs.readFileSync(new URL('./agent-registration.json', import.meta.url), 'utf8') } catch (_) { return null } })()

const hex = (bytes) => Buffer.from(bytes).toString('hex')
const word = (n) => BigInt(n).toString(16).padStart(64, '0')

/** The 4-byte selector of a canonical function signature, as 0x + 8 hex digits. */
export const selectorOf = (signature) => '0x' + hex(keccak_256(new TextEncoder().encode(signature))).slice(0, 8)

/** ABI encoding of one dynamic string argument: offset 0x20, the byte length, then the UTF-8 bytes padded to 32. */
export function encodeStringArg (s) {
  if (typeof s !== 'string') throw new TypeError('the argument must be a string')
  const b = Buffer.from(s, 'utf8')
  const padded = Buffer.concat([b, Buffer.alloc((32 - (b.length % 32)) % 32)])
  return word(32) + word(b.length) + padded.toString('hex')
}

/** Calldata of register(string agentURI): selector, then the one string argument. */
export function registerCalldata (agentURI) {
  if (!/^https:\/\/[^\s]+$/.test(String(agentURI))) throw new Error('agentURI must be an https URL with no spaces')
  return selectorOf(REGISTER_SIGNATURE) + encodeStringArg(agentURI)
}

/** Answer fields the description may name besides tools. */
export const ANSWER_FIELDS = Object.freeze(['valid_until'])

/** What the file must say before it is pointed at, as a list of problems (empty when it is fine). */
export function registrationProblems (j, { origin, toolNames = [] } = {}) {
  const p = []
  if (!j || typeof j !== 'object') return ['not a JSON object']
  if (j.type !== AGENT_REGISTRATION_TYPE) p.push('type is not the registration-v1 type')
  for (const k of ['name', 'description', 'image']) if (typeof j[k] !== 'string' || !j[k]) p.push(`${k} is missing`)
  if (!Array.isArray(j.services) || !j.services.length) p.push('services is missing')
  else if (j.services.some((s) => !s || typeof s.name !== 'string' || typeof s.endpoint !== 'string')) p.push('a service lacks name or endpoint')
  if (typeof j.x402Support !== 'boolean') p.push('x402Support is not a boolean')
  if (typeof j.active !== 'boolean') p.push('active is not a boolean')
  if (!Array.isArray(j.registrations)) p.push('registrations is not an array')
  else if (j.registrations.some((r) => !r || r.agentRegistry !== AGENT_REGISTRY_ID || !Number.isSafeInteger(r.agentId) || r.agentId < 0)) p.push(`a registration is not { agentId: integer, agentRegistry: "${AGENT_REGISTRY_ID}" }`)
  if (origin) {
    const mcp = (j.services || []).find((s) => s && s.name === 'MCP')
    if (!mcp || mcp.endpoint !== origin + '/mcp') p.push(`the MCP service is not ${origin}/mcp`)
    if (j.image && !String(j.image).startsWith(origin + '/')) p.push('the image is not on our own site')
  }
  // Every tool the description names must be one the server offers: an agent will call it by that name. The answer
  // fields it names (ANSWER_FIELDS) are the only other snake_case words allowed.
  const named = String(j.description || '').match(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g) || []
  if (toolNames.length) for (const n of named) if (!toolNames.includes(n) && !ANSWER_FIELDS.includes(n)) p.push(`the description names ${n}, which is not a tool`)
  return p
}
