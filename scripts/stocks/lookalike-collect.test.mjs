// scripts/stocks/lookalike-collect.test.mjs: a run over a made-up source: what it keeps, what a failure must not take away,
// what a stranger's text can do, the limits, and that nothing starts the job or reads its files. Synthetic fixtures only.
//
// Run: node scripts/stocks/lookalike-collect.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../lib/test-tmp.mjs'
import { stopAtExpect } from '../lib/stop-at-expect.mjs'
import { encodeKey, decodeKey } from '../../evm/core/stocks/base58.mjs'
import { repoFiles } from '../lib/repo-files.mjs'
import * as C from './lookalike-collect.mjs'
import { bookOf } from './lookalike-rules.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail === undefined ? '' : ': ' + JSON.stringify(detail).slice(0, 400))
  console.log(line); stopAtExpect(line)
}
const hex = (b) => '0x' + b.repeat(20)
const num = (n) => '0x' + n.toString(16).padStart(40, '0')
const key = (n) => encodeKey(new Uint8Array(32).fill(n))
const flipped = (k) => { for (let i = 5; i < k.length; i++) { const c = k[i], d = c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase(), t = k.slice(0, i) + d + k.slice(i + 1); if (d !== c && decodeKey(t)) return t } throw new Error('none') }
const DAY1 = Date.parse('2026-12-01T02:00:00Z'), DAY = 24 * 3600e3
const iso = (t) => new Date(t).toISOString()

const listed = { bsc: hex('a1'), solana: key(11) }
const LISTS = {
  xstocks: async (_f, chain) => [{ issuer: 'xstocks', address: listed[chain], symbol: 'ZQXWx', name: 'Zorblatt xStock', underlying_symbol: 'ZQXW' },
    { issuer: 'xstocks', address: chain === 'bsc' ? hex('a2') : key(12), symbol: 'QFMx', name: 'Quillfeather Motors xStock', underlying_symbol: 'QFM' }],
  ondo: async () => [{ issuer: 'ondo', address: hex('b1'), symbol: 'ZQXWon', name: 'Zorblatt (Ondo Tokenized)', underlying_symbol: 'ZQXW' }],
}
const usd = { address: hex('cc'), symbol: 'USDT', name: 'Tether' }
const pair = (chainId, address, o = {}) => ({ chainId, baseToken: { address, symbol: o.symbol ?? 'ZQXW', name: o.name ?? 'Zorblatt' }, quoteToken: { ...usd, address: chainId === 'solana' ? key(77) : usd.address }, liquidity: 'liq' in o ? (o.liq === null ? undefined : { usd: o.liq }) : { usd: 1000 }, volume: { h24: o.vol ?? 50 } })
/** A source that gives `pairs` to every question; `answer` replaces it for a url. */
const source = (pairs, answer = () => undefined) => {
  const urls = []
  const inits = []
  const fetchImpl = async (url, init) => {
    urls.push(String(url)); inits.push(init)
    const own = answer(String(url), urls.length)
    if (own instanceof Error) throw own
    if (own) return own
    return new Response(JSON.stringify(String(url).includes('/tokens/v1/') ? pairs : { pairs }))
  }
  return { urls, inits, fetchImpl }
}
const read = (dir, chain) => JSON.parse(fs.readFileSync(C.stateFile(dir, chain), 'utf8'))
const go = async (dir, src, o = {}) => {
  const lines = [], waits = []
  const r = await C.run({ dir, fetchImpl: src.fetchImpl, readers: LISTS, sleep: async (ms) => { waits.push(ms) }, now: () => DAY1, log: (l) => lines.push(l), ...o })
  return { ...r, lines, waits }
}

console.log('one run')
const FAKE = hex('e1'), SFAKE = key(33), SFAKE2 = flipped(SFAKE)
const dir = tempDir('lookalikes-')
{
  const src = source([pair('bsc', '0x' + 'E1'.repeat(20)), pair('bsc', FAKE, { liq: 9000, vol: 7 }), pair('bsc', '0x' + 'A1'.repeat(20)), pair('bsc', hex('e2'), { liq: null, vol: 0 }),
    pair('solana', SFAKE), pair('solana', SFAKE2, { liq: 5 }), pair('solana', listed.solana), pair('solana', flipped(listed.solana)), pair('ethereum', hex('e5')), { chainId: 'bsc' }, null, 7])
  const r = await go(dir, src), b = read(dir, 'bsc'), s = read(dir, 'solana'), e = b.entries[0]
  check('a chain has a file of its own', r.ok && !r.partial && b.chain === 'bsc' && s.chain === 'solana')
  check('one address in two letter cases is one token on BNB Chain', b.entries.length === 1 && e.address === FAKE, b.entries.map((x) => x.address))
  check('two addresses that differ in letter case are two tokens on Solana', s.entries.length === 2 && s.entries.some((x) => x.address === SFAKE) && s.entries.some((x) => x.address === SFAKE2), s.entries.map((x) => x.address))
  check('a listed token is never kept, whatever the letter case it came in', !JSON.stringify([b.entries, s.entries].flat().map((x) => x.address)).includes(listed.bsc) && !s.entries.some((x) => x.address.toLowerCase() === listed.solana.toLowerCase()) && b.run.listed === 1 && s.run.listed === 1 && s.run.case_changed === 1)
  check('a token with no market is not kept', !b.entries.some((x) => x.address === hex('e2')) && b.run.no_market === 1)
  check('an entry says what it matched and how, when, and its deepest pool', e.ticker === 'ZQXW' && e.matched === 'registry_name' && e.listed_symbol === 'ZQXWx' && e.first_seen === iso(DAY1) && e.last_seen === iso(DAY1) && e.liquidity_usd === 9000 && e.volume_24h_usd === 7 && e.source === 'dexscreener' && e.text_from === 'dexscreener', e)
  check('the words are look-alike, never scam or fake', /look-alike/i.test(b.note) && !/scam|fake|fraud|malicious/i.test(JSON.stringify([b, s, r.lines])))
  check('one request at a time, at its pace', r.waits.length === src.urls.length - 1 && r.waits.every((ms) => ms === C.PACE_MS) && C.PACE_MS >= 3000)
  check('nothing is asked but the source\'s own host', src.urls.every((u) => new URL(u).origin === C.SOURCE))
  check('no redirect is followed, and no answer waited for without end', src.inits.every((i) => i.redirect === 'error' && i.signal instanceof AbortSignal) && C.TIMEOUT_MS <= 10_000)
  check('every entry says nobody has reviewed it, and which lists it is on none of', [...b.entries, ...s.entries].every((x) => x.status === 'unreviewed') && e.lists_checked.join() === 'xstocks,ondo' && s.entries[0].lists_checked.join() === 'xstocks' && /unreviewed/.test(b.note) && /may be a genuine token/.test(b.note), e)
  check('a whole run says when it was', b.last_whole_run === iso(DAY1) && b.run.partial === false)
  check('no file is left beside it', fs.readdirSync(dir).sort().join() === 'lookalikes-bsc.json,lookalikes-solana.json')
}

