// scripts/stocks/passport-mcp.mjs: the stock-token passport as an MCP server on stdio, for an agent to call.
//
// Three read-only tools, no trading, no wallet, no keys:
//   find_stock_token   a ticker or name → the issuer-listed tokens on a chain that match it
//   list_stock_tokens  a chain's issuer registry: symbol, name, address, ISIN, whether the issuer publishes a price
//   get_stock_passport a token address → its passport (evm/core/stocks/passport.mjs)
//
// Transport: newline-delimited JSON-RPC 2.0 on stdin/stdout, as MCP's stdio transport specifies. Logs go to stderr only:
// anything else on stdout would corrupt the stream. No SDK dependency, the three methods a tools-only server needs
// (initialize, tools/list, tools/call) are small enough to state here and test.
//
// Connect from a client on another machine:  ssh <host> "cd <release> && node scripts/stocks/passport-mcp.mjs"
//
// ⚠ IT DECIDES NOTHING ITSELF (security audit, 08.12). It used to read the issuer's list raw and build a passport from
//   it, past the list locks (the pinned prefix, the factory), the refusal of an empty or shrunk list and the co-issuer
//   lists: an address with no issuer prefix came back in_registry true. Every tool call is now sent to the site's own MCP
//   server (apps/stocks-mcp-http.mjs, the same three tools and schemas), so the stdio answer is the HTTP answer.
//   STP_ORIGIN names the site (default https://proofofstock.com; on the host, the local one).
//
// ⚠ EVERY ANSWER IS FACTS WITH THEIR TIME AND SOURCE, never advice. The passport carries not_trading_signal: true, and the
// tool descriptions say so, so a model calling them is told the same thing a person reading them is.

import fs from 'node:fs'
import readline from 'node:readline'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { CHAINS } from './stock-peg.mjs'
import { invalid } from '../lib/mcp-args.mjs'
import { siteOrigin } from './passport.mjs'
import { canonicalTool, withDeprecation } from '../lib/mcp-tool-aliases.mjs'

export const PROTOCOL_VERSION = '2025-06-18'
// The versions it can speak, newest first: a client asking for one of them gets it (apps/stocks-mcp-http.mjs does the same).
export const SUPPORTED_VERSIONS = Object.freeze(['2025-06-18', '2025-03-26', '2024-11-05'])
const SERVER_INFO = Object.freeze({ name: 'proof-of-stock-stdio', version: JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version })
const CHAIN_ENUM = Object.keys(CHAINS)
// One canonical disclaimer (docs/legal.md, served at /docs/legal.md); the tools point at it instead of repeating it.
const NOTICE = 'Facts with their time and source, not advice: https://proofofstock.com/docs/legal.md'
const CHAIN_HINT = 'Two chains: base (Coinbase\'s tokens, symbols end in "c", e.g. NVDAc) and robinhood (Robinhood\'s, e.g. NVDA). When the user names no chain, call it for both.'
const UNITS = 'Readings are recorded every 15 minutes (latest.cadence_s), so "latest" is a recorded reading, not a live quote: see latest.age_s. premium compares the latest on-chain price with the issuer reference, whose own age is reference.age_s; when the two are far apart in time, latest.premium_at_reference_time gives the premium of one moment. sources names every source and the pool rule.' + ' Every answer opens with one plain sentence; quote it. In the JSON, premium and spread are FRACTIONS (0.01 = 1%; premium > 0 means the on-chain price is above the issuer\'s), *_age_s and age_s are seconds before generated_at, prices are USD per token. A token is worth `multiplier` shares, and the issuer\'s reference is already per token. reference.kind: nav_total_return = Coinbase\'s NAV, token_bid_ask_mid = the mid of Robinhood\'s token bid/ask. notes are codes for every gap (e.g. reading_stale = our last reading is over 30 min old, pools_capped = the pool count is a minimum).'

