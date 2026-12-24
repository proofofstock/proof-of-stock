// apps/history-older-pass.test.mjs: the dated case archive is free for CASES_FREE_DAYS days; older events are the
// 30-day key's, opened by a partner key (owner, 17.12: 14 days, and not sold for cents with the x402 pass any more;
// before that, 09.12: 30 days and a pass). Synthetic rows only: no reading of the real archive is in this file.
//
// What must hold:
//   - a free answer reaches back CASES_FREE_DAYS days and says so (free_window_days, free_from, older: '30_day_key');
//   - asking for older events (an older since, any until) without a key is a 403 that says where the rest is, never a
//     shorter answer; an x402 pass does not open them, and buys nothing; a bad key is its 401;
//   - with a partner key it reaches back CASES_KEY_DAYS (the 30-day key's window), never cached by anyone, with or
//     without payments switched on; the archive older than that is never served to any key (owner, 17.12: tier 3);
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
import { createHistoryStore, CASES_FREE_DAYS, CASES_KEY_DAYS } from './stocks-history.mjs'
import { newKey, writeKeysFile } from './partner-keys.mjs'
import { MAX_VERIFY_BATCH } from './stocks-mcp-http.mjs'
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
const NEW = addr('e1'), MID = addr('e2'), KEYED = addr('e5'), OLD = addr('e3'), OLDEST = addr('e4')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'history-older-'))
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
const histDir = path.join(roots.base, 'stock-peg', 'history')
fs.mkdirSync(histDir, { recursive: true })
fs.mkdirSync(path.join(roots.robinhood, 'stock-peg'), { recursive: true })
const ev = (o) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, event: 'opened', source: 'observed', kind: 'registry_symbol', registry_symbol: 'NVDAc', registry_address: A, symbol: 'NVDAc', flagged_at: o.at, first_seen_at: o.at, ...o })
// One event in the default week, one in the free window past the week, one only a key reaches (24 days), and two older
// than any key reaches (the archive that stays ours).
const at = { [OLDEST]: '2026-10-01T10:00:00Z', [OLD]: '2026-10-20T10:00:00Z', [KEYED]: '2026-11-15T10:00:00Z', [MID]: '2026-11-30T10:00:00Z', [NEW]: '2026-12-08T10:00:00Z' }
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
// A partner key, issued as the owner would: a 30-day key.
const keysDir = path.join(tmp, 'keys')
const issued = newKey({ name: 'Key holder', now: NOW })
writeKeysFile(keysDir, { keys: [issued.record] })
const KEY = { 'x-pos-key': issued.key }
const serve = async (x402Module, fn) => {
  const app = createStocksWeb({ listLocks: false, roots, now: () => NOW, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, signals: { dir: keysDir } })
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
  check('without full, an old since starts at the free floor and until is ignored', JSON.stringify(addrs(free).sort()) === JSON.stringify([MID, NEW].sort()) && Date.parse(free.window_from) === FREE_FROM && free.older === '30_day_key', JSON.stringify(addrs(free)))
  const full = store.cases('base', { since: '2000-01-01T00:00:00Z', full: true })
  // A key's request reaching before its window is clamped and says so (audit of #588), never a bare "no cases".
  const inside = store.cases('base', { since: new Date(NOW - 20 * 86400e3).toISOString(), full: true })
  const sept = store.cases('base', { since: '2026-09-01T00:00:00Z', until: '2026-10-01T00:00:00Z', full: true })
  check('a key asking before its window: beyond_window true; inside it: false', full.beyond_window === true && inside.beyond_window === false && sept.beyond_window === true && sept.count === 0, JSON.stringify([full.beyond_window, inside.beyond_window, sept.beyond_window]))
  check('with full, the key\'s 30 days, newest first, and never older', CASES_KEY_DAYS === 30 && JSON.stringify(addrs(full)) === JSON.stringify([NEW, MID, KEYED]) && full.keyed === true && full.key_window_days === 30 && /not served/.test(full.beyond) && !('older' in full), JSON.stringify(addrs(full)))
}

