// apps/co-issuers-persist.test.mjs: the last good co-issuer list kept across a restart (apps/stocks-co-issuers.mjs, dir).
// 09.12: every deploy left Dinari's list unread for its first two-minute read, so /denylist.json was 503 and Base gave
// no look-alike list. A kept list answers at once, and is held to every rule a list read now is. Synthetic fixtures only.
//
// Run: node apps/co-issuers-persist.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createCoLists, readKeptCoList } from './stocks-co-issuers.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL } from '../evm/core/stocks/registries.mjs'
import { coListEveryMs, coListFreshS, coListCheck, CO_LIST_RETRY_MS } from '../evm/core/stocks/issuers.mjs'
// The readers in mk below have no change check: a list read in full at the check's pace and good for the check's hour.
const CO_LIST_FRESH_S = coListCheck('dinari').fresh_s, EVERY = coListCheck('dinari').every_ms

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
  // A restart does not read Dinari's factory again: the kept list is due when its cadence comes round from its read_at.
  {
    let reads = 0
    const clk = { t: T0 + 5 * 60e3 }, dirE = path.join(tmp, 'k2e')
    fs.cpSync(dir, dirE, { recursive: true })
    const e = createCoLists({ chainIds: { base: 8453 }, fetchImpl: null, now: () => clk.t, readers: { dinari: async () => { reads++; return list(6) } }, dir: dirE })
    await e.refresh()
    check('a restart within the cadence does not read the list again: the kept one is used, not yet due', reads === 0 && e.status()[0].from_disk === true && e.freshOf('base').fresh.length === 1)
    clk.t = T0 + EVERY - 1000; await e.refresh()
    check('...nor a second before its cadence comes round from its read_at', reads === 0)
    clk.t = T0 + EVERY; await e.refresh()
    check('...and it is read once its cadence has come round', reads === 1 && e.status()[0].from_disk === false)
  }
  const clock = { t: T0 + EVERY + 5 * 60e3 }, box2 = { next: list(2) }
  const c = mk({ dir, clock, box: box2 })
  await c.refresh()
  const st = c.status().find((s) => s.issuer === 'dinari')
  check('a read that shrinks the kept list by more than half is refused against the loaded list', st.count === 6 && st.last_read_failed === true && c.proofOf('base', 'dinari').stale === true)
  check('...the file keeps the last good list', fs.readFileSync(fileOf(dir), 'utf8') === before)
  check('...the kept list is still fresh on its own read_at, and says the last read failed', c.freshOf('base').fresh.length === 1 && c.proofOf('base', 'dinari').read_at === new Date(T0).toISOString())
  const c3 = mk({ dir, clock: { t: T0 + EVERY + 6 * 60e3 }, box: { next: [] } })
  await c3.refresh()
  check('an empty read is refused and never written over the kept list', fs.readFileSync(fileOf(dir), 'utf8') === before && c3.status()[0].last_read_failed === true)
  const clock4 = { t: T0 + EVERY + 7 * 60e3 }
  const c4 = mk({ dir, clock: clock4, box: { next: list(7, 300) } })
  await c4.refresh()
  const b4 = JSON.parse(fs.readFileSync(fileOf(dir), 'utf8'))
  check('a good read after the restart replaces it: new read_at, from_disk false', b4.records.length === 7 && b4.read_at === new Date(clock4.t).toISOString() && b4.block === 300 && c4.status()[0].from_disk === false && c4.proofOf('base', 'dinari').read_at === new Date(clock4.t).toISOString())
}

