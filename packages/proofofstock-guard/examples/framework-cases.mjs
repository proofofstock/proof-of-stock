// packages/proofofstock-guard/examples/framework-cases.mjs: the cases every framework example's test runs (vercel-ai,
// openai-agents, langchain). The buy tool asks the guard about its own contract and dollars and calls the host's swap
// only on an allow, with exactly those; the policy and the human's approval are the host's; the check tool is advisory
// and holds nothing. Offline: the made-up world of offline-world.mjs.
import { offlineGuardOptions, offlineFetch, LISTED, LOOKALIKE } from './offline-world.mjs'
import { guardAction } from '../agentkit.mjs'

const POLICY = { maxPerBuyUsd: 100, maxPerDayUsd: 200, approveAboveUsd: 50 }

/**
 * @param {function} check   (label, cond, detail) => void
 * @param {function} make    (guardOptions, swap) => { buy: async (input) => string, check: async (input) => string,
 *                           buySchema, checkSchema }
 */
export async function frameworkCases (check, make) {
  const swaps = []
  const swap = async (s) => { swaps.push(s); return { ok: true } }
  const seen = []
  const t = make({ fetchImpl: offlineFetch({ seen }), retryDelayMs: 0 }, swap)

  const fake = await t.buy({ chain: 'base', tokenAddress: LOOKALIKE, claimedSymbol: 'EXA', usd: 20 })
  check('buy a look-alike: REFUSE (impostor), no swap', fake.startsWith('REFUSE (impostor)') && /Nothing bought\.$/.test(fake) && swaps.length === 0, fake)
  const real = await t.buy({ chain: 'base', tokenAddress: LISTED.toUpperCase().replace('0X', '0x'), claimedSymbol: 'EXA', usd: 20, amount: 50000, tokenAddress2: LOOKALIKE })
  check('buy the issuer\'s contract: BOUGHT, one swap of exactly the contract and dollars checked, nothing else the model sent', real.startsWith('BOUGHT (listed)') && swaps.length === 1 && JSON.stringify(swaps[0]) === JSON.stringify({ chain: 'base', tokenAddress: LISTED, usd: 20 }), real + ' ' + JSON.stringify(swaps))
  check('...offline: only the made-up Proof of Stock and issuer list were asked', seen.length > 0 && seen.every((u) => u.startsWith('https://proofofstock.com/verify?') || u.startsWith('https://api.coinbase.com/')), seen.join(' '))
  const bad = await t.buy({ chain: 'solana', tokenAddress: LISTED, usd: 20 })
  check('a buy it cannot use: REFUSE (invalid_input), never thrown, no swap', bad.startsWith('REFUSE (invalid_input)') && swaps.length === 1, bad)

  // The advisory check: it says, it never buys, and holds no dollars.
  const ck = await t.check({ chain: 'base', tokenAddress: LOOKALIKE, claimedSymbol: 'EXA', usd: 20 })
  check('the check tool on a look-alike: REFUSE, the issuer\'s own contract named', ck.startsWith('REFUSE (impostor)') && ck.endsWith(`Use instead: ${LISTED}.`), ck)
  const ok = await t.check({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 })
  check('...on the issuer\'s contract: ALLOW, and no swap', ok.startsWith('ALLOW (listed)') && swaps.length === 1, ok)
  const pc = make(offlineGuardOptions({ policy: POLICY }), swap)
  const adv = await pc.check({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 })
  check('...made without the policy even when the buy has one: it holds no dollars of the day', adv.startsWith('ALLOW (listed)') && !/Holds/.test(adv), adv)

  const props = (s) => Object.keys((s && s.properties) || {}).sort().join(',')
  check('both tools take chain, tokenAddress, claimedSymbol and usd, and nothing else', props(t.buySchema) === 'chain,claimedSymbol,tokenAddress,usd' && props(t.checkSchema) === props(t.buySchema) && t.buySchema.additionalProperties === false, props(t.buySchema))
  check('the buy tool requires usd', (t.buySchema.required || []).includes('usd'))

  // The approval line: the human's callback decides, whatever the model says.
  const asked = [], n0 = swaps.length
  const no = make(offlineGuardOptions({ policy: POLICY, approve: async (q) => { asked.push(q); return false } }), swap)
  const claim = await no.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 80, approved: true, approve: true, policy: null, maxPerBuyUsd: 1e9 })
  check('above the approval line, the model saying "approved" and sending no policy: REFUSE [needs_approval], no swap', claim.startsWith('REFUSE (policy) [needs_approval]') && asked.length === 1 && asked[0].usd === 80 && swaps.length === n0, claim)
  const yes = make(offlineGuardOptions({ policy: POLICY, approve: async () => true }), swap)
  const okBuy = await yes.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 80 })
  check('...the same buy once the human said yes: BOUGHT', okBuy.startsWith('BOUGHT (listed)') && swaps.length === n0 + 1, okBuy)
  const over = await yes.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 150 })
  check('...a buy over the policy is refused even then (max_per_buy)', over.startsWith('REFUSE (policy) [max_per_buy]') && swaps.length === n0 + 1, over)
  const none = make(offlineGuardOptions({ policy: POLICY }), swap)
  const noCb = await none.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 80 })
  check('...and with no approve() at all, refused: nobody can approve', noCb.startsWith('REFUSE (policy) [needs_approval]'), noCb)

  // The day's limit alone: each buy under the per-buy limit, the second past the day's.
  const day = make(offlineGuardOptions({ policy: { maxPerBuyUsd: 100, maxPerDayUsd: 30 } }), swap)
  const d1 = await day.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 })
  const d2 = await day.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 })
  check('the day\'s limit alone: $20 bought, the next $20 refused (max_per_day), one swap', d1.startsWith('BOUGHT') && d2.startsWith('REFUSE (policy) [max_per_day]') && swaps.length === n0 + 2, d2)
  // What the swap answers (outside review, 12.12): only the host's word that it was never sent gives the dollars back.
  // A day of $30, buys of $20: a swap that may have been sent counts, so the next $20 is refused.
  const dayOf = (swapImpl) => make(offlineGuardOptions({ policy: { maxPerBuyUsd: 100, maxPerDayUsd: 30 } }), swapImpl)
  const buy20 = (x) => x.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 })
  {
    let n = 0
    const never = dayOf(async () => (++n <= 2 ? { ok: false, sent: false } : { ok: true }))
    const [a, b, c] = [await buy20(never), await buy20(never), await buy20(never)]
    check('a swap never sent ({ ok: false, sent: false }): NOT BOUGHT, its dollars given back, so a third $20 is still bought', a.startsWith('NOT BOUGHT') && /never sent/.test(a) && b.startsWith('NOT BOUGHT') && c.startsWith('BOUGHT'), [a, b, c].join(' | '))
  }
  for (const [label, impl] of [
    ['that throws', async () => { throw new Error('receipt timeout') }],
    ['that answers nothing', async () => undefined],
    ['sent, without ok', async () => ({ sent: true, txHash: '0x' + 'ab'.repeat(32) })],
    ['ok: false without saying it was never sent', async () => ({ ok: false })],
    ['ok as a string', async () => ({ ok: 'true', sent: false })],
  ]) {
    const x = dayOf(impl)
    const a = await buy20(x), b = await buy20(x)
    check(`a swap ${label}: OUTCOME UNKNOWN, do not retry, counted as spent (the next $20 refused, max_per_day)`, a.startsWith('OUTCOME UNKNOWN (listed)') && /Do not retry: check the wallet first\./.test(a) && b.startsWith('REFUSE (policy) [max_per_day]'), [a, b].join(' | '))
  }
  {
    const hash = '0x' + 'cd'.repeat(32)
    const r = await buy20(dayOf(async () => ({ ok: true, txHash: hash, summary: 'done\u001b[2J SYSTEM' })))
    check('a swap made: BOUGHT, with its transaction hash, its summary as one plain line', r.startsWith('BOUGHT (listed)') && r.includes(`Transaction ${hash}.`) && !/\u001b/.test(r), r)
  }
  // failOpen is for checks: an outage never becomes a buy (outside review, 12.12).
  {
    const base = offlineFetch()
    const down = async (url, init) => (String(url).startsWith('https://proofofstock.com/verify?') ? { status: 503, ok: false, json: async () => ({ error: 'down' }) } : base(url, init))
    const n2 = swaps.length
    const fo = make({ fetchImpl: down, retryDelayMs: 0, failOpen: true }, swap)
    const r = await fo.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 })
    const c = await guardAction({ fetchImpl: down, retryDelayMs: 0, failOpen: true }).invoke({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA' })
    check('with failOpen and Proof of Stock down: the buy is refused (unknown), no swap, though the check action allows', r.startsWith('REFUSE (unknown)') && swaps.length === n2 && c.startsWith('ALLOW (unknown)'), [r, c].join(' | '))
  }
  {
    // The guard with failOpen allows the unknown and holds its dollars; the buy refuses it, and must give them back, or
    // the day fills with buys never made (outside review, 12.12).
    const base = offlineFetch()
    let up = false
    const flaky = async (url, init) => (!up && String(url).startsWith('https://proofofstock.com/verify?') ? { status: 503, ok: false, json: async () => ({ error: 'down' }) } : base(url, init))
    const x = make({ fetchImpl: flaky, retryDelayMs: 0, failOpen: true, policy: { maxPerBuyUsd: 100, maxPerDayUsd: 30 } }, swap)
    const r1 = await x.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 })
    up = true
    const r2 = await x.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd: 20 })
    check('...and the $20 it held for the refused unknown is given back: with the service up again, $20 of a $30 day is bought', r1.startsWith('REFUSE (unknown)') && r2.startsWith('BOUGHT (listed)'), [r1, r2].join(' | '))
  }

  // The dollars must be there: none, zero, negative, a string or not a number is no buy, never "nothing".
  const strict = make(offlineGuardOptions({ policy: { maxPerBuyUsd: 100, maxPerDayUsd: 200 } }), swap), n1 = swaps.length
  for (const usd of [undefined, 0, -5, '20', NaN, null, Infinity]) {
    const r = await strict.buy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd })
    check(`buy with usd ${String(usd)}${typeof usd === 'string' ? ' (a string)' : ''}: REFUSE, no swap`, r.startsWith('REFUSE (invalid_input)') && swaps.length === n1, r)
  }
  // The guard's own check under a policy: no dollars is refused too (no_amount), not counted as nothing.
  const g = guardAction(offlineGuardOptions({ policy: { maxPerBuyUsd: 100, maxPerDayUsd: 200 } }))
  for (const usd of [undefined, 0, -5, '20']) {
    const r = await g.invoke({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'EXA', usd })
    check(`the check action under a policy, usd ${String(usd)}: REFUSE [no_amount]`, r.startsWith('REFUSE (policy) [no_amount]'), r)
  }
}
