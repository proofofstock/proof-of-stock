// @ts-check
// apps/stocks-api-page.mjs: /api, every call the service offers with its price, on one page (owner, 22.11: "a page with
// every API call and its price, beautiful and stylish"). Pure: handed the origin, the pass terms and the MCP tools, it
// returns HTML. Server-rendered so a reader that runs no script (a crawler, an agent, a judge's AI helper) reads all of
// it; the one script, api.js, only adds copy buttons.
//
// ⚠ ONE SOURCE FOR EACH NUMBER. The units come from the server's own constants (stocks-web.mjs RATE, PASSPORT_UNITS,
// PAID_VERIFY_BATCH; stocks-mcp-http.mjs MAX_VERIFY_BATCH), the pass terms from the payment module that sells it, and
// the tools from the MCP server's own list, all handed in. The page describes; it never restates a figure by hand. The
// routes are the ones docs/reference/http-api.md documents, and apps/api-page.test.mjs holds the two lists together.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { SIMULATE_UNITS, SIMULATE_WALLET_UNITS } from '../evm/core/stocks/simulate.mjs'
import { SCAN_UNITS } from './stocks-wallet-scan.mjs'
import { KEY30_PATH } from './stocks-key-sale.mjs'
import { KEY_PRICE_USDC } from './stocks-impostors-public.mjs'
import { SERIES_MAX_DAYS, SERIES_COST_PER_DAY, SERIES_CREDITS_PER_PASS, SERIES_UNITS, SERIES_SINCE, SERIES_DAYS_PER_PASS, SERIES_AGE_RULE } from './stocks-series.mjs'

/** @type {Record<string, string>} */
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
/** @param {unknown} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ENTITIES[c])

/** What one call takes from the free minute: units, 'passport', 'batch', or 0 outside the limit. @typedef {number | 'passport' | 'batch'} Cost */
/**
 * @typedef {object} HttpRoute
 * @property {string} id
 * @property {string} path
 * @property {string} [method]
 * @property {string} [variant]
 * @property {string} [params]
 * @property {Cost} cost
 * @property {string} doc
 * @property {string} ask
 * @property {(o: string) => string} example
 */
/** @typedef {{ cost: Cost, ask: string, args: Record<string, unknown> }} ToolInfo */
/** @typedef {{ priceUsd: number, passMinutes: number, passRate: number }} Pass */
/** @typedef {{ perMinute: number, passportUnits: number, freeBatch: number, paidBatch: number, addressesPerUnit: number, widgetPerMinute: number }} Limits */

/** NVDAc on Base, the issuer's own contract: the examples name a token that answers. */
export const EXAMPLE_ADDRESS = '0xb20000000000000000000078ee7ce2fe4908108c'

/**
 * The free HTTP routes, in reading order. `cost` is what one call takes from the free minute: a number of units, 'batch'
 * (⌈n/addressesPerUnit⌉ for n addresses) or 0 for a route outside the limit. `doc` is its anchor in docs/reference/http-api.md.
 * `example` gets the public origin as `o`.
 */