console.log("Dinari's change check (owner, 10.12): the lengths every 15 min, a full read only on a change, with no list, or after 23 h")
{
  const CHECK = coListCheck('dinari'), FULL = coListEveryMs('dinari')
  check('the rule: a check every 15 min, good for an hour, from a block at most 45 min old; a full read every 23 h, good for 24 h; Ondo unchanged', CHECK.every_ms === 15 * 60e3 && CHECK.fresh_s === 3600 && CHECK.max_lag_s === 45 * 60 && FULL === 23 * 3600e3 && coListFreshS('dinari') === 24 * 3600 && coListCheck('ondo') === null && coListEveryMs('ondo') === 15 * 60e3 && coListFreshS('ondo') === 3600 && CO_LIST_RETRY_MS === 15 * 60e3)
  // A world: the factory's lengths, the list a full read gives, and whether either fails.
  const world = { n: 3, readFails: false, checkFails: false, block: 300 }
  const reads = { full: 0, check: 0 }
  const listOf = () => { const r = list(world.n * 2, world.block); r.lengths = { dShares: world.n, wrapped: world.n }; return r }
  const readers = { dinari: async () => { reads.full++; if (world.readFails) throw new Error('dinari: no RPC gave a confirmed list (x: HTTP 429)'); return listOf() } }
  const checkers = { dinari: async (f, o) => { reads.check++; if (world.checkFails) throw new Error('dinari: no RPC gave the factory\'s lengths (x: HTTP 429)'); return { dShares: world.n, wrapped: world.n, block: world.block, time: o.now() - 20 * 60e3 } } }
  const dir = path.join(tmp, 'chk'), clk = { t: T0 }
  const mkC = (o = {}) => createCoLists({ chainIds: { base: 8453 }, fetchImpl: null, now: () => clk.t, readers, checkers, dir, ...o })
  const c = mkC()
  const fresh = () => c.freshOf('base').fresh.length === 1
  const st = () => c.status()[0]
  const at = async (ms) => { clk.t = T0 + ms; await c.refresh() }
  await c.refresh()
  check('no list: the first refresh is a full read, and the list is fresh', reads.full === 1 && reads.check === 0 && fresh())
  check('...status says the full read counts as the first length check, at its block', st().length_checked_at === new Date(T0).toISOString() && st().length_checked_block === 300 && st().length_changed === false)
  for (let m = 15; m < 120; m += 15) { world.block += 10; await at(m * 60e3) }
  check('equal lengths renew it without a full read: two hours of 15-minute checks, one check each, no read', reads.full === 1 && reads.check === 7 && fresh(), JSON.stringify(reads))
  check('...each renewal is recorded with its time and block, apart from the full read time', st().length_checked_at === new Date(T0 + 105 * 60e3).toISOString() && st().length_checked_block === 370 && st().read_at === new Date(T0).toISOString())
  const kept = JSON.parse(fs.readFileSync(path.join(dir, 'co-list-base-dinari.json'), 'utf8'))
  check('...and kept on disk, so a collector taking the kept copy sees the renewal', kept.length_checked_at === st().length_checked_at && kept.length_checked_block === 370 && kept.read_at === new Date(T0).toISOString() && kept.length_changed === false && kept.lengths.dShares === 3)
  check('...the collectors take it two hours after its full read, on its check', Boolean(readKeptCoList(dir, 'base', 'dinari', { chainId: 8453, now: T0 + 115 * 60e3 }).records))
  {
    // A list kept from before 15.12 says paused: [] for Dinari, which publishes no pause: read as null (audit of #537).
    const old = path.join(tmp, 'chk-old')
    fs.mkdirSync(old, { recursive: true })
    const k = JSON.parse(fs.readFileSync(path.join(dir, 'co-list-base-dinari.json'), 'utf8'))
    fs.writeFileSync(path.join(old, 'co-list-base-dinari.json'), JSON.stringify({ ...k, records: k.records.map((x) => ({ ...x, paused: [] })) }))
    const got = readKeptCoList(old, 'base', 'dinari', { chainId: 8453, now: T0 + 115 * 60e3 }).records
    check('...a kept list that says paused: [] for an issuer that publishes no pause is read as null, unknown', Boolean(got) && got.length > 0 && got.every((x) => x.paused === null), JSON.stringify(got && got.map((x) => x.paused)))
  }

  console.log('a changed length')
  world.n = 4; world.block += 10
  await at(120 * 60e3)
  check('a length change triggers a full read at once, in the same refresh', reads.check === 8 && reads.full === 2 && fresh() && st().count === 8 && st().length_changed === false)
  world.n = 5; world.block += 10; world.readFails = true
  await at(135 * 60e3)
  check('a change whose full read fails: the list is not fresh (cannot tell), never the old list as the new', reads.check === 9 && reads.full === 3 && !fresh() && st().length_changed === true && st().last_read_failed === true)
  check('...the kept copy says so: a collector does not take it', JSON.parse(fs.readFileSync(path.join(dir, 'co-list-base-dinari.json'), 'utf8')).length_changed === true && /changed length/.test(readKeptCoList(dir, 'base', 'dinari', { chainId: 8453, now: clk.t }).why || ''))
  await at(140 * 60e3)
  check('...the full read is not retried in a loop', reads.full === 3)
  world.n = 4 // the lengths go back: a check alone still does not make the list fresh
  await at(150 * 60e3)
  check('...a check never makes a changed list fresh by itself: it waits for a full read, retried after 15 min', reads.full === 4 && !fresh() && reads.check === 9)
  world.readFails = false
  await at(165 * 60e3)
  check('...a full read that succeeds clears it', reads.full === 5 && fresh() && st().length_changed === false && st().last_read_failed === false)

  console.log('failed checks')
  world.checkFails = true
  const c0 = reads.check
  await at((165 + 15) * 60e3); await at((165 + 16) * 60e3); await at((165 + 30) * 60e3); await at((165 + 31) * 60e3); await at((165 + 45) * 60e3)
  check('failed checks are tried again every 15 min, never in a loop; the list stays fresh within the hour, said as late', reads.check === c0 + 3 && fresh() && st().last_read_failed === true && reads.full === 5)
  await at((165 + 61) * 60e3)
  check('past an hour without a good check the list is not fresh (fail closed), with no full read made', !fresh() && reads.full === 5)
  world.checkFails = false
  await at((165 + 76) * 60e3)
  check('...the next good check with equal lengths makes it fresh again: the list is the confirmed one, unchanged', fresh() && reads.full === 5)

  console.log('24 hours')
  const f0 = reads.full, base = (165 + 76) * 60e3, lastFull = st().read_at
  let gap = 0, readAtMin = null
  // Fresh is asked before each tick's refresh: what a caller sees while the day's read is still on its way.
  for (let m = 15; m <= 24 * 60; m += 15) { clk.t = T0 + base + m * 60e3; if (!fresh()) gap++; await c.refresh(); if (readAtMin === null && reads.full > f0) readAtMin = (clk.t - Date.parse(lastFull)) / 60e3 }
  check('a full read once the last one is 23 hours old, whatever the checks say, and only one in the day', reads.full === f0 + 1 && fresh() && readAtMin >= 23 * 60 && readAtMin < 23 * 60 + 15, JSON.stringify({ reads, readAtMin }))
  check('...so the daily read lands while the list is still fresh: no tick of the day without a fresh list', gap === 0, String(gap))
  world.readFails = true; world.checkFails = false
  const t24 = clk.t
  for (let m = 15; m <= 24 * 60 + 15; m += 15) await at(t24 - T0 + m * 60e3)
  check('a list whose full reads fail is not fresh past 24 hours, though every check found its lengths', !fresh())

  console.log('a check never makes a list')
  {
    let r = 0, k = 0
    const dir2 = path.join(tmp, 'chk2'), clk2 = { t: T0 }
    const never = createCoLists({ chainIds: { base: 8453 }, fetchImpl: null, now: () => clk2.t, dir: dir2,
      readers: { dinari: async () => { r++; throw new Error('dinari: x read the list and no node of another operator confirmed it') } },
      checkers: { dinari: async (f, o) => { k++; return { dShares: 3, wrapped: 3, block: 400, time: o.now() } } } })
    for (let m = 0; m <= 120; m += 15) { clk2.t = T0 + m * 60e3; await never.refresh() }
    check('a list never confirmed is never fresh, and no check is made in place of its full read', never.freshOf('base').fresh.length === 0 && k === 0 && r === 9 && !fs.existsSync(path.join(dir2, 'co-list-base-dinari.json')), JSON.stringify({ r, k }))
  }
  {
    // A node behind the confirmed read: its lengths say nothing about now.
    const dir3 = path.join(tmp, 'chk3'), clk3 = { t: T0 }
    const behind = createCoLists({ chainIds: { base: 8453 }, fetchImpl: null, now: () => clk3.t, dir: dir3,
      readers: { dinari: async () => { const x = list(6, 500); x.lengths = { dShares: 3, wrapped: 3 }; return x } },
      checkers: { dinari: async (f, o) => ({ dShares: 3, wrapped: 3, block: 499, time: o.now() }) } })
    await behind.refresh()
    for (let m = 15; m <= 75; m += 15) { clk3.t = T0 + m * 60e3; await behind.refresh() }
    check("a check from a node whose finalized block is behind the list's read is a failed check: not fresh after the hour", behind.freshOf('base').fresh.length === 0 && behind.status()[0].last_read_failed === true)
  }

  {
    // A stuck or lagging node (outside audit, 10.12): it may not stamp a check, and the change check is told the floor.
    const dir5 = path.join(tmp, 'chk5'), clk5 = { t: T0 }
    const ans = { block: 520, lag: 20 * 60e3 }, seen = []
    const lag = createCoLists({ chainIds: { base: 8453 }, fetchImpl: null, now: () => clk5.t, dir: dir5,
      readers: { dinari: async () => { const x = list(6, 500); x.lengths = { dShares: 3, wrapped: 3 }; return x } },
      checkers: { dinari: async (f, o) => { seen.push(o); return { dShares: 3, wrapped: 3, block: ans.block, time: o.now() - ans.lag } } } })
    await lag.refresh()
    clk5.t = T0 + 15 * 60e3; await lag.refresh()
    const good = lag.status()[0].length_checked_at
    check('a check is told the floor (the read, then the last check) and the lag bound', seen[0].minBlock === 500 && seen[0].maxLagS === 45 * 60 && good === new Date(clk5.t).toISOString() && lag.status()[0].length_checked_block === 520, JSON.stringify(seen[0]))
    ans.block = 510
    clk5.t = T0 + 30 * 60e3; await lag.refresh()
    check("a check whose block is below the last check's is refused: nothing stamped, said as a failed check", seen[1].minBlock === 520 && lag.status()[0].length_checked_at === good && lag.status()[0].length_checked_block === 520 && lag.status()[0].last_read_failed === true, JSON.stringify(lag.status()[0]))
    ans.block = 540; ans.lag = 50 * 60e3
    clk5.t = T0 + 45 * 60e3; await lag.refresh()
    check('a check whose finalized block is older than the bound is refused: nothing stamped', lag.status()[0].length_checked_at === good && lag.status()[0].last_read_failed === true, JSON.stringify(lag.status()[0]))
    for (let m = 60; m <= 90; m += 15) { clk5.t = T0 + m * 60e3; await lag.refresh() }
    check('...so a stuck node answering "unchanged" keeps no list fresh past the hour', lag.freshOf('base').fresh.length === 0)
    ans.lag = 20 * 60e3
    clk5.t = T0 + 105 * 60e3; await lag.refresh()
    check('...an honest node again renews it', lag.freshOf('base').fresh.length === 1 && lag.status()[0].length_checked_block === 540)
  }

  console.log('a restart keeps both clocks')
  {
    const dir4 = path.join(tmp, 'chk4'), clk4 = { t: T0 }
    let r = 0, k = 0
    const o = { chainIds: { base: 8453 }, fetchImpl: null, now: () => clk4.t, dir: dir4,
      readers: { dinari: async () => { r++; const x = list(6, 600); x.lengths = { dShares: 3, wrapped: 3 }; return x } },
      checkers: { dinari: async (f, o) => { k++; return { dShares: 3, wrapped: 3, block: 610, time: o.now() } } } }
    await createCoLists(o).refresh()
    clk4.t = T0 + 15 * 60e3; const first = createCoLists(o); await first.refresh()
    check('a restart is not a full read: the kept list is checked when its check is due', r === 1 && k === 1 && first.freshOf('base').fresh.length === 1)
    clk4.t = T0 + 20 * 60e3; const again = createCoLists(o); await again.refresh()
    check('...and not checked again before its check interval, counted from the last check kept on disk', r === 1 && k === 1 && again.status()[0].length_checked_at === new Date(T0 + 15 * 60e3).toISOString())
    clk4.t = T0 + 3 * 3600e3
    check('...a kept list whose last check is over an hour old is not loaded', createCoLists({ ...o, readers: { dinari: async () => new Promise(() => {}) } }).freshOf('base').fresh.length === 0)
  }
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
  tryWith((b) => { b.read_at = new Date(T0 - 25 * 3600e3).toISOString(); b.length_checked_at = new Date(T0).toISOString() }, 'a full read over 24 h old, though its last change check is recent')
  tryWith((b) => { b.length_checked_at = new Date(T0 + 3600e3).toISOString() }, 'a length check ahead of the clock')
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
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots, fetchImpl, now: () => clock.t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'site', 'at'),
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
