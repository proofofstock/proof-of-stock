#!/usr/bin/env node
// @ts-check
// scripts/audit/live-audit.mjs: everything an outside agent uses on the live site, called once and checked. Every MCP
// tool (one valid call from the tool's own schema example, then a few invalid ones), every /api/ route, the discovery
// files (llms.txt, openapi.json, the /.well-known/ files, the sitemap), every public page and the internal links on
// them, and the figures the docs state against the constants in code.
//
// ⚠ THE SURFACE COMES FROM THE CODE AND THE LIVE FILES, NEVER FROM A LIST KEPT HERE. The tools are TOOL_ORDER
//   (apps/stocks-mcp-http.mjs) and the live tools/list; the routes are API_EXACT and API_PREFIXES (apps/api-routes.mjs)
//   and the headings of the HTTP reference; the pages are the live sitemap and the public docs. When the code and the
//   live answer disagree it is a `surface` failure at the top of the report and the exit code is 2. What this file does
//   keep is how to call each route (ROUTE_PROBES): a route in the code with no probe here is itself a failure, so a new
//   route can never be skipped quietly.
// ⚠ IT SHARES THE SERVER WITH REAL AGENTS. One request at a time, at most --rpm a minute (default 25) with jitter, and
//   the rate units it spends held under --unit-cap in any 60 s (default 40 of the free 60). Quote-making calls
//   (simulate_buy, check_before_buy and their routes) are held to --quote-budget per chain (default 1) and wallet scans
//   to --scan-budget (default 1, always the burn address). The first 429 stops that request and the run waits 2
//   minutes; 3 consecutive 5xx from one route abort the run.
// ⚠ IT NEVER PAYS. No payment header is ever sent (the client refuses to build one), no key is read or sent, nothing is
//   signed. A paid route is checked by its free path and the shape of its 402 only.
// ⚠ IT MARKS ITSELF FIRST-PARTY WITH NO SECRET. The user agent names proofofstock-probe, which the visit counter leaves
//   out (apps/stocks-analytics.mjs IGNORE_UA); no key is needed or sent.
// ⚠ RESULTS ARE NOT FOR GIT. The report and results.json go to --out, a folder outside the repository; each failure keeps
//   at most a short excerpt of the answer, never a whole body.
//
// Run:  node scripts/audit/live-audit.mjs --out=<folder> [--site=https://proofofstock.com] [--smoke] [--plan]
//         [--only=surface,consistency,mcp,api,pages,links] [--rpm=25] [--unit-cap=40] [--quote-budget=1]
//         [--scan-budget=1] [--quote-gap-s=300] [--max-pages=N] [--max-requests=N] [--strict-surface]
//   --smoke  three requests only (tools/list, /llms.txt, one /verify): proves the wiring.
//   --plan   no network: the surface from the code and the local docs, and the time the run would take.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { API_EXACT, API_PREFIXES, API_SWITCHED } from '../../apps/api-routes.mjs'
import { TOOL_ORDER, ADDRESSES_PER_UNIT, MAX_VERIFY_BATCH, SCAN_EXAMPLE_WALLET } from '../../apps/stocks-mcp-http.mjs'
import { FREE_PER_MINUTE, PASSPORT_UNITS, SIMULATE_UNITS, SIMULATE_WALLET_UNITS, batchUnits } from '../../apps/stocks-web.mjs'
import { SCAN_UNITS } from '../../apps/stocks-wallet-scan.mjs'
import { KEY_PRICE_USDC } from '../../apps/stocks-impostors-public.mjs'
import { CASES_FREE_DAYS } from '../../apps/stocks-history.mjs'
import { MAIN_SECTIONS, RELEASE_PAGES, LIVE_PAGES, SITEMAP_DOCS } from '../../apps/stocks-seo.mjs'
import { SERVER_CARD_PATHS } from '../../apps/mcp-server-card.mjs'
import { ANSWER_CODES, ACTIONS, ACTION_OF, isAnswerCode } from '../../evm/core/stocks/answer-codes.mjs'
import { IGNORE_UA } from '../../apps/stocks-analytics.mjs'
import { FORGIVEN_META_KEY } from '../../apps/mcp-forgiving.mjs'
import { KEYS_PATH } from '../../apps/signed-verdicts.mjs'
import { KNOWN } from '../canary.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The user agent: our name, and the probe word the visit counter leaves out (IGNORE_UA). */
export const UA = 'pos-live-audit/1 (+first-party; proofofstock-probe)'
/** Headers this audit never sends: a payment, a key, a credential. The client throws before such a request leaves. */
export const FORBIDDEN_HEADERS = /^(x-payment|payment-signature|x-pos-key|authorization|cookie)$/i
export const BACKOFF_429_MS = 120_000
export const ABORT_AFTER_5XX = 3
/** Consecutive 5xx or no answer from any routes together that end the run: the site, not one route, is down. */
export const ABORT_AFTER_BAD = 5
/** Links never followed by the link check: each would make a quote or scan a wallet (the probes ask these routes). */
export const BUDGETED_LINK = /^\/api\/(simulate|check_before_buy|scan)/
/** How long to wait before asking again after a 502 to 504 or no connection (a deploy's restart). */
export const RECHECK_MS = 15_000
export const EXCERPT_MAX = 240
/** USDC on Base: the only asset a 402 of ours may ask for. */
export const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
/** A malformed address and a chain nobody has, for the invalid calls. */
export const BAD_ADDRESS = '0x1234'
export const BAD_CHAIN = 'notachain'
/** The public docs the site serves (apps/stocks-web.mjs PUBLIC_DOCS, the same rule). */
export const PUBLIC_DOC = /^(README\.md|legal\.md|(explanation|tutorials|how-to|reference)\/[a-z0-9-]+\.(md|schema\.json))$/
/** Words public text never carries (owner: "checker" is not how we name ourselves; nothing in Russian is published). */
export const BANNED_TEXT = Object.freeze([
  { name: 'cyrillic', re: /[\u0400-\u04FF]+/ },
  { name: 'checker', re: /\bcheckers?\b/i },
])

/**
 * @typedef {'surface'|'consistency'|'mcp'|'api'|'discovery'|'page'|'link'} Area
 * @typedef {'fail'|'warn'|'skip'|'ok'} Severity
 * @typedef {{ area: Area, target: string, check: string, severity: Severity, detail?: string, status?: number|null, repro?: string, excerpt?: string }} Finding
 * @typedef {{ status: number|null, headers: Record<string,string>, text: string, json: any, ms: number, error: string|null, url: string, rechecked?: boolean }} Answer
 * @typedef {{ method?: string, path: string, headers?: Record<string,string>, body?: string|null, units?: number, route?: string, timeoutMs?: number, noRetry?: boolean }} Ask
 * @typedef {{ tools: number, toolsCode: number, routes: number, prefixes: number, pages: number, links: number, discovery: number }} Surface
 */

