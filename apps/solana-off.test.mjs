// @ts-check
// apps/solana-off.test.mjs: with STP_CHAIN_SOLANA unset, or set to anything but "1", Solana is not served: no enum, no
// document and no page takes it as a chain, nothing about it is read, and a request that names it is answered byte for
// byte as one that names a chain nobody has heard of. The same with BNB Chain on beside it. Then each combination of the
// two switches, in a process of its own: what it serves and what it reads. The switch on: apps/solana-verify.test.mjs.
//
// Run: node apps/solana-off.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 400) : '')
  console.log(line); stopAtExpect(line)
}

const MINT = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB' // a real spelling of 32 bytes, asked of fake lists alone
const A = '0x' + 'aa'.repeat(20)
const STRANGER = 'zzzzzz' // as long as `solana`, so even a length in an answer would be the same
// The chain as something served: the name as a value of a list, or any word that only the switch adds.
const SERVED = /"solana"|chain=solana|\bon solana\b|\bmint address|Solana address/i
const PAGES = ['/', '/now', '/docs/', '/api', '/pricing', '/status', '/scan', '/widget', '/security', '/impostors', '/history', '/llms.txt', '/llms-full.txt', '/openapi.json', '/server.json', '/.well-known/mcp.json', '/api/status', '/sitemap.xml', '/robots.txt', '/verify']

// The one sentence that names the chain and offers nothing: the changelog's title for the /desk page, which shows prices.
// Set aside only in /llms-full.txt (it carries the changelog), and only while the same entry says the check does not cover them.
const DESK_NOTE = /\*\*\/desk: tokenized stocks on Solana against the real share\.\*\*(?=(?:(?!\n- )[\s\S])*Solana tokens are not covered by the issuer check\.)/g
/** What of a page's text could offer the chain. @param {string} page @param {string} text */
const offering = (page, text) => (page === '/llms-full.txt' ? text.replace(DESK_NOTE, '') : text)

