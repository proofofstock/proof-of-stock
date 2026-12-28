// evm/core/stocks/xstocks.test.mjs: the xStocks list reader. All or nothing: any page or record it does not fully
// understand throws, so the caller keeps the last good list. Synthetic pages only.
//
// Run: node evm/core/stocks/xstocks.test.mjs
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readXstocks, haltOf, XSTOCKS_NETWORKS, XSTOCKS_PAGE, XSTOCKS_FIRST_PAGE, XSTOCKS_MAX_PAGES, XSTOCKS_PAGE_MAX_BYTES } from './xstocks.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const addr = (n) => '0x' + n.toString(16).padStart(40, '0')
const norm = (a) => (/^0x[0-9a-fA-F]{40}$/.test(String(a)) ? String(a).toLowerCase() : null)
const asset = (n, over = {}) => ({
  id: `id-${n}`, symbol: `T${n}x`, name: `Test ${n} xStock`, isin: 'CH0000000001', underlyingSymbol: `T${n}`, underlyingIsin: 'US0000000001',
  isTradingHalted: false, trading: { isTradingHalted: false },
  deployments: [{ network: 'Ethereum', chainId: 1, address: addr(n) }, { network: 'BinanceSmartChain', chainId: 56, address: addr(n) }, { network: 'Solana', chainId: null, address: `So${n}AbCdEf` }],
  ...over,
})
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => asset(from + i))
/**
 * The list as the server gives it: pages from `first` (0, as the real one), the first when none is asked for. `over(page)`
 * may replace one page's answer.
 */
const serve = (assets, over = () => undefined, first = 0) => {
  const asked = []
  const f = async (url, o) => {
    const u = new URL(url), page = Number(u.searchParams.get('page') ?? first), size = Number(u.searchParams.get('pageSize'))
    asked.push({ page: u.searchParams.has('page') ? page : 'none', size, redirect: o?.redirect })
    if (page < first) return new Response('{"error":"Validation error"}', { status: 400 })
    const from = (page - first) * size, nodes = assets.slice(from, from + size)
    const answer = over(page) ?? { nodes, page: { currentPage: page, hasNextPage: from + size < assets.length } }
    return answer instanceof Response ? answer : new Response(typeof answer === 'string' ? answer : JSON.stringify(answer), { status: 200 })
  }
  f.asked = asked
  return f
}
const read = (assets, over, o = {}) => { const f = serve(assets, over); return readXstocks(f, { chain: 'bsc', norm, ...o }).then((r) => ({ r, f }), (e) => ({ e: String(e.message), f })) }
const refused = async (label, assets, over, why, o) => { const x = await read(assets, over, o); check(label, x.r === undefined && why.test(x.e || ''), x.r ? 'read ' + x.r.length : x.e) }

console.log('a good list')
{
  const { r, f, e } = await read(range(1, XSTOCKS_PAGE * 2 + 3))
  check('every page is read, in order, each once, and the first is asked for again without a number', r?.length === XSTOCKS_PAGE * 2 + 3 && f.asked.map((x) => x.page).join() === '0,none,1,2', e || f.asked.map((x) => x.page).join())
  check('a redirect is refused on every page', f.asked.every((x) => x.redirect === 'error'))
  check('a record: the issuer, the chain, its address and symbol, and what the list does not say is null', r && r[0].issuer === 'xstocks' && r[0].chain_id === 56 && r[0].address === addr(1) && r[0].symbol === 'T1x' && r[0].paused === null && r[0].multiplier === null && r[0].supply_known === false && r[0].trading_halted === false && r[0].trading_halted_basis === 'reported')
  check('the source and the counts ride along and are not in the records\' JSON', r && /page=0&/.test(r.source) && r.pages === 3 && r.not_deployed === 0 && !JSON.stringify(r).includes('api.backed.fi'))
  const full = await read(range(1, XSTOCKS_PAGE))
  check('a full last page: the next one is asked, and must be empty', full.r?.length === XSTOCKS_PAGE && full.f.asked.map((x) => x.page).join() === '0,none,1')
  const some = await read([asset(1), asset(2, { deployments: [{ network: 'Ethereum', chainId: 1, address: addr(2) }] })])
  check('an asset not deployed on the network is counted, not listed', some.r?.length === 1 && some.r.not_deployed === 1)
  const mixed = await read([asset(1, { deployments: [{ network: 'BinanceSmartChain', chainId: 56, address: '0x' + 'AB'.repeat(20) }] })])
  check('an address goes through the chain\'s own form', mixed.r?.[0].address === '0x' + 'ab'.repeat(20))
}