/** The one action the closed list maps a code to. @param {string} c @returns {string|undefined} */
const actionOf = (c) => /** @type {Record<string, string>} */ (ACTION_OF)[c]
/** A short, single-line piece of an answer, enough to explain a failure. */
/** @param {unknown} s @param {number} [max] */
export const excerptOf = (s, max = EXCERPT_MAX) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max) + '...' : t }
/** @param {string} s */
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`

/** The curl line that asks the same question again. */
/** @param {string} site @param {Ask} a */
export function reproOf (site, a) {
  const parts = ['curl -sS -i']
  const m = a.method || 'GET'
  if (m !== 'GET') parts.push('-X ' + m)
  for (const [k, v] of Object.entries(a.headers || {})) if (k !== 'user-agent') parts.push('-H ' + shq(`${k}: ${v}`))
  if (a.body != null) parts.push('-d ' + shq(a.body))
  parts.push(shq(site + a.path))
  return parts.join(' ')
}

export class AbortRun extends Error {}
export class BudgetSpent extends Error {}

/**
 * The one way this audit talks to the site: sequential, paced, unit-budgeted, never with a payment header.
 * @param {{ site: string, fetchImpl?: typeof fetch, rpm?: number, unitCap?: number, maxRequests?: number,
 *   sleep?: (ms: number) => Promise<void>, now?: () => number, random?: () => number, log?: (s: string) => void, backoffMs?: number, recheckMs?: number }} o
 */
export function createClient (o) {
  const fetchImpl = o.fetchImpl || fetch
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)))
  const now = o.now || Date.now
  const random = o.random || Math.random
  const log = o.log || (() => {})
  const interval = 60_000 / (o.rpm || 25)
  const unitCap = o.unitCap ?? 40
  const backoffMs = o.backoffMs ?? BACKOFF_429_MS
  /** @type {Array<[number, number]>} */
  const spent = []
  /** @type {Map<string, number>} */
  const fivexx = new Map()
  let last = -Infinity
  const recheckMs = o.recheckMs ?? RECHECK_MS
  const stats = { requests: 0, units: 0, r429: 0, r5xx: 0, rechecked: 0, waitedMs: 0 }
  let badInARow = 0
  /**
   * Waits its turn and its units, then counts the request: the pace, the unit cap and the request budget hold for every
   * request this client sends, a recheck included.
   * @param {number} units
   */
  async function gate (units) {
    if (o.maxRequests != null && stats.requests >= o.maxRequests) throw new BudgetSpent(`request budget of ${o.maxRequests} spent`)
    // The pace: one request per interval, plus up to a third of it as jitter.
    const wait = Math.max(0, last + interval + random() * interval / 3 - now())
    if (wait > 0) { stats.waitedMs += wait; await sleep(wait) }
    // The units: never past the cap in any 60 s.
    for (;;) {
      const t = now()
      while (spent.length && t - spent[0][0] >= 60_000) spent.shift()
      const used = spent.reduce((s, [, u]) => s + u, 0)
      if (units === 0 || used + units <= unitCap) break
      const w = 60_000 - (t - spent[0][0]) + 50
      stats.waitedMs += w
      await sleep(w)
    }
    last = now()
    if (units > 0) spent.push([last, units])
    stats.requests++
    stats.units += units
  }
  /** @param {Ask} a @returns {Promise<Answer>} */
  async function request (a) {
    const headers = { 'user-agent': UA, ...(a.headers || {}) }
    for (const k of Object.keys(headers)) if (FORBIDDEN_HEADERS.test(k)) throw new Error(`refused to send header ${k}`)
    if (!IGNORE_UA.test(headers['user-agent'])) throw new Error('the user agent must carry the first-party marker')
    const units = a.units ?? 1
    await gate(units)
    const url = o.site + a.path
    const once = async () => {
      const t0 = now()
      try {
        const r = await fetchImpl(url, { method: a.method || 'GET', headers, body: a.body ?? undefined, redirect: 'manual', signal: AbortSignal.timeout(a.timeoutMs || 30_000) })
        const text = a.method === 'HEAD' ? '' : await r.text()
        /** @type {Record<string,string>} */
        const h = {}
        r.headers.forEach((v, k) => { h[k.toLowerCase()] = v })
        let json = null
        try { json = text ? JSON.parse(text) : null } catch (_) { json = null }
        return /** @type {Answer} */ ({ status: r.status, headers: h, text, json, ms: now() - t0, error: null, url })
      } catch (e) {
        return /** @type {Answer} */ ({ status: null, headers: {}, text: '', json: null, ms: now() - t0, error: e instanceof Error ? e.name + ': ' + e.message : String(e), url })
      }
    }
    let ans = await once()
    // A deploy restarts the server: a few seconds of 502 to 504, or no connection. Asked once more after RECHECK_MS
    // before it counts, through the same pace, unit cap and request budget. Never for a timeout, and never for a call
    // that makes a quote or scans (a.noRetry): a reset may come after the work was done, and two quotes are two quotes.
    const transient = (/** @type {Answer} */ x) => (x.status != null && x.status >= 502 && x.status <= 504) || (x.status == null && !/TimeoutError/.test(x.error || ''))
    if (transient(ans) && recheckMs > 0 && !a.noRetry) {
      stats.rechecked++
      log(`${ans.status ?? 'no answer'} on ${a.path.split('?')[0]}: asked again in ${Math.round(recheckMs / 1000)} s`)
      await sleep(recheckMs)
      stats.waitedMs += recheckMs
      await gate(units)
      ans = { ...(await once()), rechecked: true }
    }
    const route = a.route || a.path.split('?')[0]
    if (ans.status === 429) {
      stats.r429++
      log(`429 on ${route}: backing off ${Math.round(backoffMs / 1000)} s`)
      await sleep(backoffMs)
      stats.waitedMs += backoffMs
    }
    // A 5xx or no answer at all: three in a row from one route, or ABORT_AFTER_BAD in a row from anywhere, end the run.
    const bad = ans.status == null || ans.status >= 500
    if (bad) {
      stats.r5xx++
      const n = (fivexx.get(route) || 0) + 1
      fivexx.set(route, n)
      badInARow++
      if (n >= ABORT_AFTER_5XX) throw new AbortRun(`${n} consecutive 5xx or no answer from ${route} (last ${ans.status ?? ans.error})`)
      if (badInARow >= ABORT_AFTER_BAD) throw new AbortRun(`${badInARow} consecutive 5xx or no answer across routes (last ${route}: ${ans.status ?? ans.error})`)
    } else { fivexx.set(route, 0); badInARow = 0 }
    return ans
  }
  return { request, stats, site: o.site }
}

// ---- checks that read one answer ---------------------------------------------------------------------------------------

/**
 * Every code and action an answer carries, checked against the closed lists: an object with a string `code` and a
 * string `action` must carry a known code mapped to exactly that action. Returns the problems, as sentences.
 * @param {any} body @param {number} [depth]
 */
export function codeProblems (body, depth = 0) {
  /** @type {string[]} */
  const out = []
  if (!body || typeof body !== 'object' || depth > 6) return out
  if (Array.isArray(body)) { for (const x of body.slice(0, 50)) out.push(...codeProblems(x, depth + 1)); return out }
  const c = body.code, a = body.action
  if (typeof c === 'string' && typeof a === 'string') {
    if (!isAnswerCode(c)) out.push(`code "${excerptOf(c, 40)}" is not in the closed list`)
    else if (actionOf(c) !== a) out.push(`code ${c} carries action "${excerptOf(a, 40)}", the list maps it to ${actionOf(c)}`)
  } else if (depth === 0 && typeof c === 'string' && !isAnswerCode(c)) out.push(`top-level code "${excerptOf(c, 40)}" is not in the closed list`)
  if (depth === 0 && typeof a === 'string' && !ACTIONS.includes(a)) out.push(`action "${excerptOf(a, 40)}" is not in the closed list`)
  for (const v of Object.values(body)) if (v && typeof v === 'object') out.push(...codeProblems(v, depth + 1))
  return out
}

/**
 * A small JSON Schema check, enough for a tool's declared outputSchema: type, required, properties,
 * additionalProperties: false, items, enum, const, anyOf and oneOf (as "any of"). Returns the first problems found.
 * @param {any} schema @param {any} v @param {string} [at]
 * @returns {string[]}
 */
export function schemaProblems (schema, v, at = '$') {
  if (!schema || typeof schema !== 'object' || schema === true) return []
  /** @type {string[]} */
  const out = []
  const typeOf = (/** @type {unknown} */ x) => x === null ? 'null' : Array.isArray(x) ? 'array' : Number.isInteger(x) ? 'integer' : typeof x
  if (schema.type) {
    const want = Array.isArray(schema.type) ? schema.type : [schema.type]
    const got = typeOf(v)
    if (!want.some((/** @type {string} */ t) => t === got || (t === 'number' && got === 'integer'))) return [`${at}: ${got}, the schema says ${want.join('|')}`]
  }
  if (schema.enum && !schema.enum.some((/** @type {unknown} */ e) => JSON.stringify(e) === JSON.stringify(v))) out.push(`${at}: ${excerptOf(JSON.stringify(v), 60)} is not in its enum`)
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(v)) out.push(`${at}: not the const`)
  for (const k of ['anyOf', 'oneOf']) if (Array.isArray(schema[k]) && !schema[k].some((s) => schemaProblems(s, v, at).length === 0)) out.push(`${at}: matches none of ${k}`)
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const r of schema.required || []) if (!(r in v)) out.push(`${at}.${r}: required, missing`)
    const props = schema.properties || {}
    for (const [k, s] of Object.entries(props)) if (k in v) out.push(...schemaProblems(s, v[k], `${at}.${k}`))
    if (schema.additionalProperties === false) for (const k of Object.keys(v)) if (!(k in props)) out.push(`${at}.${k}: not in the schema`)
  }
  if (Array.isArray(v) && schema.items) v.slice(0, 50).forEach((x, i) => out.push(...schemaProblems(schema.items, x, `${at}[${i}]`)))
  return out.slice(0, 10)
}

/**
 * The top-level keys of a JSON block in the docs, read even when the block is not valid JSON (an ellipsis, a comment).
 * @param {string} block
 */
export function topKeysOf (block) {
  try { const o = JSON.parse(block); return o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o) : [] } catch (_) { /* read it by hand below */ }
  const keys = []
  let depth = 0, i = 0
  while (i < block.length) {
    const ch = block[i]
    if (ch === '"') {
      let j = i + 1
      while (j < block.length && block[j] !== '"') j += block[j] === '\\' ? 2 : 1
      const s = block.slice(i + 1, j)
      let k = j + 1
      while (k < block.length && /\s/.test(block[k])) k++
      if (depth === 1 && block[k] === ':') keys.push(s)
      i = j + 1
      continue
    }
    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') depth--
    i++
  }
  return [...new Set(keys)]
}

/**
 * The examples the HTTP reference gives: each curl line's method, path and body, and the top-level keys of the JSON
 * block shown right after it (when one is).
 * @param {string} md
 * @param {string} site
 */
export function docExamples (md, site) {
  /** @type {Array<{ method: string, path: string, body: string|null, keys: string[], line: number, multi: boolean }>} */
  const out = []
  const lines = md.split('\n')
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i]
    if (!/^curl\s/.test(l)) continue
    let j = i
    while (/\\\s*$/.test(l) && j + 1 < lines.length) { j++; l = l.replace(/\\\s*$/, ' ') + lines[j].trim() }
    const u = new RegExp(`['"]?(${site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^'"\\s|]*)['"]?`).exec(l)
    if (!u || /<[a-z_]+>|\$[A-Z_]/i.test(u[1])) continue
    const method = (/-X\s+([A-Z]+)/.exec(l) || [])[1] || 'GET'
    const body = (/-d\s+'([^']*)'/.exec(l) || [])[1] ?? null
    /** @type {string[]} */
    let keys = []
    // The code block this curl is in, and the JSON block right after it. A block of several curl lines shows the answer
    // of its first one (the reference writes the main question first): only that one takes the keys.
    let open = i
    while (open > 0 && !lines[open].startsWith('```')) open--
    let close = j + 1
    while (close < lines.length && lines[close].trim() !== '```') close++
    const curls = lines.slice(open + 1, close).filter((x) => /^curl\s/.test(x)).length
    const first = lines.slice(open + 1, close).findIndex((x) => /^curl\s/.test(x)) + open + 1 === i
    for (let k = close + 1; k < Math.min(lines.length, close + 3); k++) {
      if (lines[k].startsWith('```json')) { const end = lines.indexOf('```', k + 1); if (end > k && first) keys = topKeysOf(lines.slice(k + 1, end).join('\n')); break }
    }
    out.push({ method, path: u[1].slice(site.length) || '/', body, keys, line: i + 1, multi: curls > 1 })
  }
  return out
}