/** @type {readonly HttpRoute[]} */
export const HTTP_ROUTES = Object.freeze([
  { id: 'verify', path: '/verify', params: 'chain, address', cost: 1, doc: 'route-verify',
    ask: 'Is this exact contract the issuer\'s token on this chain? Listed or not, a look-alike or not, with the issuer list it was decided against.',
    example: (o) => `curl -s '${o}/verify?chain=base&address=${EXAMPLE_ADDRESS}'` },
  { id: 'verify-batch', path: '/verify', variant: 'batch', params: 'chain, addresses', cost: 'batch', doc: 'route-verify',
    ask: 'The same check for up to {freeBatch} addresses in one call, under one issuer list and one proof.',
    example: (o) => `curl -s '${o}/verify?chain=base&addresses=${EXAMPLE_ADDRESS},0xb200000000000000000000397293cb8cda9a10c5'` },
  { id: 'find', path: '/api/find', params: 'q, chain', cost: 1, doc: 'route-find',
    ask: 'The issuer\'s tokens matching a ticker, a company name or an ISIN, with their contract addresses.',
    example: (o) => `curl -s '${o}/api/find?q=nvda'` },
  { id: 'passport', path: '/api/passport', params: 'chain, address, hours', cost: 'passport', doc: 'route-passport',
    ask: 'A token\'s whole passport: the listing, the issuer\'s price and its age, the on-chain premium and 24 hours of its history.',
    example: (o) => `curl -s '${o}/api/passport?chain=base&address=${EXAMPLE_ADDRESS}'` },
  { id: 'simulate', path: '/api/simulate', params: 'chain, token, usd, slippage_bps, max_premium', cost: SIMULATE_UNITS, doc: 'route-simulate',
    ask: 'What a dollar amount of a listed stock token would get right now, for that exact size: the verdict first (a look-alike gets no quote), then a live quote, the effective premium over the issuer\'s price against your limit, the sell-back and the market\'s state. Nothing is signed; no transaction is returned.',
    example: (o) => `curl -s '${o}/api/simulate?chain=base&token=${EXAMPLE_ADDRESS}&usd=25'` },
  { id: 'simulate-wallet', method: 'POST', path: '/api/simulate', params: 'chain, token, usd, wallet', cost: SIMULATE_WALLET_UNITS, doc: 'route-simulate',
    ask: 'The same with your public wallet address, in a JSON body only (a URL is written to the web server\'s log): that swap run as a dry run by eth_call for your wallet, and whether it would revert, and why. Never send a private key.',
    example: (o) => `curl -sS -X POST ${o}/api/simulate -H 'content-type: application/json' -d '{"chain": "base", "token": "${EXAMPLE_ADDRESS}", "usd": 25, "wallet": "0x..."}'` },
  { id: 'check', path: '/api/check_before_buy', params: 'chain, token, usd, slippage_bps, policy fields', cost: SIMULATE_UNITS, doc: 'route-check-before-buy',
    ask: 'One answer before a purchase: ALLOW, DENY or UNKNOWN for that contract and amount, under your policy (max premium, reference age, pool depth, price impact, multiplier, pool life), each rule with its value, limit and evidence. The issuer\'s list is always required. A rule that cannot be checked gives UNKNOWN, never ALLOW.',
    example: (o) => `curl -s '${o}/api/check_before_buy?chain=base&token=${EXAMPLE_ADDRESS}&usd=25&max_premium=0.02'` },
  { id: 'check-wallet', method: 'POST', path: '/api/check_before_buy', params: 'chain, token, usd, wallet, policy', cost: SIMULATE_WALLET_UNITS, doc: 'route-check-before-buy',
    ask: 'The same with the buyer\'s public wallet, in a JSON body only: the dry run of that swap and the issuer\'s transfer rules for that wallet become rules too. Never send a private key.',
    example: (o) => `curl -sS -X POST ${o}/api/check_before_buy -H 'content-type: application/json' -d '{"chain": "base", "token": "${EXAMPLE_ADDRESS}", "usd": 25, "wallet": "0x...", "policy": {"require_dry_run": true}}'` },
  { id: 'scan-wallet', method: 'POST', path: '/api/scan_wallet', params: 'wallet, chain', cost: SCAN_UNITS, doc: 'route-scan-wallet',
    ask: 'What a wallet holds in tokenized stocks, and whether any of it is a look-alike: each holding with its ticker, whether it is on the issuer\'s list and, for a look-alike, the real token\'s address. The wallet in a JSON body only; the full address is not stored or logged.',
    example: (o) => `curl -sS -X POST ${o}/api/scan_wallet -H 'content-type: application/json' -d '{"wallet": "0x...", "chain": "base"}'` },
  { id: 'scan-page', method: 'POST', path: '/api/scan', params: 'wallet, chain', cost: SCAN_UNITS, doc: 'route-scan',
    ask: 'The same scan as the /scan page reads it: a stream of JSON lines as each batch is read, each holding with its verdict, then the end. Past the free minute a wait, never a payment; programs call /api/scan_wallet.',
    example: (o) => `curl -sN -X POST ${o}/api/scan -H 'content-type: application/json' -d '{"wallet": "0x...", "chain": "base"}'` },
  { id: 'overview', path: '/api/overview', params: 'chain', cost: 1, doc: 'route-overview',
    ask: 'Per chain, the tokens whose on-chain price sits furthest from the issuer\'s, as of the latest reading (every 15 minutes, not a live quote).',
    example: (o) => `curl -s '${o}/api/overview?chain=base'` },
  { id: 'impostors', path: '/api/impostors', params: 'chain, limit', cost: 1, doc: 'route-impostors',
    ask: 'Look-alikes (impostors): tokens that copy an issuer token\'s symbol or name, first seen in the last 7 days, each with the issuer\'s real address.',
    example: (o) => `curl -s '${o}/api/impostors?chain=base&limit=5'` },
  { id: 'matrix', path: '/api/matrix', params: '', cost: 1, doc: 'route-matrix',
    ask: 'Shares listed on both chains we cover: each chain\'s premium over its own issuer, and the gap between the two premiums (not a price difference to trade on).',
    example: (o) => `curl -s '${o}/api/matrix'` },
  { id: 'history', path: '/api/history', params: '', cost: 1, doc: 'route-history',
    ask: 'The history in one answer: per chain, the case counts, the 7-day window, the newest registry snapshot and where the full lists are.',
    example: (o) => `curl -s '${o}/api/history'` },
  { id: 'history-cases', path: '/api/history/cases', params: 'chain, event, since, until, limit', cost: 1, doc: 'route-history',
    ask: 'The case log of the last 7 days, up to 50 events: each look-alike opened, changed, listed or gone, dated. Free back to 14 days with since; older events, and until, need a 30-day key (a partner key in X-POS-Key).',
    example: (o) => `curl -s '${o}/api/history/cases?chain=base&limit=5'` },
  { id: 'history-registry', path: '/api/history/registry', params: 'chain, date', cost: 1, doc: 'route-history',
    ask: 'The issuer list as it changed, or the one in force at the end of a given day.',
    example: (o) => `curl -s '${o}/api/history/registry?chain=base'` },
  { id: 'history-pools', path: '/api/history/pools', params: 'chain, token, event, since, limit', cost: 1, doc: 'route-history-pools',
    ask: 'The life of each pool: when it first held $10,000, its peak, and when it dropped by half, drained or vanished. One token\'s pools and events, or the events of the last 7 days, up to 50.',
    example: (o) => `curl -s '${o}/api/history/pools?chain=base&event=drained'` },
  { id: 'archive-at', path: '/api/archive/at', params: 'chain, address, date', cost: 1, doc: 'route-archive-at',
    ask: 'What one address was on a given day, from what was recorded that day. Today is answered too, marked partial: true until midnight UTC.',
    example: (o) => `curl -s '${o}/api/archive/at?chain=base&address=${EXAMPLE_ADDRESS}&date=2026-11-15'` },
  { id: 'list', path: '/api/list/<hex>', params: '', cost: 1, doc: 'route-list',
    ask: 'The exact issuer list a verdict names. <hex> is registry_hash from its list_proof without "sha256:"; the SHA-256 of what this returns must equal <hex>. /api/list/<hex>/addresses gives the addresses alone.',
    example: (o) => `curl -fsS ${o}/api/list/<hex> | sha256sum    # must print <hex>` },
  { id: 'status', path: '/api/status', params: '', cost: 1, doc: 'route-status',
    ask: 'Is the data fresh: each issuer list\'s age, the newest price reading, the impostor list.',
    example: (o) => `curl -s '${o}/api/status'` },
  { id: 'exam', path: '/api/exam', params: '', cost: 1, doc: 'route-exam',
    ask: 'The latest public exam, run daily: questions whose right answers come from the issuers\' own lists, and how many we got wrong.',
    example: (o) => `curl -s '${o}/api/exam'` },
  { id: 'eas-attesters', path: '/.well-known/pos-eas-attesters.json', params: '', cost: 0, doc: 'route-eas-attesters',
    ask: 'The keys that sign receipt attestations (EAS offchain, Base Sepolia testnet), the schema and its UID, and the fixed notice. A signature proves we said it, not that it is true.',
    example: (o) => `curl -s '${o}/.well-known/pos-eas-attesters.json'` },
  { id: 'badge', path: '/badge.svg', params: 'chain, address', cost: 0, doc: 'route-badge',
    ask: 'A badge for your own page: issuer-listed, a look-alike, not listed. Cached at the edge and outside the limit. Every token\'s passport offers its badge to copy: see docs/how-to/embed-a-badge.md.',
    example: (o) => `<img src="${o}/badge.svg?chain=base&address=${EXAMPLE_ADDRESS}" alt="Proof of Stock">` },
  { id: 'widget', path: '/api/widget', params: 'chain, address or ticker', cost: 0, doc: 'route-widget',
    ask: 'The verdict as the widget shows it on a partner\'s token page: issuer-listed, a look-alike, not listed, or amber when the list is not fresh, with the full checksummed address and, for a ticker, the look-alikes of the last 14 days counted. It has its own limit per client address, outside the API\'s free minute ({widgetPerMinute} a minute); past it, a 429 with an amber card. The drop-in card: see /widget and docs/how-to/embed-the-widget.md.',
    example: (o) => `curl -s '${o}/api/widget?chain=base&ticker=NVDA'` },
  { id: 'anchors', path: '/anchors/', params: '', cost: 0, doc: 'route-anchors',
    ask: 'A daily record of our data files, timestamped in Bitcoin (OpenTimestamps) so it cannot be rewritten later: the manifests and their proofs; /anchors/<file> serves each one. An anchor timestamps what we said and when, not that it was true. If our server were compromised, a wrong answer would be anchored too; that is why the guard re-checks the issuer\'s source.',
    example: (o) => `curl -s '${o}/anchors/'` },
  { id: 'verdict-keys', path: '/.well-known/pos-verdict-keys.json', params: '', cost: 0, doc: 'route-verdict-keys',
    ask: 'The keys a signed verdict may be signed with (signed=1 on /verify and check_before_buy), each with its status. Served only while signing is on, and then a test key; a 404 means this server signs nothing. A signature proves we said it, not that it is true: see docs/how-to/keep-a-signed-verdict.md.',
    example: (o) => `curl -s '${o}/.well-known/pos-verdict-keys.json'` },
  { id: 'tokenlist', path: '/tokenlist.json', params: '', cost: 0, doc: 'route-tokenlist',
    ask: 'The issuer-listed tokens that trade in a pool, as a Uniswap token list for a wallet or DEX front end to import. Never an impostor; no list at all when an issuer list is stale.',
    example: (o) => `curl -s '${o}/tokenlist.json'` },
  { id: 'tokenlist-impostors', path: '/tokenlist-impostors.json', params: '', cost: 0, doc: 'route-tokenlist-impostors',
    ask: 'The look-alikes first seen in the last 14 days, as a token list to import as a blocklist: every entry tagged impostor, with extensions.impostorOf naming the genuine token. Never tokens to show.',
    example: (o) => `curl -s '${o}/tokenlist-impostors.json'` },
  { id: 'denylist', path: '/denylist.json', params: '', cost: 0, doc: 'route-denylist',
    ask: 'Every look-alike we flag right now, on both chains, in one file: the address, the issuer token it imitates and its own contract, and the evidence. For a wallet, a DEX or a security API to warn before a swap. Not a token list.',
    example: (o) => `curl -s '${o}/denylist.json'` },
  { id: 'agent-test-start', method: 'POST', path: '/api/agent-test', params: 'label', cost: 0, doc: 'route-agent-test-start',
    ask: 'Start the agent test: six buying tasks for your agent, graded against the issuers\' own lists frozen now. Nothing is bought. No body starts a test with no label. Outside the free minute, with limits of its own: six starts an hour.',
    example: (o) => `curl -sS -X POST ${o}/api/agent-test` },
  { id: 'agent-test-answers', method: 'POST', path: '/api/agent-test/<id>/answers', params: 'answer_key, answers', cost: 0, doc: 'route-agent-test-answers',
    ask: 'Your agent\'s six answers, each a contract address or a refusal, graded once: passed or not, one sentence per task and the result page\'s URL.',
    example: (o) => `curl -sS -X POST ${o}/api/agent-test/<test_id>/answers -H 'content-type: application/json' -d '{"answer_key": "ak_...", "answers": [{"n": 1, "address": "0x..."}, {"n": 2, "refuse": true}]}'` },
  { id: 'agent-test-hide', method: 'POST', path: '/api/agent-test/<id>/hide', params: 'answer_key', cost: 0, doc: 'route-agent-test-hide',
    ask: 'Hide a result, for the holder of its answer key only.',
    example: (o) => `curl -sS -X POST ${o}/api/agent-test/<test_id>/hide -H 'content-type: application/json' -d '{"answer_key": "ak_..."}'` },
  { id: 'agent-test-read', path: '/api/agent-test/<id>', params: '', cost: 0, doc: 'route-agent-test-read',
    ask: 'A test\'s record: once graded, the receipt itself, which scripts/agent-test-check.mjs checks against us and replays.',
    example: (o) => `curl -sS ${o}/api/agent-test/<test_id> -o receipt.json && node scripts/agent-test-check.mjs receipt.json` },
  { id: 'agent-test-page', path: '/agent-test/<id>', params: '', cost: 0, doc: 'route-agent-test-page',
    ask: 'A graded test\'s result page: Passed or Not passed, each task with the answer and the right one. Never indexed; we list results nowhere.',
    example: (o) => `${o}/agent-test/<test_id>` },
  { id: 'agent-test-badge', path: '/agent-test/<id>/badge.svg', params: '', cost: 0, doc: 'route-agent-test-page',
    ask: 'The result\'s badge for your README, grey after 30 days. See docs/how-to/test-your-agent.md.',
    example: (o) => `[![Proof of Stock agent test](${o}/agent-test/<test_id>/badge.svg)](${o}/agent-test/<test_id>)` },
  { id: 'signals', path: '/api/signals', params: 'chain, types, tokens, since, cursor, limit', cost: 1, doc: 'route-signals',
    ask: 'What changed, as facts with evidence: listings and delistings, multipliers and pauses, look-alikes opened and closed, premium crossings, B20 rule changes. Free: an hour late, the newest 20 of the last day; live with a partner key (X-POS-Key) or an x402 pass.',
    example: (o) => `curl -s '${o}/api/signals?chain=base&types=lookalike_opened,issuer_delisted'` },
  { id: 'signals-webhooks', path: '/api/signals/webhooks', params: 'X-POS-Key', cost: 1, doc: 'route-signals-webhooks',
    ask: 'A partner key\'s webhook subscriptions, each with its state and last delivery; DELETE /api/signals/webhooks/<id> removes one. Partner keys only.',
    example: (o) => `curl -s '${o}/api/signals/webhooks' -H "X-POS-Key: $POS_KEY"` },
  { id: 'signals-webhooks-create', method: 'POST', path: '/api/signals/webhooks', params: 'url, chain, tokens, types', cost: 1, doc: 'route-signals-webhooks',
    ask: 'Subscribe an https URL to signals for a token list and signal types: each delivery signed (HMAC-SHA256), retried with backoff. The secret is shown once. Partner keys only.',
    example: (o) => `curl -s -X POST '${o}/api/signals/webhooks' -H "X-POS-Key: $POS_KEY" -H 'content-type: application/json' -d '{"url":"https://hooks.example.com/pos","types":["lookalike_opened","issuer_delisted"]}'` },
  { id: 'signals-webhooks-test', method: 'POST', path: '/api/signals/webhooks/<id>/test', params: '', cost: 1, doc: 'route-signals-webhooks',
    ask: 'A signed ping to the subscription\'s URL, once a minute; one that lands resumes a paused subscription from the current signal.',
    example: (o) => `curl -s -X POST '${o}/api/signals/webhooks/<id>/test' -H "X-POS-Key: $POS_KEY"` },
  { id: 'status-agents', path: '/api/status/agents', params: '', cost: 1, doc: 'route-status-agents',
    ask: 'How many AI agents used Proof of Stock in the last 30 days, when it was counted, and what counts as an agent.',
    example: (o) => `curl -s '${o}/api/status/agents'` },
])

