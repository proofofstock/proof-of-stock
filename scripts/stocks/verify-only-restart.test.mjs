// @ts-check
// scripts/stocks/verify-only-restart.test.mjs: what a restart of the site does to the tokens the nodes disagree about. The
// next run takes them over from the file the one before left, and one is over only when two nodes have said the same of it
// since. The suite's world is scripts/lib/test-verify-only.mjs: made-up nodes, time turned by hand, no network.
//
// Run: node scripts/stocks/verify-only-restart.test.mjs
import fs from 'node:fs'
import { stopAtExpect } from '../lib/stop-at-expect.mjs'
import { memoryDir } from '../lib/test-memory-files.mjs'
// First of the service's modules: it switches both chains on before the chain table is read.
import { server, settled, short, addressOf, MIN, H } from '../lib/test-verify-only.mjs'

const { healthFile, disputesBefore, fingerprint, DISPUTES_MAX } = await import('../../apps/verify-only-health.mjs')

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 900) : '')
  console.log(line); stopAtExpect(line)
}
const OPEN = /ALERT .*no two nodes have said the same/, OVER = /RESOLVED .*no disagreement between the nodes is open/
/** The messages about nodes that disagree, since the last look. @param {{ told: () => string[] }} s */
const about = (s) => s.told().filter((x) => OPEN.test(x) || OVER.test(x))
/** Node 2 silent, node 1 with a symbol of its own for the token 3 while `apart()`. @param {() => boolean} apart */
const oneApart = (apart) => (/** @type {number} */ node, /** @type {number} */ k) => (node === 2 ? null : node === 1 && k === 3 && apart() ? { symbol: 'Zz' } : {})
const T3 = { named: true, dispute: [addressOf('solana', 3)] }

console.log('restarted every twenty hours')
for (const chain of /** @type {const} */ (['solana', 'bsc'])) {
  // Never up for a whole day, as with a deploy a day.
  const s = await settled(chain, 8, { named: true, seed: 7 })
  let apart = true
  s.w.says = oneApart(() => apart)
  /** Days of twenty hours, no more of them than it takes. @param {number} n @param {number} [enough] */
  const days = async (n, enough = Infinity) => { /** @type {string[]} */ const m = []; for (let i = 0; i < n && m.length < enough; i++) { await s.go(20 * H); m.push(...about(s)); s.restart() } return m }
  const open = [...await days(6, 1), ...await days(2)]
  check(`in the middle of a disagreement (${chain}): one message, and never that it is over`, open.length === 1 && OPEN.test(open[0]) && /\(T3\)/.test(open[0]), short(open))
  apart = false
  const over = await days(2)
  check(`...it ends, by one line (${chain})`, over.length === 1 && OVER.test(over[0]), short(over))
  apart = true
  const again = await days(6, 1)
  check(`...and the next one is told again (${chain})`, again.length === 1 && OPEN.test(again[0]) && /\(T3\)/.test(again[0]), short(again))
}

console.log('one taken over')
{
  const s = server('solana', 8, T3)
  s.w.says = () => null
  await s.go(2 * H)
  const mute = about(s)
  check('is no reading: with every node silent it stays open, and the token has no verdict', mute.length === 1 && OPEN.test(mute[0]) && s.ask(3).listed === undefined && s.ask(3).reason !== undefined, short(mute) + JSON.stringify(s.ask(3)).slice(0, 200))
  s.w.says = oneApart(() => true)
  await s.go(5 * H)
  const one = s.split()
  check('and in dispute again is one token, counted and named once', about(s).length === 0 && one?.detail.tokens === 1 && JSON.stringify(one.detail.symbols) === '["T3"]' && JSON.stringify(one.detail.ids) === JSON.stringify([fingerprint(s.address(3))]), JSON.stringify(one))
  s.w.says = () => ({})
  await s.go(H)
  check('...and over when two nodes say the same', OVER.test(about(s).join()))
}
{
  const s = server('solana', 8, T3)
  s.w.says = (node) => (node === 2 ? null : { paused: node === 1 })
  await s.go(4 * H)
  const m = about(s)
  check('two nodes that differ on whether it is paused have not said the same', m.length === 1 && OPEN.test(m[0]), short(m))
}
{
  const s = server('solana', 8, T3)
  s.w.says = (_node, k) => (k === 3 ? { symbol: null } : {})
  await s.go(2 * H)
  const m = about(s)
  check('two nodes that give no symbol have said nothing of it', m.length === 1 && OPEN.test(m[0]), short(m))
}
{
  // One node alone, then none for a day, then another alone with the same word.
  const s = server('solana', 8, T3)
  s.w.says = (node) => (node === 0 ? {} : null)
  await s.go(6 * H)
  const lone = about(s), soon = s.asks.get(s.address(3)) || 0
  await s.go(18 * H)
  const day = s.asks.get(s.address(3)) || 0
  check('one node that says the same all day ends nothing', lone.length === 1 && OPEN.test(lone[0]) && about(s).length === 0, short(lone))
  s.w.says = () => null
  await s.go(24 * H + 15 * MIN)
  s.w.says = (node) => (node === 1 ? {} : null)
  await s.go(2 * H)
  const late = about(s)
  check('...nor does another that says it more than a day after', late.length === 0, short(late))
  // Solana's contracts are read every half an hour anyway; BNB Chain's twice a day.
  const b = server('bsc', 8, { named: true, dispute: [addressOf('bsc', 3)] })
  b.w.says = (node) => (node === 0 ? {} : null)
  await b.go(3 * H)
  const first = b.asks.get(b.address(3)) || 0
  await b.go(21 * H)
  const rest = (b.asks.get(b.address(3)) || 0) - first
  check('it is asked about every ten minutes for three hours, and then once an hour', first >= 16 && first <= 19 && rest >= 19 && rest <= 22 && soon > 0 && day > soon, [first, rest, soon, day].join())
}
{
  // A second word asked for in the same read counts: the node every read begins with is the one, the second is asked after it.
  const s = server('solana', 8, T3)
  s.w.first = 0
  s.w.says = (node, k) => (node === 1 && k === 3 ? { symbol: 'T3', paused: true } : node === 2 && k === 3 ? { paused: true } : {})
  await s.go(15 * MIN)
  s.w.first = 1
  await s.go(H)
  const m = about(s)
  check('a second word asked for in the same read counts', m.length === 2 && OVER.test(m[1]), short(m))
}

