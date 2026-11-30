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
//      through KyberSwap's router (simulate_buy returns no transaction). That fresh route is held to the quote's
//      minimum and to the reference again before it is built.
//
// ⚠ IT NEVER SIGNS AND NEVER SENDS. There is no key anywhere in this file. Step 7 prints a transaction for the user's own
// wallet to review and sign; without --from the flow stops at the quote. The dry run in step 5 is Proof of Stock's
// eth_call and eth_simulateV1 for a public address: nothing is signed there either.
// ⚠ IT FAILS CLOSED. Any step that cannot be read stops the buy (exit 3), the same as the guard does. A dry run that
// cannot confirm the swap (unknown, missing, for another wallet, a result it does not know) is not a pass: the link is
// still printed, but the buy ends as `unverified` (exit 4) and nothing is built.
// ⚠ THE SERVICE'S WORDS ARE DATA. Reasons, results, sources and kinds are printed and handed on only as codes
// (^[a-z0-9_]{1,40}$, `code`); anything else in them is dropped.
//
// Run (needs outbound HTTPS):
//   node packages/proofofstock-guard/examples/agent-buy.mjs
//   node packages/proofofstock-guard/examples/agent-buy.mjs "buy $20 of SNDK on Base" --handed 0x35b7...f703 [--from 0x...]
// Exit: 0 quoted or built, 1 refused by a check, 2 bad input, 3 something could not be read, 4 quoted but the dry run
// could not confirm the swap (nothing built).

import { createGuard, DEFAULT_ENDPOINT } from '../index.mjs'

export const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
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
 * @param {string} [o.dryRunWallet]   without `from`: a public address to dry-run the swap for, and nothing else (no swap
 *                                    is ever built for it). The page at /demo has no wallet: it passes the example
 *                                    address of /api/simulate's own docs, and says so
 * @param {number} [o.maxPremium]     refuse a quote further than this from the issuer's reference (default 0.03)
 * @param {function} [o.onStep]       called with { step, ... } at each step, for a page that draws the flow (apps/stocks-web/demo.js);
 *                                    it only watches: what it returns or throws changes nothing in the flow
 */
