// apps/history-older-pass.test.mjs: the dated case archive is free for CASES_FREE_DAYS days and sold with a pass
// beyond (owner, 09.12). Synthetic rows only: no reading of the real archive is in this file.
//
// What must hold:
//   - a free answer reaches back CASES_FREE_DAYS days and says so (free_window_days, free_from, older: 'pass');
//   - asking for older events (an older since, any until) without a pass is the 402 offer, never a shorter answer;
//     with a pass it is the whole range, never cached by anyone;
//   - the registry snapshots stay free at any date: an old issuer list is the issuer's own data, receipts check
//     against it, and /api/list/<hash> serves any snapshot the index names (audit of #442, 09.12);
//   - the store itself holds the free floor, so a route that forgot the gate still could not hand out older rows;
//   - what stays free is untouched: one address's whole case (/verify, /api/verify), the /history page, /api/history.
//
// Run: node apps/history-older-pass.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { createHistoryStore, CASES_FREE_DAYS } from './stocks-history.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-09T12:00:00Z')
const A = '0x' + 'aa'.repeat(20)
const addr = (b) => '0x' + b.repeat(20)
const NEW = addr('e1'), MID = addr('e2'), OLD = addr('e3'), OLDEST = addr('e4')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'history-older-'))
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
const histDir = path.join(roots.base, 'stock-peg', 'history')
fs.mkdirSync(histDir, { recursive: true })
fs.mkdirSync(path.join(roots.robinhood, 'stock-peg'), { recursive: true })
const ev = (o) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, event: 'opened', source: 'observed', kind: 'registry_symbol', registry_symbol: 'NVDAc', registry_address: A, symbol: 'NVDAc', flagged_at: o.at, first_seen_at: o.at, ...o })
// One event in the default week, one in the free month, two older than the free window.
const at = { [OLDEST]: '2026-10-01T10:00:00Z', [OLD]: '2026-10-20T10:00:00Z', [MID]: '2026-11-25T10:00:00Z', [NEW]: '2026-12-08T10:00:00Z' }
for (const [a, t] of Object.entries(at)) fs.writeFileSync(path.join(histDir, `cases-${t.slice(0, 10)}.jsonl`), ev({ address: a, at: t }) + '\n')
const snap = (t, records) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, issuer: 'coinbase', fetched_at: t, hash: 'sha256:' + String(records).padStart(64, '0'), prev_hash: null, records, added: [A], removed: [], changed: [], body: [{ address: A, symbol: 'NVDAc' }] })
fs.writeFileSync(path.join(histDir, 'registry-2026-10-01.jsonl'), snap('2026-10-01T12:00:00Z', 1) + '\n')
fs.writeFileSync(path.join(histDir, 'registry-2026-12-01.jsonl'), snap('2026-12-01T12:00:00Z', 2) + '\n')

