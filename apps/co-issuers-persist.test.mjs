// apps/co-issuers-persist.test.mjs: the last good co-issuer list kept across a restart (apps/stocks-co-issuers.mjs, dir).
// 09.12: every deploy left Dinari's list unread for its first two-minute read, so /denylist.json was 503 and Base gave
// no look-alike list. A kept list answers at once, and is held to every rule a list read now is. Synthetic fixtures only.
//
// Run: node apps/co-issuers-persist.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createCoLists } from './stocks-co-issuers.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL } from '../evm/core/stocks/registries.mjs'
import { CO_LIST_FRESH_S } from '../evm/core/stocks/issuers.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const a = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'co-persist-'))
const T0 = Date.parse('2026-12-09T12:00:00Z')
const list = (n, block = 256) => {
  const r = Array.from({ length: n }, (_, i) => ({ address: a(0x80 + i), symbol: 'T' + i, name: 'Token ' + i + ' - Dinari', isin: null }))
  r.source = 'https://basescan.org/address/' + a(0x11); r.block = block
  return r
}
// A reader that answers what `next` holds: a list, an Error to throw, or null for a read that never ends.
const reader = (box) => async () => { const v = box.next; if (v === null) return new Promise(() => {}); if (v instanceof Error) throw v; return v }
const mk = ({ dir, clock, box, logs = [] }) => createCoLists({ chainIds: { base: 8453, robinhood: 4663 }, fetchImpl: null, now: () => clock.t, log: (m) => logs.push(m), readers: { dinari: reader(box) }, dir })
const fileOf = (dir) => path.join(dir, 'co-list-base-dinari.json')

console.log('kept after a good read, atomically')
{
  const dir = path.join(tmp, 'k1'), clock = { t: T0 }, box = { next: list(4) }
  const c = mk({ dir, clock, box })
  await c.refresh()
  const f = fileOf(dir)
  check('a good read writes the list to the dir', fs.existsSync(f))
  check('...and leaves no temporary file behind', fs.readdirSync(dir).every((n) => !n.endsWith('.tmp')))
  const b = JSON.parse(fs.readFileSync(f, 'utf8'))
  check('...with the records, the chain, the issuer, read_at and the registry_hash', b.chain === 'base' && b.chain_id === 8453 && b.issuer === 'dinari' && b.records.length === 4 && b.read_at === new Date(T0).toISOString() && /^sha256:/.test(b.registry_hash) && b.block === 256)

  console.log('loaded at start, with the real read_at')
  const clock2 = { t: T0 + 10 * 60e3 }, box2 = { next: null } // the first read after the restart never ends
  const logs = []
  const c2 = mk({ dir, clock: clock2, box: box2, logs })
  c2.refresh()
  check('a restart within CO_LIST_FRESH_S has the list fresh at once, before any read ends', c2.freshOf('base').fresh.length === 1 && c2.freshOf('base').stale.length === 0)
  check('...an address on it is listed by the issuer', c2.listingOf('base', a(0x81))?.issuer === 'dinari' && c2.addressesOf('base').has(a(0x83)))
  const p = c2.proofOf('base', 'dinari')
  check('...its proof says the read_at of the read before the restart, not the start, and is not stale', p && p.read_at === new Date(T0).toISOString() && p.stale === false && p.registry_hash === b.registry_hash && /read at block 256/.test(p.reproduce_unavailable))
  check('...the list is served by its hash for /api/list', c2.listByHash(b.registry_hash.slice(7))?.canonical.length === 4)
  const st = c2.status().find((s) => s.issuer === 'dinari')
  check('...status says it came from disk, its real age, and the uptime', st.from_disk === true && st.registry_age_s === 600 && st.fresh === true && st.uptime_s === 0)
  check('...and the log says it was loaded', logs.some((l) => /kept list is loaded/.test(l)))

  console.log('never fresh past its age')
  clock2.t = T0 + CO_LIST_FRESH_S * 1000 + 1000
  check('the kept list, its read still under way, is not fresh past CO_LIST_FRESH_S from its read_at', c2.freshOf('base').fresh.length === 0 && c2.freshOf('base').stale.join() === 'dinari' && c2.listingOf('base', a(0x81)) === null)
  const old = mk({ dir, clock: { t: T0 + CO_LIST_FRESH_S * 1000 + 1000 }, box: { next: null } })
  check('a restart after CO_LIST_FRESH_S does not load it at all', old.freshOf('base').fresh.length === 0 && old.proofOf('base', 'dinari') === null)
}

