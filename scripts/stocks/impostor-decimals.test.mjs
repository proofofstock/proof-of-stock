// scripts/stocks/impostor-decimals.test.mjs: the look-alikes' decimals, read from the chain for the impostor token list
// (/tokenlist-impostors.json names a token only with its decimals, and most look-alikes have no pool in the pool book).
// What is held: only the public window is asked; never more than the budget per run, and never past the hard cap; an
// address that did not answer waits before it is asked again and is given up on after a few tries; the file keeps only
// what is on the list now; a chain that cannot be reached changes nothing it knew and says so. Synthetic data.
//
// Run: node scripts/stocks/impostor-decimals.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fillDecimals, toAsk, readDecimalsFile, decimalsGap, DECIMALS_FILE, DECIMALS_MAX_BUDGET, RETRY_AFTER_MS, RETRY_TRIES } from './impostor-decimals.mjs'
import { ONCHAIN } from './onchain-pools.mjs'
import { fakeChain } from './test-fake-chain.mjs'
import { PUBLIC_WINDOW_DAYS } from '../../apps/stocks-impostors-public.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const w = (n) => BigInt(n).toString(16).padStart(64, '0')
const DAY = 86400e3
const NOW = Date.parse('2026-12-18T12:00:00Z')
const addr = (i) => '0x' + i.toString(16).padStart(40, '0')
const item = (i, ageDays = 1) => ({ address: addr(i), symbol: 'NVDAc', first_seen_at: new Date(NOW - ageDays * DAY).toISOString() })

console.log('what is asked')
{
  const empty = { decimals: {}, failed: {} }
  const items = [item(1), item(2, PUBLIC_WINDOW_DAYS + 1), item(3), item(4), item(5)]
  check('only the public window', !toAsk({ items, file: empty, now: NOW, budget: 100 }).includes(addr(2)))
  check('never more than the budget', toAsk({ items, file: empty, now: NOW, budget: 2 }).length === 2)
  check('an address already known is not asked again', !toAsk({ items, file: { decimals: { [addr(1)]: 18 }, failed: {} }, now: NOW, budget: 100 }).includes(addr(1)))
  const waiting = { decimals: {}, failed: { [addr(3)]: { tries: 1, at: NOW - RETRY_AFTER_MS + 60e3 }, [addr(4)]: { tries: 1, at: NOW - RETRY_AFTER_MS - 60e3 }, [addr(5)]: { tries: RETRY_TRIES, at: NOW - 30 * DAY } } }
  const a = toAsk({ items, file: waiting, now: NOW, budget: 100 })
  check('a failed address waits before it is asked again, and is given up on after its tries', !a.includes(addr(3)) && a.includes(addr(4)) && !a.includes(addr(5)), JSON.stringify(a))
}

console.log('what the list lacks: one predicate for the page and the alert')
{
  const items = [item(1), item(2), item(3), item(4)]
  const g = decimalsGap({ items, known: (a) => a === addr(1), failed: { [addr(2)]: { tries: RETRY_TRIES, at: NOW }, [addr(3)]: { tries: 1, at: NOW } } })
  check('known is not lacking; given up after its tries is given_up; a failed one still to retry, and one never asked, wait', g.waiting === 2 && g.given_up === 1, JSON.stringify(g))
  check('...nothing lacking: zero and zero', JSON.stringify(decimalsGap({ items, known: () => true })) === JSON.stringify({ waiting: 0, given_up: 0 }))
}