console.log('free: the last 14 days, saying where the rest is')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const week = await fetch(`${o}/api/history/cases?chain=base`)
    const wb = await week.json()
    check('the default answer is the week, as before, and says the free window and what is older', week.status === 200 && JSON.stringify(addrs(wb)) === JSON.stringify([NEW]) && wb.window_days === 7 && wb.free_window_days === CASES_FREE_DAYS && Date.parse(wb.free_from) === FREE_FROM && wb.older === '30_day_key' && /30-day key/.test(wb.older_note) && /X-POS-Key/.test(wb.older_note) && /50 USDC/.test(wb.older_note) && /does not open/.test(wb.older_note) && !/subscri|a month/i.test(wb.older_note), JSON.stringify(wb).slice(0, 300))
    check('...and it may be cached: it is the same for everyone', week.headers.get('cache-control') === 'public, max-age=300')
    const month = await fetch(`${o}/api/history/cases?chain=base&since=${new Date(FREE_FROM).toISOString()}`)
    const mb = await month.json()
    check('free window clamp: since back to 14 days is free, no payment', month.status === 200 && JSON.stringify(addrs(mb)) === JSON.stringify([NEW, MID]) && f.state.purchases === 0, JSON.stringify(addrs(mb)))

    console.log('older without a key: where the rest is')
    const old = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`)
    const ob = await old.json()
    check('403 for older data without a key, no rows, never cached', old.status === 403 && !('events' in ob) && /older than 14 days need a 30-day key/.test(ob.error) && ob.free_window_days === 14 && /50 USDC/.test(ob.with_key) && !/subscri/i.test(JSON.stringify(ob)) && old.headers.get('cache-control') === 'no-store' && f.state.purchases === 0, `${old.status} ${JSON.stringify(ob).slice(0, 200)}`)
    const both = await fetch(`${o}/api/history/cases?since=2026-09-01T00:00:00Z`)
    check('...the same without a chain', both.status === 403)
    const until = await fetch(`${o}/api/history/cases?chain=base&until=2026-12-01T00:00:00Z`)
    check('until (walking the archive back) needs a key too', until.status === 403)
    const paidPass = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`, { headers: { 'x-payment': 'p1' } })
    check('an x402 pass does not open older events, and buys nothing', paidPass.status === 403 && !('events' in await paidPass.json()) && f.state.purchases === 0, String(paidPass.status))
    const badKey = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`, { headers: { 'x-pos-key': 'pos_pk_00000000_' + 'A'.repeat(43) } })
    check('a key that is not one is its 401, no rows', badKey.status === 401 && !('events' in await badKey.json()))
    const reg = await fetch(`${o}/api/history/registry?chain=base&date=2026-10-05`)
    check('a registry snapshot of a day older than 14 days stays free: the issuer list, which receipts need', reg.status === 200 && (await reg.json()).snapshot?.records === 1 && reg.headers.get('cache-control') === 'public, max-age=300' && f.state.purchases === 0, String(reg.status))
    const regFree = await fetch(`${o}/api/history/registry?chain=base&date=2026-12-05`)
    check('...and a recent day', regFree.status === 200 && (await regFree.json()).snapshot?.records === 2)
    const idx = await fetch(`${o}/api/history/registry?chain=base`)
    check('...and the snapshot index stays free', idx.status === 200 && (await idx.json()).count === 2)
    const bad = await Promise.all([`${o}/api/history/cases?chain=base&until=nope`, `${o}/api/history/registry?chain=base&date=2026-02-30`, `${o}/api/history/registry?date=2026-10-05`].map((u) => fetch(u, { headers: { 'x-payment': 'p0' } })))
    check('a bad until or date is a 400 before any payment', bad.every((r) => r.status === 400) && f.state.purchases === 0, bad.map((r) => r.status).join(' '))

    console.log('stays free')
    const page = await fetch(`${o}/verify?chain=base&address=${OLDEST}`)
    check('the case page of an address whose case is older than 14 days: 200, no offer', page.status === 200 && /2026-10-01/.test(await page.text()))
    const v = await (await fetch(`${o}/api/verify?chain=base&address=${OLDEST}`)).json()
    check('...and /api/verify carries its whole case with its dates', v.case && v.case.archived_at === at[OLDEST], JSON.stringify(v.case))
    const hp = await fetch(`${o}/history?chain=base`)
    const hi = await fetch(`${o}/api/history`)
    check('/history and /api/history stay free', hp.status === 200 && hi.status === 200)
    check('nothing free was paid for', f.state.purchases === 0)

    console.log('with a partner key: its 30 days')
    const paid = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`, { headers: KEY })
    const pb = await paid.json()
    check('a key: every event of its 30 days, never cached by anyone, never the archive older than that', paid.status === 200 && JSON.stringify(addrs(pb)) === JSON.stringify([NEW, MID, KEYED]) && pb.keyed === true && paid.headers.get('cache-control') === 'private, no-store' && f.state.purchases === 0, `${paid.status} ${JSON.stringify(addrs(pb))}`)
    const back = await (await fetch(`${o}/api/history/cases?chain=base&since=2000-01-01T00:00:00Z&until=${encodeURIComponent(at[MID])}`, { headers: KEY })).json()
    check('...until walks back inside the window, and stops at its floor', JSON.stringify(addrs(back)) === JSON.stringify([KEYED]), JSON.stringify(addrs(back)))
  })
}

