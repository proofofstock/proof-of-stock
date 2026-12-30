// scripts/stocks/symbol-sweep.mjs: look-alikes our token dataset never saw, found by asking the market by symbol.
//
// Why (19.11): the impostor list sees only the tokens the collector of another project recorded (data-roots.mjs). A
// second SNDKc on Base, with a deep pool, was never in that dataset, so it was never
// flagged. The aggregators already index it: a search for the issuer's symbol returns it beside the real token.
//
// What a run does, per chain:
//   - DexScreener search for the issuer symbols, DS_PACE_MS apart (its search allows about 300 a minute; we ask under
//     one a second), at most DS_SWEEP_BUDGET a run, rotating (state.ds_cursor) when a registry is longer than that: the
//     unit runs both chains' lists within one timeout (stp-impostors.service), and a long registry would not fit in it.
//     After DS_BREAKER failures in a row it stops asking: the provider is down, not the symbol.
//   - GeckoTerminal search, scoped to the chain, GECKO_SWEEP_BUDGET pages a run, GECKO_PACE_MS apart: its keyless API
//     allows about 5 calls a minute per IP, and the peg recorder spends that same budget (gecko-lane.mjs). A 429 ends
//     GeckoTerminal for the run. Since the list runs every hour (06.12), GeckoTerminal is asked only in a run that is
//     GECKO_SWEEP_EVERY_MS after the last that asked it (geckoDue), so the recorder's share is what it was when the
//     whole list ran every 6 hours; DexScreener is asked every run. CROWDED symbols go first, read page by page (up to GECKO_MAX_SWEEP_PAGES): a symbol
//     whose DexScreener answer filled its 30-pair cap has more pools than that search shows, and a copy hides there
//     (20.11: two vanity ANTc fakes sat on GeckoTerminal's third page of "ANTc" while DexScreener showed none). The rest
//     of the budget rotates through the other symbols, one page each (state.gecko_cursor, state.gecko_crowded_cursor).
//   - Every token on this chain in the answers that is not in the issuer's registry becomes a candidate, whatever it is
//     called: the published rule (evm/core/stocks/impostor.mjs) decides later, in the impostor list, exactly as it does
//     for the collector's tokens. The sweep only discovers addresses.
//   - ⚠ THE TEXT COMES FROM THE CHAIN, NOT FROM THE PROVIDER. For each new candidate the sweep reads symbol() and name()
//     on chain (text-read-all.mjs, all at one block; a token that breaks fails alone). Only a token whose text the chain
//     returned is offered to the list (text_from: 'chain'); one the chain could not answer is kept with the provider's text
//     and text_from: 'provider', so it is retried next run, but it is never listed on a provider's word. One whose symbol()
//     or name() could not be read is not one without it: `text_unread` says so, and it is asked again (`alone_at`: when a
//     token last had its turn alone).
//
// ⚠ A DEADLINE (12.12): the list step waits for this sweep, and on Base the 400 DexScreener queries and the GeckoTerminal
// pages took the whole step, so the list checked nothing and was not written twice a day (the runs where GeckoTerminal
// was due). runSweep takes `deadlineAt` (impostor-list.mjs sweepPlan): no query starts past it, DexScreener stops early
// enough to leave GeckoTerminal its pages when it is due, and both cursors stay where the run stopped, so the next run
// carries on. A due GeckoTerminal that asked nothing stays due. The chain is read after the search, so that read has a limit
// of its own (text-read-all.mjs READ_MS).
//
// State: <root>/stock-peg/swept-tokens.json (our data root, inside the backed-up stock-peg/), written whole.
// Never on a request path: the impostor list's entry point calls it, on its hourly timer.
import fs from 'node:fs'
import path from 'node:path'
import { decodeText } from './text-evidence.mjs'
import { readAllTexts } from './text-read-all.mjs'

export const SWEEP_FILE = 'swept-tokens.json'
export const DS_PACE_MS = 1_100
export const DS_BREAKER = 5
export const DS_SWEEP_BUDGET = 400
export const GECKO_PACE_MS = 12_500
export const GECKO_SWEEP_BUDGET = Object.freeze({ base: 12, robinhood: 12 })
/** GeckoTerminal is searched at most this often, whatever the timer: its keyless budget is shared with the recorder. */
export const GECKO_SWEEP_EVERY_MS = 6 * 3600e3
/** Due this much early, so the timer's random delay never pushes the GeckoTerminal search to the seventh hour. */
export const GECKO_DUE_SLACK_MS = 30 * 60e3
/** DexScreener's search answers at most this many pairs: an answer this long was cut off. */
export const DS_SEARCH_CAP = 30
/** GeckoTerminal's search pages hold this many pools: a full page may have a next one. */
export const GECKO_SEARCH_PAGE = 20
export const GECKO_MAX_SWEEP_PAGES = 5
export const SWEEP_MAX_TOKENS = 5_000
/** Tokens whose text was not read, named in the run's summary; `not_read` counts them all. */
const NAMED = 10
const TIMEOUT_MS = 8_000
const ADDR = /^0x[0-9a-f]{40}$/