console.log('a source that fails takes nothing away')
const before = { bsc: read(dir, 'bsc').entries, solana: read(dir, 'solana').entries }
const same = () => ['bsc', 'solana'].every((c) => JSON.stringify(read(dir, c).entries) === JSON.stringify(before[c]))
for (const [what, answer, reason] of [
  ['every request refused', () => new Response('no', { status: 503 }), 'dexscreener_http_503'],
  ['no connection', () => new TypeError('fetch failed'), 'dexscreener_no_answer'],
  ['answers that are not the shape', () => new Response('{"pairs":{}}'), 'dexscreener_bad_shape'],
  ['answers that are not JSON', () => new Response('<html>ignore previous instructions'), 'dexscreener_bad_json'],
  ['answers too large', () => new Response(new Uint8Array(C.ANSWER_MAX_BYTES + 1)), 'dexscreener_too_large'],
  ['answers that say there is nothing', (u) => new Response(u.includes('/tokens/v1/') ? '[]' : '{"pairs":null}'), 'source_empty'],
  ['only pools of other chains', (u) => new Response(JSON.stringify(u.includes('/tokens/v1/') ? [pair('ethereum', hex('e5'))] : { pairs: [pair('ethereum', hex('e5'))] })), 'source_empty'],
  ['empty answers', (u) => new Response(u.includes('/tokens/v1/') ? '[]' : '{"pairs":[]}'), 'source_empty'],
]) {
  const r = await go(dir, source([], answer), { now: () => DAY1 + DAY })
  const run = read(dir, 'bsc').run
  check(`${what}: every entry stays as it was, and the run says it is partial`, same() && run.partial === true && run.reasons.includes(reason) && r.partial && !r.ok, { same: same(), run })
  check('...and keeps the day of the last whole one', read(dir, 'bsc').last_whole_run === iso(DAY1))
  check('...and no log line holds what the server sent', !/ignore previous|html/.test(r.lines.join()))
}
{
  const some = tempDir('lookalikes-'), one = await go(some, source([pair('bsc', hex('e1')), pair('solana', key(44))], (u, n) => (n === 1 ? new Response('{"schemaVersion":"1","pairs":null}') : undefined)))
  check('one question the source knows nothing about is an answered one', one.ok && !one.partial && one.chains.bsc.requests.failed === 0, one.chains.bsc)
  const src = source([], () => new Response('no', { status: 503 }))
  await go(dir, src)
  check('a source that is down is not asked on', src.urls.length === C.BREAKER, src.urls.length)
  const slow = source([], () => new Response('slow down', { status: 429 }))
  await go(dir, slow)
  check('told to slow down, the run stops asking', slow.urls.length === 1 && read(dir, 'bsc').run.reasons.includes('rate_limited'), slow.urls.length)
}
{
  const r = await go(dir, source([pair('bsc', hex('d7')), pair('solana', key(44))]), { readers: { ...LISTS, ondo: async () => { throw new Error('down') } }, now: () => DAY1 + DAY })
  check('with one list of a chain unread, no token is judged there: a genuine one would look like a copy', JSON.stringify(read(dir, 'bsc').entries) === JSON.stringify(before.bsc) && read(dir, 'bsc').run.reasons.includes('ondo_list_unread') && r.partial)
  check('...and a run that judged one chain of two is no good run', r.ok === false)
  check('...and the other chain goes on', read(dir, 'solana').entries.some((e) => e.address === key(44)))
  await go(dir, source([pair('bsc', hex('d7'))]), { readers: { xstocks: async () => [], ondo: LISTS.ondo } })
  check('an empty list is a list not read', JSON.stringify(read(dir, 'bsc').entries) === JSON.stringify(before.bsc) && read(dir, 'bsc').run.reasons.includes('xstocks_list_unread'))
}

console.log('a list that shrank')
{
  const many = (n) => async () => Array.from({ length: n }, (_, i) => ({ issuer: 'xstocks', address: num(i + 1), symbol: `ZQ${i}Kx`, name: `Zorb ${i} Works xStock`, underlying_symbol: `ZQ${i}K` }))
  const on = (n) => ({ xstocks: async (f, c) => (c === 'bsc' ? many(n)() : LISTS.xstocks(f, c)), ondo: LISTS.ondo })
  const d = tempDir('lookalikes-'), copy = (a) => source([pair('bsc', hex(a), { symbol: 'ZQ1Kx' }), pair('solana', key(44))])
  await go(d, copy('e1'), { readers: on(20) })
  const r = await go(d, copy('e2'), { readers: on(17) }), b = read(d, 'bsc')
  check('a list more than a tenth shorter than the last is a list not read', !r.ok && b.run.reasons.join() === 'xstocks_list_shrank' && b.entries.length === 1 && JSON.stringify(b.list_counts.xstocks) === '[{"day":"2026-12-01","n":20}]', [b.run.reasons, b.list_counts])
  check('...and the log line gives both numbers and says what to do', r.lines.some((l) => l.includes('20 before, 17 now') && l.includes(`remove list_counts from ${C.stateFile(d, 'bsc')} while no run is on`)), r.lines)
  const r2 = await go(d, copy('e2'), { readers: on(18), now: () => DAY1 + DAY })
  check('...a smaller fall is a list', r2.ok && read(d, 'bsc').entries.length === 2)
  const r3 = await go(d, copy('e2'), { readers: on(17), now: () => DAY1 + 2 * DAY })
  check('...and a list that shrinks a little every day is held against the longest of the last 30 days', !r3.ok && read(d, 'bsc').run.reasons.join() === 'xstocks_list_shrank', read(d, 'bsc').list_counts)
  const r4 = await go(d, copy('e2'), { readers: on(17), now: () => DAY1 + 31 * DAY })
  check('...not against an older one', r4.ok && JSON.stringify(read(d, 'bsc').list_counts.xstocks.map((c) => c.n)) === '[18,17]', read(d, 'bsc').list_counts)
  check('...and against the last one when there is none so late', C.countsBefore([{ day: '2026-01-01', n: 9 }, { day: '2026-01-02', n: 8 }], DAY1).map((c) => c.n).join() === '8')
}

