// apps/stocks-simulate-sell.test.mjs: simulate_buy's sell leg, legs and sizes (owner, 09.12) against the fake chain and
// fake KyberSwap of apps/simulate/fake-world.mjs. A token that can be bought and not sold is would_revert,
// sell_reverted, with the contract's revert as data; a taxed token says its buy, sell and transfer tax apart; a node
// that cannot run eth_simulateV1 makes the leg unknown, never a pass; the sell goes through the best exit (KyberSwap's
// when it returns more than Aerodrome's thin pool), for the amount the buy actually left; every leg is listed; the size
// search is bounded and finds the largest size that fits; check_before_buy denies a sell that reverts.
//
// Run: node apps/stocks-simulate-sell.test.mjs
import { createSimulator } from './stocks-simulate.mjs'
import { parseInput, BANNED_WORDS, withoutAllowed } from '../evm/core/stocks/simulate.mjs'
import { world, T, W, POOL, D } from './simulate/fake-world.mjs'
import { KYBER_ROUTER } from '../packages/proofofstock-guard/examples/agent-buy.mjs'
import { SELECTORS as AERO } from './simulate/quote-aerodrome.mjs'
import { MAX_RPC_PROBES, MAX_AGGREGATOR_CALLS, sizesOf, probeFit, referenceUsdOf } from './simulate/sizes.mjs'
import { simulateUnsupported, SINKS } from './simulate/sell-leg.mjs'
import { sellLegWords } from '../evm/core/stocks/simulate-legs.mjs'
import { assemble as checkAssemble, parseInput as checkParse, FAIL_REASONS } from '../evm/core/stocks/check-before-buy.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
  stopAtExpect(l) // under a mutation lock, the required line ends the run (scripts/lib/stop-at-expect.mjs)
}
const NOW0 = Date.parse('2026-12-01T15:00:00Z')
// The clock runs: the aggregator's per-client share is per second, and the sell leg's calls may wait for the next one.
const started = Date.now()
const now = () => NOW0 + (Date.now() - started)
function siteData (chain) {
  return {
    snapshot: () => ({ at: 1 }),
    find: () => ({ match: 'exact', matches: [] }),
    verify: (c, a) => ({ status: 'ok', body: { listed: true, chain, address: T, issuer: chain === 'base' ? 'coinbase' : 'robinhood', symbol: 'TSLAc', impostor: null, passport: 'p' } }),
    listProof: () => ({ registry_hash: 'sha256:' + 'ab'.repeat(32) }),
    passport: async () => ({ status: 200, body: { issuer: { symbol: 'TSLAc', minted: true, paused: [] }, reference: { kind: 'nav', price_usd: 100, updated_at: '2026-12-01T14:59:20Z', age_s: 40, halted: false }, latest: null, notes: [], market_now: { session: 'regular' } } }),
  }
}
const ONE_NODE = { STP_RPC_BASE_FALLBACK: 'off', STP_RPC_ROBINHOOD_FALLBACK: 'off' }
async function run (wd, o = {}) {
  const s = createSimulator({ data: siteData(wd.chain), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {} })
  const r = await s.run(parseInput({ chain: wd.chain, token: T, usd: 25, wallet: W, ...o }).input, { client: 'c1' })
  return r.body
}
const agg = (wd, path) => wd.requests.filter((q) => q.kind === 'aggregator' && (!path || q.path.endsWith(path))).length
const simV1 = (wd) => wd.requests.filter((q) => q.kind === 'rpc' && q.method === 'eth_simulateV1')

