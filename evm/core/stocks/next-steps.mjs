// evm/core/stocks/next-steps.mjs: `next`, what an agent can do now with an answer (owner, 15.12, "agent experience").
// Every answer of check_before_buy, simulate_buy, verify_stock_tokens, find_stock_token and get_stock_passport, over MCP
// and over HTTP, carries a short list of steps from a closed set, so an agent that reads no sentence still knows the next
// call and its arguments.
//
// ⚠ A STEP IS OURS. Its action is from NEXT_ACTIONS, its tool from NEXT_TOOLS, its address a 0x and 40 hex digits taken
//   from our own answer, and its arguments built only from those and from the chain and amount the caller gave in their
//   checked form. Never a token's own text (a look-alike's name or symbol is its creator's text).
// ⚠ A LOOK-ALIKE IS NEVER THE THING TO BUY. Every address a step names is dropped when the answer calls it a look-alike
//   (impostorsOf), and use_issuer_address names only the issuer's listed contract the answer itself gives
//   (use_instead / impostor.listed_address, set only while that contract is a listed record now).

import { chainsFor } from './chains.mjs'
import { normAddress } from './address.mjs'
import { clearsOf, waitOf, WAIT_MIN_S } from './unknown-clears.mjs'
export const NEXT_ACTIONS = Object.freeze([
  'buy_this_address', //            ALLOW: this contract, this amount, before `until`
  'recheck_before_signing', //      call check_before_buy again after `until`, and compare code_fingerprint with eth_getCode
  'pass_wallet', //                 add your public wallet to have the swap dry-run (no wallet: quote and way back only)
  'do_not_buy', //                  DENY, or a token that is not the issuer's
  'use_issuer_address', //          the issuer's own listed contract for the stock this one copies
  'ask_again_later', //             UNKNOWN for a reason time can clear, or no verdict; ask again after `after_s` (waitOf,
  //                                  unknown-clears.mjs): a minute; while the issuer's price stands still since the
  //                                  close, until the US market opens; for a token its issuer priced after the close, and
  //                                  in the first hour after any close, a quarter of an hour on a weekday, or the New York
  //                                  midnight that starts the next trading day. Never more than a day
  'ask_human', //                   UNKNOWN in part because policy.strict refused a rule on which the list does not say
  //                                  (reason no_source; strict is the default on Base), or because another issuer lists the
  //                                  token (other_issuer): asking again does not clear it,
  //                                  your human decides. Not callable: no tool, no args, only its fixed note. First when
  //                                  other rules are unknown for a reason time can clear; then ask_again_later follows
  'call_again_with_address', //     a ticker named several tokens or none exactly: pick one of `candidates`
  'find_address', //                no address: find_stock_token gives the issuer's contract from a ticker or name
  'decide_with_check_before_buy', // an issuer-listed token: check_before_buy decides a purchase of it in one call
  'verify_on_other_chain', //       not on this chain's list but on the other chain's: verify it there first; no buy step
  //                                  is offered on a chain the caller never named (review of #714)
])
// ⚠ NO STEP LOOSENS A POLICY. No step carries policy (strict: false or any other): an agent that runs `next` as given must
//   never get past strict without its human. The weaker check is named in ask_human's note, as the human's choice.
/** The fixed note a step of that action carries: our words, the same for every answer. */
export const NOTE_OF = Object.freeze({
  ask_human: "Asking again does not clear a rule strict refused: the list this check reads does not say. Your human decides: no buy, or, only on their reply \"weaker check\", check_before_buy with policy.strict false.",
})
/** ask_human's note where another issuer lists the token: there strict is not what stopped it, and no policy field helps. */
export const OTHER_ISSUER_NOTE = "Asking again does not clear this, and no policy field does: another issuer lists this token, and this check reads only the chain's own issuer's list, price and rules. Your human decides: no buy, or their own look at that issuer's token."
export const NEXT_TOOLS = Object.freeze(['check_before_buy', 'simulate_buy', 'find_stock_token', 'get_stock_passport', 'verify_stock_tokens'])
// verify: a next step points at another chain's list (listed_on_other_chain), so the chains that have one.
const CHAINS = chainsFor('verify')
// The chains check_before_buy answers for: a step that names it on any other chain is no step (a chain served for verify
// alone has no buy decision to send an agent to).
const DECIDES = chainsFor('check_before_buy')
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
/** How long an agent waits before asking again after an answer without a verdict: the shortest wait (unknown-clears.mjs). */
export const ASK_AGAIN_S = WAIT_MIN_S