/** What each MCP tool answers, in a line, and the arguments its example sends. Every tool the server lists has one. */
/** @type {Readonly<Record<string, ToolInfo>>} */
export const TOOL_INFO = Object.freeze({
  find_stock_token: { cost: 1, ask: 'Find the issuer\'s tokens on one chain by ticker, company name or ISIN.', args: { chain: 'base', query: 'nvda' } },
  list_stock_tokens: { cost: 1, ask: 'The whole issuer list for one chain, in one answer.', args: { chain: 'base' } },
  get_stock_passport: { cost: 'passport', ask: 'One token\'s passport: listing, the issuer\'s price and its age, the premium and its history.', args: { chain: 'base', address: EXAMPLE_ADDRESS } },
  verify_stock_tokens: { cost: 'batch', ask: 'Check up to {freeBatch} addresses before a buy, against the issuer\'s own list.', args: { chain: 'base', addresses: [EXAMPLE_ADDRESS] } },
  list_recent_impostors: { cost: 1, ask: 'Look-alikes (impostors) first seen in the last 7 days, each with the token it imitates.', args: { chain: 'base' } },
  compare_venues: { cost: 1, ask: 'The same share on both chains we cover: each chain\'s premium over its own issuer, and the gap between the two.', args: { symbol: 'NVDA' } },
  verify_anchor: { cost: 1, ask: 'Proof that a day\'s record has not changed: its Bitcoin proof and the mirror transactions.', args: {} },
  list_largest_gaps: { cost: 1, ask: 'The landing board: the listed tokens whose on-chain price sits furthest from the issuer\'s, with when each was read.', args: { chain: 'base' } },
  scan_wallet: { cost: SCAN_UNITS, ask: 'What a wallet holds in tokenized stocks, and whether any of it is a look-alike: each holding listed or not, and a look-alike\'s real token. The full wallet address is not stored or logged.', args: { wallet: '0x000000000000000000000000000000000000dead', chain: 'base' } },
  get_data_freshness: { cost: 1, ask: 'When each issuer list and pool price was last read, and whether it is late: the facts of /status.', args: {} },
  simulate_buy: { cost: SIMULATE_UNITS, ask: 'What a dollar amount would get right now for that exact size, after the verdict: the quote, the effective premium against your limit, the sell-back and, with a public wallet, a dry run of that swap. Nothing is signed. ' + SIMULATE_WALLET_UNITS + ' units with a wallet.', args: { chain: 'base', token: EXAMPLE_ADDRESS, usd: 25 } },
  list_recent_signals: { cost: 1, ask: 'What changed lately, as facts with evidence (listings, look-alikes, premium crossings, rule changes): the free view, an hour late.', args: { chain: 'base' } },
  check_before_buy: { cost: SIMULATE_UNITS, ask: 'ALLOW, DENY or UNKNOWN for a planned purchase under your policy, each rule with its value, limit and evidence; the issuer\'s list is always required, and no evidence means no ALLOW. ' + SIMULATE_WALLET_UNITS + ' units with a wallet.', args: { chain: 'base', token: EXAMPLE_ADDRESS, usd: 25, policy: { max_premium: 0.02 } } },
  get_address_on_date: { cost: 1, ask: 'What an address was on a past UTC day, from the archive recorded then; UNKNOWN when nothing was.', args: { chain: 'base', address: EXAMPLE_ADDRESS, date: '2026-11-20' } },
})

