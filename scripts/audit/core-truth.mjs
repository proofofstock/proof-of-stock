// scripts/audit/core-truth.mjs: does the core tell the truth? Asks our own simulate_buy (GET /api/simulate, no wallet,
// quotes only) for every token of every issuer list the site holds (Coinbase and Dinari on Base, Robinhood and Ondo on
// Robinhood Chain) at a few sizes, and prints aggregates only: per chain and issuer, how many are listed, minted and
// quotable; the round-trip loss per size (median, p75, p90); the share that would be "fit" under a round-trip rule; the
// answers without a price, by reason; the gap between Aerodrome and KyberSwap; the share priced far from the reference.
//
// ⚠ AGGREGATES ONLY ON STDOUT. Each answer is cut to the few fields the aggregates need (slimOf) and appended to a local
//   rows file outside git (--rows), so a stopped run resumes where it stopped. The rows and the report are results:
//   they live in a local results folder, never in git. The few cases worth a look by hand are written, with
//   their addresses, to --cases, beside the report.
// ⚠ POLITE. One call at a time, --pace-ms apart (default 3 s); a 429 or a "busy" 503 waits what Retry-After says and
//   asks again. Each call costs the site's aggregator one or two outside quotes, so the pace is well below its cap.
// ⚠ THE KEY IS NEVER PRINTED. A partner key is read from --key-file or POS_PARTNER_KEY and only ever sent in the
//   x-pos-key header to --site; without one the run uses the free minute (pace it at 15 s or slower).
//
// Run:  node scripts/audit/core-truth.mjs --rows=<file.jsonl> --cases=<file.json> [--key-file=<path>]
//         [--site=https://proofofstock.com] [--sizes=100,1000,10000] [--pace-ms=3000] [--only=base:coinbase,...]
//         [--limit=N] [--report-only]
import fs from 'node:fs'
import { readOndo, readDinari } from '../../evm/core/stocks/registries.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

export const SIZES = Object.freeze([100, 1000, 10000])
/** The round-trip rules reported side by side: the loss a "fit" answer may carry. */
export const RULES = Object.freeze([0.5, 0.1])
/** A quote this far from the issuer's reference (pool mid, else effective price) counts as off the reference. */
export const OFF_REFERENCE = 0.02
/** Aerodrome and KyberSwap this far apart (tokens out, share of the larger) make a case worth a look. */
export const GAP_STRANGE = 0.05
export const LOSS_STRANGE = 0.5
const CHAIN_IDS = Object.freeze({ base: 8453, robinhood: 4663 })
/** The lists: each chain's own (the site's list_proof names it) and each co-issuer's, read by the site's own readers. */
export const LISTS = Object.freeze([
  { chain: 'base', issuer: 'coinbase', primary: true },
  { chain: 'base', issuer: 'dinari', read: (f) => readDinari(f, { chainId: CHAIN_IDS.base }) },
  { chain: 'robinhood', issuer: 'robinhood', primary: true },
  { chain: 'robinhood', issuer: 'ondo', read: (f) => readOndo(f, { chainId: CHAIN_IDS.robinhood }) },
])

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/** The few fields of one simulate answer (or a failed call) the aggregates need; nothing else is kept. */
export function slimOf ({ chain, issuer, address, minted, usd, status, body }) {
  const row = { chain, issuer, address, minted: minted ?? null, usd, status }
  if (status !== 200 || !body || typeof body !== 'object') return { ...row, kind: 'http', reason: status === 0 ? 'no_answer' : `http_${status}`, refused: status === 503 && body && body.reason ? body.reason : null }
  const q = body.quote || {}, sb = body.sell_back || {}, p = body.premium || {}, v = body.venues || {}
  const tokensOf = (src) => (q.source === src && q.result === 'ok' ? num(q.tokens_out) : v[src] && v[src].result === 'ok' ? num(v[src].tokens_out) : null)
  // Every line read, priced or not: the quote's own and each venue beside it, with its fitness and sell-back share.
  const lines = []
  if (q.result === 'ok' && q.source) lines.push({ source: q.source, fit: q.fit ?? null, unfit: Array.isArray(q.unfit) ? q.unfit : [], share: num(q.sell_back_share) })
  for (const src of ['aerodrome', 'kyberswap']) if (src !== q.source && v[src] && v[src].result === 'ok') lines.push({ source: src, fit: v[src].fit ?? null, unfit: Array.isArray(v[src].unfit) ? v[src].unfit : [], share: num(v[src].sell_back_share) })
  const shares = lines.map((l) => l.share).filter((x) => x !== null)
  return {
    ...row,
    kind: body.outcome === 'refused' ? 'refused' : q.result === 'ok' ? 'priced' : q.result === 'no_route' ? 'no_route' : 'unknown',
    outcome: body.outcome ?? null,
    reason: body.outcome === 'refused' ? (body.verdict && body.verdict.reason) || 'refused' : q.result === 'ok' ? null : q.reason || q.result || null,
    source: q.source ?? null,
    fit: q.fit ?? null,
    unfit: [...new Set(lines.flatMap((l) => l.unfit))],
    lines_read: lines.length,
    // The least loss any line read would take on the round trip (1 − its sell-back share), fit or not: what the market
    // gives at this size, whatever the answer serves.
    best_loss: shares.length ? 1 - Math.max(...shares) : null,
    sell_back: sb.result ?? null,
    sell_back_reason: sb.reason ?? null,
    round_trip: num(sb.round_trip_cost),
    pool_impact: num(q.pool_price_impact),
    aero: tokensOf('aerodrome'),
    kyber: tokensOf('kyberswap'),
    mid_premium: num(p.mid_premium),
    eff_premium: num(p.effective_premium),
    within: body.premium_check ? body.premium_check.within ?? null : null,
  }
}