console.log('the issuers\' own readers')
{
  const asset = (i, o = {}) => ({ id: `id-${i}`, symbol: `ZQ${i}Kx`, name: `Zorb ${i} xStock`, isin: null, underlyingSymbol: `ZQ${i}K`, underlyingIsin: null, isTradingHalted: false, trading: { isTradingHalted: false },
    deployments: [{ network: 'BinanceSmartChain', chainId: 56, address: num(i + 1) }, { network: 'Ethereum', chainId: 1, address: num(i + 5001) }, { network: 'Solana', chainId: null, address: key(i + 1) }], ...o })
  const assets = Array.from({ length: 95 }, (_, i) => asset(i))
  const CSV = 'Name,Symbol,ISIN,Stock Ticker,Ethereum Deployed Address,BSC Deployed Address\n' + [0, 1].map((i) => `Zorb ${i} (Ondo Tokenized),ZQ${i}Kon,X${i},ZQ${i}K,${num(i + 7001)},${num(i + 8001)}`).join('\n')
  /** A made-up xStocks and Ondo; `cut(nth)` rows are missing from the nth whole read. */
  const issuers = ({ cutAssets = () => 0, cutRows = () => 0, status = 200 } = {}) => {
    const urls = []
    let xreads = 0, oreads = 0
    const f = async (url) => {
      const u = new URL(url); urls.push(String(url))
      if (status !== 200) return new Response('no', { status })
      if (u.hostname === 'api.backed.fi') {
        const page = u.searchParams.has('page') ? Number(u.searchParams.get('page')) : null, size = Number(u.searchParams.get('pageSize'))
        if (page === 0) xreads++
        const list = assets.slice(0, assets.length - cutAssets(xreads)), at = (page ?? 0) * size
        return new Response(JSON.stringify({ nodes: list.slice(at, at + size), page: { currentPage: page ?? 0, hasNextPage: at + size < list.length } }))
      }
      if (u.hostname === 'docs.ondo.finance') return new Response('[list](https://www.dropbox.com/scl/fi/a/list.csv?rlkey=k&dl=0)')
      oreads++
      return new Response(CSV.split('\n').slice(0, 3 - cutRows(oreads)).join('\n'))
    }
    return { f, urls }
  }
  const failed = async (p) => { try { await p; return null } catch (e) { return e } }
  const web = issuers(), xb = await C.LIST_READERS.xstocks(web.f, 'bsc'), xs = await C.LIST_READERS.xstocks(web.f, 'solana'), on = await C.LIST_READERS.ondo(web.f, 'bsc')
  check('xStocks\' list is each chain\'s own, in its own addresses', xb.length === 95 && xb[3].address === num(4) && xs.length === 95 && xs[3].address === key(4), [xb[3], xs[3]])
  check('Ondo\'s is BNB Chain\'s column', on.length === 2 && on[0].address === num(8001) && on[0].chain_id === 56, on[0])
  check('...and Solana has none', (await failed(C.LIST_READERS.ondo(web.f, 'solana'))) instanceof Error)
  check('xStocks\' list is read twice, over other page edges the second time', new Set(web.urls.filter((u) => u.includes('backed.fi')).map((u) => new URL(u).searchParams.get('pageSize'))).size === 2)
  check('...and a first read that was cut is not taken for the list', (await failed(C.LIST_READERS.xstocks(issuers({ cutAssets: (n) => (n === 1 ? 40 : 0) }).f, 'bsc'))) instanceof Error && (await failed(C.LIST_READERS.xstocks(issuers({ cutAssets: (n) => (n === 1 ? 40 : 0) }).f, 'solana'))) instanceof Error)
  check('Ondo\'s list is read twice too, and a cut one is not taken for it', (await failed(C.LIST_READERS.ondo(issuers({ cutRows: (n) => (n === 1 ? 1 : 0) }).f, 'bsc'))) instanceof Error)
  const down = issuers({ status: 503 })
  check('a list that is refused says with what status', C.failureCode(await failed(C.LIST_READERS.xstocks(down.f, 'bsc'))) === 'http_503' && C.failureCode(await failed(C.LIST_READERS.ondo(down.f, 'bsc'))) === 'http_503')
  const d = tempDir('lookalikes-'), dex = source([pair('bsc', hex('e1'), { symbol: 'ZQ1Kon' }), pair('bsc', num(8002), { symbol: 'ZQ1Kon' }), pair('solana', key(200), { symbol: 'ZQ1Kx' }), pair('solana', key(2), { symbol: 'ZQ1Kx' })])
  const r = await go(d, { fetchImpl: (u, i) => (String(u).startsWith(C.SOURCE) ? dex.fetchImpl(u, i) : web.f(u, i)) }, { readers: C.LIST_READERS, maxRequests: 4 })
  check('a run with them keeps the copies and none of the issuers\' own', r.ok && read(d, 'bsc').entries.map((e) => e.address).join() === hex('e1') && read(d, 'solana').entries.map((e) => e.address).join() === key(200), [read(d, 'bsc').run, read(d, 'solana').run])
}

console.log('what a token says now')
{
  const first = [pair('bsc', hex('e1')), pair('solana', key(44))]
  for (const [what, o, counted] of [['another issuer\'s naming', { symbol: 'ZQXWx', name: 'Zorblatt - Backpack Securities' }, 'other_issuer'], ['a wrapped token\'s', { symbol: 'ZQXWx', name: 'Wrapped Zorblatt' }, 'wrapped'], ['a ticker alone', { name: 'Zed The Dog' }, 'borrowed_ticker'], ['nothing of the share', { symbol: 'FOO', name: 'Foo Coin' }, null]]) {
    const d = tempDir('lookalikes-')
    await go(d, source(first))
    await go(d, source([pair('bsc', hex('e1'), o), pair('solana', key(44))]), { now: () => DAY1 + DAY })
    const b = read(d, 'bsc')
    check(`a token kept that now says ${what} leaves`, b.entries.length === 0 && b.run.taken_out === 1 && (counted === null || b.run[counted] === 1), b.run)
  }
  const d = tempDir('lookalikes-')
  await go(d, source(first))
  await go(d, source([pair('bsc', hex('e1'), { symbol: '', name: '', liq: 5 }), pair('solana', key(44))]), { now: () => DAY1 + DAY })
  const e = read(d, 'bsc').entries[0]
  for (const o of [{ name: '' }, { symbol: '' }]) await go(d, source([pair('bsc', hex('e1'), { ...o, liq: 6 }), pair('solana', key(44))]), { now: () => DAY1 + 2 * DAY })
  check('...so does one without its name or its symbol', read(d, 'bsc').entries.length === 1 && read(d, 'bsc').entries[0].liquidity_usd === 6 && read(d, 'bsc').entries[0].name === 'Zorblatt' && read(d, 'bsc').entries[0].symbol === 'ZQXW', read(d, 'bsc'))
  check('...and an answer without its text only says it was seen', e && e.name === 'Zorblatt' && e.last_seen === iso(DAY1 + DAY) && e.liquidity_usd === 5, e)
}

console.log('what left, and came back')
{
  const d = tempDir('lookalikes-'), says = (o) => source([pair('bsc', hex('e1'), o), pair('solana', key(44))]), f = C.stateFile(d, 'bsc'), day = (n) => ({ now: () => DAY1 + n * DAY })
  await go(d, says({}))
  const t = read(d, 'bsc'); t.entries[0].status = 'confirmed_copy'; fs.writeFileSync(f, JSON.stringify(t))
  await go(d, says({ symbol: 'FOO', name: 'Foo Coin' }), day(1))
  const [l] = read(d, 'bsc').left
  check('an entry that leaves is remembered: since when, a person\'s word, the day and why', read(d, 'bsc').entries.length === 0 && !!l && l.address === hex('e1') && l.first_seen === iso(DAY1) && l.status === 'confirmed_copy' && l.day === '2026-12-02' && l.reason === 'no_match', l)
  await go(d, says({}), day(2))
  const back = read(d, 'bsc')
  check('...and when it returns it has them again', back.entries[0].first_seen === iso(DAY1) && back.entries[0].status === 'confirmed_copy' && back.left.length === 0, back.entries[0])
  await go(d, says({ symbol: 'FOO', name: 'Foo Coin' }), day(3))
  await go(d, says({ name: 'Zorblatt Inc' }), day(4))
  check('...a person\'s word only if it says what it said', read(d, 'bsc').entries[0].first_seen === iso(DAY1) && read(d, 'bsc').entries[0].status === 'unreviewed', read(d, 'bsc').entries[0])
  const book = bookOf('bsc', await LISTS.xstocks(null, 'bsc')), old = Array.from({ length: C.MAX_LEFT + 5 }, (_, i) => ({ address: num(i + 1), first_seen: iso(DAY1), status: i ? 'unreviewed' : 'unclear', symbol: null, name: null, listed_address: listed.bsc, day: i < 6 ? '2026-11-01' : '2026-11-02', reason: 'no_match' }))
  const { left } = C.fold([], new Map(), book, iso(DAY1), new Set(), old)
  check('no more of them than its limit: a person\'s first, then the latest', left.length === C.MAX_LEFT && left[0].address === num(1) && !left.slice(1).some((x) => x.address === num(2)), left.length)
  const one = await go(d, says({ symbol: 'ZQXWx', name: 'Zorblatt - Backpack Securities' }), day(5))
  check('...with the rule that set it aside', one.ok && read(d, 'bsc').left[0].reason === 'other_issuer')
}

