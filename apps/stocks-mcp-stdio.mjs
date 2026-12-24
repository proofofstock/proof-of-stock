#!/usr/bin/env node
// @ts-check
// apps/stocks-mcp-stdio.mjs: Proof of Stock as a LOCAL MCP server on stdio, with the same fourteen tools as the public HTTP
// server (apps/stocks-mcp-http.mjs). Start it with `node apps/stocks-mcp-stdio.mjs` (or `npm run start:stdio`): no
// secrets, no data directory, no environment variable, nothing written to disk.
//
// ONE SOURCE. The tools, their schemas and descriptions, initialize's instructions, the prompts, the argument checks
// (precheck) and every sentence an answer opens with are the HTTP server's own code, run here: createMcpHttp is called
// with a data layer that asks the site's public API instead of the site's memory. tools/list is therefore the HTTP
// server's tools/list as the site serves it (the site's hour window, signing off), never a copy that can drift.
//
// WHERE AN ANSWER COMES FROM. Nothing here holds the issuer lists, the readings or a node, so the data comes from
// https://proofofstock.com, as a client of its public API, under the same free tier as any client:
//   - over REST, then judged and worded here by the HTTP server's code: check_before_buy, simulate_buy, scan_wallet,
//     verify_stock_tokens, find_stock_token, get_stock_passport, get_address_on_date, list_recent_signals;
//   - computed here from public data: get_data_freshness (from /api/status) and verify_anchor (the published /anchors/
//     files: the manifest's SHA-256 is recomputed and each OpenTimestamps proof read on this machine);
//   - answered by the public API's MCP route, as a tools/call to https://proofofstock.com/mcp, because no REST route
//     returns what the tool returns: list_stock_tokens, list_largest_gaps, compare_venues, list_recent_impostors.
//
// THE FREE TIER AND x402. A refusal of the site's rate gate (401, 402, 429) comes back as the tool's error result
// (isError: true, as MCP puts a tool's failures), opening with the site's own message: a 402 carries the site's x402
// offer as it was sent (structuredContent.x402, and the x402 v2 PAYMENT-REQUIRED header decoded in
// structuredContent.payment_required), a 429 its retry_after_s when the site gave one. This server holds no wallet and
// sends no payment, so it cannot pay the offer's resource itself; the result says where to pay (structuredContent.pay_at,
// the offer's own resource on the site). The site keys a pass by the caller's IP address (IPv6: its /56), so a pass
// bought over x402 from the same machine covers this server's calls too. A partner key, optional, is read from POS_KEY and sent as X-POS-Key; with
// none set, nothing identifies the caller but its address.
//
// ⚠ NOTHING LOGGED, NOTHING STORED. stdout carries JSON-RPC lines only and stderr nothing; no request or answer is kept
// after it is sent. One request per tool call (verify_anchor: the index, then the day's files), each with a timeout and
// never retried: an answer that does not come is said as no answer.

import fs from 'node:fs'
import readline from 'node:readline'
import { createMcpHttp, mcpMessage, freshnessOf } from './stocks-mcp-http.mjs'
import { PUBLIC_WINDOW_H } from '../evm/core/stocks/passport.mjs'
import { canonicalTool } from '../scripts/lib/mcp-tool-aliases.mjs'
import { codeFields } from '../evm/core/stocks/answer-codes.mjs'
import { TICKER_REFUSALS } from '../evm/core/stocks/ticker-arg.mjs'
import { ANCHOR_FILE_RE, anchorFrom } from '../scripts/stocks/anchor.mjs'
import { isEntryPoint } from '../scripts/lib/invoked-directly.mjs'
import { CHAINS } from '../scripts/stocks/stock-peg.mjs'

