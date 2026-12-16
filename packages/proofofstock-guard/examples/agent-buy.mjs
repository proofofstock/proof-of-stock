// packages/proofofstock-guard/examples/agent-buy.mjs: an agent's whole buy, from the user's sentence to an unsigned swap.
//
// The user says "buy $20 of SNDK on Base" and the agent is handed a contract (from a tip, a search, a chat). The flow:
//   1. read the request: amount, ticker, chain;
//   2. guard.beforeBuy on the handed contract: a look-alike is refused;
//   3. resolve the issuer's own contract (the guard's use_instead, else /api/find) and check THAT one with the guard;
//   4. read its passport: minted, not paused, the issuer's reference price;
//   5. ask Proof of Stock's simulate_buy (/api/simulate) what that amount gets right now: a live quote for that exact
//      size (Aerodrome's own pools or KyberSwap, whichever is fit for it), held to the issuer's reference, and, with a
//      wallet, a dry run of the swap simulate_buy constructs for that wallet, in a simulated block. The answer must be
//      for the very contract, chain and amount asked; a price further than maxPremium from the reference (by the
//      service's check or the agent's own), or a dry run that reverts, stops the buy;
//   6. print an Aerodrome link with the checked contract filled in, for a person to swap in the browser, with the
//      highest price to accept there (Aerodrome shows its own final price);
//   7. with --from <address> only, and only after a dry run that succeeded for that wallet: build the unsigned swap
//      through KyberSwap's router (simulate_buy returns no transaction). The token's decimals are read from Base
//      itself, never from a quote. That fresh route is held to the quote's minimum, to the reference and to the price
//      limit before it is built; the built call is decoded whole and held field by field (router-call.mjs); and the
//      final transactions, those exact bytes, are run from the signer's own address on Base before they are handed
//      over: exactly the USDC asked out, nothing else moved or approved, at least the minimum of the token in.
// Every price above comes from Proof of Stock's answers, so it is held to one that does not (outside audit, 08.12: a
// compromised API that said 10x the reference, with pools pumped to match, passed every check). The agent reads the
// issuer's own price itself, from the issuer's public list (Coinbase's nav_price, a Chainlink NAV): the reference must
// be that price, and the quote and the route within maxPremium of it. With --from, no swap is built without it.
//
// ⚠ IT NEVER SIGNS AND NEVER SENDS. There is no key anywhere in this file. Step 7 prints a transaction for the user's own
// wallet to review and sign; without --from the flow stops at the quote. The dry run in step 5 is Proof of Stock's
// eth_call and eth_simulateV1 for a public address: nothing is signed there either.
// ⚠ IT FAILS CLOSED. Any step that cannot be read stops the buy (exit 3), the same as the guard does. A dry run that
// cannot confirm the swap (unknown, missing, for another wallet, a result it does not know) is not a pass: the link is
// still printed, but the buy ends as `unverified` (exit 4) and nothing is built.
// ⚠ WHAT IS SIMULATED, AND WHAT IS NOT (adversarial review, 12.12). Step 5's dry run, its sell leg included, is Proof of
// Stock's construction of a swap for the wallet asked (in limit mode, the wallet bought for), not the transaction step
// 7 hands over: it says the token can be bought and sold back, nothing about those bytes. Step 7's own simulation runs
// those bytes from the real signer (--from), in one simulated block at Base's latest; it does not run the sale after
// them. It is a point in time: what holds when the swap lands is the router's own minimum (dstReceiver's balance must
// rise by minReturnAmount, or it reverts) and the exact USDC approval. The deadline asked of the build is not read back:
// it lives in the executor's program, which is not decoded (router-call.mjs says what bounds it).
// ⚠ THE SERVICE'S WORDS ARE DATA. Reasons, results, sources and kinds are printed and handed on only as codes
// (^[a-z0-9_]{1,40}$, `code`); anything else in them is dropped.
//
// Run (needs outbound HTTPS):
//   node packages/proofofstock-guard/examples/agent-buy.mjs
//   node packages/proofofstock-guard/examples/agent-buy.mjs 'buy $20 of SNDK on Base' --handed 0x35b7...f703 [--from 0x...]
// Exit: 0 quoted or built, 1 refused by a check, 2 bad input, 3 something could not be read, 4 quoted but the dry run
// could not confirm the swap (nothing built).

import { createGuard, DEFAULT_ENDPOINT, readIssuerList, ISSUER_OF, SYMBOL } from '../index.mjs'
import { BASE_RPC } from '../index.mjs'
import { decodeSwapCall, swapPolicyRefusal, routePools, readDecimals, simulateFinal } from './router-call.mjs'

