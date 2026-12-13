// packages/proofofstock-guard/examples/vercel-ai.test.mjs: the Vercel AI SDK example, offline.
//
// Run: node packages/proofofstock-guard/examples/vercel-ai.test.mjs
import { stockTools, demo, actions } from './vercel-ai.mjs'
import { frameworkCases } from './framework-cases.mjs'
import { journalCases } from './framework-journal-cases.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

console.log('the guard as an AI SDK tool')
await frameworkCases(check, (o, swap) => { const { tools } = stockTools(o, { swap }); const b = tools.buy_stock_token, c = tools.check_stock_token_before_buy; return { buy: b.execute, check: c.execute, buySchema: b.inputSchema, checkSchema: c.inputSchema } })
{
  // The SDK's own helpers are used when given: tool() wraps each definition, jsonSchema() each schema.
  const made = []
  const { tools } = stockTools({}, { swap: async () => ({ ok: true }), tool: (t) => { made.push(t); return { wrapped: t } }, jsonSchema: (s) => ({ jsonSchema: s }) })
  check('with the SDK\'s tool() and jsonSchema(): the buy and the check, each wrapped, their schemas too', made.length === 2 && Object.keys(tools).sort().join() === 'buy_stock_token,check_stock_token_before_buy' && made.every((t) => t.inputSchema.jsonSchema && typeof t.execute === 'function') && tools.buy_stock_token.wrapped.inputSchema.jsonSchema.required.includes('usd'))
  let threw = false; try { stockTools({}) } catch (_) { threw = true }
  check('no swap given: it will not make a buy tool that cannot be held to the check', threw)
  const out = await demo({ print: () => {} })
  check('the offline demo: the look-alike refused, the listed one bought, the claimed approval refused', out['look-alike'].startsWith('REFUSE') && out['issuer-listed'].startsWith('BOUGHT') && /needs_approval/.test(out['above the approval line, the model claiming approval']))
}

await journalCases(check, actions)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