const fetchImpl = async (url) => {
  if (String(url).startsWith(COINBASE_URL)) return { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-08T21:00:00Z', total_supply: '5' }] }) }
  return { ok: false, status: 503, json: async () => ({}) }
}
// A payment module stand-in: a pass is bought by any request that carries X-PAYMENT, for 10 minutes; purchases counted.
const fakeX402 = () => {
  const passes = new Map(), state = { purchases: 0 }
  const mod = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: (k) => NOW < (passes.get(k) || 0), passRateOf: () => 600,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    purchase: async (header, k) => { state.purchases++; passes.set(k, NOW + 600e3); return { ok: true, header: 'r' } },
  })
  return { mod, state }
}
const serve = async (x402Module, fn) => {
  const app = createStocksWeb({ listLocks: false, roots, now: () => NOW, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await fn(`http://127.0.0.1:${port}/stocks`) } finally { await app.stop() }
}
const FREE_FROM = NOW - CASES_FREE_DAYS * 86400e3
const addrs = (b) => (b.events || []).map((e) => e.address)

console.log('the store holds the free floor')
{
  const store = createHistoryStore({ roots, now: () => NOW, log: () => {} })
  store.refresh?.('base')
  const free = store.cases('base', { since: '2000-01-01T00:00:00Z', until: '2026-11-01T00:00:00Z' })
  check('without full, an old since starts at the free floor and until is ignored', JSON.stringify(addrs(free).sort()) === JSON.stringify([MID, NEW].sort()) && Date.parse(free.window_from) === FREE_FROM && free.older === 'pass', JSON.stringify(addrs(free)))
  const full = store.cases('base', { since: '2000-01-01T00:00:00Z', full: true })
  check('with full, the whole archive, newest first', JSON.stringify(addrs(full)) === JSON.stringify([NEW, MID, OLD, OLDEST]) && full.pass === true && !('older' in full), JSON.stringify(addrs(full)))
}

console.log('free: the last 30 days, saying where the rest is')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const week = await fetch(`${o}/api/history/cases?chain=base`)
    const wb = await week.json()
    check('the default answer is the week, as before, and says the free window and what is older', week.status === 200 && JSON.stringify(addrs(wb)) === JSON.stringify([NEW]) && wb.window_days === 7 && wb.free_window_days === CASES_FREE_DAYS && Date.parse(wb.free_from) === FREE_FROM && wb.older === 'pass' && /pass/.test(wb.older_note), JSON.stringify(wb).slice(0, 300))
    check('...and it may be cached: it is the same for everyone', week.headers.get('cache-control') === 'public, max-age=300')
    const month = await fetch(`${o}/api/history/cases?chain=base&since=${new Date(FREE_FROM).toISOString()}`)
    const mb = await month.json()
    check('free window clamp: since back to 30 days is free, no payment', month.status === 200 && JSON.stringify(addrs(mb)) === JSON.stringify([NEW, MID]) && f.state.purchases === 0, JSON.stringify(addrs(mb)))

    console.log('older without a pass: the 402 offer')
    const old = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`)
    const ob = await old.json()
    check('402 for older data without a pass, no rows, never cached', old.status === 402 && !('events' in ob) && /older than 30 days are sold with a pass/.test(ob.error) && old.headers.get('cache-control') === 'no-store' && f.state.purchases === 0, `${old.status} ${JSON.stringify(ob).slice(0, 200)}`)
    const both = await fetch(`${o}/api/history/cases?since=2026-09-01T00:00:00Z`)
    check('...the same without a chain', both.status === 402)
    const until = await fetch(`${o}/api/history/cases?chain=base&until=2026-12-01T00:00:00Z`)
    check('until (walking the archive back) needs a pass too', until.status === 402)
    const reg = await fetch(`${o}/api/history/registry?chain=base&date=2026-10-05`)
    check('a registry snapshot of a day older than 30 days stays free: the issuer list, which receipts need', reg.status === 200 && (await reg.json()).snapshot?.records === 1 && reg.headers.get('cache-control') === 'public, max-age=300' && f.state.purchases === 0, String(reg.status))
    const regFree = await fetch(`${o}/api/history/registry?chain=base&date=2026-12-05`)
    check('...and a recent day', regFree.status === 200 && (await regFree.json()).snapshot?.records === 2)
    const idx = await fetch(`${o}/api/history/registry?chain=base`)
    check('...and the snapshot index stays free', idx.status === 200 && (await idx.json()).count === 2)
    const bad = await Promise.all([`${o}/api/history/cases?chain=base&until=nope`, `${o}/api/history/registry?chain=base&date=2026-02-30`, `${o}/api/history/registry?date=2026-10-05`].map((u) => fetch(u, { headers: { 'x-payment': 'p0' } })))
    check('a bad until or date is a 400 before any payment', bad.every((r) => r.status === 400) && f.state.purchases === 0, bad.map((r) => r.status).join(' '))

    console.log('stays free')
    const page = await fetch(`${o}/verify?chain=base&address=${OLDEST}`)
    check('the case page of an address whose case is older than 30 days: 200, no offer', page.status === 200 && /2026-10-01/.test(await page.text()))
    const v = await (await fetch(`${o}/api/verify?chain=base&address=${OLDEST}`)).json()
    check('...and /api/verify carries its whole case with its dates', v.case && v.case.archived_at === at[OLDEST], JSON.stringify(v.case))
    const hp = await fetch(`${o}/history?chain=base`)
    const hi = await fetch(`${o}/api/history`)
    check('/history and /api/history stay free', hp.status === 200 && hi.status === 200)
    check('nothing free was paid for', f.state.purchases === 0)

    console.log('with a pass: the whole range')
    const paid = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`, { headers: { 'x-payment': 'p1' } })
    const pb = await paid.json()
    check('full range with a pass: every event since, never cached by anyone', paid.status === 200 && JSON.stringify(addrs(pb)) === JSON.stringify([NEW, MID, OLD, OLDEST]) && pb.pass === true && paid.headers.get('cache-control') === 'private, no-store' && f.state.purchases === 1, `${paid.status} ${JSON.stringify(addrs(pb))}`)
    const back = await (await fetch(`${o}/api/history/cases?chain=base&since=2000-01-01T00:00:00Z&until=${encodeURIComponent(at[OLD])}`)).json()
    check('...until walks the archive back under the same pass', JSON.stringify(addrs(back)) === JSON.stringify([OLDEST]) && f.state.purchases === 1, JSON.stringify(addrs(back)))
  })
}

console.log('where passes are off')
await serve(null, async (o) => {
  const r = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`)
  const b = await r.json()
  check('older data where passes are off: a 404 that says so, never the rows free', r.status === 404 && !('events' in b) && /not enabled/.test(b.error))
  const w = await fetch(`${o}/api/history/cases?chain=base`)
  check('...the free window still answers', w.status === 200)
})

console.log('the documents')
{
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
  const legal = read('../docs/legal.md')
  check('legal keeps "free to read and to quote" and adds the bulk redistribution line', /free to read and to quote with its time and source/.test(legal) && legal.includes('Bulk redistribution of the data, or building a competing list from it, needs our written permission.'))
  const ref = read('../docs/reference/http-api.md'), pay = read('../docs/how-to/pay-per-call.md')
  check('the reference and pay-per-call name the free window and the pass for older events', [ref, pay].every((t) => t.includes('free_window_days') && /older than 30 days/.test(t)))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