// In its canonical form on the first chain here that takes it as an address (address.mjs); no text is hex and base58 both.
const addrOf = (a) => { for (const c of CHAINS) { const s = normAddress(c, String(a ?? '')); if (s) return s } return null }
const chainOf = (c) => (CHAINS.includes(c) ? c : null)
const usdOf = (u) => (typeof u === 'number' && Number.isFinite(u) && u > 0 && u <= 1e7 ? u : null)

/** The addresses an answer calls look-alikes, wherever it says so. Never named by a step. */
export function impostorsOf (body) {
  const out = new Set()
  const add = (a) => { const x = addrOf(a); if (x) out.add(x) }
  const walk = (b) => {
    if (!b || typeof b !== 'object') return
    if (b.impostor) add(b.address ?? b.token)
    for (const m of Array.isArray(b.impostor_matches) ? b.impostor_matches : []) add(m && m.address)
    for (const r of Array.isArray(b.results) ? b.results : []) walk(r)
    const rule = Array.isArray(b.rules) ? b.rules.find((x) => x && x.rule === 'not_lookalike') : null
    if (rule && rule.ok === false) add(b.token)
  }
  walk(body)
  return out
}

/**
 * One step, checked: a known action, a known tool, addresses and arguments in their form. Null for anything else, so a
 * builder's mistake drops the step rather than say something that is not ours.
 */
export function step (action, o = {}) {
  if (!NEXT_ACTIONS.includes(action)) return null
  const s = { action }
  if (NOTE_OF[action]) s.note = action === 'ask_human' && o.otherIssuer === true ? OTHER_ISSUER_NOTE : NOTE_OF[action]
  if (o.tool != null) { if (!NEXT_TOOLS.includes(o.tool)) return null; s.tool = o.tool }
  if (o.address != null) { const a = addrOf(o.address); if (!a) return null; s.address = a }
  if (o.until != null) { if (!ISO.test(String(o.until))) return null; s.until = String(o.until) }
  if (o.after_s != null) { if (!Number.isInteger(o.after_s) || o.after_s < 0 || o.after_s > 86400) return null; s.after_s = o.after_s }
  if (o.candidates != null) { const c = (Array.isArray(o.candidates) ? o.candidates : []).map((x) => addrOf(x && typeof x === 'object' ? x.address : x)).filter(Boolean).slice(0, 10); s.candidates = c }
  if (o.args != null) {
    const a = {}
    const g = o.args
    if (g.chain != null) { if (!chainOf(g.chain) || (s.tool === 'check_before_buy' && !DECIDES.includes(g.chain))) return null; a.chain = g.chain }
    if (g.token != null) { const t = addrOf(g.token); if (!t) return null; a.token = t }
    if (g.address != null) { const t = addrOf(g.address); if (!t) return null; a.address = t }
    // One address only (verify_on_other_chain): a step never carries a batch.
    if (g.addresses != null) { const t = Array.isArray(g.addresses) && g.addresses.length === 1 ? addrOf(g.addresses[0]) : null; if (!t) return null; a.addresses = [t] }
    if (g.usd != null) { if (!usdOf(g.usd)) return null; a.usd = g.usd }
    if (g.wallet === '<your public address>') a.wallet = g.wallet
    s.args = a
  }
  return s
}

/**
 * The steps, with no look-alike as anything to buy, check or pick, at most 5. do_not_buy is the one step that may name a
 * look-alike: it says not to buy it.
 */
export function clean (steps, impostors) {
  const named = (s) => [s.address, s.args?.token, s.args?.address, ...(s.args?.addresses || [])].filter(Boolean)
  return steps.filter(Boolean)
    .map((s) => (s.candidates ? { ...s, candidates: s.candidates.filter((a) => !impostors.has(a)) } : s))
    .filter((s) => s.action === 'do_not_buy' || !named(s).some((a) => impostors.has(a)))
    .slice(0, 5)
}

/** The issuer's own contract the answer names for a look-alike, when it names one. */
const issuerOf = (b) => addrOf(b?.use_instead) || addrOf(b?.impostor?.listed_address)

