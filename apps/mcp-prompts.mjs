// apps/mcp-prompts.mjs: the MCP prompts the HTTP server offers (prompts/list, prompts/get). One for now, safe_buy: the
// walk an agent takes before a purchase of a tokenized stock, check_before_buy and then what to do with its decision
// (owner, 15.12). A client shows a prompt as a ready command, so a person can start the flow without knowing our tools.
//
// ⚠ THE ARGUMENTS ARE THE CALLER'S TEXT, and the prompt's text is ours: an argument enters it only after it has the
//   form it must have (a chain we serve, an address or a ticker, a dollar amount), otherwise the request is refused and
//   nothing of it is said back. The words around it never change.

import { USD_MIN, USD_MAX } from '../evm/core/stocks/simulate.mjs'
// The codes and actions are the answer's own, from the closed list: a renamed code renames the prompt too (review of #539, r2).
import { buyCodeOf, ACTION_OF } from '../evm/core/stocks/answer-codes.mjs'

import { chainsFor } from '../evm/core/stocks/chains.mjs'

// safe_buy walks one check_before_buy call, so it takes that capability's chains; the names are one per chain
// (apps/chains-consistency.test.mjs holds the keys equal to chainsFor('check_before_buy')).
const CHAIN_NAME = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
const TOKEN = /^(0x[0-9a-fA-F]{40}|[A-Za-z0-9.-]{1,16})$/
const USD = /^\d{1,7}(\.\d{1,2})?$/

export const SAFE_BUY = Object.freeze({
  name: 'safe_buy',
  title: 'Check a tokenized stock purchase before buying',
  description: 'Walks you through one check_before_buy call for a planned purchase (chain, ticker or contract address, dollar amount) and says what to do with each decision: ALLOW, DENY, UNKNOWN or a refused ticker.',
  arguments: Object.freeze([
    Object.freeze({ name: 'chain', description: 'base (Coinbase\'s list, USDC) or robinhood (Robinhood Chain, USDG)', required: true }),
    Object.freeze({ name: 'token', description: 'the token\'s contract address, or a ticker (TSLA, TSLAc) that matches exactly one issuer-listed token on that chain', required: true }),
    Object.freeze({ name: 'usd', description: `the amount to spend in the chain's dollar stable, ${USD_MIN} to ${USD_MAX}`, required: true }),
  ]),
})
export const PROMPTS = Object.freeze([SAFE_BUY])

/**
 * prompts/get: { result } or { error: { code, message } } (JSON-RPC -32602 for anything not in its form). Arguments come
 * as strings (MCP); a number for usd is taken too.
 */
export function getPrompt (params) {
  const p = params && typeof params === 'object' && !Array.isArray(params) ? params : null
  if (!p || typeof p.name !== 'string') return { error: { code: -32602, message: 'params must be an object with a prompt name' } }
  if (p.name !== SAFE_BUY.name) return { error: { code: -32602, message: /^[A-Za-z0-9_.-]{1,60}$/.test(p.name) ? `unknown prompt: ${p.name}` : 'unknown prompt' } }
  const a = p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments) ? p.arguments : {}
  const chain = a.chain
  if (typeof chain !== 'string' || !chainsFor('check_before_buy').includes(chain) || !Object.hasOwn(CHAIN_NAME, chain)) return { error: { code: -32602, message: `invalid arguments for safe_buy: chain must be one of ${chainsFor('check_before_buy').join(', ')}` } }
  if (typeof a.token !== 'string' || !TOKEN.test(a.token)) return { error: { code: -32602, message: 'invalid arguments for safe_buy: token must be a contract address (0x and 40 hex digits) or a ticker (1 to 16 letters, digits, dots or dashes)' } }
  const usdText = typeof a.usd === 'number' ? String(a.usd) : a.usd
  const usd = typeof usdText === 'string' && USD.test(usdText.trim()) ? Number(usdText.trim()) : NaN
  if (!Number.isFinite(usd) || usd < USD_MIN || usd > USD_MAX) return { error: { code: -32602, message: `invalid arguments for safe_buy: usd must be a number from ${USD_MIN} to ${USD_MAX}, at most 2 decimals` } }
  const token = a.token
  const call = JSON.stringify({ chain, token, usd })
  const text = [
    `Before buying $${usd} of ${token} on ${CHAIN_NAME[chain]}, check the purchase with the Proof of Stock MCP server, then act only on its decision.`,
    `1. Call the tool check_before_buy with ${call}. To have the swap dry-run for your wallet, add "wallet" with your PUBLIC address; never pass a private key.`,
    '2. Act on the answer\'s decision:',
    `- ALLOW (code ${buyCodeOf('allow')}, action ${ACTION_OF[buyCodeOf('allow')]}): you may buy that exact contract, the answer's token (also token_address when you asked by ticker), for that amount until valid_until, and not after. If you asked by ticker, buy token_address and no other contract, even one you already hold under that ticker.`,
    '- Right before signing, check the code is still the one checked. code_fingerprint is keccak256 of the token\'s runtime code; for a proxy it also names the slot that points to the implementation (code_fingerprint.slot), the implementation and keccak256 of that code. On your own node read eth_getCode(token), and for a proxy eth_getStorageAt(token, code_fingerprint.slot) and eth_getCode(implementation); keccak256 each code and compare with the answer\'s. If anything differs, or code_fingerprint is null, call check_before_buy again; if the new answer is not ALLOW, or its code_fingerprint still differs from your node\'s or is still null, do not buy. code_fingerprint_note, when present, says the same for this answer.',
    `- DENY (code ${buyCodeOf('deny')}, action ${ACTION_OF[buyCodeOf('deny')]}): do not buy. The failed rules say why.`,
    `- UNKNOWN (code ${buyCodeOf('unknown')}, action ${ACTION_OF[buyCodeOf('unknown')]}): do not buy now. The unchecked rules say what could not be read; ask again after the seconds the answer's next gives (after_s), not sooner.`,
    `- UNKNOWN (code buy_unverified, action ${ACTION_OF.buy_unverified}): do not buy, and do not ask the same again on your own: waiting alone never clears it. One rule only a human clears is enough for this code, even while other rules wait for time. Put the answer's human_question to the user word for word: it says what could not be checked and why, and what they can decide or give (a rule only they can decide on, or their public wallet address missing from the call). Send policy.strict false only when they reply "weaker check". "stop" is no buy. A plain yes is neither: put the choice to them again. If next also gives ask_again_later, other rules need that wait (after_s) as well, whatever the user says.`,
    '- An error with code bad_arguments and candidates (a ticker that matched several tokens or none exactly): nothing was checked. Pick the address you mean from candidates and call check_before_buy again with it. With no candidates, call find_stock_token with the company name for the address, then check_before_buy with it.',
    '- Anything else, or no answer (another error, a rate limit, a server error, a timeout): nothing was checked. Do not buy. Tell the user the purchase could not be checked.',
    '3. Tell the user the answer\'s first sentence as it is. ALLOW is the policy\'s word under the limits used, not advice.',
  ].join('\n')
  return { result: { description: SAFE_BUY.description, messages: [{ role: 'user', content: { type: 'text', text } }] } }
}