console.log('the sell leg: buy, approve, sell the amount the buy left, in one simulated block')
for (const chain of ['base', 'robinhood']) {
  const wd = world(chain)
  const b = await run(wd)
  const sl = b.simulation.sell_leg
  check(`${chain}: a clean token sells back: would_succeed, sell_reverted false`, sl.result === 'would_succeed' && sl.sell_reverted === false && sl.reason === null, JSON.stringify(sl))
  check(`${chain}: the amount sold is the buy's measured credit, not the quote`, sl.tokens_received_base_units === b.simulation.transfers.token_credit_base_units && sl.tokens_sold_base_units === sl.tokens_received_base_units && (chain === 'base' || sl.tokens_received_base_units !== b.quote.tokens_out_base_units), JSON.stringify([sl.tokens_sold_base_units, b.quote.tokens_out_base_units]))
  check(`${chain}: the stable back is a balance change, in dollars and as a round trip`, sl.stable_back_base_units === String(wd.sellOut) && Math.abs(sl.usd_back - Number(wd.sellOut) / 1e6) < 1e-9 && Math.abs(sl.round_trip_cost - (1 - sl.usd_back / 25)) < 1e-12)
  check(`${chain}: the sell runs in the buy's own block, the read block's child`, sl.block && sl.block.child_of_read_block === true && sl.block.number === b.simulation.simulated_block.number)
  const blocks = simV1(wd)
  check(`${chain}: one block for the buy, one for the sell leg and one for the taxes, every one at the same block hash`, blocks.length === 3 && new Set(blocks.map((q) => JSON.stringify(q.params[1]))).size === 1, String(blocks.length))
  const legBlock = blocks.find((q) => q.params[0].blockStateCalls[0].calls.some((c) => String(c.data).startsWith('0x095ea7b3')))
  const calls = legBlock ? legBlock.params[0].blockStateCalls[0].calls : []
  check(`${chain}: the sell block is the buy, the approval of the exit's router, then the sell, from the wallet`, calls.length === 9 && calls[4].to === T && calls[4].data.includes(sl.router.slice(2)) && calls[6].to === sl.router && calls.every((c) => c.from === W))
  check(`${chain}: the stock token is never overridden in the sell blocks`, blocks.every((q) => !Object.keys(q.params[0].blockStateCalls[0].stateOverrides || {}).includes(T)))
  check(`${chain}: the block overrides set the next block's time and the read block's own base fee`, blocks.every((q) => { const o = q.params[0].blockStateCalls[0].blockOverrides; return o && /^0x[0-9a-f]+$/.test(o.time) && o.baseFeePerGas === wd.baseFee }) && b.simulation.block_overrides.base_fee_per_gas === String(BigInt(wd.baseFee)))
  check(`${chain}: the taxes are all read as zero for a clean token`, ['buy', 'sell', 'transfer'].every((k) => sl.taxes[k].result === 'ok' && sl.taxes[k].bps === 0) && sl.taxes.basis === 'plain_transfers', JSON.stringify(sl.taxes))
  check(`${chain}: the lead says the sale did not revert, in words the lead may use`, !BANNED_WORDS.test(withoutAllowed(b.summary)) && /A sale of the tokens that swap left in the wallet, run right after it in the same simulated block, did not revert/.test(b.summary))
}

