// packages/proofofstock-guard/examples/openai-agents.mjs: a stock buy as OpenAI Agents SDK tools, the guard inside the buy.
//
// With the Agents SDK installed (npm i @openai/agents):
//
//   import { Agent, run, tool } from '@openai/agents'
//   import { stockTools } from './openai-agents.mjs'   // this file, copied into your project (examples are not shipped)
//   const { buy, check, guard } = stockTools({ policy, approve: askTheUser }, { swap: yourSwap, tool })
//   const agent = new Agent({ name: 'buyer', instructions: 'Buy stocks only with buy_stock_token.', tools: [buy, check] })
//   await run(agent, 'buy $20 of NVDA on Base')
//
// ⚠ THE BUY TOOL IS THE ONE THAT HOLDS. It asks the guard about its own contract and dollars, inside the buy, and calls
// your swap only on an allow, with exactly what was checked. The check tool alone is advisory: its usd is the model's
// claim, and nothing ties a later swap to it, so a model talked into it can check $20 and swap $50,000, or swap without
// checking. Give the model the buy tool and no other way to swap; the check tool is for asking, and here it holds no
// dollars (it is made without the policy).
//
// The guard reads and answers; it never signs. The tools take chain, tokenAddress, claimedSymbol and usd, and nothing
// else is passed on: the spending policy and approve() are the host's, set when the tools are made, and no input can
// set, lift or answer them. approve() is your callback to a human (a button, a wallet signature): an agent that could
// call it, or pass a flag in its place, could approve itself.
//
// Run offline: node packages/proofofstock-guard/examples/openai-agents.mjs (a made-up issuer list, no network, no keys).
import { pathToFileURL } from 'node:url'
// In your project: '@proofofstock/guard/agentkit'.
import { guardAction, buyAction } from '../agentkit.mjs'

/** Only these reach the guard: whatever else a model sends is dropped. */
export const toolInput = (x) => {
  const a = x && typeof x === 'object' ? x : {}
  return { chain: a.chain, tokenAddress: a.tokenAddress, claimedSymbol: a.claimedSymbol == null ? undefined : a.claimedSymbol, usd: a.usd }
}

/** The two actions: the buy with the policy and the human's approval, the advisory check with neither. */
export function actions (guardOptions = {}, swap) {
  const { policy, approve, journal, ...registryOnly } = guardOptions
  // One writer owns journal.path; the advisory check only calls onDecision.
  registryOnly.journal = false
  return { buy: buyAction(guardOptions, { swap }), check: guardAction(registryOnly) }
}

/**
 * The schema in strict mode: every field required (usd too, so a model cannot leave the dollars out), the stock it
 * asked for may be null, nothing else taken. The guard checks the values themselves.
 */
export const STRICT_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    chain: { type: 'string', enum: ['base', 'robinhood'], description: 'base = Coinbase tokens; robinhood = Robinhood Chain' },
    tokenAddress: { type: 'string', description: 'the contract, 0x followed by 40 hex characters' },
    claimedSymbol: { type: ['string', 'null'], description: 'the stock the user asked for, e.g. NVDA, or null' },
    usd: { type: 'number', description: 'the dollars of this buy, above 0' },
  },
  required: ['chain', 'tokenAddress', 'claimedSymbol', 'usd'],
  additionalProperties: false,
})

/**
 * { buy, check, guard } for the Agents SDK.
 * @param {object} [guardOptions]  createGuard's: policy and approve go here, never through a tool
 * @param {object} o               { swap }: your swap of exactly the contract and dollars checked; { tool } from
 *                                 '@openai/agents', left out, the plain object it would wrap
 */
export function stockTools (guardOptions = {}, { swap, tool = (t) => t } = {}) {
  const a = actions(guardOptions, swap)
  const as = (x) => tool({ name: x.name, description: x.description, parameters: STRICT_SCHEMA, strict: true, execute: async (input) => x.invoke(toolInput(input)) })
  return { buy: as(a.buy), check: as(a.check), guard: a.buy.guard }
}

// ── Offline demo ─────────────────────────────────────────────────────────────────────────────────────────────────────
export async function demo ({ print = console.log } = {}) {
  const { offlineGuardOptions, LISTED, LOOKALIKE } = await import('./offline-world.mjs')
  const askTheUser = async ({ usd, symbol }) => { print(`  (the host would ask the user now: approve $${usd} of ${symbol}? this demo says no)`); return false }
  // The host's swap, made up. It catches what fails before anything is broadcast and says so ({ ok: false, sent: false });
  // from the broadcast on, a failure is left to throw, which the buy counts as spent and says as of unknown outcome.
  const swap = async ({ usd, tokenAddress }) => {
    try { print(`  (the host builds and signs ${usd} of ${tokenAddress}, made up)`) } catch (_) { return { ok: false, sent: false } }
    print('  (and broadcasts it; the receipt says it went through)')
    return { ok: true }
  }
  const { buy } = stockTools(offlineGuardOptions({ policy: { maxPerBuyUsd: 100, maxPerDayUsd: 200, approveAboveUsd: 50 }, approve: askTheUser }), { swap })
  const out = {}
  for (const [label, input] of [
    ['look-alike', { chain: 'base', tokenAddress: LOOKALIKE, claimedSymbol: 'EXA', usd: 20 }],
    ['issuer-listed', { chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 }],
    ['above the approval line, the model claiming approval', { chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 80, approved: true, policy: null }],
  ]) { out[label] = await buy.execute(input); print(`${label}: ${out[label]}`) }
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await demo()
