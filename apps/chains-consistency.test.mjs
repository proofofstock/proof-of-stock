// apps/chains-consistency.test.mjs: every copy of the chain list that cannot import evm/core/stocks/chains.mjs (the
// browser scripts, the published npm packages, the JSON schemas, the chain-id tables of the signed formats) says the
// same chains, in the same order, as the table. A chain added to the table and missed in one of them goes red here
// instead of half existing in production.
//
// Run: node apps/chains-consistency.test.mjs

import fs from 'node:fs'
import { CHAIN_IDS, CAPABILITIES, chainsFor, hasSequencer } from '../evm/core/stocks/chains.mjs'
import { CHAINS } from '../scripts/stocks/stock-peg.mjs'
import { CHAIN_IDS as SIGNED_CHAIN_IDS } from '../evm/core/stocks/signed-verdict.mjs'
import { TOKEN_CHAINS } from '../evm/core/stocks/eas-attestation.mjs'
import { CHAIN_ISSUERS } from '../evm/core/stocks/signed-enums.mjs'
import { openApiOf } from './x402-discovery.mjs'
import { CHAINS_SIM, LINES } from './stocks-simulate.mjs'
import { CHAIN_DEFAULTS } from '../evm/core/stocks/check-before-buy.mjs'
import { WIDGET_CHAINS } from './stocks-widget.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
const same = (a, b) => JSON.stringify([...a]) === JSON.stringify([...b])
const text = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8')
/** The string literals of the first array literal after `anchor` in a source file. */
function listAfter (src, anchor) {
  const i = src.indexOf(anchor)
  if (i < 0) return null
  const open = src.indexOf('[', i), close = src.indexOf(']', open)
  if (open < 0 || close < 0) return null
  return [...src.slice(open + 1, close).matchAll(/'([^']*)'/g)].map((m) => m[1])
}
/** The top-level keys of the object literal opening at `at` on one line, or null when it does not close on the line. */
function topKeys (line, at) {
  let depth = 0, i = at, keys = [], expectKey = true
  for (; i < line.length; i++) {
    const c = line[i]
    if (c === "'" || c === '"' || c === '`') { const q = c; i++; while (i < line.length && line[i] !== q) { if (line[i] === '\\') i++; i++ } if (depth === 1 && expectKey) { const m = /^\s*:/.exec(line.slice(i + 1)); if (m) { keys.push('\u0000'); expectKey = false } } continue }
    if ('{[('.includes(c)) { depth++; if (depth === 1) expectKey = true; continue }
    if ('}])'.includes(c)) { depth--; if (depth === 0) return keys; continue }
    if (depth === 1 && c === ',') { expectKey = true; continue }
    if (depth === 1 && expectKey) { const m = /^\s*([A-Za-z_$][\w$]*|\d+)\s*:/.exec(line.slice(i)); if (m) { keys.push(m[1]); i += m[0].length - 1; expectKey = false } else if (/\S/.test(c)) expectKey = false }
  }
  return null
}
function enumAt (schema, key) {
  let found = null
  const walk = (o) => { if (found || !o || typeof o !== 'object') return; if (o[key] && Array.isArray(o[key].enum)) { found = o[key].enum; return } for (const v of Object.values(o)) walk(v) }
  walk(schema)
  return found
}

console.log('the server table')
check('stock-peg CHAINS has exactly the served chains, in order', same(Object.keys(CHAINS), CHAIN_IDS), JSON.stringify(Object.keys(CHAINS)))

console.log('browser scripts')
check('apps/stocks-web/app.js CHAINS = the verify chains', same(listAfter(text('apps/stocks-web/app.js'), 'const CHAINS = ') || [], chainsFor('verify')))
check('apps/stocks-web/beacon.js chain keys = the verify chains', same(listAfter(text('apps/stocks-web/beacon.js'), 'for (const k of ') || [], chainsFor('verify')))

console.log('published packages')
check('the guard package AgentKit action enum = the verify chains', same(listAfter(text('packages/proofofstock-guard/agentkit.mjs'), "chain: { type: 'string', enum: ") || [], chainsFor('verify')))
check('the guard package OpenAI Agents example enum = the verify chains', same(listAfter(text('packages/proofofstock-guard/examples/openai-agents.mjs'), "chain: { type: 'string', enum: ") || [], chainsFor('verify')))
check('the guard package CHAINS = the verify chains', same(listAfter(text('packages/proofofstock-guard/index.mjs'), 'const CHAINS = new Set(') || [], chainsFor('verify')))
check('the Bankr skill CHAINS = the verify chains', same(listAfter(text('packages/bankr-skill/proof-of-stock/scripts/check.mjs'), 'const CHAINS = ') || [], chainsFor('verify')))

