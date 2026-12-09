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
  'It never trades; facts, not investment advice.'
export const ACTION_INPUT_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    chain: { type: 'string', enum: ['base', 'robinhood'], description: 'base = Coinbase tokens (symbols end in c, e.g. NVDAc); robinhood = Robinhood Chain' },
    tokenAddress: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'the contract about to be bought' },
    claimedSymbol: { type: 'string', description: 'the stock the user asked for, e.g. NVDA' },
  },
  required: ['chain', 'tokenAddress'],
  additionalProperties: false,
})

const ADDRESS = /^0x[0-9a-f]{40}$/

/**
 * The action: input → a short text the model reads, starting with ALLOW or REFUSE.
 * ⚠ "USE INSTEAD" ONLY FOR A CONTRACT THAT PASSED THE GUARD ITSELF (outside audit, 08.12). The model is told it may buy
 * what follows "Use instead", so the action asks the guard about that contract as a buy of its own, and names it only
 * when that buy would be allowed: the same proof as any buy, never the word of the answer that named it.
 */
export function guardAction (guardOptions) {
  const guard = createGuard(guardOptions)
  return {
    name: ACTION_NAME,
    description: ACTION_DESCRIPTION,
    inputSchema: ACTION_INPUT_SCHEMA,
    async invoke (args) {
      const d = await guard.beforeBuy(args || {})
      let instead = ''
      const u = typeof d.use_instead === 'string' ? d.use_instead.toLowerCase() : null
      if (!d.allow && u && ADDRESS.test(u)) {
        const again = await guard.beforeBuy({ chain: args.chain, tokenAddress: u, claimedSymbol: args.claimedSymbol })
        if (again.allow === true && again.decision === 'listed') instead = ` Use instead: ${u}.`
      }
      return `${d.allow ? 'ALLOW' : 'REFUSE'} (${d.decision}): ${d.reason}${instead}`
    },
  }
}
