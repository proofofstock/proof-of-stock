// @ts-check
// evm/core/stocks/unchecked-detail.mjs: two fields of a check_before_buy answer that stopped at unknown.
//   unchecked_detail  one entry per enforced rule left unknown: the rule, its reason, and what clears it, so that "the
//                     token list this check reads does not say" and "not read this time" are told apart without a
//                     table of reasons
//   human_question    the question an agent passes to its human word for word, when the action is ask_human
//
// ⚠ ADVICE ONLY. Nothing here changes a rule, a decision, a code or an action: it reads the finished answer.
// ⚠ ONE TABLE. What clears a reason is unknown-clears.mjs's (CLEARED_BY, read through clearsOf, one rule at a time), and
//   never listed again here: a second table would one day say the opposite of the answer's own action.
// ⚠ A QUESTION ONLY BESIDE ask_human. Beside ask_again_later it would be a second, different piece of advice in one answer.
// ⚠ EVERY WORD OF THE QUESTION IS OURS OR CHECKED: fixed text, the amount, the chain's and the issuer's names from our own
//   tables, the token's address, the time the issuer's price was last updated (parsed, and written by us), and the
//   symbol of the issuer's own list made of a ticker's plain characters (sentenceSymbol). Never text from a contract (another issuer's list may carry its contracts' own), never the caller's.

import { clearsOf, UNTIL_OPEN_REASONS } from './unknown-clears.mjs'
import { isFrozen } from './market-block.mjs'
import { sentenceSymbol } from './untrusted-text.mjs'

/** @typedef {import('./unknown-clears.mjs').RuleLike & { evidence?: any }} RuleLike */
/** @typedef {'human_only'|'market_open'|'retry'|'wallet_address'|'other_issuer'|'other_rule'} ClearsWord */
/** @typedef {{ rule: string, reason: string, clears: ClearsWord }} UncheckedEntry */
/**
 * @typedef {object} AnswerLike  the fields of an answer read here
 * @property {string} decision
 * @property {string} action
 * @property {string} chain
 * @property {string} token              the contract's address
 * @property {number} usd
 * @property {string|null} [symbol]
 * @property {string|null} [issuer]      the issuer whose list names the token
 * @property {boolean} [wallet_checked]
 * @property {{ strict?: boolean }} [policy]
 * @property {{ reference_frozen_since?: string|null }|null} [market]
 * @property {readonly RuleLike[]} rules
 */

/**
 * What clears a rule left unknown, as an answer says it.
 *   human_only      the token list this check reads does not say, and strict refused the rule: only the human's word
 *                   gets past it
 *   market_open     the issuer's price has not moved since its last update and the US market is closed: the next regular
 *                   session at the latest. An issuer may price the token again before that, so the wait is waitOf's
 *                   (next's after_s), which may be far shorter: minutes on a weekday night
 *   retry           time: a source not read, or a state that passes
 *   wallet_address  the same call with the buyer's public address, which was not given
 *   other_issuer    nothing sent here: another issuer lists the token, and this check reads only the chain's own issuer
 *   other_rule      nothing of its own: the check stopped before it, at another rule of the list
 * @type {readonly ClearsWord[]}
 */
export const CLEARS = Object.freeze(['human_only', 'market_open', 'retry', 'wallet_address', 'other_issuer', 'other_rule'])

/**
 * One entry per enforced rule left unknown, in the rules' order; [] unless the decision is unknown (on a deny nothing
 * clears the answer, whatever would clear the rule).
 * @param {Pick<AnswerLike, 'decision'|'rules'|'wallet_checked'|'policy'|'market'>} a
 * @returns {UncheckedEntry[]}
 */
export function uncheckedDetailOf (a) {
  if (a.decision !== 'unknown') return []
  const unread = a.rules.filter((x) => x.enforced && x.ok !== true && x.ok !== false)
  const o = { walletGiven: a.wallet_checked === true, strict: a.policy?.strict === true }
  // What follows from another issuer's listing is told only beside the rule that says so.
  const beside = unread.filter((x) => x.reason === 'other_issuer').slice(0, 1)
  return unread.map((x) => {
    const c = clearsOf([...beside, x], o)
    /** @type {ClearsWord} */
    const clears = c.timeReasons.length ? (isFrozen(a.market) && UNTIL_OPEN_REASONS.includes(c.timeReasons[0]) ? 'market_open' : 'retry')
      : c.wallet ? 'wallet_address' : c.otherIssuer ? 'other_issuer' : c.human ? 'human_only' : 'other_rule'
    return { rule: String(x.rule), reason: String(x.reason), clears }
  })
}

/**
 * Each rule in plain words, after "I could not check". `{issuer}` is the chain's own issuer.
 * @type {Readonly<Record<string, string>>}
 */