/** The routes the reference names in its headings: `## \`GET /api/x\` and \`POST /api/y\``. */
/** @param {string} md */
export function docRoutes (md) {
  const out = new Set()
  for (const m of md.matchAll(/^#{2,3} .*$/gm)) for (const r of m[0].matchAll(/`(?:(?:GET|POST|DELETE)\s+)?(\/[^`\s]*)`/g)) out.add(r[1].replace(/\?.*$/, ''))
  return [...out]
}

/** The visible text of a page: no script, no style, no tag, the common entities decoded. */
/** @param {string} html */
export function visibleText (html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim()
}

/** Banned words in a text, each with a few words around it. */
/** @param {string} text */
export function bannedIn (text) {
  /** @type {string[]} */
  const out = []
  for (const b of BANNED_TEXT) {
    const m = b.re.exec(text)
    if (m) out.push(`${b.name}: "${excerptOf(text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40), 100)}"`)
  }
  return out
}

/** Whether a page says noindex, in a meta tag or a header. */
/** @param {string} html @param {Record<string,string>} headers */
export const noindexOf = (html, headers) => /noindex/i.test(headers['x-robots-tag'] || '') || /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html) || /<meta[^>]+content=["'][^"']*noindex[^"']*["'][^>]+name=["']robots["']/i.test(html)

/**
 * The internal links of a page, absolute, without their fragment: href and src that stay on the site.
 * @param {string} html @param {string} pageUrl @param {string} site
 */
export function internalLinks (html, pageUrl, site) {
  const origin = new URL(site).origin
  const out = new Set()
  for (const m of String(html).matchAll(/\s(?:href|src)=["']([^"'#][^"']*|#[^"']*)["']/gi)) {
    const raw = m[1]
    if (/^(mailto|tel|javascript|data):/i.test(raw) || raw.startsWith('#')) continue
    let u
    try { u = new URL(raw.replace(/&amp;/g, '&'), pageUrl) } catch (_) { continue }
    if (u.origin !== origin) continue
    u.hash = ''
    out.add(u.href)
  }
  return [...out]
}

/** A link's shape: its path and the names of its query parameters. Links with a query are checked a few per shape. */
/** @param {string} href */
export const linkShape = (href) => { const u = new URL(href); return u.pathname + (u.search ? '?' + [...new Set([...u.searchParams.keys()])].sort().join('&') : '') }

/** The page URLs of a sitemap or a sitemap index. */
/** @param {string} xml */
export const locsOf = (xml) => [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'))

/**
 * The x402 offer of a 402, checked: v1 body (`accepts[]`) and, when present, the v2 PAYMENT-REQUIRED header. Never paid.
 * @param {Answer} ans @param {string} site
 */
export function offerProblems (ans, site) {
  /** @type {string[]} */
  const out = []
  const b = ans.json
  if (!b || typeof b !== 'object') return ['the 402 has no JSON body']
  const acc = Array.isArray(b.accepts) ? b.accepts : null
  if (!acc || !acc.length) return ['the 402 has no accepts[]']
  // x402 v1 (a refused request): network "base", maxAmountRequired, resource a URL in each offer. v2 (/api/pass and
  // /api/key30 carry it in the body too): network "eip155:8453", amount, and one resource object for the answer.
  const v2 = b.x402Version === 2
  const origin = new URL(site).origin
  for (const [i, a] of acc.entries()) {
    const amount = v2 ? a.amount : a.maxAmountRequired
    const resource = v2 ? (b.resource && typeof b.resource === 'object' ? b.resource.url : a.resource) : a.resource
    if (a.scheme !== 'exact') out.push(`accepts[${i}].scheme is ${a.scheme}`)
    if (a.network !== (v2 ? 'eip155:8453' : 'base')) out.push(`accepts[${i}].network is ${a.network}, not ${v2 ? 'eip155:8453' : 'base'}`)
    if (String(a.asset || '').toLowerCase() !== USDC_BASE) out.push(`accepts[${i}].asset is not USDC on Base`)
    if (!/^[1-9][0-9]*$/.test(String(amount ?? ''))) out.push(`accepts[${i}].${v2 ? 'amount' : 'maxAmountRequired'} is not a positive atomic amount`)
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(a.payTo || '')) || /^0x0{40}$/i.test(String(a.payTo))) out.push(`accepts[${i}].payTo is not an address`)
    if (typeof resource !== 'string' || !resource.startsWith(origin)) out.push(`accepts[${i}] resource is not on this site`)
  }
  const first = acc[0]
  const bodyAmount = String(v2 ? first.amount : first.maxAmountRequired)
  const h = ans.headers['payment-required']
  if (h) {
    try {
      const hv = JSON.parse(Buffer.from(h, 'base64').toString('utf8'))
      const a2 = Array.isArray(hv.accepts) ? hv.accepts[0] : null
      if (hv.x402Version !== 2) out.push('PAYMENT-REQUIRED is not x402Version 2')
      if (!a2 || a2.network !== 'eip155:8453') out.push('PAYMENT-REQUIRED network is not eip155:8453')
      else if (String(a2.amount) !== bodyAmount) out.push('PAYMENT-REQUIRED amount differs from the body\'s')
      if (a2 && String(a2.asset || '').toLowerCase() !== USDC_BASE) out.push('PAYMENT-REQUIRED asset is not USDC on Base')
      if (a2 && String(a2.payTo || '').toLowerCase() !== String(first.payTo || '').toLowerCase()) out.push('PAYMENT-REQUIRED payTo differs from the body\'s')
    } catch (_) { out.push('PAYMENT-REQUIRED is not base64 JSON') }
  }
  return out
}

/** The atomic amount of a 402's first offer, v1 or v2, or null. @param {any} b */
export const offerAmountOf = (b) => { const a = b && Array.isArray(b.accepts) ? b.accepts[0] : null; const v = a ? (b.x402Version === 2 ? a.amount : a.maxAmountRequired) : null; return /^\d+$/.test(String(v ?? '')) ? Number(v) : null }

// ---- the figures the docs state, against the code ---------------------------------------------------------------------

/**
 * The rules: a pattern over a public text and the figure in code each match must equal. `pass` figures come from the
 * live 402 of /api/pass when the run has one.
 * @param {{ passUsd?: number|null }} [live]
 * @returns {Array<{ name: string, re: RegExp, want: (m: RegExpMatchArray) => Array<[string, number|null]> }>}
 */
export function figureRules (live = {}) {
  return [
    { name: 'free units a minute', re: /(\d+) units in any 60 seconds/g, want: (m) => [[m[1], FREE_PER_MINUTE]] },
    { name: 'free rate limit (llms)', re: /rate limit is (\d+) units/g, want: (m) => [[m[1], FREE_PER_MINUTE]] },
    { name: 'passport units', re: /passport(?:`|\))?(?: \(`[^`]+`\))? costs (\d+)/gi, want: (m) => [[m[1], PASSPORT_UNITS]] },
    { name: 'simulate units', re: /(\d+) units of the (?:rate limit|free minute), (\d+) with a wallet/g, want: (m) => [[m[1], SIMULATE_UNITS], [m[2], SIMULATE_WALLET_UNITS]] },
    { name: 'simulate units (routes)', re: /cost (\d+), or (\d+) with a wallet/g, want: (m) => [[m[1], SIMULATE_UNITS], [m[2], SIMULATE_WALLET_UNITS]] },
    { name: 'addresses per unit', re: /one per (\d+) addresses|\u2308n\/(\d+)\u2309/g, want: (m) => [[m[1] ?? m[2], ADDRESSES_PER_UNIT]] },
    { name: 'verify batch', re: /(\d+) addresses per call/g, want: (m) => [[m[1], MAX_VERIFY_BATCH]] },
    { name: 'scan units', re: /scan_wallet`?\)?`? costs (\d+)|wallet scan(?: \(`[^`]+`\))? (\d+)\b/g, want: (m) => [[m[1] ?? m[2], SCAN_UNITS]] },
    { name: 'scan units of the free minute', re: /(\d+) units of the free minute(?!, \d+ with a wallet)/g, want: (m) => [[m[1], SCAN_UNITS]] },
    { name: 'cases free days', re: /last (\d+) days are free|back to (\d+) free/g, want: (m) => [[m[1] ?? m[2], CASES_FREE_DAYS]] },
    { name: '30-day key price', re: /30-day key[^.\n]{0,60}?\b(\d+) USDC|(\d+) USDC[^.\n]{0,30}30-day key/g, want: (m) => [[m[1] ?? m[2], KEY_PRICE_USDC]] },
    ...(live.passUsd != null ? [{ name: 'pass price', re: /(\d+\.\d+) USDC (?:on Base )?for (?:a )?\d+[- ]minute|pay (\d+\.\d+) USDC on base/gi, want: (/** @type {RegExpMatchArray} */ m) => /** @type {Array<[string, number|null]>} */ ([[m[1] ?? m[2], live.passUsd ?? null]]) }] : []),
  ]
}

/**
 * Each figure a text states that differs from the code: `file:line: rule says X, code Y`.
 * @param {string} text @param {string} where @param {ReturnType<typeof figureRules>} rules
 */
export function figureProblems (text, where, rules) {
  /** @type {Array<{ where: string, rule: string, said: string, code: number|null, line: string }>} */
  const out = []
  const lines = String(text).split('\n')
  lines.forEach((line, i) => {
    for (const r of rules) {
      r.re.lastIndex = 0
      for (const m of line.matchAll(r.re)) {
        for (const [said, code] of r.want(m)) {
          if (said == null || code == null) continue
          if (Number(said) !== code) out.push({ where: `${where}:${i + 1}`, rule: r.name, said, code, line: excerptOf(line, 140) })
        }
      }
    }
  })
  return out
}

// ---- the routes: how to call each one -----------------------------------------------------------------------------

const NVDA = KNOWN.listed.address
const LOOKALIKE = KNOWN.lookalike.address
/**
 * @typedef {{ name: string, method?: string, path: string, body?: object|null, rawBody?: string, contentType?: string, units?: number, timeoutMs?: number,
 *   expect: number[], kind?: 'json'|'offer'|'any'|'empty', quote?: 'base'|'robinhood', scan?: boolean, keys?: string[], codes?: string[], has?: Record<string, unknown> }} Probe
 */
/**
 * How each route of apps/api-routes.mjs is asked: a valid call first, then the invalid ones and what they must answer.
 * A route without an entry is a failure of the run. A probe that makes a quote names its chain (`quote`) and one that
 * scans a wallet says so (`scan`): both are held to their budgets.
 * @type {Record<string, Probe[]>}
 */
export const ROUTE_PROBES = {
  '/api/status': [{ name: 'valid', path: '/api/status', expect: [200] }],
  '/api/status/agents': [{ name: 'valid', path: '/api/status/agents', expect: [200] }],
  '/api/status/b20': [{ name: 'valid', path: '/api/status/b20', expect: [200] }],
  '/api/status/b20/events': [{ name: 'valid', path: '/api/status/b20/events', expect: [200] }],
  '/api/status/faults': [{ name: 'valid', path: '/api/status/faults', expect: [200] }],
  '/api/status/heartbeat': [{ name: 'valid', path: '/api/status/heartbeat', expect: [200] }],
  '/api/status/limits': [{ name: 'valid', path: '/api/status/limits', expect: [200] }],
  '/api/status/payments': [{ name: 'valid', path: '/api/status/payments', expect: [200] }],
  '/api/status/signals': [{ name: 'valid', path: '/api/status/signals', expect: [200] }],
  '/api/status/sitemap': [{ name: 'valid', path: '/api/status/sitemap', expect: [200] }],
  '/api/status/verify-only': [{ name: 'valid, or 404 while no such chain is on', path: '/api/status/verify-only', expect: [200, 404], kind: 'any' }],
  '/api/pass': [{ name: 'the 402 offer, never paid', path: '/api/pass', units: 0, expect: [402, 404], kind: 'offer' }],
  '/api/hit': [{ name: 'a page view ping (our user agent is not counted)', path: '/api/hit?p=%2F', units: 0, expect: [204], kind: 'empty' }],
  '/api/exam': [{ name: 'valid', path: '/api/exam', expect: [200] }],
  '/api/exam/badge.json': [{ name: 'valid', path: '/api/exam/badge.json', expect: [200] }],
  '/api/verify': [
    { name: 'listed token', path: `/api/verify?chain=base&address=${NVDA}`, expect: [200], codes: ['issuer_listed', 'issuer_listed_off_hours'] },
    { name: 'known look-alike', path: `/api/verify?chain=base&address=${LOOKALIKE}`, expect: [200], codes: ['imitates', 'not_listed'] },
    { name: 'bad chain', path: `/api/verify?chain=${BAD_CHAIN}&address=${NVDA}`, expect: [400], codes: ['bad_arguments'] },
    { name: 'malformed address', path: `/api/verify?chain=base&address=${BAD_ADDRESS}`, expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/find': [
    { name: 'valid', path: '/api/find?q=nvda', expect: [200] },
    { name: 'missing q', path: '/api/find', expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/overview': [
    { name: 'valid', path: '/api/overview?chain=base', expect: [200] },
    { name: 'bad chain', path: `/api/overview?chain=${BAD_CHAIN}`, expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/passport': [
    { name: 'valid', path: `/api/passport?chain=base&address=${NVDA}&hours=24`, units: PASSPORT_UNITS, expect: [200] },
    { name: 'malformed address', path: `/api/passport?chain=base&address=${BAD_ADDRESS}`, expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/impostors': [
    { name: 'valid', path: '/api/impostors?chain=base&limit=5', expect: [200] },
    { name: 'bad chain', path: `/api/impostors?chain=${BAD_CHAIN}`, expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/matrix': [{ name: 'valid', path: '/api/matrix', expect: [200] }],
  '/api/archive/at': [
    { name: 'valid', path: `/api/archive/at?chain=base&address=${NVDA}&date=2026-11-15`, expect: [200] },
    { name: 'bad date', path: `/api/archive/at?chain=base&address=${NVDA}&date=yesterday`, expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/history': [{ name: 'valid', path: '/api/history', expect: [200] }],
  '/api/history/series': [{ name: 'the 402 offer of a paid route, never paid', path: `/api/history/series?chain=base&token=${NVDA}&from=2026-11-10&to=2026-11-16`, expect: [402, 403, 404], kind: 'offer' }],
  '/api/history/pools': [
    { name: 'valid', path: `/api/history/pools?chain=base&token=${NVDA}`, expect: [200] },
    { name: 'bad chain', path: `/api/history/pools?chain=${BAD_CHAIN}`, expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/history/cases': [
    { name: 'valid', path: '/api/history/cases?chain=base&event=listed', expect: [200] },
    { name: 'bad event', path: '/api/history/cases?chain=base&event=nosuchevent', expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/history/registry': [
    { name: 'valid', path: '/api/history/registry?chain=base&date=2026-11-10', expect: [200] },
    { name: 'bad date', path: '/api/history/registry?chain=base&date=2026-13-45', expect: [400, 404], codes: ['bad_arguments', 'not_found'] },
  ],
  '/api/simulate': [
    { name: 'valid quote, no wallet', path: '/api/simulate?chain=base&token=TSLAc&usd=25', units: SIMULATE_UNITS, quote: 'base', expect: [200], timeoutMs: 60_000 },
    { name: 'a wallet in the URL is refused', path: `/api/simulate?chain=base&token=TSLAc&usd=25&wallet=${SCAN_EXAMPLE_WALLET}`, expect: [400], codes: ['bad_arguments'] },
    { name: 'negative usd', path: '/api/simulate?chain=base&token=TSLAc&usd=-1', expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/check_before_buy': [
    { name: 'valid, no wallet', path: `/api/check_before_buy?chain=base&token=${NVDA}&usd=100`, units: SIMULATE_UNITS, quote: 'base', expect: [200], timeoutMs: 60_000 },
    { name: 'missing usd', path: `/api/check_before_buy?chain=base&token=${NVDA}`, expect: [400], codes: ['bad_arguments'] },
  ],
  // Behind a switch: off it is the 404 of any unknown address, on it refuses this call before it takes a place or a quote.
  '/api/terminal_check': [{ name: 'missing usd, or 404 while the new terminal is off', path: `/api/terminal_check?chain=base&token=${NVDA}`, expect: [400, 404], codes: ['bad_arguments', 'not_found'] }],
  '/api/scan_wallet': [
    { name: 'the burn address', method: 'POST', path: '/api/scan_wallet', body: { wallet: SCAN_EXAMPLE_WALLET, chain: 'base' }, units: SCAN_UNITS, scan: true, expect: [200], timeoutMs: 60_000 },
    { name: 'malformed wallet', method: 'POST', path: '/api/scan_wallet', body: { wallet: BAD_ADDRESS, chain: 'base' }, expect: [400], codes: ['bad_arguments'] },
    { name: 'a GET is refused', path: '/api/scan_wallet', expect: [400, 405] },
  ],
  '/api/scan': [
    { name: 'malformed wallet', method: 'POST', path: '/api/scan', body: { wallet: BAD_ADDRESS, chain: 'base' }, expect: [400], kind: 'any' },
  ],
  '/api/widget': [
    { name: 'valid', path: `/api/widget?chain=base&address=${NVDA}`, expect: [200] },
    // A wrong embed is a card, not an error (docs: an amber answer is 200 too): state unavailable, with an error.
    { name: 'malformed address is an amber card', path: `/api/widget?chain=base&address=${BAD_ADDRESS}`, expect: [200], has: { state: 'unavailable', tone: 'amber' } },
  ],
  '/api/denylist/decisions': [{ name: 'valid', path: '/api/denylist/decisions', expect: [200] }],
  '/api/signals': [
    { name: 'valid', path: '/api/signals?chain=base&types=lookalike_opened,issuer_delisted', expect: [200] },
    { name: 'bad type', path: '/api/signals?chain=base&types=nosuchtype', expect: [400], codes: ['bad_arguments'] },
  ],
  '/api/signals/webhooks': [{ name: 'no key: refused, not served', path: '/api/signals/webhooks', expect: [401] }],
  '/api/agent-test': [{ name: 'a body that is not JSON is refused (no test is started)', method: 'POST', path: '/api/agent-test', body: null, rawBody: 'x', contentType: 'text/plain', units: 0, expect: [415, 400], kind: 'any' }],
  // The prefixes: an id that does not exist must be a clean 404, never a 5xx.
  'api/signals/webhooks': [{ name: 'unknown id without a key', path: '/api/signals/webhooks/wh_0000000000000000', expect: [401, 404, 405], kind: 'any' }],
  'api/signals': [{ name: 'unknown sub-path', path: '/api/signals/nosuchpath', expect: [404], kind: 'any' }],
  'api/agent-test': [{ name: 'unknown test', path: '/api/agent-test/at_00000000000000000000', units: 0, expect: [404], kind: 'any' }],
  'api/list': [{ name: 'unknown hash', path: '/api/list/' + '0'.repeat(64), expect: [404], kind: 'any' }],
}

/**
 * Documented routes outside /api/ that answer a plain GET, read from the reference's headings, with what they answer.
 * @type {Record<string, { path: string, expect: number[], units: number, kind?: 'json'|'offer'|'any' }>}
 */
export const PLAIN_ROUTES = {
  '/verify': { path: `/verify?chain=base&address=${NVDA}`, expect: [200], units: 1 },
  '/badge.svg': { path: `/badge.svg?chain=base&address=${NVDA}`, expect: [200], units: 0, kind: 'any' },
  '/widget/frame': { path: `/widget/frame?chain=base&address=${NVDA}`, expect: [200], units: 0, kind: 'any' },
  '/anchors/': { path: '/anchors/', expect: [200], units: 0, kind: 'any' },
  '/tokenlist.json': { path: '/tokenlist.json', expect: [200], units: 0 },
  '/tokenlist-impostors.json': { path: '/tokenlist-impostors.json', expect: [200], units: 0 },
  '/denylist.json': { path: '/denylist.json', expect: [200], units: 0 },
  '/api/key30': { path: '/api/key30', expect: [402, 404], units: 0, kind: 'offer' },
  '/api/key30/session': { path: '/api/key30/session', expect: [400, 401, 405], units: 0, kind: 'any' },
}

// ---- the run --------------------------------------------------------------------------------------------------------

/**
 * @param {{ client: ReturnType<typeof createClient>, only?: Set<string>|null, quoteBudget?: number, scanBudget?: number,
 *   maxPages?: number|null, smoke?: boolean, log?: (s: string) => void, onProgress?: (f: Finding[], surface: Surface) => void, docsDir?: string,
 *   quoteGapMs?: number, sleep?: (ms: number) => Promise<void>, now?: () => number }} o
 */
export async function runAudit (o) {
  const { client } = o
  const site = client.site
  const log = o.log || (() => {})
  const want = (/** @type {string} */ a) => !o.only || o.only.has(a)
  /** @type {Finding[]} */
  const findings = []
  /** @type {Record<string, number>} */
  const quotes = { base: o.quoteBudget ?? 1, robinhood: o.quoteBudget ?? 1 }
  let scans = o.scanBudget ?? 1
  // Quotes are spread out: at least quoteGapMs between two quote-making calls (each reaches an aggregator and a node).
  const qSleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)))
  const qNow = o.now || Date.now
  let lastQuote = -Infinity
  const spaceQuote = async () => { const w = lastQuote + (o.quoteGapMs ?? 0) - qNow(); if (w > 0) { log(`next quote in ${Math.round(w / 1000)} s`); await qSleep(w) } lastQuote = qNow() }
  /** @type {Surface} */
  const surface = { tools: 0, toolsCode: TOOL_ORDER.length, routes: API_EXACT.length, prefixes: API_PREFIXES.length, pages: 0, links: 0, discovery: 0 }
  /** @param {Finding} f */
  const add = (f) => { findings.push(f); if (f.severity === 'fail') log(`FAIL ${f.area} ${f.target}: ${f.check}: ${f.detail || ''}`) }
  /** @param {Area} area @param {string} target @param {string} check */
  const ok = (area, target, check) => add({ area, target, check, severity: 'ok' })
  /** @param {Ask} a */
  const ask = async (a) => ({ ans: await client.request(a), repro: reproOf(site, a) })
  const docsDir = o.docsDir || path.join(ROOT, 'docs')
  let id = 1
  /** @param {string} method @param {any} [params] */
  const rpc = (method, params) => JSON.stringify({ jsonrpc: '2.0', id: id++, method, ...(params === undefined ? {} : { params }) })
  const MCP_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }

  /** The common checks of a JSON answer: status, JSON, codes, an error's shape. */
  /** @param {Area} area @param {string} target @param {string} check @param {Answer} ans @param {string} repro @param {{ expect: number[], kind?: string, codes?: string[], keys?: string[], has?: Record<string, unknown> }} p */
  function judge (area, target, check, ans, repro, p) {
    const fail = (/** @type {string} */ detail, sev = /** @type {Severity} */ ('fail')) => add({ area, target, check, severity: sev, detail, status: ans.status, repro, excerpt: excerptOf(ans.error || ans.text) })
    if (ans.error) return fail('no answer: ' + ans.error)
    if (ans.status === 429) return fail('429 rate limited (our own budget or a shared minute)', 'warn')
    if (!p.expect.includes(/** @type {number} */ (ans.status))) return fail(`status ${ans.status}, expected ${p.expect.join(' or ')}`)
    const kind = p.kind || 'json'
    if (kind === 'empty') return ok(area, target, check)
    if (kind === 'offer') {
      if (ans.status === 402) { const probs = offerProblems(ans, site); if (probs.length) return fail('402 offer: ' + probs.join('; ')) }
      return ok(area, target, check)
    }
    if (kind === 'json') {
      if (!/json/i.test(ans.headers['content-type'] || '')) return fail(`content-type ${ans.headers['content-type'] || 'none'}, expected JSON`)
      if (ans.json == null) return fail('the body is not JSON')
    }
    if (ans.json && typeof ans.json === 'object') {
      const probs = codeProblems(ans.json)
      if (probs.length) return fail(probs.join('; '))
      if (/** @type {number} */ (ans.status) >= 400) {
        if (typeof ans.json.error !== 'string') return fail('an error answer without an `error` sentence')
        if (/** @type {number} */ (ans.status) < 500 && ans.status !== 401 && ans.status !== 402 && !isAnswerCode(ans.json.code)) return fail('an error answer without an answer `code`', 'warn')
      }
      if (p.codes && p.codes.length && !p.codes.includes(ans.json.code)) return fail(`code ${ans.json.code ?? 'none'}, expected ${p.codes.join(' or ')}`)
      if (p.has) {
        const off = Object.entries(p.has).filter(([k, v]) => ans.json[k] !== v)
        if (off.length) return fail(off.map(([k, v]) => `${k} is ${JSON.stringify(ans.json[k])}, expected ${JSON.stringify(v)}`).join('; '))
      }
      if (p.keys && p.keys.length) {
        const missing = p.keys.filter((k) => !(k in ans.json))
        if (missing.length) return fail(`the docs show ${missing.join(', ')}, the answer has none of them (docs drift or a dropped field)`)
      }
    }
    return ok(area, target, check)
  }

  // ---- smoke: three requests, the wiring only ---------------------------------------------------------------------
  if (o.smoke) {
    const t = await ask({ method: 'POST', path: '/mcp', headers: MCP_HEADERS, body: rpc('tools/list'), route: '/mcp' })
    const names = (t.ans.json?.result?.tools || []).map((/** @type {any} */ x) => x.name)
    surface.tools = names.length
    compareSets('surface', 'mcp tools/list', 'tools/list against TOOL_ORDER (apps/stocks-mcp-http.mjs)', TOOL_ORDER, names, t.repro)
    const l = await ask({ path: '/llms.txt', units: 0 })
    if (l.ans.status !== 200) add({ area: 'discovery', target: '/llms.txt', check: '200', severity: 'fail', status: l.ans.status, repro: l.repro, excerpt: excerptOf(l.ans.text) })
    else { ok('discovery', '/llms.txt', '200'); figures(l.ans.text, '/llms.txt (live)', null) }
    const v = await ask({ path: `/verify?chain=base&address=${NVDA}` })
    judge('api', '/verify', 'listed token', v.ans, v.repro, { expect: [200], codes: ['issuer_listed', 'issuer_listed_off_hours'] })
    return { findings, surface, stats: client.stats }
  }

  /** @param {Area} area @param {string} target @param {string} check @param {readonly string[]} code @param {string[]} live @param {string} [repro] */
  function compareSets (area, target, check, code, live, repro) {
    const a = new Set(code), b = new Set(live)
    const onlyCode = [...a].filter((x) => !b.has(x)), onlyLive = [...b].filter((x) => !a.has(x))
    if (onlyCode.length || onlyLive.length || !live.length) add({ area, target, check, severity: 'fail', detail: `in code, not live: [${onlyCode.join(', ')}]; live, not in code: [${onlyLive.join(', ')}]${live.length ? '' : ' (the live list is empty)'}`, repro })
    else ok(area, target, check)
  }
  /** @param {string} text @param {string} where @param {number|null} passUsd */
  function figures (text, where, passUsd) {
    const rules = figureRules({ passUsd })
    const probs = figureProblems(text, where, rules)
    const seen = rules.reduce((n, r) => { r.re.lastIndex = 0; return n + [...String(text).matchAll(r.re)].length }, 0)
    if (!probs.length) return add({ area: 'consistency', target: where, check: 'figures match the code', severity: 'ok', detail: `${seen} stated figures checked` })
    for (const p of probs) add({ area: 'consistency', target: p.where, check: p.rule, severity: 'fail', detail: `says ${p.said}, the code says ${p.code}: "${p.line}"` })
  }

  try {
    // ---- surface: what the live site says it has, against the code ------------------------------------------------
    /** @type {any[]} */
    let tools = []
    let passUsd = /** @type {number|null} */ (null)
    let httpApiMd = ''
    if (want('surface') || want('mcp')) {
      const t = await ask({ method: 'POST', path: '/mcp', headers: MCP_HEADERS, body: rpc('tools/list'), route: '/mcp' })
      tools = Array.isArray(t.ans.json?.result?.tools) ? t.ans.json.result.tools : []
      surface.tools = tools.length
      compareSets('surface', 'mcp tools/list', 'tools/list against TOOL_ORDER (apps/stocks-mcp-http.mjs)', TOOL_ORDER, tools.map((x) => x.name), t.repro)
    }
    if (want('surface') || want('consistency') || want('pages') || want('links')) {
      const code = fs.readFileSync(path.join(ROOT, 'apps', 'stocks-web.mjs'), 'utf8') + fs.readFileSync(path.join(ROOT, 'apps', 'mcp-server-card.mjs'), 'utf8')
      const wellKnown = [...new Set([...code.matchAll(/['"`](\/\.well-known\/[A-Za-z0-9._/-]*[A-Za-z0-9])['"`]/g)].map((m) => m[1]))].sort()
      const discovery = [...new Set(['/llms.txt', '/llms-full.txt', '/openapi.json', '/server.json', '/robots.txt', '/sitemap.xml', ...SERVER_CARD_PATHS, ...wellKnown])]
      surface.discovery = discovery.length
      /** @type {Record<string, Answer>} */
      const got = {}
      for (const p of discovery) {
        const r = await ask({ path: p, units: 0, headers: { accept: '*/*' } })
        got[p] = r.ans
        if (r.ans.status !== 200) { add({ area: 'discovery', target: p, check: '200', severity: p === '/.well-known/mcp-registry-auth' || p.startsWith('/.well-known/402index') ? 'warn' : 'fail', status: r.ans.status, repro: r.repro, excerpt: excerptOf(r.ans.text) }); continue }
        if (/\.json$|server-card$/.test(p) && r.ans.json == null) { add({ area: 'discovery', target: p, check: 'JSON', severity: 'fail', detail: 'not JSON', repro: r.repro, excerpt: excerptOf(r.ans.text) }); continue }
        ok('discovery', p, '200')
      }
      const names = tools.map((x) => x.name)
      const mj = got['/.well-known/mcp.json']?.json
      if (mj) {
        const listed = Array.isArray(mj.tools) ? mj.tools.map((/** @type {any} */ x) => (typeof x === 'string' ? x : x?.name)) : []
        compareSets('surface', '/.well-known/mcp.json', 'its tool names against tools/list', names, listed)
        if (mj.start_with && !names.includes(mj.start_with)) add({ area: 'surface', target: '/.well-known/mcp.json', check: 'start_with names a tool', severity: 'fail', detail: String(mj.start_with) })
      }
      for (const p of SERVER_CARD_PATHS) {
        const card = got[p]?.json
        if (!card) continue
        const meta = card._meta?.['com.proofofstock/tools']
        const listed = Array.isArray(meta) ? meta.map((x) => x?.name) : meta && typeof meta === 'object' ? Object.keys(meta) : []
        compareSets('surface', p, 'its tools against tools/list', names, listed)
      }
      const oa = got['/openapi.json']?.json
      if (oa && oa.paths) {
        const routes = new Set([...API_EXACT, ...Object.keys(PLAIN_ROUTES)])
        for (const p of Object.keys(oa.paths)) if (!routes.has(p) && !API_PREFIXES.some(([pre]) => p.startsWith(pre))) add({ area: 'surface', target: '/openapi.json', check: 'every path is a route in code', severity: 'fail', detail: p })
      }
      // The reference's headings against the code's routes: the live copy and the one in this checkout.
      const ref = await ask({ path: '/docs/reference/http-api.md', units: 0, headers: { accept: 'text/markdown, text/plain' } })
      httpApiMd = ref.ans.status === 200 && !/^\s*</.test(ref.ans.text) ? ref.ans.text : fs.readFileSync(path.join(docsDir, 'reference', 'http-api.md'), 'utf8')
      const documented = docRoutes(httpApiMd)
      const apiDocumented = documented.filter((r) => r.startsWith('/api/')).map((r) => r.replace(/<[^>]+>.*$/, ''))
      for (const r of apiDocumented) {
        const known = API_EXACT.includes(r) || API_PREFIXES.some(([pre]) => r.startsWith(pre) || pre === r + '/') || r in PLAIN_ROUTES || r.startsWith('/api/key30')
        if (!known) add({ area: 'surface', target: 'docs/reference/http-api.md', check: 'every documented /api/ route is in apps/api-routes.mjs', severity: 'fail', detail: r })
      }
      for (const r of API_EXACT) if (!API_SWITCHED.includes(r) && !httpApiMd.includes('`' + r) && !httpApiMd.includes(r + '`') && !httpApiMd.includes(r + '?') && !httpApiMd.includes(r + ')')) add({ area: 'surface', target: r, check: 'the route is named in the HTTP reference', severity: 'warn', detail: 'undocumented route' })
      // The docs' own figures.
      if (want('consistency')) {
        const pass = await ask({ path: '/api/pass', units: 0 })
        const amt = pass.ans.status === 402 ? offerAmountOf(pass.ans.json) : null
        passUsd = amt != null ? amt / 1e6 : null
        if (got['/llms.txt']?.status === 200) figures(got['/llms.txt'].text, '/llms.txt (live)', passUsd)
        if (got['/llms-full.txt']?.status === 200) figures(got['/llms-full.txt'].text, '/llms-full.txt (live)', passUsd)
        for (const rel of publicDocs(docsDir)) if (rel.endsWith('.md')) figures(fs.readFileSync(path.join(docsDir, rel), 'utf8'), 'docs/' + rel, passUsd)
      }
      o.onProgress?.(findings, surface)
      // ---- pages: the sitemap and the public docs ------------------------------------------------------------------
      if (want('pages') || want('links')) {
        /** @type {string[]} */
        let locs = locsOf(got['/sitemap.xml']?.text || '')
        if (/<sitemapindex/.test(got['/sitemap.xml']?.text || '')) {
          const parts = locs
          locs = []
          for (const p of parts) { const r = await ask({ path: new URL(p).pathname, units: 0 }); if (r.ans.status !== 200) add({ area: 'discovery', target: new URL(p).pathname, check: 'sitemap part 200', severity: 'fail', status: r.ans.status, repro: r.repro }); locs.push(...locsOf(r.ans.text)) }
        }
        const origin = new URL(site).origin
        const inSitemap = new Set(locs.map((u) => { const x = new URL(u); return x.pathname + x.search }))
        for (const l of locs) if (new URL(l).origin !== origin) add({ area: 'page', target: l, check: 'the sitemap names pages of this site', severity: 'fail', detail: 'another origin' })
        const pages = [...new Set([...inSitemap, ...publicDocs(docsDir).map((rel) => rel === 'README.md' ? '/docs/' : '/docs/' + rel)])]
        surface.pages = pages.length
        const toFetch = o.maxPages != null ? pages.slice(0, o.maxPages) : pages
        /** @type {Map<string, number|null>} */
        const statusOf = new Map()
        /** @type {Map<string, string>} */
        const linkFrom = new Map()
        for (const p of toFetch) {
          const r = await ask({ path: p, units: 0, headers: { accept: 'text/html' } })
          statusOf.set(origin + p, r.ans.status)
          const f = (/** @type {string} */ check, /** @type {string} */ detail, sev = /** @type {Severity} */ ('fail')) => add({ area: 'page', target: p, check, severity: sev, detail, status: r.ans.status, repro: r.repro })
          if (r.ans.status !== 200) { f('200', r.ans.error || `status ${r.ans.status}${r.ans.headers.location ? ' to ' + r.ans.headers.location : ''}`); continue }
          const html = r.ans.text
          const isHtml = /html/i.test(r.ans.headers['content-type'] || '')
          if (inSitemap.has(p) && noindexOf(html, r.ans.headers)) f('a sitemap page is indexable', 'noindex')
          const words = bannedIn(isHtml ? visibleText(html) : html)
          if (words.length) f('no banned words in public text', words.join('; '))
          if (!words.length && !(inSitemap.has(p) && noindexOf(html, r.ans.headers))) ok('page', p, '200, indexable, clean text')
          if (isHtml) for (const l of internalLinks(html, origin + p, site)) if (!linkFrom.has(l)) linkFrom.set(l, p)
        }
        // ---- links: each internal link once; links with a query a few per shape ---------------------------------------
        if (want('links')) {
          /** @type {Map<string, number>} */
          const perShape = new Map()
          const todo = []
          for (const [l] of linkFrom) {
            if (statusOf.has(l)) continue
            const u = new URL(l)
            if (u.pathname === '/mcp') continue // the MCP endpoint: checked by its protocol, not as a link
            // A link to a quote or a scan would spend the quote and scan budgets: those routes are asked by their probes.
            if (BUDGETED_LINK.test(u.pathname)) { if (!perShape.has('budgeted ' + u.pathname)) { perShape.set('budgeted ' + u.pathname, 1); add({ area: 'link', target: u.pathname, check: 'resolves', severity: 'skip', detail: 'a quote or scan route: asked by its probe, never as a link' }) } continue }
            if (u.search) { const s = linkShape(l); const n = perShape.get(s) || 0; if (n >= 2) continue; perShape.set(s, n + 1) }
            todo.push(l)
          }
          surface.links = todo.length
          for (const l of todo) {
            const u = new URL(l)
            const metered = /^\/(api\/|verify)/.test(u.pathname)
            const r = await ask({ path: u.pathname + u.search, units: metered ? (u.pathname === '/api/passport' ? PASSPORT_UNITS : 1) : 0, headers: { accept: 'text/html,*/*' } })
            // The verdict key file is served only while signing is on (docs: a 404 otherwise): a 404 there is the state, not a dead link.
            const conditional = u.pathname === KEYS_PATH && r.ans.status === 404
            if (r.ans.status == null || (r.ans.status >= 400 && r.ans.status !== 405 && r.ans.status !== 402)) add({ area: 'link', target: u.pathname + u.search, check: 'resolves', severity: r.ans.status === 429 || conditional ? 'warn' : 'fail', status: r.ans.status, detail: `linked from ${linkFrom.get(l)}${r.ans.error ? ': ' + r.ans.error : ''}${conditional ? ' (served only while signing is on: signing is off)' : ''}`, repro: r.repro })
            else ok('link', u.pathname + u.search, 'resolves')
          }
          for (const [l, s] of statusOf) if (s != null && s >= 400) { /* already reported as a page */ void l }
        }
        o.onProgress?.(findings, surface)
      }
    }

    // ---- MCP: the protocol, then each tool ------------------------------------------------------------------------
    if (want('mcp')) {
      const mcp = async (/** @type {string} */ body, units = 1, noRetry = false) => ask({ method: 'POST', path: '/mcp', headers: MCP_HEADERS, body, units, route: '/mcp', timeoutMs: 60_000, noRetry })
      /** @type {Array<[string, string, (j: any) => any]>} */
      const proto = [
        ['initialize', rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pos-live-audit', version: '1' } }), (j) => j?.result?.protocolVersion === '2025-06-18' && j.result.serverInfo],
        ['ping', rpc('ping'), (j) => j?.result && typeof j.result === 'object'],
        ['prompts/list', rpc('prompts/list'), (j) => Array.isArray(j?.result?.prompts)],
        ['unknown method is -32601 not_found', rpc('nosuch/method'), (j) => j?.error?.code === -32601 && j.error.data?.code === 'not_found'],
      ]
      for (const [name, body, good] of proto) {
        const r = await mcp(body)
        if (r.ans.status !== 200 || !r.ans.json || r.ans.json.jsonrpc !== '2.0' || !good(r.ans.json)) add({ area: 'mcp', target: 'protocol', check: String(name), severity: 'fail', status: r.ans.status, repro: r.repro, excerpt: excerptOf(r.ans.text) })
        else ok('mcp', 'protocol', String(name))
      }
      const plist = await mcp(rpc('prompts/list'))
      for (const p of plist.ans.json?.result?.prompts || []) {
        const args = Object.fromEntries((p.arguments || []).filter((/** @type {any} */ a) => a.required).map((/** @type {any} */ a) => [a.name, a.name === 'chain' ? 'base' : a.name === 'usd' ? '100' : 'NVDAc']))
        const r = await mcp(rpc('prompts/get', { name: p.name, arguments: args }))
        if (r.ans.status !== 200 || !Array.isArray(r.ans.json?.result?.messages)) add({ area: 'mcp', target: 'prompt ' + p.name, check: 'prompts/get', severity: 'fail', status: r.ans.status, repro: r.repro, excerpt: excerptOf(r.ans.text) })
        else ok('mcp', 'prompt ' + p.name, 'prompts/get')
      }
      const wrongType = await ask({ method: 'POST', path: '/mcp', headers: { 'content-type': 'text/plain' }, body: rpc('ping'), route: '/mcp' })
      if (wrongType.ans.status !== 415) add({ area: 'mcp', target: 'protocol', check: 'text/plain body is 415', severity: 'fail', status: wrongType.ans.status, repro: wrongType.repro })
      else ok('mcp', 'protocol', 'text/plain body is 415')
      const notJson = await ask({ method: 'POST', path: '/mcp', headers: MCP_HEADERS, body: '{not json', route: '/mcp' })
      if (notJson.ans.status !== 400 || notJson.ans.json?.error?.code !== -32700) add({ area: 'mcp', target: 'protocol', check: 'a body that is not JSON is 400 / -32700', severity: 'fail', status: notJson.ans.status, repro: notJson.repro, excerpt: excerptOf(notJson.ans.text) })
      else ok('mcp', 'protocol', 'a body that is not JSON is 400 / -32700')
      const get = await ask({ path: '/mcp', headers: { accept: 'text/event-stream' }, route: '/mcp' })
      if (get.ans.status !== 405) add({ area: 'mcp', target: 'protocol', check: 'GET with text/event-stream is 405', severity: 'fail', status: get.ans.status, repro: get.repro })
      else ok('mcp', 'protocol', 'GET with text/event-stream is 405')

      for (const tool of tools) {
        const name = tool.name
        const schema = tool.inputSchema || {}
        const props = schema.properties || {}
        let args = { ...(Array.isArray(schema.examples) && schema.examples[0] ? schema.examples[0] : {}) }
        delete args.wallet; delete args.signed; delete args.nonce
        if (name === 'scan_wallet') args = { wallet: SCAN_EXAMPLE_WALLET, chain: 'base' }
        if (!Object.keys(args).length && (schema.required || []).length) add({ area: 'mcp', target: name, check: 'the schema has an example to call it with', severity: 'warn', detail: 'no examples[0]' })
        const isQuote = name === 'simulate_buy' || name === 'check_before_buy'
        const chain = typeof args.chain === 'string' ? args.chain : 'base'
        // The valid call.
        const call = { name, arguments: args }
        const units = batchUnits({ jsonrpc: '2.0', id: 0, method: 'tools/call', params: call })
        if (isQuote && !(quotes[chain] > 0)) add({ area: 'mcp', target: name, check: 'valid call', severity: 'skip', detail: `quote budget for ${chain} spent` })
        else if (name === 'scan_wallet' && !(scans > 0)) add({ area: 'mcp', target: name, check: 'valid call', severity: 'skip', detail: 'scan budget spent' })
        else {
          if (isQuote) { quotes[chain]--; await spaceQuote() }
          if (name === 'scan_wallet') scans--
          const r = await mcp(rpc('tools/call', call), units, isQuote || name === 'scan_wallet')
          const j = r.ans.json
          const fail = (/** @type {string} */ detail, sev = /** @type {Severity} */ ('fail')) => add({ area: 'mcp', target: name, check: 'valid call ' + excerptOf(JSON.stringify(args), 120), severity: sev, detail, status: r.ans.status, repro: r.repro, excerpt: excerptOf(r.ans.text) })
          if (r.ans.error) fail('no answer: ' + r.ans.error)
          else if (r.ans.status === 429) fail('429', 'warn')
          else if (r.ans.status !== 200) fail(`status ${r.ans.status}`)
          else if (!j || j.jsonrpc !== '2.0' || j.id == null) fail('not a JSON-RPC 2.0 answer with an id')
          else if (j.error) fail(`JSON-RPC error ${j.error.code}: ${excerptOf(j.error.message, 120)}`)
          else if (!j.result || !Array.isArray(j.result.content)) fail('result.content is not an array')
          else if (j.result.isError) {
            const sc = j.result.structuredContent
            fail(`isError on a valid call${sc?.code ? ' (' + sc.code + ')' : ''}`, sc?.code === 'unavailable' || sc?.code === 'simulation_timeout' || sc?.code === 'rate_limited' ? 'warn' : 'fail')
          } else {
            const sc = j.result.structuredContent ?? (() => { try { return JSON.parse(j.result.content.find((/** @type {any} */ c) => c.type === 'text')?.text || '') } catch (_) { return null } })()
            const probs = [...codeProblems(sc)]
            if (tool.outputSchema) probs.push(...schemaProblems(tool.outputSchema, j.result.structuredContent).map((s) => 'outputSchema ' + s))
            if (probs.length) fail(probs.join('; '))
            else ok('mcp', name, 'valid call')
          }
        }
        // The invalid calls: each must be a clean refusal with an answer code.
        /** @type {Array<[string, any]>} */
        const bad = []
        // A scan's invalid calls never name the burn address: the one valid scan of it is the only one sent all night
        // (a wallet scan is capped per address and day), so a refusal that slipped through could not spend that scan.
        const scanArgs = name === 'scan_wallet' && typeof args.wallet === 'string' ? { ...args, wallet: '0x' + '0'.repeat(40) } : args
        if (props.chain) bad.push(['bad chain', { ...scanArgs, chain: BAD_CHAIN }])
        const addrKey = ['address', 'token', 'wallet'].find((k) => props[k])
        if (addrKey) bad.push(['malformed ' + addrKey, { ...scanArgs, [addrKey]: BAD_ADDRESS }])
        else if (props.addresses) bad.push(['malformed addresses', { ...scanArgs, addresses: [BAD_ADDRESS] }])
        const req = (schema.required || []).find((/** @type {string} */ k) => k !== 'chain') || (schema.required || [])[0]
        if (req) { const a = { ...scanArgs }; delete a[req]; bad.push(['missing ' + req, a]) }
        if (!bad.length && schema.additionalProperties === false) bad.push(['unknown argument', { ...scanArgs, nosuchargument: 1 }])
        for (const [label, a] of bad.slice(0, 3)) {
          // An invalid quote call that slips through may quote: it is never sent once that chain's budget is spent.
          const quoteChain = typeof a.chain === 'string' && a.chain in quotes ? a.chain : chain
          if (isQuote && !(quotes[quoteChain] > 0)) { add({ area: 'mcp', target: name, check: 'invalid: ' + label, severity: 'skip', detail: `quote budget for ${quoteChain} spent` }); continue }
          const r = await mcp(rpc('tools/call', { name, arguments: a }), 1, isQuote || name === 'scan_wallet')
          const j = r.ans.json
          const fail = (/** @type {string} */ detail, sev = /** @type {Severity} */ ('fail')) => add({ area: 'mcp', target: name, check: 'invalid: ' + label, severity: sev, detail, status: r.ans.status, repro: r.repro, excerpt: excerptOf(r.ans.text) })
          if (r.ans.error) { fail('no answer: ' + r.ans.error); continue }
          if (r.ans.status === 429) { fail('429', 'warn'); continue }
          if (r.ans.status !== 200 || !j || j.jsonrpc !== '2.0') { fail(`status ${r.ans.status}: a refusal is a 200 JSON-RPC answer`); continue }
          if (j.error) {
            const code = j.error.data?.code
            if (j.error.code === -32603 || !isAnswerCode(code)) fail(`JSON-RPC error ${j.error.code} with data.code ${code ?? 'none'}`)
            else if (actionOf(code) !== j.error.data?.action) fail(`data.action ${j.error.data?.action} does not match ${code}`)
            else ok('mcp', name, 'invalid: ' + label)
            continue
          }
          const sc = j.result?.structuredContent
          if (j.result?.isError) {
            if (sc && typeof sc.code === 'string' && !isAnswerCode(sc.code)) fail(`isError with code ${sc.code}, not in the list`)
            else ok('mcp', name, 'invalid: ' + label)
            continue
          }
          // Accepted. The forgiving layer may have fixed the arguments (it says so); otherwise invalid input passed.
          // Accepted. The forgiving layer may have fixed the arguments (it says so in _meta); or the answer is itself a
          // refusal in the closed list (a ticker that names no token: not_listed / do_not_buy). Either is clean.
          const forgiven = j.result?._meta?.[FORGIVEN_META_KEY]
          // A quote tool that answered may have quoted: it is charged to the quote budget as a valid call is.
          if (isQuote) { quotes[quoteChain]--; log(`an invalid ${name} call was answered: charged to the ${quoteChain} quote budget`) }
          const code = sc && typeof sc.code === 'string' ? sc.code : null
          if (forgiven) add({ area: 'mcp', target: name, check: 'invalid: ' + label, severity: 'warn', detail: 'accepted after forgiving the arguments (' + excerptOf(JSON.stringify(forgiven), 120) + ')', status: r.ans.status, repro: r.repro })
          // A malformed address is never a question to answer: it is refused as bad_arguments, or the 0x value was read
          // as something else (a ticker search), which is the bug this check exists for.
          else if (label.startsWith('malformed')) fail(`a malformed address was answered (code ${code ?? 'none'}), not refused as bad_arguments`)
          // A buy or a listed verdict is a success, never a refusal: issuer_listed asks for check_before_buy since 24.12,
          // and an invalid call answered with it is still answered as a success.
          else if (code && isAnswerCode(code) && actionOf(code) !== 'buy_ok' && code !== 'issuer_listed' && !codeProblems(sc).length) ok('mcp', name, 'invalid: ' + label + ' (answered ' + code + ')')
          else fail(code ? `invalid input answered as a success with code ${code}` : 'invalid input answered as a success, with no answer code')
        }
        o.onProgress?.(findings, surface)
      }
    }

    // ---- the HTTP routes ------------------------------------------------------------------------------------------
    if (want('api')) {
      const groups = [...API_EXACT, ...API_PREFIXES.map(([, g]) => g)]
      const examples = docExamples(httpApiMd || fs.readFileSync(path.join(docsDir, 'reference', 'http-api.md'), 'utf8'), 'https://proofofstock.com')
      for (const g of groups) {
        const probes = ROUTE_PROBES[g]
        if (!probes) { add({ area: 'api', target: g, check: 'the audit has a probe for every route in code', severity: 'fail', detail: 'no entry in ROUTE_PROBES: add one' }); continue }
        for (const p0 of probes) {
          const ex = p0.name.startsWith('valid') || p0.name === 'listed token' ? (examples.find((e) => e.method === (p0.method || 'GET') && e.path === p0.path && e.keys.length)
            ?? examples.find((e) => e.method === (p0.method || 'GET') && !e.multi && e.path.split('?')[0] === p0.path.split('?')[0] && e.keys.length)) : null
          const p = { ...p0, keys: ex && !p0.keys ? ex.keys : p0.keys }
          if (p.quote && !(quotes[p.quote] > 0)) { add({ area: 'api', target: g, check: p.name, severity: 'skip', detail: `quote budget for ${p.quote} spent` }); continue }
          if (p.scan && !(scans > 0)) { add({ area: 'api', target: g, check: p.name, severity: 'skip', detail: 'scan budget spent' }); continue }
          if (p.quote) { quotes[p.quote]--; await spaceQuote() }
          if (p.scan) scans--
          const raw = /** @type {any} */ (p0)
          const body = raw.rawBody ?? (p.body ? JSON.stringify(p.body) : null)
          const headers = { accept: 'application/json', ...(body != null ? { 'content-type': raw.contentType || 'application/json' } : {}) }
          const r = await ask({ method: p.method || 'GET', path: p.path, headers, body, units: p.units ?? 1, route: g, timeoutMs: raw.timeoutMs, noRetry: Boolean(p.quote || p.scan) })
          judge('api', g, p.name, r.ans, r.repro, p)
        }
        o.onProgress?.(findings, surface)
      }
      // An issuer list by its hash: the one /verify names must be served and hash to its name.
      const v = await ask({ path: `/api/verify?chain=base&address=${NVDA}`, headers: { accept: 'application/json' } })
      const lp = v.ans.json?.list_proof
      const hex = String(lp?.registry_hash || '').replace(/^sha256:/, '')
      if (/^[0-9a-f]{64}$/.test(hex)) {
        const r = await ask({ path: '/api/list/' + hex, units: 1, route: 'api/list' })
        if (r.ans.status !== 200) add({ area: 'api', target: 'api/list', check: 'the list /verify names is served', severity: 'fail', status: r.ans.status, repro: r.repro, excerpt: excerptOf(r.ans.text) })
        else if (crypto.createHash('sha256').update(r.ans.text, 'utf8').digest('hex') !== hex) add({ area: 'api', target: 'api/list', check: 'the list hashes to its name', severity: 'fail', repro: r.repro })
        else ok('api', 'api/list', 'the list /verify names is served and hashes to its name')
      } else add({ area: 'api', target: 'api/list', check: 'the list /verify names is served', severity: 'warn', detail: 'no list_proof.registry_hash in /verify' })
      // The documented routes outside /api/.
      for (const [r0, p] of Object.entries(PLAIN_ROUTES)) {
        const ex = examples.find((e) => e.method === 'GET' && !e.multi && e.path.split('?')[0] === r0 && e.keys.length)
        const r = await ask({ path: p.path, units: p.units, headers: { accept: p.kind === 'any' ? '*/*' : 'application/json' }, route: r0 })
        judge('api', r0, 'GET', r.ans, r.repro, { ...p, keys: p.kind ? undefined : ex?.keys })
      }
      for (const d of docRoutes(httpApiMd || '')) {
        if (d.startsWith('/api/') || d.startsWith('/.well-known/') || d in PLAIN_ROUTES || d === '/mcp' || /</.test(d)) continue
        add({ area: 'api', target: d, check: 'every documented route is called', severity: 'warn', detail: 'a heading of the HTTP reference names it; PLAIN_ROUTES has no probe for it' })
      }
      for (const e of examples) {
        const route = e.path.split('?')[0]
        if (e.method !== 'GET' || route.startsWith('/api/') || route in PLAIN_ROUTES || route === '/mcp') continue
        add({ area: 'api', target: route, check: 'the docs example has a probe', severity: 'warn', detail: `docs/reference/http-api.md:${e.line} is not called by the audit` })
      }
    }
  } catch (e) {
    if (e instanceof AbortRun) add({ area: 'api', target: 'run', check: 'aborted', severity: 'fail', detail: e.message })
    else if (e instanceof BudgetSpent) add({ area: 'api', target: 'run', check: 'request budget', severity: 'warn', detail: e.message })
    else throw e
  }
  return { findings, surface, stats: client.stats }
}

/** The public docs of this checkout, relative to docs/, as the site serves them. */
/** @param {string} docsDir */
export function publicDocs (docsDir) {
  /** @type {string[]} */
  const out = []
  const walk = (/** @type {string} */ d, /** @type {string} */ rel) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? rel + '/' + f.name : f.name; if (f.isDirectory()) walk(path.join(d, f.name), r); else if (PUBLIC_DOC.test(r)) out.push(r) } }
  walk(docsDir, '')
  return out.sort()
}

/**
 * The surface from the code and the local docs, and how long the full run takes at the budget. No network.
 * @param {{ rpm?: number, tokenPages?: number, docsDir?: string }} [o]
 */
export function planOf (o = {}) {
  const rpm = o.rpm || 25
  const docsDir = o.docsDir || path.join(ROOT, 'docs')
  const docs = publicDocs(docsDir)
  const staticPages = new Set([...MAIN_SECTIONS, ...RELEASE_PAGES, ...LIVE_PAGES, ...SITEMAP_DOCS.map((d) => '/docs/' + d), ...docs.map((d) => d === 'README.md' ? '/docs/' : '/docs/' + d)])
  const routeCalls = Object.values(ROUTE_PROBES).reduce((s, p) => s + p.length, 0) + Object.keys(PLAIN_ROUTES).length + 2
  const mcpCalls = 1 + 7 + 1 + TOOL_ORDER.length * 4
  const discovery = 12
  const tokenPages = o.tokenPages ?? 0
  const pages = staticPages.size + tokenPages
  const links = 150 // a measured guess, refined by the run (surface.links)
  const requests = discovery + mcpCalls + routeCalls + pages + links
  return { tools: TOOL_ORDER.length, routes: API_EXACT.length, prefixes: API_PREFIXES.length, probes: routeCalls, staticPages: staticPages.size, tokenPages, pages, links, requests, minutes: Math.ceil(requests / rpm * 1.17) }
}

/** The report, for a person: what failed, why, how to ask again. */
export function markdownOf (/** @type {Awaited<ReturnType<typeof runAudit>>} */ r, /** @type {{ site: string, started: string, finished: string, mode: string }} */ meta) {
  const by = (/** @type {Severity} */ s) => r.findings.filter((f) => f.severity === s)
  const fails = by('fail'), warns = by('warn'), skips = by('skip'), oks = by('ok')
  const L = []
  L.push(`# Live audit of ${meta.site}`, '', `${meta.mode}, ${meta.started} to ${meta.finished}. User agent \`${UA}\`.`, '')
  L.push(`Surface: ${r.surface.tools} tools live (${r.surface.toolsCode} in code), ${r.surface.routes} exact routes and ${r.surface.prefixes} prefixes in code, ${r.surface.discovery} discovery files, ${r.surface.pages} pages, ${r.surface.links} links checked.`, '')
  L.push(`Requests: ${r.stats.requests}, units spent ${r.stats.units}, 429s ${r.stats.r429}, 5xx ${r.stats.r5xx}, asked again after a restart-like answer ${r.stats.rechecked}, waited ${Math.round(r.stats.waitedMs / 1000)} s.`, '')
  L.push(`Checks: ${oks.length} ok, ${fails.length} failed, ${warns.length} warnings, ${skips.length} skipped.`, '')
  const surf = fails.filter((f) => f.area === 'surface')
  if (surf.length) { L.push('## The surface disagrees with the code', ''); for (const f of surf) L.push(`- **${f.target}**: ${f.check}: ${f.detail || ''}`); L.push('') }
  const table = (/** @type {string} */ title, /** @type {Finding[]} */ list) => {
    if (!list.length) return
    L.push(`## ${title}`, '')
    for (const f of list) {
      L.push(`### ${f.area} \`${f.target}\`: ${f.check}`, '')
      if (f.status !== undefined) L.push(`- status: ${f.status}`)
      if (f.detail) L.push(`- why: ${f.detail}`)
      if (f.excerpt) L.push(`- answer (cut): \`${f.excerpt.replace(/`/g, "'")}\``)
      if (f.repro) L.push(`- again: \`${f.repro.replace(/`/g, "'")}\``)
      L.push('')
    }
  }
  table('Failures', fails.filter((f) => f.area !== 'surface'))
  table('Warnings', warns)
  if (skips.length) { L.push('## Skipped', ''); for (const f of skips) L.push(`- ${f.area} \`${f.target}\`: ${f.check}: ${f.detail || ''}`); L.push('') }
  return L.join('\n')
}