// What the guard decided, said in codes and checked addresses only, as the header promises: never the reason's text,
// which may carry words of the service's answer (outside audit, 08.12). The symbol is the issuer's own when the guard
// read it, and only one in the shape of a ticker.
const symbolSeen = (d) => [d.cross_check && d.cross_check.issuer_symbol, d.verify && d.verify.symbol].find((s) => typeof s === 'string' && SYMBOL.test(s)) || null
// A guard answer is printed as codes and addresses only (outside review, 12.12): the decision as a short code, use_instead
// only when it is an address (a non-string one made the flow throw), a paused list as codes.
const codeWord = (x) => (typeof x === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(x) ? x : null)
const insteadOf = (d) => (typeof d.use_instead === 'string' && ADDRESS.test(d.use_instead.toLowerCase()) ? d.use_instead.toLowerCase() : null)
const guardLine = (d, address) => d.allow
  ? `ALLOW (${codeWord(d.decision) || 'unknown'}) ${symbolSeen(d) || 'the token'} at ${address}`
  : `REFUSE (${codeWord(d.decision) || 'unknown'}) ${address}${insteadOf(d) ? `; the issuer's own contract, confirmed by the guard, is ${insteadOf(d)}` : ''}`
/** The 32-byte ABI word of an address, as calldata carries it. */
const wordOf = (a) => '0'.repeat(24) + String(a).toLowerCase().slice(2)
/**
 * Does the built calldata name, as whole ABI words after its selector, every address given (the token checked, the
 * user's wallet, USDC)? A swap that does not cannot be the one asked for (outside audit, 08.12). It is a floor, not a
 * decoding of the router's calldata: a word in the right place is not proven, a missing one is proof enough to stop.
 */
export function calldataNames (data, addresses) {
  const body = String(data).toLowerCase().slice(10)
  const words = new Set()
  for (let i = 0; i + 64 <= body.length; i += 64) words.add(body.slice(i, i + 64))
  return addresses.every((a) => words.has(wordOf(a)))
}

/**
 * The fee a KyberSwap route or build would pay someone (09.12). Its build builds whatever fee the route summary names
 * (extraFee), added on the way without a new route, and the router then pays it out of the swap. This example asks for
 * no fee, so a summary that names one, or a built call whose fee lists (SwapDescriptionV2's feeReceivers, feeAmounts)
 * are not empty, is refused; a call those lists cannot be read from is refused too.
 */
export function routeNamesFee (rs) {
  const x = rs && rs.extraFee
  if (x == null) return false
  if (typeof x !== 'object') return true
  const a = x.feeAmount == null ? '' : String(x.feeAmount).trim()
  return !(a === '' || /^0+(,0+)*$/.test(a))
}
/**
 * The swap a built swap(...) call describes, read from its SwapDescriptionV2: { srcToken, dstToken, dstReceiver (lower
 * case), amount, minReturnAmount (BigInt), receivers, amounts (the fee lists' lengths) }, or null when the call cannot
 * be read. Self-audit, 10.12: the build was held to the addresses it names somewhere and to its fee lists, never to
 * the amount it spends or the least it accepts back, so a build with a minimum of 1 was handed over.
 */
export function builtSwap (data) {
  // Since 12.12 (adversarial review) the call is decoded whole by router-call.mjs and must re-encode to its own bytes;
  // this keeps the shape the examples and the buy skill read.
  const s = decodeSwapCall(String(data || '').startsWith('0x') ? data : '0x' + String(data || ''))
  return s ? { srcToken: s.srcToken, dstToken: s.dstToken, dstReceiver: s.dstReceiver, amount: s.amount, minReturnAmount: s.minReturnAmount, receivers: s.feeReceivers.length, amounts: s.feeAmounts.length } : null
}
/** The number of fee receivers and fee amounts in a built swap(...) call, or null when the call cannot be read. */
export function builtFeeLists (data) {
  const s = builtSwap(data)
  return s ? { receivers: s.receivers, amounts: s.amounts } : null
}

export const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
/** How long a built swap stays valid on chain (KyberSwap's `deadline`): the swap is signed within a minute of its check (outside review, 08.12). */
export const ROUTE_DEADLINE_S = 120
export const KYBER = 'https://aggregator-api.kyberswap.com/base/api/v1'
/** Base's chain id. Every contract here exists on Base only; a wallet on another network must not sign for them. */
export const BASE_CHAIN_ID = 8453
/** What a person is told beside the swap: the network, and when to stop (owner, 25.11: a wallet left on Ethereum took
 * KyberSwap there, under the same Base addresses). */
export const BASE_ONLY = 'This trade is on Base: Aerodrome runs on Base, and these addresses exist on Base only. Keep your wallet on Base; if any screen shows another network, stop.'
// KyberSwap's MetaAggregationRouterV2 on Base. A built swap to any other contract is refused: the aggregator chooses the
// route, never where the user's USDC goes.
export const KYBER_ROUTER = '0x6131b5fae19ea4f9d964eac0408e4408b66337b5'
/** The slippage the quote's minimum received and the built swap allow, in basis points. */
export const SLIPPAGE_BPS = 50
/** How long the agent waits for simulate_buy: the server answers within its own 20 s, the dry run included. */
export const SIMULATE_TIMEOUT_MS = 25000

/** The unsigned USDC approve the swap needs first: exactly `amount` (base units) to `spender`, never an unlimited one. */
export function approveUsdc (spender, amount) {
  if (!ADDRESS.test(String(spender)) || !/^\d{1,30}$/.test(String(amount))) return null
  const word = (hex) => hex.padStart(64, '0')
  return { to: USDC_BASE, value: '0', data: '0x095ea7b3' + word(String(spender).slice(2).toLowerCase()) + word(BigInt(amount).toString(16)), chainId: BASE_CHAIN_ID }
}