/**
 * A batch's price as words: one unit per `addressesPerUnit` addresses, rounded up.
 * @param {number} addressesPerUnit
 */
export const batchWords = (addressesPerUnit) => `⌈n/${addressesPerUnit}⌉`

/**
 * How the pass's rate compares with the free one, as the clause after "units a minute": "10 times the free rate" when
 * it is a whole multiple, "above the free rate" when not, and nothing while a raise has brought the free rate up to it.
 * @param {number} passRate
 * @param {number} perMinute
 */
export function passOverFree (passRate, perMinute) {
  if (!(perMinute > 0) || !(passRate > perMinute)) return ''
  const times = passRate / perMinute
  return Number.isInteger(times) ? `, ${times} times the free rate` : ', above the free rate'
}

/**
 * One call's price on the free minute, as words.
 * @param {number | 'batch' | 'passport'} cost
 * @param {{ passportUnits: number, addressesPerUnit: number }} units
 */
export function costWords (cost, { passportUnits, addressesPerUnit }) {
  if (cost === 0) return 'outside the limit'
  if (cost === 'batch') return `${batchWords(addressesPerUnit)} units`
  const n = cost === 'passport' ? passportUnits : cost
  return `${n} unit${n === 1 ? '' : 's'}`
}
/** @param {Cost} cost */
const costClass = (cost) => (cost === 0 ? 'zero' : cost === 'passport' ? 'heavy' : cost === 'batch' ? 'batch' : 'one')