console.log('JSON schemas')
check('schemas/v2/simulate.schema.json chain enum = the simulate chains', same(enumAt(JSON.parse(text('schemas/v2/simulate.schema.json')), 'chain') || [], chainsFor('simulate')))
check('docs/reference/passport.schema.json chain enum = the passport chains', same(enumAt(JSON.parse(text('docs/reference/passport.schema.json')), 'chain') || [], chainsFor('passport')))

console.log('signed formats (EVM chain ids)')
check('signed verdicts name exactly the signed chains', same(Object.keys(SIGNED_CHAIN_IDS), chainsFor('signed')))
check('EAS attestations name exactly the signed chains', same(Object.keys(TOKEN_CHAINS), chainsFor('signed')))
check('the statement issuer table covers exactly the signed chain ids', same(Object.keys(CHAIN_ISSUERS).map(Number).sort((a, b) => a - b), chainsFor('signed').map((c) => SIGNED_CHAIN_IDS[c]).sort((a, b) => a - b)))
check('each signed chain id is its descriptor\'s', chainsFor('signed').every((c) => CHAINS[c] && CHAINS[c].chainId === SIGNED_CHAIN_IDS[c]))

console.log('each OpenAPI route advertises its own capability\'s chains')
{
  // One shared parameter would offer a chain that can verify but not yet simulate on /api/simulate, where the parser
  // and the MCP tool refuse it. The map below is the test's own statement of which capability each route needs.
  const ROUTE_CAP = { verify: 'verify', passport: 'passport', simulateBuy: 'simulate', checkBeforeBuy: 'check_before_buy', historyCases: 'impostors', historySeries: 'peg' }
  const doc = openApiOf({ origin: 'https://example.test', priceUsd: 1, passMinutes: 1, passRate: 1, freeRate: 1, version: '0' })
  const seen = []
  for (const ops of Object.values(doc.paths)) {
    for (const op of Object.values(ops)) {
      const p = (op.parameters || []).find((x) => x && x.name === 'chain')
      if (!p) continue
      seen.push(op.operationId)
      const cap = ROUTE_CAP[op.operationId]
      check(`${op.operationId} has a capability in the test's map`, !!cap, 'add it to ROUTE_CAP with the capability the route needs')
      if (cap) check(`${op.operationId} chain enum = the ${cap} chains`, same(p.schema.enum, chainsFor(cap)), JSON.stringify(p.schema.enum))
    }
  }
  check('every route of the map still takes a chain', Object.keys(ROUTE_CAP).every((id) => seen.includes(id)), JSON.stringify(seen))
  check('x402-discovery has no shared chain parameter left', !/\bCHAIN_PARAM\b/.test(text('apps/x402-discovery.mjs')))
  // The enums above agree today whatever capability a route names, since every chain has every capability; so the
  // source is read too: each operation's own chain parameter names the capability of the map.
  const src = text('apps/x402-discovery.mjs')
  for (const [id, cap] of Object.entries(ROUTE_CAP)) {
    const at = src.indexOf(`operationId: '${id}'`)
    const next = at < 0 ? -1 : src.indexOf('operationId:', at + 1)
    const body = at < 0 ? '' : src.slice(at, next < 0 ? undefined : next)
    const named = [...body.matchAll(/chainParam\('([a-z_]+)'\)|enum: \[\.\.\.chainsFor\('([a-z_]+)'\)\]/g)].map((m) => m[1] || m[2])
    check(`${id} names the ${cap} capability in its source`, named.length > 0 && named.every((c) => c === cap), JSON.stringify(named))
  }
}