console.log('the issuers\' lists')
{
  const s = server('bsc', 8, { named: true, dispute: [addressOf('bsc', 3), addressOf('bsc', 1000)] })
  s.w.ondoUp = false
  s.w.says = (_node, k) => (k === 3 ? { symbol: null } : {})
  await s.go(2 * H)
  const a = s.split()?.detail.tokens
  s.w.listUp = false; s.w.ondoUp = true; s.restart()
  await s.go(3 * H)
  const m = about(s)
  check('while a list is not read, a token of it stays in dispute', a === 2 && s.split()?.detail.tokens !== undefined && m.length === 1 && OPEN.test(m[0]), short(m) + JSON.stringify([a, s.split()]))
}
{
  const s = server('solana', 8, { named: true, dispute: [addressOf('solana', 7)] })
  s.w.says = (node) => (node === 0 ? {} : null)
  await s.go(2 * H)
  const kept = about(s)
  s.w.listed = 7
  await s.go(4 * H)
  const off = about(s)
  check('one that the issuer no longer lists is over', kept.length === 1 && OPEN.test(kept[0]) && off.length === 1 && OVER.test(off[0]), short([...kept, ...off]))
}

console.log('the word of the run before')
{
  const s = server('solana', 8, T3), file = healthFile(s.dir)
  await s.go(5 * MIN)
  fs.writeFileSync(file, '{"schema":1,"at":'); s.restart()
  s.w.says = oneApart(() => true)
  await s.go(5 * H)
  const told = about(s)
  s.w.says = () => ({})
  await s.go(7 * H); s.restart(); await s.go(11 * H)
  const wait = about(s)
  await s.go(3 * H)
  const done = about(s)
  check('none that can be read: a day of waiting, which a restart does not begin again', told.length === 1 && OPEN.test(told[0]) && wait.length === 0 && done.length === 1 && OVER.test(done[0]), short([...told, ...wait, ...done]))
}
{
  const dir = memoryDir(), id = fingerprint('a'), DAY = 24 * H, now = 1e12
  const was = (/** @type {unknown} */ split, /** @type {unknown} */ since = 5, at = now - 1) => { fs.writeFileSync(healthFile(dir), JSON.stringify({ schema: 1, at, started_at: 1, chains: { bsc: split === undefined ? {} : { split } }, disputes_since: { bsc: since } })); return disputesBefore(dir, 'bsc', now) }
  const bad = (/** @type {unknown} */ ids) => ({ bad_since: 1, good_since: null, detail: { ids } })
  check('taken whole', JSON.stringify([was(bad([id])), was({ bad_since: null, good_since: 1, detail: { ids: [] } }), was(undefined)]) === JSON.stringify([{ ids: [id], since: 5 }, { ids: [], since: 5 }, { ids: [], since: 5 }]))
  check('...or not at all', [was(bad(undefined)), was(bad([])), was(bad([id, 7])), was(bad(['0x1'])), was(bad(Array.from({ length: DISPUTES_MAX + 1 }, () => id))), was({ bad_since: null, good_since: 1, detail: { ids: [id] } }), was(bad([id]), now + 1), was(bad([id]), 'x'), disputesBefore(dir, 'solana', now), disputesBefore(null, 'bsc', now), disputesBefore(memoryDir(), 'bsc', now)].every((x) => x === null))
  check('...and not when it is more than a day old', was(bad([id]), 5, now - DAY) !== null && was(bad([id]), 5, now - DAY - 1) === null)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
