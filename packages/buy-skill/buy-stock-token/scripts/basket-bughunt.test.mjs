// packages/buy-skill/buy-stock-token/scripts/basket-bughunt.test.mjs: extra cases for the basket and the Buy card, found
// by reading and by brute force. Each FAIL here is a defect in the code under test, not in the test. Fakes only.
//
// Run: node packages/buy-skill/buy-stock-token/scripts/basket-bughunt.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseBasket, spendBasket, spendBuy } from './spend.mjs'
import { signerFromKey, fromHex } from './chain.mjs'
import { WALLET } from './fake-world.mjs'
import { USDC_BASE } from './permission.mjs'
import { parseRequest } from '../../../proofofstock-guard/examples/agent-buy.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const here = path.dirname(fileURLToPath(import.meta.url))

// ── the Buy card's request(): lifted out of dashboard.js and run against a stub of its rows ───────────────────────────
const src = fs.readFileSync(path.join(here, 'dashboard.js'), 'utf8')
const m = /function request \(\) \{[\s\S]*?\n\}\n/.exec(src)
check('request() found in dashboard.js', Boolean(m))
const requestFor = (rows) => {
  const stub = rows.map(([usd, ticker]) => ({ querySelector: (q) => ({ value: q === '.b-usd' ? String(usd) : ticker }) }))
  // eslint-disable-next-line no-new-func
  return new Function('rows', `${m[0]}\nreturn request()`)(() => stub)
}
check('the form: $5 of NVDA', requestFor([['5', 'NVDA']]) === 'buy $5 of NVDA on Base')
check('the form: a basket of three', requestFor([['5', 'nvda'], ['3', 'AAPL'], ['2.5', 'TSLA']]) === 'buy $5 of NVDA, $3 of AAPL and $2.5 of TSLA on Base')
for (const v of ['1.1', '4.35', '1.15', '2.3', '8.2']) {
  // The server reads these (parseRequest takes up to 2 decimals), so the form must too: they are cents, not a typo.
  const req = requestFor([[v, 'NVDA']])
  check(`the form takes $${v} (cents) and does not call it a mistake`, req === `buy $${v} of NVDA on Base`, `request() returned ${JSON.stringify(req)}`)
}

check('the form refuses the ticker OF, as the server does (outside review)', requestFor([['5', 'NVDA'], ['3', 'of']]) === null && requestFor([['5', 'OFG']]) === 'buy $5 of OFG on Base')

// ── every sentence the form builds is read the same by the server's two parsers ───────────────────────────────────────
{
  let bad = 0, n = 0, first = null
  for (let c = 100; c <= 9999; c++) { // $1.00 .. $99.99 as one stock
    const v = (c / 100).toString()
    const req = requestFor([[v, 'NVDA']])
    n++
    if (req == null || !parseRequest(req) || parseRequest(req).usd !== c / 100) { bad++; first ||= v }
  }
  check('every amount from $1.00 to $99.99 in cents gets a sentence the server reads', bad === 0, `${bad} of ${n} refused or misread by the form, the first: $${first}`)
}

// ── the server's basket parser against its own total ──────────────────────────────────────────────────────────────────
{
  let bad = 0
  for (let a = 100; a <= 3000; a += 7) for (let b = 100; b <= 3000; b += 11) {
    const t = parseBasket(`buy $${a / 100} of AAA, $${b / 100} of BBB on Base`)
    if (!t || BigInt(Math.round(t.total * 1e6)) !== BigInt(Math.round(t.legs[0].usd * 1e6)) + BigInt(Math.round(t.legs[1].usd * 1e6))) bad++
  }
  check('a basket\'s total in USDC units is the sum of its legs\' units', bad === 0, `${bad} mismatches`)
}

// ── the form's upper bound is the server's: 6 digits ──────────────────────────────────────────────────────────────────
{
  const req = requestFor([['1000000', 'NVDA']])
  check('the form does not send an amount the server cannot read ($1000000 is 7 digits)', req == null || parseRequest(req) != null, `request() returned ${JSON.stringify(req)}, parseRequest: ${JSON.stringify(req && parseRequest(req))}`)
}

