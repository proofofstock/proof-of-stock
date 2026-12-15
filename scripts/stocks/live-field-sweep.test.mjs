// scripts/stocks/live-field-sweep.test.mjs: the weekly field sweep's own rules, with no network. It stays under its
// request cap and its pace, finds its tokens in the find answers, and calls a field silent only when it is silent on
// every answer of the group. Every body below is made up.
//
// Run: node scripts/stocks/live-field-sweep.test.mjs
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { coIssuerOf, CO_QUERIES, pacer, leavesOf, silentFields, targetsOf, sweep, main, MAX_REQUESTS, MIN_GAP_MS, UNIT_BUDGET, WINDOW_MS, COST, PRIMARY } from './live-field-sweep.mjs'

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
    { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'TSLAc', address: A(1) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'TSLA', address: A(2) }], co_issuer_matches: [{ chain: 'robinhood', issuer: 'ondo', symbol: 'TSLAon', address: A(3), match_quality: 'exact' }] },
    { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'NVDAc', address: A(4) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'NVDA', address: A(5) }], co_issuer_matches: [{ chain: 'base', issuer: 'dinari', symbol: 'NVDA.d', address: A(6), match_quality: 'prefix' }] },
    { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'AAPLc', address: A(7) }] },
  ]
  const { targets, missing } = targetsOf(finds)
  check('both chains, the five primary tokens, one Ondo and one Dinari', targets.length === 7 && missing.length === 0 && targets.some((t) => t.issuer === 'ondo') && targets.some((t) => t.issuer === 'dinari'), JSON.stringify(missing))
  const none = targetsOf([null, { matches: [] }])
  check('nothing found: every token named as not swept, nothing invented', none.targets.length === 0 && none.missing.length === PRIMARY.length + 2)
  const given = targetsOf([], { ondo: A(9) })
  check('an address passed for Ondo is used as given', given.targets.some((t) => t.issuer === 'ondo' && t.address === A(9)))
  // Where a find answer carries a co-issuer's token: co_issuer_matches, never matches (audit of #546).
  check('the Ondo and Dinari tokens are read from co_issuer_matches, as the site answers', targets.find((x) => x.issuer === 'ondo')?.address === A(3) && targets.find((x) => x.issuer === 'dinari')?.address === A(6))
  const pick = coIssuerOf([{ co_issuer_matches: [{ chain: 'robinhood', issuer: 'ondo', symbol: 'X', address: A(10), match_quality: 'name' }, { chain: 'base', issuer: 'ondo', symbol: 'Y', address: A(11), match_quality: 'exact' }, { chain: 'robinhood', issuer: 'ondo', symbol: 'Z', address: A(12), match_quality: 'exact' }] }], 'ondo', 'robinhood')
  check('...an exact one on that chain first, never one on the other chain', pick?.address === A(12))
  check('...and the flag still wins over one found', targetsOf(finds, { dinari: A(13) }).targets.find((x) => x.issuer === 'dinari')?.address === A(13))
}

console.log('the whole sweep, offline')
{
  const finds = {
    tsla: { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'TSLAc', address: A(1) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'TSLA', address: A(2) }], co_issuer_matches: [{ chain: 'robinhood', issuer: 'ondo', symbol: 'TSLAon', address: A(3), match_quality: 'exact' }] },
    nvda: { matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'NVDAc', address: A(4) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'NVDA', address: A(5) }], co_issuer_matches: [{ chain: 'base', issuer: 'dinari', symbol: 'NVDA.d', address: A(6), match_quality: 'prefix' }] },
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
    // A proxy's HTML error page, and an HTML page with a 200: neither parses as JSON (audit of #546).
    const html = (status) => ({ ok: status === 200, status, json: async () => JSON.parse('<html><body>Bad Gateway</body></html>') })
    if (u.pathname === '/api/check_before_buy' && u.searchParams.get('chain') === 'base') return html(502)
    if (u.pathname === '/verify' && u.searchParams.get('chain') === 'robinhood') return html(200)
    return fetchImpl(url, o)
  }
  let t2 = 0
  const failLines = []
  const code = await main(['--base', 'https://example.test'], { fetchImpl: failing, pace: pacer({ now: () => t2, sleep: async (ms) => { t2 += ms } }), print: (s) => failLines.push(s) })
  const printed = failLines.filter((l) => /^ {2}failed: /.test(l))
  check('a failed request is printed as failed, with its status and code, and the command line exits 1', code === 1 && printed.some((l) => /simulate \/api\/simulate: HTTP 503 \(unavailable\)/.test(l)) && printed.some((l) => /passport \/api\/passport: socket hang up/.test(l)), JSON.stringify([code, printed.slice(0, 3)]))
  check('an HTML 502 is printed as failed by its status, and an HTML page with a 200 as not JSON', printed.some((l) => /check_before_buy \/api\/check_before_buy: HTTP 502$/.test(l)) && printed.some((l) => /verify \/verify: HTTP 200, not a JSON object/.test(l)), JSON.stringify(printed))
  // Every group checked, not one (audit of #546): exactly the groups whose requests answered are printed.
  const sweptGroups = failLines.map((l) => (/^\n?(\w+ on (?:base|robinhood)) \(/.exec(l) || [])[1]).filter(Boolean).sort()
  const expectGroups = ['verify on base', 'passport on base', 'check_before_buy on robinhood', 'status on base', 'status on robinhood'].sort()
  check('...and what did answer is still swept: every group that answered, and none that failed', JSON.stringify(sweptGroups) === JSON.stringify(expectGroups), JSON.stringify(sweptGroups))
  let t3 = 0
  check('a clean sweep exits 0', await main(['--base', 'https://example.test'], { fetchImpl, pace: pacer({ now: () => t3, sleep: async (ms) => { t3 += ms } }), print: () => {} }) === 0)
}

