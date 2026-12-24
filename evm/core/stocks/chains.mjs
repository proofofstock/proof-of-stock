// @ts-check
// evm/core/stocks/chains.mjs: the chains this service answers for, and what each of them can do.
//
// Before this module every subsystem kept its own ['base', 'robinhood']: the MCP and OpenAPI chain enums, the wallet
// scan, receipts, the agent exam, the digest, the canaries. A new chain would have had to be added in each of them, and
// one that is missed is a chain that half exists. Now each place asks for the chains that have the CAPABILITY it needs
// (chainsFor). A chain that cannot do something yet is simply absent from that list: the enum refuses it, the route
// answers as for any unknown chain, and nothing has to remember to say "not here".
//
// A capability is a promise of the whole path behind it, not of one function:
//   verify            the issuer's list is read and /verify, verify_stock_tokens, find and badges answer for the chain
//   passport          get_stock_passport and the token page
//   impostors         the look-alike list, /impostors, /denylist.json and the digest
//   peg               the price recorder: pools against the issuer's reference, the premium, the daily series, signals
//   simulate          simulate_buy (quote, sell-back, dry run)
//   check_before_buy  the policy answer
//   signed            signed verdicts, receipts and EAS attestations (EVM addresses inside EIP-712 and EAS schemas)
//   wallet_scan       the holdings scan of a wallet
//   tokenlist         /tokenlist.json (the Uniswap token list format: EVM checksummed addresses only)
//
// Order is meaningful: it is the order the chains are shown, scanned and swept in (pool-sweep's unit, the wallet scan,
// the exam's lists). Base first, then Robinhood Chain, as before this module.
//
// A chain also says whether a sequencer stands between it and its prices (`sequencer`): an L2 whose sequencer is down
// or just back serves stale pool prices, so every price comparison on it is refused (sequencer_not_up) until the
// sequencer is read as up. The field is required in every entry and not derived from anything: a new chain says it
// explicitly, and a chain that has a sequencer with no reader for it is "not read", never up.
//
// Static copies that cannot import this module (the browser scripts under apps/stocks-web/, the published npm packages,
// the JSON schemas) keep their own literal lists; apps/chains-consistency.test.mjs holds each of them equal to the list
// here, so they cannot drift silently.

/** @typedef {'verify'|'passport'|'impostors'|'peg'|'simulate'|'check_before_buy'|'signed'|'wallet_scan'|'tokenlist'} Capability */
/** @typedef {'evm'} AddressKind */
/** @typedef {{ readonly address_kind: AddressKind, readonly sequencer: boolean, readonly capabilities: readonly Capability[] }} ChainEntry */

/** @type {readonly Capability[]} */
export const CAPABILITIES = Object.freeze(['verify', 'passport', 'impostors', 'peg', 'simulate', 'check_before_buy', 'signed', 'wallet_scan', 'tokenlist'])

/** @type {readonly Capability[]} */
const ALL = Object.freeze([...CAPABILITIES])

// No prototype: a chain named "constructor" or "__proto__" must not find an inherited member.
/** @type {Readonly<Record<string, ChainEntry>>} */
const CHAIN_TABLE = Object.freeze(Object.assign(Object.create(null), {
  // Base: an OP Stack L2 with Chainlink's sequencer uptime feed (read by evm/core/stocks/chainlink.mjs).
  base: Object.freeze({ address_kind: 'evm', sequencer: true, capabilities: ALL }),
  // Robinhood Chain: no sequencer feed is read and none gates its comparisons, as before this module.
  robinhood: Object.freeze({ address_kind: 'evm', sequencer: false, capabilities: ALL }),
}))

/** Every chain served, in display order. @type {readonly string[]} */
export const CHAIN_IDS = Object.freeze(Object.keys(CHAIN_TABLE))

/**
 * @param {unknown} chain
 * @returns {chain is string}
 */
export const isChain = (chain) => typeof chain === 'string' && Object.prototype.hasOwnProperty.call(CHAIN_TABLE, chain)

/**
 * True when the chain is served and has the capability. An unknown capability is a programming error, never false.
 * @param {unknown} chain
 * @param {string} capability
 * @returns {boolean}
 */
export function hasCapability (chain, capability) {
  if (!isCapability(capability)) throw new Error(`unknown chain capability ${capability}`)
  return isChain(chain) && CHAIN_TABLE[chain].capabilities.includes(capability)
}

/**
 * @param {string} c
 * @returns {c is Capability}
 */
function isCapability (c) { return /** @type {readonly string[]} */ (CAPABILITIES).includes(c) }

/** @type {Map<string, readonly string[]>} */
const byCap = new Map(CAPABILITIES.map((c) => [c, Object.freeze(CHAIN_IDS.filter((id) => CHAIN_TABLE[id].capabilities.includes(c)))]))
/**
 * The chains that have the capability, in display order; a frozen array, the same object on every call.
 * @param {string} capability
 * @returns {readonly string[]}
 */
export function chainsFor (capability) {
  const out = byCap.get(capability)
  if (!out) throw new Error(`unknown chain capability ${capability}`)
  return out
}

/**
 * How the chain writes an address: 'evm' (0x + 40 hex). null for a chain not served.
 * @param {unknown} chain
 * @returns {AddressKind | null}
 */
export const addressKindOf = (chain) => (isChain(chain) ? CHAIN_TABLE[chain].address_kind : null)

/**
 * A regex alternation of the chains with the capability, for patterns that name a chain: '(?:base|robinhood)'.
 * @param {string} capability
 * @returns {string}
 */
export const chainAlternation = (capability) => `(?:${chainsFor(capability).join('|')})`


/**
 * True when the chain's price comparisons wait on its sequencer being read as up. false for a chain not served.
 * @param {unknown} chain
 * @returns {boolean}
 */
export const hasSequencer = (chain) => isChain(chain) && CHAIN_TABLE[chain].sequencer === true

/**
 * The chains with the capability in words, for hints and usage lines: 'base or robinhood' (three: 'a, b or c').
 * @param {string} capability
 * @param {string} [last] the word before the last chain
 * @returns {string}
 */
export function chainWords (capability, last = 'or') {
  const c = chainsFor(capability)
  return c.length < 2 ? c.join('') : `${c.slice(0, -1).join(', ')} ${last} ${c[c.length - 1]}`
}