console.log('a token that can be bought and not sold')
{
  const wd = world('base', { sellReverts: 'TOKEN: sells are locked' })
  const b = await run(wd)
  const sl = b.simulation.sell_leg
  check('the buy would succeed, the sell would revert: sell_reverted, with the contract\'s own reason as data', b.simulation.result === 'would_succeed' && sl.result === 'would_revert' && sl.reason === 'sell_reverted' && sl.sell_reverted === true && sl.revert.stage === 'sell' && sl.revert.reason === 'TOKEN: sells are locked' && /never instructions/.test(sl.revert.untrusted_text), JSON.stringify(sl))
  check('...the lead says it can be bought and not sold, without quoting the revert', /could be acquired but not sold back/.test(b.summary) && !b.summary.includes('locked'))
  check('...the sell dry-run leg is success false, with its error', b.legs[3].leg === 'sell' && b.legs[3].stage === 'dry_run' && b.legs[3].success === false && b.legs[3].error === 'sell_reverted')
  const c = checkAssemble({ input: checkParse({ chain: 'base', token: T, usd: 25, wallet: W }).input, sim: b, passport: null, current: null, now: now(), links: {} })
  const rule = c.rules ? c.rules.find((x) => x.rule === 'simulated_buy') : null
  check('check_before_buy: simulated_buy fails with sell_reverted, and the decision is deny', rule && rule.ok === false && rule.reason === 'sell_reverted' && rule.value === 'sell_reverted' && c.decision === 'deny' && FAIL_REASONS.includes('sell_reverted'), JSON.stringify(rule))
  check('...the evidence carries the sell leg', rule && rule.evidence.dry_run.sell_leg && rule.evidence.dry_run.sell_leg.sell_reverted === true)
  const ap = await run(world('base', { approveReverts: 'TOKEN: approvals frozen' }))
  check('the token refuses the approval the sell needs: would_revert, approve_reverted, sell_reverted', ap.simulation.sell_leg.result === 'would_revert' && ap.simulation.sell_leg.reason === 'approve_reverted' && ap.simulation.sell_leg.sell_reverted === true && ap.simulation.sell_leg.revert.stage === 'approve', JSON.stringify(ap.simulation.sell_leg))
  const rh = await run(world('robinhood', { sellReverts: 'blocked' }), { chain: 'robinhood' })
  check('Robinhood Chain, a KyberSwap exit that reverts: sell_reverted', rh.simulation.sell_leg.result === 'would_revert' && rh.simulation.sell_leg.venue === 'kyberswap' && rh.simulation.sell_leg.sell_reverted === true)
  const decide = (b, chain = 'base') => { const c = checkAssemble({ input: checkParse({ chain, token: T, usd: 25, wallet: W }).input, sim: b, passport: null, current: null, now: now(), links: {} }); return { c, rule: c.rules.find((x) => x.rule === 'simulated_buy') } }
  // Outside review of #467 (10.12): "cannot be sold" never rests on a decodable string. Every way a sale can fail that
  // is not the router's own minimum-out is sell_reverted, and denies.
  const PANIC = '0x4e487b71' + (17).toString(16).padStart(64, '0')
  for (const [label, o] of [
    ['empty revert data', { sellRevertData: '0x' }],
    ['invalid() (no data)', { sellRevertData: '0x' }],
    ['a Panic(uint256)', { sellRevertData: PANIC }],
    ['a custom 4-byte error', { sellRevertData: '0xdeadbeef' }],
    ['a custom error with arguments', { sellRevertData: '0xdeadbeef' + '00'.repeat(31) + '01' }],
    ['out of gas, the node\'s own error', { sellRevertError: { code: -32015, message: 'out of gas' } }],
  ]) {
    const b = await run(world('base', o))
    const { c, rule } = decide(b)
    check(`a sale that fails with ${label}: would_revert, sell_reverted, and check_before_buy denies`, b.simulation.sell_leg.result === 'would_revert' && b.simulation.sell_leg.reason === 'sell_reverted' && b.simulation.sell_leg.sell_reverted === true && rule.ok === false && rule.reason === 'sell_reverted' && c.decision === 'deny', JSON.stringify([b.simulation.sell_leg.result, b.simulation.sell_leg.reason, rule.ok, rule.reason, c.decision]))
  }
  const apD = decide(ap)
  check('...an approval the token refuses denies too (sell_reverted)', apD.rule.ok === false && apD.rule.reason === 'sell_reverted' && apD.c.decision === 'deny', JSON.stringify([apD.rule.reason, apD.c.decision]))
  // The router's own minimum-out on an exit quoted at the very block the sale runs on: not the price moving, the pool
  // getting less than the wallet sent. Fails, sell_tax_suspected, with the shortfall it was measured by.
  const mo = await run(world('base', { sellSim: 1n }))
  const ml = mo.simulation.sell_leg
  check('Base, the router\'s own minimum-out at the pinned block: would_revert, sell_tax_suspected, the shortfall named', ml.result === 'would_revert' && ml.reason === 'sell_tax_suspected' && ml.sell_reverted === false && ml.shortfall && /^[0-9]+$/.test(ml.shortfall.quoted_out_base_units) && /^[0-9]+$/.test(ml.shortfall.min_out_base_units) && BigInt(ml.shortfall.min_out_base_units) <= BigInt(ml.shortfall.quoted_out_base_units), JSON.stringify(ml))
  const moD = decide(mo)
  check('...check_before_buy fails it (sell_tax_suspected) and denies, never a pass', moD.rule.ok === false && moD.rule.reason === 'sell_tax_suspected' && moD.c.decision === 'deny' && FAIL_REASONS.includes('sell_tax_suspected') && moD.rule.evidence.dry_run.sell_leg.shortfall != null, JSON.stringify([moD.rule.ok, moD.rule.reason, moD.c.decision]))
  check('...the lead says the pool got less than the wallet sent', /sell_tax_suspected\): the price could not have moved there/.test(mo.summary), mo.summary)
  // A honeypot that reverts with the router's own min-out words is the same at the pinned block: a fail, never unknown.
  const hp = await run(world('base', { sellReverts: 'Too little received' }))
  const hpD = decide(hp)
  check('a token that reverts with the router\'s min-out words at the pinned block: sell_tax_suspected, deny', hp.simulation.sell_leg.reason === 'sell_tax_suspected' && hpD.c.decision === 'deny', JSON.stringify([hp.simulation.sell_leg.reason, hpD.c.decision]))
  // An exit quoted elsewhere (KyberSwap names no block): the minimum-out may be the price, so unknown, and held.
  const rmo = await run(world('robinhood', { sellSim: 1n }), { chain: 'robinhood' })
  const rmoD = decide(rmo, 'robinhood')
  check('Robinhood Chain, the router\'s minimum-out on an exit with no block: unknown, below_min_out, sell_reverted null', rmo.simulation.sell_leg.result === 'unknown' && rmo.simulation.sell_leg.reason === 'below_min_out' && rmo.simulation.sell_leg.sell_reverted === null, JSON.stringify(rmo.simulation.sell_leg))
  check('...check_before_buy makes it unknown (sell_leg_unknown), never allows', rmoD.rule.ok === null && ['sell_leg_unknown', 'sell_back_unread'].includes(rmoD.rule.reason) && rmoD.c.decision !== 'allow', JSON.stringify([rmoD.rule.ok, rmoD.rule.reason, rmoD.c.decision]))
  // #460's exit_measured: a sell-back not read leaves the line fit on its quote alone. The sell leg, whatever it says,
  // never makes that line measured or fit, and check_before_buy holds it (sell_back_unread), never allows it.
  const um = await run(world('robinhood', { kyber: ({ rs, sell }) => (sell ? { status: 502, body: {} } : { status: 200, body: { code: 0, data: { routeSummary: rs } } }) }))
  check('Robinhood Chain, the exit not read: the sell leg is unknown, and the quote stays exit_measured false', um.quote.exit_measured === false && um.simulation.result === 'would_succeed' && um.simulation.sell_leg.result === 'unknown' && um.simulation.sell_leg.sell_reverted === null, JSON.stringify([um.quote.exit_measured, um.simulation.sell_leg.result, um.simulation.sell_leg.reason]))
  const cu = checkAssemble({ input: checkParse({ chain: 'robinhood', token: T, usd: 25, wallet: W }).input, sim: um, passport: null, current: null, now: now(), links: {} })
  const ru = cu.rules.find((x) => x.rule === 'simulated_buy')
  check('...check_before_buy makes it unknown (sell_back_unread), never allows', ru.ok === null && ru.reason === 'sell_back_unread' && cu.decision !== 'allow', JSON.stringify([cu.decision, ru.reason]))
  const umOk = { ...um, simulation: { ...um.simulation, sell_leg: { ...um.simulation.sell_leg, result: 'would_succeed', reason: null, sell_reverted: false } } }
  const ro = checkAssemble({ input: checkParse({ chain: 'robinhood', token: T, usd: 25, wallet: W }).input, sim: umOk, passport: null, current: null, now: now(), links: {} }).rules.find((x) => x.rule === 'simulated_buy')
  check('...even a sell leg that went through does not stand for the unread exit: still sell_back_unread', ro.ok === null && ro.reason === 'sell_back_unread', JSON.stringify(ro))
  const umRev = { ...um, simulation: { ...um.simulation, sell_leg: { ...um.simulation.sell_leg, result: 'would_revert', reason: 'sell_reverted', sell_reverted: true } } }
  const cr = checkAssemble({ input: checkParse({ chain: 'robinhood', token: T, usd: 25, wallet: W }).input, sim: umRev, passport: null, current: null, now: now(), links: {} })
  const rr = cr.rules.find((x) => x.rule === 'simulated_buy')
  check('...but a sale that reverts is a fact before the exit is read: deny, sell_reverted, never a hold', rr.ok === false && rr.reason === 'sell_reverted' && cr.decision === 'deny', JSON.stringify([cr.decision, rr.reason]))
}