/** @param {string[]} argv @param {string} name */
function argOf (argv, name) { const a = argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null }

/**
 * Whether `out` is outside the repository at `root`. Compared on resolved paths, without case on Windows (C:\Repo and
 * c:\repo are one folder there), and by path segments, so a sibling named like the repository is not taken for it.
 * @param {string} out @param {string} root @param {string} [platform]
 */
export function outsideRepo (out, root, platform = process.platform) {
  // path.win32 compares without case, and by segments; the platform is a parameter so a test can ask both.
  const P = platform === 'win32' ? path.win32 : path.posix
  const rel = P.relative(P.resolve(root), P.resolve(out))
  return rel !== '' && (rel === '..' || rel.startsWith('..' + P.sep) || P.isAbsolute(rel))
}

/**
 * The command line, checked: every number finite and in its range, or an error that names the flag.
 * @param {string[]} argv
 * @returns {{ error: string } | { site: string, rpm: number, unitCap: number, quoteBudget: number, quoteGapMs: number, scanBudget: number, maxPages: number|null, maxRequests: number|null, out: string|null, smoke: boolean, plan: boolean, only: Set<string>|null, tokenPages: number }}
 */
export function parseFlags (argv) {
  /** @param {string} name @param {number} dflt @param {(n: number) => boolean} ok @param {string} range */
  const num = (name, dflt, ok, range) => {
    const raw = argOf(argv, name)
    if (raw == null) return { n: dflt }
    const n = Number(raw)
    return Number.isFinite(n) && raw.trim() !== '' && ok(n) ? { n } : { error: `--${name} must be ${range}` }
  }
  const int = (/** @type {number} */ n) => Number.isInteger(n)
  const f = {
    rpm: num('rpm', 25, (n) => n > 0 && n <= 60, 'a number above 0 and at most 60'),
    unitCap: num('unit-cap', 40, (n) => int(n) && n > 0 && n < FREE_PER_MINUTE, `a whole number from 1 to ${FREE_PER_MINUTE - 1} (under the free minute)`),
    quoteBudget: num('quote-budget', 1, (n) => int(n) && n >= 0 && n <= 8, 'a whole number from 0 to 8'),
    quoteGapS: num('quote-gap-s', 300, (n) => n >= 0 && n <= 3600, 'a number of seconds from 0 to 3600'),
    scanBudget: num('scan-budget', 1, (n) => int(n) && n >= 0 && n <= 1, '0 or 1 (wallet scans are capped per address and day)'),
    maxPages: num('max-pages', NaN, (n) => int(n) && n > 0, 'a whole number above 0'),
    maxRequests: num('max-requests', NaN, (n) => int(n) && n > 0, 'a whole number above 0'),
    tokenPages: num('token-pages', 0, (n) => int(n) && n >= 0, 'a whole number from 0'),
  }
  for (const v of Object.values(f)) if (v.error) return { error: v.error }
  const site = (argOf(argv, 'site') || 'https://proofofstock.com').replace(/\/+$/, '')
  if (!/^https?:\/\/[^/]+$/.test(site)) return { error: '--site must be an origin, such as https://proofofstock.com' }
  const n = (/** @type {{ n?: number }} */ v) => /** @type {number} */ (v.n)
  const onlyArg = argOf(argv, 'only')
  return {
    site, rpm: n(f.rpm), unitCap: n(f.unitCap), quoteBudget: n(f.quoteBudget), quoteGapMs: n(f.quoteGapS) * 1000, scanBudget: n(f.scanBudget),
    maxPages: Number.isNaN(n(f.maxPages)) ? null : n(f.maxPages), maxRequests: Number.isNaN(n(f.maxRequests)) ? null : n(f.maxRequests),
    tokenPages: n(f.tokenPages), out: argOf(argv, 'out'), smoke: argv.includes('--smoke'), plan: argv.includes('--plan'), only: onlyArg ? new Set(onlyArg.split(',')) : null,
  }
}