console.log('all or nothing')
{
  const many = range(1, XSTOCKS_PAGE + 5)
  await refused('a page that answers an error', many, (p) => (p === 1 ? new Response('{}', { status: 503 }) : undefined), /page 1: the list answered HTTP 503/)
  await refused('a page that is not JSON', many, (p) => (p === 1 ? '<html>' : undefined), /./)
  await refused('a page over the size cap', many, (p) => (p === 0 ? new Response(' '.repeat(XSTOCKS_PAGE_MAX_BYTES + 10)) : undefined), /./)
  await refused('a page without its nodes', many, (p) => (p === 1 ? { page: { currentPage: 1, hasNextPage: false } } : undefined), /not the shape/)
  await refused('a page that does not say whether more follow', many, (p) => (p === 1 ? { nodes: [], page: { currentPage: 1 } } : undefined), /not the shape/)
  await refused('a repeated page, under its own number', many, (p) => (p === 1 ? { nodes: many.slice(0, 5), page: { currentPage: 1, hasNextPage: false } } : undefined), /an asset listed twice: a repeated page/)
  await refused('another page than the one asked for', many, (p) => (p === 1 ? { nodes: many.slice(0, 5), page: { currentPage: 0, hasNextPage: false } } : undefined), /another came/)
  await refused('a short page that says more follow', many, (p) => (p === 0 ? { nodes: many.slice(0, 50), page: { currentPage: 0, hasNextPage: true } } : undefined), /short/)
  await refused('a page longer than asked for', many, (p) => (p === 0 ? { nodes: many, page: { currentPage: 0, hasNextPage: false } } : undefined), /more than was asked/)
  await refused('a full page that says it is the last while another follows', many, (p) => (p === 0 ? { nodes: many.slice(0, XSTOCKS_PAGE), page: { currentPage: 0, hasNextPage: false } } : undefined), /another followed/)
  await refused('a page size the list does not give', many, undefined, /page size/, { pageSize: XSTOCKS_PAGE + 1 })
  await refused('a list with no end', [], (p) => ({ nodes: Array.from({ length: XSTOCKS_PAGE }, (_, i) => asset(p * XSTOCKS_PAGE + i + 1)), page: { currentPage: p, hasNextPage: true } }), new RegExp(`more than ${XSTOCKS_MAX_PAGES} pages`))
  const dep = (d) => ({ deployments: [d] })
  await refused('an asset without a symbol', [asset(1), asset(2, { symbol: '' })], undefined, /without an id and a symbol/)
  await refused('an asset without its deployments', [asset(1), asset(2, { deployments: undefined })], undefined, /without a deployments list/)
  await refused('a deployment without an address', [asset(1, dep({ network: 'BinanceSmartChain', chainId: 56 }))], undefined, /without an address/)
  await refused('a deployment with an address of another form', [asset(1, dep({ network: 'BinanceSmartChain', chainId: 56, address: 'So11AbC' }))], undefined, /without an address/)
  await refused('the network\'s name with another chain id', [asset(1, dep({ network: 'BinanceSmartChain', chainId: 97, address: addr(1) }))], undefined, /do not go together/)
  await refused('the chain id under another name (a renamed network is never read as not deployed)', [asset(1, dep({ network: 'BNBChain', chainId: 56, address: addr(1) }))], undefined, /do not go together/)
  await refused('two deployments of one asset on the network', [asset(1, { deployments: [{ network: 'BinanceSmartChain', chainId: 56, address: addr(1) }, { network: 'BinanceSmartChain', chainId: 56, address: addr(2) }] })], undefined, /deployed twice/)
  await refused('two assets at one address, whatever the letter case', [asset(1, dep({ network: 'BinanceSmartChain', chainId: 56, address: '0x' + 'ab'.repeat(20) })), asset(2, dep({ network: 'BinanceSmartChain', chainId: 56, address: '0x' + 'AB'.repeat(20) }))], undefined, /address listed twice/)
  await refused('a chain the list has no network for', [asset(1)], undefined, /no network/, { chain: 'base' })
  await refused('an inherited name is no chain', [asset(1)], undefined, /no network/, { chain: 'constructor' })
  await refused('a chain id that is not the network\'s', [asset(1)], undefined, /chain id/, { chainId: 1 })
}