export function readSweep (dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, SWEEP_FILE), 'utf8'))
    if (j && typeof j === 'object' && j.tokens && typeof j.tokens === 'object' && !Array.isArray(j.tokens)) return j
  } catch (_) { /* none yet, or unreadable: start empty */ }
  return { tokens: {}, gecko_cursor: 0, ds_cursor: 0 }
}

export function writeSweep (dir, state) {
  fs.mkdirSync(dir, { recursive: true })
  const f = path.join(dir, SWEEP_FILE), tmp = `${f}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, f)
}

/**
 * True when this run may search GeckoTerminal: it never has, or the last run that asked it was GECKO_SWEEP_EVERY_MS
 * ago (less the slack). A time in the future or one that does not parse is due: a bad clock must not stop it for good.
 */
export function geckoDue (state, nowMs) {
  const last = Date.parse(state && state.gecko_swept_at)
  if (!Number.isFinite(last) || last > nowMs) return true
  return nowMs - last >= GECKO_SWEEP_EVERY_MS - GECKO_DUE_SLACK_MS
}

/** The tokens on `slug` in one DexScreener search answer (base and quote side), outside the registry. */
export function fromDexScreener (body, slug, registrySet) {
  const out = new Map()
  for (const p of (body && Array.isArray(body.pairs) ? body.pairs : [])) {
    if (!p || p.chainId !== slug) continue
    for (const t of [p.baseToken, p.quoteToken]) {
      const a = String(t && t.address || '').toLowerCase()
      if (!ADDR.test(a) || registrySet.has(a) || out.has(a)) continue
      out.set(a, { symbol: t.symbol == null ? null : String(t.symbol), name: t.name == null ? null : String(t.name) })
    }
  }
  return out
}

/** The tokens on `network` in one GeckoTerminal pool search answer (its `included` tokens), outside the registry. */
export function fromGecko (body, network, registrySet) {
  const out = new Map()
  for (const t of (body && Array.isArray(body.included) ? body.included : [])) {
    if (!t || t.type !== 'token') continue
    const id = String(t.id || '')
    if (!id.startsWith(network + '_')) continue
    const a = id.slice(network.length + 1).toLowerCase()
    if (!ADDR.test(a) || registrySet.has(a) || out.has(a)) continue
    const at = t.attributes || {}
    out.set(a, { symbol: at.symbol == null ? null : String(at.symbol), name: at.name == null ? null : String(at.name) })
  }
  return out
}

/** The queries of a run: each issuer symbol once, sorted, so the GeckoTerminal cursor walks a stable order. */
export function queriesOf (registry) {
  return [...new Set(registry.map((r) => String(r.symbol || '').trim()).filter((s) => /^[A-Za-z0-9.\-]{1,20}$/.test(s)))].sort()
}

/**
 * Ask the providers. Returns { found: Map address -> { symbol, name, sources:Set }, asked: { dexscreener, geckoterminal },
 * failed: { dexscreener, geckoterminal }, gecko_cursor }. Never throws: a failure is counted, the run goes on.
 */
export async function searchSymbols ({ queries, slug, network, registrySet, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  dsPaceMs = DS_PACE_MS, geckoPaceMs = GECKO_PACE_MS, geckoBudget = 0, geckoCursor = 0, dsBudget = DS_SWEEP_BUDGET, dsCursor = 0, crowdedCursor = 0,
  deadlineAt = Infinity, clock = Date.now }) {
  // DexScreener leaves GeckoTerminal the time of its pages when it is due; no query starts past its own deadline.
  const dsEnd = deadlineAt - (geckoBudget > 0 ? geckoBudget * Math.max(geckoPaceMs, 1_000) : 0)
  const cut = { dexscreener: false, geckoterminal: false }
  const found = new Map()
  const add = (m, source) => {
    for (const [a, t] of m) {
      const f = found.get(a)
      if (f) { f.sources.add(source); if (f.symbol == null) f.symbol = t.symbol; if (f.name == null) f.name = t.name } else found.set(a, { ...t, sources: new Set([source]) })
    }
  }
  const asked = { dexscreener: 0, geckoterminal: 0 }, failed = { dexscreener: 0, geckoterminal: 0 }
  const get = async (url) => {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } })
    if (!r.ok) { const e = new Error(`answered ${r.status}`); e.status = r.status; throw e }
    return r.json()
  }
  const wrap = (c) => (queries.length ? ((Number(c) || 0) % queries.length + queries.length) % queries.length : 0)
  const crowded = []
  let streak = 0, ds = wrap(dsCursor)
  for (let i = 0; i < Math.min(dsBudget, queries.length); i++) {
    if (streak >= DS_BREAKER) break
    if (clock() + (i ? dsPaceMs : 0) >= dsEnd) { cut.dexscreener = true; break }
    const q = queries[ds]
    if (i && dsPaceMs > 0) await sleep(dsPaceMs)
    asked.dexscreener++
    try {
      const body = await get(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`)
      add(fromDexScreener(body, slug, registrySet), 'dexscreener'); streak = 0
      if (body && Array.isArray(body.pairs) && body.pairs.length >= DS_SEARCH_CAP) crowded.push(q)
    } catch (_) { failed.dexscreener++; streak++ }
    ds = (ds + 1) % queries.length
  }
  let budget = geckoBudget, stopped = false
  // One GeckoTerminal page; null when the run must stop asking (a 429), else the number of pools on it.
  const geckoPage = async (q, page) => {
    if (clock() + geckoPaceMs >= deadlineAt) { cut.geckoterminal = true; stopped = true; return null }
    if (geckoPaceMs > 0) await sleep(geckoPaceMs)
    budget--; asked.geckoterminal++
    try {
      const body = await get(`https://api.geckoterminal.com/api/v2/search/pools?query=${encodeURIComponent(q)}&network=${encodeURIComponent(network)}&include=base_token,quote_token${page > 1 ? `&page=${page}` : ''}`)
      add(fromGecko(body, network, registrySet), 'geckoterminal')
      return body && Array.isArray(body.data) ? body.data.length : 0
    } catch (e) { failed.geckoterminal++; if (e && e.status === 429) { stopped = true; return null } return 0 }
  }
  // 1. the crowded symbols, page by page, in rotation when there are more than the budget holds
  let cc = crowded.length ? ((Number(crowdedCursor) || 0) % crowded.length + crowded.length) % crowded.length : 0
  for (let i = 0; i < crowded.length && budget > 0 && !stopped; i++) {
    const q = crowded[cc]
    for (let page = 1; page <= GECKO_MAX_SWEEP_PAGES && budget > 0; page++) {
      const n = await geckoPage(q, page)
      if (n == null || n < GECKO_SEARCH_PAGE) break
    }
    if (stopped) break
    cc = (cc + 1) % crowded.length
  }
  // 2. the rest of the budget: the other symbols, one page each, in rotation
  const others = new Set(crowded)
  let cursor = queries.length ? ((Number(geckoCursor) || 0) % queries.length + queries.length) % queries.length : 0
  for (let n = 0; n < queries.length && budget > 0 && !stopped; n++) {
    const q = queries[cursor]
    if (others.has(q)) { cursor = (cursor + 1) % queries.length; continue }
    const got = await geckoPage(q, 1)
    if (got == null) break
    cursor = (cursor + 1) % queries.length
  }
  return { found, asked, failed, crowded: crowded.length, gecko_cursor: cursor, gecko_crowded_cursor: cc, ds_cursor: ds, cut }
}