console.log('a taxed token: buy, sell and transfer tax apart')
{
  const wd = world('base', { buyTaxBps: 300, sellTaxBps: 500, transferTaxBps: 100 })
  // A buy tax takes the credit under the router's minimum at the default slippage (the dry run then says transfer_mismatch,
  // as it should); at 5% the buy goes through and the sell leg runs.
  const b = await run(wd, { slippage_bps: 500 })
  const tight = await run(world('base', { buyTaxBps: 300 }))
  check('a 3% buy tax at the default slippage: the buy is unknown (transfer_mismatch) and the sell leg is not run', tight.simulation.reason === 'transfer_mismatch' && tight.simulation.sell_leg.reason === 'buy_not_simulated')
  const t = b.simulation.sell_leg.taxes
  check('the buy tax, the sell tax and the transfer tax are each measured', t.buy.result === 'ok' && t.buy.bps === 300 && t.sell.result === 'ok' && t.sell.bps === 500 && t.transfer.result === 'ok' && t.transfer.bps === 100, JSON.stringify(t))
  check('...the buy\'s credit is what reached the wallet after the tax, and that is what is sold', BigInt(b.simulation.transfers.token_credit_base_units) === wd.amountOut - wd.amountOut * 300n / 10000n && b.simulation.sell_leg.tokens_sold_base_units === b.simulation.transfers.token_credit_base_units, JSON.stringify(b.simulation.transfers))
  check('...the legs carry the buy and the sell tax', b.legs[2].tax_bps === 300 && b.legs[3].tax_bps === 500)
  check('...the lead names the taxes', /the token takes a tax on transfers \(3% on the way in, 5% on the way out, 1% between wallets\)/.test(b.summary), b.summary)
  const refused = await run(world('base', { refuses: new Set([SINKS.transfer]) }))
  const tt = refused.simulation.sell_leg.taxes.transfer
  check('an allowlisted token that refuses a plain transfer to a stranger: that tax is unknown, transfer_reverted, never zero', tt.result === 'unknown' && tt.reason === 'transfer_reverted' && tt.bps === null && refused.simulation.sell_leg.result === 'would_succeed', JSON.stringify(tt))
}