/** Reasons a quote is missing that a larger size cannot change: no pool or route, or the venue not checked. */
export const SIZE_FREE_REASONS = Object.freeze(['no_route', 'venue_unchecked', 'venue_not_allowed_by_issuer', 'venue_unsupported', 'decimals_unavailable'])
/** A row whose answer every larger size shares: nothing read, for a reason a size does not change. */
export const inheritsUp = (r) => (r.kind === 'no_route' || r.kind === 'unknown') && !r.lines_read && SIZE_FREE_REASONS.includes(r.kind === 'no_route' ? 'no_route' : r.reason)

/** The q-th quantile of a list of numbers (linear between ranks), or null for none. */
export function quantile (xs, q) {
  const s = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b)
  if (!s.length) return null
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i)
  return s[lo] + (s[hi] - s[lo]) * (i - lo)
}

/** The gap between the two venues' tokens out, as a share of the larger; null unless both priced. */
export const gapOf = (r) => (r.aero && r.kyber ? Math.abs(r.aero - r.kyber) / Math.max(r.aero, r.kyber) : null)
/** How far the chain's price is from the issuer's reference: the pool mid's premium, else the effective one. */
export const offOf = (r) => (r.mid_premium !== null && r.mid_premium !== undefined ? r.mid_premium : r.eff_premium ?? null)

/**
 * Aggregates per chain and issuer from slim rows and the list counts. `lists` is { 'chain:issuer': { listed, minted,
 * minted_unknown } }. Every share names its denominator; nothing in the result names a token.
 */