/** @param {string[]} argv */
async function main (argv) {
  const flags = parseFlags(argv)
  if ('error' in flags) { console.error(flags.error); return 1 }
  const { site, rpm, smoke } = flags
  if (flags.plan) { console.log(JSON.stringify(planOf({ rpm, tokenPages: flags.tokenPages }), null, 2)); return 0 }
  const out = flags.out
  if (!out) { console.error('--out=<folder> is required (a folder outside the repository: results never go into git)'); return 1 }
  if (!outsideRepo(out, ROOT)) { console.error('--out must be outside the repository'); return 1 }
  fs.mkdirSync(out, { recursive: true })
  const client = createClient({ site, rpm, unitCap: flags.unitCap, maxRequests: smoke ? 3 : (flags.maxRequests ?? undefined), log: (s) => console.log(s) })
  const started = new Date().toISOString()
  const write = (/** @type {{ findings: Finding[], surface: Surface, stats: ReturnType<typeof createClient>["stats"] }} */ r, /** @type {string|null} */ finished) => {
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ site, started, finished, smoke, surface: r.surface, stats: r.stats, findings: r.findings }, null, 2))
    fs.writeFileSync(path.join(out, 'report.md'), markdownOf(r, { site, started, finished: finished || '(running)', mode: smoke ? 'smoke' : 'full pass' }))
  }
  const r = await runAudit({
    client, smoke, only: flags.only, quoteBudget: flags.quoteBudget, quoteGapMs: flags.quoteGapMs, scanBudget: flags.scanBudget, maxPages: flags.maxPages,
    log: (s) => console.log(s), onProgress: (f, surface) => write({ findings: f, surface, stats: client.stats }, null),
  })
  write(r, new Date().toISOString())
  const fails = r.findings.filter((f) => f.severity === 'fail')
  console.log(`${r.findings.filter((f) => f.severity === 'ok').length} ok, ${fails.length} failed; surface ${JSON.stringify(r.surface)}; ${r.stats.requests} requests. Report: ${path.join(out, 'report.md')}`)
  if (fails.some((f) => f.area === 'surface')) return 2
  return fails.length ? 1 : 0
}

if (isEntryPoint(import.meta.url)) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(1) })