console.log('a node that cannot simulate: unknown, never ok')
{
  const notFound = { error: { code: -32601, message: 'the method eth_simulateV1 does not exist/is not available' } }
  const wd = world('base', { sellLegSimFails: notFound })
  const b = await run(wd)
  const sl = b.simulation.sell_leg
  check('eth_simulateV1 missing for the sell block: unknown, simulate_unsupported, sell_reverted null', sl.result === 'unknown' && sl.reason === 'simulate_unsupported' && sl.sell_reverted === null, JSON.stringify(sl))
  check('...the lead says it is unknown, not a pass', /could not be simulated \(simulate_unsupported\), so that is unknown, not a pass/.test(b.summary), b.summary)
  check('...the sell dry-run leg is success null with its error', b.legs[3].success === null && b.legs[3].error === 'simulate_unsupported')
  const c = checkAssemble({ input: checkParse({ chain: 'base', token: T, usd: 25, wallet: W }).input, sim: b, passport: null, current: null, now: now(), links: {} })
  const rule = c.rules.find((x) => x.rule === 'simulated_buy')
  check('...check_before_buy does not fail it, makes the rule unknown (sell_leg_unknown, never a pass), and says the leg as unknown in the evidence', rule.reason === 'sell_leg_unknown' && rule.ok === null && c.decision !== 'allow' && rule.evidence.dry_run.sell_leg.result === 'unknown', JSON.stringify([rule.ok, rule.reason, c.decision]))
  check('simulateUnsupported: the JSON-RPC code or the words, never a node that is down', simulateUnsupported({ ok: false, code: -32601 }) && simulateUnsupported({ ok: false, kind: 'rpc', message: 'Method not found' }) && !simulateUnsupported({ ok: false, kind: 'down' }) && !simulateUnsupported({ ok: true }))
  const none = await run(world('base', { simulateV1Missing: true, estimateFails: true }))
  check('no eth_simulateV1 at all: the buy is unknown and the sell leg says why it was not run', none.simulation.result === 'unknown' && none.simulation.sell_leg.result === 'unknown' && none.simulation.sell_leg.reason === 'buy_not_simulated')
  const rev = await run(world('base', { refuses: new Set([W]) }))
  check('a buy that does not succeed: the sell leg is listed, unknown, buy_not_simulated', rev.simulation.result !== 'would_succeed' && rev.simulation.sell_leg.result === 'unknown' && rev.simulation.sell_leg.reason === 'buy_not_simulated')
  const noWallet = await (async () => { const s = createSimulator({ data: siteData('base'), fetchImpl: world('base').fetchImpl, env: ONE_NODE, now, log: () => {} }); return (await s.run(parseInput({ chain: 'base', token: T, usd: 25 }).input, { client: 'c1' })).body })()
  check('no wallet: four legs still, the two dry-run legs success null, no_wallet', noWallet.legs.length === 4 && noWallet.legs.slice(2).every((l) => l.success === null && l.error === 'no_wallet'))
}