/** Aerodrome's swap page with USDC -> the given contract filled in (owner, 25.11: "the link to Aerodrome"), built from
 * the checked address only (never from the user's words or a quote), so the browser gets exactly the contract the guard
 * passed. Null for anything else. Aerodrome trades on Base only, and both sides are pinned to Base's chain id, as its
 * own page writes them. Checked 25.11: aerodrome.finance/swap opens with both tokens filled in; the new multi-network
 * app at app.aero.xyz ignored them and asked for a network, so it is not used yet. (A KyberSwap link with the network
 * in a query opened on Ethereum for a wallet left there; that is why the network is pinned here, not inferred.) */
export function swapLink (address) {
  if (!ADDRESS.test(String(address))) return null
  return `https://aerodrome.finance/swap?from=${USDC_BASE}&to=${String(address).toLowerCase()}&chain0=${BASE_CHAIN_ID}&chain1=${BASE_CHAIN_ID}`
}
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
/** An enum-like field of a service's answer (a reason, a result, a source, a kind) as a code, or null: only lower-case
 * letters, digits and _, so nothing else in it is ever printed or handed on as one. */
export const code = (x) => (typeof x === 'string' && /^[a-z0-9_]{1,40}$/.test(x) ? x : null)
/** A service's sentence for a person: one line, no control or direction characters, at most 160 characters. */
const plainText = (x) => String(x).replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
const CLIENT = { 'x-client-id': 'proofofstock-example', accept: 'application/json' }

/** "buy $20 of SNDK on Base" -> { usd: 20, ticker: 'SNDK', chain: 'base' }, or null. */
export function parseRequest (text) {
  const m = /^\s*buy\s+\$\s*(\d{1,6}(?:\.\d{1,2})?)\s+(?:of\s+)?\$?([A-Za-z][A-Za-z0-9.]{0,9})(?:\s+on\s+(base|robinhood(?:\s+chain)?))?\s*$/i.exec(String(text || ''))
  if (!m) return null
  const usd = Number(m[1])
  if (!(usd > 0)) return null
  return { usd, ticker: m[2].toUpperCase(), chain: m[3] ? m[3].toLowerCase().split(/\s+/)[0] : 'base' }
}

/**
 * The whole flow. Never throws; returns { code, outcome, ... }.
 * @param {object} o
 * @param {string} o.request          the user's sentence
 * @param {string} [o.handed]         the contract the agent was handed, if any
 * @param {string} [o.from]           the user's wallet: dry-run the swap for it, and build the unsigned swap for it
 * @param {string} [o.onBehalfOf]     with `from`: the user's wallet when `from` is an agent spending under a limit the user gave
 *                                    it (the buy skill's limit mode). The USDC is this wallet's, drawn by the skill under
 *                                    that limit into `from` first: the router takes it from its caller, `from`, so the
 *                                    build names `from` as sender and the final run is from `from`. The tokens go to this
 *                                    wallet, never to `from`; the dry run is for it
 * @param {string} [o.dryRunWallet]   without `from`: a public address to dry-run the swap for, and nothing else (no swap
 *                                    is ever built for it). The page at /demo has no wallet: it passes the example
 *                                    address of /api/simulate's own docs, and says so
 * @param {number} [o.maxPremium]     refuse a quote further than this from the issuer's reference (default 0.03)
 * @param {function} [o.onStep]       called with { step, ... } at each step, for a page that draws the flow (apps/stocks-web/demo.js);
 *                                    it only watches: what it returns or throws changes nothing in the flow
 * @param {string} [o.rpcUrl]         the Base node step 7 reads the token's decimals from and runs the final transactions on
 *                                    (default https://mainnet.base.org)
 */