// ── styling by id reaches only the first row; the added rows lose their ids ───────────────────────────────────────────
{
  const css = fs.readFileSync(path.join(here, 'dash.css'), 'utf8')
  check('the ticker styling (width, upper case) applies to every row, not by id', /\.b-ticker\s*\{/.test(css), 'dash.css styles #b-ticker only; addRow() strips ids from the cloned inputs')
}

// ── what a basket says and returns when a leg does not end bought ─────────────────────────────────────────────────────
const basketWith = async (results) => {
  const events = []
  let n = 0
  const r = await spendBasket({ request: 'buy $5 of NVDA and $3 of AAPL on Base', grant: {}, signer: {}, call: async () => null, out: (e) => events.push(e), spend: async () => results[n++] })
  return { r, events }
}
{
  const { r, events } = await basketWith([{ code: 0, outcome: 'checked' }, { code: 0, outcome: 'checked' }, { code: 6, outcome: 'unknown' }])
  const stopped = events.find((e) => e.event === 'basket_stopped')
  check('first leg ends with an unknown outcome: exit code 6 and a basket_stopped event', r.code === 6 && stopped && stopped.bought === 0)
  check('...and the basket does not claim "nothing was bought" for a leg whose outcome is not known', stopped && !/Nothing of the basket was bought/.test(stopped.why), stopped && stopped.why)
}
{
  const { r } = await basketWith([{ code: 0, outcome: 'checked' }, { code: 0, outcome: 'checked' }, { code: 0, outcome: 'bought' }, { code: 5, outcome: 'refunded' }])
  check('one leg bought, the next refunded: outcome partly_bought, one bought', r.outcome === 'partly_bought' && r.bought === 1)
  check('...and the exit code is not 5 ("taken and given back") nor 1 ("refused"), which read as nothing bought', r.code !== 5 && r.code !== 1, `code ${r.code}`)
}
{
  const { r, events } = await basketWith([{ code: 0, outcome: 'checked' }, { code: 0, outcome: 'checked' }, { code: 0, outcome: 'bought' }, { code: 6, outcome: 'unknown' }])
  const stopped = events.find((e) => e.event === 'basket_stopped')
  check('one leg bought, the next unknown: the line does not say the next leg was "not bought"', r.outcome === 'partly_bought' && stopped && !/not bought/.test(stopped.why), stopped && stopped.why)
}

// ── a leg is never read as a stock the user did not name ──────────────────────────────────────────────────────────────
for (const t of ['buy $5 of NVDA and $3 of ON Base', 'buy $5 of, $3 of AAPL', 'buy $5 ofNVDA and $3 of AAPL']) {
  const b = parseBasket(t)
  check(`"${t}" does not become a basket with a ticker OF`, !b || !b.legs.some((l) => l.ticker.startsWith('OF')), JSON.stringify(b && b.legs.map((l) => l.ticker)))
}
{
  const t0 = Date.now()
  parseBasket('buy $5 of A, $3 of B' + ' '.repeat(40000) + 'x')
  const ms = Date.now() - t0
  check('a long run of spaces is read in linear time (40k spaces under 200 ms)', ms < 200, `${ms} ms`)
}

// ── spendBuy "never throws": a bad `need`─────────────────────────────────────────────────────────────────────────────
{
  const agent = signerFromKey(fromHex('0x' + '42'.repeat(32))) // made up for the tests
  const grant = { kind: 'allowance', chain_id: 8453, account: WALLET, spender: agent.address, token: USDC_BASE, cap: '50000000' }
  let rpc = 0
  for (const need of [NaN, Infinity, 'abc']) {
    let threw = null, r = null
    try { r = await spendBuy({ request: 'buy $5 of NVDA on Base', grant, signer: agent, call: async () => { rpc++; throw new Error('no rpc') }, need, buys: 2, checkOnly: true }) } catch (e) { threw = e }
    check(`spendBuy with need ${String(need)}: returns bad_input (code 2) instead of throwing`, !threw && r && r.code === 2, threw ? 'threw ' + threw.message : JSON.stringify(r))
  }
  check('...and nothing was read or sent for it', rpc === 0)
}

// ── the dashboard's words for what an earlier run left (outside review, 08.12) ────────────────────────────────────────
{
  const pick = (re) => { const x = re.exec(src); return x ? x[0] : '' }
  const body = [pick(/const money = .*\n/), pick(/const short = .*\n/), pick(/const EARLIER_WHAT = .*\n/), pick(/const EARLIER_OUTCOME = .*\n/), pick(/function said1 \(e\) \{[\s\S]*?\n\}\n/)].join('')
  // eslint-disable-next-line no-new-func
  const said1 = new Function(`${body}\nreturn said1`)()
  const ev = said1({ event: 'earlier', what: 'swap', outcome: 'landed', hash: '0x' + '1'.repeat(64) })
  check('an earlier swap that landed is said in words, with its link, as done (never the bare word "earlier")', /An earlier swap of the agent landed/.test(ev[0]) && ev[1] && ev[2] === 'ok', JSON.stringify(ev))
  const pull = said1({ event: 'earlier', what: 'pull', outcome: 'replaced' })
  check('...and one that was replaced says it can never land', /taking of USDC/.test(pull[0]) && /can never land/.test(pull[0]) && pull[2] !== 'error', JSON.stringify(pull))
  const done = said1({ event: 'bought_earlier', symbol: 'NVDA', usd: 5, hash: '0x' + '1'.repeat(64) })
  check('a buy an earlier run made is said as already bought, not as an error', /Already bought/.test(done[0]) && /NVDA/.test(done[0]) && done[2] === 'ok', JSON.stringify(done))
  const other = said1({ event: 'stopped', outcome: 'earlier_landed', why: 'The swap of an earlier run landed.', hash: '0x' + '1'.repeat(64) })
  check('a stop for an earlier swap that landed is not drawn as an error, and carries its link', other[2] !== 'error' && other[1], JSON.stringify(other))
  check('...any other stop still is', said1({ event: 'stopped', outcome: 'over_limit', why: 'x' })[2] === 'error')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