const READ_ONLY = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false })
// A real public token for the examples in every input schema (JSON Schema `examples`): Coinbase's TSLAc on Base, read
// from the issuer's own list on 12.12.2026. An agent copying an example gets a real answer, not a placeholder's error.
export const EXAMPLE_TOKEN = Object.freeze({ chain: 'base', symbol: 'TSLAc', ticker: 'TSLA', address: '0xb2000000000000000000001e800a7f5189430cd0' })
// The first sentence an agent reads at initialize: what to call first, and why.
export const CALL_FIRST = 'Call find_stock_token first when you have a ticker or company name, or get_stock_passport when you hold a token address: impostor tokens copy real issuers\' names and symbols, and these say which contract is the issuer\'s real one.'
// Every description opens the same way (descriptions pass, 12.12): "Call <when>: <the question, in the agent's words>?
// Returns <what comes back>." Then the detail an agent needs to use the answer safely.
export const TOOLS = Object.freeze([
  {
    name: 'find_stock_token',
    description: 'Call when you have a ticker, company name or ISIN and need the contract: which address is the issuer\'s real token for this stock on this chain? Returns the issuer-listed matches with their official contract addresses. Use it when you have a name and need the address; to check an address you already hold, use get_stock_passport instead, and for the whole registry list_stock_tokens. A brand that is not the company\'s legal name (Google, SpaceX) finds the issuer\'s token as match_quality brand, never exact; words such as buy or price are dropped when the query as typed finds no exact ticker; with nothing found, did_you_mean names the nearest issuer-listed tokens to search again. An empty result says only that the issuer lists no such token, nothing about impostors. ' + CHAIN_HINT + ' ' + NOTICE,
    inputSchema: { type: 'object', properties: { chain: { type: 'string', enum: CHAIN_ENUM, description: 'which chain and issuer list to check: base (Coinbase\'s list) or robinhood (Robinhood Chain, Robinhood\'s list)' }, query: { type: 'string', minLength: 1, maxLength: 64, description: 'a ticker (NVDA or NVDAc), a company name (Tesla) or an ISIN (US67066G1040)' } }, required: ['chain', 'query'], additionalProperties: false, examples: [{ chain: EXAMPLE_TOKEN.chain, query: EXAMPLE_TOKEN.ticker }] },
    annotations: { title: 'Find a stock token', ...READ_ONLY },
  },
  {
    name: 'get_stock_passport',
    description: 'Call when you hold one token address or a ticker (TSLA, TSLAc) and want the whole picture before a trade: is it the issuer\'s real token, what is the issuer\'s price and how far does the on-chain price sit from it? Returns one passport for that address, its verdict in the first sentence. Use it when you hold one address, or a ticker, and want the whole picture; a ticker (ticker instead of address) resolves only to the one token on the issuer\'s own list with exactly that ticker, several or none is refused with the candidates, and with a company name use find_stock_token first. It answers whether the address is in the issuer registry (and, if not, which listed stock its name imitates), the issuer reference price and its age, the latest on-chain price and its premium over that reference, the pool depth (latest.liquidity: the deepest eligible pool in USD, thin below 50,000), the premium history split by US market session, and every gap named. The answer carries valid_until (ask again after it) and, for a listed token, code_fingerprint read at checked_block: compare it with eth_getCode and the proxy slot it names before signing; with none (code_fingerprint_status), read eth_getCode yourself or check again right before signing. ' + UNITS + ' ' + CHAIN_HINT + ' ' + NOTICE,
    inputSchema: { type: 'object', properties: { chain: { type: 'string', enum: CHAIN_ENUM, description: 'which chain and issuer list to check: base (Coinbase\'s list) or robinhood (Robinhood Chain, Robinhood\'s list)' }, address: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: 'the token contract address to check, 0x and 40 hex digits; any token, listed or not. Pass this or ticker' }, ticker: { type: 'string', pattern: '^[A-Za-z0-9.\\-]{1,16}$', description: 'instead of address: a ticker or ISIN (TSLA, TSLAc) that matches exactly one token on the issuer\'s own list on that chain; it never resolves to a look-alike (a copy of a listed ticker resolves to the issuer\'s token, not the copy, so pass a contract you already hold as address); several or none is refused with the candidates. The answer says resolved_from_ticker and the address' }, hours: { type: 'number', minimum: 1, maximum: 720, description: 'how many hours of premium history to summarise (default 72; the HTTP server caps it at what it holds)' }, include_series: { type: 'boolean', description: 'also return series_points, the raw premium time series (large); the session medians in `series` are always there' } }, required: ['chain'], additionalProperties: false, examples: [{ chain: EXAMPLE_TOKEN.chain, address: EXAMPLE_TOKEN.address }, { chain: EXAMPLE_TOKEN.chain, ticker: EXAMPLE_TOKEN.symbol }] },
    annotations: { title: 'Stock token passport', ...READ_ONLY },
  },
  {
    name: 'list_stock_tokens',
    description: 'Call to enumerate or count an issuer\'s list: which stock tokens does the issuer list on this chain? Returns every listed token with its address and ISIN, and the exact count. Each row: symbol, name, contract address, ISIN, multiplier, whether it is minted on the chain and whether the issuer publishes a reference price. The answer opens with the exact count (also the `count` field); quote that number, do not estimate it from the list. On Base many listed tokens are not minted yet and do not trade (`minted`). Use it to enumerate or count the registry; to look up one token by name use find_stock_token, and to check one address use get_stock_passport. ' + CHAIN_HINT + ' ' + NOTICE,
    inputSchema: { type: 'object', properties: { chain: { type: 'string', enum: CHAIN_ENUM, description: 'which chain and issuer list to check: base (Coinbase\'s list) or robinhood (Robinhood Chain, Robinhood\'s list)' } }, required: ['chain'], additionalProperties: false, examples: [{ chain: EXAMPLE_TOKEN.chain }] },
    annotations: { title: 'List an issuer registry', ...READ_ONLY },
  },
])

