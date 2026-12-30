// apps/listing-hold.test.mjs: the new-listing hold on the served routes (evm/core/stocks/listing-hold.mjs, threat
// review 11.12). A newly listed address gets no verdict for the window, everywhere an answer says "listed": verify (one
// and batch), the passport, simulate_buy, check_before_buy, MCP, the token list. Past the window it is listed only once
// two operators' nodes show the issuer creating it. A burst waits a longer hold, then the chain check, with nobody
// releasing it, and its alert is information only; first seen and bursts survive a restart; a removed address added
// back is new again; a list with nothing to compare with is no evidence of age (review 11.12). A co-issuer's new listing
// waits too. And the denylist: every row can be
// disputed, and the maintainers' decisions (a file in the release, changed by pull request) remove or keep a row.
//
// Run: node apps/listing-hold.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { createListingHold } from './stocks-listing-hold.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { ISSUER_ADDRESS_PREFIX } from '../evm/core/stocks/verify.mjs'
import { CHAIN_CHECK_FROM, LIST_GROWTH_MAX, BURST_HOLD_H } from '../evm/core/stocks/listing-hold.mjs'
import { evaluate } from '../scripts/stocks/health-check.mjs'
import { decisionRow } from '../scripts/stocks/denylist-decision.mjs'
import { decisionOf, decisionsOf, isRemoved, flagKeyOf } from '../evm/core/stocks/denylist-decisions.mjs'
import { dayFiles, NotSettled, REPO_SNAPSHOTS } from '../scripts/stocks/anchor.mjs'
import { levelOf } from '../scripts/lib/severity.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const P = ISSUER_ADDRESS_PREFIX.base
const B = (n) => P + n.toString(16).padStart(18, '0')
const OLD1 = B(1), OLD2 = B(2), NEW = B(3)
const R1 = '0x' + 'cc'.repeat(20), O1 = '0x' + 'd1'.repeat(20), O2 = '0x' + 'd2'.repeat(20)
const IMP1 = '0x' + '1a'.repeat(20), IMP2 = '0x' + '1b'.repeat(20)
const H = 3600e3
const NOW = Date.parse('2026-12-12T12:00:00Z')
const iso = (ms) => new Date(ms).toISOString()
check('the test clock is after CHAIN_CHECK_FROM, so new listings are checked on chain', NOW > CHAIN_CHECK_FROM)

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'listing-hold-'))
function roots (name, { archive = [OLD1, OLD2, IMP1, IMP2].slice(0, 2), extraRows = [] } = {}) {
  const base = path.join(tmp, name, 'base'), rh = path.join(tmp, name, 'rh')
  for (const r of [base, rh]) fs.mkdirSync(path.join(r, 'stock-peg', 'history'), { recursive: true })
  const row = (at, addrs) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, issuer: 'coinbase', fetched_at: iso(at), hash: 'sha256:' + 'a'.repeat(64), prev_hash: null, records: addrs.length, added: [], removed: [], changed: [], body: addrs.map((address) => ({ address })) })
  if (archive) fs.writeFileSync(path.join(base, 'stock-peg', 'history', 'registry-2026-12-09.jsonl'), [row(NOW - 72 * H, archive), ...extraRows.map(([at, a]) => row(at, a))].join('\n') + '\n')
  // An open case for each look-alike, so the case archive's answer shows the publication gate (a removed flag is no case).
  const caseRow = (address) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, kind: 'registry_symbol', registry_symbol: 'OLDc', registry_address: OLD1, rule_version: 'impostor-strong-v3', event: 'opened', at: iso(NOW - 47 * H), source: 'observed', address, symbol: 'OLDc', name: 'Old', first_seen_at: iso(NOW - 48 * H), flagged_at: iso(NOW - 47 * H) })
  fs.writeFileSync(path.join(base, 'stock-peg', 'history', 'cases-2026-12-09.jsonl'), [caseRow(IMP1), caseRow(IMP2)].join('\n') + '\n')
  fs.writeFileSync(path.join(base, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(NOW - H), chain: 'base', listed: 2, counts: {}, note: 'n', items: [
    { address: IMP1, symbol: 'OLDc', name: 'Old', kind: 'registry_symbol', ticker: 'OLD', registry_symbol: 'OLDc', registry_address: OLD1, first_seen_at: iso(NOW - 48 * H) },
    { address: IMP2, symbol: 'OLDc', name: 'Old', kind: 'registry_symbol', ticker: 'OLD', registry_symbol: 'OLDc', registry_address: OLD1, first_seen_at: iso(NOW - 47 * H) }] }))
  // The token list names a token only with its decimals, from the recorder's pool book.
  fs.writeFileSync(path.join(base, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: Object.fromEntries([OLD1, OLD2, NEW].map((a) => [a, 8])) }))
  fs.writeFileSync(path.join(rh, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [R1]: 18 } }))
  fs.writeFileSync(path.join(rh, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(NOW - H), chain: 'robinhood', listed: 1, counts: {}, note: 'n', items: [] }))
  return { base, robinhood: rh }
}

// The issuers' answers: the Coinbase list is `coinbase` (addresses), Robinhood's one token, Ondo's `ondo`.
let coinbase = [OLD1, OLD2, NEW], ondo = [O1], coinbaseDown = false
const rec = (address, i) => ({ contract_address: address, symbol: address === NEW ? 'NEWc' : `T${i}c`, name: `T${i} Inc.`, isin: 'US' + String(i).padStart(10, '0'), multiplier: '1', nav_price: '10', nav_price_updated_at: iso(NOW - H), total_supply: '5' })
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return coinbaseDown ? { ok: false, status: 503, json: async () => ({}) } : ok({ tokens: coinbase.map(rec) })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R1 }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
// The chain check, faked: what the two operators say, per address. Every call is counted.
let chainSays = 'failed'
const checked = [], creations = []
const checker = async (_f, { chain, address, creation, now }) => { checked.push(`${chain}:${address}`); creations.push(creation); return { status: chainSays, at: iso(now()), operators: chainSays === 'confirmed' || chainSays === 'mismatch' ? ['publicnode.com', 'pocket.network'] : [], block: 1, created_at: chainSays === 'confirmed' ? iso(NOW - 30 * 24 * H) : undefined, why: chainSays === 'confirmed' ? null : chainSays === 'mismatch' ? 'not_from_deployer' : 'nodes down' } }
const ondoReader = async () => Object.assign(ondo.map((address, i) => ({ issuer: 'ondo', chain_id: 4663, address, symbol: `O${i}on`, name: `O${i} (Ondo)`, isin: null, multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true, supply_known: false, paused: [], reference: null })), { source: 'https://example.invalid/ondo.csv' })