/**
 * Fold one run's finds into the state. `evidence`: Map address -> its texts (text-read-all.mjs) for the tokens
 * asked on chain this run. A token's text is the chain's once the chain has answered; it never goes back to a
 * provider's. A text that was not read is never written as one the token does not have. first_seen_at keeps the earliest
 * run that found it.
 */
export function mergeSweep (state, found, evidence, nowIso) {
  const tokens = { ...(state.tokens || {}) }
  let added = 0, confirmed = 0
  for (const [a, f] of found) {
    const prev = tokens[a]
    const ev = evidence.get(a)
    const chainSymbol = ev && ev.symbol_return != null ? decodeText(ev.symbol_return) : null
    const chainName = ev && ev.name_return != null ? decodeText(ev.name_return) : null
    const fromChain = chainSymbol != null || chainName != null
    if (!prev && Object.keys(tokens).length >= SWEEP_MAX_TOKENS) continue
    if (!prev) added++
    const sources = [...new Set([...(prev ? prev.sources || [] : []), ...f.sources])].sort()
    const turn = ev && ev.alone ? { alone_at: nowIso } : prev && prev.alone_at ? { alone_at: prev.alone_at } : {}
    if (prev && prev.text_from === 'chain' && !(prev.text_unread && fromChain)) { tokens[a] = { ...prev, last_seen_at: nowIso, sources, ...turn }; continue }
    if (fromChain) confirmed++
    // A part of the text read before stays when this read gave only the other part.
    const had = prev && prev.text_unread ? prev : {}
    tokens[a] = {
      symbol: fromChain ? chainSymbol ?? had.symbol ?? null : f.symbol,
      name: fromChain ? chainName ?? had.name ?? null : f.name,
      text_from: fromChain ? 'chain' : 'provider',
      ...(fromChain ? { block_number: ev.block_number } : {}),
      ...(fromChain && ev.unread ? { text_unread: true } : {}),
      ...(fromChain && !ev.unread ? {} : turn),
      first_seen_at: prev && prev.first_seen_at ? prev.first_seen_at : nowIso,
      last_seen_at: nowIso,
      sources,
    }
  }
  return { state: { ...state, tokens }, added, confirmed }
}

