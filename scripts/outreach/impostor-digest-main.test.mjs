// @ts-check
// scripts/outreach/impostor-digest-main.test.mjs: the digest's command, main(), against a local server (review, 22.12:
// "no test on main() and the network"). Pins:
//   - a 500, a cut JSON, a page of HTML for JSON, or no answer in time: an error, and nothing written;
//   - a chain answering with its error: the issue is written, the chain named as not read;
//   - the API and the /impostors page disagreeing on the count: no issue, read again;
//   - --date: today's UTC day only, another day only with --force (and then marked forced), never a day that is no day;
//   - the issue records where and when it was read.
//
// Synthetic answers only. Run: node scripts/outreach/impostor-digest-main.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { main } from './impostor-digest.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = undefined) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-22T13:00:00Z')
const iso = (/** @type {number} */ msAgo) => new Date(NOW - msAgo).toISOString()
const chain = (/** @type {number} */ k) => ({ generated_at: iso(3600e3), listed: 100 * k, published: 100 * k, new_last_7_days: 10 * k, window_days: 14, in_window: 15 * k,
  bought: { buyers: 40 * k, buyers_distinct: true, likely_real_buyers: 30 * k, likely_real_distinct: true, likely_real_usd: 12345.67 * k, likely_real_pending: 0, reading_history: 0, as_of: iso(1800e3) } })
const API = { chains: { base: chain(2), robinhood: chain(3) } }
const page = (/** @type {number} */ listed) => `<button data-share-text="Impostor Report: ${listed.toLocaleString('en-US')} contracts pose as issuer stock tokens on Base and Robinhood Chain. Most copied: $NVDA $TSLA. Check the contract, not the name." hidden>`

/** @typedef {() => ([number, string, string] | null)} Answer */
/** What the server answers, set per case. @type {{ api: Answer, page: Answer }} */
let mode = { api: () => [200, 'application/json', JSON.stringify(API)], page: () => [200, 'text/html', page(500)] }
const server = http.createServer((req, res) => {
  const f = req.url === '/api/impostors' ? mode.api : req.url === '/impostors' ? mode.page : null
  /** @type {[number, string, string] | null} */
  const r = f ? f() : [404, 'text/plain', 'no']
  if (r === null) return // never answers
  res.writeHead(r[0], { 'content-type': r[1] }); res.end(r[2])
})
await new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(undefined)))
const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'digest-main-'))
const draw = (/** @type {unknown} */ _d, /** @type {string} */ dir) => { for (const f of ['card-x.png', 'card-square.png']) fs.writeFileSync(path.join(dir, f), Buffer.alloc(2000)) }
const run = async (/** @type {string[]} */ extra = [], o = {}) => {
  /** @type {string[]} */
  const warned = []
  // A command that never ends is a failure of its own, not a hang of this test.
  let stop
  const deadline = new Promise((_, no) => { stop = setTimeout(() => no(new Error('the command did not end within 5 s')), 5000) })
  try { return { dir: await Promise.race([main(['--origin', origin, '--out', out, ...extra], { draw, clock: () => NOW, timeoutMs: 500, warn: (/** @type {string} */ s) => warned.push(s), ...o }), deadline]), warned } } catch (e) { return { error: String(e instanceof Error ? e.message : e), warned } } finally { clearTimeout(stop) }
}
const issues = () => fs.readdirSync(out).filter((x) => !x.startsWith('.'))
const clean = () => { for (const x of fs.readdirSync(out)) fs.rmSync(path.join(out, x), { recursive: true, force: true }) }