console.log('the first page')
{
  const many = range(1, XSTOCKS_PAGE * 2 + 3)
  const { r } = await read(many)
  check('an asset on page 0 is listed: the first and the last of it', XSTOCKS_FIRST_PAGE === 0 && r?.some((x) => x.address === addr(1)) && r.some((x) => x.address === addr(XSTOCKS_PAGE)))
  // The numbering moved to 1, in each way a server may answer page 0 then: never a shorter list.
  const from1 = async (page0) => { const f = serve(many, (p) => (p === 0 ? page0 : undefined), 1); return readXstocks(f, { chain: 'bsc', norm }).then((x) => 'read ' + x.length, (e) => e.message) }
  const page = (nodes, currentPage, hasNextPage = true) => ({ nodes, page: { currentPage, hasNextPage } }), top = many.slice(0, XSTOCKS_PAGE)
  const ways = { refused: await from1(undefined), 'answered as page 1': await from1(page(top, 1)), 'answered as page 0 with the first assets': await from1(page(top, 0)), 'answered empty': await from1(page([], 0, false)) }
  check('a list numbered from 1 throws, however it answers page 0', Object.values(ways).every((x) => x.startsWith('xstocks: ')), JSON.stringify(ways))
  // No page number helps here: the server's own first page is not the one the read began with.
  const late = serve(many)
  const skipped = await readXstocks(async (url, o) => late(new URL(url).searchParams.has('page') ? url.replace(/page=(\d+)/, (_, d) => 'page=' + (Number(d) + 1)) : url, o).then(async (x) => { const b = await x.json(); if (new URL(url).searchParams.has('page')) b.page.currentPage--; return new Response(JSON.stringify(b)) }), { chain: 'bsc', norm }).then((x) => 'read ' + x.length, (e) => e.message)
  check('pages in order but begun one page late: refused by the server\'s own first page', /did not begin at the first page/.test(skipped), skipped)
  const small = await read(many, undefined, { pageSize: 90 })
  check('a smaller page reads the same list', small.r?.length === many.length && small.f.asked.every((x) => x.size === 90) && /pageSize=100/.test(small.r.source))
}

console.log('the halt')
{
  const h = (own, trading) => haltOf({ isTradingHalted: own, trading })
  check('both say halted, both say not: the boolean', h(true, { isTradingHalted: true }).halted === true && h(false, { isTradingHalted: false }).halted === false)
  check('two halt fields that disagree are null, never "not halted"', [h(true, { isTradingHalted: false }), h(false, { isTradingHalted: true })].every((x) => x.halted === null && x.basis === 'halt_fields_disagree'))
  check('a missing or odd field is null, not reported', [h(false, undefined), h(undefined, { isTradingHalted: false }), h('false', { isTradingHalted: false }), haltOf(null)].every((x) => x.halted === null && x.basis === 'not_reported'))
}

console.log('a network with no EVM id (what a base58 chain needs)')
{
  const sol = { network: 'Solana', chainId: null }
  const base58 = (a) => (/^[1-9A-HJ-NP-Za-km-z]+$/.test(String(a)) ? String(a) : null)
  const { r, e } = await read([asset(1), asset(2)], undefined, { chain: undefined, network: sol, norm: base58 })
  check('its deployments are found by name and the address keeps its letter case', r?.length === 2 && r[0].address === 'So1AbCdEf' && r[0].chain_id === null, e)
  const other = await read([asset(1, { deployments: [{ network: 'Tron', chainId: null, address: 'TAbC' }, { network: 'Solana', chainId: null, address: 'So1AbC' }] })], undefined, { chain: undefined, network: sol, norm: base58 })
  check('another network without an id is not taken for it', other.r?.[0].address === 'So1AbC', other.e)
  check('Solana is known by its name and by no id', Object.keys(XSTOCKS_NETWORKS).join() === 'bsc,solana' && XSTOCKS_NETWORKS.solana.network === 'Solana' && XSTOCKS_NETWORKS.solana.chainId === null)
}

