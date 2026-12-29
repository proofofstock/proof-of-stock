// apps/claim-gate.test.mjs: the one publication gate for a look-alike claim (apps/stocks-web.mjs claimGateOf), through
// every reader of the case archive. Synthetic fixtures only.
//
// The outside audit of 08.12 found the case archive (cases-*.jsonl) a second way a look-alike claim leaves the site,
// beside impostors.json, and one that went through nothing: a case closes only when the hourly collector writes its
// `listed` row, so for up to an hour after an issuer lists a contract the verify `case`, the passport, the landing's
// board and its counts, /history, /api/history(/cases), /api/archive/at for today and MCP get_address_on_date said "open
// look-alike" beside "in_registry: true". For another issuer's token on the chain (Ondo on Robinhood Chain) the case
// never closed at all, and with Ondo's list unread the passport called it "NOT an issuer token" that imitates one.
//
// Part A: the primary issuer lists a contract the archive still holds open. Part B: a co-issuer's own token, its list
// fresh. Part C: the co-issuer's list not read lately: nothing can be checked, so no claim either way. Part D: the
// collector closes a co-issuer's case (evm/core/stocks/history.mjs caseEvents) and the signal feed asks the gate.
//
// Run: node apps/claim-gate.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { createHistoryStore } from './stocks-history.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { caseEvents, replayCases, coClosedOf, recordCases, pendingCaseAddresses } from '../evm/core/stocks/history.mjs'
import { archiveAt } from './stocks-archive.mjs'
import { caseSignals } from '../evm/core/stocks/signals.mjs'
import { readCoListed } from '../scripts/stocks/impostor-list.mjs'
import { createCoLists } from './stocks-co-issuers.mjs'
import { coListFreshS } from '../evm/core/stocks/issuers.mjs'
import { validateV2 } from '../schemas/v2/validate.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const PRE = '0xb200000000000000000000' // Coinbase's pinned prefix on Base
const L = PRE + '3972930000000000a1' // the contract that was the stock until this morning
const G = PRE + '1234567890abcdef12' // the issuer's new contract: flagged yesterday, listed at 13:00 today
const I = '0x' + 'ee'.repeat(20) // a real look-alike on Base
const T = PRE + 'aaaaaaaaaaaaaaaaaa' // another listed token, never a case
const R = '0x' + 'cc'.repeat(20) // Robinhood's own token
const X = '0x' + '77'.repeat(20) // the co-issuer's own token on Robinhood Chain, flagged by the one-issuer rule
const J = '0x' + 'dd'.repeat(20) // a real look-alike on Robinhood Chain
for (const a of [L, G, I, T, R, X, J]) if (!/^0x[0-9a-f]{40}$/.test(a)) throw new Error(`fixture: ${a} is not an address`)
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`

const T0 = Date.parse('2026-11-08T14:00:00Z')
let now = T0
const coinbase = () => ({ tokens: [
  { contract_address: G, symbol: 'EXAc', name: 'Example Corp', isin: 'US0000000001', multiplier: '1', nav_price: '180', nav_price_updated_at: new Date(now - 600e3).toISOString(), total_supply: '5' },
  { contract_address: T, symbol: 'OTHc', name: 'Other Corp', isin: 'US0000000002', multiplier: '1', nav_price: '420', nav_price_updated_at: new Date(now - 600e3).toISOString(), total_supply: '9' },
] })
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok(coinbase())
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'OTH', tokenName: 'Other Corp  Robinhood Token', isin: 'US0000000002', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const coList = () => [{ issuer: 'ondo', chain_id: 4663, address: X, symbol: 'OTHon', name: 'Other Corp', isin: 'US0000000002', underlying_symbol: 'OTH',
  multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true, supply_known: false, paused: [], reference: null }]
const coReader = (failAfter) => { let n = 0; return async () => { if (++n > failAfter) throw new Error('ondo: the addresses page links no CSV list'); return coList() } }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-claim-gate-'))
const baseRoot = path.join(tmp, 'base'), rhRoot = path.join(tmp, 'rh')
const mk = (root) => { fs.mkdirSync(path.join(root, 'stock-peg', 'history'), { recursive: true }); return path.join(root, 'stock-peg') }
const bpeg = mk(baseRoot), rpeg = mk(rhRoot)
const bRow = (o) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, kind: 'registry_symbol', registry_symbol: 'EXAc', registry_address: L, rule_version: 'impostor-strong-v3', ...o })
const casesFile = path.join(bpeg, 'history', 'cases-2026-11-07.jsonl')
fs.writeFileSync(casesFile, [
  bRow({ event: 'opened', at: '2026-11-07T06:23:00Z', source: 'observed', address: G, symbol: 'EXAc', name: 'Example Corp', first_seen_at: '2026-11-07T06:00:00Z', flagged_at: '2026-11-07T06:23:00Z' }),
  bRow({ event: 'opened', at: '2026-11-07T06:23:00Z', source: 'observed', address: I, symbol: 'EXAc', name: 'Example', first_seen_at: '2026-11-07T06:00:00Z', flagged_at: '2026-11-07T06:23:00Z' }),
].join('\n') + '\n')
const imp = (address, o) => ({ address, kind: 'registry_symbol', ticker: 'EXA', registry_symbol: 'EXAc', registry_address: L, first_seen_at: '2026-11-07T06:00:00Z', flagged_at: '2026-11-07T06:23:00Z', ...o })
fs.writeFileSync(path.join(bpeg, 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T06:23:00Z', chain: 'base', counts: {}, listed: 2, note: '', truncated: false,
  items: [imp(I, { symbol: 'EXAc', name: 'Example' }), imp(G, { symbol: 'EXAc', name: 'Example Corp' })] }))
fs.writeFileSync(path.join(bpeg, 'history', 'registry-2026-11-08.jsonl'), JSON.stringify({ _schema_version: '1.0', chain_id: 8453, issuer: 'coinbase', fetched_at: '2026-11-08T12:00:00Z', hash: 'sha256:' + 'ab'.repeat(32), prev_hash: null, records: 2, added: [L, T], removed: [], changed: [],
  body: [{ address: L, symbol: 'EXAc', name: 'Example Corp', isin: 'US0000000001', multiplier: 1, supplied: true, paused: [] }, { address: T, symbol: 'OTHc' }] }) + '\n')
const rRow = (o) => JSON.stringify({ _schema_version: '1.0', chain_id: 4663, registry_symbol: 'OTH', registry_address: R, rule_version: 'impostor-strong-v3', first_seen_at: '2026-11-07T06:00:00Z', flagged_at: '2026-11-07T06:23:00Z', ...o })
fs.writeFileSync(path.join(rpeg, 'history', 'cases-2026-11-07.jsonl'), [
  rRow({ event: 'opened', at: '2026-11-07T06:23:00Z', source: 'observed', address: X, symbol: 'OTHon', name: 'Other Corp', kind: 'registry_name' }),
  rRow({ event: 'opened', at: '2026-11-07T06:23:00Z', source: 'observed', address: J, symbol: 'OTHX', name: 'Other Corp  Robinhood Token', kind: 'issuer_name_suffix' }),
].join('\n') + '\n')
fs.writeFileSync(path.join(rpeg, 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T06:23:00Z', chain: 'robinhood', counts: {}, listed: 2, note: '', truncated: false, items: [
  { address: X, symbol: 'OTHon', name: 'Other Corp', kind: 'registry_name', ticker: 'OTH', registry_symbol: 'OTH', registry_address: R, first_seen_at: '2026-11-07T06:00:00Z', flagged_at: '2026-11-07T06:23:00Z' },
  { address: J, symbol: 'OTHX', name: 'Other Corp  Robinhood Token', kind: 'issuer_name_suffix', ticker: 'OTH', registry_symbol: 'OTH', registry_address: R, first_seen_at: '2026-11-07T06:00:00Z', flagged_at: '2026-11-07T06:23:00Z' }] }))
fs.writeFileSync(path.join(rpeg, 'history', 'registry-2026-11-08.jsonl'), JSON.stringify({ _schema_version: '1.0', chain_id: 4663, issuer: 'robinhood', fetched_at: '2026-11-08T11:45:00Z', hash: 'sha256:' + 'cd'.repeat(32), prev_hash: null, records: 1, added: [R], removed: [], changed: [],
  body: [{ address: R, symbol: 'OTH', name: 'Other Corp  Robinhood Token', isin: 'US0000000002', multiplier: 1, supplied: true, paused: [] }] }) + '\n')
// Factory mirrors caught up (the pins of scripts/stocks/issuer-mirror.mjs), so the list locks back G, T and R.
const tok = (address, block) => ({ address, block, block_hash: '0x' + 'cd'.repeat(32), tx: '0x' + 'ab'.repeat(32), log_index: 3 })
const lastOk = (target) => ({ at: new Date(T0 - 60e3).toISOString(), started_at: new Date(T0 - 120e3).toISOString(), target_block: target, target_block_time: new Date(T0 - 1800e3).toISOString() })
fs.writeFileSync(path.join(bpeg, 'mirror.json'), JSON.stringify({ reconcile: { at: null, finished_at: '2026-11-01T00:00:00Z' }, schema: 2, chain: 'base', issuer: 'coinbase', factory: '0x4ba3e29e254f25e94e61c4c9d67b37027331534d', topic0: '0x5c43a3074411409ce140dea2139563c088f43588c8ab6a2b8e2119a670576ce1', from_block: 48459816, scanned_to: 48460316, last_ok: lastOk(48460316), last_error: null, updated_at: new Date(T0 - 60e3).toISOString(), tokens: [tok(G, 48459900), tok(T, 48459901)] }))
fs.writeFileSync(path.join(rpeg, 'mirror.json'), JSON.stringify({ reconcile: { at: null, finished_at: '2026-11-01T00:00:00Z' }, schema: 2, chain: 'robinhood', issuer: 'robinhood', factory: '0x4783c67b63de2b358ac5951a7d41f47a38f3c046', topic0: '0xd9b0c6a1c0de228715ad0fa09f3259686ee84f8cc675e03ef7e47a9cdafa76d6', from_block: 0, scanned_to: 100000, last_ok: lastOk(100000), last_error: null, updated_at: new Date(T0 - 60e3).toISOString(), tokens: [tok(R, 20000)] }))

async function boot (listLocks, coFailAfter = Infinity) {
  const app = createStocksWeb({ listLocks, listingHold: { enabled: false }, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => now, log: () => {},
    analytics: { enabled: false }, exam: { url: null }, b20: { enabled: false }, coIssuers: { readers: { ondo: coReader(coFailAfter) } } })
  const { port } = await app.start(0, '127.0.0.1')
  await new Promise((r) => setTimeout(r, 30)) // the co-issuer read is not awaited by start()
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`); const text = await r.text(); let json = null; try { json = JSON.parse(text) } catch { /* a page */ } return { status: r.status, text, json } }
  const mcp = async (name, args) => {
    const r = await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    const j = await r.json()
    return { lead: j.result?.content?.[0]?.text, sc: j.result?.structuredContent }
  }
  return { app, get, mcp }
}
const boardRow = (html, address) => [...html.matchAll(/<tr class="click[^"]*"[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]).find((r) => r.includes(`<code>${short(address)}</code>`)) || null
const historyRow = (html, address) => { const m = [...html.matchAll(/<li class="hs-row" data-event="[^"]*" data-address="([^"]*)"[^>]*>([\s\S]*?)<\/li>/g)].find((x) => x[1] === address); return m ? m[2] : null }
const WARN = 'This is a look-alike, not the stock'
const today = new Date(T0).toISOString().slice(0, 10)

for (const listLocks of [true, false]) {
  console.log(`\nA. the issuer lists a contract the archive still holds open (listLocks ${listLocks})`)
  now = T0
  {
    const { app, get, mcp } = await boot(listLocks)
    const v = (await get(`/verify?chain=base&address=${G}`)).json
    check(`A control: /verify says listed (listLocks ${listLocks})`, v.listed === true && v.impostor === null, JSON.stringify({ listed: v.listed, impostor: v.impostor }))
    const vi = (await get(`/verify?chain=base&address=${I}`)).json
    check(`A control: the real look-alike's case is open (listLocks ${listLocks})`, vi.listed === false && vi.case?.status === 'open', JSON.stringify(vi.case))
    check(`A /verify: no open case beside listed: true (listLocks ${listLocks})`, v.case?.status === 'listed_now' && typeof v.case.withheld_note === 'string', JSON.stringify(v.case))
    const p = (await get(`/api/passport?chain=base&address=${G}`)).json
    check(`A /api/passport: in_registry and no open case (listLocks ${listLocks})`, p.in_registry === true && p.case?.status === 'listed_now', JSON.stringify(p.case))
    const mv = await mcp('verify_stock_tokens', { chain: 'base', addresses: [G] })
    check(`A MCP verify_stock_tokens: no open case (listLocks ${listLocks})`, mv.sc?.results?.[0]?.listed === true && mv.sc?.results?.[0]?.case?.status !== 'open', JSON.stringify(mv.sc?.results?.[0]?.case))
    const mp = await mcp('get_stock_passport', { chain: 'base', address: G })
    check(`A MCP get_stock_passport: no open case (listLocks ${listLocks})`, mp.sc?.case?.status === 'listed_now', JSON.stringify(mp.sc?.case))
    const home = await get('/')
    // The board left the home page with the home cut (owner, 24.12); its open count is the strip's look-alike cell and the
    // short look-alikes block under the connect section (back since 25.12), its count and its rows read through
    // publishedImpostors, which asks the gate. The published list holds two (the real look-alike and the issuer's
    // contract): only one may be said, and the issuer's contract is never a row.
    const look = (home.text.match(/<!--look-->[\s\S]*?<!--\/look-->/) || [''])[0]
    const cell = (home.text.match(/<div class="ts-cell ts-lookalikes[^"]*"[^>]*><b class="ts-n"[^>]*>([^<]*)<\/b>/) || [])[1]
    check(`A control: the home page counts the real look-alike (listLocks ${listLocks})`, /<b class="look-n" data-n="1">1<\/b> open on Base · /.test(look) && cell === '1', look)
    check(`A the home page never counts the issuer's contract as a look-alike: not in the strip, not in the block (listLocks ${listLocks})`, !/data-n="2"/.test(look) && cell !== '2' && !home.text.includes('data-n="2">2</b><span class="ts-label" aria-hidden="true">look-alikes'), look + ' / ' + cell)
    check(`A ...and never shows the issuer's contract as a row: no board rows are left, and the block's rows skip it (listLocks ${listLocks})`, boardRow(home.text, I) === null && boardRow(home.text, G) === null && !/Open cases: /.test(home.text) && !look.toLowerCase().includes(G.toLowerCase()) && !look.includes(short(G)))
    const hist = await get('/history?chain=base')
    check(`A control: /history warns under the real look-alike (listLocks ${listLocks})`, (historyRow(hist.text, I) || '').includes(WARN))
    check(`A /history: no look-alike warning under the issuer's contract (listLocks ${listLocks})`, historyRow(hist.text, G) != null && !historyRow(hist.text, G).includes(WARN) && /names it now/.test(historyRow(hist.text, G)), String(historyRow(hist.text, G)).slice(0, 300))
    const cases = (await get('/api/history/cases?chain=base')).json
    check(`A /api/history/cases: open counts the real look-alike alone, the other withheld (listLocks ${listLocks})`, cases.counts.open === 1 && cases.counts.open_withheld === 1, JSON.stringify(cases.counts))
    check(`A /api/history/cases: the issuer's contract's event says why it is withheld (listLocks ${listLocks})`, cases.events.some((e) => e.address === G && e.withheld === 'listed_now') && cases.events.some((e) => e.address === I && !e.withheld))
    const idx = (await get('/api/history')).json
    check(`A /api/history: the same count (listLocks ${listLocks})`, idx.chains.base.cases.counts.open === 1, JSON.stringify(idx.chains.base.cases.counts))
    const at = (await get(`/api/archive/at?chain=base&address=${G}&date=${today}`)).json
    check(`A /api/archive/at for today: no open look-alike for a listed contract (listLocks ${listLocks})`, !/look-alike case/.test(at.summary || '') && at.attestation?.case?.status === 'withheld' && /No look-alike claim is made/.test(at.summary), at.summary)
    const ma = await mcp('get_address_on_date', { chain: 'base', address: G, date: today })
    check(`A MCP get_address_on_date for today: the lead calls it no look-alike (listLocks ${listLocks})`, !/^NOT LISTED, an open look-alike case/.test(ma.lead || ''), ma.lead)
    const atI = (await get(`/api/archive/at?chain=base&address=${I}&date=${today}`)).json
    check(`A control: /api/archive/at for today still says the real look-alike is one (listLocks ${listLocks})`, /^NOT LISTED, an open look-alike case/.test(atI.summary || ''), atI.summary)
    await app.stop()
  }

  console.log(`\nB. a co-issuer's own token, its list fresh (listLocks ${listLocks})`)
  now = T0
  {
    const { app, get, mcp } = await boot(listLocks)
    const v = (await get(`/verify?chain=robinhood&address=${X}`)).json
    check(`B control: /verify says listed by the co-issuer (listLocks ${listLocks})`, v.listed === true && v.issuer === 'ondo' && v.impostor === null, JSON.stringify({ listed: v.listed, issuer: v.issuer }))
    check(`B /verify: no open case (listLocks ${listLocks})`, v.case?.status === 'listed_now', JSON.stringify(v.case))
    const hist = await get('/history?chain=robinhood')
    check(`B /history: no look-alike warning under the co-issuer's token (listLocks ${listLocks})`, historyRow(hist.text, X) != null && !historyRow(hist.text, X).includes(WARN), String(historyRow(hist.text, X)).slice(0, 300))
    const cases = (await get('/api/history/cases?chain=robinhood')).json
    check(`B /api/history/cases: open counts the real look-alike alone (listLocks ${listLocks})`, cases.counts.open === 1, JSON.stringify(cases.counts))
    const at = (await get(`/api/archive/at?chain=robinhood&address=${X}&date=${today}`)).json
    check(`B /api/archive/at for today: no open look-alike (listLocks ${listLocks})`, !/look-alike case/.test(at.summary || ''), at.summary)
    const ma = await mcp('get_address_on_date', { chain: 'robinhood', address: X, date: today })
    check(`B MCP get_address_on_date for today: no open look-alike (listLocks ${listLocks})`, !/^NOT LISTED, an open look-alike case/.test(ma.lead || ''), ma.lead)
    await app.stop()
  }

  console.log(`\nC. the co-issuer's list not read for two hours: no claim either way (listLocks ${listLocks})`)
  now = T0
  {
    const { app, get, mcp } = await boot(listLocks, 1)
    now = T0 + 2 * 3600e3
    await app.refreshAll()
    await new Promise((r) => setTimeout(r, 30))
    const v = (await get(`/verify?chain=robinhood&address=${X}`)).json
    check(`C control: /verify names the list it could not read (listLocks ${listLocks})`, v.listed === false && v.impostor === null && (v.co_registries_unavailable || []).includes('ondo:robinhood'), JSON.stringify(v).slice(0, 200))
    check(`C /verify: the case is unchecked, not open (listLocks ${listLocks})`, v.case?.status === 'unchecked', JSON.stringify(v.case))
    const p = (await get(`/api/passport?chain=robinhood&address=${X}`)).json
    check(`C /api/passport: no resemblance and no impostor listing (listLocks ${listLocks})`, p.resembles == null && p.impostor_listing == null && (p.co_registries_unavailable || []).includes('ondo:robinhood'), JSON.stringify({ resembles: p.resembles, impostor_listing: p.impostor_listing, co: p.co_registries_unavailable }))
    const mp = await mcp('get_stock_passport', { chain: 'robinhood', address: X })
    check(`C MCP get_stock_passport: the lead says it cannot tell, never "NOT an issuer token" (listLocks ${listLocks})`, /^CANNOT TELL: /.test(mp.lead || '') && /ask again later/.test(mp.lead || '') && !/NOT an issuer token|imitates/.test(mp.lead || ''), mp.lead)
    const mpJ = await mcp('get_stock_passport', { chain: 'robinhood', address: J })
    check(`C the real look-alike is not called one either while the list is unread (listLocks ${listLocks})`, /^CANNOT TELL: /.test(mpJ.lead || ''), mpJ.lead)
    const cases = (await get('/api/history/cases?chain=robinhood')).json
    check(`C /api/history/cases: the open count is not given (listLocks ${listLocks})`, cases.counts.open === null && cases.counts.open_withheld === 2 && cases.events.every((e) => e.withheld === 'lists_not_read'), JSON.stringify(cases.counts))
    const hist = await get('/history?chain=robinhood')
    check(`C /history: no look-alike warning on the chain (listLocks ${listLocks})`, !hist.text.includes(WARN))
    const at = (await get(`/api/archive/at?chain=robinhood&address=${J}&date=${new Date(now).toISOString().slice(0, 10)}`)).json
    check(`C /api/archive/at for today: no open look-alike while the list is unread (listLocks ${listLocks})`, at.attestation?.case?.status === 'withheld' && at.attestation.case.withheld === 'lists_not_read', JSON.stringify(at.attestation?.case))
    await app.stop()
  }
}

console.log('\nD. the collector closes a co-issuer\'s case, and the signal feed asks the gate')
{
  const open = replayCases([
    { event: 'opened', address: X, kind: 'registry_name', registry_symbol: 'OTH', registry_address: R, flagged_at: '2026-11-07T06:23:00Z' },
    { event: 'opened', address: J, kind: 'issuer_name_suffix', registry_symbol: 'OTH', registry_address: R, flagged_at: '2026-11-07T06:23:00Z' },
  ])
  const list = { items: [{ address: X, symbol: 'OTHon', name: 'Other Corp', kind: 'registry_name', registry_symbol: 'OTH', registry_address: R }, { address: J, symbol: 'OTHX', name: 'Other Corp  Robinhood Token', kind: 'issuer_name_suffix', registry_symbol: 'OTH', registry_address: R }], torn_files: 0, truncated: false }
  const ev = caseEvents(open, list, { registry: new Set([R]), at: T0, chainId: 4663, firstArchive: false, coListed: new Map([[X, 'ondo']]) })
  const closeX = ev.find((e) => e.address === X)
  check('D a co-issuer\'s token still flagged by the one-issuer rule closes as listed, by the co-issuer', ev.length === 1 && closeX?.event === 'listed' && closeX.listed_by === 'ondo', JSON.stringify(ev))
  check('D ...and the row is valid against the case schema', closeX && validateV2('stock-case', { ...closeX, first_seen_at: null }).valid, JSON.stringify(closeX && validateV2('stock-case', { ...closeX, first_seen_at: null }).errors))
  const none = caseEvents(new Map(), list, { registry: new Set([R]), at: T0, chainId: 4663, firstArchive: false, coListed: new Map([[X, 'ondo']]) })
  check('D a co-issuer\'s token opens no case', none.length === 1 && none[0].address === J && none[0].event === 'opened', JSON.stringify(none.map((e) => [e.address, e.event])))
  const unread = caseEvents(open, list, { registry: new Set([R]), at: T0, chainId: 4663, firstArchive: false, coListed: null })
  check('D a co-issuer list not read this run closes nothing and opens nothing on its own', unread.length === 0, JSON.stringify(unread))
  // The collector takes the copy the site keeps (10.12), never a live read: here one written by the site's own code.
  const keptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claim-gate-kept-'))
  const keptFile = path.join(keptDir, 'co-list-robinhood-ondo.json')
  await createCoLists({ chainIds: { robinhood: 4663 }, fetchImpl: null, now: () => T0, readers: { ondo: async () => coList() }, dir: keptDir }).refresh()
  const read = await readCoListed({ chain: 'robinhood', chainId: 4663, keptDir, now: () => T0 + 10 * 60e3 })
  check('D readCoListed maps the co-issuer\'s addresses to it, from the site\'s kept copy', read.coListed.get(X) === 'ondo' && read.failed.length === 0, JSON.stringify([...read.coListed]))
  const old = await readCoListed({ chain: 'robinhood', chainId: 4663, keptDir, now: () => T0 + (coListFreshS('ondo') + 60) * 1000 })
  check('D a kept copy past its issuer\'s fresh window is a failed read, naming nothing', old.coListed.size === 0 && old.failed.length === 1 && /no fresh copy/.test(old.failed[0]), JSON.stringify(old))
  const missing = await readCoListed({ chain: 'robinhood', chainId: 4663, keptDir: path.join(keptDir, 'none'), now: () => T0 })
  check('D no kept copy is a failed read', missing.failed.length === 1 && missing.coListed.size === 0)
  check('D no directory named is a failed read', (await readCoListed({ chain: 'robinhood', chainId: 4663, keptDir: null, now: () => T0 })).failed.length === 1)
  fs.writeFileSync(keptFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(keptFile, 'utf8')), records: [] }))
  const empty = await readCoListed({ chain: 'robinhood', chainId: 4663, keptDir, now: () => T0 })
  check('D a kept copy with no records is a failed read, naming nothing', empty.coListed.size === 0 && empty.failed.length === 1, JSON.stringify(empty))
  const colSrc = String(readCoListed)
  check('D readCoListed reads nothing live: it takes no reader and calls none', !/readers|fetchImpl|CO_READERS/.test(colSrc) && /readKeptCoList\(/.test(colSrc))
  fs.rmSync(keptDir, { recursive: true, force: true })

  // A co-issuer list not read this run: a token its list closed opens no case again (pre-merge audit, 08.12).
  const closedRows = [
    { event: 'opened', address: X, kind: 'registry_name', registry_symbol: 'OTH', registry_address: R, flagged_at: '2026-11-07T06:23:00Z', at: '2026-11-07T06:23:00Z' },
    { event: 'listed', address: X, kind: 'registry_name', registry_symbol: 'OTH', registry_address: R, listed_by: 'ondo', at: '2026-11-07T07:23:00Z' },
    { event: 'opened', address: J, kind: 'issuer_name_suffix', registry_symbol: 'OTH', registry_address: R, flagged_at: '2026-11-07T06:23:00Z', at: '2026-11-07T06:23:00Z' },
    // closed by the primary issuer's own list: not a co-issuer close
    { event: 'listed', address: '0x' + '99'.repeat(20), kind: 'registry_symbol', registry_symbol: 'OTH', registry_address: R, at: '2026-11-07T07:23:00Z' },
  ]
  check('D coClosedOf names the token a co-issuer\'s list closed, and only it', coClosedOf(closedRows).size === 1 && coClosedOf(closedRows).has(X), JSON.stringify([...coClosedOf(closedRows)]))
  const reopened = caseEvents(replayCases(closedRows), list, { registry: new Set([R]), at: T0, chainId: 4663, firstArchive: false, coListed: null })
  check('D control: without the hold, a failed read reopens the co-issuer\'s token', reopened.some((e) => e.address === X && e.event === 'opened'), JSON.stringify(reopened.map((e) => [e.address, e.event])))
  const heldEv = caseEvents(replayCases(closedRows), list, { registry: new Set([R]), at: T0, chainId: 4663, firstArchive: false, coListed: null, coHeld: coClosedOf(closedRows) })
  check('D a co-issuer list not read: the token its list closed opens no case', heldEv.length === 0, JSON.stringify(heldEv.map((e) => [e.address, e.event])))
  const recRoot = path.join(tmp, 'rec')
  fs.mkdirSync(path.join(recRoot, 'stock-peg', 'history'), { recursive: true })
  fs.writeFileSync(path.join(recRoot, 'stock-peg', 'history', 'cases-2026-11-07.jsonl'), closedRows.map((r) => JSON.stringify({ _schema_version: '1.0', chain_id: 4663, source: 'observed', rule_version: 'impostor-strong-v3', ...r })).join('\n') + '\n')
  const recH = recordCases({ root: recRoot, list, registry: new Set([R]), chainId: 4663, at: T0, coListed: null, coFailed: true })
  check('D recordCases with the co-issuer read failed writes no false open day', recH.written === 0, JSON.stringify(recH))
  const recC = recordCases({ root: recRoot, list, registry: new Set([R]), chainId: 4663, at: T0, coListed: null, coFailed: false })
  check('D control: recordCases told the read succeeded and named nothing opens it', recC.written === 1 && recC.events.opened === 1, JSON.stringify(recC))
  // A co-issuer's real token the archive has never seen: coHeld does not cover it, so the failed read alone must stop it
  // (outside audit, 09.12).
  const N = '0x' + '5a'.repeat(20), K = '0x' + '6b'.repeat(20)
  const freshList = { items: [{ address: N, symbol: 'NEWon', name: 'New Corp', kind: 'registry_name', registry_symbol: 'OTH', registry_address: R }, { address: J, symbol: 'OTHX', name: 'Other Corp  Robinhood Token', kind: 'registry_symbol', registry_symbol: 'OTH', registry_address: R }], torn_files: 0, truncated: false }
  const openJ = replayCases([closedRows[2], { event: 'opened', address: K, kind: 'registry_symbol', registry_symbol: 'OTH', registry_address: R, flagged_at: '2026-11-07T06:23:00Z', at: '2026-11-07T06:23:00Z' }])
  const failedEv = caseEvents(openJ, freshList, { registry: new Set([R]), at: T0, chainId: 4663, firstArchive: false, coListed: null, coHeld: new Set(), coFailed: true })
  check('D a co-issuer list not read: a token the archive never saw opens no case, and no kind changes', !failedEv.some((e) => e.event === 'opened' || e.event === 'kind_changed'), JSON.stringify(failedEv.map((e) => [e.address, e.event])))
  check('...while a case whose token left the flags still closes', failedEv.length === 1 && failedEv[0].address === K && failedEv[0].event === 'gone', JSON.stringify(failedEv.map((e) => [e.address, e.event])))
  const okEv = caseEvents(openJ, freshList, { registry: new Set([R]), at: T0, chainId: 4663, firstArchive: false, coListed: new Map(), coFailed: false })
  check('D control: with the list read, the unseen token opens and the changed kind is recorded', okEv.some((e) => e.address === N && e.event === 'opened') && okEv.some((e) => e.address === J && e.event === 'kind_changed'), JSON.stringify(okEv.map((e) => [e.address, e.event])))
  const failRoot = path.join(tmp, 'rec-fail')
  fs.mkdirSync(path.join(failRoot, 'stock-peg', 'history'), { recursive: true })
  fs.writeFileSync(path.join(failRoot, 'stock-peg', 'history', 'cases-2026-11-07.jsonl'), closedRows.map((r) => JSON.stringify({ _schema_version: '1.0', chain_id: 4663, source: 'observed', rule_version: 'impostor-strong-v3', ...r })).join('\n') + '\n')
  const recF = recordCases({ root: failRoot, list: freshList, registry: new Set([R]), chainId: 4663, at: T0, coListed: null, coFailed: true })
  check('D recordCases with the co-issuer read failed opens no case at all, and says so', !recF.events.opened && !recF.events.kind_changed && recF.opens_withheld === true, JSON.stringify(recF))
  check('D pendingCaseAddresses asks the chain for nothing on such a run', pendingCaseAddresses({ root: failRoot, list: freshList, registry: new Set([R]), chainId: 4663, at: T0, coListed: null, coFailed: true }).length === 0)
  const emptyRoot = path.join(tmp, 'rec-empty')
  const recE = recordCases({ root: emptyRoot, list: freshList, registry: new Set([R]), chainId: 4663, at: T0, coListed: null, coFailed: true })
  check('D a first archive is not backfilled on a run whose co-issuer read failed', recE.written === 0 && recE.opens_withheld === true && (!fs.existsSync(path.join(emptyRoot, 'stock-peg', 'history')) || !fs.readdirSync(path.join(emptyRoot, 'stock-peg', 'history')).some((n) => n.startsWith('cases-'))), JSON.stringify(recE))
  const src = fs.readFileSync(new URL('../scripts/stocks/impostor-list.mjs', import.meta.url), 'utf8')
  check('D the collector raises an ALARM and fails the unit when a co-issuer list is not fresh', /if \(coFailed\.length\) \{ console\.error\('\[stock-impostors\] ALARM co-issuer list not fresh[^\n]*process\.exitCode = 1 \}/.test(src))

  // A past day's open case is withheld when an issuer's own list names the address now (pre-merge audit, 08.12).
  const day = '2026-11-07'
  const pastHistory = {
    registry: () => ({ snapshot: { hash: 'sha256:' + 'cd'.repeat(32), body: [{ address: R, symbol: 'OTH' }] }, in_force_since: '2026-11-06T11:45:00Z' }),
    raw: () => ({ byAddress: new Map([[X, [closedRows[0]]], [J, [closedRows[2]]]]) }),
  }
  const past = (address, claimNow) => archiveAt({ history: pastHistory, claimNow, origin: 'o', chains: ['robinhood'], chain: 'robinhood', address, date: day, now: T0 })
  const pX = past(X, (a) => (a === X ? 'listed' : 'ok')).body
  check('D /api/archive/at for a past day: no impostor verdict for an address an issuer lists now', pX.attestation.verdict_on_date !== 'impostor' && pX.attestation.case.status === 'withheld' && pX.attestation.case.withheld === 'listed_now' && /No look-alike claim is made/.test(pX.summary), pX.summary)
  const pJ = past(J, (a) => (a === X ? 'listed' : 'ok')).body
  check('D control: a past day\'s real look-alike is still one', pJ.attestation.verdict_on_date === 'impostor', pJ.summary)
  const pU = past(J, () => 'unchecked').body
  check('D a list not read now does not withhold a past day', pU.attestation.verdict_on_date === 'impostor', pU.summary)

  const events = [{ event: 'opened', source: 'observed', at: new Date(T0).toISOString(), address: G, kind: 'registry_symbol', registry_symbol: 'EXAc', registry_address: L },
    { event: 'opened', source: 'observed', at: new Date(T0).toISOString(), address: I, kind: 'registry_symbol', registry_symbol: 'EXAc', registry_address: L }]
  const sig = caseSignals({ chain: 'base', events, from: T0 - 1, origin: 'https://example.test', claim: (a) => a !== G })
  check('D the signal feed gives no look-alike signal for an address the gate refuses', sig.length === 1 && sig[0].token === I, JSON.stringify(sig.map((s) => s.token)))

  // The archive with no gate wired claims nothing; a gate that throws is a gate that says no.
  const bare = createHistoryStore({ roots: { base: baseRoot }, now: () => T0 })
  bare.refresh('base')
  check('D an archive with no gate wired serves no open case', bare.caseOf('base', I)?.status === 'unchecked' && bare.cases('base').counts.open === null, JSON.stringify(bare.caseOf('base', I)?.status))
  const throwing = createHistoryStore({ roots: { base: baseRoot }, now: () => T0, gate: () => () => { throw new Error('boom') } })
  throwing.refresh('base')
  check('D a gate that throws serves no open case', throwing.caseOf('base', I)?.status === 'unchecked', JSON.stringify(throwing.caseOf('base', I)?.status))
  const allowing = createHistoryStore({ roots: { base: baseRoot }, now: () => T0, gate: () => (a) => (a === G ? 'listed' : 'ok') })
  allowing.refresh('base')
  check('D control: a gate that allows I serves its case as open', allowing.caseOf('base', I)?.status === 'open' && allowing.caseOf('base', G)?.status === 'listed_now')
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