/** The site whose public API answers. Fixed: no environment variable can point this server elsewhere. */
export const ORIGIN = 'https://proofofstock.com'
/** How long one request may take. The site ends its own requests at 20 s; a little more covers the trip. */
export const TIMEOUT_MS = 25_000
/** The largest answer read; anything larger is no answer. */
export const MAX_ANSWER_BYTES = 8 * 1024 * 1024
/** The passport's hour window, as the site's HTTP server offers it (apps/stocks-web.mjs: PUBLIC_HOURS). */
export const MAX_HOURS = PUBLIC_WINDOW_H
/** The tools whose answer no REST route gives: asked of the public API's MCP route, and passed on as it answers. */
export const VIA_MCP = Object.freeze(['list_stock_tokens', 'list_largest_gaps', 'compare_venues', 'list_recent_impostors'])
/** The statuses of the site's rate gate: a partner key refused (401), a paid request (402), the free minute used (429). */
export const GATE_STATUSES = Object.freeze([401, 402, 429])
/** The tools answered over the JSON API or computed here: with VIA_MCP, every tool tools/list names (a test holds it). */
export const REST_TOOLS = Object.freeze(['check_before_buy', 'simulate_buy', 'scan_wallet', 'verify_stock_tokens', 'find_stock_token', 'get_stock_passport', 'list_recent_signals', 'get_address_on_date', 'get_data_freshness', 'verify_anchor'])
/** Where an agent buys a pass: the site's own pass route (apps/stocks-web.mjs: sitePass). */
export const PASS_URL = `${ORIGIN}/api/pass`
/** verify_anchor reads at most this many files of one day (a manifest, a mirror, a Bitcoin check and the proofs). */
const MAX_ANCHOR_FILES = 16

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const USER_AGENT = `proof-of-stock-mcp-stdio/${VERSION}`

/**
 * @typedef {{ status: number, body: any, bytes: Buffer | null, headers: { get: (name: string) => string | null } | null, reason?: string }} Answer
 *   One HTTP answer: status 0 when none came (reason says why: timeout, unreachable, too large).
 * @typedef {(url: string, init: Record<string, any>) => Promise<Response>} FetchLike
 */

/**
 * The client of the public API: one request, a timeout, no retry, nothing logged. `key`: a partner key, sent as X-POS-Key
 * on every request when given (the site answers a wrong one with its own 401, passed on as such).
 * @param {{ origin?: string, fetchImpl?: FetchLike, timeoutMs?: number, key?: string | null }} [opts]
 */
export function createClient ({ origin = ORIGIN, fetchImpl = fetch, timeoutMs = TIMEOUT_MS, key = null } = {}) {
  const keyHeader = typeof key === 'string' && key.trim() ? { 'x-pos-key': key.trim() } : {}
  /**
   * @param {string} path  the path and query, starting with /
   * @param {{ method?: string, json?: unknown, accept?: string }} [opts]
   * @returns {Promise<Answer>}
   */
  async function request (path, { method = 'GET', json, accept = 'application/json' } = {}) {
    /** @type {Response} */
    let r
    try {
      r = await fetchImpl(origin + path, {
        method,
        headers: { accept, 'user-agent': USER_AGENT, ...keyHeader, ...(json === undefined ? {} : { 'content-type': 'application/json' }) },
        body: json === undefined ? undefined : JSON.stringify(json),
        signal: AbortSignal.timeout(timeoutMs),
        // The site answers where it is asked; a redirect is not followed to wherever it points.
        redirect: 'error',
      })
    } catch (e) {
      const name = e && typeof e === 'object' && 'name' in e ? e.name : ''
      return { status: 0, body: null, bytes: null, headers: null, reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable' }
    }
    let bytes
    try { bytes = Buffer.from(await r.arrayBuffer()) } catch (_) { return { status: 0, body: null, bytes: null, headers: null, reason: 'unreachable' } }
    if (bytes.length > MAX_ANSWER_BYTES) return { status: 0, body: null, bytes: null, headers: null, reason: 'too large' }
    let body = null
    try { body = JSON.parse(bytes.toString('utf8')) } catch (_) { body = null }
    return { status: r.status, body, bytes, headers: r.headers }
  }
  return {
    /** @param {string} path */
    get: (path) => request(path),
    /** @param {string} path @param {unknown} json */
    post: (path, json) => request(path, { method: 'POST', json }),
    /** A file's bytes (verify_anchor's proofs are binary). @param {string} path */
    file: (path) => request(path, { accept: '*/*' }),
    /** Whether a partner key is sent: a refusal then names POS_KEY as its likely cause. */
    hasKey: Boolean(keyHeader['x-pos-key']),
    /** One JSON-RPC message to the public API's MCP route. @param {unknown} msg */
    mcp: (msg) => request('/mcp', { method: 'POST', json: msg, accept: 'application/json, text/event-stream' }),
  }
}

/** An error whose message is ours, so the HTTP server's code may show it (apps/stocks-web.mjs: unavailable). */
const publicError = (/** @type {string} */ m) => Object.assign(new Error(m), { public: true })
/** A body without the route's `next`: the HTTP server's code adds its own after the answer. */
const strip = (/** @type {any} */ b) => { if (!b || typeof b !== 'object' || Array.isArray(b)) return b; const { next: _n, ...rest } = b; return rest }
/** The sentence for an answer that did not come, or a route's own error text. */
const noAnswer = (/** @type {Answer} */ r) => (r.status === 0 ? `proofofstock.com gave no answer (${r.reason}); try again in a minute` : (r.body && typeof r.body.error === 'string' ? r.body.error : 'the service is unavailable right now; try again in a minute'))
/**
 * The site's own clock at this answer: its Date header, plus the Age a cache held it for. Null without a Date header. A
 * cached answer is thus as old as it is. Where it is null the answer is refused (siteTimeMissing), never aged or dated
 * on this machine's clock, which may be anything.
 * @param {Answer} r
 */
export function siteNow (r) {
  const d = r.headers ? Date.parse(String(r.headers.get('date') || '')) : NaN
  if (!Number.isFinite(d)) return null
  const age = Number(r.headers && r.headers.get('age'))
  return d + (Number.isFinite(age) && age > 0 ? age * 1000 : 0)
}
/** When the site made this answer: its Date header (a cache's Age is time after it). Null without one. @param {Answer} r */
const madeAt = (r) => { const d = r.headers ? Date.parse(String(r.headers.get('date') || '')) : NaN; return Number.isFinite(d) ? d : null }
/** The refusal of an answer that carries no time of the site's: no age or date is told from this machine's clock. */
const siteTimeMissing = () => publicError('the site\'s answer carried no time (no Date header), so its ages cannot be told; no answer is given')
const q = (/** @type {Record<string, unknown>} */ o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])).toString()