// The factory mirror's record of a creation, as the web hands it to the check (a marker here: the check is faked).
const creationOf = (chain, address) => ({ chain, address, marker: 'from-the-mirror' })
async function serve (r, clock, { dir = null, decisionsFile = path.join(tmp, 'no-decisions.jsonl'), x402Module = null, x402 = undefined } = {}) {
  const app = createStocksWeb({ roots: r, fetchImpl, now: () => clock.t, log: () => {}, listLocks: false, analytics: { enabled: false }, exam: { url: null }, x402Module, ...(x402 ? { x402 } : {}),
    agentTestDir: path.join(tmp, 'at-' + Math.random().toString(36).slice(2)),
    coIssuers: { readers: { ondo: ondoReader }, everyMs: 1000, dir: null },
    decisionsFile, listingHold: { checker, dir, creationOf } })
  const { port } = await app.start(0, '127.0.0.1')
  await app.refreshAll(); await app.coRefresh(); await app.holdSettled()
  const get = async (p, headers = {}) => { const res = await fetch(`http://127.0.0.1:${port}/stocks${p}`, { headers }); const text = await res.text(); let json = null; try { json = JSON.parse(text) } catch (_) {} return { status: res.status, json, text, headers: res.headers } }
  const mcp = async (name, args, h = {}) => (await (await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result
  const status = async () => { const s = (await get('/api/status')).json; return { base: s.chains?.base || s.base, robinhood: s.chains?.robinhood || s.robinhood, raw: s } }
  const again = async () => { await app.refreshAll(); await app.coRefresh(); await app.holdSettled() }
  return { app, get, mcp, status, again }
}

console.log('a new listing waits out its window')
{
  const clock = { t: NOW }
  const r = roots('window')
  const s = await serve(r, clock)
  try {
    const v = (a, c = 'base') => s.get(`/verify?chain=${c}&address=${a}`)
    const old = await v(OLD1), nw = await v(NEW), rh = await v(R1, 'robinhood')
    check('an address the archive had three days ago: listed', old.status === 200 && old.json.listed === true)
    check('a new one: 503, newly_listed, with listed_since and hold_until, never listed or not listed', nw.status === 503 && nw.json.reason === 'newly_listed' && nw.json.listed_since === iso(NOW) && nw.json.hold_until === iso(NOW + 6 * H) && !('listed' in nw.json) && /no verdict yet/.test(nw.json.error), JSON.stringify(nw.json))
    check('a chain with no archive: its first list gives no age, so each issuer address waits for the chain (review 11.12)', rh.status === 503 && rh.json.reason === 'chain_unconfirmed', JSON.stringify(rh.json))
    const batch = await s.get(`/verify?chain=base&addresses=${OLD1},${NEW}`)
    check('a batch with a new listing fails closed as a whole, naming it and why', batch.status === 503 && batch.json.address === NEW && batch.json.reason === 'newly_listed', JSON.stringify(batch.json))
    const pass = await s.get(`/api/passport?chain=base&address=${NEW}`)
    check('the passport: 503 with the reason and times, never in_registry', pass.status === 503 && pass.json.reason === 'newly_listed' && pass.json.hold_until === iso(NOW + 6 * H) && !('in_registry' in pass.json), JSON.stringify(pass.json))
    const own = { 'x-real-ip': '198.51.100.60' }
    const sim = await s.get(`/api/simulate?chain=base&token=${NEW}&usd=25`, own)
    check('simulate_buy: the 503 with the reason, no verdict', sim.status === 503 && sim.json.reason === 'newly_listed' && !('outcome' in sim.json), JSON.stringify([sim.status, sim.json]).slice(0, 300))
    const cbb = await s.mcp('check_before_buy', { chain: 'base', token: NEW, usd: 25 }, { 'x-real-ip': '198.51.100.61' })
    const cbbText = JSON.stringify(cbb)
    check('check_before_buy: never ALLOW for it', !/"decision":"allow"/.test(cbbText) && (cbb.isError === true || /"decision":"unknown"/.test(cbbText)) && /newly_listed/.test(cbbText), cbbText.slice(0, 300))
    // By ticker (ticker-arg.mjs): the name resolves to the held address, and the answer is still no verdict, never a buy.
    const cbbT = JSON.stringify(await s.mcp('check_before_buy', { chain: 'base', token: 'NEWc', usd: 25 }, { 'x-real-ip': '198.51.100.62' }))
    check('check_before_buy by ticker: never ALLOW for a new listing', !/"decision":"allow"/.test(cbbT) && /newly_listed|ticker_held|held/.test(cbbT) && !/"issuer_listed","status":"pass"/.test(cbbT), cbbT.slice(0, 300))
    // The held ticker on every route that takes one, not /api/passport only (outside review of #492, 15.12).
    const simT = await s.get('/api/simulate?chain=base&token=NEWc&usd=25', { 'x-real-ip': '198.51.100.63' })
    check('simulate_buy by ticker of a new listing: the 503 with the reason, no verdict', simT.status === 503 && simT.json.reason === 'newly_listed' && !('outcome' in simT.json), JSON.stringify([simT.status, simT.json]).slice(0, 300))
    check('check_before_buy by ticker: the hold is named, not an unread list', /listing_not_backed_yet|newly_listed/.test(cbbT) && !/could not be read|list_unread/.test(cbbT), cbbT.slice(0, 300))
    const passT = await s.get('/api/passport?chain=base&ticker=NEWc')
    check('/api/passport?ticker= of a new listing: no verdict', passT.status === 503 && passT.json.reason === 'newly_listed', JSON.stringify([passT.status, passT.json]).slice(0, 300))
    const mv = await s.mcp('verify_stock_tokens', { chain: 'base', addresses: [NEW] })
    check('MCP verify_stock_tokens: no verdict, saying newly_listed', mv.isError === true && /newly_listed/.test(mv.content[0].text), JSON.stringify(mv).slice(0, 300))
    const tl = await s.get('/tokenlist.json')
    const addrs = (tl.json?.tokens || []).map((t) => String(t.address).toLowerCase())
    check('/tokenlist.json leaves it out', addrs.includes(OLD1) && !addrs.includes(NEW))
    // Every other surface that names listed tokens, with the hold ON (outside review 12.12: stocks-web.test runs them with
    // it off): none names NEW as listed. A surface may name it only as held (no verdict). /api/archive/at is left out: it
    // answers what the archive held on a past day, not a verdict now.
    for (const p of ['/', '/api/overview', '/api/overview?chain=base', '/api/matrix', '/history', '/api/list/', '/token/NEW', `/badge.svg?chain=base&address=${NEW}`]) {
      const r = await s.get(p)
      const body = r.text || ''
      const named = body.toLowerCase().includes(NEW)
      const asHeld = /newly_listed|no verdict|held/i.test(body)
      check(`hold ON, ${p}: never names the new listing as listed (absent, or held with no verdict)`, !/ISSUER-LISTED[^<]{0,80}NEWc|"listed":true[^}]{0,200}NEW/.test(body) && (!named || asHeld) && !(r.status === 200 && /badge/.test(p) && /listed/i.test(body) && !/no verdict|unavailable|cannot/i.test(body)), `${r.status} ${body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`)
    }
    // Search by its exact symbol (main's answer codes, 14.12): held, so no verdict, never "not listed" (15.12).
    const fd = await s.get('/api/find?chain=base&q=NEWc')
    check('search by its exact symbol: no match, named held, cannot_tell (never not_listed)', fd.status === 200 && !(fd.json.matches || []).some((m) => m.address === NEW) && (fd.json.held || []).some((h) => h.address === NEW && h.reason === 'newly_listed') && fd.json.code === 'cannot_tell' && fd.json.coverage_verdict === 'none', JSON.stringify([fd.json.code, fd.json.coverage_verdict, fd.json.held]))
    const st = await s.status()
    check('/api/status: held_new counts it, no conflict, first seen from the archive (Base) and the first read (Robinhood)', st.base.held_new === 1 && st.base.held_conflicts === 0 && st.base.listing_hold.first_seen_from === 'archive' && st.robinhood.listing_hold.first_seen_from === 'first_read', JSON.stringify([st.base.held_new, st.base.held_conflicts, st.base.listing_hold, st.robinhood.listing_hold]))
    check('...and a listing in its window raises no alert', evaluate({ status: st.raw.chains || st.raw, runs: {}, now: NOW }).filter((c) => c.bad && /^list-.*:base$/.test(c.key)).length === 0)
    check('the chain was asked about the new one and the unvouched baseline only (old archived ones predate CHAIN_CHECK_FROM)', [...checked].sort().join() === [`base:${NEW}`, `robinhood:${R1}`].sort().join(), checked.join())
    check('...about the creation the factory mirror recorded for it', creations.find((c) => c?.address === NEW)?.marker === 'from-the-mirror', JSON.stringify(creations))

    // Past the window, the chain not confirming: still no verdict, now chain_unconfirmed, and an alert.
    clock.t = NOW + 6 * H + 60e3
    await s.again()
    const un = await v(NEW)
    check('past the window, unconfirmed on chain: 503 chain_unconfirmed', un.status === 503 && un.json.reason === 'chain_unconfirmed', JSON.stringify(un.json))
    // The on-chain check said "nodes down", free text: no answer carries it (coordinator, 11.12).
    const unText = JSON.stringify(un.json) + JSON.stringify((await s.status()).raw)
    check('free text from the check never reaches an answer or the status', !/nodes down/.test(unText), unText.slice(0, 300))
    const st2 = await s.status()
    const al = evaluate({ status: st2.raw.chains || st2.raw, runs: {}, now: clock.t }).filter((c) => c.bad).map((c) => c.key)
    check('...counted in held_unconfirmed, and list-unconfirmed alerts', st2.base.held_unconfirmed === 1 && al.includes('list-unconfirmed:base') && !al.includes('list-conflict:base'), JSON.stringify([st2.base.held_unconfirmed, al]))
    // Two operators confirm it: listed.
    chainSays = 'confirmed'
    clock.t += 11 * 60e3
    await s.again()
    const okNow = await v(NEW)
    check('confirmed by two operators after the window: listed, and buyable', okNow.status === 200 && okNow.json.listed === true, JSON.stringify(okNow.json))
    const rhNow = await v(R1, 'robinhood')
    check('...and the unvouched baseline, confirmed and created on chain long ago: listed', rhNow.status === 200 && rhNow.json.listed === true, JSON.stringify(rhNow.json))
    const st3 = await s.status()
    check('...the status counts the confirmation, and the alert clears', st3.base.listing_hold.chain_check.confirmed === 1 && st3.base.held_unconfirmed === 0)
  } finally { await s.app.stop() }
}

console.log('a burst waits its longer hold, then the chain check, with nobody releasing it')
{
  chainSays = 'failed'
  const clock = { t: NOW }
  const r = roots('burst')
  const dir = path.join(tmp, 'burst-state')
  coinbase = [OLD1, OLD2]
  const s = await serve(r, clock, { dir })
  const many = Array.from({ length: LIST_GROWTH_MAX.coinbase + 1 }, (_, i) => B(0x100 + i))
  const T0 = NOW + 5 * 60e3
  try {
    coinbase = [OLD1, OLD2, ...many]
    clock.t = T0
    await s.again()
    const x = await s.get(`/verify?chain=base&address=${many[0]}`)
    check('more new addresses in one read than the cap: each is listing_burst, with when its hold ends', x.status === 503 && x.json.reason === 'listing_burst' && x.json.hold_until === iso(T0 + BURST_HOLD_H * H), JSON.stringify(x.json))
    const st = await s.status()
    const al = evaluate({ status: st.raw.chains || st.raw, runs: {}, now: clock.t }).filter((c) => c.bad)
    const burstAlert = al.find((c) => c.key === 'list-burst:base')
    check('...counted, and list-burst says so as information only: nothing to run, the lowest level', st.base.held_bursts === many.length && burstAlert && /information only/.test(burstAlert.text) && !/listing-release|sudo/.test(burstAlert.text) && levelOf('list-burst:base') === 'low', JSON.stringify([st.base.held_bursts, burstAlert, levelOf('list-burst:base')]))
    // Past the 6-hour window: still held, the burst's hold is longer (held even when confirmed: the rule's own test).
    clock.t = T0 + 7 * H
    await s.again()
    check('past the ordinary window: still listing_burst', (await s.get(`/verify?chain=base&address=${many[0]}`)).json.reason === 'listing_burst')
  } finally { await s.app.stop() }

  // A restart: the archive does not have the burst (the recorder has not run), the kept file does.
  const s2 = await serve(r, { t: T0 + 10 * H }, { dir })
  try {
    const a = await s2.get(`/verify?chain=base&address=${many[1]}`)
    check('after a restart the burst is still held, its hold from when it came', a.json.reason === 'listing_burst' && a.json.hold_until === iso(T0 + BURST_HOLD_H * H), JSON.stringify(a.json))
  } finally { await s2.app.stop() }

  // Past the long hold: the chain check alone decides, by itself.
  chainSays = 'failed'
  const clock3 = { t: T0 + (BURST_HOLD_H + 1) * H }
  const s3 = await serve(r, clock3, { dir })
  try {
    const a = await s3.get(`/verify?chain=base&address=${many[0]}`)
    check('past the long hold, not confirmed on chain: chain_unconfirmed, never listed', a.status === 503 && a.json.reason === 'chain_unconfirmed', JSON.stringify(a.json))
    chainSays = 'confirmed'
    clock3.t += 11 * 60e3
    await s3.again()
    const b = await s3.get(`/verify?chain=base&address=${many[0]}`)
    check('...confirmed by two operators: listed, with no hand in it', b.status === 200 && b.json.listed === true, JSON.stringify(b.json))
  } finally { await s3.app.stop() }

  // A restart with no kept file, the burst in the archive: held from the archive alone.
  const r4 = roots('burst-archive', { extraRows: [[NOW - 2 * H, [OLD1, OLD2, ...many]]] })
  const s4 = await serve(r4, { t: NOW + 10 * H })
  try {
    const a = await s4.get(`/verify?chain=base&address=${many[2]}`)
    check('a burst the archive recorded is held after a restart, with no state kept by the site', a.json.reason === 'listing_burst', JSON.stringify(a.json))
  } finally { await s4.app.stop() }
  coinbase = [OLD1, OLD2, NEW]
}

console.log('the window ends between two reads of the list')
{
  chainSays = 'confirmed'
  const clock = { t: NOW - 6 * H + 10 * 60e3 }
  const s = await serve(roots('between'), clock)
  try {
    // NEW is new at this first read, so its window runs from now. The list is read again five minutes before it ends.
    const t0 = clock.t
    clock.t = t0 + 6 * H - 5 * 60e3
    await s.again()
    clock.t = t0 + 6 * H - 30e3
    const before = await s.get(`/verify?chain=base&address=${NEW}`)
    clock.t = t0 + 6 * H + 30e3
    const after = await s.get(`/verify?chain=base&address=${NEW}`)
    check('the answer moves when the window ends, with no new read of the list', before.json?.reason === 'newly_listed' && after.status === 200 && after.json.listed === true, JSON.stringify([before.json?.reason, after.status, after.json?.reason]))
  } finally { await s.app.stop() }
}

console.log('an archive that cannot be read holds, and is read again')
{
  chainSays = 'confirmed'
  const r = roots('unreadable')
  // The history directory is a file for now: the archive read throws.
  const hist = path.join(r.base, 'stock-peg', 'history'), aside = hist + '.aside'
  fs.renameSync(hist, aside)
  fs.writeFileSync(hist, 'not a directory')
  const clock = { t: NOW }
  const s = await serve(r, clock)
  try {
    const x = await s.get(`/verify?chain=base&address=${OLD1}`)
    check('the archive unreadable: even an old listing gets no verdict, never "listed" with no hold', x.status === 503 && x.json.reason === 'newly_listed', JSON.stringify([x.status, x.json?.reason]))
    fs.rmSync(hist)
    fs.renameSync(aside, hist)
    clock.t += 61e3
    await s.again()
    const y = await s.get(`/verify?chain=base&address=${OLD1}`), z = await s.get(`/verify?chain=base&address=${NEW}`)
    check('...a minute later the archive is read again: the old listing is listed, the new one held from its first read', y.status === 200 && y.json.listed === true && z.json.reason === 'newly_listed', JSON.stringify([y.status, z.json?.reason]))
  } finally { await s.app.stop() }
}

console.log('a removed address added back is new again (review 11.12)')
{
  chainSays = 'failed'
  const clock = { t: NOW }
  coinbase = [OLD1, OLD2, NEW]
  const s = await serve(roots('relist'), clock)
  try {
    check('an old archived address: listed', (await s.get(`/verify?chain=base&address=${OLD2}`)).json.listed === true)
    coinbase = [OLD1, NEW]
    clock.t += 60e3
    await s.again()
    coinbase = [OLD1, OLD2, NEW]
    clock.t += 60e3
    checked.length = 0
    await s.again()
    const back = await s.get(`/verify?chain=base&address=${OLD2}`)
    check('removed, then added back: a new hold from the re-add, never answered listed on its old time', back.status === 503 && back.json.reason === 'newly_listed' && back.json.listed_since === iso(clock.t), JSON.stringify(back.json))
    check('...and, being Coinbase, it is checked on chain again', checked.includes(`base:${OLD2}`), checked.join())
    clock.t += 6 * H + 60e3
    await s.again()
    check('past the window, unconfirmed on chain: still no verdict', (await s.get(`/verify?chain=base&address=${OLD2}`)).json.reason === 'chain_unconfirmed')
  } finally { await s.app.stop() }
  // A confirmation kept on disk, then the archive shows the address removed and added back: asked again after a restart.
  {
    chainSays = 'confirmed'
    const r3 = roots('relist-kept')
    const dir3 = path.join(tmp, 'relist-kept-state')
    coinbase = [OLD1, OLD2, NEW]
    const a = await serve(r3, { t: NOW }, { dir: dir3 })
    await a.app.stop()
    const reg = path.join(r3.base, 'stock-peg', 'history', 'registry-2026-12-09.jsonl')
    const row = (at, addrs) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, issuer: 'coinbase', fetched_at: iso(at), hash: 'sha256:' + 'b'.repeat(64), prev_hash: null, records: addrs.length, added: [], removed: [], changed: [], body: addrs.map((address) => ({ address })) })
    fs.appendFileSync(reg, row(NOW + 6 * H, [OLD1, OLD2]) + '\n' + row(NOW + 6.5 * H, [OLD1, OLD2, NEW]) + '\n')
    checked.length = 0
    const clock = { t: NOW + 13 * H }
    const b = await serve(r3, clock, { dir: dir3 })
    try {
      const x = await b.get(`/verify?chain=base&address=${NEW}`)
      check('a confirmation kept from before a re-listing is not reused: asked again, then listed', checked.includes(`base:${NEW}`) && x.status === 200 && x.json.listed === true, JSON.stringify([checked, x.status, x.json?.reason]))
    } finally { await b.app.stop() }
  }
  // The same seen in the archive alone, after a restart: a list without it, then one with it again, today.
  const r2 = roots('relist-archive', { extraRows: [[NOW - 2 * H, [OLD1]], [NOW - H, [OLD1, OLD2]]] })
  const s2 = await serve(r2, { t: NOW })
  try {
    const x = await s2.get(`/verify?chain=base&address=${OLD2}`)
    check('the archive shows it removed and added back an hour ago: held from the re-add after a restart', x.status === 503 && x.json.reason === 'newly_listed' && x.json.listed_since === iso(NOW - H), JSON.stringify(x.json))
  } finally { await s2.app.stop() }
  coinbase = [OLD1, OLD2, NEW]
}

