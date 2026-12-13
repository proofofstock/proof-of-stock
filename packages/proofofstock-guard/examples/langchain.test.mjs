// packages/proofofstock-guard/examples/langchain.test.mjs: the LangChain (JS) example, offline.
//
// Run: node packages/proofofstock-guard/examples/langchain.test.mjs
import { stockTools, demo, actions } from './langchain.mjs'
import { frameworkCases } from './framework-cases.mjs'
import { journalCases } from './framework-journal-cases.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

console.log('the guard as a LangChain tool')
await frameworkCases(check, (o, swap) => { const { buy, check: c } = stockTools(o, { swap }); return { buy: buy.invoke, check: c.invoke, buySchema: buy.schema, checkSchema: c.schema } })
{
  // LangChain's tool(func, fields) is used when given: the function first, then the name, description and JSON schema.
  const made = []
  const { buy } = stockTools({}, { swap: async () => ({ ok: true }), tool: (fn, fields) => { made.push([fn, fields]); return { wrapped: fields } } })
  check('with LangChain\'s tool(): the buy and the check, each a function then a named JSON schema', made.length === 2 && buy.wrapped === made[0][1] && made.every(([fn, f]) => typeof fn === 'function' && f.schema.type === 'object') && made[0][1].name === 'buy_stock_token' && made[0][1].schema.required.includes('usd'))
  const out = await demo({ print: () => {} })
  check('the offline demo: the look-alike refused, the listed one bought, the claimed approval refused', out['look-alike'].startsWith('REFUSE') && out['issuer-listed'].startsWith('BOUGHT') && /needs_approval/.test(out['above the approval line, the model claiming approval']))
}

await journalCases(check, actions)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