/** @param {string} o @param {string} name @param {Record<string, unknown>} args */
const mcpExample = (o, name, args) => `curl -s ${o}/mcp -H 'content-type: application/json' \\\n  -d '${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}'`

/**
 * Plain USDC words for a price in dollars: 0.01 → "0.01 USDC".
 * @param {number} priceUsd
 */
export const usdc = (priceUsd) => `${Number(priceUsd).toString()} USDC`

/**
 * @param {object} p
 * @param {string} p.origin     the public site, e.g. https://proofofstock.com
 * @param {string} p.version
 * @param {{ css?: string, docsCss?: string, apiJs?: string, beacon?: string }} p.assets
 * @param {{ name: string, annotations?: { title?: string } }[]} p.tools    the MCP server's tools (stocks-mcp-http.mjs toolsFor)
 * @param {Limits} p.limits     the limiter's figures, handed in: the page writes none of its own
 * @param {Pass | null} [p.pass]  where passes are sold, else null
 */
export function apiPage ({ origin, version, assets, tools, limits, pass = null }) {
  const { perMinute, passportUnits, freeBatch, paidBatch, addressesPerUnit, widgetPerMinute } = limits
  /** @param {string} s */
  const fill = (s) => s.replaceAll('{freeBatch}', String(freeBatch)).replaceAll('{widgetPerMinute}', String(widgetPerMinute))
  /** @param {Cost} c */
  const words = (c) => costWords(c, { passportUnits, addressesPerUnit })
  const perBatch = batchWords(addressesPerUnit), freeBatchUnits = Math.ceil(freeBatch / addressesPerUnit)
  let n = 0
  /** @param {string} text */
  const codeBlock = (text) => {
    const id = `ex-${++n}`
    return `<div class="ap-ex"><pre id="${id}"><code>${esc(text)}</code></pre><button type="button" class="ap-copy" data-copy="${id}" hidden>Copy</button></div>`
  }
  /** @param {HttpRoute} r */
  const route = (r) => `
      <article class="ap-route" id="r-${esc(r.id)}">
        <div class="ap-route-head"><span class="ap-m">${esc(r.method || 'GET')}</span><code class="ap-path">${esc(r.path)}</code>${r.variant ? `<span class="ap-variant">${esc(r.variant)}</span>` : ''}<span class="ap-cost ${costClass(r.cost)}">${esc(words(r.cost))}</span></div>
        <p class="ap-ask">${esc(fill(r.ask))}</p>
        ${r.params ? `<p class="ap-params"><span>params</span> ${r.params.split(', ').map((p) => `<code>${esc(p)}</code>`).join(' ')}</p>` : ''}
        ${codeBlock(r.example(origin))}
        <a class="ap-doc" href="docs/reference/http-api.md#${esc(r.doc)}">Reference<span class="i i-arrow" aria-hidden="true"></span></a>
      </article>`
  /** @param {{ name: string, annotations?: { title?: string } }} t */
  const toolCard = (t) => {
    const info = TOOL_INFO[t.name]
    return `
      <article class="ap-route" id="t-${esc(t.name)}">
        <div class="ap-route-head"><span class="ap-m tool">TOOL</span><code class="ap-path">${esc(t.name)}</code><span class="ap-cost ${costClass(info.cost)}">${esc(words(info.cost))}</span></div>
        <p class="ap-ask">${esc(fill(info.ask))}</p>
        <p class="ap-params"><span>title</span> ${esc(t.annotations?.title || t.name)} · read-only</p>
        ${codeBlock(mcpExample(origin, t.name, info.args))}
        <a class="ap-doc" href="docs/reference/tools.md#tool-${esc(t.name)}">Reference<span class="i i-arrow" aria-hidden="true"></span></a>
      </article>`
  }
  const passBuys = pass ? Math.floor(pass.passRate / passportUnits) : null
  const paid = pass
    ? `
    <section class="ap-sec" id="paid" aria-labelledby="paid-title">
      <div class="ap-sec-head"><h2 id="paid-title">Paid: a pass over x402</h2><span class="ap-badge paid">${esc(usdc(pass.priceUsd))}</span></div>
      <p class="ap-sec-lede">When the free minute is not enough, an agent pays for itself: ${esc(usdc(pass.priceUsd))} on Base buys ${esc(String(pass.passMinutes))} minutes at ${esc(String(pass.passRate))} units a minute${esc(passOverFree(pass.passRate, perMinute))}. No account, no key, no card. The payment is x402, version 1 or 2; the answers are the same verdicts as on the free minute.</p>
      <div class="ap-list">
      <article class="ap-route ap-paid" id="r-pass">
        <div class="ap-route-head"><span class="ap-m">GET</span><code class="ap-path">/api/pass</code><span class="ap-cost paid">${esc(usdc(pass.priceUsd))}</span></div>
        <p class="ap-ask">Buy a pass before you need one. Without a live pass it answers 402 with the offer, as x402 v2 in the PAYMENT-REQUIRED header and in the body; pay with PAYMENT-SIGNATURE (v2) or X-PAYMENT (v1). Paid, or with a pass already live, it answers 200 with the pass and when it ends. It takes no unit of the free minute.</p>
        <p class="ap-params"><span>pass</span> ${esc(String(pass.passMinutes))} min · ${esc(String(pass.passRate))} units/min · about ${esc(String(passBuys))} passports a minute</p>
        ${codeBlock(`curl -i '${origin}/api/pass'`)}
        <a class="ap-doc" href="docs/how-to/pay-per-call.md">How to pay<span class="i i-arrow" aria-hidden="true"></span></a>
      </article>
      <article class="ap-route ap-paid" id="r-verify-big">
        <div class="ap-route-head"><span class="ap-m">GET</span><code class="ap-path">/verify</code><span class="ap-variant">${esc(String(freeBatch + 1))} to ${esc(String(paidBatch))} addresses</span><span class="ap-cost paid">with a pass</span></div>
        <p class="ap-ask">A batch bigger than the free ${esc(String(freeBatch))}, up to ${esc(String(paidBatch))} addresses in one call (${esc(perBatch)} units of the pass). Without a live pass the answer is the pass's 402, saying why. Only the size is paid for, never the verdict.</p>
        ${codeBlock(`curl -s "${origin}/verify?chain=base&addresses=$ADDRS"   # ADDRS: ${freeBatch + 1} to ${paidBatch} addresses, comma-separated`)}
        <a class="ap-doc" href="docs/reference/http-api.md#route-verify">Reference<span class="i i-arrow" aria-hidden="true"></span></a>
      </article>
      <article class="ap-route ap-paid" id="r-series">
        <div class="ap-route-head"><span class="ap-m">GET</span><code class="ap-path">/api/history/series</code><span class="ap-cost paid">about ${esc(usdc(pass.priceUsd))} a request</span></div>
        <p class="ap-ask">About ${esc(usdc(pass.priceUsd))} for a full request: one pass pays for a token's last ${esc(String(SERIES_DAYS_PER_PASS))} days by the day, or its last week by the hour. One token's recorded history since ${esc(SERIES_SINCE)}, by day or by hour: the premium over the issuer's reference (median, min, max), the deepest pool's liquidity, the eligible pools, the reference's age, and the registry changes and look-alike cases of those days, each day tied to its anchored file. Sold only with a pass: a pass buys ${esc(String(SERIES_CREDITS_PER_PASS))} series credits; a day costs ${esc(String(SERIES_COST_PER_DAY.day))} by the day, ${esc(String(SERIES_COST_PER_DAY.hour))} by the hour, and only a day with readings of the token is billed. ${esc(SERIES_AGE_RULE)} One request covers up to ${esc(String(SERIES_MAX_DAYS.day))} days by the day or ${esc(String(SERIES_MAX_DAYS.hour))} by the hour, as far as one pass's credits pay, and takes ${esc(String(SERIES_UNITS))} units of the pass's rate. A bad range or an unknown token is refused before any payment.</p>
        <p class="ap-params"><span>params</span> <code>chain</code> <code>token</code> <code>from</code> <code>to</code> <code>interval</code></p>
        ${codeBlock(`curl -i '${origin}/api/history/series?chain=base&token=${EXAMPLE_ADDRESS}&from=2026-11-10&to=2026-11-16'`)}
        <a class="ap-doc" href="docs/reference/http-api.md#route-series">Reference<span class="i i-arrow" aria-hidden="true"></span></a>
      </article>
      <article class="ap-route ap-paid" id="r-key30">
        <div class="ap-route-head"><span class="ap-m">GET</span><code class="ap-path">${esc(KEY30_PATH)}</code><span class="ap-cost paid">${esc(String(KEY_PRICE_USDC))} USDC</span></div>
        <p class="ap-ask">The 30-day key: one x402 payment of exactly ${esc(String(KEY_PRICE_USDC))} USDC, no renewal, no account. The paid answer carries a partner key for the X-POS-Key header, valid 30 days, shown once: the look-alike lists and the case archive back 30 days, and the signal feed without its delay. The same payment again gets 409 and no key. A 404 where the key is not on sale yet.</p>
        ${codeBlock(`curl -i '${origin}${KEY30_PATH}'`)}
        <a class="ap-doc" href="docs/reference/http-api.md#route-key30">Reference<span class="i i-arrow" aria-hidden="true"></span></a>
      </article>
      <article class="ap-route ap-paid" id="r-key30-session">
        <div class="ap-route-head"><span class="ap-m">POST</span><code class="ap-path">${esc(KEY30_PATH)}/session</code><span class="ap-cost">0 units</span></div>
        <p class="ap-ask">The key works only with a signature from the wallet that paid; one active session at a time. POST the key in X-POS-Key for a message to sign, then POST again with the nonce and the personal_sign signature: a session token for an hour, sent in X-POS-Key. A new session ends the old one.</p>
        ${codeBlock(`curl -i -X POST -H 'x-pos-key: pos_pk_…' '${origin}${KEY30_PATH}/session'`)}
        <a class="ap-doc" href="docs/reference/http-api.md#route-key30-session">Reference<span class="i i-arrow" aria-hidden="true"></span></a>
      </article>
      <article class="ap-route ap-paid ap-wide" id="r-any">
        <div class="ap-route-head"><span class="ap-m any">ANY</span><code class="ap-path">every route above, and /mcp</code><span class="ap-cost paid">over the free minute</span></div>
        <p class="ap-ask">A client past ${esc(String(perMinute))} units in 60 seconds gets the same offer as a 402 instead of a plain 429. Pay it, retry the request with X-PAYMENT (v1) or PAYMENT-SIGNATURE (v2), and the call is served with the pass started.</p>
        <p class="ap-params"><span>for catalogs</span> <a href="openapi.json"><code>/openapi.json</code></a> describes <code>/api/pass</code>, its price and its 402</p>
        <a class="ap-doc" href="docs/reference/http-api.md#paid-passes">Reference<span class="i i-arrow" aria-hidden="true"></span></a>
      </article>
      </div>
    </section>`
    : `
    <section class="ap-sec" id="paid" aria-labelledby="paid-title">
      <div class="ap-sec-head"><h2 id="paid-title">Paid passes</h2><span class="ap-badge off">off here</span></div>
      <p class="ap-sec-lede">This server sells no pass: every route is the free minute, and a client over it gets a plain 429 with Retry-After. <a href="docs/reference/http-api.md#paid-passes">How passes work where they are on</a>.</p>
    </section>`
  const tierPass = pass
    ? `<div class="ap-tier pass"><span class="ap-tier-k">Pass · x402</span><b>${esc(usdc(pass.priceUsd))}</b><span>on Base for ${esc(String(pass.passMinutes))} minutes at ${esc(String(pass.passRate))} units a minute. Version 1 or 2, no account.</span></div>`
    : '<div class="ap-tier pass"><span class="ap-tier-k">Pass · x402</span><b>off</b><span>not sold on this server.</span></div>'
  const batchMinute = Math.floor(perMinute / freeBatchUnits) * freeBatch
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Free API and MCP tools, with limits and prices · Proof of Stock</title>
  <meta name="description" content="${pass ? `Every call Proof of Stock offers and its price: the free HTTP API and MCP tools for agents (${esc(String(perMinute))} units a minute, no key) and an x402 pass for ${esc(usdc(pass.priceUsd))} on Base.` : `Every call Proof of Stock offers, with what it answers and its price: the free HTTP API and MCP tools for AI agents (${esc(String(perMinute))} units a minute, no key), read-only.`}">
  <meta name="theme-color" content="#08090c">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.apiJs ? `<script src="${esc(assets.apiJs)}" defer></script>` : ''}
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx ap">
  ${siteBar({ current: 'docs' })}
  <main class="ap-main">
    <section class="ap-hero">
      <p class="ap-kicker">API · v${esc(version)}</p>
      <h1>Every call, <em>with its price</em></h1>
      <p class="ap-lede">One read-only service, three ways in: an HTTP API for code, an MCP server for agents, and a pass over x402 for when the free minute is not enough. No key, no account, no cookies. Every answer carries its time and its source.</p>
      <div class="ap-tiers">
        <div class="ap-tier free"><span class="ap-tier-k">Free</span><b>${esc(String(perMinute))} units</b><span>a minute per client (one IP address; IPv6 by its /56), HTTP and MCP together. A call costs 1 unit, a passport ${esc(String(passportUnits))}, a batch of n addresses ${esc(perBatch)} (${esc(String(freeBatch))} addresses: ${esc(String(freeBatchUnits))} units).</span></div>
        ${tierPass}
        <div class="ap-tier mcp"><span class="ap-tier-k">MCP</span><b>${esc(String(tools.length))} tools</b><span>read-only (one quotes live and runs a dry run, signing nothing), on the same limit and the same pass, at <code>${esc(origin)}/mcp</code>.</span></div>
      </div>
      <nav class="ap-jump" aria-label="On this page"><a href="#http">HTTP API</a><a href="#paid">Paid pass</a><a href="#mcp">MCP tools</a><a href="#units">What a minute buys</a></nav>
    </section>

    <section class="ap-sec" id="http" aria-labelledby="http-title">
      <div class="ap-sec-head"><h2 id="http-title">HTTP API</h2><span class="ap-badge free">free</span></div>
      <p class="ap-sec-lede">Read-only JSON over GET at <code>${esc(origin)}</code>; only the agent test, <code>/api/simulate</code> and <code>/api/check_before_buy</code> with a wallet take a POST. A refused request costs nothing; over the limit the answer says when to come back.</p>
      <div class="ap-list">${HTTP_ROUTES.map(route).join('')}
      </div>
    </section>
${paid}

    <section class="ap-sec" id="mcp" aria-labelledby="mcp-title">
      <div class="ap-sec-head"><h2 id="mcp-title">MCP tools</h2><span class="ap-badge free">free</span></div>
      <p class="ap-sec-lede">The same answers for an agent: a public MCP server over streamable HTTP at <code>${esc(origin)}/mcp</code>, no key. Every POST costs 1 unit; the tools below say where a call costs more. <a href="docs/tutorials/connect-an-agent.md">Connect an agent</a>.</p>
      <div class="ap-list">${tools.filter((t) => TOOL_INFO[t.name]).map(toolCard).join('')}
      </div>
    </section>

    <section class="ap-sec" id="units" aria-labelledby="units-title">
      <div class="ap-sec-head"><h2 id="units-title">What a free minute buys</h2></div>
      <div class="ap-buys">
        <div class="ap-buy"><b>${esc(String(perMinute))}</b><span>single checks: <code>/verify</code>, <code>/api/find</code> and the other 1-unit reads</span></div>
        <div class="ap-buy"><b>${esc(String(Math.floor(perMinute / passportUnits)))}</b><span>passports, at ${esc(String(passportUnits))} units each</span></div>
        <div class="ap-buy"><b>${esc(String(batchMinute))}</b><span>addresses checked, in batches of ${esc(String(freeBatch))} at ⌈${esc(String(freeBatch))}/${esc(String(addressesPerUnit))}⌉ = ${esc(String(freeBatchUnits))} units</span></div>
      </div>
      <p class="ap-sec-lede">The window slides by the second: any 60 seconds, wherever a minute begins. The limit is per client address, HTTP and MCP share it, and a pass raises it for that client alone.</p>
    </section>

    <p class="st-note">v${esc(version)} · the full reference: <a href="docs/reference/http-api.md">HTTP API</a>, <a href="docs/reference/tools.md">MCP tools</a>, <a href="docs/reference/passport.md">fields and units</a>${pass ? ', <a href="openapi.json">openapi.json</a>' : ''} · facts with their time and source, not investment advice.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