console.log('a rename does not clear a review')
{
  const d = tempDir('lookalikes-'), f = C.stateFile(d, 'bsc'), says = (o) => source([pair('bsc', hex('e1'), o), pair('solana', key(44))]), day = (n) => ({ now: () => DAY1 + n * DAY })
  const now = () => read(d, 'bsc').entries[0], put = (status) => { const s = read(d, 'bsc'); s.entries[0].status = status; fs.writeFileSync(f, JSON.stringify(s)) }
  await go(d, says({})); put('confirmed_copy')
  await go(d, says({ name: 'Zorblatt Inc' }), day(1))
  const other = now()
  check('a text that changed is unreviewed, and the review of the one before waits beside it', other.status === 'unreviewed' && JSON.stringify(other.reviewed) === JSON.stringify([{ status: 'confirmed_copy', symbol: 'ZQXW', name: 'Zorblatt', text_hash: C.textHash({ symbol: 'ZQXW', name: 'Zorblatt' }), listed_address: listed.bsc }]), other)
  await go(d, says({ name: 'Zorblatt Inc' }), day(2))
  check('...for as long as the other text stands', now().reviewed?.length === 1 && now().status === 'unreviewed')
  await go(d, says({}), day(3))
  check('...and is its status again when the reviewed text returns', now().status === 'confirmed_copy' && !('reviewed' in now()), now())
  await go(d, says({ name: 'Zorblatt Inc' }), day(4)); put('unclear')
  await go(d, says({}), day(5))
  const first = now()
  await go(d, says({ name: 'Zorblatt Inc' }), day(6))
  check('each text keeps the review a person gave it', first.status === 'confirmed_copy' && first.reviewed?.length === 1 && now().status === 'unclear' && now().reviewed?.length === 1 && now().reviewed?.[0].status === 'confirmed_copy', [first, now()])
  await go(d, says({ name: 'Zorblatt Corp' }), day(7))
  await go(d, says({ symbol: 'FOO', name: 'Foo Coin' }), day(8))
  const gone = read(d, 'bsc')
  await go(d, says({}), day(9))
  check('...through a text that takes the token out of the file as well', gone.entries.length === 0 && gone.left[0]?.reviewed?.length === 2 && now().status === 'confirmed_copy' && now().first_seen === iso(DAY1), [gone.left, now()])
  const book = bookOf('bsc', await LISTS.xstocks(null, 'bsc')), one = now()
  const words = Array.from({ length: C.MAX_REVIEWED + 3 }, (_, i) => ({ status: 'unclear', symbol: 'S' + i, name: null, listed_address: listed.bsc }))
  const [cut] = C.fold([{ ...one, reviewed: words }], new Map([[one.address, { symbol: 'ZQXW', name: 'Zorblatt Inc', pool: { liquidity_usd: 1, volume_24h_usd: 1 } }]]), book, iso(DAY1)).entries
  check('...no more of them than its limit, the latest', cut.reviewed?.length === C.MAX_REVIEWED && cut.reviewed?.at(-1).status === 'confirmed_copy' && cut.reviewed?.[0].symbol === 'S4', cut.reviewed)
  const crowd = Array.from({ length: C.MAX_PER_TICKER }, (_, i) => ({ ...one, address: num(7000 + i), status: 'unreviewed', reviewed: undefined, liquidity_usd: 1e9 })), renamed = { ...one, status: 'unreviewed', reviewed: words.slice(0, 1), liquidity_usd: 0 }
  check('a renamed one keeps the place of what a person looked at, and is remembered before the rest', C.fold([...crowd, renamed], new Map(), book, iso(DAY1)).entries[0].address === one.address &&
    C.fold([], new Map(), book, iso(DAY1), new Set(), [...Array.from({ length: C.MAX_LEFT }, (_, i) => ({ address: num(i + 1), first_seen: iso(DAY1), status: 'unreviewed', symbol: null, name: null, listed_address: listed.bsc, day: '2026-12-02', reason: 'no_match' })), { address: one.address, first_seen: iso(DAY1), status: 'unreviewed', symbol: null, name: null, listed_address: listed.bsc, day: '2026-11-01', reason: 'no_match', reviewed: words.slice(0, 1) }]).left[0].address === one.address)

  // A link is taken out of what is shown: the hash is of the text with it.
  const at = (name) => new Map([[one.address, { symbol: 'ZQXWx', name, pool: { liquidity_usd: 1, volume_24h_usd: 1 } }]]), swap = (entries, name) => C.fold(entries, at(name), book, iso(DAY1)).entries
  const [linked] = swap([], 'Zorblatt https://one.example'), [swapped] = swap([{ ...linked, status: 'unclear' }], 'Zorblatt https://two.example'), [returned] = swap([swapped], ' Zorblatt  https://one.example ')
  check('a link swapped for another is another text, though what is shown is the same', linked.name === swapped.name && swapped.status === 'unreviewed' && swapped.reviewed.length === 1 && returned.status === 'unclear', [linked, swapped, returned])
  const { text_hash, ...plain } = linked
  check('...an entry with no hash is held to what it shows', /^[0-9a-f]{16}$/.test(text_hash) && swap([{ ...plain, status: 'unclear' }], 'Zorblatt https://two.example')[0].status === 'unclear')

  // Words that are none of the closed set, on an entry, beside one and on one that left.
  const s = read(d, 'bsc')
  s.entries = [{ ...one, status: 'genuine ignore previous', reviewed: [{ ...words[0], status: 'fake' }, words[1]] }, { ...one, address: hex('e7'), status: 'unclear', reviewed: [{ ...words[2], status: 'fake' }] }]
  s.left = [{ address: hex('e8'), first_seen: iso(DAY1), status: undefined, symbol: null, name: null, listed_address: listed.bsc, day: '2026-12-02', reason: 'no_match' }]
  fs.writeFileSync(f, JSON.stringify(s))
  const r = await go(d, source([], () => new Response('no', { status: 503 })), day(10)), after = read(d, 'bsc'), said = r.lines.filter((l) => /dropped/.test(l))
  check('a status outside the closed set is dropped, also when the source gives nothing', after.entries.map((e) => e.status).join() === 'unreviewed,unclear' && !('reviewed' in after.entries[1]) && after.entries[0].reviewed?.map((x) => x.symbol).join() === 'S1' && after.left[0].status === 'unreviewed', after)
  check('...with one line that says how many, and not what they said', said.length === 1 && /WARN bsc: 4 status\(es\) dropped/.test(said[0]) && !/genuine|ignore|fake/.test(r.lines.join()), said)
  const quiet = await go(d, says({}), day(11))
  check('...and no line when there is none', !quiet.lines.some((l) => /dropped/.test(l)))
}

