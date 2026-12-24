// @ts-check
// apps/bounded-page-cache.test.mjs: a page is built once per generation of its inputs (and never kept past the safety
// cap), at most `max` pages and `maxBytes` bytes are kept, the least recently used goes first, and a page larger than
// the whole budget is served but never kept.
// Run: node apps/bounded-page-cache.test.mjs
import { createPageCache } from './bounded-page-cache.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {boolean} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

let t = 0
/** @type {boolean[]} */
const seen = []
const c = createPageCache({ max: 2, maxBytes: 1e6, ttlMs: 1000, now: () => t, seen: (h) => seen.push(h) })
let builds = 0
/** @param {string} k */
const build = (k) => () => { builds++; return `<p>${k} ${builds}</p>` }

const a1 = c.get('a', build('a'))
const a2 = c.get('a', build('a'))
check('a page is built once, then served as built', a1 === a2 && builds === 1 && seen.join() === 'false,true')
t = 1000
check('...until it is older than the ttl', c.get('a', build('a')) !== a1 && builds === 2)
c.get('b', build('b'))
c.get('a', build('a')) // a is now the most recently used
c.get('c', build('c')) // past max: b, the least recently used, goes
check('never more than max pages', c.size === 2)
const before = builds
c.get('a', build('a'))
check('the least recently used goes first, the one just read stays', builds === before)
c.get('b', build('b'))
check('...so the dropped one is built again', builds === before + 1)

// Bytes (pre-merge audit, 08.12): pages differ in size a hundredfold, so a count alone is no bound on memory.
/** @param {number} n @param {string} [ch] */
const big = (n, ch = 'x') => () => ch.repeat(n)
const b = createPageCache({ max: 100, maxBytes: 1000, ttlMs: 1e9, now: () => 0 })
b.get('p1', big(400)); b.get('p2', big(400))
check('pages are counted in bytes', b.bytes === 800 && b.size === 2)
b.get('p3', big(400))
check('never more than maxBytes, the least recently used out first', b.bytes <= 1000 && b.size === 2 && b.bytes === 800)
let built = 0
const p3 = () => { built++; return 'x'.repeat(400) }
b.get('p3', p3)
check('...the one just added stays', built === 0)
b.get('huge', big(5000))
check('a page larger than the whole budget is served, never kept, and drops nothing', b.size === 2 && b.bytes === 800 && b.get('huge', big(5000)).length === 5000)
const u = createPageCache({ max: 10, maxBytes: 10, ttlMs: 1e9, now: () => 0 })
u.get('u', big(3, 'é'))
check('bytes are UTF-8 bytes, not characters', u.bytes === 6)
t = 0
const r = createPageCache({ max: 10, maxBytes: 100, ttlMs: 10, now: () => t })
r.get('k', big(50)); t = 20; r.get('k', big(60))
check('a page built again replaces its bytes, never adds to them', r.bytes === 60 && r.size === 1)

let threw = 0
try { createPageCache({ max: 0, maxBytes: 1, ttlMs: 1, now: () => 0 }) } catch (_) { threw++ }
// @ts-expect-error: the byte bound left out on purpose
try { createPageCache({ max: 1, ttlMs: 1, now: () => 0 }) } catch (_) { threw++ }
check('a cache with no bound, in pages or bytes, is refused', threw === 2)

// ── Kept by inputs, not by a short clock (23.12) ──────────────────────────────────────────────────────────────────
// The generation names the state of the data a page is built from; it is part of every key.
{
  let gen = 0, clock = 0, n = 0
  /** @type {boolean[]} */
  const hits = []
  const g = createPageCache({ max: 4, maxBytes: 1e6, ttlMs: 600e3, now: () => clock, generation: () => gen, seen: (h) => hits.push(h) })
  /** @param {string} k */
  const page = (k) => () => `<p>${k} ${++n}</p>`
  const first = ['a', 'b', 'c'].map((k) => g.get(k, page(k)))
  clock = 299e3 // a long while within one cycle: far past the old 30-second clock
  const again = ['a', 'b', 'c'].map((k) => g.get(k, page(k)))
  check('same inputs within one cycle: a hit, however long since the build', n === 3 && again.every((h, i) => h === first[i]) && hits.slice(-3).every(Boolean))
  gen++ // a refresh
  const after = ['a', 'b', 'c'].map((k) => g.get(k, page(k)))
  check('a refresh invalidates every cached page', n === 6 && after.every((h, i) => h !== first[i]) && hits.slice(-3).every((h) => !h))
  check('...and the new builds are hits until the next one', g.get('a', page('a')) === after[0] && n === 6)
  check('the bound holds across generations: the old builds go first', g.size === 4 && g.bytes > 0)
  for (let i = 0; i < 10; i++) { gen++; g.get('a', page('a')); g.get('b', page('b')) }
  check('...however many refreshes pass', g.size <= 4)

  // The safety cap: a refresh that stalls never keeps a page past ttlMs.
  const before = n
  const k = g.get('k', page('k'))
  clock += 599e3
  check('a page is kept up to the cap while no refresh comes', g.get('k', page('k')) === k && n === before + 1)
  clock += 1e3
  check('the safety cap: a page older than ttlMs is built again with no refresh', g.get('k', page('k')) !== k && n === before + 2)
  // A call may ask for a shorter time (a page that also reads files no generation follows), never a longer one.
  const s1 = g.get('s', page('s'), 30e3)
  clock += 29e3
  check('a call asking 30 s keeps its page 30 s', g.get('s', page('s'), 30e3) === s1)
  clock += 1e3
  const s2 = g.get('s', page('s'), 30e3)
  check('...and builds it again after', s2 !== s1)
  clock += 700e3
  check('...a call asking longer than the cap gets the cap', g.get('s', page('s'), 3600e3) !== s2)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