export const RULE_WORDS = Object.freeze({
  issuer_listed: "whether the contract is on {issuer}'s own list",
  not_lookalike: 'whether the contract copies a listed token',
  trading_not_halted: 'whether trading in the share is halted',
  max_premium: "whether the price is close enough to {issuer}'s",
  max_reference_age: "whether {issuer}'s price is recent enough",
  min_liquidity: 'whether the pool is deep enough',
  simulated_buy: 'whether the buy, and selling back, would go through',
  max_price_impact: 'how far this amount would move the price',
  transfers_allow_buyer: 'whether the token lets this buyer receive it',
  multiplier_not_pending: 'whether a change of the share multiplier (how much of a share one token stands for) is coming',
  pool_not_drained_24h: 'whether the pool was drained in the last 24 hours',
})

/**
 * The human's replies that are words. Each means one thing, and none of them is "yes": a bare yes would answer both
 * halves of a choice, and must never lead an agent to strict: false.
 */
export const REPLIES = Object.freeze({ stop: 'stop', weaker: 'weaker check', look: 'I will look' })

/** The `issuer` of an answer whose token is on a list, while whose list it is was missing or unknown. */
export const UNNAMED_ISSUER = 'another issuer'

/**
 * Per reason only a human clears (human_only): why the rule could not be checked, after "because", the reply that goes
 * on, what that reply does, and what is sent on that reply alone. `unlisted` has the words for an answer whose list was
 * not read itself: it cannot say in the same breath what that list does not say. A new such reason is one row here; the
 * test holds the rows equal to CLEARED_BY's human reasons.
 * @type {Readonly<Record<string, { why: string, reply: string, does: string, sends: string, unlisted: { why: string, does: string } }>>}
 */
export const HUMAN_REASONS = Object.freeze({
  no_source: Object.freeze({
    why: 'the {issuer} token list this check reads does not say',
    reply: REPLIES.weaker,
    does: 'to let what that list does not say pass unread',
    sends: 'strict: false',
    unlisted: Object.freeze({ why: 'this check has no source for that', does: 'to let what has no source pass unread' }),
  }),
})

/** The rules that say whose token it is: an unread one opens the question, before anything about its price. */
const IDENTITY_RULES = Object.freeze(['issuer_listed', 'not_lookalike'])
/**
 * Rules told by their words when they were left to time (clears: retry), never only counted: whether the buyer can take
 * the token, and whether the buy, and above all selling back, goes through. A human must not lose those among "3 other
 * rules". Where the check stopped before such a rule (other_rule) it is counted like the rest, where only the wallet's
 * address is missing it is told or counted with those, and where its reason is a fact (FACT_REASONS) the fact is told.
 */
export const ALWAYS_NAMED = Object.freeze(['simulated_buy', 'transfers_allow_buyer'])

/**
 * Reasons time clears that are facts already read, not a read that failed: each is told in its own words, never as "could
 * not be checked". `{last}` is the time of the issuer's last update where the answer carries it.
 * @type {Readonly<Record<string, string>>}
 */
export const FACT_REASONS = Object.freeze({
  pool_down: 'a pool this buy goes through is already drained or gone',
  pool_fall_pending: 'a fall in a pool this buy goes through was seen and is not confirmed yet',
  reference_frozen: "the gap to {issuer}'s price is past the limit, measured against a price that has stood still since its last update{last}",
  reference_held: "{issuer}'s last price update{last} is too old to rely on",
  sequencer_not_up: "{chain}'s sequencer is not known to be up, so no price, buy or sale there can be relied on now",
})
/** reference_held over a closed market: true whether the issuer priced it last at the close or later. */
const HELD_PRICE = "{issuer}'s price has not moved since its last update{last} and the US market is closed"
/** The sequencer's state where the check read it (chainlink.mjs): a fact, told whether or not a rule was left to it. @type {Readonly<Record<string, string>>} */
const SEQUENCER_STATES = Object.freeze({
  down: "{chain}'s sequencer is down, so no price, buy or sale there can be relied on now",
  grace: "{chain}'s sequencer came back up less than an hour ago, so no price, buy or sale there can be relied on yet",
})
/** " (2026-12-04 21:00 UTC)": when the issuer's price was last updated, by the answer's own evidence, or "". @param {AnswerLike} a */
const lastUpdate = (a) => {
  const at = a.rules.find((x) => x.rule === 'max_reference_age')?.evidence?.updated_at
  const t = typeof at === 'string' ? Date.parse(at) : NaN
  return Number.isFinite(t) ? ` (${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC)` : ''
}

/** @param {readonly string[]} xs */
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
/** @param {number} x */
const dollars = (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(x) ? 0 : 2, maximumFractionDigits: 2 })

/**
 * The question for the human: what could not be checked and why, then the choice, no buy first, each way on with a reply
 * of its own (REPLIES, or the wallet's address). Null unless the action is ask_human. The weaker check (strict: false)
 * is named only where it changes something, and always as sent on its own reply alone; where other rules wait for time,
 * the question says it cannot pass before them. An unread identity comes first. What waits for time is told short: the
 * facts already read each in a few words, ALWAYS_NAMED by their words, the other rules not read, and beside a human's rule
 * those that need a wallet, by their number (unchecked_detail names them).
 * @param {AnswerLike} a
 * @param {readonly UncheckedEntry[]} detail  uncheckedDetailOf(a)
 * @param {{ chain: string, issuer: string, sequencer?: string|null }} names  the chain's name and its own issuer's, from
 *   our tables, and the state of the chain's sequencer as the check read it: a rule already unknown for another reason
 *   does not carry it, and a buy it stops must not read as waiting for less
 * @returns {string|null}
 */
