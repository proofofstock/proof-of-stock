// scripts/stocks/live-field-sweep.test.mjs: the weekly field sweep's own rules, with no network. It stays under its
// request cap and its pace, finds its tokens in the find answers, and calls a field silent only when it is silent on
// every answer of the group. Every body below is made up.
//
// Run: node scripts/stocks/live-field-sweep.test.mjs
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { pacer, leavesOf, silentFields, targetsOf, sweep, main, MAX_REQUESTS, MIN_GAP_MS, UNIT_BUDGET, WINDOW_MS, COST, PRIMARY } from './live-field-sweep.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const A = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)

console.log('the pacer')
{
  let t = 0
  const at = []
  const p = pacer({ now: () => t, sleep: async (ms) => { t += ms } })
  for (let i = 0; i < 12; i++) { await p.take(10); at.push(t) }
  const gaps = at.slice(1).map((x, i) => x - at[i])
  check(`requests at least ${MIN_GAP_MS} ms apart`, gaps.every((g) => g >= MIN_GAP_MS), gaps.join())
  const worst = Math.max(...at.map((x) => at.filter((y) => y > x - WINDOW_MS && y <= x).length * 10))
  check(`never more than ${UNIT_BUDGET} units in any ${WINDOW_MS / 1000} s`, worst <= UNIT_BUDGET, String(worst))
  check('the budget stays under the free limit of 60 units a minute', UNIT_BUDGET < 60 && Object.values(COST).every((u) => u <= UNIT_BUDGET))
  let refused = null
  let u = 0
  const q = pacer({ max: 2, now: () => u, sleep: async (ms) => { u += ms } })
  await q.take(1); await q.take(1)
  try { await q.take(1) } catch (e) { refused = e.message }
  check('past the cap: refused, not sent', /cap/.test(refused || ''), refused)
  check(`the cap is at most 40 requests and the gap at least 1.5 s`, MAX_REQUESTS <= 40 && MIN_GAP_MS >= 1500)
}

console.log('silent fields')
{
  const bodies = [
    { a: null, b: [], c: 1, d: 'TSLA', e: { f: true }, g: 'one long sentence that is the same on every answer', h: [{ x: null }, { x: null }] },
    { a: null, b: [], c: 1, d: 'NVDA', e: { f: true }, g: 'one long sentence that is the same on every answer', h: [], k: 3 },
  ]
  const s = silentFields(bodies)
  check('null on every answer: null', s.null.includes('a') && s.null.includes('h[].x'), s.null.join())
  check('an empty list on every answer: empty', s.empty.includes('b'), s.empty.join())
  check('a short value the same on every answer: constant', s.constant.includes('c = 1') && s.constant.includes('e.f = true'), s.constant.join())
  check('a value that differs is not silent', ![...s.null, ...s.empty, ...s.constant].some((x) => x.startsWith('d')))
  check('a prose string the same on every answer is not called constant', !s.constant.some((x) => x.startsWith('g')))
  check('a path on some answers only is named, with how many', s.missing.includes('k (1/2)'), s.missing.join())
  const one = silentFields([{ c: 1, n: null }])
  check('one answer: nothing is constant, a null is still null', one.constant.length === 0 && one.null.includes('n'))
  const deep = leavesOf({ l: [1, 2, 3, 4, 5, 6] })
  check('a long list is walked for its shape, not to the end', deep.get('l[]').length === 3)
}

console.log('the tokens')
{
  const finds = [
    { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'TSLAc', address: A(1) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'TSLA', address: A(2) }, { chain: 'robinhood', issuer: 'ondo', symbol: 'TSLAon', address: A(3) }] },
    { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'NVDAc', address: A(4) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'NVDA', address: A(5) }, { chain: 'base', issuer: 'dinari', symbol: 'NVDA.d', address: A(6) }] },
    { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'AAPLc', address: A(7) }] },
  ]
  const { targets, missing } = targetsOf(finds)
  check('both chains, the five primary tokens, one Ondo and one Dinari', targets.length === 7 && missing.length === 0 && targets.some((t) => t.issuer === 'ondo') && targets.some((t) => t.issuer === 'dinari'), JSON.stringify(missing))
  const none = targetsOf([null, { matches: [] }])
  check('nothing found: every token named as not swept, nothing invented', none.targets.length === 0 && none.missing.length === PRIMARY.length + 2)
  const given = targetsOf([], { ondo: A(9) })
  check('an address passed for Ondo is used as given', given.targets.some((t) => t.issuer === 'ondo' && t.address === A(9)))
}