/** check_before_buy (an answer with a decision). */
export function nextOfCheck (b) {
  if (!b || typeof b !== 'object') return []
  const chain = chainOf(b.chain), token = addrOf(b.token), usd = usdOf(b.usd)
  const imp = impostorsOf(b)
  const out = []
  if (b.decision === 'allow') {
    out.push(step('buy_this_address', { address: token, until: b.valid_until }))
    out.push(step('recheck_before_signing', { tool: 'check_before_buy', until: b.valid_until, args: { chain, token, usd } }))
    if (b.wallet_checked === false) out.push(step('pass_wallet', { tool: 'check_before_buy', args: { chain, token, usd, wallet: '<your public address>' } }))
  } else if (b.decision === 'deny') {
    out.push(step('do_not_buy', { address: token }))
    const real = issuerOf(b)
    if (real && real !== token) out.push(step('use_issuer_address', { address: real }), step('decide_with_check_before_buy', { tool: 'check_before_buy', args: { chain, token: real, usd } }))
  } else {
    // Decided per reason of each enforced rule left unknown (live sweep, 15.12; unknown-clears.mjs, 27.12). What asking
    // again cannot clear is the human's: a rule strict refused (no_source, the default on Base) and a token another issuer
    // lists (other_issuer), ask_human, nothing callable. What the buyer's address can clear (buyer_unknown, no_wallet, a
    // mid that needs the wallet's dry run; no wallet given) is the same call with it, pass_wallet: without one it stays as
    // it is (UNKNOWN diagnosis, 22.12). Any other reason (pool_not_tracked, reference_held, an unread source) time can
    // clear: ask_again_later. In that order, and never ask_again_later alone beside the first two, which would loop an
    // agent on an answer that cannot become an allow. A rule the policy turned off is not enforced and counts for none.
    const c = clearsOf(b.rules, { walletGiven: b.wallet_checked !== false, strict: Boolean(b.policy && b.policy.strict === true) })
    const none = !Array.isArray(b.rules) || !b.rules.length // the code alone, with no rule to read
    if (c.human || (none && b.code === 'buy_unverified')) out.push(step('ask_human', { otherIssuer: c.otherIssuer }))
    if (c.wallet) out.push(step('pass_wallet', { tool: 'check_before_buy', args: { chain, token, usd, wallet: '<your public address>' } }))
    if (c.time && !(none && b.code === 'buy_unverified')) out.push(step('ask_again_later', { tool: 'check_before_buy', after_s: waitOf(b, c.timeReasons), args: { chain, token, usd } }))
  }
  return clean(out, imp)
}

/** A ticker refused by any tool (bad_arguments with a closed reason and candidates). */
export function nextOfTickerRefusal (b, tool, chain) {
  const c = Array.isArray(b?.candidates) ? b.candidates : []
  const imp = impostorsOf(b)
  if (!c.length) return clean([step('find_address', { tool: 'find_stock_token', args: { chain: chainOf(chain) } })], imp)
  return clean([step('call_again_with_address', { tool: NEXT_TOOLS.includes(tool) ? tool : null, candidates: c })], imp)
}

/** simulate_buy. */
export function nextOfSimulate (b, args = {}) {
  if (!b || typeof b !== 'object') return []
  const chain = chainOf(b.chain ?? args.chain), usd = usdOf(b.usd ?? args.usd)
  const v = b.verdict || {}
  const token = addrOf(v.address ?? b.token)
  const imp = impostorsOf({ ...v, rules: null })
  if (b.refusal === 'ticker_ambiguous' || b.refusal === 'ticker_not_exact') return nextOfTickerRefusal(b, 'simulate_buy', chain)
  const out = []
  const real = issuerOf(v) || issuerOf(b)
  if (v.listed === true && token) out.push(step('decide_with_check_before_buy', { tool: 'check_before_buy', args: { chain, token, usd } }))
  else if (real && real !== token) out.push(step('do_not_buy', { address: token }), step('use_issuer_address', { address: real }), step('decide_with_check_before_buy', { tool: 'check_before_buy', args: { chain, token: real, usd } }))
  else if (b.refusal) out.push(step('do_not_buy', { address: token }))
  return clean(out, imp)
}

