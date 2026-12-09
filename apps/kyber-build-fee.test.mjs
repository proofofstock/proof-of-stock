// apps/kyber-build-fee.test.mjs: no KyberSwap build that carries a fee is dry-run (09.12). KyberSwap's route/build
// builds whatever fee the route summary it is sent names (extraFee), added or raised on the way, without a new route.
// We never ask for a fee, so a summary that names one is never sent to be built, and a build whose own fee lists are not
// empty is never run: the dry run is `unknown`, `build_has_fee`, and says so, instead of running it as the route quoted.
// Against the fake aggregator and node of apps/simulate/fake-world.mjs; no outside call.
//
// Run: node apps/kyber-build-fee.test.mjs
import fs from 'node:fs'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { createSimulator } from './stocks-simulate.mjs'
import { parseInput } from '../evm/core/stocks/simulate.mjs'
import { hasExtraFee, decodeKyberSwap } from './simulate/quote-kyberswap.mjs'
import { world, encodeKyberSwap, T, W, OTHER } from './simulate/fake-world.mjs'
import { KYBER_ROUTER } from '../packages/proofofstock-guard/examples/agent-buy.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW0 = Date.parse('2026-12-01T15:00:00Z')
const ONE_NODE = { STP_RPC_BASE_FALLBACK: 'off', STP_RPC_ROBINHOOD_FALLBACK: 'off' }
/** The site's own functions for one listed token (the shape apps/stocks-simulate.test.mjs hands in). */
function siteData (chain) {
  const snap = { at: 1 }
  return {
    snapshot: () => snap,
    find: () => ({ match: 'exact', matches: [] }),
    verify: (c, a) => ({ status: 'ok', body: a === T ? { listed: true, chain, address: T, issuer: chain === 'base' ? 'coinbase' : 'robinhood', symbol: 'TSLAc', impostor: null, passport: 'p' } : { listed: false, chain, address: a, symbol: null, impostor: null } }),
    listProof: () => ({ registry_hash: 'sha256:' + 'ab'.repeat(32) }),
    passport: async () => ({ status: 200, body: { issuer: { symbol: 'TSLAc', minted: chain === 'base' ? true : null, paused: [] }, reference: { kind: 'nav', price_usd: 100, updated_at: new Date(NOW0 - 60e3).toISOString(), age_s: 60, held: false }, market: { session: 'regular' }, notes: [] } }),
  }
}
async function run (wd) {
  const s = createSimulator({ data: siteData(wd.chain), fetchImpl: wd.fetchImpl, env: ONE_NODE, now: () => NOW0, log: () => {} })
  return s.run(parseInput({ chain: wd.chain, token: T, usd: 25, wallet: W }).input, { client: 'c1' })
}
const builds = (wd) => wd.requests.filter((r) => r.kind === 'aggregator' && r.path.endsWith('/route/build'))
const swapRuns = (wd) => wd.requests.filter((r) => r.kind === 'rpc' && ['eth_call', 'eth_estimateGas', 'eth_simulateV1'].includes(r.method) && JSON.stringify(r.params).toLowerCase().includes(KYBER_ROUTER.toLowerCase()))
const schema = JSON.parse(fs.readFileSync(new URL('../schemas/v2/simulate.schema.json', import.meta.url), 'utf8'))
const copy = { ...schema }; delete copy.$schema
const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv)
const valid = ajv.compile(copy)
// A summary that names a fee on the output, its own route adding up to it (the summary's amount is the route's, less the fee).
const FEE = 50000n
const feeSummary = (extraFee) => ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, amountOut: String(BigInt(rs.amountOut) - FEE), extraFee } } } })