/**
 * The site's rate gate refused the request (401, 402, 429): the tool's error result, opening with the site's own message.
 * The site's /mcp route answers a 401 or 429 as a JSON-RPC error of its own (its message and data kept) and a 402, on
 * every route, as the x402 offer itself (put whole in structuredContent.x402, its v2 PAYMENT-REQUIRED header decoded
 * beside it). The code and action are the closed list's (evm/core/stocks/answer-codes.mjs), by the status.
 * @param {unknown} id @param {Answer} r @param {{ hasKey?: boolean }} [opts]
 */
export function gateResult (id, r, { hasKey = false } = {}) {
  const b = r.body
  const rpc = b && typeof b === 'object' && b.jsonrpc === '2.0' && b.error && typeof b.error === 'object' ? b.error : null
  const code = r.status === 402 ? 'payment_required' : r.status === 429 ? 'rate_limited' : 'refused'
  const said = rpc ? rpc.message : b && typeof b === 'object' ? b.error : null
  const message = typeof said === 'string' && said ? said : code === 'payment_required' ? 'payment required' : code === 'rate_limited' ? 'too many requests, try again in a minute' : 'refused'
  // Where the offer says to pay: its own resource, on the site and nowhere else (a 402 from the site names the route it
  // was asked on, or /mcp). This server cannot present the payment, so the agent pays that address itself. On the site,
  // a payment that answers a route's over-the-limit 402 buys the same pass as /api/pass (docs/how-to/pay-per-call.md:
  // "Get. 200, and a pass"), keyed by the payer's IP address; it is not a one-call purchase.
  const offered = b && typeof b === 'object' && Array.isArray(b.accepts) && b.accepts[0] && typeof b.accepts[0].resource === 'string' ? b.accepts[0].resource : null
  const payAt = offered && offered.startsWith(ORIGIN + '/') ? offered : PASS_URL
  // Ours, after the site's: what this server can and cannot do about it.
  const tail = code === 'payment_required'
    ? (payAt === offered
      ? ` This local server cannot pay this offer: it sends no payment. To pay, repeat this call at ${payAt} yourself with an x402 client and the payment: on the site, that payment buys a pass (the same one ${PASS_URL} sells up front), not this call alone, for the paying machine's IP address, so made from this machine it then covers this server's calls too.`
      : ` This offer does not name an address on ${ORIGIN}, so it is not taken as the site's: pay nothing from it. This local server sends no payment; a pass is bought at ${PASS_URL}, from its own offer, with an x402 client.`) +
      (hasKey ? ' The partner key in POS_KEY did not cover this call.' : ' A partner key, if you have one, goes in POS_KEY.')
    : code === 'rate_limited' ? ' This local server asks once and does not retry; wait, then call again.'
    : hasKey ? ' The partner key in POS_KEY was refused: fix it, or unset POS_KEY to use the free limit.' : ''
  /** @type {Record<string, unknown>} */
  const sc = { ...codeFields(code), error: message + tail, http_status: r.status }
  if (rpc && rpc.data && typeof rpc.data === 'object') sc.site = rpc.data
  if (r.status === 402) {
    sc.x402 = rpc ? null : b
    let v2 = null
    try { const h = r.headers && r.headers.get('payment-required'); v2 = h ? JSON.parse(Buffer.from(h, 'base64').toString('utf8')) : null } catch (_) { v2 = null }
    sc.payment_required = v2
    sc.pay_at = payAt
  }
  // The wait only as the site gave it, in seconds: never a guess of ours.
  if (r.status === 429) { const ra = r.headers ? Number(r.headers.get('retry-after')) : NaN; if (Number.isFinite(ra) && ra > 0) sc.retry_after_s = ra }
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: message + tail }, { type: 'text', text: JSON.stringify(sc) }], structuredContent: sc, isError: true } }
}