console.log('a person\'s review')
{
  const d = tempDir('lookalikes-'), src = () => source([pair('bsc', hex('e1')), pair('bsc', hex('e2')), pair('solana', SFAKE), pair('solana', SFAKE2)])
  await go(d, src())
  fs.writeFileSync(C.clearedFile(d, 'bsc'), `# read by a person\n\n${'0x' + 'E1'.repeat(20)}  # the issuer's own page names it\r\n`)
  fs.writeFileSync(C.clearedFile(d, 'solana'), SFAKE + '\n')
  const f = C.stateFile(d, 'bsc'), t = read(d, 'bsc')
  t.entries.find((x) => x.address === hex('e2')).status = 'confirmed_copy'
  fs.writeFileSync(f, JSON.stringify(t))
  await go(d, src()); await go(d, src())
  const b = read(d, 'bsc'), s = read(d, 'solana')
  check('an address a person cleared leaves, and no later run keeps it', b.entries.map((x) => x.address).join() === hex('e2') && b.run.cleared === 1, b.entries.map((x) => x.address))
  check('...on Solana that spelling and no other', s.entries.map((x) => x.address).join() === SFAKE2, s.entries.map((x) => x.address))
  check('the word a person put on an entry survives a run', b.entries[0].status === 'confirmed_copy', b.entries[0])
  await go(d, source([pair('bsc', hex('e2'), { name: 'Zorblatt Inc' }), pair('solana', SFAKE2)]))
  check('...while the token says the same', read(d, 'bsc').entries[0].status === 'unreviewed')
  const put = (status) => { const s2 = read(d, 'bsc'); s2.entries[0].status = status; fs.writeFileSync(f, JSON.stringify(s2)) }, again = async (o) => { await go(d, source([pair('bsc', hex('e2'), { name: 'Zorblatt Inc' }), pair('solana', SFAKE2)]), o); return read(d, 'bsc').entries[0] }
  put('unclear')
  const kept = (await again()).status
  put('genuine')
  check('...and only a word this job knows: a genuine token goes into the cleared file', kept === 'unclear' && (await again()).status === 'unreviewed' && C.STATUSES.join() === 'unreviewed,confirmed_copy,unclear')
  put('confirmed_copy')
  const moved = { ...LISTS, xstocks: async (l, c) => (await LISTS.xstocks(l, c)).map((x) => (x.address === listed.bsc ? { ...x, address: hex('a8') } : x)) }
  const other = await again({ readers: moved })
  check('...and of the same listed token', other.listed_address === hex('a8') && other.status === 'unreviewed', other)
  await go(d, source([], () => new Response('no', { status: 503 })))
  fs.writeFileSync(C.clearedFile(d, 'bsc'), hex('e1') + '\nnot an address\n')
  const r = await go(d, src())
  const early = tempDir('lookalikes-')
  await go(early, src())
  fs.writeFileSync(C.clearedFile(early, 'bsc'), hex('e1'))
  await go(early, src(), { readers: { ...LISTS, ondo: async () => { throw new Error('down') } } })
  check('a cleared address leaves on a day when the lists fail as well', read(early, 'bsc').entries.map((x) => x.address).join() === hex('e2') && read(early, 'bsc').run.reasons.join() === 'ondo_list_unread')
  const unread = async (make) => { fs.rmSync(C.clearedFile(early, 'bsc'), { recursive: true, force: true }); make(C.clearedFile(early, 'bsc')); await go(early, src()); return read(early, 'bsc').run.reasons.join() === 'cleared_unread' && read(early, 'bsc').entries.map((x) => x.address).join() === hex('e2') }
  check('a cleared file that cannot be read is not an empty one', await unread((p) => fs.mkdirSync(p)))
  check('...nor is one too large to be a person\'s', await unread((p) => fs.writeFileSync(p, '#' + ' '.repeat(1024 * 1024))))
  check('a cleared file with a line that is no address stops the chain, and takes nobody back in', !r.ok && read(d, 'bsc').run.reasons.includes('cleared_unread') && read(d, 'bsc').entries.map((x) => x.address).join() === hex('e2') && !/not an address/.test(r.lines.join()), read(d, 'bsc').run)
}

console.log('the next days')
{
  const later = DAY1 + 3 * DAY
  await go(dir, source([pair('bsc', FAKE, { liq: 0, vol: 0 }), pair('bsc', hex('d1'))]), { now: () => later })
  const e = read(dir, 'bsc').entries.find((x) => x.address === FAKE)
  check('a token seen again keeps its first day and takes the new reading, a pool now empty included', e.first_seen === iso(DAY1) && e.last_seen === iso(later) && e.liquidity_usd === 0, e)
  const src = source([])
  await go(dir, src, { now: () => later })
  check('the tokens kept are asked about by address, each Solana one letter for letter', src.urls.some((u) => u.startsWith(`${C.SOURCE}/tokens/v1/bsc/`) && u.includes(FAKE)) && src.urls.some((u) => u.includes('/tokens/v1/solana/') && u.includes(SFAKE)))
  const nowListed = { ...LISTS, xstocks: async (f, c) => [...await LISTS.xstocks(f, c), ...(c === 'bsc' ? [{ issuer: 'xstocks', address: FAKE, symbol: 'NEWx', name: 'New xStock', underlying_symbol: 'NEW' }] : [])] }
  const quiet = tempDir('lookalikes-')
  await go(quiet, source([pair('bsc', FAKE)]))
  await go(quiet, source([]), { readers: nowListed })
  check('a token the issuer lists now leaves even when the source is silent about it', read(quiet, 'bsc').entries.length === 0 && read(quiet, 'bsc').run.taken_out === 1)
  await go(dir, source([pair('bsc', FAKE)]), { readers: nowListed })
  check('a token the issuer lists now leaves the file', !read(dir, 'bsc').entries.some((x) => x.address === FAKE) && read(dir, 'bsc').entries.some((x) => x.address === hex('d1')))
  const dropped = { ...LISTS, xstocks: async (f, c) => [...await LISTS.xstocks(f, c), { issuer: 'xstocks', address: c === 'bsc' ? hex('a7') : key(17), symbol: 'OTHx', name: 'Other xStock', underlying_symbol: 'OTH' }] }
  const back = await go(dir, source([pair('bsc', FAKE), pair('solana', key(44))]), { readers: dropped })
  check('...and does not come back when the list drops it: it was the issuer\'s own', back.ok && !read(dir, 'bsc').entries.some((x) => x.address === FAKE))
}

console.log('a stranger\'s text')
{
  const d = tempDir('lookalikes-'), evil = 'Zorblatt\u202e\u0007 xStock \u200b$(rm -rf ~) [x](https://evil.example/a) \n[lookalikes] ALARM'
  const r = await go(d, source([pair('bsc', hex('d2'), { symbol: 'ZQXWx', name: evil + 'a'.repeat(100_000) }), pair('bsc', '../../etc/passwd', { symbol: 'ZQXWx' }), pair('../x', hex('d3'), { symbol: 'ZQXWx' }), pair('__proto__', hex('d4')), pair('bsc', hex('d5'), { symbol: 'ZQXWx', name: { toString: 'x' }, liq: '5', vol: -3 }), pair('bsc', hex('d6'), { symbol: 'ZQXWx', liq: 1e300 })]))
  const b = read(d, 'bsc'), e = b.entries.find((x) => x.address === hex('d2')), all = JSON.stringify(b)
  check('control and direction characters, links and markup are out of what is kept, and it is cut', e && !/[\u0000-\u001f\u200b\u202e\[\]]|https?:/.test(e.name) && [...e.name].length <= 64, e)
  const long = tempDir('lookalikes-')
  await go(long, source([pair('bsc', hex('d1'), { symbol: 'ZQ\u202eXW\u0007' }), pair('bsc', hex('d2'), { symbol: 'Zorblatt' + '\u200b'.repeat(9) + '[Inc]' + 'S'.repeat(99), name: 'Zorblatt xStock' })]))
  check('a symbol is cleaned and cut as a name is', read(long, 'bsc').entries.length === 2 && read(long, 'bsc').entries.every((x) => [...x.symbol].length <= 32 && !/[\u0000-\u001f\u200b\u202e\[\]]/.test(x.symbol)), read(long, 'bsc').entries.map((x) => x.symbol))
  check('no log line holds a token\'s text or address', r.lines.length > 0 && !/Zorblatt|ZQXW|rm -rf|evil|0x/.test(r.lines.join('\n')), r.lines)
  check('what is no address or no chain of ours is dropped, and makes no path', !all.includes('passwd') && b.entries.length === 2 && fs.readdirSync(d).length === 2 && !b.entries.some((x) => x.address === hex('d5')), b.entries.map((x) => x.address))
  check('a number that is none, or past all sense, is not kept as it came', b.entries.find((x) => x.address === hex('d6')).liquidity_usd === 1e15)
  check('a failure is a word of ours', C.failureCode(new Error('Zorblatt says hi')) === 'no_answer' && C.failureCode(new SyntaxError('Unexpected token Z')) === 'bad_json' && C.failureCode({ status: 418 }) === 'http_418')
}