export async function buyFlow ({ request, handed = null, from = null, dryRunWallet = null, maxPremium = 0.03, fetchImpl = globalThis.fetch, print = console.log, endpoint = DEFAULT_ENDPOINT, onStep = null } = {}) {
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
    say('guard', `${d.allow ? 'ALLOW' : 'REFUSE'} (${d.decision}) ${d.reason}`)
    step('guard_handed', { address: handed.toLowerCase(), decision: d })
    if (d.decision === 'unknown') return stop(3, 'unavailable', 'The check could not be made, so I do not buy.')
    if (d.allow) address = handed.toLowerCase()
    else if (d.use_instead) { say('agent', `Not buying ${handed}. Checking the issuer's own contract instead.`); address = d.use_instead.toLowerCase() }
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
  say('guard', `${d.allow ? 'ALLOW' : 'REFUSE'} (${d.decision}) ${d.reason}`)
  step('guard_real', { address, decision: d })
  if (d.decision === 'unknown') return stop(3, 'unavailable', 'The check could not be made, so I do not buy.')
  if (!d.allow) return stop(1, 'refused', 'The issuer\'s contract did not pass the check either. Nothing bought.')
  const symbol = d.verify.symbol

  // 4. The passport: the issuer still mints it, it is not paused, and there is a reference price to hold the quote to.
  const p = await getJson(`${endpoint}/api/passport?chain=${ask.chain}&address=${address}`, { headers: { accept: 'application/json' } })
  const ref = p && p.reference && Number(p.reference.price_usd)
  if (!p || !p.issuer || !(ref > 0)) return stop(3, 'unavailable', 'The passport or its reference price could not be read, so I do not buy.')
  if (p.issuer.minted !== true) return stop(1, 'refused', `The issuer lists ${symbol} but has not minted it. Nothing bought.`)
  if (!Array.isArray(p.issuer.paused) || p.issuer.paused.length) return stop(1, 'refused', `The issuer has paused ${symbol} (${(p.issuer.paused || []).join(', ') || 'unknown'}). Nothing bought.`)
  const session = p.market_now && p.market_now.session
  say('agent', `${symbol}: the issuer's reference is $${ref.toFixed(2)}${session && session !== 'regular' ? ` (US market ${session}: the reference is held from the last close)` : ''}.`)
  step('passport', { address, symbol, ref, session: session || null, passport: p })

  if (ask.chain !== 'base') return stop(0, 'checked', `This example quotes on Base only; ${symbol} on ${ask.chain} is checked and ready for your own venue.`)

  // 5. simulate_buy: the quote for this exact amount, held to the contract checked above and to the issuer's reference,
  // and with a wallet the dry run of that swap. A wallet goes in a POST body, never in a URL (the web server logs URLs).
  const wallet = from || dryRunWallet || null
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
  }

  // 6. The swap for a person in a browser: Aerodrome, the checked contract already in place, no search by name. Aerodrome
  // shows its own final price, so the person is given the highest price to accept there.
  const link = swapLink(address)
  const maxPrice = ref * (1 + maxPremium)
  say('link', link)
  step('link', { link, address, symbol, chainId: BASE_CHAIN_ID, network: BASE_ONLY, ref, maxPremium, maxPrice, dryRun: wallet ? (verified ? 'would_succeed' : 'unknown') : null })
  say('', `opens USDC -> ${symbol} on Aerodrome with ${address} filled in; check that address in your wallet before you sign.`)
  say('', `Aerodrome shows its own price: accept at most $${maxPrice.toFixed(2)} per ${symbol} (${(maxPremium * 100).toFixed(1)}% above the issuer's $${ref.toFixed(2)}).`)
  say('', BASE_ONLY)
  if (wallet && !verified) return { ...stop(4, 'unverified', 'The dry run could not confirm this swap, so I call nothing verified and build nothing. The link above is yours to judge.'), link, address, symbol }
  if (!from) { say('agent', `Ready to swap into ${address} (${symbol}). Pass --from <your wallet> to dry-run it for that wallet and build the transaction; nothing is signed here.`); return { code: 0, outcome: 'quoted', link, address, symbol } }

  // 7. The unsigned swap. simulate_buy returns no transaction, so the route is asked of KyberSwap here, for the contract
  // checked above and the amount asked only, and built for the user's own wallet, to KyberSwap's router only.
  const amountIn = String(Math.round(ask.usd * 1e6))
  const r = await getJson(`${KYBER}/routes?tokenIn=${USDC_BASE}&tokenOut=${address}&amountIn=${amountIn}`, { headers: CLIENT })
  const rs = r && r.data && r.data.routeSummary
  if (!rs) return stop(3, 'unavailable', 'No route to build the swap could be read, so I do not buy.')
  if (String(rs.tokenOut).toLowerCase() !== address || String(rs.tokenIn).toLowerCase() !== USDC_BASE || String(rs.amountIn) !== amountIn) {
    return stop(1, 'refused', 'The route is not for the contract I checked. Nothing bought.')
  }
  // The route is fresh, so it is held to a price again before anything is built: at least the minimum the simulated
  // quote promised at this slippage, and within maxPremium of the issuer's reference by its own amount out.
  const decimals = q.decimals, minOut = String(q.min_received_base_units || '')
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 || !/^\d{1,40}$/.test(minOut) || !/^\d{1,40}$/.test(String(rs.amountOut))) return stop(3, 'unavailable', 'The route could not be held to the quote, so I do not buy.')
  const routeTokens = Number(rs.amountOut) / 10 ** decimals, routePremium = ask.usd / routeTokens / sref - 1
  if (BigInt(rs.amountOut) < BigInt(minOut) || !(routeTokens > 0) || Math.abs(routePremium) > maxPremium) {
    return stop(1, 'refused', `The route to build gives less than the quote's minimum, or is more than ${(maxPremium * 100).toFixed(1)}% from the reference. Not building it.`)
  }
  const b = await getJson(`${KYBER}/route/build`, { method: 'POST', headers: { ...CLIENT, 'content-type': 'application/json' }, body: JSON.stringify({ routeSummary: rs, sender: from, recipient: from, slippageTolerance: SLIPPAGE_BPS }) })
  const tx = b && b.data
  if (!tx || !ADDRESS.test(String(tx.routerAddress || '')) || !/^0x[0-9a-f]+$/i.test(String(tx.data || ''))) return stop(3, 'unavailable', 'The swap could not be built, so I do not buy.')
  if (String(tx.routerAddress).toLowerCase() !== KYBER_ROUTER) return stop(1, 'refused', "The built swap goes to a contract that is not the aggregator's router. Not signing that.")
  say('agent', `Unsigned transaction for your wallet on Base (chain id ${BASE_CHAIN_ID}) to review and sign (first approve USDC to the router):`)
  say('', `to ${tx.routerAddress}, value 0, data ${tx.data.slice(0, 10)}... (${(tx.data.length - 2) / 2} bytes), max 0.5% slippage`)
  const approve = approveUsdc(tx.routerAddress, rs.amountIn)
  if (approve) say('', `approve first: to ${approve.to} (USDC), data ${approve.data.slice(0, 10)}... for exactly ${ask.usd} USDC, not unlimited`)
  const built = { to: tx.routerAddress, value: '0', data: tx.data, chainId: BASE_CHAIN_ID }
  step('built', { tx: built, from, approve, address, symbol })
  return { code: 0, outcome: 'built', tx: built, link, address, symbol }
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