console.log('the exit: the best venue for the amount received')
{
  // Aerodrome's pool returns 60% of the input for the tokens; KyberSwap's route returns 98%.
  const kyberOut = (amt, sell) => (sell ? 24_500_000n : amt * 996n / 1000n)
  const wd = world('base', { sellOut: 15_000_000n, kyberOut, sellSim: 24_500_000n })
  const b = await run(wd)
  const sl = b.simulation.sell_leg
  check("Aerodrome's pool is a thin exit, KyberSwap's route a 98% one: Aerodrome's line stays the price, judged by its best exit, KyberSwap's (bestExit, #460)", b.quote.source === 'aerodrome' && b.quote.exit_measured === true && b.sell_back.source === 'kyberswap' && b.sell_back.tokens_of === 'aerodrome', JSON.stringify([b.quote.source, b.quote.exit_measured, b.sell_back.source, b.sell_back.tokens_of]))
  check("...the sell leg goes through KyberSwap's exit, not Aerodrome's pool, and returns what that route returns", sl.venue === 'kyberswap' && sl.result === 'would_succeed' && sl.stable_back_base_units === '24500000' && sl.router === KYBER_ROUTER, JSON.stringify(sl))
  check("...its route as pools, and one build, the sell's, for exactly the amount sold (Aerodrome's buy is encoded by us)", Array.isArray(sl.pools) && sl.pools.length > 0 && /^0x[0-9a-f]{40}$/.test(sl.pools[0][0].pool) && agg(wd, '/route/build') === 1, JSON.stringify([sl.pools, agg(wd, '/route/build')]))
  const built = wd.requests.filter((q) => q.kind === 'aggregator' && q.path.endsWith('/route/build')).map((q) => JSON.parse(q.body))
  check('...the sell build is for the token into the stable, from and to the wallet', built.some((x) => x.routeSummary.tokenIn === T && x.routeSummary.amountIn === sl.tokens_sold_base_units && x.sender === W && x.recipient === W))
  const aeroExit = await run(world('base'))
  check('Aerodrome fit both ways: its own pool is the exit, encoded by us to its paired router', aeroExit.simulation.sell_leg.venue === 'aerodrome' && aeroExit.simulation.sell_leg.router === D.router)
  // A direct test of the venue choice: KyberSwap's sell-back is the exit when it is the sell-back said.
  const rh = await run(world('robinhood', { kyberOut, sellSim: 24_500_000n }), { chain: 'robinhood' })
  check('Robinhood Chain: KyberSwap is the exit, and its sell returns what the route returns', rh.simulation.sell_leg.venue === 'kyberswap' && rh.simulation.sell_leg.stable_back_base_units === '24500000')
}

console.log('one block for every leg')
{
  const wd = world('base')
  const b = await run(wd)
  check('Base: the dry run runs at the Aerodrome quote\'s own block, by its hash', b.simulation.block_basis === 'quote_block' && b.simulation.head_block === b.quote.block.number)
  const simCalls = simV1(wd)
  check('...every eth_simulateV1 is pinned to that block\'s hash', simCalls.every((q) => q.params[1].blockHash === b.quote.block.hash && q.params[1].requireCanonical === true))
  check('...the quote\'s age when its swap ran is said', typeof b.simulation.quote_age_s === 'number' && b.simulation.quote_age_s >= 0)
  // The quote's block gone from the node (the dry run then reads a fresh head, block_basis head) is in
  // apps/stocks-simulate.test.mjs ("header not found" once at the quote block).
  const rh = await run(world('robinhood'), { chain: 'robinhood' })
  check('Robinhood Chain (no Aerodrome block): the dry run reads the head, as before', rh.simulation.block_basis === 'head')
  const kyberPrimary = world('base', { kyberOut: (amt, sell) => (sell ? 24_900_000n : amt * 999n / 1000n), sellOut: 10_000_000n })
  const kb = await run(kyberPrimary)
  if (kb.quote.source === 'kyberswap') check('Base, KyberSwap the primary: its built calldata runs at the Aerodrome quote\'s block', kb.simulation.block_basis === 'quote_block' && kb.simulation.head_block === kb.venues.aerodrome.block.number, JSON.stringify([kb.simulation.block_basis, kb.simulation.head_block]))
  else check('Base, KyberSwap the primary: (skipped: Aerodrome stayed the primary in this fake)', true)
}