export function summarize (rows, lists = {}, { sizes = SIZES, rules = RULES } = {}) {
  const out = {}
  const groups = new Map()
  for (const r of rows) { const k = `${r.chain}:${r.issuer}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r) }
  for (const k of new Set([...Object.keys(lists), ...groups.keys()])) {
    const rs = groups.get(k) || []
    const tokens = new Set(rs.map((r) => r.address))
    const quotable = new Set(rs.filter((r) => r.kind === 'priced').map((r) => r.address))
    const g = { ...(lists[k] || {}), asked: tokens.size, quotable: quotable.size, by_size: {} }
    for (const usd of sizes) {
      const at = rs.filter((r) => r.usd === usd)
      const answered = at.filter((r) => r.kind !== 'refused' && r.kind !== 'http')
      const loss = at.filter((r) => r.kind === 'priced').map((r) => r.round_trip).filter((x) => x !== null)
      const reasons = {}
      for (const r of at) if (r.kind !== 'priced') { const why = `${r.kind}:${r.refused || r.reason || 'none'}`; reasons[why] = (reasons[why] || 0) + 1 }
      const market = at.map((r) => r.best_loss).filter((x) => typeof x === 'number')
      const unfit = {}
      for (const r of at) for (const u of r.unfit || []) unfit[u] = (unfit[u] || 0) + 1
      const gaps = at.map(gapOf).filter((x) => x !== null)
      const offs = at.filter((r) => r.kind === 'priced').map(offOf).filter((x) => x !== null)
      g.by_size[usd] = {
        asked: at.length,
        inherited: at.filter((r) => r.inherited).length,
        answered: answered.length,
        priced: at.filter((r) => r.kind === 'priced').length,
        server_fit_yes: at.filter((r) => r.kind === 'priced' && r.fit === true && r.outcome === 'quoted').length,
        round_trip: { n: loss.length, median: quantile(loss, 0.5), p75: quantile(loss, 0.75), p90: quantile(loss, 0.9) },
        // The least loss of any line read, fit or not: the market at this size.
        best_loss: { n: market.length, median: quantile(market, 0.5), p75: quantile(market, 0.75), p90: quantile(market, 0.9) },
        // A rule's "fit" here: some line read loses at most the rule's share on the round trip (its sell-back guard
        // alone; the pool-impact and divergence guards stay as the server judged them, so this is an upper bound).
        fit_at_rule: Object.fromEntries(rules.map((x) => [String(x), market.filter((l) => l <= x).length])),
        not_priced: reasons,
        unfit_reasons: unfit,
        venue_gap: { n: gaps.length, median: quantile(gaps, 0.5), p90: quantile(gaps, 0.9), over_strange: gaps.filter((x) => x > GAP_STRANGE).length },
        off_reference: { n: offs.length, over: offs.filter((x) => Math.abs(x) > OFF_REFERENCE).length },
      }
    }
    out[k] = g
  }
  return out
}

/**
 * The cases worth checking by hand, strangest first: a round trip over LOSS_STRANGE, venues more than GAP_STRANGE apart,
 * or a fit answer whose sell-back is missing or lost more than LOSS_STRANGE. One entry per token (its worst size).
 */
export function strangeOf (rows, n = 5) {
  const scored = []
  for (const r of rows) {
    if (r.kind !== 'priced') continue
    const why = []
    let score = 0
    if (r.fit === true && (r.sell_back !== 'ok' || (r.round_trip ?? 0) > LOSS_STRANGE)) { why.push('fit_with_no_exit'); score += 3 }
    if ((r.round_trip ?? 0) > LOSS_STRANGE) { why.push('loss_over_half'); score += 1 + r.round_trip }
    const gap = gapOf(r)
    if (gap !== null && gap > GAP_STRANGE) { why.push('venues_apart'); score += 1 + gap }
    if (why.length) scored.push({ score, why, row: r })
  }
  scored.sort((a, b) => b.score - a.score)
  const seen = new Set(), picked = []
  // One per token, and the kinds mixed: the first of each reason, then the rest by score.
  for (const kind of ['fit_with_no_exit', 'venues_apart', 'loss_over_half']) {
    const c = scored.find((s) => s.why.includes(kind) && !seen.has(s.row.address))
    if (c && picked.length < n) { picked.push(c); seen.add(c.row.address) }
  }
  for (const s of scored) { if (picked.length >= n) break; if (!seen.has(s.row.address)) { picked.push(s); seen.add(s.row.address) } }
  return picked.map((s) => ({ why: s.why, ...s.row, gap: gapOf(s.row) }))
}

const pct = (x) => (x === null || x === undefined ? '-' : (x * 100).toFixed(1) + '%')
const share = (a, b) => (b ? `${a}/${b} (${((a / b) * 100).toFixed(0)}%)` : '-')

/** The aggregates as markdown tables: one block per chain and issuer. */
export function markdownOf (summary, { sizes = SIZES, rules = RULES } = {}) {
  const lines = []
  for (const [k, g] of Object.entries(summary)) {
    lines.push(`### ${k}`, '', `listed ${g.listed ?? '-'}, minted ${g.minted ?? '-'}${g.minted_unknown ? ` (+${g.minted_unknown} not stated)` : ''}, asked ${g.asked}, quotable at any size ${g.quotable}`, '')
    lines.push(`| size | priced/asked | served round trip median / p75 / p90 | best line round trip median / p75 / p90 | server fit yes | ${rules.map((x) => `a line ≤ ${pct(x)}`).join(' | ')} | venue gap median / p90 / >${pct(GAP_STRANGE)} | off ref >${pct(OFF_REFERENCE)} |`)
    lines.push('|' + ' --- |'.repeat(7 + rules.length))
    for (const usd of sizes) {
      const s = g.by_size[usd]
      if (!s) continue
      lines.push(`| $${usd} | ${s.priced}/${s.asked} | ${pct(s.round_trip.median)} / ${pct(s.round_trip.p75)} / ${pct(s.round_trip.p90)} (n ${s.round_trip.n}) | ${pct(s.best_loss.median)} / ${pct(s.best_loss.p75)} / ${pct(s.best_loss.p90)} (n ${s.best_loss.n}) | ${share(s.server_fit_yes, s.answered)} | ${rules.map((x) => share(s.fit_at_rule[String(x)], s.answered)).join(' | ')} | ${pct(s.venue_gap.median)} / ${pct(s.venue_gap.p90)} / ${s.venue_gap.over_strange} of ${s.venue_gap.n} | ${share(s.off_reference.over, s.off_reference.n)} |`)
    }
    lines.push('')
    for (const usd of sizes) {
      const s = g.by_size[usd]
      if (!s) continue
      const np = Object.entries(s.not_priced).sort((a, b) => b[1] - a[1]).map(([r, c]) => `${r} ${c}`).join(', ')
      const uf = Object.entries(s.unfit_reasons).sort((a, b) => b[1] - a[1]).map(([r, c]) => `${r} ${c}`).join(', ')
      lines.push(`- $${usd}: not priced: ${np || 'none'}; unfit lines: ${uf || 'none'}${s.inherited ? `; ${s.inherited} carried from the smaller size (no line read, a size-free reason)` : ''}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

// ── The run ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** One list as the site holds it: the primary from the site's own list_proof, a co-issuer's through one verify of it. */
export async function listOf (L, { site, fetchImpl = fetch, sampleAddress = null }) {
  const getJson = async (u) => { const r = await fetchImpl(u); if (!r.ok) throw new Error(`${new URL(u).pathname} answered ${r.status}`); return r.json() }
  let address = sampleAddress
  let read = null
  if (!L.primary) {
    read = await L.read(fetchImpl)
    address = read[0] && read[0].address
    if (!address) throw new Error(`${L.issuer}: its own list read empty`)
  }
  if (!address) {
    const h = await getJson(`${site}/api/history/registry?chain=${L.chain}`)
    const newest = [...(h.snapshots || [])].sort((a, b) => String(b.fetched_at).localeCompare(String(a.fetched_at)))[0]
    if (!newest) throw new Error(`${L.chain}: no registry snapshot`)
    const records = await getJson(`${site}/api/list/${String(newest.hash).replace(/^sha256:/, '')}`)
    return records.map((x) => ({ address: x.address.toLowerCase(), minted: typeof x.supplied === 'boolean' ? x.supplied : null }))
  }
  const v = await getJson(`${site}/api/verify?chain=${L.chain}&address=${address}`)
  const url = v.list_proof && v.list_proof.list_url
  if (url && v.issuer === L.issuer) {
    try {
      const records = await getJson(url)
      return records.map((x) => ({ address: x.address.toLowerCase(), minted: typeof x.supplied === 'boolean' ? x.supplied : null }))
    } catch (_) { /* the issuer's own read below */ }
  }
  return (read || []).map((x) => ({ address: String(x.address).toLowerCase(), minted: typeof x.supplied === 'boolean' ? x.supplied : null }))
}

/** One simulate call, asked again after a 429 or a busy 503 (at most `tries` times). Never logs the key. */
export async function ask ({ site, chain, address, usd, key = null, fetchImpl = fetch, tries = 4, wait = sleep }) {
  const url = `${site}/api/simulate?chain=${chain}&token=${address}&usd=${usd}`
  for (let i = 0; i < tries; i++) {
    let r
    try { r = await fetchImpl(url, { headers: { accept: 'application/json', ...(key ? { 'x-pos-key': key } : {}) }, signal: AbortSignal.timeout(30_000) }) } catch (_) { if (i === tries - 1) return { status: 0, body: null }; await wait(5000); continue }
    let body = null
    try { body = await r.json() } catch (_) { body = null }
    const busy = r.status === 503 && body && typeof body.error === 'string' && /busy/.test(body.error)
    if ((r.status === 429 || busy) && i < tries - 1) { await wait(Math.min(120, Number(r.headers.get('retry-after')) || 10) * 1000); continue }
    return { status: r.status, body }
  }
  return { status: 0, body: null }
}

function argOf (k) { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : null }

async function main () {
  const site = (argOf('site') || 'https://proofofstock.com').replace(/\/$/, '')
  const rowsPath = argOf('rows'), casesPath = argOf('cases')
  if (!rowsPath) { console.error('--rows=<file.jsonl> is required (outside git)'); process.exit(2) }
  const sizes = (argOf('sizes') || SIZES.join(',')).split(',').map(Number)
  const paceMs = Number(argOf('pace-ms') || 3000)
  const limit = Number(argOf('limit') || 0)
  const only = argOf('only') ? new Set(argOf('only').split(',')) : null
  const keyFile = argOf('key-file')
  const key = keyFile ? fs.readFileSync(keyFile, 'utf8').trim() : (process.env.POS_PARTNER_KEY || '').trim() || null
  console.error(`[core-truth] ${site}, sizes ${sizes.join('/')}, pace ${paceMs} ms, ${key ? 'partner key' : 'free minute'}`)

  const listsPath = rowsPath.replace(/\.jsonl$/, '') + '.lists.json'
  const lists = fs.existsSync(listsPath) ? JSON.parse(fs.readFileSync(listsPath, 'utf8')) : {}
  // The rows file is the checkpoint: a stopped run (a crash, a 429 storm) resumes from it. A failed call (http) is not
  // done: it is asked again on the next run, and its old row is dropped then.
  const rows = []
  if (fs.existsSync(rowsPath)) for (const l of fs.readFileSync(rowsPath, 'utf8').split('\n')) { if (l.trim()) rows.push(JSON.parse(l)) }
  const kept = rows.filter((r) => r.kind !== 'http')
  if (kept.length !== rows.length && !process.argv.includes('--report-only')) { fs.writeFileSync(rowsPath, kept.map((r) => JSON.stringify(r) + '\n').join('')); rows.length = 0; rows.push(...kept) }
  const done = new Set(rows.map((r) => `${r.chain}:${r.address}:${r.usd}`))
  const refused = new Set(rows.filter((r) => r.kind === 'refused').map((r) => `${r.chain}:${r.address}`))

  if (!process.argv.includes('--report-only')) {
    const todo = []
    for (const L of LISTS) {
      const k = `${L.chain}:${L.issuer}`
      if (only && !only.has(k)) continue
      let tokens
      try { tokens = await listOf(L, { site }) } catch (e) { console.error(`[core-truth] ${k}: list not read (${e.message})`); continue }
      lists[k] = { listed: tokens.length, minted: tokens.filter((t) => t.minted === true).length, minted_unknown: tokens.filter((t) => t.minted === null).length }
      fs.writeFileSync(listsPath, JSON.stringify(lists, null, 2))
      // Not minted: refused whatever the size, so not asked; the list counts say how many.
      const mine = tokens.filter((t) => t.minted !== false).slice(0, limit || undefined)
      console.error(`[core-truth] ${k}: ${tokens.length} listed, ${mine.length} to ask`)
      todo.push(...mine.map((t) => ({ ...t, L })))
    }
    const put = (row) => { fs.appendFileSync(rowsPath, JSON.stringify(row) + '\n'); rows.push(row); done.add(`${row.chain}:${row.address}:${row.usd}`) }
    let errorsInRow = 0, failed = 0
    // By size: every token at the smallest size first, so a partial run is already a whole picture at that size.
    for (const usd of sizes) {
      let n = 0
      for (const t of todo) {
        const id = `${t.L.chain}:${t.address}`
        n++
        // A refusal is the same at every size: the larger sizes are not asked.
        if (done.has(`${id}:${usd}`) || refused.has(id)) continue
        const { status, body } = await ask({ site, chain: t.L.chain, address: t.address, usd, key })
        const row = slimOf({ chain: t.L.chain, issuer: t.L.issuer, address: t.address, minted: t.minted, usd, status, body })
        put(row)
        if (row.kind === 'refused') refused.add(id)
        // No line read for a reason a size does not change (no route, no venue checked): the larger sizes carry the
        // same answer, marked inherited, instead of spending the aggregator's budget on it.
        if (inheritsUp(row)) for (const up of sizes.filter((x) => x > usd)) if (!done.has(`${id}:${up}`)) put({ ...row, usd: up, inherited: true })
        // Repeated failures: counted, and the run pauses before going on (the site or its source may be down).
        if (row.kind === 'http') { failed++; errorsInRow++ } else errorsInRow = 0
        if (errorsInRow >= 5) { console.error(`[core-truth] ${errorsInRow} failed calls in a row; pausing 5 minutes`); await sleep(300_000); errorsInRow = 0 }
        await sleep(paceMs)
        if (n % 50 === 0) console.error(`[core-truth] $${usd}: ${n}/${todo.length}, failed so far ${failed}`)
      }
      console.error(`[core-truth] $${usd} done`)
    }
  }
  const summary = summarize(rows, lists, { sizes })
  console.log(markdownOf(summary, { sizes }))
  if (casesPath) fs.writeFileSync(casesPath, JSON.stringify(strangeOf(rows, 5), null, 2))
  fs.writeFileSync(rowsPath.replace(/\.jsonl$/, '') + '.summary.json', JSON.stringify(summary, null, 2))
}

if (isEntryPoint(import.meta.url)) await main()