/**
 * One tool's data, asked of the public API: the functions createMcpHttp calls for that tool, answering from what came
 * back; or { gate } when the site's rate gate refused.
 * @param {ReturnType<typeof createClient>} client
 * @param {string} name  the tool's own name (an old name already mapped)
 * @param {Record<string, any>} args  arguments the tool's schema accepted
 * @returns {Promise<{ gate: Answer } | { data: Record<string, any>, unmapped?: boolean }>}
 */
async function dataFor (client, name, args) {
  /** @param {Answer} r @param {(r: Answer) => Record<string, any>} make */
  const answered = (r, make) => (GATE_STATUSES.includes(r.status) ? { gate: r } : { data: make(r) })
  /** A route's { status, body } as the site's data functions give it; no answer is a 503 with its sentence. */
  const statusBody = (/** @type {Answer} */ r) => (r.status === 0 || r.body == null ? { status: 503, body: { error: noAnswer(r) } } : { status: r.status, body: strip(r.body) })
  switch (name) {
    case 'check_before_buy': return answered(await client.post('/api/check_before_buy', args), (r) => ({ check: async () => statusBody(r) }))
    case 'simulate_buy': return answered(await client.post('/api/simulate', args), (r) => ({ simulate: async () => statusBody(r) }))
    case 'scan_wallet': {
      const body = { wallet: args.wallet, ...(args.chain == null ? {} : { chain: args.chain }) }
      return answered(await client.post('/api/scan_wallet', body), (r) => ({
        scanWallet: async () => {
          const sb = statusBody(r)
          if (sb.status !== 200) return sb
          const { summary, ...rest } = sb.body || {}
          return { status: 200, body: rest, lead: summary }
        },
      }))
    }
    case 'verify_stock_tokens': {
      const r = await client.get(`/api/verify?${q({ chain: args.chain, addresses: args.addresses.join(',') })}`)
      return answered(r, () => {
        const rows = r.status === 200 && r.body && Array.isArray(r.body.results) ? r.body.results : null
        // One row per address asked, each the row for THAT address: a batch answer of another length, or a row for
        // another address, is no answer for the batch, never a verdict moved onto a neighbour.
        const whole = rows && rows.length === args.addresses.length && rows.every((/** @type {{ address?: unknown } | null} */ x, /** @type {number} */ k) => x && typeof x.address === 'string' && x.address.toLowerCase() === String(args.addresses[k]).toLowerCase())
        return {
          // The batch's one answer stands in for the site's one registry snapshot.
          snapshot: () => r.body,
          verify: (/** @type {string} */ _c, /** @type {string} */ a) => {
            if (rows) {
              if (!whole) throw publicError('the batch answer did not match the addresses asked; no answer is given for the batch')
              const row = rows.find((/** @type {{ address: string }} */ x) => x.address.toLowerCase() === String(a).toLowerCase())
              if (!row) throw publicError('the batch answer did not match the addresses asked; no answer is given for the batch')
              return { status: 'ok', body: strip(row) }
            }
            if (r.status === 503 && r.body && typeof r.body === 'object') return { status: 'unavailable', body: r.body }
            throw publicError(noAnswer(r))
          },
          listProof: () => (r.body && r.body.list_proof) || null,
        }
      })
    }
    case 'find_stock_token': {
      const r = await client.get(`/api/find?${q({ chain: args.chain, q: String(args.query || '').trim().slice(0, 64) })}`)
      // The route says what is missing across chains; the tool says where its one chain's answer comes from and when the
      // site made it (its Date header, never this machine's clock). The route does not give the registry's age, so that
      // field is left out rather than made up: the coverage fields say whether the list read is current.
      return answered(r, () => ({ find: () => {
        if (r.status !== 200 || !r.body) throw publicError(noAnswer(r))
        const { missing: _m, ...b } = strip(r.body)
        const at = madeAt(r)
        if (at == null) throw siteTimeMissing()
        return { ...b, generated_at: new Date(at).toISOString(), source: `${CHAINS[args.chain].issuer} issuer registry` }
      } }))
    }
    case 'get_stock_passport': {
      const ticker = args.ticker != null && args.ticker !== '' ? String(args.ticker) : null
      const address = args.address != null && args.address !== '' ? String(args.address) : null
      // Only a call the tool will run is sent: with both, neither or a malformed address it refuses before any data.
      if ((ticker && address) || (!ticker && !(address && /^0x[0-9a-fA-F]{40}$/.test(address)))) return { data: {} }
      const r = await client.get(`/api/passport?${q({ chain: args.chain, ...(ticker ? { ticker } : { address: address && address.toLowerCase() }), hours: args.hours, series: args.include_series === true ? 1 : null })}`)
      return answered(r, () => ({
        resolveTicker: () => {
          if (r.status === 400 && r.body && TICKER_REFUSALS.includes(r.body.reason)) return { refusal: r.body.reason, candidates: Array.isArray(r.body.candidates) ? r.body.candidates : [] }
          // A list that could not be read for the ticker: the route's 503 names no token.
          if (r.status === 0 || (r.status === 503 && !(r.body && r.body.address))) throw publicError(noAnswer(r))
          const a = r.body && typeof r.body.address === 'string' && /^0x[0-9a-fA-F]{40}$/.test(r.body.address) ? r.body.address : null
          // A passport refused after the ticker resolved keeps the route's refusal: the address only carries the call on.
          return { address: a || '0x' + '0'.repeat(40) }
        },
        passport: async () => statusBody(r),
      }))
    }
    case 'list_recent_signals': {
      const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.join(',') : null)
      const r = await client.get(`/api/signals?${q({ chain: args.chain, types: list(args.types), tokens: list(args.tokens), symbols: list(args.symbols), since: args.since })}`)
      return answered(r, () => ({ signals: () => statusBody(r) }))
    }
    case 'get_address_on_date': {
      const r = await client.get(`/api/archive/at?${q({ chain: args.chain, address: args.address, date: args.date })}`)
      return answered(r, () => ({ archiveAt: () => (r.status === 200 && r.body ? { status: 200, body: r.body } : { status: r.status || 503, error: noAnswer(r) }) }))
    }
    case 'get_data_freshness': {
      const r = await client.get('/api/status')
      // Ages at the site's own time of this answer (siteNow: a cached copy counts as old as it is), so neither this
      // machine's clock nor a cache can make a stopped part look current.
      return answered(r, () => ({ freshness: () => {
        if (r.status !== 200 || !r.body) throw publicError(noAnswer(r))
        const at = siteNow(r)
        if (at == null) throw siteTimeMissing()
        return freshnessOf(r.body, at)
      } }))
    }
    case 'verify_anchor': {
      const idx = await client.get('/anchors/')
      if (GATE_STATUSES.includes(idx.status)) return { gate: idx }
      if (idx.status !== 200 || !idx.body || !Array.isArray(idx.body.days)) return { data: { anchor: () => { throw publicError(noAnswer(idx)) } } }
      // The days the index names with a manifest, newest first whatever its order: a bare call is about the latest
      // anchored day, and a day is looked up only among these. A day with no manifest yet (null) is passed over; one whose
      // manifest is named otherwise than the day's own file stays, and is refused below, never said to have no anchor.
      const entries = idx.body.days.filter((/** @type {any} */ d) => d && typeof d.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.day) && d.manifest != null)
      const days = entries.map((/** @type {any} */ d) => d.day).sort().reverse()
      const day = args.day || days[0]
      const entry = entries.find((/** @type {any} */ d) => d.day === day)
      if (!entry) return { data: { anchor: () => null } }
      // Only the day's own file is that day's manifest: another name (another day's file, a renamed one, a path off
      // /anchors/) is flagged, and no hash is given, since its proofs and its day could not be told apart here.
      const own = `anchors/manifest-${day}.json`
      if (entry.manifest !== own) {
        // The index's name is not repeated: it is the site's text, and only our fixed sentences reach the client.
        return { data: { anchor: () => { throw publicError(`the site's index names the manifest of ${day} under another name than manifest-${day}.json; it is not read here, and no hash is given for that day`) } } }
      }
      // Only the names the site's own file route serves; each read once, held in memory, never written.
      const named = [entry.manifest, entry.mirror, entry.btc_check, ...(Array.isArray(entry.proofs) ? entry.proofs : [])].filter((p) => p != null)
      const paths = named.filter((p) => typeof p === 'string' && p.startsWith('anchors/') && ANCHOR_FILE_RE.test(p.slice('anchors/'.length))).slice(0, MAX_ANCHOR_FILES)
      const got = await Promise.all(paths.map((p) => client.file('/' + p)))
      const gate = got.find((g) => GATE_STATUSES.includes(g.status))
      if (gate) return { gate }
      /** @type {Map<string, Buffer>} */
      const files = new Map()
      paths.forEach((p, k) => { const g = got[k]; if (g.status === 200 && g.bytes) files.set(p.slice('anchors/'.length), g.bytes) })
      // A file the index names that could not be read (refused, absent, past the cap) is said, never quietly dropped.
      const unread = named.map((p) => (typeof p === 'string' ? p.replace(/^anchors\//, '') : '(a name that is not a file)')).filter((n) => !files.has(n))
      return {
        data: {
          anchor: () => {
            if (!files.has(`manifest-${day}.json`)) throw publicError(`the manifest of ${day} could not be read; no hash is given for that day`)
            const a = anchorFrom({ read: (n) => { const b = files.get(n); if (!b) throw new Error('absent'); return b }, names: () => [...files.keys()] }, day)
            if (!a) return null
            const at = `${ORIGIN}/anchors/`
            // The answer the site builds for verify_anchor (apps/stocks-web.mjs), from the same files, read here.
            return {
              day: a.day, sha256: a.sha256, root: 'bitcoin', manifest_url: at + a.manifest,
              proofs: a.proofs.map((p) => ({ ...p, url: at + p.file })),
              mirrors: a.mirrors, mirror_mismatch: a.mirror_mismatch, days,
              computed_here: `The sha256 was recomputed from the published manifest on this machine, by the stdio server, and ${a.proofs.length} ${a.proofs.length === 1 ? 'proof was' : 'proofs were'} read here.${unread.length ? ' Files the index names that could not be read: see unread.' : ''}`,
              ...(unread.length ? { unread } : {}),
              how_to_check: ['Fetch the manifest and recompute its SHA-256: it must be the sha256 above.', 'Fetch a .ots proof beside it and run: ots verify manifest-' + a.day + '.json (opentimestamps-client); a proof still pending completes with ots upgrade.', 'Read each mirror transaction on its own chain: the calldata is ASCII and says the day and this hash.', 'The manifest names each record file of that day, and a snapshot of the look-alike list, by SHA-256, so any of them you hold can be checked against it. It covers nothing before its anchor: until then the day is still being written.'],
            }
          },
        },
      }
    }
    // A tool the HTTP server lists and this file does not map: no answer, said so (REST_TOOLS and VIA_MCP name them all).
    default: return { data: {}, unmapped: true }
  }
}

/**
 * The stdio server's message handler: one parsed JSON-RPC message → the response object, or null for none.
 * @param {{ client?: ReturnType<typeof createClient> }} [opts]
 */
export function createStdioServer ({ client = createClient() } = {}) {
  // The HTTP server with no data: initialize, ping, tools/list, prompts and the argument checks, exactly as the site's.
  const base = createMcpHttp(/** @type {any} */ ({ chains: Object.keys(CHAINS), maxHours: MAX_HOURS }))
  /** @param {any} msg  a message mcpMessage accepted */
  async function handleMessage (msg) {
    if (msg.method !== 'tools/call' || msg.id === undefined) return (await base.handle(null, { msg })).json
    const refused = base.precheck(msg)
    if (refused) return refused.json
    const name = canonicalTool(msg.params.name)
    // The arguments as the site's tool takes them (apps/mcp-forgiving.mjs: an alias renamed, a chain written its way), so
    // the route asked here gets the same fields the HTTP server's tool would run with.
    const args = base.argumentsOf(msg)
    if (VIA_MCP.includes(name)) {
      const r = await client.mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: msg.params })
      if (GATE_STATUSES.includes(r.status)) return gateResult(msg.id, r, { hasKey: client.hasKey })
      if (r.status === 200 && r.body && r.body.jsonrpc === '2.0' && (r.body.result || r.body.error)) return { ...r.body, id: msg.id }
      return { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: noAnswer(r) }], structuredContent: { ...codeFields('unavailable'), error: noAnswer(r) }, isError: true } }
    }
    const got = await dataFor(client, name, args)
    if ('gate' in got) return gateResult(msg.id, got.gate, { hasKey: client.hasKey })
    if (got.unmapped) return { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'this tool is not answered by the local server; call it over https://proofofstock.com/mcp' }], structuredContent: { ...codeFields('unavailable'), error: 'this tool is not answered by the local server; call it over https://proofofstock.com/mcp' }, isError: true } }
    // The HTTP server's own tool code, over this call's data: the same sentences, codes and next steps as the site's.
    // Only the functions this tool calls are given; the HTTP server's code calls no other for it.
    return (await createMcpHttp(/** @type {any} */ ({ chains: Object.keys(CHAINS), maxHours: MAX_HOURS, ...got.data })).handle(null, { msg })).json
  }
  /**
   * One line of the stdio stream → the response line, or null for none.
   * @param {string} line
   */
  async function handleLine (line) {
    const m = mcpMessage(line)
    if ('shape' in m) return m.shape.json ? JSON.stringify(m.shape.json) : null
    try {
      const res = await handleMessage(m.msg)
      return res ? JSON.stringify(res) : null
    } catch (_) {
      // Nothing is logged: the error is said to the client as an internal error, never its text.
      return m.msg.id === undefined ? null : JSON.stringify({ jsonrpc: '2.0', id: m.msg.id, error: { code: -32603, message: 'internal error', data: codeFields('unavailable') } })
    }
  }
  return { handleMessage, handleLine }
}

/**
 * Serve newline-delimited JSON-RPC on stdin/stdout (MCP's stdio transport). Answers may come out of order; each carries
 * its request's id.
 * @param {{ input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, server?: ReturnType<typeof createStdioServer> }} [opts]
 */
export function serve ({ input = process.stdin, output = process.stdout, server = createStdioServer() } = {}) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity })
  rl.on('line', (line) => {
    if (!line.trim()) return
    server.handleLine(line).then((out) => { if (out) output.write(out + '\n') }, () => {})
  })
  return rl
}

// The one variable read, and only when set: a partner key (POS_KEY). Without it the server needs nothing at all.
if (isEntryPoint(import.meta.url)) serve({ server: createStdioServer({ client: createClient({ key: process.env.POS_KEY || null }) }) })