console.log('the hold keeps only our own codes from a check (coordinator, 11.12)')
{
  const hold = createListingHold({ roots: { base: path.join(tmp, 'codes-no-history') }, primary: { base: 'coinbase' }, now: () => NOW, dir: null,
    checker: async () => ({ status: 'mismatch', at: iso(NOW), operators: ['one.com'], block: 1, why: '<img src=x onerror=1> TSLA xStock', node_errors: [{ operator: 'two.com', code: 'free <b>text</b>' }] }),
    creationOf: () => ({ address: NEW }) })
  hold.observe('base', 'coinbase', [{ address: OLD1 }])
  hold.observe('base', 'coinbase', [{ address: OLD1 }, { address: NEW }])
  hold.want('base', 'coinbase', [NEW])
  await hold.settled()
  const h = hold.holdFor('base', 'coinbase', NEW)
  const said = JSON.stringify(h)
  check('a why outside our codes becomes check_error, a node error code outside ours node_error; no free text kept', h?.reason === 'chain_unconfirmed' && h.evidence.chain_check.why === 'check_error' && h.evidence.chain_check.node_errors[0].code === 'node_error' && !/img|onerror|TSLA|xStock|<b>/.test(said), said)
}

console.log('a failed check says which node said what, in our codes only (post-deploy, 15.12)')
{
  const said = []
  const hold = createListingHold({ roots: { base: path.join(tmp, 'codes-failed') }, primary: { base: 'coinbase' }, now: () => NOW, dir: null, log: (m) => said.push(m),
    checker: async () => ({ status: 'failed', at: iso(NOW), operators: [], block: null, why: 'not_two_operators', node_errors: [{ operator: 'publicnode.com', code: 'http_error' }, { operator: 'https://key.example/abc', code: 'rpc_error' }, { operator: 'pokt.network', code: '429 <b>slow down</b>' }] }),
    creationOf: () => ({ address: NEW }) })
  hold.observe('base', 'coinbase', [{ address: OLD1 }])
  hold.observe('base', 'coinbase', [{ address: OLD1 }, { address: NEW }])
  hold.want('base', 'coinbase', [NEW])
  await hold.settled()
  const line = said.find((m) => /chain check failed/.test(m)) || ''
  const st = hold.status('base', 'coinbase').chain_check
  const all = line + JSON.stringify(st)
  check('the log line names each node\'s code by operator', /not_two_operators \(publicnode\.com: http_error, unnamed: rpc_error, pokt\.network: node_error\)/.test(line), line)
  check('/api/status counts the failures by why and by node code', st.failed_why?.not_two_operators === 1 && st.node_errors?.['publicnode.com: http_error'] === 1 && st.node_errors?.['pokt.network: node_error'] === 1, JSON.stringify(st))
  check('...and neither carries a URL, a key or a node\'s text', !/https?:|key\.example|abc|429|<b>|slow/.test(all), all)
}