/** The tokens the impostor list may use: text read from the chain, address well formed, not in the registry. */
export function sweptForList (state, registrySet) {
  const out = new Map()
  for (const [a, t] of Object.entries(state && state.tokens || {})) {
    if (!ADDR.test(a) || registrySet.has(a) || !t || t.text_from !== 'chain') continue
    const first = Date.parse(t.first_seen_at)
    out.set(a, { symbol: t.symbol ?? null, name: t.name ?? null, first: Number.isFinite(first) ? first : null })
  }
  return out
}

/**
 * One sweep for a chain: search, read the new finds on chain, fold, write. Returns a summary for the journal.
 * `chainCfg`: CHAINS[chain] (stock-peg.mjs). Skipped (never throws) when POS_SYMBOL_SWEEP=0.
 */
export async function runSweep ({ chain, chainCfg, dir, fetchImpl = fetch, env = process.env, now = () => Date.now(), sleep, readEvidence = readAllTexts, registry = null, deadlineAt = Infinity, clock = Date.now }) {
  if (env.POS_SYMBOL_SWEEP === '0') return { chain, skipped: 'POS_SYMBOL_SWEEP=0' }
  const reg = registry || await chainCfg.read(fetchImpl, { chainId: chainCfg.chainId })
  const registrySet = new Set(reg.map((r) => String(r.address).toLowerCase()))
  const state = readSweep(dir)
  const queries = queriesOf(reg)
  const t = now()
  const gecko = geckoDue(state, t)
  const s = await searchSymbols({ queries, slug: chainCfg.slug, network: chainCfg.gecko, registrySet, fetchImpl, ...(sleep ? { sleep } : {}),
    geckoBudget: gecko ? GECKO_SWEEP_BUDGET[chain] || 0 : 0, geckoCursor: state.gecko_cursor, dsCursor: state.ds_cursor, crowdedCursor: state.gecko_crowded_cursor, deadlineAt, clock })
  // Ask the chain about every find whose text it has not answered yet (new ones and earlier provider-only ones).
  // All of them: a list longer than one read is read in several, and what a run did not get to is asked by the next.
  const ask = [...s.found.keys()].filter((a) => !(state.tokens[a] && state.tokens[a].text_from === 'chain' && !state.tokens[a].text_unread))
  const last = (a) => Date.parse(state.tokens[a]?.alone_at) || 0
  const evidence = ask.length ? await readEvidence({ chain, chainId: chainCfg.chainId, addresses: ask, known: [...registrySet], last, fetchImpl, env, clock, ...(sleep ? { sleep } : {}) }) : new Map()
  const notRead = ask.filter((a) => !evidence.has(a) || evidence.get(a).unread)
  const at = new Date(t).toISOString()
  const m = mergeSweep(state, s.found, evidence, at)
  // A run that asked GeckoTerminal at all (a 429 on the first page included) spent its turn: the next is 6 hours on.
  writeSweep(dir, { ...m.state, gecko_cursor: s.gecko_cursor, gecko_crowded_cursor: s.gecko_crowded_cursor, ds_cursor: s.ds_cursor, swept_at: at,
    gecko_swept_at: s.asked.geckoterminal ? at : state.gecko_swept_at ?? null })
  return { chain, queries: queries.length, crowded: s.crowded, gecko: gecko ? 'due' : 'not due', asked: s.asked, failed: s.failed, found: s.found.size, new: m.added, read_on_chain: ask.length - notRead.length, tokens: Object.keys(m.state.tokens).length,
    ...(notRead.length ? { not_read: notRead.length, not_read_tokens: notRead.slice(0, NAMED) } : {}),
    ...(s.cut.dexscreener || s.cut.geckoterminal ? { cut_by_deadline: Object.keys(s.cut).filter((k) => s.cut[k]) } : {}) }
}