export function humanQuestionOf (a, detail, names) {
  if (a.action !== 'ask_human') return null
  /** @param {string} s */
  const named = (s) => s.replace('{issuer}', names.issuer).replace('{chain}', names.chain).replace('{last}', lastUpdate(a))
  /** @param {string} rule */
  const wordsOf = (rule) => named(RULE_WORDS[rule] ?? 'one of its rules')
  /** @param {ClearsWord} w @param {string} [reason] */
  const rulesOf = (w, reason) => detail.filter((x) => x.clears === w && (reason === undefined || x.reason === reason)).map((x) => wordsOf(x.rule))
  const other = detail.some((x) => x.clears === 'other_issuer')
  const symbol = other ? null : sentenceSymbol(a.symbol)
  const buying = `Before buying ${dollars(a.usd)} of ${symbol ?? `the token at ${a.token}`} on ${names.chain}, I could not check`
  const stop = `What do I do next? Reply "${REPLIES.stop}" to not buy`
  if (other) {
    const by = a.issuer && a.issuer !== UNNAMED_ISSUER ? a.issuer : null
    const whose = by ? `${by} lists this token, not ${names.issuer}` : `the token is on a list, but I could not tell whose, so it is not taken as ${names.issuer}'s`
    return `${buying} the purchase: ${whose}, and this check reads only ${names.issuer}'s own list, price and rules there, which no setting changes. ${stop}, or "${REPLIES.look}" to look into ${by ? "that issuer's" : 'this'} token yourself: I buy nothing on this answer.`
  }
  const waits = detail.filter((x) => x.clears === 'market_open' || x.clears === 'retry' || x.clears === 'other_rule')
  const identity = waits.filter((x) => IDENTITY_RULES.includes(x.rule))
  // A gap measured against a price that stands still says that the price does: the held price is not told a second time.
  /** @param {string} reason */
  const said = (reason) => waits.some((x) => x.reason === reason) && !(reason === 'reference_held' && waits.some((x) => x.reason === 'reference_frozen'))
  const halted = Object.hasOwn(SEQUENCER_STATES, String(names.sequencer)) ? SEQUENCER_STATES[String(names.sequencer)] : null
  const facts = Object.entries(FACT_REASONS).filter(([reason]) => said(reason) || (reason === 'sequencer_not_up' && halted)).map(([reason, words]) => named(
    reason === 'reference_held' && waits.some((x) => x.clears === 'market_open') ? HELD_PRICE
      : reason === 'sequencer_not_up' ? halted ?? words : words))
  const unread = waits.filter((x) => !IDENTITY_RULES.includes(x.rule) && !Object.hasOwn(FACT_REASONS, x.reason))
  const spoken = unread.filter((x) => ALWAYS_NAMED.includes(x.rule) && x.clears === 'retry'), counted = unread.length - spoken.length
  const human = Object.entries(HUMAN_REASONS).map(([reason, r]) => ({ ...r, ...(identity.length ? r.unlisted : {}), rules: rulesOf('human_only', reason) })).filter((r) => r.rules.length)
  const wallet = rulesOf('wallet_address')
  const parts = [
    identity.length ? `${listed(identity.map((x) => wordsOf(x.rule)))}, because that could not be read reliably this time` : null,
    ...human.map((r) => `${listed(r.rules)}, because ${named(r.why)}`),
    wallet.length && !human.length ? `${listed(wallet)}, because that needs the buying wallet's public address` : null,
  ].filter(Boolean)
  const needs = human.length ? wallet.length : 0
  const rest = !counted ? [] : [counted > 1 ? `${counted} other rules` : facts.length || needs || spoken.length ? '1 other rule' : wordsOf(unread[0].rule)]
  const also = [
    ...facts,
    needs ? `${needs === 1 ? '1 rule needs' : `${needs} rules need`} the buying wallet's public address` : null,
    unread.length ? `${listed([...spoken.map((x) => wordsOf(x.rule)), ...rest])} could not be checked this time` : null,
  ].filter(Boolean)
  // With a wallet missing too, both are asked for in one reply: the address alone would only bring a second question.
  const address = "send that wallet's public address (never a private key)"
  const ways = human.length
    ? human.map((r) => `${wallet.length ? `${address} together with the words "${r.reply}"` : `"${r.reply}"`} ${r.does}: only then do I send ${r.sends}`)
    : [`${address} for a new check`]
  const wait = waits.length || halted ? ' No new check can pass until the rest clears.' : ''
  return `${buying} ${parts.join('; and ')}.${also.length ? ` Also, ${also.join('; ')}.` : ''} ${stop}, or ${ways.join(', or ')}.${wait}`
}