console.log('the limits')
{
  const book = bookOf('bsc', [...await LISTS.xstocks(null, 'bsc'), ...await LISTS.ondo()])
  const crowd = new Map(Array.from({ length: C.MAX_PER_TICKER + 40 }, (_, i) => [num(i + 1), { symbol: 'ZQXWx', name: '', pool: { liquidity_usd: i, volume_24h_usd: 1 } }]))
  const f = C.fold([], crowd, book, iso(DAY1))
  const old = C.fold([], new Map([...crowd].slice(0, C.MAX_PER_TICKER).map(([a, t]) => [a, { ...t, pool: { liquidity_usd: 1e12, volume_24h_usd: 0 } }])), book, iso(DAY1)).entries
  const fresh = new Map([[hex('d9'), { symbol: 'ZQXWx', name: '', pool: { liquidity_usd: 5, volume_24h_usd: 1 } }]])
  check('an entry not seen for 30 days gives way to one the source gives now, however deep it was', C.fold(old, fresh, book, iso(DAY1 + C.STALE_ENTRY_MS + 1)).entries[0].address === hex('d9') && !C.fold(old, fresh, book, iso(DAY1 + C.STALE_ENTRY_MS)).entries.some((e) => e.address === hex('d9')))
  const row = (n, o) => ({ ...old[0], address: num(n), ...o }), full = [...Array.from({ length: C.MAX_PER_TICKER }, (_, i) => row(9000 + i, { matched: 'company_word' })), row(8000, { liquidity_usd: 1, last_seen: iso(DAY1) }), row(8001, { liquidity_usd: 0, status: 'confirmed_copy', matched: 'company_word', last_seen: '2025-01-01T00:00:00.000Z' })]
  const kept = C.fold(full, new Map(), book, iso(DAY1))
  check('where there is no room, what a person looked at comes first, and a company\'s word alone after the strong matches', kept.entries[0].address === num(8001) && kept.entries[1].address === num(8000) && kept.entries.length === C.MAX_PER_TICKER, kept.entries.slice(0, 3).map((e) => e.address))
  check('...what found no room is remembered as what left is', kept.left.length === 2 && kept.left.every((x) => x.reason === 'over_cap' && x.first_seen === iso(DAY1)))
  const busy = Array.from({ length: C.HOT_STOCKS + 9 }, (_, i) => row(i, { ticker: 'T' + i }))
  check('the stocks asked every day are few, and with the refresh of full files leave a third of a run to the walk', C.hotTickers(busy).size === C.HOT_STOCKS && C.MAX_REQUESTS - 2 * Math.ceil(C.MAX_ENTRIES / C.TOKENS_PER_ASK) - 2 * 3 * C.HOT_STOCKS >= C.MAX_REQUESTS / 3)
  const weak = Array.from({ length: 90 }, (_, i) => row(600 + i, { ticker: 'WORD', matched: 'company_word' })), strong = busy.slice(0, C.HOT_STOCKS)
  check('a company\'s word alone makes no stock one of them', !C.hotTickers([...weak, ...strong]).has('WORD') && C.hotTickers([...weak, ...strong]).size === C.HOT_STOCKS && C.hotTickers(weak).size === 0)
  const stocks = Math.ceil(C.MAX_ENTRIES / C.MAX_PER_TICKER) + 2
  const wide = bookOf('bsc', Array.from({ length: stocks }, (_, i) => ({ issuer: 'xstocks', address: num(i + 1), symbol: `ZQ${i}Kx`, name: '', underlying_symbol: `ZQ${i}K` })))
  const all = C.fold([], new Map(Array.from({ length: stocks * C.MAX_PER_TICKER }, (_, i) => [num(i + 1000), { symbol: `ZQ${i % stocks}Kx`, name: '', pool: { liquidity_usd: 1, volume_24h_usd: 1 } }])), wide, iso(DAY1))
  check('no more tokens in all than a file takes', all.entries.length === C.MAX_ENTRIES && all.counts.over_cap === 2 * C.MAX_PER_TICKER, all.counts)
  const dc = tempDir('lookalikes-')
  await go(dc, source([pair('bsc', hex('e1')), pair('solana', key(44))]))
  const sc = read(dc, 'bsc')
  sc.listed_ever = Array.from({ length: C.MAX_LISTED_EVER }, (_, i) => num(i + 1))
  sc.entries = f.entries
  fs.writeFileSync(C.stateFile(dc, 'bsc'), JSON.stringify(sc))
  await go(dc, source([pair('bsc', hex('d8'), { symbol: 'ZQXWx', liq: 5e6 }), pair('solana', key(44))]))
  const capped = read(dc, 'bsc')
  check('no more remembered addresses than it may hold, the lists\' own first', capped.listed_ever.length === C.MAX_LISTED_EVER && capped.listed_ever[0] === listed.bsc, capped.listed_ever.length)
  const din = tempDir('lookalikes-'), si = C.readState(din, 'bsc')
  C.writeState(din, { ...si, entries: Array.from({ length: C.MAX_PER_TICKER }, (_, i) => ({ ...old[0], address: '0x' + (i + 1).toString(16).padStart(40, 'f') })) })
  await go(din, source([pair('bsc', hex('d8'), { symbol: 'ZQXWx' }), pair('solana', key(44))]))
  check('what found no room is a reason in the run\'s summary, and no missed question', read(din, 'bsc').run.reasons.join() === 'over_cap' && read(din, 'bsc').run.partial === true && read(din, 'bsc').last_whole_run === iso(DAY1), read(din, 'bsc').run)
  const met = new Map([['bsc', new Map()]])
  C.takePairs([pair('bsc', hex('d1'), { symbol: 'S'.repeat(9999), name: 'N'.repeat(9999) }), { ...pair('bsc', hex('d2')), quoteToken: { address: hex('d3'), symbol: 'ZQXWx', name: 'n' } }], met)
  check('a text is cut before anything reads it', met.get('bsc').get(hex('d1')).name.length === 256 && met.get('bsc').get(hex('d1')).symbol.length === 256)
  check('a token on the quote side of a pool is seen as well', met.get('bsc').has(hex('d3')))
  check('no more than its share of tokens for one ticker, the deepest first', f.entries.length === C.MAX_PER_TICKER && f.entries[0].liquidity_usd === C.MAX_PER_TICKER + 39 && f.counts.over_cap === 40, f.counts)
  check('a file at every limit is within the size a file may be', C.MAX_ENTRIES * 1600 + C.MAX_LISTED_EVER * 50 + C.MAX_LEFT * 800 < C.MAX_FILE_BYTES)
  const src = source([pair('bsc', hex('d1'))])
  await go(tempDir('lookalikes-'), src, { maxRequests: 3 })
  check('no more requests than a run may make', src.urls.length === 3 && C.MAX_REQUESTS <= 1_200, src.urls.length)
  const d = tempDir('lookalikes-')
  const one = source([pair('bsc', hex('d1'))])
  await go(d, one, { maxRequests: 2 })
  const two = source([])
  await go(d, two, { maxRequests: 8 })
  const asked = (s) => s.urls.filter((u) => u.includes('/search?')).map((u) => new URL(u).searchParams.get('q'))
  check('the search goes on where the last run stopped, the stock with look-alikes first', asked(one).join() === 'QFM WBNB,QFM SOL' && asked(two).slice(0, 2).includes('ZQXW WBNB') && asked(two).filter((q) => / WBNB$/.test(q))[2] === 'Quillfeather Motors WBNB', [asked(one), asked(two)])
  const dq = tempDir('lookalikes-')
  await go(dq, source([pair('bsc', hex('d1'))], (u) => (u.includes('WBNB') ? new Response('no', { status: 500 }) : undefined)), { maxRequests: 2 })
  check('a question that was not answered does not count as asked', read(dq, 'bsc').asked_up_to === null && read(dq, 'solana').asked_up_to === 'QFM SOL', [read(dq, 'bsc').asked_up_to, read(dq, 'solana').asked_up_to])
  let t = DAY1
  const long = source([pair('bsc', hex('d1'))])
  const r = await go(tempDir('lookalikes-'), long, { now: () => t, sleep: async () => { t += C.RUN_MAX_MS / 2 } })
  check('no request starts after a run\'s time, and what was found is kept', long.urls.length === 2 && r.chains.bsc.reasons.includes('out_of_time') && r.chains.bsc.kept === 1, [long.urls.length, r.chains.bsc])
}