console.log('reading the chain')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'impdec-'))
  const chain = fakeChain({ rpc: ONCHAIN.base.rpc })
  chain.set(addr(1), '0x313ce567', w(18))
  chain.set(addr(2), '0x313ce567', w(6))
  // addr(3) has no decimals(): it fails and waits.
  const fetchImpl = chain.fetch(async () => new Response('', { status: 404 }))
  const items = [item(1), item(2), item(3)]
  const r = await fillDecimals({ root, chain: 'base', items, now: NOW, budget: 10, fetchImpl })
  const f = readDecimalsFile(root)
  check('what answers is kept, what does not is counted as a try', r.asked === 3 && r.read === 2 && r.failed === 1 && f.decimals[addr(1)] === 18 && f.decimals[addr(2)] === 6 && f.failed[addr(3)].tries === 1 && !r.error, JSON.stringify(r))
  const again = await fillDecimals({ root, chain: 'base', items, now: NOW + 60e3, budget: 10, fetchImpl })
  check('the next run asks nothing: the known are kept, the failed one waits', again.asked === 0 && again.known === 2, JSON.stringify(again))
  const huge = await fillDecimals({ root, chain: 'base', items: Array.from({ length: DECIMALS_MAX_BUDGET + 50 }, (_, i) => item(1000 + i)), now: NOW, budget: 1e9, fetchImpl: async () => new Response('', { status: 503 }) })
  check('a budget past the hard cap is cut to the cap', huge.asked === DECIMALS_MAX_BUDGET, String(huge.asked))
  check('...and the file keeps only what is on the list now', readDecimalsFile(root).decimals[addr(1)] === undefined)
  // The chain down: what was known stays, and the run says why it read nothing.
  await fillDecimals({ root, chain: 'base', items, now: NOW + 7 * 3600e3, budget: 10, fetchImpl })
  const before = fs.readFileSync(path.join(root, 'stock-peg', DECIMALS_FILE), 'utf8')
  const down = await fillDecimals({ root, chain: 'base', items: [...items, item(9)], now: NOW + 8 * 3600e3, budget: 10, fetchImpl: async () => new Response('', { status: 503 }) })
  const after = readDecimalsFile(root)
  check('...the run that reached the chain is dated, and what is still to read in the window is counted (the one waiting a retry included)', f.ok_at === new Date(NOW).toISOString() && f.error === null && r.waiting === 1 && f.waiting === 1, JSON.stringify([f.ok_at, f.error, r.waiting]))
  check('...a failed run keeps the last good date and says its error, for /api/status and stp-health', after.ok_at === JSON.parse(before).ok_at && after.ok_at !== null && typeof after.error === 'string' && after.error.length > 0 && after.waiting >= 1, JSON.stringify([after.ok_at, after.error, after.waiting]))
  check('the chain unreachable: nothing known is lost, no try is counted, and the error is said', down.error && down.read === 0 && after.decimals[addr(1)] === 18 && JSON.stringify(after.decimals) === JSON.stringify(JSON.parse(before).decimals) && after.failed[addr(9)] === undefined, JSON.stringify(down))
  let keyedAsked = 0
  const viaPublic = await fillDecimals({ root: path.join(root, 'pub'), chain: 'base', items: [item(1)], now: NOW, budget: 10, fetchImpl: chain.fetch(async () => { keyedAsked++; return new Response('', { status: 404 }) }) })
  process.env.STP_RPC_BASE = 'https://keyed.example'
  const viaPublic2 = await fillDecimals({ root: path.join(root, 'pub2'), chain: 'base', items: [item(1)], now: NOW, budget: 10, fetchImpl: chain.fetch(async () => { keyedAsked++; return new Response('', { status: 404 }) }) })
  delete process.env.STP_RPC_BASE
  check('the public node only, even where the host has a keyed node set', viaPublic.read === 1 && viaPublic2.read === 1 && keyedAsked === 0, JSON.stringify([viaPublic, viaPublic2, keyedAsked]))
  const noRpc = await fillDecimals({ root, chain: 'nowhere', items: [item(9)], now: NOW, budget: 10, fetchImpl })
  check('a chain with no node: an error, never a guess', noRpc.error && noRpc.read === 0)
  // Two writers: a backfill by hand renames its file while the hourly run is reading the chain. The hourly run keeps what
  // the backfill read about the addresses it did not ask itself.
  {
    const r2 = path.join(root, 'two')
    let slow = null
    const gate = new Promise((res) => { slow = res })
    const hourly = fillDecimals({ root: r2, chain: 'base', items: [item(1), item(2)], now: NOW, budget: 1, fetchImpl: async (u, o) => { await gate; return fetchImpl(u, o) } })
    await fillDecimals({ root: r2, chain: 'base', items: [item(1), item(2)], now: NOW, budget: 10, fetchImpl })
    slow()
    await hourly
    const both = readDecimalsFile(r2)
    check('the later rename keeps the other writer\'s reads of the addresses it did not ask', both.decimals[addr(1)] === 18 && both.decimals[addr(2)] === 6, JSON.stringify(both.decimals))
    const dead = path.join(r2, 'stock-peg', `${DECIMALS_FILE}.1.x.tmp`)
    fs.writeFileSync(dead, '{')
    fs.utimesSync(dead, new Date(NOW - 2 * 3600e3), new Date(NOW - 2 * 3600e3))
    const fresh = path.join(r2, 'stock-peg', `${DECIMALS_FILE}.2.y.tmp`)
    fs.writeFileSync(fresh, '{')
    fs.utimesSync(fresh, new Date(NOW), new Date(NOW))
    await fillDecimals({ root: r2, chain: 'base', items: [item(1), item(2)], now: NOW, budget: 10, fetchImpl })
    check('a tmp file an hour old or more, left by a writer that died, is removed; a fresh one is not', !fs.existsSync(dead) && fs.existsSync(fresh))
  }
  fs.writeFileSync(path.join(root, 'stock-peg', DECIMALS_FILE), JSON.stringify({ decimals: { [addr(1)]: 300, [addr(2)]: 6, nope: 1 }, failed: { [addr(3)]: { tries: 'x' } } }))
  const bad = readDecimalsFile(root)
  check('the file read back: only addresses with a uint8, only well-formed tries', JSON.stringify({ decimals: bad.decimals, failed: bad.failed }) === JSON.stringify({ decimals: { [addr(2)]: 6 }, failed: {} }) && bad.ok_at === null && bad.error === null, JSON.stringify(bad))
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