/** The site over lists that answer nothing but Coinbase's one token, in this process's switches. */
async function site () {
  const { createStocksWeb } = await import('./stocks-web.mjs')
  const { COINBASE_URL } = await import('../evm/core/stocks/registries.mjs')
  const tmp = tempDir('solana-off-')
  const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
  for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
  /** @type {string[]} */
  const read = []
  const fetchImpl = async (/** @type {unknown} */ url) => {
    read.push(String(url))
    if (String(url).startsWith(COINBASE_URL)) return new Response(JSON.stringify({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] }))
    return new Response('{}', { status: 503 })
  }
  const x402Module = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 120, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => 120,
    accepts: (/** @type {any} */ { resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    purchase: async () => ({ ok: true, header: 'r' }),
  })
  const app = createStocksWeb(/** @type {any} */ ({ listLocks: false, roots, now: () => Date.parse('2026-12-01T12:00:00Z'), fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module }))
  const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
  let ips = 0
  const ask = async (/** @type {string} */ p, /** @type {any} */ init = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`, { ...init, headers: { 'x-real-ip': `198.18.6.${(ips++ % 250) + 1}`, ...init.headers } })
    const h = [...r.headers].filter(([k]) => k !== 'date' && k !== 'server-timing').map(([k, v]) => `${k}: ${v}`).join('\n')
    return { status: r.status, h, t: await r.text() }
  }
  const post = (/** @type {string} */ p, /** @type {unknown} */ body) => ask(p, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) })
  await app.refreshAll()
  await app.verifyOnlyRefresh()
  return { app, ask, post, read }
}

/** What a process with these switches serves and reads, for the table of combinations. */
async function shape () {
  const { app, ask, post, read } = await site()
  try {
    const doc = JSON.parse((await ask('/openapi.json')).t)
    const tools = JSON.parse((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).t).result.tools
    const enumOf = (/** @type {string} */ name) => tools.find((/** @type {any} */ t) => t.name === name).inputSchema.properties.chain.enum.join()
    const vo = await ask('/api/status/verify-only')
    return {
      verify: enumOf('verify_stock_tokens'), others: [...new Set(tools.filter((/** @type {any} */ t) => t.name !== 'verify_stock_tokens' && t.inputSchema.properties?.chain?.enum).map((/** @type {any} */ t) => t.inputSchema.properties.chain.enum.slice(0, 2).join() + (t.inputSchema.properties.chain.enum[2] ?? '')))].sort().join(' '),
      openapi: Object.entries(doc.paths).filter(([, v]) => /"(bsc|solana)"/.test(JSON.stringify(v))).map(([k]) => k.split('/').pop()).join(),
      status: Object.keys(JSON.parse((await ask('/api/status')).t)).join(), state: vo.status === 200 ? JSON.parse(vo.t).chains.map((/** @type {any} */ c) => c.chain).join() : vo.status,
      // 400: not a chain, or not its address. 503: a chain whose list is not read yet.
      asks: (await Promise.all([['bsc', A], ['solana', MINT], ['bsc', MINT], ['solana', A], ['base', MINT]].map(([c, x]) => ask(`/api/verify?chain=${c}&address=${x}`)))).map((r) => r.status).join(),
      lists: read.filter((u) => /backed\.fi.*collateral|backed\.fi.*assets|backed\.fi.*page/i.test(u)).length, wallets: read.filter((u) => /system\/wallets/.test(u)).length, ondo: read.some((u) => /ondo/i.test(u)),
    }
  } finally { await app.stop() }
}

/** The whole off suite, in this process's switches. @param {string} chains  the chains verify takes here */
async function off (chains) {
  const beside = chains.includes('bsc') ? ' (BNB Chain on)' : ''
  const { chainsFor, isChain } = await import('../evm/core/stocks/chains.mjs')
  const { normAddress } = await import('../evm/core/stocks/address.mjs')
  check(`the table does not hold the chain, and a mint has no form${beside}`, !isChain('solana') && chainsFor('verify').join() === chains && normAddress('solana', MINT) === null)
  const { app, ask, post, read } = await site()
  try {
    for (const p of PAGES) {
      const r = await ask(p)
      const said = offering(p, r.t)
      check(`${p} does not offer the chain${beside}`, r.status < 500 && !SERVED.test(said), `${r.status} ${(said.match(new RegExp(`.{0,60}(?:${SERVED.source}).{0,60}`, 'i')) || [''])[0]}`)
    }
    const tools = (await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).t
    check(`no MCP tool takes it, in its enum, its words or its pattern${beside}`, tools.includes('verify_stock_tokens') && !SERVED.test(tools) && !tools.includes('1-9A-HJ-NP'))
    check(`nothing about it is read: not the issuer's wallets, not a node of the chain${beside}`, read.length > 0 && !read.some((u) => /solana|system\/wallets/i.test(u)) && (beside !== '' || !read.some((u) => /backed/i.test(u))), read.filter((u) => /solana|backed/i.test(u)).join())
    /** @param {string} what @param {(c: string) => Promise<{ status: number, h: string, t: string }>} f */
    const same = async (what, f) => {
      const x = await f('solana'), y = await f(STRANGER)
      check(`${what}: byte for byte an unknown chain${beside}`, x.status === y.status && x.t === y.t && x.h === y.h && !SERVED.test(x.t), `${x.status} ${x.t.slice(0, 160)} | ${y.status} ${y.t.slice(0, 160)}`)
      return x
    }
    const v = await same('GET /api/verify', (c) => ask(`/api/verify?chain=${c}&address=${MINT}`))
    check(`...a 400 in the words of the chains served${beside}`, v.status === 400 && JSON.parse(v.t).error === `chain must be one of ${chains.split(',').join(', ')}`, v.t)
    for (const p of [`/verify?chain=@&address=${MINT}`, `/api/verify?chain=@&addresses=${MINT}`, `/api/verify?chain=@&addresses=${A}`, `/api/verify?chain=@&address=${A}`, `/api/verify?chain=@&address=${MINT}&signed=1`, `/badge.svg?chain=@&address=${MINT}`, `/api/passport?chain=@&address=${MINT}`, '/api/passport?chain=@&ticker=NVDA', '/api/find?chain=@&q=NVDA', '/api/overview?chain=@', '/api/impostors?chain=@',
      '/api/history/cases?chain=@', `/api/archive/at?chain=@&address=${MINT}&date=2026-11-01`, `/api/simulate?chain=@&token=${MINT}&usd=25`, `/api/check_before_buy?chain=@&token=${MINT}&usd=25`, '/api/signals?chain=@', `/token?chain=@&address=${MINT}`]) await same('GET ' + p.replace('@', '<chain>').replace(MINT, '<mint>').replace(A, '0x…'), (c) => ask(p.replace('@', c)))
    /** @type {Array<[string, any]>} */
    const calls = [['verify_stock_tokens', { addresses: [A] }], ['verify_stock_tokens', { addresses: [MINT] }], ['find_stock_token', { query: 'NVDA' }], ['get_stock_passport', { address: MINT }], ['simulate_buy', { token: MINT, usd: 25 }], ['check_before_buy', { token: MINT, usd: 25 }], ['list_recent_impostors', {}], ['scan_wallet', { wallet: A }]]
    for (const [name, args] of calls) await same(`MCP ${name} ${Object.keys(args).join()}`, (c) => post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { chain: c, ...args } } }))
  } finally { await app.stop() }
}