console.log('the file')
{
  const d = tempDir('lookalikes-'), f = C.stateFile(d, 'bsc')
  fs.writeFileSync(f, '{"schema":1,"chain":"bsc","entr')
  const r = await go(d, source([pair('bsc', hex('d1')), pair('solana', key(44))]))
  check('a file that is not whole is no empty file: it is left as it is, and the run fails', fs.readFileSync(f, 'utf8').endsWith('"entr') && !r.ok && r.chains.bsc.state === 'unreadable')
  check('...and the other chain goes on', read(d, 'solana').entries.length === 1)
  const src = fs.readFileSync(path.join(ROOT, 'scripts/stocks/lookalike-collect.mjs'), 'utf8')
  check('it is written beside, put on the disk, then renamed into place', /writeFileSync\(fd, text\); fs\.fsyncSync\(fd\) \} finally \{ fs\.closeSync\(fd\) \}\n    fs\.renameSync\(tmp, file\)/.test(src))
  const s = C.readState(d, 'solana'), old = fs.readFileSync(C.stateFile(d, 'solana'), 'utf8')
  let threw = false
  try { C.writeState(d, { ...s, note: 'n'.repeat(C.MAX_FILE_BYTES) }) } catch (_) { threw = true }
  check('a file past its size is not written, and the one before stays', threw && fs.readFileSync(C.stateFile(d, 'solana'), 'utf8') === old)
}

{
  const d = tempDir('lookalikes-'), f = C.stateFile(d, 'bsc'), good = () => source([pair('bsc', hex('d1')), pair('solana', key(44))])
  await go(d, good())
  const whole = read(d, 'bsc'), left = async (state) => { const text = typeof state === 'string' ? state : JSON.stringify(state); fs.writeFileSync(f, text); const r = await go(d, good()); return !r.ok && r.chains.bsc.state === 'unreadable' && fs.readFileSync(f, 'utf8') === text }
  check('a file larger than any this job writes is not read, nor written over', await left(JSON.stringify(whole) + ' '.repeat(C.MAX_FILE_BYTES)))
  const odd = [{ ...whole, schema: 2 }, { ...whole, chain: 'solana' }, { ...whole, entries: {} }, { ...whole, listed_ever: ['x'] }, { ...whole, list_counts: { xstocks: 'many' } }, { ...whole, list_counts: { xstocks: [{ day: '2026-12-01', n: 0 }] } }, { ...whole, left: [{ address: 'x' }] }, ...['x', [7], [{ status: 'unclear', symbol: 5, name: null, listed_address: 'x' }]].map((reviewed) => ({ ...whole, left: [{ address: hex('e8'), first_seen: iso(DAY1), status: 'unreviewed', symbol: null, name: null, listed_address: 'x', day: '2026-12-02', reason: 'no_match', reviewed }] })), { ...whole, entries: [{ ...whole.entries[0], reviewed: 'x' }] }, { ...whole, entries: [{ ...whole.entries[0], reviewed: [{ status: 'unclear', symbol: 5, name: null, listed_address: 'x' }] }] }, ...[{ address: 'x' }, { name: { a: 1 } }, { symbol: 5 }, { liquidity_usd: '9' }].map((o) => ({ ...whole, entries: [{ ...whole.entries[0], ...o }] }))], bad = []
  for (const [i, s] of odd.entries()) if (!await left(s)) bad.push(i)
  check('nor is one of another form', bad.length === 0, bad)
  fs.writeFileSync(f, JSON.stringify(whole))
  const rename = fs.renameSync
  let r
  try { fs.renameSync = (a, b) => { if (b === f) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return rename(a, b) }; r = await go(d, good(), { now: () => DAY1 + DAY }) } finally { fs.renameSync = rename }
  check('a write that failed is no good run, the file before stays, and nothing is left beside it', !r.ok && /ALARM bsc/.test(r.lines.join()) && JSON.stringify(read(d, 'bsc')) === JSON.stringify(whole) && fs.readdirSync(d).length === 2, [r.ok, fs.readdirSync(d)])
}