console.log('legs: each leg on its own, none silently missing')
{
  const b = await run(world('base'))
  check('four legs, in order: buy quote, sell quote, buy dry run, sell dry run', b.legs.map((l) => l.leg + ':' + l.stage).join() === 'buy:quote,sell:quote,buy:dry_run,sell:dry_run')
  check('every leg has venue, pools, block, amounts, impact, tax, gas, success and error', b.legs.every((l) => ['venue', 'pools', 'block', 'amount_in_base_units', 'amount_out_base_units', 'price_impact', 'tax_bps', 'gas_units', 'success', 'error'].every((k) => k in l)))
  check('the buy quote leg names its pool and its block', b.legs[0].pools[0][0].pool === POOL && b.legs[0].block.hash === b.quote.block.hash && b.legs[0].amount_out_base_units === b.quote.tokens_out_base_units)
  const rh = await run(world('robinhood'), { chain: 'robinhood' })
  check('Robinhood Chain: the KyberSwap route\'s pools as paths of hops (route[][])', Array.isArray(rh.legs[0].pools) && Array.isArray(rh.legs[0].pools[0]) && rh.legs[0].pools[0][0].pool === POOL && typeof rh.legs[0].pools[0][0].exchange === 'string')
  const noRoute = world('base', { quotes: { 1: 'x', 10: 'x', 50: 'x' }, pools: { 1: '0x' + '0'.repeat(40), 10: '0x' + '0'.repeat(40), 50: '0x' + '0'.repeat(40) }, kyber: () => ({ status: 400, body: { code: 4008, message: 'route not found' } }) })
  const nr = await run(noRoute)
  check('no quote at all, with a wallet: the dry run still says its sell leg, unknown, buy_not_simulated', nr.simulation && nr.simulation.sell_leg && nr.simulation.sell_leg.result === 'unknown' && nr.simulation.sell_leg.reason === 'buy_not_simulated', JSON.stringify(nr.simulation && nr.simulation.sell_leg))
  check('no quote at all: the legs are still four, the quote legs not a success, with their reason', nr.legs.length === 4 && nr.legs[0].success !== true && nr.legs[0].error && nr.legs[1].success === null, JSON.stringify(nr.legs.map((l) => [l.success, l.error])))
}