console.log('one pass for two chains')
{
  // With both chains served: the chain table is read once, at start, so in a process of its own.
  const probe = `
    const { readXstocksOn, XSTOCKS_WALLETS_URL, readXstocksWallets } = await import('./xstocks.mjs')
    const { encodeKey } = await import('./base58.mjs')
    const key = (n) => encodeKey(new Uint8Array(32).fill(n)), hex = (n) => '0x' + n.toString(16).padStart(40, '0')
    const asset = (n, sol = key(n), bsc = hex(n)) => ({ id: 'id-' + n, symbol: 'EX' + n + 'x', isTradingHalted: false, trading: { isTradingHalted: false }, deployments: [{ network: 'BinanceSmartChain', chainId: 56, address: bsc }, ...(sol ? [{ network: 'Solana', chainId: null, address: sol }] : [])] })
    const run = async (list) => { let asked = 0; const f = async (u) => { asked++; const q = new URL(u).searchParams, p = Number(q.get('page') ?? 0), s = Number(q.get('pageSize')); return new Response(JSON.stringify({ nodes: list.slice(p * s, (p + 1) * s), page: { currentPage: p, hasNextPage: (p + 1) * s < list.length } })) }
      try { const m = await readXstocksOn(f, ['bsc', 'solana']); return { asked, bsc: m.get('bsc') instanceof Error ? m.get('bsc').message : m.get('bsc').length, solana: m.get('solana') instanceof Error ? m.get('solana').message : m.get('solana').length, first: m.get('solana')[0]?.address === key(1), without: m.get('solana').not_deployed } } catch (e) { return { threw: e.message } } }
    const good = Array.from({ length: 101 }, (_, i) => asset(i + 1)), one = key(1)
    const flip = one.replace(/[a-z]/, (c) => c.toUpperCase())
    const wallets = async (body, status = 200) => readXstocksWallets(async (u, o) => { if (u !== XSTOCKS_WALLETS_URL || o.redirect !== 'error') throw new Error('another address, or a redirect followed'); return new Response(JSON.stringify(body), { status }) }, 'solana').then((s) => [...s].join(), (e) => 'threw')
    const W = (address, networkType = 'Svm') => ({ address, networkType })
    console.log(JSON.stringify({
      both: await run([...good, asset(150, null)]), badSol: await run([...good, asset(150, 'So1AbC')]), badBoth: await run([asset(1, 'So1AbC', '0x12')]), hexOnSolana: await run([asset(1, hex(5))]), page: await run([asset(1), asset(1)]),
      caseTwo: [flip !== one, await run([asset(1, one), asset(2, flip)])],
      wallets: [await wallets({ nodes: [W(key(7)), W(hex(1), 'Evm'), W(key(8))] }) === [key(7), key(8)].join(), await wallets({ nodes: [W(hex(1), 'Evm')] }), await wallets({ nodes: [] }), await wallets({ nodes: [W(hex(1))] }), await wallets({ nodes: [{ address: key(7) }] }), await wallets([W(key(7))]), await wallets({ nodes: [W(key(7))], page: { hasNextPage: true } }), await wallets({ nodes: [W(key(7))] }, 503)],
    }))`
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', env: { ...process.env, STP_CHAIN_BSC: '1', STP_CHAIN_SOLANA: '1' } })
  const o = JSON.parse(out.stdout || 'null') || {}
  check('both chains\' records from the requests one chain takes', o.both?.bsc === 102 && o.both?.solana === 101 && o.both?.without === 1 && o.both?.asked === 3 && o.both?.first === true, out.stderr + JSON.stringify(o.both))
  check('an address that is none of Solana\'s fails Solana and not BNB Chain', o.badSol?.bsc === 102 && /without an address of its chain/.test(o.badSol?.solana), JSON.stringify(o.badSol))
  check('a hex address is none of Solana\'s', /without an address of its chain/.test(o.hexOnSolana?.solana), JSON.stringify(o.hexOnSolana))
  check('both wrong, or a page that is wrong: no list for either', /without an address/.test(o.badBoth?.threw) && /listed twice/.test(o.page?.threw), JSON.stringify([o.badBoth, o.page]))
  check('the issuer\'s wallets: those of the chain\'s own kind', o.wallets?.[0] === true, JSON.stringify(o.wallets))
  check('...and none at all, another form, a next page or a failed read throws', o.wallets?.slice(1).length === 7 && o.wallets.slice(1).every((/** @type {string} */ x) => x === 'threw'), JSON.stringify(o.wallets))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
