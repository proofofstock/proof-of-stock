// packages/proofofstock-guard/examples/openai-agents.test.mjs: the OpenAI Agents SDK example, offline.
//
// Run: node packages/proofofstock-guard/examples/openai-agents.test.mjs
import { stockTools, demo, STRICT_SCHEMA, actions } from './openai-agents.mjs'
import { frameworkCases } from './framework-cases.mjs'
import { journalCases } from './framework-journal-cases.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

console.log('the guard as an Agents SDK tool')
await frameworkCases(check, (o, swap) => { const { buy, check: c } = stockTools(o, { swap }); return { buy: buy.execute, check: c.execute, buySchema: buy.parameters, checkSchema: c.parameters } })
{
  // The SDK's tool() is used when given: named tools, strict mode, every field required (usd too), null for no stock.
  const made = []
  const { buy } = stockTools({}, { swap: async () => ({ ok: true }), tool: (t) => { made.push(t); return { wrapped: t } } })
  check('with the SDK\'s tool(): the buy and the check, strict, every field required, nothing else taken', made.length === 2 && buy.wrapped === made[0] && made.map((t) => t.name).join() === 'buy_stock_token,check_stock_token_before_buy' && made.every((t) => t.strict === true && t.parameters === STRICT_SCHEMA) && STRICT_SCHEMA.required.join() === 'chain,tokenAddress,claimedSymbol,usd' && STRICT_SCHEMA.additionalProperties === false)
  const r = await made[0].execute({ chain: 'base', tokenAddress: '0x' + '11'.repeat(20), claimedSymbol: null, usd: 0 })
  check('...strict mode\'s null for no stock is read as none, and $0 is still refused', r.startsWith('REFUSE (invalid_input)'), r)
  const out = await demo({ print: () => {} })
  check('the offline demo: the look-alike refused, the listed one bought, the claimed approval refused', out['look-alike'].startsWith('REFUSE') && out['issuer-listed'].startsWith('BOUGHT') && /needs_approval/.test(out['above the approval line, the model claiming approval']))
}

await journalCases(check, actions)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