console.log('first seen survives a restart')
{
  chainSays = 'confirmed'
  const r = roots('restart')
  const dir = path.join(tmp, 'restart-state')
  const s = await serve(r, { t: NOW }, { dir })
  await s.app.stop()
  const s2 = await serve(r, { t: NOW + 3 * H }, { dir })
  try {
    const x = await s2.get(`/verify?chain=base&address=${NEW}`)
    check('three hours later, after a restart: still held, its window from the first read, not the restart', x.json.reason === 'newly_listed' && x.json.listed_since === iso(NOW) && x.json.hold_until === iso(NOW + 6 * H), JSON.stringify(x.json))
  } finally { await s2.app.stop() }
}

console.log('restart keeps co-issuer first-seen (post-deploy, 15.12)')
{
  // A co-issuer list has no archive: its first-seen is the hold's own file in <dir>. A restart reads it, so an address
  // seen before the restart is not new again, and one still in its window keeps the window it had.
  const dir = path.join(tmp, 'co-restart-state')
  ondo = [O1]
  const s = await serve(roots('co-restart'), { t: NOW }, { dir })
  const first = await s.get(`/verify?chain=robinhood&address=${O1}`)
  await s.app.stop()
  check('the first read with nothing kept: held its window from that read', first.json?.reason === 'newly_listed' && first.json.hold_until === iso(NOW + 6 * H), JSON.stringify(first.json).slice(0, 200))
  check('...and its first-seen is kept on disk', fs.existsSync(path.join(dir, 'first-seen-robinhood-ondo.json')))
  const s2 = await serve(roots('co-restart'), { t: NOW + 3 * H }, { dir })
  try {
    const x = await s2.get(`/verify?chain=robinhood&address=${O1}`)
    check('three hours later, after a restart: the same window, not a new one from the restart', x.json?.reason === 'newly_listed' && x.json.listed_since === iso(NOW) && x.json.hold_until === iso(NOW + 6 * H), JSON.stringify(x.json).slice(0, 300))
  } finally { await s2.app.stop() }
  const s3 = await serve(roots('co-restart'), { t: NOW + 7 * H }, { dir })
  try {
    const x = await s3.get(`/verify?chain=robinhood&address=${O1}`)
    check('past the window, after another restart: listed by Ondo at once, never held again', x.status === 200 && x.json.listed === true && x.json.issuer === 'ondo', JSON.stringify(x.json).slice(0, 300))
  } finally { await s3.app.stop() }
  // Control: the same restart with no kept state holds it again, so the file is what carries it.
  const s4 = await serve(roots('co-restart-nostate'), { t: NOW + 7 * H }, { dir: null })
  try {
    const x = await s4.get(`/verify?chain=robinhood&address=${O1}`)
    check('control: with nothing kept, a restart holds it again from that read', x.json?.reason === 'newly_listed' && x.json.hold_until === iso(NOW + 13 * H), JSON.stringify(x.json).slice(0, 200))
  } finally { await s4.app.stop() }
}

