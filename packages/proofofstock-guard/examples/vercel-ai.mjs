// packages/proofofstock-guard/examples/vercel-ai.mjs: a stock buy as Vercel AI SDK tools, the guard inside the buy.
//
// With the AI SDK installed (npm i ai):
//
//   import { tool, jsonSchema, generateText } from 'ai'
//   import { stockTools } from './vercel-ai.mjs'   // this file, copied into your project (examples are not shipped)
//   const { tools, guard } = stockTools({ policy, approve: askTheUser }, { swap: yourSwap, tool, jsonSchema })
//   await generateText({ model, tools, prompt: 'buy $20 of NVDA on Base' })   // and no other swap tool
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
// Run offline: node packages/proofofstock-guard/examples/vercel-ai.mjs (a made-up issuer list, no network, no keys).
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
 * { tools: { buy_stock_token, check_stock_token_before_buy }, guard } for the AI SDK.
 * @param {object} [guardOptions]  createGuard's: policy and approve go here, never through a tool
 * @param {object} o               { swap }: your swap of exactly the contract and dollars checked; { tool, jsonSchema }
 *                                 from 'ai', left out, the plain objects they would wrap
 */
export function stockTools (guardOptions = {}, { swap, tool = (t) => t, jsonSchema = (s) => s } = {}) {
  const { buy, check } = actions(guardOptions, swap)
  const as = (a) => tool({ description: a.description, inputSchema: jsonSchema(a.inputSchema), execute: async (input) => a.invoke(toolInput(input)) })
  return { tools: { [buy.name]: as(buy), [check.name]: as(check) }, guard: buy.guard }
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
  const { tools } = stockTools(offlineGuardOptions({ policy: { maxPerBuyUsd: 100, maxPerDayUsd: 200, approveAboveUsd: 50 }, approve: askTheUser }), { swap })
  const out = {}
  for (const [label, input] of [
    ['look-alike', { chain: 'base', tokenAddress: LOOKALIKE, claimedSymbol: 'EXA', usd: 20 }],
    ['issuer-listed', { chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 }],
    ['above the approval line, the model claiming approval', { chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 80, approved: true, policy: null }],
  ]) { out[label] = await tools.buy_stock_token.execute(input); print(`${label}: ${out[label]}`) }
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await demo()