console.log('the whole sweep, offline')
{
  const finds = {
    tsla: { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'TSLAc', address: A(1) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'TSLA', address: A(2) }, { chain: 'robinhood', issuer: 'ondo', symbol: 'TSLAon', address: A(3) }] },
    nvda: { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'NVDAc', address: A(4) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'NVDA', address: A(5) }, { chain: 'base', issuer: 'dinari', symbol: 'NVDA.d', address: A(6) }] },
    aapl: { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'AAPLc', address: A(7) }] },
  }
  const asked = []
  const fetchImpl = async (url, o) => {
    asked.push({ url, o })
    const u = new URL(url)
    const body = u.pathname === '/api/find' ? finds[u.searchParams.get('q')] : u.pathname === '/api/status' ? { base: { ok: true }, robinhood: { ok: true } } : { minted: null, chain: u.searchParams.get('chain') }
    return { ok: true, status: 200, json: async () => body }
  }
  let t = 0
  const lines = []
  const r = await sweep({ base: 'https://example.test', fetchImpl, pace: pacer({ now: () => t, sleep: async (ms) => { t += ms } }), print: (s) => lines.push(s) })
  check(`at most ${MAX_REQUESTS} requests`, r.requests <= MAX_REQUESTS && asked.length === r.requests, String(r.requests))
  check('only the site asked for, only GETs, and nothing sends a wallet', asked.every((a) => a.url.startsWith('https://example.test/') && !(a.o && a.o.method) && !/wallet/.test(a.url)))
  check('both chains, every tool', ['verify', 'passport', 'simulate_buy', 'check_before_buy', 'status'].every((k) => r.groups.has(`${k} on base`) && r.groups.has(`${k} on robinhood`)), [...r.groups.keys()].join())
  check('a field null on every answer is printed as such', lines.some((l) => /always null \(1\): minted/.test(l)), lines.join('\n'))
  check('nothing failed, nothing missing', r.failures.length === 0 && r.missing.length === 0)

  // A site that fails (outside review, 15.12: the mock never failed, so the failures check could not go red): a 503
  // with its code, a request that throws, and a body that is not JSON are each printed as failed, the rest still swept,
  // and the command line exits 1.
  const failing = async (url, o) => {
    const u = new URL(url)
    if (u.pathname === '/api/simulate') return { ok: false, status: 503, json: async () => ({ code: 'unavailable' }) }
    if (u.pathname === '/api/passport' && u.searchParams.get('chain') === 'robinhood') throw new Error('socket hang up')
    return fetchImpl(url, o)
  }
  let t2 = 0
  const failLines = []
  const code = await main(['--base', 'https://example.test'], { fetchImpl: failing, pace: pacer({ now: () => t2, sleep: async (ms) => { t2 += ms } }), print: (s) => failLines.push(s) })
  const printed = failLines.filter((l) => /^ {2}failed: /.test(l))
  check('a failed request is printed as failed, with its status and code, and the command line exits 1', code === 1 && printed.some((l) => /simulate \/api\/simulate: HTTP 503 \(unavailable\)/.test(l)) && printed.some((l) => /passport \/api\/passport: socket hang up/.test(l)), JSON.stringify([code, printed.slice(0, 3)]))
  check('...and what did answer is still swept', failLines.some((l) => /^\n?verify on base \(/.test(l)) && !failLines.some((l) => /^\n?simulate_buy on /.test(l)), failLines.filter((l) => / on (base|robinhood) \(/.test(l)).join('; '))
  let t3 = 0
  check('a clean sweep exits 0', await main(['--base', 'https://example.test'], { fetchImpl, pace: pacer({ now: () => t3, sleep: async (ms) => { t3 += ms } }), print: () => {} }) === 0)
}

console.log('the command line')
{
  // The entry point itself, run as the release-day command is: a --base that is neither https nor http on localhost is
  // refused with exit 2 before any request (a real run would ask the network; this one must not).
  const script = fileURLToPath(new URL('./live-field-sweep.mjs', import.meta.url))
  for (const bad of ['http://example.com', 'ftp://proofofstock.com', 'http://localhost.evil.test']) {
    const r = spawnSync(process.execPath, [script, '--base', bad], { encoding: 'utf8', timeout: 20e3 })
    check(`--base ${bad}: refused, exit 2, nothing asked`, r.status === 2 && /--base: https, or http on localhost/.test(r.stderr) && !/live field sweep/.test(r.stdout), JSON.stringify([r.status, r.stderr.slice(0, 80), r.stdout.slice(0, 80)]))
  }
  const errs = []
  check('main: the same refusal, without a request', await main(['--base', 'http://example.com'], { fetchImpl: () => { throw new Error('asked') }, error: (s) => errs.push(s) }) === 2 && errs.length === 1)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