console.log('the same refusals as a list read now')
{
  const dir = path.join(tmp, 'k2'), box = { next: list(6) }
  await mk({ dir, clock: { t: T0 }, box }).refresh()
  const before = fs.readFileSync(fileOf(dir), 'utf8')
  const clock = { t: T0 + 5 * 60e3 }, box2 = { next: list(2) }
  const c = mk({ dir, clock, box: box2 })
  await c.refresh()
  const st = c.status().find((s) => s.issuer === 'dinari')
  check('a read that shrinks the kept list by more than half is refused against the loaded list', st.count === 6 && st.last_read_failed === true && c.proofOf('base', 'dinari').stale === true)
  check('...the file keeps the last good list', fs.readFileSync(fileOf(dir), 'utf8') === before)
  check('...the kept list is still fresh on its own read_at, and says the last read failed', c.freshOf('base').fresh.length === 1 && c.proofOf('base', 'dinari').read_at === new Date(T0).toISOString())
  const c3 = mk({ dir, clock: { t: T0 + 6 * 60e3 }, box: { next: [] } })
  await c3.refresh()
  check('an empty read is refused and never written over the kept list', fs.readFileSync(fileOf(dir), 'utf8') === before && c3.status()[0].last_read_failed === true)
  const clock4 = { t: T0 + 7 * 60e3 }
  const c4 = mk({ dir, clock: clock4, box: { next: list(7, 300) } })
  await c4.refresh()
  const b4 = JSON.parse(fs.readFileSync(fileOf(dir), 'utf8'))
  check('a good read after the restart replaces it: new read_at, from_disk false', b4.records.length === 7 && b4.read_at === new Date(clock4.t).toISOString() && b4.block === 300 && c4.status()[0].from_disk === false && c4.proofOf('base', 'dinari').read_at === new Date(clock4.t).toISOString())
}

console.log('a kept file that does not check out is not loaded')
{
  const dir = path.join(tmp, 'k3')
  await mk({ dir, clock: { t: T0 }, box: { next: list(3) } }).refresh()
  const good = JSON.parse(fs.readFileSync(fileOf(dir), 'utf8'))
  const tryWith = (edit, label, at = T0 + 60e3) => {
    const b = JSON.parse(JSON.stringify(good)); edit(b)
    fs.writeFileSync(fileOf(dir), typeof b === 'string' ? b : JSON.stringify(b))
    const logs = []
    const c = mk({ dir, clock: { t: at }, box: { next: null }, logs })
    check(label, c.freshOf('base').fresh.length === 0 && c.proofOf('base', 'dinari') === null && logs.some((l) => /not loaded/.test(l)), logs.join(' | '))
  }
  tryWith((b) => { b.records.push({ address: a(0xee), symbol: 'NVDA', name: 'added by hand' }) }, 'a record added by hand (the hash no longer matches)')
  tryWith((b) => { b.records[0].symbol = 'TSLA' }, 'a record changed by hand')
  tryWith((b) => { b.chain_id = 1 }, 'another chain id')
  tryWith((b) => { b.issuer = 'ondo' }, 'another issuer')
  tryWith((b) => { b.read_at = new Date(T0 + 3600e3).toISOString() }, 'a read_at ahead of the clock (it would stay fresh too long)')
  tryWith((b) => { b.read_at = 'yesterday' }, 'no read_at')
  tryWith((b) => { b.records = [] }, 'no records')
  tryWith((b) => { b.records[0].address = '0x' + 'AB'.repeat(20) }, 'an address that is not lowercase')
  fs.writeFileSync(fileOf(dir), '{not json')
  const logs = []
  check('a file that is not JSON', mk({ dir, clock: { t: T0 }, box: { next: null }, logs }).freshOf('base').fresh.length === 0 && logs.some((l) => /not JSON/.test(l)))
}