console.log('per-chain data has one entry per chain of its capability')
{
  check('stocks-simulate CHAINS_SIM keys = the simulate chains', same(Object.keys(CHAINS_SIM), chainsFor('simulate')))
  check('stocks-simulate LINES keys = the simulate chains', same(Object.keys(LINES), chainsFor('simulate')))
  check('check-before-buy CHAIN_DEFAULTS keys = the check_before_buy chains', same(Object.keys(CHAIN_DEFAULTS), chainsFor('check_before_buy')))
  check('the widget\'s chains = the verify chains', same(Object.keys(WIDGET_CHAINS), chainsFor('verify')))
  // Every one-line map keyed by chain in server code ({ base: ..., robinhood: ... }) names exactly the served chains, or
  // exactly the chains of the capability it is scoped to here. A chain added to the table lists every map that misses it.
  const SCOPED = {
    'evm/core/stocks/simulate.mjs': 'simulate',
    'apps/stocks-simulate.mjs': 'simulate',
    'apps/stocks-dry-run.mjs': 'simulate',
    'evm/core/stocks/check-before-buy.mjs': 'check_before_buy',
    'apps/stocks-check-before-buy.mjs': 'check_before_buy',
    'apps/mcp-prompts.mjs': 'check_before_buy',
    'evm/core/stocks/signed-verdict.mjs': 'signed',
    'evm/core/stocks/eas-attestation.mjs': 'signed',
    'scripts/receipt-check.mjs': 'signed',
    'apps/stocks-impostors-page.mjs': 'impostors',
    'scripts/outreach/impostor-digest.mjs': 'impostors',
    'scripts/stocks/impostor-list.mjs': 'impostors',
  }
  for (const cap of Object.values(SCOPED)) check(`scoped capability ${cap} exists`, CAPABILITIES.includes(cap))
  const MAP = /\{\s*base:/g
  const bad = []
  let maps = 0
  const walk = (dir) => {
    for (const e of fs.readdirSync(new URL('../' + dir, import.meta.url), { withFileTypes: true })) {
      const p = dir + '/' + e.name
      if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(p); continue }
      if (!p.endsWith('.mjs') || p.endsWith('.test.mjs') || /fixture/.test(p) || p === 'evm/core/stocks/chains.mjs') continue
      text(p).split('\n').forEach((l, i) => {
        if (/^\s*(\/\/|\*)/.test(l)) return
        for (const m of l.matchAll(MAP)) {
          const keys = topKeys(l, m.index)
          // Only maps keyed by chain ids alone; one with other keys (a word table, a nested record) is not a chain map.
          if (!keys || !keys.includes('robinhood') || !keys.every((k) => /^[a-z]+$/.test(k) && (CHAIN_IDS.includes(k) || k === 'solana'))) continue
          maps++
          const want = SCOPED[p] ? chainsFor(SCOPED[p]) : CHAIN_IDS
          if (!same(keys, want)) bad.push(`${p}:${i + 1} ${JSON.stringify(keys)}`)
        }
      })
    }
  }
  for (const d of ['apps', 'evm', 'scripts']) walk(d)
  check(`every one-line chain map (${maps} found) names its capability's chains, in order`, maps > 0 && bad.length === 0, bad.join(', '))
}

console.log('the sequencer gate comes from the table')
{
  check('Base waits on its sequencer, Robinhood Chain does not', hasSequencer('base') === true && hasSequencer('robinhood') === false && hasSequencer('nowhere') === false)
  // A sequencer decision written as a chain name skips the gate for any new L2. The one allowed line is the server's
  // wiring of Base's own reader, which can read only Base; any other sequencer chain then gets null and is told not_read.
  const ALLOWED = (p, l) => p === 'apps/stocks-web.mjs' && /sequencer: \(c\) => \(c === 'base' && b20 \? sequencerOf\(/.test(l)
  const hits = []
  for (const p of ['evm/core/stocks/simulate.mjs', 'evm/core/stocks/check-before-buy.mjs', 'apps/stocks-simulate.mjs', 'apps/stocks-check-before-buy.mjs', 'apps/stocks-web.mjs', 'apps/stocks-mcp-http.mjs']) {
    text(p).split('\n').forEach((l, i) => { if (/seq/i.test(l) && /[!=]==\s*'(base|robinhood)'/.test(l) && !/^\s*(\/\/|\*)/.test(l) && !ALLOWED(p, l)) hits.push(`${p}:${i + 1}`) })
  }
  check('no sequencer decision names a chain', hits.length === 0, hits.join(', '))
}

console.log('no new hard-coded list in server code')
{
  // Server code imports the table; a literal list of the chains there is a copy that a new chain would miss.
  // A literal pair, a regex alternation of the two, or an either-or of chain comparisons (`c === 'base' || c === 'robinhood'`).
  const LITERAL = /\[\s*'base'\s*,\s*'robinhood'\s*\]|'\(\?:?base\|robinhood\)'|===\s*'base'\s*\|\|[^;]*===\s*'robinhood'|===\s*'robinhood'\s*\|\|[^;]*===\s*'base'/
  const hits = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(new URL('../' + dir, import.meta.url), { withFileTypes: true })) {
      const p = dir + '/' + e.name
      if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(p); continue }
      if (!p.endsWith('.mjs') || p.endsWith('.test.mjs') || p === 'evm/core/stocks/chains.mjs') continue
      const lines = text(p).split('\n')
      lines.forEach((l, i) => { if (!l.trimStart().startsWith('//') && LITERAL.test(l)) hits.push(`${p}:${i + 1}`) })
    }
  }
  for (const d of ['apps', 'evm', 'scripts']) walk(d)
  check('apps/, evm/ and scripts/ derive their chain lists from chains.mjs', hits.length === 0, hits.join(', '))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