const mode = process.argv[2]
if (mode === 'shape') { const s = await shape(); process.stdout.write('\nSHAPE ' + JSON.stringify(s) + '\n', () => process.exit(0)) } else if (mode === 'beside') {
  await off('base,robinhood,bsc')
  process.exitCode = failed ? 1 : 0
} else {
  /** This file again, in a process with these switches. @param {string} what @param {Record<string, string>} on */
  const again = (what, on) => spawnSync(process.execPath, [fileURLToPath(import.meta.url), what], { encoding: 'utf8', env: { ...process.env, STP_CHAIN_BSC: '', STP_CHAIN_SOLANA: '', ...on }, maxBuffer: 32 * 1024 * 1024 })
  // A value that is not the switch: it must count as unset.
  process.env.STP_CHAIN_SOLANA = 'true'
  process.env.STP_CHAIN_BSC = ''
  await off('base,robinhood')
  console.log('with BNB Chain on beside it')
  const b = again('beside', { STP_CHAIN_BSC: '1', STP_CHAIN_SOLANA: 'yes' }), lines = b.stdout.split('\n').filter((l) => /^ {2}(ok|FAIL) /.test(l))
  for (const l of lines) { if (l.startsWith('  FAIL')) check(l.slice(7), false); else check(l.slice(7), true) }
  check('that whole suite ran', b.status === 0 && lines.length > 40, b.stderr.slice(-300))

  console.log('each combination of the two switches')
  const of = (/** @type {Record<string, string>} */ on) => { const r = again('shape', on); return JSON.parse((r.stdout.match(/^SHAPE (.*)$/m) || ['', 'null'])[1]) || { error: r.stderr.slice(-300) } }
  const none = of({}), bsc = of({ STP_CHAIN_BSC: '1' }), sol = of({ STP_CHAIN_SOLANA: '1' }), both = of({ STP_CHAIN_BSC: '1', STP_CHAIN_SOLANA: '1' })
  const two = { others: none.others, status: 'base,robinhood' }
  const is = (/** @type {any} */ got, /** @type {any} */ want) => Object.entries({ ...two, ...want }).every(([k, v]) => got[k] === v)
  check('neither: two chains, no state route, no list of theirs read', is(none, { verify: 'base,robinhood', openapi: '', state: 404, asks: '400,400,400,400,400', lists: 0, wallets: 0 }) && !/bsc|solana/.test(none.others), JSON.stringify(none))
  check('BNB Chain alone: its list, and nothing of Solana', is(bsc, { verify: 'base,robinhood,bsc', openapi: 'verify', state: 'bsc', asks: '503,400,400,400,400', lists: 1, wallets: 0 }), JSON.stringify(bsc))
  check('Solana alone: its list and the issuer\'s wallets, and nothing of BNB Chain', is(sol, { verify: 'base,robinhood,solana', openapi: 'verify', state: 'solana', asks: '400,503,400,400,400', lists: 1, wallets: 1, ondo: none.ondo }), JSON.stringify(sol))
  check('both: each answers for its own addresses, from one read of the one list', is(both, { verify: 'base,robinhood,bsc,solana', openapi: 'verify', state: 'bsc,solana', asks: '503,503,400,400,400', lists: 1, wallets: 1 }), JSON.stringify(both))
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