console.log('the free batch, and a pass really bought')
{
  const f = fakeX402()
  await serve(f.mod, async (o) => {
    // The free batch the notes send agents to (audit of #617): the route and its parameters as named, 50 free with
    // payments on, 51 never free. Then a pass really bought (the 51 batch) is presented to older events: still a 403.
    const addrs50 = Array.from({ length: 51 }, (_, i) => '0x' + (i + 1).toString(16).padStart(40, '0'))
    const b50 = await fetch(`${o}/api/verify?chain=base&addresses=${addrs50.slice(0, MAX_VERIFY_BATCH).join(',')}`)
    const b50b = await b50.json()
    check(`the free batch: ${MAX_VERIFY_BATCH} addresses on /api/verify?chain=&addresses= answer one verdict each, nothing bought`, b50.status === 200 && b50b.results?.length === MAX_VERIFY_BATCH && f.state.purchases === 0, `${b50.status} ${b50b.results?.length} ${f.state.purchases}`)
    const b51 = await fetch(`${o}/api/verify?chain=base&addresses=${addrs50.join(',')}`)
    check(`...${MAX_VERIFY_BATCH + 1} without a payment is not free: the pass's 402, no answers`, b51.status === 402 && !('results' in await b51.json()) && f.state.purchases === 0, String(b51.status))
    const b51p = await fetch(`${o}/api/verify?chain=base&addresses=${addrs50.join(',')}`, { headers: { 'x-payment': 'p-batch' } })
    check('...and with one, the pass is bought and the batch answered', b51p.status === 200 && f.state.purchases === 1, `${b51p.status} ${f.state.purchases}`)
    // The OpenAPI document (served with payments on) describes older events in the key's own terms, no broken sentence.
    const oa = await (await fetch(`${o}/openapi.json`)).text()
    check('/openapi.json: the cases route states the 30-day key\'s terms and never a subscription', oa.includes('need a 30-day key; without one, 403 with the field with_key') && oa.includes('X-POS-Key') && oa.includes('no renewal') && !/subscri|are need/i.test(oa), oa.length)
    const withPass = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`)
    check('a client holding a live x402 pass still gets the 403 for older events, and buys nothing more', withPass.status === 403 && !('events' in await withPass.json()) && f.state.purchases === 1, String(withPass.status))
  })
}

console.log('where passes are off')
await serve(null, async (o) => {
  const r = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`)
  const b = await r.json()
  check('older data where passes are off: still a 403 without a key, never the rows free', r.status === 403 && !('events' in b))
  const k = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`, { headers: KEY })
  const kb = await k.json()
  check('...and its 30 days with one: a key needs no payments, never cached, saying it is the key\'s answer', k.status === 200 && addrs(kb).length === 3 && k.headers.get('cache-control') === 'private, no-store' && kb.keyed === true, String(k.headers.get('cache-control')))
  // A key holder's key id with a wrong secret (audit of #588): the id alone never opens the window.
  const forged = issued.key.slice(0, -6) + (issued.key.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA')
  const fk = await fetch(`${o}/api/history/cases?chain=base&since=2026-09-01T00:00:00Z`, { headers: { 'x-pos-key': forged } })
  check('...a real key id with a wrong secret: 401, no rows', fk.status === 401 && !('events' in await fk.json()), String(fk.status))
  const w = await fetch(`${o}/api/history/cases?chain=base`)
  check('...the free window still answers', w.status === 200)
})

console.log('the documents')
{
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
  const legal = read('../docs/legal.md')
  check('legal keeps "free to read and to quote" and adds the bulk mirroring line', /free to read and to quote with its time and source/.test(legal) && legal.replace(/\s+/g, ' ').includes('Bulk mirroring of the data (copying the dataset or the history wholesale), or building a competing list from it, needs our written permission.'))
  const ref = read('../docs/reference/http-api.md'), pay = read('../docs/how-to/pay-per-call.md')
  check('the reference and pay-per-call name the free window and the 30-day key for older events', [ref, pay].every((t) => t.includes('free_window_days') && /older than 14 days/.test(t) && /partner key/.test(t) && !/older than 30 days/.test(t)))
  // The route's own section names the fields the server sends and no recurring plan (audit of #617). The webhooks
  // section further down keeps its technical "subscription"; this slice is the history route only.
  const hist = ref.slice(ref.indexOf('<a id="route-history"'), ref.indexOf('<a id=', ref.indexOf('<a id="route-history"') + 10))
  check('...the history section names the 30-day key, keyed, key_window_days, key_from, with_key and "30_day_key", and never a subscription', hist.length > 500 && ['30-day key', '`keyed', 'key_window_days', '`key_from`', '`with_key`', '30_day_key'].every((w) => hist.includes(w)) && !/subscri|a month/i.test(hist) && !/subscri|a month/i.test(pay.replace(/a month of one token/g, '')), hist.slice(0, 80))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
