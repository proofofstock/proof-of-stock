// scripts/stocks/live-field-sweep.mjs: the weekly look at the live answers for fields that never say anything.
//
// Why (sourceless-checks audit, 15.12): a field that is null on every answer of a chain, an empty list on every
// answer, or the same value on every token is either a source that is not read there, or a fact that should be named
// (not_reported, not_applicable) instead of left for a reader to infer. Unit tests cannot see this: it only shows on
// the live answers, over several tokens. A person reads the output on release day (deployment/RELEASING.md).
//
// What it asks, of the public site only, as any free client would:
//   /api/find for tsla, nvda and aapl (the addresses, and one Ondo and one Dinari token from co_issuer_matches); when
//   no Ondo token on Robinhood Chain or no Dinari token on Base is among them, /api/find on that chain for msft, amzn
//   and googl until one is (skipped for an issuer whose --ondo or --dinari is given);
//   per token: /verify, /api/passport, /api/simulate and /api/check_before_buy, at $25, no wallet;
//   /api/status once.
// Tokens: TSLAc, NVDAc and AAPLc on Base (Coinbase), TSLA and NVDA on Robinhood Chain (Robinhood), one Ondo token on
// Robinhood Chain and one Dinari token on Base. At most MAX_REQUESTS requests, at least MIN_GAP_MS apart, and paced so
// the free rate limit's units (docs/reference/http-api.md, Basics) are never spent past UNIT_BUDGET in any minute.
//
// 🔴 STDOUT ONLY. Nothing is written to disk and nothing is sent anywhere: the output is field names and counts, and it
// stays local: results do not go into git. Do not paste it into a PR or a commit.
//
// Usage: node scripts/stocks/live-field-sweep.mjs [--base https://proofofstock.com] [--ondo 0x…] [--dinari 0x…]
import { isEntryPoint } from '../lib/invoked-directly.mjs'

export const MAX_REQUESTS = 40
export const MIN_GAP_MS = 1500
// The free limit is 60 units in any 60 s; this stays under it with room for the operator's own browser.
export const UNIT_BUDGET = 50
export const WINDOW_MS = 60_000
export const USD = 25
const UA = 'proofofstock-field-sweep'
export const COST = Object.freeze({ find: 1, verify: 1, passport: 3, simulate: 10, check_before_buy: 10, status: 1 })
export const QUERIES = Object.freeze(['tsla', 'nvda', 'aapl'])
// Asked only when the queries above found no Ondo token on Robinhood Chain or no Dinari token on Base, on that chain,
// until one is found (audit of #546: the first real run swept neither). --ondo and --dinari skip this.
export const CO_QUERIES = Object.freeze(['msft', 'amzn', 'googl'])
export const CO_ISSUERS = Object.freeze([['ondo', 'robinhood'], ['dinari', 'base']])
// The primary issuer's tokens, by chain and symbol.
export const PRIMARY = Object.freeze([
  ['base', 'coinbase', 'TSLAc'], ['base', 'coinbase', 'NVDAc'], ['base', 'coinbase', 'AAPLc'],
  ['robinhood', 'robinhood', 'TSLA'], ['robinhood', 'robinhood', 'NVDA'],
])
// A string this long or longer is prose (a sentence, a source's name): the same on every answer by design, not a
// silent field. Shorter ones are enum-like, and a constant one is worth a look.
const PROSE = 24
// How many elements of a list are walked: the shape, not every pool.
const LIST_WALK = 3