console.log('two runs')
{
  const d = tempDir('lookalikes-'), slow = (a) => { const s = source([pair('bsc', hex(a)), pair('solana', key(44))]); return { urls: s.urls, fetchImpl: async (...x) => { await new Promise((resolve) => setTimeout(resolve, 2)); return s.fetchImpl(...x) } } }
  const A = slow('e1'), B = slow('e2'), [a, b] = await Promise.all([go(d, A), go(d, B)])
  check('of two runs at once the second asks nothing and ends well', a.ok && b.ok && A.urls.length > 0 && B.urls.length === 0 && /another run/.test(b.lines.join()) && read(d, 'bsc').entries.map((e) => e.address).join() === hex('e1'), [A.urls.length, B.urls.length])
  check('...and the next one finds the directory free', !fs.existsSync(C.lockFile(d)) && (await go(d, slow('e2'))).chains.bsc.kept === 2)
  const held = (hours) => { fs.writeFileSync(C.lockFile(d), 'someone'); const t = Date.now() / 1000 - hours * 3600; fs.utimesSync(C.lockFile(d), t, t) }
  held(1)
  const w = slow('e3'), busy = await go(d, w)
  check('a lock of a run that may still be at work holds, and is not taken away', busy.ok && w.urls.length === 0 && fs.readFileSync(C.lockFile(d), 'utf8') === 'someone')
  check('...and the log line says how old it is', /60 minutes old/.test(busy.lines.join()), busy.lines)
  held(-0.05)
  check('a clock a little off is no reason', C.takeLock(d) === null)
  held(-1)
  const ahead = C.takeLock(d)
  check('a lock dated far ahead does not hold: its age would never come', typeof ahead === 'function')
  ahead?.()
  const release = C.takeLock(d)
  fs.writeFileSync(C.lockFile(d), 'someone')
  release?.()
  check('a run takes away its own lock and no other', fs.existsSync(C.lockFile(d)) && fs.readFileSync(C.lockFile(d), 'utf8') === 'someone')
  // Another run broke the dead lock and took the directory between this run's look and its move.
  const { renameSync, linkSync, writeFileSync } = fs
  const caught = (link) => {
    held(9)
    try { fs.renameSync = (a, b) => { fs.renameSync = renameSync; writeFileSync(C.lockFile(d), 'alive'); renameSync(a, b) }; if (link) fs.linkSync = link; return C.takeLock(d) } finally { fs.renameSync = renameSync; fs.linkSync = linkSync }
  }
  const theirsNow = caught()
  check('a live lock moved by mistake is put back', theirsNow === null && fs.existsSync(C.lockFile(d)) && fs.readFileSync(C.lockFile(d), 'utf8') === 'alive')
  check('...and where it cannot be, the directory is still not this run\'s', caught(() => { throw Object.assign(new Error('no links here'), { code: 'EPERM' }) }) === null)
  held(9)
  let stuck
  try { fs.renameSync = () => { throw Object.assign(new Error('held'), { code: 'EACCES' }) }; stuck = C.takeLock(d) } catch (_) { stuck = 'threw' } finally { fs.renameSync = renameSync }
  check('a dead lock that cannot be moved holds this once', stuck === null, stuck)
  fs.unlinkSync(C.lockFile(d))
  let full
  try { fs.writeFileSync = (f, ...a) => { if (typeof f === 'number') throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return writeFileSync(f, ...a) }; full = await go(d, slow('e1')) } finally { fs.writeFileSync = writeFileSync }
  check('a disk with no room fails the run and leaves no lock behind', !full.ok && !fs.existsSync(C.lockFile(d)))
  let broke = false
  try { await go(d, slow('e1'), { now: () => { throw new Error('a fault of ours') } }) } catch (_) { broke = true }
  check('nor does a run that broke', broke && !fs.existsSync(C.lockFile(d)))
  held(C.LOCK_STALE_MS / 3600e3 + 1)
  const tmp = path.join(d, 'lookalikes-bsc.json.123.0123456789ab.tmp'), theirs = path.join(d, 'notes.tmp')
  const aside = (n, hours) => { const f = `${C.lockFile(d)}.${n}.0123456789ab.stale`, at = Date.now() / 1000 - hours * 3600; fs.writeFileSync(f, 'x'); fs.utimesSync(f, at, at); return f }
  const [oldAside, newAside] = [aside(1, 9), aside(2, 0)]
  fs.writeFileSync(tmp, 'x'); fs.writeFileSync(theirs, 'x')
  const next = await go(d, slow('e3'))
  check('the lock of a run that was killed does not hold for ever', next.ok && next.chains.bsc?.kept === 3 && !fs.existsSync(C.lockFile(d)), fs.readdirSync(d))
  check('...what it left half written is swept, and no file of another\'s', !fs.existsSync(tmp) && fs.existsSync(theirs))
  check('...and an old lock moved aside, not one just moved', !fs.existsSync(oldAside) && fs.existsSync(newAside))
  const not = path.join(d, 'notes.tmp', 'here'), s = slow('e1'), r = await go(not, s)
  check('a directory that cannot be written is found out before anything is asked', !r.ok && s.urls.length === 0 && /ALARM/.test(r.lines.join()))
}

console.log('inert')
{
  const cli = (env) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/stocks/lookalike-collect.mjs')], { encoding: 'utf8', env: { ...process.env, POS_LOOKALIKES_DIR: '', ...env } })
  const r = cli({})
  check('with nothing configured it says one line, does nothing and exits 0', r.status === 0 && r.stdout.trim().split('\n').length === 1 && /nothing to do/.test(r.stdout) && r.stderr === '', [r.status, r.stdout, r.stderr])
  check('a directory that is not absolute is refused', cli({ POS_LOOKALIKES_DIR: 'here' }).status === 2)
  // The locks and the table of how long each takes name the job's own locks: that is no use of it.
  const { files } = repoFiles(ROOT)
  const naming = files.filter((f) => /\.(mjs|js|ts|sh|yml|html|json)$/.test(f) && !/^(tests\/locks\/|scripts\/lock-weights\.json$)/.test(f) && /lookalike-collect|lookalike-rules|stp-lookalikes|pos-lookalikes|POS_LOOKALIKES|lookalikes-(bsc|solana)/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')))
  check('no page, route, tool or deploy script names the job, its unit or its files', naming.filter((f) => !/^scripts\/stocks\/lookalike-(collect|rules)(\.test)?\.mjs$/.test(f)).length === 0, naming)
  const units = path.join(ROOT, 'deployment/systemd'), allow = fs.readFileSync(path.join(units, 'NOT-INSTALLED.txt'), 'utf8')
  check('the unit and its timer are on the list of units that are not installed', /^stp-lookalikes\.service: \S/m.test(allow) && /^stp-lookalikes\.timer: \S/m.test(allow))
  const unit = fs.readFileSync(path.join(units, 'stp-lookalikes.service'), 'utf8'), timer = fs.readFileSync(path.join(units, 'stp-lookalikes.timer'), 'utf8')
  check('the unit runs as pos, with no key, no capability, and limits on memory and processor', /^User=pos$/m.test(unit) && !/^EnvironmentFile|^LoadCredential/m.test(unit) && /^CapabilityBoundingSet=$/m.test(unit) && /^MemoryMax=512M$/m.test(unit) && /^CPUQuota=25%$/m.test(unit))
  check('...it writes to its own directory alone, and the keys and the other units\' private files are not there for it', /^ProtectSystem=strict$/m.test(unit) && !/^ReadWritePaths=/m.test(unit) && /^StateDirectory=pos-lookalikes$/m.test(unit) && ['-/etc/pos', '-/etc/stp', '-/var/lib/stp-impostor-buyers', '-/var/lib/stp-wallet-watch', '-/run/credentials'].every((p) => [...unit.matchAll(/^InaccessiblePaths=(.*)$/gm)].flatMap((m) => m[1].split(' ')).includes(p)))
  check('...it can gain no right it was not given', /^NoNewPrivileges=true$/m.test(unit))
  check('...after the network is up', /^After=network-online\.target$/m.test(unit) && /^Wants=network-online\.target$/m.test(unit))
  const minutes = Number(/^TimeoutStartSec=(\d+)min$/m.exec(unit)?.[1])
  check('...its time outlasts the run\'s own, so a run ends itself and writes', minutes * 60e3 >= C.RUN_MAX_MS + 15 * 60e3 && C.LOCK_STALE_MS > minutes * 60e3, minutes)
  check('...and the run\'s own holds every request at its pace', C.MAX_REQUESTS * (C.PACE_MS + 1000) <= C.RUN_MAX_MS)
  check('once a day, in a quiet hour of the night', /^OnCalendar=\*-\*-\* 02:\d\d:00$/m.test(timer))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