console.log('no dir, or one that cannot be written')
{
  const c = mk({ dir: null, clock: { t: T0 }, box: { next: list(3) } })
  await c.refresh()
  check('without a dir the list lives in memory and nothing is written', c.freshOf('base').fresh.length === 1 && c.status()[0].from_disk === false)
  const blocker = path.join(tmp, 'a-file'); fs.writeFileSync(blocker, 'x')
  const logs = []
  const c2 = mk({ dir: path.join(blocker, 'sub'), clock: { t: T0 }, box: { next: list(3) }, logs })
  await c2.refresh()
  check('a dir that cannot be written: the read still counts, and the log says the list was not kept', c2.freshOf('base').fresh.length === 1 && c2.status()[0].last_read_failed === false && logs.some((l) => /could not be kept on disk/.test(l)))
}

console.log('through the site: a restart answers at once')
{
  const LISTED_BASE = '0xb200000000000000000000' + 'ab'.repeat(9), COPY = a(0x71)
  const fetchImpl = async (url) => {
    const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED_BASE, symbol: 'T1', name: 'Token', isin: 'US0000000009', multiplier: '1', nav_price: '10', nav_price_updated_at: '2026-12-09T11:00:00Z', total_supply: '5' }] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'EXA', tokenName: 'Example', isin: 'US0000000001', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: a(0x21) }] }] })
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
  }
  const roots = { base: path.join(tmp, 'site', 'base'), robinhood: path.join(tmp, 'site', 'rh') }
  for (const c of ['base', 'robinhood']) fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots.base, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-09T11:00:00Z', chain: 'base', counts: {}, items: [
    { address: a(0x81), symbol: 'T1', name: 'Token 1 - Dinari', kind: 'registry_symbol', ticker: 'T1', registry_symbol: 'T1', registry_address: LISTED_BASE, first_seen_at: '2026-12-08T00:00:00Z' },
    { address: COPY, symbol: 'T1', name: 'Token', kind: 'registry_symbol', ticker: 'T1', registry_symbol: 'T1', registry_address: LISTED_BASE, first_seen_at: '2026-12-08T01:00:00Z' },
  ] }))
  fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-09T11:00:00Z', chain: 'robinhood', counts: {}, items: [] }))
  const dir = path.join(tmp, 'site', 'co')
  await mk({ dir, clock: { t: T0 }, box: { next: list(4) } }).refresh()
  const clock = { t: T0 + 3 * 60e3 }
  // The first read after the restart is held open until the checks are done, then let through so the site stops idle.
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const app = createStocksWeb({ listLocks: false, roots, fetchImpl, now: () => clock.t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'site', 'at'),
    coIssuers: { readers: { dinari: () => gate }, dir } })
  const { port } = await app.start(0, '127.0.0.1')
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() } }
  try {
    const v = (await get(`/verify?chain=base&address=${a(0x81)}`)).body
    check('/verify: an address on the kept list is listed by Dinari while the first read is still under way', v.listed === true && v.issuer === 'dinari' && v.impostor === null && v.list_proof?.read_at === new Date(T0).toISOString(), JSON.stringify(v).slice(0, 300))
    const d = await get('/denylist.json')
    const addrs = (d.body.entries || []).map((e) => e.address)
    check('/denylist.json answers at once: the copy in, the kept list\'s token out', d.status === 200 && addrs.includes(COPY) && !addrs.includes(a(0x81)), String(d.status))
    const dl = ((await get('/api/status')).body.base?.co_lists || []).find((x) => x.issuer === 'dinari')
    check('/api/status: fresh, from disk, its real age and the uptime for stp-health\'s grace', dl && dl.fresh === true && dl.from_disk === true && dl.registry_age_s === 180 && Number.isInteger(dl.uptime_s), JSON.stringify(dl))
  } finally {
    release(list(4)); await app.coRefresh(); await app.stop()
    // The stopped server's sockets finish closing before the suite ends: an exit while they close aborts node on Windows
    // (libuv's UV_HANDLE_CLOSING assertion, as apps/domain-move.test.mjs notes), a pass reported as a crash.
    await new Promise((r) => setTimeout(r, 500))
  }
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
