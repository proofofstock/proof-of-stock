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
 * What the model may be told of a decision (outside review, 12.12): ALLOW only for a decision the guard gives and
 * allows, the decision as a known code (an unknown one is allowed only when failOpen was set by the host), a policy rule
 * as one plain line. A buy the guard allowed but this does not: its hold on the day's dollars is given back.
 */
function said (d, guardOptions, guard) {
  const decision = typeof d.decision === 'string' && DECISIONS.has(d.decision) ? d.decision : 'unknown'
  const allow = d.allow === true && decision !== 'invalid_input' && (decision !== 'unknown' || (guardOptions && guardOptions.failOpen === true))
  if (d.allow && !allow) guard.releaseBuy(d)
  const rule = !allow && d.policy_rule ? ` [${plainLine(d.policy_rule)}${d.gap_reason ? ': ' + plainLine(d.gap_reason) : ''}]` : ''
  return { decision, allow, rule }
}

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
      const { decision, allow, rule } = said(d, guardOptions, guard)
      const held = allow && d.hold_id ? ` Holds $${a.usd} of the day as ${plainLine(d.hold_id)} until recorded or released (24 h at most).` : ''
      // The gap limit is the host's policy, never an input: a model that could set it could lift it.
      const gap = allow && d.gap && typeof d.gap.premium === 'number' ? ` Gap to the issuer's price: ${Math.round(d.gap.premium * 10000) / 100}% (limit ${d.gap.limit_pct}%).` : ''
      return `${allow ? 'ALLOW' : 'REFUSE'} (${decision})${rule}: ${plainLine(d.reason)}${held}${gap}${instead}`
    },
  }
}

// ── The buy itself, checked inside (0.6.7) ────────────────────────────────────────────────────────────────────────────
// ⚠ A CHECK TOOL ON ITS OWN IS ADVISORY (outside review, 12.12). Its `usd` is the model's word, and nothing ties the swap
// that follows to what was checked: a model talked into it can check $20 and swap $50,000, check one contract and swap
// another, or swap without checking at all. buyAction closes that: the guard is asked inside the buy, about this
// buy's own contract and dollars, and the host's swap is called only on an allow, with exactly those. Give a model this
// action and no other way to swap.
export const BUY_ACTION_NAME = 'buy_stock_token'
export const BUY_ACTION_DESCRIPTION = 'Buy a tokenized stock (NVDA, TSLA, ...) on Base or Robinhood Chain for a dollar amount. ' +
  'This exact contract and these dollars are checked against the issuer\'s own registry and the owner\'s spending policy first, inside this action: ' +
  'the swap is made only when they pass, for exactly what was checked. A REFUSE is final for that buy: do not retry around it. ' +
  'OUTCOME UNKNOWN means the swap may have been sent: never retry it; tell the user to check the wallet. ' +
  'It moves money only through the owner\'s own swap; facts, not investment advice.'
export const BUY_INPUT_SCHEMA = Object.freeze({ ...ACTION_INPUT_SCHEMA, required: Object.freeze(['chain', 'tokenAddress', 'usd']) })
const usdOk = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1e9

/**
 * The buy as an action: the guard asked about this buy, then the host's swap of exactly that.
 * @param {object} [guardOptions]  createGuard's: policy and approve are the host's, never an input
 * @param {object} o
 * @param {function} o.swap        the host's own swap of exactly that contract for exactly those dollars:
 *                                 async ({ chain, tokenAddress, usd }) => { ok, sent?, txHash?, summary? }
 *   { ok: true }               made: recorded against the day, BOUGHT
 *   { ok: false, sent: false } never broadcast, so nothing can have been spent: the hold is given back, NOT BOUGHT
 *   anything else              a throw, no answer, { sent: true } without ok, any other shape: it may have been sent
 *                              (a broadcast whose receipt never came spends real money), so it is recorded against the
 *                              day as spent and the model is told OUTCOME UNKNOWN: do not retry, check the wallet
 */
export function buyAction (guardOptions, { swap } = {}) {
  if (typeof swap !== 'function') throw new Error('buyAction needs { swap }: the host\'s swap of exactly the contract and dollars checked')
  const guard = createGuard(guardOptions)
  return {
    name: BUY_ACTION_NAME,
    description: BUY_ACTION_DESCRIPTION,
    inputSchema: BUY_INPUT_SCHEMA,
    guard,
    async invoke (args) {
      const a = args && typeof args === 'object' ? args : {}
      // The dollars are this buy's, so they must be there: none, zero, a negative or a string is no buy, never "nothing".
      if (!usdOk(a.usd)) return 'REFUSE (invalid_input): usd must be the dollars to spend, a number above 0. Nothing bought.'
      const q = { chain: a.chain, tokenAddress: typeof a.tokenAddress === 'string' ? a.tokenAddress.toLowerCase() : a.tokenAddress, claimedSymbol: a.claimedSymbol, usd: a.usd }
      const d = await guard.beforeBuy(q)
      // failOpen never makes a buy (outside review, 12.12): an unknown is refused here whatever the host set for checks.
      const { decision, allow, rule } = said(d, { failOpen: false }, guard)
      if (!allow) return `REFUSE (${decision})${rule}: ${plainLine(d.reason)} Nothing bought.`
      let r = null
      // The swap gets what was checked, from here, never from the model's input again.
      try { r = await swap({ chain: q.chain, tokenAddress: q.tokenAddress, usd: q.usd }) } catch (_) { r = null }
      const hold = d.hold_id != null ? d.hold_id : null
      // Given back only on the host's word that nothing was broadcast (outside review, 12.12): a swap that threw or never
      // answered may have spent real money, and a hold given back for it lets the model spend the day again.
      if (r && r.ok === false && r.sent === false) { guard.releaseBuy(d); return `NOT BOUGHT (${decision}): the checks passed, but the swap was never sent. Nothing spent.` }
      if (guard.policy) guard.recordBuy({ usd: q.usd, hold })
      const tx = r && typeof r.txHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(r.txHash) ? ` Transaction ${r.txHash.toLowerCase()}.` : ''
      if (!r || r.ok !== true) return `OUTCOME UNKNOWN (${decision}): the swap of ${q.usd} of ${q.tokenAddress} may have been sent.${tx} Do not retry: check the wallet first. Counted against the day as spent.`
      return `BOUGHT (${decision}): ${q.usd} of ${q.tokenAddress} on ${q.chain}.${tx}${r.summary ? ' ' + plainLine(r.summary) : ''}`
    },
  }
}
