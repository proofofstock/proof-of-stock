// @proofofstock/guard/agentkit: the guard as an action an AgentKit agent can call before a swap.
//
// This file does not import AgentKit: it exports the action's name, description, a JSON schema of its input and the
// function, so it drops into `customActionProvider` with whatever schema library the agent uses (AgentKit's examples
// use zod; see README). Keeping AgentKit out of the dependencies keeps the guard installable anywhere.

import { createGuard } from './index.mjs'

export const ACTION_NAME = 'check_stock_token_before_buy'
export const ACTION_DESCRIPTION = 'Call this BEFORE buying any token that claims to be a tokenized stock (NVDA, TSLA, AAPL, ...) on Base or Robinhood Chain. ' +
  'It checks the exact contract against the issuer\'s own registry (Coinbase on Base, Robinhood on Robinhood Chain). ' +
  'Only buy when it returns allow=true. If it says "Use instead", that contract has itself been checked against the issuer list just now: it may be bought instead of the one you were given. ' +
  'A refusal in brackets such as [max_gap: reference_frozen] is the owner\'s spending policy: do not retry around it. ' +
  'It never trades; facts, not investment advice.'
export const ACTION_INPUT_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    chain: { type: 'string', enum: ['base', 'robinhood'], description: 'base = Coinbase tokens (symbols end in c, e.g. NVDAc); robinhood = Robinhood Chain' },
    tokenAddress: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'the contract about to be bought' },
    claimedSymbol: { type: 'string', description: 'the stock the user asked for, e.g. NVDA' },
    usd: { type: 'number', exclusiveMinimum: 0, description: 'the dollars about to be spent on this buy; required when the guard has a spending policy' },
  },
  required: ['chain', 'tokenAddress'],
  additionalProperties: false,
})

const ADDRESS = /^0x[0-9a-f]{40}$/
/** The decisions the guard gives (index.mjs); any other is read as unknown. */
const DECISIONS = new Set(['listed', 'impostor', 'not_listed', 'wrong_stock', 'unknown', 'paused', 'policy', 'invalid_input'])
/** A reason as one plain line for the model: no control or direction characters, at most 400 characters. */
const plainLine = (x) => String(x == null ? '' : x).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400)

/**
 * The action: input → a short text the model reads, starting with ALLOW or REFUSE.
 * ⚠ "USE INSTEAD" ONLY FOR A CONTRACT THAT PASSED THE GUARD ITSELF (outside audit, 08.12). The model is told it may buy
 * what follows "Use instead", so the action asks the guard about that contract as a buy of its own, and names it only
 * when that buy would be allowed: the same proof as any buy, never the word of the answer that named it.
 */
export function guardAction (guardOptions) {
  const guard = createGuard(guardOptions)
  // Outside review 12.12 (M2): with a spending policy the dollars are part of the question. The action's schema then
  // requires them, so a model cannot leave them out, and the "Use instead" probe asks about the same dollars.
  const inputSchema = guard.policy
    ? Object.freeze({ ...ACTION_INPUT_SCHEMA, required: Object.freeze([...ACTION_INPUT_SCHEMA.required, 'usd']) })
    : ACTION_INPUT_SCHEMA
  return {
    name: ACTION_NAME,
    description: ACTION_DESCRIPTION,
    inputSchema,
    /** the guard behind the action: call guard.recordBuy({ usd, hold }) after the swap, or guard.releaseBuy(hold) when there is none */
    guard,
    async invoke (args) {
      const a = args || {}
      const d = await guard.beforeBuy(a)
      let instead = ''
      const u = typeof d.use_instead === 'string' ? d.use_instead.toLowerCase() : null
      if (!d.allow && u && ADDRESS.test(u)) {
        const again = await guard.beforeBuy({ chain: a.chain, tokenAddress: u, claimedSymbol: a.claimedSymbol, usd: a.usd })
        // Only a suggestion: a buy of it is asked again, and holds its own dollars then.
        guard.releaseBuy(again)
        if (again.allow === true && again.decision === 'listed') instead = ` Use instead: ${u}.`
      }
      // The model reads this text (outside review, 12.12): ALLOW only for a decision the guard gives and allows, the
      // decision as a known code (an unknown one is allowed only when failOpen was set here), the reason as one plain line.
      const decision = typeof d.decision === 'string' && DECISIONS.has(d.decision) ? d.decision : 'unknown'
      const allow = d.allow === true && decision !== 'invalid_input' && (decision !== 'unknown' || (guardOptions && guardOptions.failOpen === true))
      // A buy the guard allowed but this text does not: its hold on the day's dollars is given back.
      if (d.allow && !allow) guard.releaseBuy(d)
      const held = allow && d.hold_id ? ` Holds $${a.usd} of the day as ${plainLine(d.hold_id)} until recorded or released (24 h at most).` : ''
      // The gap limit is the host's policy, never an input: a model that could set it could lift it.
      const gap = allow && d.gap && typeof d.gap.premium === 'number' ? ` Gap to the issuer's price: ${Math.round(d.gap.premium * 10000) / 100}% (limit ${d.gap.limit_pct}%).` : ''
      const rule = !allow && d.policy_rule ? ` [${plainLine(d.policy_rule)}${d.gap_reason ? ': ' + plainLine(d.gap_reason) : ''}]` : ''
      return `${allow ? 'ALLOW' : 'REFUSE'} (${decision})${rule}: ${plainLine(d.reason)}${held}${gap}${instead}`
    },
  }
}