console.log('a co-issuer\'s new listing waits too')
{
  const clock = { t: NOW }
  ondo = [O1]
  const s = await serve(roots('co'), clock)
  try {
    const o1 = await s.get(`/verify?chain=robinhood&address=${O1}`)
    check('Ondo\'s first list, with nothing kept before it, gives no age: held its window from now (review 11.12)', o1.status === 503 && o1.json.reason === 'newly_listed' && o1.json.hold_until === iso(NOW + 6 * H), JSON.stringify(o1.json).slice(0, 300))
    clock.t += 6 * H + 1000
    await s.again()
    const o1b = await s.get(`/verify?chain=robinhood&address=${O1}`)
    check('...and after it: listed by Ondo', o1b.status === 200 && o1b.json.listed === true && o1b.json.issuer === 'ondo', JSON.stringify(o1b.json).slice(0, 200))
    ondo = [O1, O2]
    clock.t += 5000
    await s.again()
    const o2 = await s.get(`/verify?chain=robinhood&address=${O2}`), p2 = await s.get(`/api/passport?chain=robinhood&address=${O2}`)
    check('a new Ondo address: 503 newly_listed, naming who lists it', o2.status === 503 && o2.json.reason === 'newly_listed' && o2.json.listed_by === 'ondo' && o2.json.hold_until === iso(clock.t + 6 * H), JSON.stringify(o2.json))
    check('...and its passport too', p2.status === 503 && p2.json.reason === 'newly_listed', JSON.stringify(p2.json))
    const imp = await s.get('/api/impostors?chain=robinhood')
    check('...and no look-alike list names it while it waits', !JSON.stringify(imp.json).includes(O2))
    // CO-ISSUER HOLD BYPASS (15.12): /verify and the passport held it, while search, the ticker page and the sitemap
    // read the co-issuer's fresh list and named it listed. O2 is Ondo's O1on (ticker O1).
    for (const [where, url] of [['on its chain', '/api/find?chain=robinhood&q=O1on'], ['across chains', '/api/find?q=O1on']]) {
      const f = await s.get(url)
      const cm = f.json?.co_issuer_matches || []
      check(`search ${where}: a co-issuer's new listing is no match while it waits`, f.status === 200 && !cm.some((m) => m.address === O2), JSON.stringify(f.json).slice(0, 400))
      check(`...it is named held, with its reason and who lists it`, (f.json?.held || []).some((h) => h.address === O2 && h.reason === 'newly_listed' && h.listed_by === 'ondo'), JSON.stringify(f.json?.held))
      check(`...and the search gives no verdict: cannot_tell, never issuer_listed and never not_listed`, f.json?.code === 'cannot_tell' && f.json?.coverage_verdict === 'none', JSON.stringify([f.json?.code, f.json?.coverage_verdict, f.json?.coverage_note]))
    }
    const mf = await s.mcp('find_stock_token', { chain: 'robinhood', query: 'O1on' })
    const ms = JSON.stringify(mf)
    check('MCP find_stock_token: the same, no co-issuer match and no listed code', !/"co_issuer_matches":\[[^\]]*0xd2d2/.test(ms) && !/issuer_listed/.test(ms) && /cannot_tell/.test(ms), ms.slice(0, 400))
    const page = await s.get('/token/O1')
    check('the ticker page names it held, never listed', page.status === 200 && page.text.includes(O2) && /waits out its hold/.test(page.text) && !/is Ondo&#39;s|is Ondo's/.test(page.text), page.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300))
    const map = await s.get('/sitemap.xml')
    check('the sitemap has no page for a share only a held co-issuer listing names', map.status === 200 && /\/token\/O0\b/.test(map.text) && !/\/token\/O1\b/.test(map.text), (map.text.match(/token\/[^<]*/g) || []).join(' '))
    clock.t += 6 * H + 1000
    await s.again()
    const f2 = await s.get('/api/find?chain=robinhood&q=O1on')
    check('control: past its window the search finds it listed by Ondo', (f2.json?.co_issuer_matches || []).some((m) => m.address === O2 && m.issuer === 'ondo') && !(f2.json?.held || []).some((h) => h.address === O2), JSON.stringify(f2.json).slice(0, 300))
    const page2 = await s.get('/token/O1')
    check('control: ...and the ticker page names it listed', page2.status === 200 && page2.text.includes(O2) && !/waits out its hold/.test(page2.text))
  } finally { await s.app.stop() }
  ondo = [O1]
}

console.log('the fail-closed cases, with the hold on (review 11.12)')
{
  const saved = chainSays
  chainSays = 'failed'
  // Nothing ever on any surface says listed or ALLOW for a held address, nor for any address of a list that cannot vouch.
  const never = async (s, a, tag) => {
    const v = await s.get(`/verify?chain=base&address=${a}`)
    const p = await s.get(`/api/passport?chain=base&address=${a}`)
    const c = JSON.stringify(await s.mcp('check_before_buy', { chain: 'base', token: a, usd: 25 }, { 'x-real-ip': '198.51.100.' + (70 + Math.floor(Math.random() * 100)) }))
    const tl = await s.get('/tokenlist.json')
    const inList = (tl.json?.tokens || []).some((t) => String(t.address).toLowerCase() === a)
    check(`${tag}: verify and the passport are 503 with no verdict, check_before_buy never ALLOW, the token list leaves it out`, v.status === 503 && !('listed' in (v.json || {})) && p.status === 503 && !('in_registry' in (p.json || {})) && !/"decision":"allow"/.test(c) && !inList, JSON.stringify([v.status, v.json?.reason, p.status, inList, c.slice(0, 160)]))
  }
  // 1. The issuer cannot be read from the start: no registry is loaded.
  coinbaseDown = true
  {
    const clock = { t: NOW }
    const s = await serve(roots('fc-never'), clock)
    try {
      await never(s, NEW, 'registry never loaded, a new address')
      await never(s, OLD1, 'registry never loaded, an old address')
    } finally { await s.app.stop() }
  }
  coinbaseDown = false
  // 2. Loaded, then the issuer stops answering; 3. it answers an empty list; 4. it answers a list cut by more than half.
  {
    const clock = { t: NOW }
    const s = await serve(roots('fc-later'), clock)
    try {
      check('loaded: the old address listed, the new one held', (await s.get(`/verify?chain=base&address=${OLD1}`)).json.listed === true && (await s.get(`/verify?chain=base&address=${NEW}`)).json.reason === 'newly_listed')
      coinbase = []
      clock.t += 60e3; await s.again()
      const e1 = await s.get(`/verify?chain=base&address=${NEW}`)
      check('an empty list is refused: the new address stays held from its first sight, not re-stamped', e1.status === 503 && e1.json.reason === 'newly_listed' && e1.json.listed_since === iso(NOW), JSON.stringify(e1.json))
      coinbase = [NEW]
      clock.t += 60e3; await s.again()
      check('a list cut by more than half is refused the same way', (await s.get(`/verify?chain=base&address=${NEW}`)).json.listed_since === iso(NOW))
      coinbaseDown = true
      clock.t = NOW + 16 * 60e3; await s.again()
      await never(s, NEW, 'issuer unreachable past 15 minutes, a new address')
      await never(s, OLD1, 'issuer unreachable past 15 minutes, an old address')
      coinbaseDown = false; coinbase = [OLD1, OLD2, NEW]
      clock.t += 60e3; await s.again()
      const o = await s.get(`/verify?chain=base&address=${OLD1}`), n = await s.get(`/verify?chain=base&address=${NEW}`)
      check('the issuer back: the old address listed (the refused reads were no removal), the new one still held from its first sight', o.json.listed === true && n.json.reason === 'newly_listed' && n.json.listed_since === iso(NOW), JSON.stringify([o.json.listed, n.json]))
    } finally { coinbaseDown = false; coinbase = [OLD1, OLD2, NEW]; await s.app.stop() }
  }
  chainSays = saved
}

console.log('the denylist: disputes and decisions')
{
  const clock = { t: NOW }
  const r = roots('deny')
  // A look-alike flag on NEW, an address the issuer lists but the hold still holds (outside review, 15.12): a held
  // listing is the issuer's, so its flag must never be published while it waits.
  const impFile = path.join(r.base, 'stock-peg', 'impostors.json')
  const impJ = JSON.parse(fs.readFileSync(impFile, 'utf8'))
  impJ.items.push({ address: NEW, symbol: 'OLDc', name: 'Old', kind: 'registry_symbol', ticker: 'OLD', registry_symbol: 'OLDc', registry_address: OLD1, first_seen_at: iso(NOW - 2 * H) })
  fs.writeFileSync(impFile, JSON.stringify(impJ))
  // The release's decisions log, here a file of its own: maintainers append to it by pull request.
  const decisionsFile = path.join(tmp, 'deny-repo', 'denylist', 'decisions.jsonl')
  fs.mkdirSync(path.dirname(decisionsFile), { recursive: true })
  fs.writeFileSync(decisionsFile, '')
  const add = (o) => fs.appendFileSync(decisionsFile, JSON.stringify(decisionRow(o)) + '\n')
  const s = await serve(r, clock, { decisionsFile })
  try {
    const d = (await s.get('/denylist.json')).json
    const e1 = (d.entries || []).find((e) => e.address === IMP1)
    check('every row carries a dispute link with its chain and address in the subject', d.entries?.length === 2 && d.entries.every((e) => typeof e.dispute === 'string' && e.dispute.startsWith('mailto:') && decodeURIComponent(e.dispute).includes(`Dispute denylist ${e.chain} ${e.address}`)), JSON.stringify(e1))
    check('...and the file says who curates, and where the decisions are', /automatic rules/.test(d.curation) && d.decisions.endsWith('/api/denylist/decisions'))
    const nv = await s.get(`/verify?chain=base&address=${NEW}`)
    const impNow = (await s.get('/api/impostors?chain=base')).json
    check('a flag on an issuer-listed address still in its hold is never published: not in /denylist.json, not in /api/impostors', nv.status === 503 && nv.json.reason === 'newly_listed' && !d.entries.some((e) => e.address === NEW) && !JSON.stringify(impNow).includes(NEW), JSON.stringify(d.entries.map((e) => e.address)))
    // The flag as /api/impostors publishes it: what a removal is decided on.
    const flagOf = (a) => { const i = (impNow.chains?.base?.items || []).find((x) => x.address === a) || {}; return { kind: i.kind, symbol: i.symbol, name: i.name } }
    check('(the fixture: the flag of IMP1 is published, with its kind, symbol and name)', flagOf(IMP1).kind === 'registry_symbol' && flagOf(IMP1).symbol != null, JSON.stringify(impNow).slice(0, 300))
    add({ chain: 'base', address: IMP1, decision: 'remove', reason: 'the creator showed it is a test token, renamed since', at: NOW - 60e3, ...flagOf(IMP1) })
    add({ chain: 'base', address: IMP2, decision: 'keep', reason: 'the name still copies the issuer\'s token', at: NOW - 30e3 })
    // A decision for the other chain does not touch this one's rows.
    add({ chain: 'robinhood', address: IMP2, decision: 'remove', reason: 'another chain', at: NOW - 20e3, ...flagOf(IMP2) })
    await s.again()
    const d2 = (await s.get('/denylist.json')).json
    check('a removed row leaves the denylist; a kept one stays and says when and why', !d2.entries.some((e) => e.address === IMP1) && d2.entries.find((e) => e.address === IMP2)?.dispute_decision?.decision === 'keep' && d2.entries.find((e) => e.address === IMP2).dispute_decision.decided_at === iso(NOW - 30e3), JSON.stringify(d2.entries))
    const v1 = await s.get(`/verify?chain=base&address=${IMP1}`), v2 = await s.get(`/verify?chain=base&address=${IMP2}`)
    check('...and the impostor answers: verify no longer calls the removed one a look-alike', v1.status === 200 && v1.json.impostor === null && v2.json.impostor !== null, JSON.stringify([v1.json.impostor, v2.json.impostor]))
    // A removal takes the look-alike flag away, never the rest: the address is still not on the issuer's list.
    const cbbRemoved = JSON.stringify(await s.mcp('check_before_buy', { chain: 'base', token: IMP1, usd: 25 }, { 'x-real-ip': '198.51.100.71' }))
    const simRemoved = await s.get(`/api/simulate?chain=base&token=${IMP1}&usd=25`, { 'x-real-ip': '198.51.100.72' })
    check('...and a removed flag is still not listed: verify listed false, check_before_buy never allow, simulate_buy no quote', v1.json.listed === false && !/"decision":"allow"/.test(cbbRemoved) && /"decision":"deny"/.test(cbbRemoved) && !(simRemoved.json && simRemoved.json.verdict && simRemoved.json.verdict.listed === true), cbbRemoved.slice(0, 300))
    const imp = (await s.get('/api/impostors?chain=base')).json
    const p1 = await s.get(`/api/passport?chain=base&address=${IMP1}`)
    check('...nor /api/impostors, nor the passport', !JSON.stringify(imp).includes(IMP1) && p1.json.impostor_listing === null, JSON.stringify(p1.json.impostor_listing))
    const p2 = await s.get(`/api/passport?chain=base&address=${IMP2}`)
    check('the case archive withholds the removed one\'s open case, and keeps the kept one open', p1.json.case?.status === 'removed_on_dispute' && /removed on review/.test(p1.json.case?.withheld_note || '') && p2.json.case?.status === 'open', JSON.stringify([p1.json.case?.status, p2.json.case?.status]))
    const log = await s.get('/api/denylist/decisions')
    check('the decisions log is public, newest first, with dates and reasons', log.status === 200 && log.json.entries.filter((e) => e.chain === 'base').length === 2 && log.json.entries.find((e) => e.chain === 'base').address === IMP2 && log.json.entries.filter((e) => e.chain === 'base')[1].decision === 'remove' && /test token/.test(log.json.entries.filter((e) => e.chain === 'base')[1].reason), JSON.stringify(log.json))
    // A removal is bound to the flag it was decided on (outside review, 15.12): the same address flagged with other words
    // (renamed back to the issuer's name) is a new flag, published again, with nobody deciding anything.
    const impJ2 = JSON.parse(fs.readFileSync(impFile, 'utf8'))
    impJ2.items.find((i) => i.address === IMP1).name = 'Old Corporation'
    fs.writeFileSync(impFile, JSON.stringify(impJ2))
    await s.again()
    check('removed, then flagged with other words: published again (the removal was about the old flag)', (await s.get('/denylist.json')).json.entries.some((e) => e.address === IMP1) && (await s.get(`/verify?chain=base&address=${IMP1}`)).json.impostor !== null)
    impJ2.items.find((i) => i.address === IMP1).name = 'Old'
    fs.writeFileSync(impFile, JSON.stringify(impJ2))
    await s.again()
    check('...control: the flag back to the words it was decided on: removed again', !(await s.get('/denylist.json')).json.entries.some((e) => e.address === IMP1))
    // A later decision wins: a later pull request restores the removed row. Order in the file decides, never the date.
    add({ chain: 'base', address: IMP1, decision: 'keep', reason: 'renamed back to the issuer\'s name', at: NOW - 90e3 })
    await s.again()
    check('the last decision in the file is the one in force, whatever its date', (await s.get('/denylist.json')).json.entries.some((e) => e.address === IMP1))
    // A line that does not check stops the read (outside review, 15.12): this process keeps its last good copy.
    fs.appendFileSync(decisionsFile, JSON.stringify({ chain: 'base', address: IMP2, decision: 'keep', decided_at: iso(NOW), reason: 'x'.repeat(301) }) + '\n')
    await s.again()
    const dBad = await s.get('/denylist.json')
    check('a bad decisions line: the last good copy stays in force (IMP1 kept, never an empty log)', dBad.status === 200 && dBad.json.entries.some((e) => e.address === IMP1) && dBad.json.entries.find((e) => e.address === IMP2)?.dispute_decision?.decision === 'keep', JSON.stringify(dBad.json).slice(0, 200))
    const log2 = (await s.get('/api/denylist/decisions')).json
    check('...and the public log keeps every decision, the overturned one too', log2.entries.filter((e) => e.chain === 'base').length === 3 && log2.entries.filter((e) => e.chain === 'base' && e.address === IMP1).map((e) => e.decision).join() === 'keep,remove', JSON.stringify(log2.entries.map((e) => [e.address, e.decision])))
  } finally { await s.app.stop() }
  // A process that never read the log well: no look-alike claimed, /denylist.json and the log 503 (never an empty log).
  const s2 = await serve(r, { t: NOW }, { decisionsFile })
  try {
    const dn = await s2.get('/denylist.json'), lg = await s2.get('/api/denylist/decisions'), vi = await s2.get(`/verify?chain=base&address=${IMP2}`)
    check('a decisions log with a bad line at start: /denylist.json 503, the log 503, no look-alike claimed', dn.status === 503 && lg.status === 503 && vi.json?.impostor == null, JSON.stringify([dn.status, lg.status, vi.json?.impostor]))
    check('...the /denylist.json 503 says it is the decisions log, and is never stored', /decisions log could not be read/.test(dn.json?.error) && dn.headers.get('cache-control') === 'no-store' && lg.headers.get('cache-control') === 'no-store', JSON.stringify([dn.json, dn.headers.get('cache-control'), lg.headers.get('cache-control')]))
  } finally { await s2.app.stop() }
  fs.writeFileSync(decisionsFile, fs.readFileSync(decisionsFile, 'utf8').split('\n').filter((l) => l && !/x{301}/.test(l)).join('\n') + '\n')
  // The log is anchored daily, as a snapshot of the release's file; a torn last line stops the run.
  const repoRoot = path.join(tmp, 'deny-repo')
  const files = dayFiles({ base: r.base, robinhood: r.robinhood }, '2026-12-12', { settleMs: 0, repoRoot })
  check('the anchor manifest includes the decisions log', REPO_SNAPSHOTS.includes('denylist/decisions.jsonl') && files.some((f) => f.source === 'repo' && f.file === 'denylist/decisions.jsonl' && f.kind === 'snapshot' && f.bytes === fs.statSync(decisionsFile).size))
  // A whole JSON object with no newline yet: the line may still be being written, so it is not anchored either.
  fs.appendFileSync(decisionsFile, '{"address":"0x1"}')
  let torn = null
  try { dayFiles({ base: r.base, robinhood: r.robinhood }, '2026-12-12', { settleMs: 0, repoRoot }) } catch (e) { torn = e }
  check('...and a half-written line stops the anchor run instead of anchoring it', torn instanceof NotSettled)
}

console.log('the decisions tool refuses what would not read back, and the release\'s log reads whole')
{
  const bad = (o) => { try { decisionRow({ chain: 'base', address: IMP1, decision: 'remove', reason: 'x', at: NOW, ...o }); return false } catch (_) { return true } }
  check('a decision that is neither remove nor keep, with no chain, or with no reason: refused', bad({ decision: 'delete', kind: 'registry_symbol' }) && bad({ chain: undefined, kind: 'registry_symbol' }) && bad({ chain: 'ethereum', kind: 'registry_symbol' }) && bad({ reason: ' ', kind: 'registry_symbol' }))
  check('...and a removal that does not name the flag it is decided on', bad({}) && !bad({ kind: 'registry_symbol', symbol: 'OLDc', name: 'Old' }))
  const dline = (o) => JSON.stringify({ chain: 'base', address: IMP1, decision: 'keep', decided_at: iso(NOW), reason: 'r', ...o })
  const throwsOn = (t) => { try { decisionsOf(t, 'base'); return false } catch (_) { return true } }
  check('decisionsOf: a line that does not check, or is not JSON, throws (never skipped); a date that is not ISO UTC does not check', throwsOn(dline({ reason: 'x'.repeat(301) })) && throwsOn('{"torn') && throwsOn(dline({ decided_at: 'Dec 2 2025' })) && throwsOn(dline({ decision: 'remove' })) && !throwsOn(dline({}) + '\n'))
  const order = decisionsOf([dline({ decision: 'remove', flag: flagKeyOf({ kind: 'k' }), decided_at: '2026-12-02T00:00:00Z' }), dline({ decided_at: '2025-12-02T00:00:00Z' })].join('\n'), 'base')
  check('...the last line in the file is in force, whatever its date', order.get(IMP1).decision === 'keep')
  const rm = decisionsOf(dline({ decision: 'remove', flag: flagKeyOf({ kind: 'registry_symbol', symbol: 'OLDc', name: 'Old' }) }), 'base')
  check('isRemoved: by address with no flag now, and with a flag only while it reads as decided', isRemoved(rm, IMP1) && isRemoved(rm, IMP1, { kind: 'registry_symbol', symbol: 'OLDc', name: 'Old' }) && !isRemoved(rm, IMP1, { kind: 'registry_symbol', symbol: 'OLDc', name: 'Old Corp' }) && !isRemoved(rm, IMP1, { kind: 'name_and_symbol', symbol: 'OLDc', name: 'Old' }))
  const text = fs.readFileSync(new URL('../denylist/decisions.jsonl', import.meta.url), 'utf8')
  const lines = text.split('\n').filter((l) => l.trim())
  check('every line of the release\'s decisions log checks, and the file ends with a newline', lines.every((l) => { try { return decisionOf(JSON.parse(l)) !== null } catch (_) { return false } }) && (text === '' || text.endsWith('\n')))
}

console.log('a check two operators contradicted is a contradiction, never a wait (outside review, 15.12)')
{
  const clock = { t: NOW }
  chainSays = 'mismatch'
  const s = await serve(roots('contradicted'), clock)
  try {
    clock.t += 6 * H + 60e3
    await s.again()
    const v = await s.get(`/verify?chain=base&address=${NEW}`)
    check('/verify: 503 factory_conflict (the reason every guard since 0.3.1 refuses), held, never listed', v.status === 503 && v.json.reason === 'factory_conflict' && v.json.held === true && !('listed' in v.json), JSON.stringify(v.json))
    const cbb = JSON.stringify(await s.mcp('check_before_buy', { chain: 'base', token: NEW, usd: 25 }, { 'x-real-ip': '198.51.100.81' }))
    check('check_before_buy: deny, listing_contradicted (never unknown, never allow)', /"decision":"deny"/.test(cbb) && /listing_contradicted/.test(cbb) && !/"decision":"allow"/.test(cbb), cbb.slice(0, 400))
    const st = await s.status()
    check('/api/status counts it as a conflict, and the conflict alert fires', st.base.held_conflicts >= 1 && evaluate({ status: st.raw.chains || st.raw, runs: {}, now: clock.t }).some((c) => c.bad && /^list-conflict:base$/.test(c.key)), JSON.stringify([st.base.held_conflicts]))
  } finally { chainSays = 'failed'; await s.app.stop() }
}

console.log('the paid path meets the hold too (outside review, 15.12)')
{
  const clock = { t: NOW }
  // A pass already bought (a stand-in for the host's payment module): a batch past the free size is answered for it.
  const purchases = []
  const passModule = () => ({ enabled: true, wallet: '0x' + '5e'.repeat(20), priceUsd: '0.01', passMinutes: 10, passRate: 600, pausedUntil: () => 0, passActive: () => true, accepts: () => null, purchase: async () => { purchases.push(1); return { ok: false, error: 'not in this test' } } })
  const s = await serve(roots('paid'), clock, { x402Module: passModule, x402: { payTo: '0x' + 'd6'.repeat(20) } })
  try {
    const filler = Array.from({ length: 55 }, (_, i) => B(100 + i))
    const big = await s.get(`/verify?chain=base&addresses=${[OLD1, NEW, ...filler].join(',')}`, { 'x-real-ip': '198.51.100.90' })
    check('a paid batch past the free size with a held address: 503 newly_listed for it, no verdict sold for it', big.status === 503 && big.json.reason === 'newly_listed' && big.json.address === NEW && !('results' in big.json), JSON.stringify(big.json).slice(0, 300))
    const big2 = await s.get(`/verify?chain=base&addresses=${[OLD1, OLD2, ...filler].join(',')}`, { 'x-real-ip': '198.51.100.90' })
    check('...control: the same pass, without the held one: answered (the hold, not the pass, refused it)', big2.status === 200, JSON.stringify(big2.json).slice(0, 200))
    check('...and nothing was bought for it: the pass was already active', purchases.length === 0)
  } finally { await s.app.stop() }
}

console.log('a short read of a list is a failed read, not removals (outside review, 15.12)')
{
  let t = NOW
  const logs = []
  const hold = createListingHold({ roots: {}, primary: {}, now: () => t, log: (m) => logs.push(m), checks: false })
  const O = (n) => '0x' + n.toString(16).padStart(40, '0')
  const list = (n, from = 1) => Array.from({ length: n }, (_, i) => ({ address: O(from + i) }))
  hold.observe('robinhood', 'ondo', list(40))
  t += 7 * H
  check('(an Ondo list of 40, past its window: listed)', hold.holdFor('robinhood', 'ondo', O(5)) === null)
  let threw = null
  try { hold.observe('robinhood', 'ondo', list(5)) } catch (e) { threw = e }
  check('a read that drops more than the cap (35 of 40, cap 20) throws, for the caller to refuse', threw && threw.code === 'list_shrank', String(threw))
  t += 60e3
  hold.observe('robinhood', 'ondo', list(40))
  check('...the whole list back: nothing re-listed, nothing held (the short read was no removal)', hold.holdFor('robinhood', 'ondo', O(30)) === null && hold.holdFor('robinhood', 'ondo', O(5)) === null)
  hold.observe('robinhood', 'ondo', list(39))
  check('...a drop within the cap is taken at once', hold.holdFor('robinhood', 'ondo', O(40)) === null)
  // A real delisting: the same short list again an hour later is taken.
  let again = null
  try { hold.observe('robinhood', 'ondo', list(10)) } catch (e) { again = e }
  t += 61 * 60e3
  let taken = null
  try { hold.observe('robinhood', 'ondo', list(10)); taken = true } catch (e) { taken = e }
  check('...the same short list read again an hour later is a real delisting, taken', again && again.code === 'list_shrank' && taken === true, String(taken))
  hold.observe('robinhood', 'ondo', list(11))
  check('...and an address back after a real removal is new again', hold.holdFor('robinhood', 'ondo', O(11))?.reason === 'newly_listed')
}

console.log('the production entry point')
{
  const src = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  check('the server starts with no option that turns the hold off, so with the hold on', /\n  const app = createStocksWeb\((\{ errorReport(, compare: await loadCompare\(\))?(, terminal: await loadTerminal\(\))? \})?\)\n/.test(src) && /enabled: holdOpts\.enabled !== false/.test(src))
  check('no environment variable can switch the hold off', !/process\.env\.[A-Z_]*HOLD_?(ENABLED|OFF|ON)\b/.test(src) && !/enabled: process\.env/.test(src))
  check('every verdict still reads listedRecords, where the hold is applied', /const h = t\.trusted \? listingHold\.holdFor\(c, CHAINS\[c\]\.issuer, r\.address\) : null/.test(src) && /if \(t\.trusted && !h\) trusted\.push\(r\)/.test(src))
}

console.log('the hold\'s own state moves the page generation')
{
  // Pages are kept until their inputs change (23.12): a chain check that settles between two refreshes changes what a
  // page says about a new listing, so the hold's version is in the page generation; nothing else moves it here.
  let release = () => {}
  const gate = new Promise((r) => { release = r })
  const gated = async (_f, { now }) => { await gate; return { status: 'confirmed', at: iso(now()), operators: ['publicnode.com', 'drpc.org'], block: 1, why: null, node_errors: [] } }
  const r = roots('hold-generation')
  const app = createStocksWeb({ roots: r, fetchImpl, now: () => NOW, log: () => {}, listLocks: false, analytics: { enabled: false }, exam: { url: null },
    agentTestDir: path.join(tmp, 'at-gen'), coIssuers: { readers: { ondo: ondoReader }, everyMs: 1000, dir: null },
    decisionsFile: path.join(tmp, 'no-decisions.jsonl'), listingHold: { checker: gated, dir: null, creationOf } })
  await app.start(0, '127.0.0.1')
  try {
    for (let i = 0; i < 100; i++) { const g = app.pageGeneration(); await new Promise((res) => setTimeout(res, 20)); if (app.pageGeneration() === g) break }
    const before = app.pageGeneration()
    release(); await app.holdSettled()
    const after = app.pageGeneration()
    check('a chain check that settles with no refresh moves the page generation, the refresh count unchanged', before !== after && before.split('.')[0] === after.split('.')[0], `${before} → ${after}`)
  } finally { await app.stop() }
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