/** The pacer: at most `max` requests, `gap` ms apart, and units spent no faster than `budget` per `window` ms. */
export function pacer ({ max = MAX_REQUESTS, gap = MIN_GAP_MS, budget = UNIT_BUDGET, window = WINDOW_MS, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const spent = [] // [at, units]
  let count = 0, last = -Infinity
  return {
    get count () { return count },
    async take (units) {
      if (count >= max) throw new Error(`request cap reached (${max})`)
      if (units > budget) throw new Error(`one request costs ${units} units, over the budget of ${budget}`)
      for (;;) {
        const t = now()
        while (spent.length && spent[0][0] <= t - window) spent.shift()
        const used = spent.reduce((s, [, u]) => s + u, 0)
        const waitGap = last + gap - t
        const waitUnits = used + units > budget ? spent[0][0] + window - t : 0
        const w = Math.max(waitGap, waitUnits, 0)
        if (w <= 0) break
        await sleep(w)
      }
      count++
      last = now()
      spent.push([last, units])
    },
  }
}

/**
 * Every leaf of an answer, by path: objects by key, lists as "[]" (the first LIST_WALK elements), an empty list or object
 * as a leaf of its own. Returns a Map path -> list of values (a path met twice in one answer, in a list, keeps both).
 */
export function leavesOf (body, prefix = '', out = new Map()) {
  const put = (p, v) => { if (!out.has(p)) out.set(p, []); out.get(p).push(v) }
  if (Array.isArray(body)) {
    if (!body.length) put(prefix, [])
    for (const x of body.slice(0, LIST_WALK)) leavesOf(x, prefix + '[]', out)
  } else if (body && typeof body === 'object') {
    const keys = Object.keys(body)
    if (!keys.length) put(prefix, {})
    for (const k of keys) leavesOf(body[k], prefix ? `${prefix}.${k}` : k, out)
  } else put(prefix, body)
  return out
}

const isEmpty = (v) => v === '' || (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)
const key = (v) => JSON.stringify(v)

/**
 * The silent fields of one group of answers (one tool on one chain): `null` (null on every answer that has the path),
 * `empty` (an empty list, object or string on every one), `constant` (the same short value on every one, two answers or
 * more), `missing` (a path some answers carry and others do not). Prose strings are never `constant`.
 */
export function silentFields (bodies) {
  const per = bodies.map((b) => leavesOf(b))
  const paths = new Set(per.flatMap((m) => [...m.keys()]))
  const out = { answers: bodies.length, null: [], empty: [], constant: [], missing: [] }
  for (const p of [...paths].sort()) {
    const has = per.filter((m) => m.has(p))
    const vals = has.flatMap((m) => m.get(p))
    if (has.length < per.length) out.missing.push(`${p} (${has.length}/${per.length})`)
    if (vals.every((v) => v === null)) out.null.push(p)
    else if (vals.every(isEmpty)) out.empty.push(p)
    else if (has.length >= 2 && vals.every((v) => key(v) === key(vals[0])) && !(typeof vals[0] === 'string' && vals[0].length >= PROSE)) out.constant.push(`${p} = ${key(vals[0])}`)
  }
  return out
}

/** One co-issuer's token from the find answers: on its list (co_issuer_matches), an exact match first. */
export function coIssuerOf (finds, issuer, chain) {
  const rows = finds.flatMap((f) => (f ? [...(Array.isArray(f.co_issuer_matches) ? f.co_issuer_matches : []), ...(Array.isArray(f.matches) ? f.matches : [])] : []))
    .filter((x) => x && x.chain === chain && x.issuer === issuer && /^0x[0-9a-fA-F]{40}$/.test(String(x.address)))
  return rows.find((x) => x.match_quality === 'exact') || rows[0] || null
}

/**
 * The tokens to sweep, from the find answers: the primary ones by symbol, then one Ondo token on Robinhood Chain and one
 * Dinari token on Base. A co-issuer's token is in a find answer's co_issuer_matches, not in matches (which hold the
 * chain's primary issuer only): read there (audit of #546). An address passed with --ondo or --dinari wins.
 */
export function targetsOf (finds, { ondo = null, dinari = null } = {}) {
  const matches = finds.flatMap((f) => (f && Array.isArray(f.matches) ? f.matches : []))
  const out = []
  const missing = []
  for (const [chain, issuer, symbol] of PRIMARY) {
    const m = matches.find((x) => x.chain === chain && x.issuer === issuer && x.symbol === symbol)
    if (m) out.push({ chain, issuer, symbol, address: m.address }); else missing.push(`${symbol} on ${chain}`)
  }
  for (const [issuer, chain, given] of [['ondo', 'robinhood', ondo], ['dinari', 'base', dinari]]) {
    const m = given ? { address: given, symbol: given } : coIssuerOf(finds, issuer, chain)
    if (m) out.push({ chain, issuer, symbol: m.symbol, address: m.address }); else missing.push(`an ${issuer} token on ${chain} (pass --${issuer} 0x…)`)
  }
  return { targets: out, missing }
}

/** The whole sweep. `fetchImpl` and the pacer are injectable for the test; `print` gets one line at a time. */
export async function sweep ({ base = 'https://proofofstock.com', fetchImpl = fetch, pace = pacer(), print = (s) => console.log(s), ondo = null, dinari = null } = {}) {
  const groups = new Map() // "tool chain" -> bodies
  const failures = []
  const get = async (tool, url) => {
    await pace.take(COST[tool])
    try {
      const r = await fetchImpl(base + url, { headers: { accept: 'application/json', 'user-agent': UA }, redirect: 'error', signal: AbortSignal.timeout(60e3) })
      const body = await r.json().catch(() => null)
      if (!r.ok) { failures.push(`${tool} ${url.split('?')[0]}: HTTP ${r.status}${body && body.code ? ` (${body.code})` : ''}`); return null }
      // A 200 whose body is not a JSON object (a proxy's HTML page) is a failure, never a silent skip (audit of #546).
      if (!body || typeof body !== 'object') { failures.push(`${tool} ${url.split('?')[0]}: HTTP ${r.status}, not a JSON object`); return null }
      return body
    } catch (e) { failures.push(`${tool} ${url.split('?')[0]}: ${String(e && e.message || e).slice(0, 120)}`); return null }
  }
  const add = (tool, chain, body) => { if (!body) return; const k = `${tool} on ${chain}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(body) }

  const finds = []
  for (const q of QUERIES) finds.push(await get('find', `/api/find?q=${encodeURIComponent(q)}`))
  // A co-issuer the queries did not reach is searched for on its own chain, a few more names, until one is found.
  const given = { ondo, dinari }
  for (const [issuer, chain] of CO_ISSUERS) {
    for (const q of CO_QUERIES) {
      if (given[issuer] || coIssuerOf(finds, issuer, chain)) break
      finds.push(await get('find', `/api/find?chain=${chain}&q=${encodeURIComponent(q)}`))
    }
  }
  const { targets, missing } = targetsOf(finds, given)
  for (const t of targets) {
    const qs = `chain=${t.chain}&address=${t.address}`
    add('verify', t.chain, await get('verify', `/verify?${qs}`))
    add('passport', t.chain, await get('passport', `/api/passport?${qs}`))
    add('simulate_buy', t.chain, await get('simulate', `/api/simulate?chain=${t.chain}&token=${t.address}&usd=${USD}`))
    add('check_before_buy', t.chain, await get('check_before_buy', `/api/check_before_buy?chain=${t.chain}&token=${t.address}&usd=${USD}`))
  }
  const status = await get('status', '/api/status')
  if (status) for (const [chain, s] of Object.entries(status)) add('status', chain, s)

  print(`live field sweep: ${pace.count} requests, ${targets.length} tokens (${targets.map((t) => `${t.symbol}@${t.chain}`).join(', ')})`)
  for (const m of missing) print(`  not swept: ${m}`)
  for (const f of failures) print(`  failed: ${f}`)
  for (const [k, bodies] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const s = silentFields(bodies)
    print(`\n${k} (${s.answers} answers)`)
    print(`  always null (${s.null.length}): ${s.null.join(', ') || '-'}`)
    print(`  always empty (${s.empty.length}): ${s.empty.join(', ') || '-'}`)
    print(`  constant (${s.constant.length}): ${s.constant.join(', ') || '-'}`)
    if (s.missing.length) print(`  not on every answer (${s.missing.length}): ${s.missing.join(', ')}`)
  }
  print('\nRead it: a field null or empty on every answer of a chain is a source not read there, or a fact to name (not_reported, not_applicable, evm/core/stocks/sources.mjs). Results stay local.')
  return { requests: pace.count, groups, failures, missing }
}

/**
 * The command line: the arguments, then the sweep. Returns the exit code: 2 for a --base that is neither https nor http on
 * localhost (nothing asked), 1 when any request failed, 0 otherwise. `deps` (fetchImpl, pace, print, error) are for the
 * test; the command line passes none (outside review, 15.12: the entry point was untested).
 */
export async function main (argv, { fetchImpl, pace, print, error = (s) => console.error(s) } = {}) {
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] ?? null : null }
  const addr = (s) => (s && /^0x[0-9a-fA-F]{40}$/.test(s) ? s.toLowerCase() : null)
  const base = (opt('--base') || 'https://proofofstock.com').replace(/\/+$/, '')
  if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) { error('--base: https, or http on localhost'); return 2 }
  const r = await sweep({ base, ondo: addr(opt('--ondo')), dinari: addr(opt('--dinari')), ...(fetchImpl ? { fetchImpl } : {}), ...(pace ? { pace } : {}), ...(print ? { print } : {}) })
  return r.failures.length ? 1 : 0
}

if (isEntryPoint(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