try {
  console.log('a broken answer writes nothing')
  for (const [what, api, want] of /** @type {[string, Answer, string][]} */ ([
    ['a 500', () => [500, 'text/plain', 'oops'], '/api/impostors: 500'],
    ['a 503', () => [503, 'application/json', '{"chains":{}}'], '/api/impostors: 503'],
    ['a JSON cut short', () => [200, 'application/json', JSON.stringify(API).slice(0, 40)], 'not JSON'],
    ['a page of HTML for JSON', () => [200, 'text/html', '<!doctype html><title>Not found</title>'], 'not JSON'],
    ['JSON with no chains', () => [200, 'application/json', '{"error":"x"}'], 'no chains'],
    ['no answer in time', () => null, 'aborted'],
    ['a chain without the published count', () => [200, 'application/json', JSON.stringify({ chains: { base: { ...chain(2), published: undefined }, robinhood: chain(3) } })], 'no published count'],
  ])) {
    mode = { ...mode, api }
    const r = await run()
    check(`${what}: an error, and no issue written`, r.error && r.error.toLowerCase().includes(want.toLowerCase()) && !issues().length && !fs.readdirSync(out).some((x) => x.startsWith('.draft')), r.error)
  }
  mode = { api: () => [200, 'application/json', JSON.stringify(API)], page: () => [500, 'text/html', 'x'] }
  check('the /impostors page failing: an error, and no issue', (await run()).error?.includes('/impostors: 500') && !issues().length)

  console.log('the page and the answer must agree')
  mode = { api: () => [200, 'application/json', JSON.stringify(API)], page: () => [200, 'text/html', page(499)] }
  const dis = await run()
  check('the page shows another count than the API: no issue, read again', dis.error?.includes('/impostors shows 499 look-alikes, /api/impostors 500') && !issues().length, dis.error)
  mode = { api: () => [200, 'application/json', JSON.stringify(API)], page: () => [200, 'text/html', '<html></html>'] }
  check('a page without its share text: no issue', (await run()).error?.includes('/impostors shows no look-alikes') && !issues().length)

  console.log('a whole issue')
  mode = { api: () => [200, 'application/json', JSON.stringify(API)], page: () => [200, 'text/html', page(500)] }
  const ok = await run()
  const sum = ok.dir ? JSON.parse(fs.readFileSync(path.join(ok.dir, 'summary.json'), 'utf8')) : {}
  check('written under today\'s UTC day, with where and when it was read', ok.dir === path.join(out, '2026-12-22') && sum.origin === origin && sum.builtAt === new Date(NOW).toISOString() && sum.forced === undefined, ok.error || JSON.stringify(sum))
  const post = ok.dir ? fs.readFileSync(path.join(ok.dir, 'post-en.md'), 'utf8') : ''
  check('the post as of the oldest data, the figures read', post.startsWith('Impostor Report as of Dec 22, 12:00 UTC') && post.includes('500 look-alike stock tokens on Base and Robinhood Chain, 50 flagged this week; none authorized.') && post.includes('\n90+ likely real buyers paid $61K+ for them.') && post.includes('Most copied: $NVDA $TSLA'), post)
  clean()

  console.log('a chain not read')
  mode = { api: () => [200, 'application/json', JSON.stringify({ chains: { base: chain(2), robinhood: { error: 'not generated yet' } } })], page: () => [200, 'text/html', page(200)] }
  const half = await run()
  const halfPost = half.dir ? fs.readFileSync(path.join(half.dir, 'post-en.md'), 'utf8') : ''
  check('a chain answering its error: the issue is written, the chain named, its figures left out', halfPost.includes('200 look-alike stock tokens on Base,') && halfPost.includes('Robinhood Chain: not read, not counted.'), half.error || halfPost)
  clean()
  mode = { api: () => [200, 'application/json', JSON.stringify({ chains: { base: { error: 'x' }, robinhood: { error: 'y' } } })], page: () => [200, 'text/html', page(0)] }
  check('no chain read: no issue', (await run()).error?.includes('no chain\'s look-alike list was read') && !issues().length)
  mode = { api: () => [200, 'application/json', JSON.stringify({ chains: { ...API.chains, solana: chain(1) } })], page: () => [200, 'text/html', page(500)] }
  const extra = await run()
  check('a chain the digest does not know: not counted, named on stderr', extra.dir && extra.warned.some((w) => w.includes('solana')) && fs.readFileSync(path.join(extra.dir, 'post-en.md'), 'utf8').includes('500 look-alike'), extra.error)
  clean()

  console.log('--date is today\'s')
  mode = { api: () => [200, 'application/json', JSON.stringify(API)], page: () => [200, 'text/html', page(500)] }
  const other = await run(['--date', '2026-11-03'])
  check('another day than today (UTC) is refused without --force', other.error?.includes('needs --force') && !issues().length, other.error)
  check('a day that is no day is refused, never turned into another', (await run(['--date', '2026-02-30', '--force'])).error?.includes('is no day') && (await run(['--date', '2026-13-45', '--force'])).error?.includes('is no day') && !issues().length)
  check('today\'s day said out loud is fine', (await run(['--date', '2026-12-22'])).dir === path.join(out, '2026-12-22'))
  clean()
  const forced = await run(['--date', '2026-11-03', '--force'])
  const fsum = forced.dir ? JSON.parse(fs.readFileSync(path.join(forced.dir, 'summary.json'), 'utf8')) : {}
  check('with --force: written under that day, and marked forced', forced.dir === path.join(out, '2026-11-03') && fsum.forced === true, forced.error)
} finally {
  server.closeAllConnections()
  server.close()
  fs.rmSync(out, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exitCode = 1 }