export async function buyFlow ({ request, handed = null, from = null, onBehalfOf = null, dryRunWallet = null, maxPremium = 0.03, fetchImpl = globalThis.fetch, print = console.log, endpoint = DEFAULT_ENDPOINT, onStep = null, rpcUrl = BASE_RPC } = {}) {
  const say = (who, s) => print(`${who.padEnd(6)} ${s}`)
  const step = (name, o = {}) => { try { if (onStep) onStep({ step: name, ...o }) } catch (_) {} }
  const stop = (code, outcome, why) => { say('agent', why); step('stop', { code, outcome, why }); return { code, outcome } }
  const answer = async (url, init = {}, ms = 10000) => {
    try {
      const r = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(ms) })
      return { status: r.status, body: await r.json().catch(() => null) }
    } catch (_) { return { status: 0, body: null } }
  }
  const getJson = async (url, init = {}) => { const a = await answer(url, init); return a.status === 200 && a.body ? a.body : null }

  // 1. The request.
  const ask = parseRequest(request)
  if (!ask) return stop(2, 'bad_input', 'I read requests of the form "buy $20 of SNDK on Base". Nothing bought.')
  if (from != null && !ADDRESS.test(from)) return stop(2, 'bad_input', '--from must be 0x followed by 40 hex characters. Nothing bought.')
  if (onBehalfOf != null && (!ADDRESS.test(onBehalfOf) || from == null)) return stop(2, 'bad_input', 'the wallet bought for must be 0x followed by 40 hex characters, with the agent\'s own as --from. Nothing bought.')
  if (dryRunWallet != null && !ADDRESS.test(dryRunWallet)) return stop(2, 'bad_input', 'the dry-run wallet must be 0x followed by 40 hex characters. Nothing bought.')
  if (handed != null && !ADDRESS.test(handed)) return stop(2, 'bad_input', 'the handed contract must be 0x followed by 40 hex characters. Nothing bought.')
  say('user', `buy $${ask.usd} of ${ask.ticker} on ${ask.chain}`)
  step('request', { ask })

  const guard = createGuard({ endpoint, fetchImpl })
  let address = null

  // 2. The handed contract.
  if (handed) {
    say('agent', `I was handed ${handed}. Checking it before anything else.`)
    step('handed', { address: handed.toLowerCase() })
    const d = await guard.beforeBuy({ chain: ask.chain, tokenAddress: handed, claimedSymbol: ask.ticker })
    say('guard', guardLine(d, handed.toLowerCase()))
    step('guard_handed', { address: handed.toLowerCase(), decision: d })
    if (d.decision === 'unknown') return stop(3, 'unavailable', 'The check could not be made, so I do not buy.')
    if (d.allow) address = handed.toLowerCase()
    else if (insteadOf(d)) { say('agent', `Not buying ${handed}. Checking the issuer's own contract instead.`); address = insteadOf(d) }
    else say('agent', `Not buying ${handed}. Looking up the issuer's own ${ask.ticker} contract.`)
  }

  // 3. The issuer's contract: from the guard's answer, else from the issuer-listed search, on the chain asked only.
  if (!address) {
    const f = await getJson(`${endpoint}/api/find?q=${encodeURIComponent(ask.ticker)}`, { headers: { accept: 'application/json' } })
    if (!f || !Array.isArray(f.matches)) return stop(3, 'unavailable', 'The issuer-listed search could not be read, so I do not buy.')
    const hit = f.match === 'exact' ? f.matches.find((x) => x && x.chain === ask.chain && ADDRESS.test(String(x.address || ''))) : null
    if (!hit) return stop(1, 'refused', `No issuer-listed ${ask.ticker} on ${ask.chain}. Nothing bought.`)
    address = hit.address.toLowerCase()
    step('find', { address, matches: f.matches })
  }
  const d = await guard.beforeBuy({ chain: ask.chain, tokenAddress: address, claimedSymbol: ask.ticker })
  say('guard', guardLine(d, address))
  step('guard_real', { address, decision: d })
  if (d.decision === 'unknown') return stop(3, 'unavailable', 'The check could not be made, so I do not buy.')
  if (!d.allow) return stop(1, 'refused', 'The issuer\'s contract did not pass the check either. Nothing bought.')
  const symbol = symbolSeen(d) || ask.ticker

  // 4. The passport: the issuer still mints it, it is not paused, and there is a reference price to hold the quote to.
  const p = await getJson(`${endpoint}/api/passport?chain=${ask.chain}&address=${address}`, { headers: { accept: 'application/json' } })
  const ref = p && p.reference && Number(p.reference.price_usd)
  if (!p || !p.issuer || !(ref > 0)) return stop(3, 'unavailable', 'The passport or its reference price could not be read, so I do not buy.')
  if (p.issuer.minted !== true) return stop(1, 'refused', `The issuer lists ${symbol} but has not minted it. Nothing bought.`)
  // null or absent: no pause state (the issuer's list publishes none, as Ondo's and Dinari's, or the passport lacks the
  // field). Unknown is not "not paused": no buy.
  if (!Array.isArray(p.issuer.paused)) return stop(1, 'refused', `The passport carries no pause state for ${symbol}, so whether it is paused is unknown. Nothing bought.`)
  if (p.issuer.paused.length) return stop(1, 'refused', `The issuer has paused ${symbol} (${p.issuer.paused.map((x) => codeWord(x) || 'unnamed').join(', ')}). Nothing bought.`)
  const session = p.market_now && p.market_now.session
  say('agent', `${symbol}: the issuer's reference is $${ref.toFixed(2)}${session && session !== 'regular' ? ` (US market ${session}: the reference is held from the last close)` : ''}.`)
  step('passport', { address, symbol, ref, session: session || null, passport: p })

  if (ask.chain !== 'base') return stop(0, 'checked', `This example quotes on Base only; ${symbol} on ${ask.chain} is checked and ready for your own venue.`)

  // 5. simulate_buy: the quote for this exact amount, held to the contract checked above and to the issuer's reference,
  // and with a wallet the dry run of that swap. A wallet goes in a POST body, never in a URL (the web server logs URLs).
  const wallet = onBehalfOf || from || dryRunWallet || null
  const args = { chain: ask.chain, token: address, usd: ask.usd, slippage_bps: SLIPPAGE_BPS, max_premium: maxPremium }
  const viaPost = Boolean(wallet)
  const sim = viaPost
    ? await answer(`${endpoint}/api/simulate`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ ...args, wallet }) }, SIMULATE_TIMEOUT_MS)
    : await answer(`${endpoint}/api/simulate?${new URLSearchParams(Object.entries(args).map(([k, v]) => [k, String(v)]))}`, { headers: { accept: 'application/json' } }, SIMULATE_TIMEOUT_MS)
  const s = sim.body
  if (sim.status === 429) return stop(3, 'unavailable', 'Proof of Stock\'s rate limit is used up for now (a simulation costs more than a check). Try again in a minute. Nothing bought.')
  if (sim.status === 400 && s && typeof s.error === 'string') return stop(2, 'bad_input', `Proof of Stock would not simulate that: ${plainText(s.error)}. Nothing bought.`)
  if (sim.status !== 200 || !s || !s.verdict || !s.quote) return stop(3, 'unavailable', 'The simulation could not be read, so I do not buy.')
  // A refusal stops the buy whatever else the answer holds, and says the service's reason even with no address in it.
  if (s.outcome === 'refused') return stop(1, 'refused', `Proof of Stock refused to quote ${symbol} (${code(s.verdict.reason) || 'no reason given'}). Nothing bought.`)
  if (String(s.verdict.address || '').toLowerCase() !== address) return stop(1, 'refused', 'The simulation is not for the contract I checked. Nothing bought.')
  if (s.chain !== ask.chain) return stop(1, 'refused', `The simulation is not for ${ask.chain}. Nothing bought.`)
  if (!s.amount_in || Number(s.amount_in.usd) !== ask.usd) return stop(1, 'refused', `The simulation is not for the $${ask.usd} I asked about. Nothing bought.`)
  const q = s.quote, transfers = s.context && s.context.transfers ? { state: code(s.context.transfers.state), reason: code(s.context.transfers.reason) } : null
  const source = code(q.source)
  // Both halves: an answer that is not `quoted`, and a quote that is not `ok`, each stop the buy on its own.
  if (s.outcome !== 'quoted' || q.result !== 'ok') {
    const result = code(q.result), reason = code(q.reason)
    step('no_quote', { address, symbol, usd: ask.usd, outcome: code(s.outcome), result, reason, transfers, simulate: s })
    return stop(3, 'unavailable', `No quote for $${ask.usd} of ${symbol} could be made right now (${reason || result || 'no reason given'}), so I do not buy.`)
  }
  const tokens = Number(q.tokens_out), price = Number(q.effective_price_usd)
  if (!(tokens > 0) || !(price > 0)) return stop(1, 'refused', 'The quote gives nothing for the money. Nothing bought.')
  // The limit, held twice: Proof of Stock's own check of it must not say no, and the agent's arithmetic must say yes, on
  // the service's premium and on the price it works out itself (the amount over the tokens) against the reference. Where
  // the service declines to judge (a reference held from the last close, or of unknown age) the agent's check is the
  // one that decides, as it always has; with no premium at all it stops.
  const pm = s.premium || {}, check = s.premium_check || {}
  const premium = Number.isFinite(pm.effective_premium) ? pm.effective_premium : null
  const sref = Number(pm.reference_usd) > 0 ? Number(pm.reference_usd) : ref
  const ownPremium = ask.usd / tokens / sref - 1
  const ownWithin = premium != null && Math.abs(premium) <= maxPremium && Math.abs(ownPremium) <= maxPremium
  const within = premium == null ? null : check.within !== false && ownWithin
  say('quote', `$${ask.usd} USDC -> ${tokens.toFixed(6)} ${symbol} at $${price.toFixed(2)} (${source || 'source not named'}), ${premium == null ? 'with no premium over the reference' : `${(premium * 100).toFixed(2)}% from the issuer's reference`}.`)
  step('quote', { address, symbol, usd: ask.usd, tokens, price, ref: sref, premium, maxPremium, within, slippageBps: q.slippage_bps || SLIPPAGE_BPS, source, fit: typeof q.fit === 'boolean' ? q.fit : null, outcome: 'quoted', transfers, simulate: s })
  if (within == null) return stop(3, 'unavailable', `The price could not be held to the issuer's reference (${code(pm.premium_refused) || code(check.within_refused) || 'no premium'}), so I do not buy.`)
  if (!within) return stop(1, 'refused', `That is more than ${(maxPremium * 100).toFixed(1)}% from the reference. Not buying at this price.`)

  // The issuer's own price, read here from the issuer and not from Proof of Stock (outside audit, 08.12). A swap is built
  // only against it; without a wallet nothing is built, and a list the agent cannot read (a browser page, which the
  // issuers' APIs send no CORS headers to) leaves the quote as the service gave it, said as such.
  const issued = await issuerPrice(ask.chain, address, { fetchImpl })
  const nav = issued.nav
  step('issuer_price', { address, symbol, status: issued.status, nav: nav ?? null, ref: sref })
  if (nav != null) {
    const refOff = sref / nav - 1, navPremium = ask.usd / tokens / nav - 1
    say('issuer', `${symbol}: the issuer's own price is $${nav.toFixed(2)}, read from the issuer.`)
    if (Math.abs(refOff) > maxPremium) return stop(1, 'refused', `Proof of Stock's reference ($${sref.toFixed(2)}) is not the issuer's own price ($${nav.toFixed(2)}). Not buying on it.`)
    if (Math.abs(navPremium) > maxPremium) return stop(1, 'refused', `That is more than ${(maxPremium * 100).toFixed(1)}% from the issuer's own price. Not buying at this price.`)
  } else if (!from) {
    say('issuer', `The issuer's own price for ${symbol} is ${issued.status === 'unavailable' ? 'not readable here' : 'not published'}: this quote is held to Proof of Stock's reference only, and no swap is built on it.`)
  } else {
    return issued.status === 'unavailable'
      ? stop(3, 'unavailable', 'The issuer\'s own price could not be read, so I do not build the swap.')
      : stop(1, 'refused', `The issuer publishes no price for ${symbol} to hold the swap to, so I do not build it.`)
  }

  // The dry run, with a wallet: simulate_buy's own construction of the swap, run from that wallet in a simulated block (it
  // returns no transaction, so it is not the one step 7 builds; that one is held to this quote there). It counts only
  // as `would_succeed` with no revert, for the very wallet sent. `would_revert` stops the buy. Anything else (unknown, a
  // missing answer, another wallet, a string it does not know) is `unknown` with its reason: the link is still given,
  // but the buy ends as unverified (exit 4) and nothing is built.
  const dry = wallet ? s.simulation || null : null
  let verified = null
  if (wallet) {
    const said = dry ? code(dry.result) : null
    const otherWallet = dry && String(dry.wallet || '').toLowerCase() !== wallet.toLowerCase()
    verified = said === 'would_succeed' && dry.revert == null && !otherWallet
    const result = verified ? 'would_succeed' : said === 'would_revert' && !otherWallet ? 'would_revert' : 'unknown'
    const reason = verified ? null : !dry ? 'not_returned' : otherWallet ? 'wallet_mismatch' : said === 'would_succeed' ? 'revert_with_success'
      : result === 'unknown' && said !== 'unknown' ? 'unexpected_result' : code(dry.reason)
    say('dry', `${result}${reason ? ` (${reason})` : ''}${from ? '' : `, for ${wallet}, an example address`}.`)
    step('dry_run', { address, symbol, wallet, example: !from, result, reason, simulation: dry, transfers })
    if (result === 'would_revert') return stop(1, 'refused', `The dry run says this swap would revert${dry.revert && code(dry.revert.kind) ? ` (${code(dry.revert.kind)})` : reason ? ` (${reason})` : ''}. Not buying.`)
    // The sell leg (simulate_buy since 09.12): the tokens this swap leaves, sold right after it in the same simulated
    // block. A sale that reverts (sell_reverted, or sell_tax_suspected: under the router's minimum at its own block) is
    // a token that can be bought and not sold back whole: that stops the buy. One that could not be run is not a pass:
    // the buy ends unverified (exit 4), as an unknown dry run does. So does an answer with no sell leg at all (a build
    // from before 09.12, a field dropped): the sale was never run, and that is not a pass.
    const sold = dry && dry.sell_leg && typeof dry.sell_leg === 'object' ? dry.sell_leg : null
    if (dry && !sold) say('dry', 'sell leg: not run.')
    if (verified && !sold) verified = false
    if (sold) say('dry', `sell leg: ${code(sold.result) || 'unknown'}${sold.result !== 'would_succeed' && code(sold.reason) ? ` (${code(sold.reason)})` : ''}.`)
    if (verified && sold && sold.result === 'would_revert') return stop(1, 'refused', `The dry run says the tokens this swap leaves could not be sold back (${code(sold.reason) || 'sell_reverted'}). Not buying.`)
    if (verified && sold && sold.result !== 'would_succeed') verified = false
  }

  // 6. The swap for a person in a browser: Aerodrome, the checked contract already in place, no search by name. Aerodrome
  // shows its own final price, so the person is given the highest price to accept there.
  const link = swapLink(address)
  // The cap is taken from the lower of the two: the reference and, where it was read, the issuer's own price.
  const capRef = nav != null ? Math.min(ref, nav) : ref
  const maxPrice = capRef * (1 + maxPremium)
  say('link', link)
  step('link', { link, address, symbol, chainId: BASE_CHAIN_ID, network: BASE_ONLY, ref: capRef, maxPremium, maxPrice, dryRun: wallet ? (verified ? 'would_succeed' : 'unknown') : null })
  say('', `opens USDC -> ${symbol} on Aerodrome with ${address} filled in; check that address in your wallet before you sign.`)
  say('', `Aerodrome shows its own price: accept at most $${maxPrice.toFixed(2)} per ${symbol} (${(maxPremium * 100).toFixed(1)}% above the issuer's $${capRef.toFixed(2)}).`)
  say('', BASE_ONLY)
  if (wallet && !verified) return { ...stop(4, 'unverified', 'The dry run could not confirm this swap: nothing verified, nothing built. The link above is yours to judge.'), link, address, symbol }
  if (!from) { say('agent', `Ready to swap into ${address} (${symbol}). Pass --from <your wallet> to dry-run it for that wallet and build the transaction; nothing is signed here.`); return { code: 0, outcome: 'quoted', link, address, symbol } }

  // 7. The unsigned swap. simulate_buy returns no transaction, so the route is asked of KyberSwap here, for the contract
  // checked above and the amount asked only, and built for the user's own wallet, to KyberSwap's router only.
  // The token's decimals, read from Base itself (adversarial review, 12.12): the quote's own count is the provider's
  // word, and every raw amount below (the quote's minimum, the route, the build) is scaled by it.
  const decimals = q.decimals, minOut = String(q.min_received_base_units || '')
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 || !/^\d{1,40}$/.test(minOut)) return stop(3, 'unavailable', 'The route could not be held to the quote, so I do not buy.')
  const onChain = await readDecimals(address, { rpcUrl, fetchImpl })
  step('decimals', { address, quoted: decimals, onChain })
  if (onChain == null) return stop(3, 'unavailable', 'The token\'s decimals could not be read from Base, so I do not build the swap.')
  if (onChain !== decimals) return stop(1, 'refused', `The quote counts ${symbol} in ${decimals} decimals; the token on Base has ${onChain}. Not building on it.`)
  const amountIn = String(Math.round(ask.usd * 1e6))
  const r = await getJson(`${KYBER}/routes?tokenIn=${USDC_BASE}&tokenOut=${address}&amountIn=${amountIn}`, { headers: CLIENT })
  const rs = r && r.data && r.data.routeSummary
  if (!rs) return stop(3, 'unavailable', 'No route to build the swap could be read, so I do not buy.')
  if (String(rs.tokenOut).toLowerCase() !== address || String(rs.tokenIn).toLowerCase() !== USDC_BASE || String(rs.amountIn) !== amountIn) {
    return stop(1, 'refused', 'The route is not for the contract I checked. Nothing bought.')
  }
  if (routeNamesFee(rs)) return stop(1, 'refused', 'The route names a fee paid to someone, which I never asked for. Not building it.')
  // The route is fresh, so it is held to a price again before anything is built: at least the minimum the simulated
  // quote promised at this slippage, and within maxPremium of the issuer's reference by its own amount out.
  if (!/^\d{1,40}$/.test(String(rs.amountOut))) return stop(3, 'unavailable', 'The route could not be held to the quote, so I do not buy.')
  const routeTokens = Number(rs.amountOut) / 10 ** decimals, routePremium = ask.usd / routeTokens / sref - 1, routeNav = ask.usd / routeTokens / nav - 1
  if (BigInt(rs.amountOut) < BigInt(minOut) || !(routeTokens > 0) || Math.abs(routePremium) > maxPremium || !(Math.abs(routeNav) <= maxPremium)) {
    return stop(1, 'refused', `The route to build gives less than the quote's minimum, or is more than ${(maxPremium * 100).toFixed(1)}% from the reference. Not building it.`)
  }
  // The least the swap may accept (adversarial review, 12.12): the greatest of the quote's minimum, the tokens the
  // dollars buy at the highest price the person was told to accept (maxPrice, in integers, rounded against the swap),
  // and 1. The build was asked for SLIPPAGE_BPS off the route, which could fall under the quote's minimum; the slippage
  // asked is now what keeps it above all three, one basis point kept back for the build's own rounding.
  const outRaw = BigInt(rs.amountOut)
  const maxPriceMicro = BigInt(Math.floor(maxPrice * 1e6))
  const priceMin = maxPriceMicro > 0n ? (BigInt(amountIn) * 10n ** BigInt(decimals) + maxPriceMicro - 1n) / maxPriceMicro : null
  if (priceMin == null) return stop(3, 'unavailable', 'The price limit could not be put in the token\'s units, so I do not build the swap.')
  const floorMin = [BigInt(minOut), priceMin, 1n].reduce((x, y) => (x > y ? x : y))
  if (outRaw < floorMin) return stop(1, 'refused', `The route to build gives fewer tokens than the quote's minimum or the price limit allows. Not building it.`)
  const slippage = Number([BigInt(SLIPPAGE_BPS), (outRaw - floorMin) * 10000n / outRaw - 1n, 0n].reduce((x, y, i) => (i === 2 ? (x > y ? x : y) : (x < y ? x : y))))
  const b = await getJson(`${KYBER}/route/build`, { method: 'POST', headers: { ...CLIENT, 'content-type': 'application/json' }, body: JSON.stringify({ routeSummary: rs, sender: from, recipient: onBehalfOf || from, slippageTolerance: slippage, deadline: Math.floor(Date.now() / 1000) + ROUTE_DEADLINE_S }) })
  const tx = b && b.data
  if (!tx || !ADDRESS.test(String(tx.routerAddress || '')) || !/^0x[0-9a-f]+$/i.test(String(tx.data || ''))) return stop(3, 'unavailable', 'The swap could not be built, so I do not buy.')
  if (String(tx.routerAddress).toLowerCase() !== KYBER_ROUTER) return stop(1, 'refused', "The built swap goes to a contract that is not the aggregator's router. Not signing that.")
  if (!calldataNames(tx.data, [address, onBehalfOf || from, USDC_BASE])) return stop(1, 'refused', 'The built swap does not name the contract I checked, the wallet it pays and USDC. Not signing that.')
  // The call read whole (adversarial review, 12.12): every field decoded, the bytes re-encoded to themselves, and each
  // field that can move the USDC or grant authority held to what live builds carry (router-call.mjs).
  const call = decodeSwapCall(tx.data)
  if (!call) return stop(1, 'refused', 'The built swap could not be read whole from its calldata. Not signing that.')
  if (call.feeReceivers.length || call.feeAmounts.length) return stop(1, 'refused', 'The built swap pays a fee to someone, which I never asked for. Not signing that.')
  const why = swapPolicyRefusal(call, { pools: routePools(rs) })
  if (why) return stop(1, 'refused', `The built swap does something this check does not allow (${why}). Not signing that.`)
  // The swap the calldata itself describes is the one held to the quote above: USDC in, the checked contract out, to the
  // wallet bought for, exactly the dollars asked, and at least the floor above, and the route at the slippage asked.
  const recipient = String(onBehalfOf || from).toLowerCase()
  const floorOut = outRaw * BigInt(10000 - slippage) / 10000n
  if (call.srcToken !== USDC_BASE || call.dstToken !== address || call.dstReceiver !== recipient || call.amount !== BigInt(amountIn)) return stop(1, 'refused', 'The built swap does not spend exactly the dollars asked, from USDC into the contract I checked, for the wallet it pays. Not signing that.')
  if (call.minReturnAmount < floorMin || call.minReturnAmount < floorOut) return stop(1, 'refused', 'The built swap accepts fewer tokens than the quote\'s minimum, the price limit or the checked route allows. Not signing that.')
  const approve = approveUsdc(tx.routerAddress, rs.amountIn)
  if (!approve) return stop(3, 'unavailable', 'The approval could not be built, so I do not buy.')
  // The final transactions, these exact bytes, run from the signer on Base (adversarial review, 12.12): the dry run of
  // step 5 was Proof of Stock's own swap for the wallet bought for, not this one, and not from this sender.
  const fin = await simulateFinal({ rpcUrl, fetchImpl, usdc: USDC_BASE, signer: from, recipient, token: address, router: KYBER_ROUTER, amountIn: BigInt(amountIn), approveData: approve.data, swapData: tx.data, minOut: call.minReturnAmount })
  step('final_sim', { from, recipient, result: fin.result, reason: fin.reason || null, funded: fin.funded ?? null })
  if (fin.result === 'refused') return stop(1, 'refused', `The built swap, run from ${from} on Base, does not do what was checked (${fin.reason}). Not signing that.`)
  if (fin.result !== 'ok') return stop(4, 'unverified', `The built swap could not be run from ${from} on Base (${fin.reason}): nothing verified, nothing handed over. The link above is yours to judge.`)
  say('agent', `Run from ${from} on Base just now: exactly ${ask.usd} USDC out, at least ${(Number(call.minReturnAmount) / 10 ** decimals).toFixed(6)} ${symbol} in${recipient !== from.toLowerCase() ? ` to ${recipient}` : ''}, nothing else moved or approved.`)
  say('agent', `Unsigned transaction for your wallet on Base (chain id ${BASE_CHAIN_ID}) to review and sign (first approve USDC to the router):`)
  say('', `to ${tx.routerAddress}, value 0, data ${tx.data.slice(0, 10)}... (${(tx.data.length - 2) / 2} bytes), max ${(slippage / 100).toFixed(2)}% slippage`)
  say('', `approve first: to ${approve.to} (USDC), data ${approve.data.slice(0, 10)}... for exactly ${ask.usd} USDC, not unlimited`)
  const built = { to: tx.routerAddress, value: '0', data: tx.data, chainId: BASE_CHAIN_ID }
  step('built', { tx: built, from, recipient: recipient || null, approve, address, symbol })
  return { code: 0, outcome: 'built', tx: built, link, address, symbol }
}