/**
 * One tool call → MCP content, as the site's own MCP server answers it. Errors in the tool are results with isError,
 * not protocol errors; a site that cannot be reached is one too, never an answer of our own.
 */
export async function callTool (name, args = {}, { origin = siteOrigin(), fetchImpl = fetch } = {}) {
  const fail = (m) => ({ content: [{ type: 'text', text: m }], isError: true })
  // The name and the arguments are checked by handle() against the schemas, as a protocol error; this is the last guard.
  if (!TOOLS.some((t) => t.name === name) || !CHAINS[args.chain]) return fail('invalid arguments')
  try {
    const r = await fetchImpl(`${origin}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    const j = await r.json().catch(() => null)
    if (j && j.result && Array.isArray(j.result.content)) return j.result
    if (j && j.error) return fail(String(j.error.message || 'the site refused the call').slice(0, 300))
    return fail(`the site answered ${r.status} with no result`)
  } catch (e) {
    return fail(`the site could not be reached: ${String(e && e.message || e).slice(0, 200)}`)
  }
}

/** One JSON-RPC message → the response object, or null for a notification. */
export async function handle (msg, opts) {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result })
  const okId = (id) => typeof id === 'string' || Number.isInteger(id)
  const error = (code, message) => ({ jsonrpc: '2.0', id: msg && okId(msg.id) ? msg.id : null, error: { code, message } })
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') return error(-32600, 'invalid request')
  // A client's answer to a request of ours: we send none, so there is nothing to say back.
  if (msg.method === undefined && okId(msg.id) && ('result' in msg || 'error' in msg)) return null
  if (typeof msg.method !== 'string' || (msg.id !== undefined && !okId(msg.id))) return error(-32600, 'invalid request')
  const isNotification = msg.id === undefined
  if (isNotification) return null // a notification is never answered, and never runs a tool
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion
      return reply({ protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSION, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: CALL_FIRST + ' ' + NOTICE })
    }
    case 'ping': return reply({})
    case 'tools/list': return reply({ tools: TOOLS })
    case 'tools/call': {
      // stock_passport, the name before 08.12.2026, still runs get_stock_passport, unlisted (scripts/lib/mcp-tool-aliases.mjs).
      const tool = TOOLS.find((t) => t.name === canonicalTool(msg.params?.name))
      if (!tool) return error(-32602, `unknown tool: ${String(msg.params?.name).slice(0, 40)}`)
      const args = msg.params?.arguments ?? {}
      const bad = invalid(tool.inputSchema, args)
      if (bad) return error(-32602, bad)
      return reply(withDeprecation(await callTool(tool.name, args, opts), msg.params?.name))
    }
    default: return error(-32601, `method not found: ${String(msg.method).slice(0, 40)}`)
  }
}

export function serve ({ input = process.stdin, output = process.stdout, opts } = {}) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity })
  rl.on('line', async (line) => {
    if (!line.trim()) return
    let msg
    try { msg = JSON.parse(line) } catch { output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); return }
    const res = await handle(msg, opts)
    if (res) output.write(JSON.stringify(res) + '\n')
  })
  return rl
}

if (isEntryPoint(import.meta.url)) {
  process.stderr.write('[passport-mcp] ready on stdio\n')
  serve()
}