console.log('the co-issuers, found by the sweep itself')
{
  // The first queries reach no co-issuer: the sweep asks a few more names on each co-issuer's chain, stops at the first
  // that finds one, and sweeps it; a flag skips that search (audit of #546: the first real run swept neither).
  const prim = (q) => ({ tsla: [{ chain: 'base', issuer: 'coinbase', symbol: 'TSLAc', address: A(1) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'TSLA', address: A(2) }], nvda: [{ chain: 'base', issuer: 'coinbase', symbol: 'NVDAc', address: A(4) }, { chain: 'robinhood', issuer: 'robinhood', symbol: 'NVDA', address: A(5) }], aapl: [{ chain: 'base', issuer: 'coinbase', symbol: 'AAPLc', address: A(7) }] })[q] || []
  const co = { 'robinhood amzn': [{ chain: 'robinhood', issuer: 'ondo', symbol: 'AMZNon', address: A(20), match_quality: 'exact' }], 'base msft': [{ chain: 'base', issuer: 'dinari', symbol: 'MSFT.d', address: A(21), match_quality: 'exact' }] }
  const run = async (argv) => {
    const asked = []
    const fetchImpl = async (url) => {
      const u = new URL(url)
      asked.push(u.pathname + u.search)
      const q = u.searchParams.get('q'), c = u.searchParams.get('chain')
      const body = u.pathname === '/api/find' ? { matches: c ? [] : prim(q), co_issuer_matches: c ? co[`${c} ${q}`] || [] : [] } : u.pathname === '/api/status' ? { base: { ok: true }, robinhood: { ok: true } } : { chain: c }
      return { ok: true, status: 200, json: async () => body }
    }
    let t = 0
    const lines = []
    const code = await main(argv, { fetchImpl, pace: pacer({ now: () => t, sleep: async (ms) => { t += ms } }), print: (s) => lines.push(s) })
    return { code, asked, lines }
  }
  const found = await run(['--base', 'https://example.test'])
  const coFinds = found.asked.filter((p) => /^\/api\/find\?chain=/.test(p))
  check('no co-issuer in the first answers: each is searched on its own chain until found, and both are swept', found.code === 0 && JSON.stringify(coFinds) === JSON.stringify(['/api/find?chain=robinhood&q=msft', '/api/find?chain=robinhood&q=amzn', '/api/find?chain=base&q=msft']) && found.asked.includes(`/verify?chain=robinhood&address=${A(20)}`) && found.asked.includes(`/verify?chain=base&address=${A(21)}`) && !found.lines.some((l) => /not swept/.test(l)), JSON.stringify([found.code, coFinds, found.lines.filter((l) => /not swept/.test(l))]))
  check(`...within the request cap (${MAX_REQUESTS})`, found.asked.length <= MAX_REQUESTS, String(found.asked.length))
  const flagged = await run(['--base', 'https://example.test', '--ondo', A(30), '--dinari', A(31)])
  check('...and with --ondo and --dinari no search is made, and the addresses given are swept', !flagged.asked.some((p) => /^\/api\/find\?chain=/.test(p)) && flagged.asked.includes(`/verify?chain=robinhood&address=${A(30)}`) && flagged.asked.includes(`/verify?chain=base&address=${A(31)}`), JSON.stringify(flagged.asked.filter((p) => /find|verify/.test(p))))
  const worst = await run(['--base', 'https://nothing.test'])
  check('the search asks at most ' + CO_QUERIES.length + ' names a co-issuer', worst.asked.filter((p) => /^\/api\/find\?chain=base/.test(p)).length <= CO_QUERIES.length)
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