/**
 * The issuer's own price for a token, read from the issuer's public list by the agent itself: { status: 'ok', nav },
 * { status: 'none' } when the issuer lists it with no price (or does not list it), { status: 'unavailable' } when the
 * list cannot be read. Never throws.
 *
 * In a browser it is not asked at all: the issuers' APIs send no CORS headers, so the read could only fail, and on /demo
 * its CSP refusal was a console error on every run that reached the quote (canary, 16.12). Unavailable, as it would be.
 */
const IN_BROWSER = typeof globalThis.window !== 'undefined' && typeof globalThis.document !== 'undefined'
export async function issuerPrice (chain, address, { fetchImpl = globalThis.fetch, inBrowser = IN_BROWSER } = {}) {
  const issuer = ISSUER_OF[chain]
  if (!issuer) return { status: 'none' }
  if (inBrowser) return { status: 'unavailable' }
  const r = await readIssuerList(issuer, { fetchImpl })
  if (!r || !r.list) return { status: 'unavailable' }
  const nav = r.navs ? Number(r.navs.get(String(address).toLowerCase())) : NaN
  return Number.isFinite(nav) && nav > 0 && r.list.has(String(address).toLowerCase()) ? { status: 'ok', nav } : { status: 'none' }
}

// The page at /demo imports this file in a browser, where there is no process.
const isMain = globalThis.process?.argv?.[1] && import.meta.url === new URL('file://' + process.argv[1].replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')).href
if (isMain) {
  const args = process.argv.slice(2)
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] ?? '' : null }
  const handed = opt('--handed'), from = opt('--from')
  const request = args[0] || 'buy $20 of SNDK on Base'
  // The default run is the case the guard was built for: a look-alike of SNDKc that Proof of Stock flagged on Base.
  const r = await buyFlow({ request, handed: handed ?? (args[0] ? null : '0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703'), from })
  process.exit(r.code)
}