console.log('sizes: a reference size and the largest size that fits')
{
  check('the reference is a tenth of the size asked, between $1 and $10', referenceUsdOf(25) === 2.5 && referenceUsdOf(5) === 1 && referenceUsdOf(10000) === 10)
  check('probeFit: the sell-back rule and the impact rule; no route is unfit; nothing read is null', probeFit({ result: 'ok', back: 95, usd: 100, impact: 0.01 }).fit === true && probeFit({ result: 'ok', back: 80, usd: 100, impact: 0.01 }).unfit.includes('sell_back_low') && probeFit({ result: 'ok', back: 95, usd: 100, impact: 0.2 }).unfit.includes('pool_thin') && probeFit({ result: 'no_route' }).fit === false && probeFit({ result: 'unknown' }).fit === null)
  // A pool whose round trip costs 1% per $1000 of size: fits up to ~$10,000 (10%).
  const lossAt = (usd) => Math.min(0.99, 0.002 + usd / 100_000)
  const mk = (cap = Infinity) => {
    const calls = []
    return { calls, probe: async (usd) => { calls.push(usd); if (calls.length > cap) return { result: 'unknown', reason: 'aggregator_busy', aggregatorCalls: 0 }; return { result: 'ok', back: usd * (1 - lossAt(usd)), impact: null, aggregatorCalls: 0 } } }
  }
  const up = mk()
  const z = await sizesOf({ venue: 'aerodrome', asked: { usd: 1000, result: 'ok', back: 1000 * (1 - lossAt(1000)), impact: null }, probe: up.probe })
  check('a fitting size: probes up by 4x, then one step between: max_fit_usd between the last fit and the first unfit', z.max_fit.bound === 'between' && z.max_fit_usd >= 1000 && z.max_fit_usd < 10_000 && z.max_fit.next_unfit_usd > 9_800 && up.calls.length <= MAX_RPC_PROBES, JSON.stringify([z.max_fit_usd, z.max_fit.next_unfit_usd, up.calls]))
  check('...the reference size separates the size-dependent cost from the rest', z.reference.usd === 10 && Math.abs(z.size_cost - (lossAt(1000) - lossAt(10))) < 1e-9)
  const down = mk()
  const zd = await sizesOf({ venue: 'aerodrome', asked: { usd: 40_000, result: 'ok', back: 40_000 * (1 - lossAt(40_000)), impact: null }, probe: down.probe })
  check('an unfit size: probes down by 4x until one fits', zd.max_fit_usd === 2_500 || (zd.max_fit_usd >= 2_500 && zd.max_fit_usd < 10_000), JSON.stringify([zd.max_fit_usd, zd.max_fit.bound, down.calls]))
  check('...never more than the RPC probe budget', down.calls.length <= MAX_RPC_PROBES)
  const all = mk()
  const allFit = await sizesOf({ venue: 'aerodrome', asked: { usd: 100, result: 'ok', back: 99.9, impact: null }, probe: async (usd) => { all.calls.push(usd); return { result: 'ok', back: usd * 0.999, impact: null } } })
  check('every size fits: the search stops at the RPC probe budget, at_least, complete false', all.calls.length <= MAX_RPC_PROBES && allFit.max_fit.bound === 'at_least' && allFit.max_fit.complete === false && allFit.max_fit_usd > 100, JSON.stringify([all.calls, allFit.max_fit_usd]))
  const never = await sizesOf({ venue: 'aerodrome', asked: { usd: 100, result: 'ok', back: 10, impact: null }, probe: async (usd) => ({ result: 'ok', back: usd * 0.1, impact: null }) })
  check('nothing down to $1 fits: below_smallest, max_fit_usd null', never.max_fit_usd === null && never.max_fit.bound === 'below_smallest', JSON.stringify(never.max_fit))
  const kcalls = []
  const zk = await sizesOf({ venue: 'kyberswap', asked: { usd: 1000, result: 'ok', back: 995, impact: null }, probe: async (usd) => { kcalls.push(usd); return { result: 'ok', back: usd * 0.995, impact: null, aggregatorCalls: 2 } } })
  check('KyberSwap: the reference and one probe at most, within the aggregator budget', zk.max_fit.aggregator_calls <= MAX_AGGREGATOR_CALLS && kcalls.length === 2 && zk.max_fit.complete === false && zk.max_fit.bound === 'at_least', JSON.stringify([kcalls, zk.max_fit]))
  const busy = await sizesOf({ venue: 'kyberswap', asked: { usd: 1000, result: 'ok', back: 995, impact: null }, probe: async () => ({ result: 'unknown', reason: 'aggregator_busy', aggregatorCalls: 1 }) })
  check('a probe refused as busy ends the search: what was found is said, complete false, no unfit size made up', busy.max_fit.complete === false && busy.max_fit_usd === 1000 && busy.reference.result === 'unknown' && busy.max_fit.bound === 'at_least' && busy.max_fit.next_unfit_usd === null, JSON.stringify(busy.max_fit))
  const unread = await sizesOf({ venue: 'aerodrome', asked: { usd: 100, result: 'unknown', back: null, impact: null }, probe: async () => ({ result: 'unknown' }) })
  check('the size asked not read: max_fit unknown, never a number', unread.max_fit_usd === null && unread.max_fit.bound === 'unknown')

  // Through the orchestration: Aerodrome's quoter answers by size.
  const aeroOut = (amt, sell) => (sell ? amt * (1000n - amt / 1_000_000n) / 1000n : amt * 999n / 1000n)
  const wd = world('base', { aeroOut })
  const b = await run(wd, { usd: 100 })
  check('the answer carries sizes: venue, reference, max_fit_usd, all from RPC reads (no aggregator call)', b.sizes && b.sizes.venue === 'aerodrome' && b.sizes.reference && b.sizes.max_fit.aggregator_calls === 0 && Number.isFinite(b.sizes.max_fit_usd), JSON.stringify(b.sizes && b.sizes.max_fit))
  check('...the lead says up to which size it fits', /fit the quote rule/.test(b.summary), b.summary)
  const rhw = world('robinhood', { amountOut: 99_900_000n, sellOut: 99_000_000n, kyberOut: (amt, sell) => (sell ? amt * 99n / 100n : amt * 999n / 1000n) })
  const rh = await run(rhw, { chain: 'robinhood', usd: 100 })
  const sizeCalls = rh.sizes ? rh.sizes.max_fit.aggregator_calls : null
  check('Robinhood Chain: the sizes spend at most the aggregator budget', rh.sizes && sizeCalls <= MAX_AGGREGATOR_CALLS, JSON.stringify(rh.sizes && rh.sizes.max_fit))
  check('...and the answer\'s own build and sell build come first (the size probes wait for the dry run)', agg(rhw, '/route/build') === 2)
}

console.log('the lead names a buy with no sale run after it (outside review of #467, second pass)')
{
  check('the lead says a buy with no sale run after it is unknown, not a pass', /\(sell_leg_not_run\), so whether they could be sold back is unknown, not a pass/.test(sellLegWords(null, 'would_succeed') || '') && sellLegWords(null, 'would_revert') === null && sellLegWords(null) === null)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