console.log('the route summary: a fee named there is never built')
{
  check('hasExtraFee: none, KyberSwap\'s empty extraFee and a zero amount are no fee', !hasExtraFee({}) && !hasExtraFee({ extraFee: { feeAmount: '', chargeFeeBy: '', isInBps: false, feeReceiver: '' } }) && !hasExtraFee({ extraFee: { feeAmount: '0', chargeFeeBy: 'currency_out', feeReceiver: OTHER } }) && !hasExtraFee({ extraFee: null }))
  check('...an amount, a list of amounts, or an extraFee that is not an object is a fee', hasExtraFee({ extraFee: { feeAmount: '10', isInBps: true } }) && hasExtraFee({ extraFee: { feeAmount: '0,10' } }) && hasExtraFee({ extraFee: { feeAmount: 25 } }) && hasExtraFee({ extraFee: 'x' }))
  const wd = world('robinhood', { kyber: feeSummary({ feeAmount: String(FEE), chargeFeeBy: 'currency_out', isInBps: false, feeReceiver: OTHER }) })
  const r = await run(wd)
  check('a quote whose summary names a fee: it is still a quote (the fee counted in its amount), but its swap is never sent to be built', r.body.quote.result === 'ok' && builds(wd).length === 0, JSON.stringify(r.body.quote.reason))
  check('...and the dry run is unknown, build_has_fee, with nothing run on the router', r.body.simulation.result === 'unknown' && r.body.simulation.reason === 'build_has_fee' && swapRuns(wd).length === 0, JSON.stringify(r.body.simulation))
  check('...said in the summary', /could not be judged \(build_has_fee\)/.test(r.body.summary), r.body.summary)
  check('...and the answer validates against the schema', valid(r.body), JSON.stringify(valid.errors))
  const wz = world('robinhood', { kyber: ({ rs }) => ({ status: 200, body: { code: 0, data: { routeSummary: { ...rs, extraFee: { feeAmount: '', chargeFeeBy: '', isInBps: false, feeReceiver: '' } } } } }) })
  const rz = await run(wz)
  check('control: KyberSwap\'s empty extraFee is built and dry-run as before', builds(wz).length === 1 && rz.body.simulation.result === 'would_succeed', JSON.stringify(rz.body.simulation))
}

console.log('the build itself: fee lists that are not empty are never run')
{
  const ok = world('robinhood')
  const r0 = await run(ok)
  const d0 = decodeKyberSwap(encodeKyberSwap({ srcToken: T, dstToken: T, srcReceivers: [OTHER], srcAmounts: ['1'], dstReceiver: W, amount: '1', minReturnAmount: '1' }))
  check('control: a build with no fee lists is dry-run, would_succeed; the decoder reads both lists empty', r0.body.simulation.result === 'would_succeed' && swapRuns(ok).length > 0 && d0.feeReceivers.length === 0 && d0.feeAmounts.length === 0, JSON.stringify(r0.body.simulation))
  for (const [what, patch] of [
    ['a receiver and an amount in basis points', { feeReceivers: [OTHER], feeAmounts: ['25'], flags: 0x80 }],
    ['a receiver alone', { feeReceivers: [OTHER] }],
    ['an amount alone', { feeAmounts: ['50000'] }],
  ]) {
    const wd = world('robinhood', { buildPatch: patch })
    const r = await run(wd)
    check(`a build carrying a fee (${what}): unknown, build_has_fee, never run on the router`, r.body.simulation.result === 'unknown' && r.body.simulation.reason === 'build_has_fee' && builds(wd).length === 1 && swapRuns(wd).length === 0, JSON.stringify(r.body.simulation))
  }
  const base = world('base', { pools: {}, buildPatch: { feeReceivers: [OTHER], feeAmounts: ['25'], flags: 0x80 } })
  const rb = await run(base)
  check('on Base too, where KyberSwap is the primary: build_has_fee, not run', rb.body.quote.source === 'kyberswap' && rb.body.simulation.reason === 'build_has_fee' && swapRuns(base).length === 0, JSON.stringify(rb.body.simulation))
  check('...and the answer validates against the schema', valid(rb.body), JSON.stringify(valid.errors))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