/** verify_stock_tokens (a batch, or one result). */
export function nextOfVerify (b, chain) {
  const results = Array.isArray(b?.results) ? b.results : b ? [b] : []
  const imp = impostorsOf(b)
  const c = chainOf(chain ?? b?.chain)
  const out = []
  for (const r of results.slice(0, 5)) {
    const a = addrOf(r?.address)
    if (r?.listed === true && a) out.push(step('decide_with_check_before_buy', { tool: 'check_before_buy', address: a, args: { chain: c, token: a } }))
    else if (r?.impostor) { const real = issuerOf(r); out.push(real && real !== a ? step('use_issuer_address', { address: real }) : step('do_not_buy')) }
    // Not on this chain's list but on the other chain's (owner, 22.12): verify it on that chain. Never a buy step on a
    // chain the caller did not name (review of #714): a decision follows that verify's own next.
    else if (r?.listed === false && a && chainOf(r?.listed_on_other_chain?.chain) && chainOf(r.listed_on_other_chain.chain) !== c) out.push(step('verify_on_other_chain', { tool: 'verify_stock_tokens', address: a, args: { chain: chainOf(r.listed_on_other_chain.chain), addresses: [a] } }))
  }
  return clean(out, imp)
}

/** find_stock_token. */
export function nextOfFind (b, chain) {
  if (!b || typeof b !== 'object') return []
  const c = chainOf(chain ?? null)
  const imp = impostorsOf(b)
  const exact = (Array.isArray(b.matches) ? b.matches : []).filter((m) => m && m.match_quality === 'exact' && (!c || m.chain === c))
  if (exact.length === 1) return clean([step('decide_with_check_before_buy', { tool: 'check_before_buy', address: exact[0].address, args: { chain: chainOf(exact[0].chain) || c, token: exact[0].address } })], imp)
  if (exact.length > 1) return clean([step('call_again_with_address', { tool: 'check_before_buy', candidates: exact })], imp)
  // No exact ticker, but the issuer's list matched by name or brand: one match is checked, several are a pick. Matches
  // are issuer-list records only (look-alikes are in impostor_matches, and never here).
  const near = (Array.isArray(b.matches) ? b.matches : []).filter((m) => m && (!c || m.chain === c))
  if (near.length === 1) return clean([step('decide_with_check_before_buy', { tool: 'check_before_buy', address: near[0].address, args: { chain: chainOf(near[0].chain) || c, token: near[0].address } })], imp)
  if (near.length > 1) return clean([step('call_again_with_address', { tool: 'check_before_buy', candidates: near })], imp)
  return []
}

/** get_stock_passport. */
export function nextOfPassport (b, chain) {
  if (!b || typeof b !== 'object') return []
  const c = chainOf(chain ?? b.chain), a = addrOf(b.address)
  const imp = impostorsOf(b)
  // ⚠ NEXT NEVER CONTRADICTS THE ANSWER'S OWN CODE (review of #543). A passport with no verdict (coverage_verdict none,
  //   code cannot_tell or list_stale, action ask_again_later) says ask again, never do_not_buy for a token nobody could
  //   check, and never a buy.
  if (b.action === 'ask_again_later' || b.code === 'cannot_tell' || b.code === 'list_stale' || (b.in_registry === false && b.coverage_verdict !== 'definite')) return nextOfNoVerdict('get_stock_passport')
  if (b.in_registry === true && a) return clean([step('decide_with_check_before_buy', { tool: 'check_before_buy', address: a, args: { chain: c, token: a } })], imp)
  // The listed original a copy resembles: the site names it only while it is a listed record (a held one is nulled).
  const real = addrOf(b.resembles?.registry_address)
  if (b.in_registry === false) {
    if (b.resembles && a) imp.add(a)
    return clean([step('do_not_buy', { address: a }), real && real !== a ? step('use_issuer_address', { address: real }) : null, real && real !== a ? step('decide_with_check_before_buy', { tool: 'check_before_buy', args: { chain: c, token: real } }) : null], imp)
  }
  return []
}

/** An answer without a verdict (503-shaped: the list unread, or a record the chain does not back). */
export function nextOfNoVerdict (tool, args = {}) {
  return clean([step('ask_again_later', { tool: NEXT_TOOLS.includes(tool) ? tool : null, after_s: ASK_AGAIN_S })], new Set())
}
