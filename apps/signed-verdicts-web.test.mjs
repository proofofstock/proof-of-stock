// apps/signed-verdicts-web.test.mjs: signed verdicts through the site (apps/signed-verdicts.mjs), end to end.
//
//   - off (no key, or a key without STP_SIGNED_VERDICTS=1): every answer that does not ask is byte for byte what it was;
//     tools/list is unchanged; the key file is a 404; a request that asks (signed or nonce, on /verify, check_before_buy
//     or MCP) is refused with a 400 or -32602 that names signing_off, never a 200 without the statement it asked for;
//   - on: /verify, its batch, check_before_buy (GET and POST) and the two MCP tools return a statement that verifies
//     against the key file the site serves, or say why none was signed, from a closed list;
//   - a statement is never definite without definite coverage (Base here: Dinari's list unread; a co-issuer list that
//     was read and then failed); with every list read, a look-alike is impostor but refused no_block (no code read);
//   - a check_before_buy statement carries the answer's own code, action, policy hash and token;
//   - a statement from a key file of stage "test" is unknown_key (test_stage) unless the verifier allows test keys;
//   - the rate charge of a call is the same with and without `signed`;
//   - the key never reaches an answer, a header, a log line or a file the site writes.
//
// Run: node apps/signed-verdicts-web.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, batchUnits } from './stocks-web.mjs'
import { KEYS_PATH, identityOfBody, createSignedVerdicts, createBlockHashes, sinceOf } from './signed-verdicts.mjs'
import { ACTION_OF } from '../evm/core/stocks/answer-codes.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { EIP1967_IMPLEMENTATION_SLOT } from '../evm/core/stocks/code-fingerprint.mjs'
import { verifyVerdict, REASONS, NOTICE, policyHashOf, PUBLISHED_TEST_KEY } from '../evm/core/stocks/signed-verdict.mjs'
import { holdKey } from '../evm/core/stocks/verdict-key.mjs'
import { keccak256, typedDataDigest } from '../evm/core/stocks/eip712.mjs'
// A sentence that says a test key signs today, as if signing were on (live audit 24.12; outside review of #758).
const SIGNING_TODAY = /today'?s?[^.]{0,20}test(-stage)? key|test(-stage)? key today/i

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const SECRET = keccak256(Buffer.from('web test verdict key', 'utf8'))
const SECRET_HEX = SECRET.toString('hex')
const KEY = holdKey(SECRET)
const BLOCK_HASH = '0x' + 'be'.repeat(32)
const ENGINE = 'fedcba9876543210fedcba9876543210fedcba98'

const LISTED = '0xb200000000000000000000' + 'ab'.repeat(9)
const R = '0x' + 'cc'.repeat(20)
const IMP = '0x' + '44'.repeat(20)
const I1 = '0x' + 'b1'.repeat(20)
const ONDO = '0x' + 'd0'.repeat(20)
const NODE = 'https://node.test/base', RH_NODE = 'https://node.test/rh'
const word = (a) => '0x' + (a ? a.slice(2) : '').padStart(64, '0')
const chainState = { head: 5000, code: { [LISTED]: '0x363d3d373d3d3d363d73' + 'aa'.repeat(20) + '5af43d82803e903d91602b57fd5bf3', [I1]: '0x6080' + '01'.repeat(30), [R]: '0x6080' + 'cc'.repeat(30), [ONDO]: '0x6080' + 'd0'.repeat(30) }, slot: { [LISTED]: word(I1) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'signed-web-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const [c, items] of [['base', [{ address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-12-09T00:00:00Z' }]], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-10T06:00:00Z', chain: c, counts: {}, items }))
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
const node = (init) => {
  const body = JSON.parse(init.body)
  const one = (m) => {
    if (m.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: m.id, result: '0x' + chainState.head.toString(16) }
    if (m.method === 'eth_getStorageAt') return { jsonrpc: '2.0', id: m.id, result: m.params[1] === EIP1967_IMPLEMENTATION_SLOT ? (chainState.slot[m.params[0]] ?? word(null)) : word(null) }
    if (m.method === 'eth_getCode') return { jsonrpc: '2.0', id: m.id, result: chainState.code[m.params[0]] ?? '0x' }
    if (m.method === 'eth_getBlockByNumber') return { jsonrpc: '2.0', id: m.id, result: { number: m.params[0] } }
    if (m.method === 'eth_getLogs') return { jsonrpc: '2.0', id: m.id, result: [] }
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } }
  }
  return ok(Array.isArray(body) ? body.map(one) : one(body))
}
const fetchImpl = async (url, init) => {
  const u = String(url)
  if (u === NODE || u === RH_NODE) return node(init)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-10T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}
const t = Date.parse('2026-12-10T12:00:00Z')
const env = { STP_RPC_BASE: NODE, STP_RPC_ROBINHOOD: RH_NODE, STP_NODE_ANSWERS_PER_MIN: '20' }
const ondoRecord = { issuer: 'ondo', chain_id: 4663, address: ONDO, symbol: 'EXAon', name: 'Example (Ondo Tokenized)', isin: null, underlying_symbol: 'EXA', multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true, supply_known: false, paused: [], reference: null }
const coReaders = { ondo: async () => [ondoRecord], dinari: async () => { throw new Error('not read here') } }
// Every list read: Dinari's too (a dShare that is none of the tokens above), and Ondo's until it is made to fail.
const DSHARE = '0x' + 'd1'.repeat(20)
let ondoFails = false
const fullReaders = { ondo: async () => { if (ondoFails) throw new Error('ondo down'); return [ondoRecord] }, dinari: async () => [{ ...ondoRecord, issuer: 'dinari', chain_id: 8453, address: DSHARE, symbol: 'EXA.d', name: 'Example dShare', underlying_symbol: 'EXA' }] }

const logs = []
const blocksAsked = []
let fullClock = t
const make = async (name, signedVerdicts, readers = coReaders, clock = () => t, coExtra = {}) => {
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { readers, ...coExtra }, b20: { enabled: false }, roots, fetchImpl, now: clock, log: (m) => logs.push(String(m)),
    analytics: { dir: path.join(tmp, 'analytics-' + name) }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at-' + name), simulate: { fetchImpl, env }, code: { enabled: true, fetchImpl, env }, signedVerdicts })
  const { port } = await app.start(0, '127.0.0.1')
  await app.coRefresh()
  for (let i = 0; i < 200 && !(app.codeStatus()?.chains?.base && app.codeStatus()?.chains?.robinhood); i++) await new Promise((r) => setTimeout(r, 10))
  await app.codeRefresh()
  const raw = async (p, init) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`, init); return { status: r.status, text: await r.text(), headers: Object.fromEntries(r.headers) } }
  const get = async (p) => JSON.parse((await raw(p)).text)
  const mcpRaw = async (method, params) => (await raw('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).text
  const mcp = async (n, args) => JSON.parse(await mcpRaw('tools/call', { name: n, arguments: args }))
  return { app, raw, get, mcp, mcpRaw }
}
const blockHashOf = async (chain, n) => { blocksAsked.push(`${chain}:${n}`); return BLOCK_HASH }
const outputs = []
const keep = (x) => { outputs.push(typeof x === 'string' ? x : JSON.stringify(x)); return x }

console.log('the switch, the key and the block hashes, on their own')
{
  const base = { enabled: true, now: () => t, listsOf: () => [], blockHashOf: async () => BLOCK_HASH, keysUrl: 'https://x.test/k' }
  const pubLog = []
  const pub = createSignedVerdicts({ ...base, key: holdKey(keccak256(Buffer.from(PUBLISHED_TEST_KEY.seed, 'utf8'))), log: (m) => pubLog.push(m) })
  check('the golden vectors\' published test key never turns signing on, and the log says why', pub.on === false && pub.address === null && pubLog.some((l) => /published test key/.test(l)))
  const noKeyLog = []
  check('STP_SIGNED_VERDICTS=1 with no key: off, and the log says so', createSignedVerdicts({ ...base, key: null, log: (m) => noKeyLog.push(m) }).on === false && noKeyLog.some((l) => /no key is loaded/.test(l)))
  check('STP_VERDICT_KEY_SINCE: whole seconds or unset; a date or a unit turns signing off', sinceOf(undefined) === 0 && sinceOf('') === 0 && sinceOf('1797523942') === 1797523942 && Number.isNaN(sinceOf('2026-12-17')) && Number.isNaN(sinceOf('10s')) &&
    createSignedVerdicts({ ...base, key: KEY, sinceS: sinceOf('2026-12-17') }).on === false && createSignedVerdicts({ ...base, key: KEY, sinceS: sinceOf('1797523942') }).on === true)
  const throwing = createSignedVerdicts({ ...base, key: KEY, listsOf: () => { throw new Error('a list reader broke') } })
  const settle = async (p) => { try { return await p } catch (e) { return { threw: String(e && e.message) } } }
  const tr = await settle(throwing.sign({ chain: 'base', token: LISTED, code: 'issuer_listed', identity: 'listed', definite: true, blockNumber: 5000 }))
  check('a list reader that throws: a closed refusal, never a throw', tr.signed_verdict === null && REASONS.includes(tr.signed_verdict_refused), JSON.stringify(tr))
  const odd = await settle(throwing.sign({ chain: 'base', token: LISTED, code: 'issuer_listed', identity: 'listed', definite: true, blockNumber: 5000, nonce: 12345 }))
  check('a nonce that is not a string of the form: malformed, never signed', odd.signed_verdict === null && odd.signed_verdict_refused === 'malformed')
  const proto = await settle(throwing.sign({ chain: 'constructor', token: LISTED }))
  check('a chain named after an object key: malformed', proto.signed_verdict_refused === 'malformed')

  let asks = 0
  const answer = { hash: '0x' + 'Ab'.repeat(32), number: '0x1388' }
  const hashes = createBlockHashes({ rpcs: { base: ['https://n1.test', 'https://n2.test'] }, fetchImpl: async () => { asks++; return { ok: true, json: async () => ({ result: answer }) } } })
  const many = await Promise.all(Array.from({ length: 20 }, () => hashes('base', 5000)))
  check('twenty signed answers naming one block: the nodes are asked once, the hash lower-cased', asks === 1 && many.every((h) => h === '0x' + 'ab'.repeat(32)), String(asks))
  let missAsks = 0
  const misses = createBlockHashes({ rpcs: { base: ['https://n1.test', 'https://n2.test'] }, missKeepMs: 60, fetchImpl: async () => { missAsks++; return { ok: true, json: async () => ({ result: { hash: '0x' + 'cd'.repeat(32), number: '0x1' } }) } } })
  const m1 = await misses('base', 5000)
  await misses('base', 5000)
  check('a node answering another block number: no hash; every node asked once, and the miss is kept a while', m1 === null && missAsks === 2, String(missAsks))
  await new Promise((r) => setTimeout(r, 120))
  await misses('base', 5000)
  check('...and asked again once the miss is dropped', missAsks === 4, String(missAsks))
  check('a chain without nodes, or a block that is not a positive integer: null, nothing asked', (await hashes('nowhere', 5)) === null && (await hashes('base', 0)) === null && (await hashes('base', 1.5)) === null && asks === 1)
}

const off = await make('off', { key: null })
const disabled = await make('disabled', { key: KEY, enabled: false, blockHashOf, engine: ENGINE })
const on = await make('on', { key: KEY, enabled: true, blockHashOf, engine: ENGINE })
const full = await make('full', { key: KEY, enabled: true, blockHashOf, engine: ENGINE }, fullReaders, () => fullClock, { everyMs: 1 })
let stopped = false
try {
  console.log('off: every answer as it was')
  const paths = [`/verify?chain=base&address=${LISTED}`, `/verify?chain=robinhood&address=${R}`, `/verify?chain=base&addresses=${LISTED},${IMP}`, `/verify?chain=base&address=${LISTED}&receipt=1`]
  for (const p of paths) {
    const name = `${p.split('?')[0]} ${p.includes('addresses') ? 'batch' : p.includes('receipt') ? 'receipt' : p.split('chain=')[1].split('&')[0]}`
    const a = await off.raw(p), c = await disabled.raw(p), d = await on.raw(p)
    keep(a.text); keep(c.text); keep(d.text)
    check(`${name}: without signed, off, with a key not turned on and on, byte for byte the same answer`, a.text === c.text && a.text === d.text && a.headers['cache-control'] === c.headers['cache-control'] && a.headers['cache-control'] === d.headers['cache-control'], a.text.slice(0, 120) + ' vs ' + d.text.slice(0, 120))
    for (const [s2, q] of [[off, '&signed=1'], [disabled, '&signed=1'], [off, '&nonce=0x' + '5a'.repeat(32)], [off, '&signed=true']]) {
      const b = keep(await s2.raw(p + q))
      check(`...${q.split('=')[0].slice(1)} asked of a server that does not sign: 400, signing_off`, b.status === 400 && JSON.parse(b.text).signed_verdict_refused === 'signing_off', b.text.slice(0, 160))
    }
  }
  const listOff = await off.mcpRaw('tools/list', {}), listDisabled = await disabled.mcpRaw('tools/list', {}), listOn = JSON.parse(await on.mcpRaw('tools/list', {}))
  check('tools/list: unchanged off and with a key not turned on', listOff === listDisabled)
  check('off: no tool offers signed or nonce', !/"signed"|"nonce"/.test(listOff))
  const schemaOf = (l, n) => l.result.tools.find((x) => x.name === n).inputSchema.properties
  check('...on, verify_stock_tokens and check_before_buy take signed and nonce, and no other tool does', ['verify_stock_tokens', 'check_before_buy'].every((n) => schemaOf(listOn, n).signed?.type === 'boolean' && schemaOf(listOn, n).nonce?.pattern) && listOn.result.tools.filter((x) => x.inputSchema.properties?.signed).length === 2)
  check('off: no key file (404)', (await fetchStatus(off, KEYS_PATH)) === 404 && (await fetchStatus(disabled, KEYS_PATH)) === 404)
  const cbOff = await off.raw(`/api/check_before_buy?chain=base&token=${IMP}&usd=100&signed=1`)
  check('off: check_before_buy GET with signed=1: 400, signing_off', cbOff.status === 400 && JSON.parse(cbOff.text).signed_verdict_refused === 'signing_off', cbOff.text.slice(0, 200))
  const cbOffP = await off.raw('/api/check_before_buy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: IMP, usd: 100, signed: true }) })
  check('off: check_before_buy POST with signed: true: 400, signing_off', cbOffP.status === 400 && JSON.parse(cbOffP.text).signed_verdict_refused === 'signing_off', cbOffP.text.slice(0, 200))
  for (const [tool, args] of [['verify_stock_tokens', { chain: 'base', addresses: [LISTED], signed: true }], ['check_before_buy', { chain: 'base', token: IMP, usd: 100, nonce: '0x' + '5a'.repeat(32) }]]) {
    const mOff = await off.mcp(tool, args)
    check(`off: ${tool} over MCP with ${Object.keys(args).pop()}: -32602 naming signing_off`, mOff.error?.code === -32602 && /signing_off/.test(mOff.error.message), JSON.stringify(mOff).slice(0, 200))
  }
  const units = (args, signedOn) => batchUnits(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_before_buy', arguments: args } }), { signedOn })
  console.log('off: an explicit signed false (or 0) asks for nothing')
  const vz = keep(await off.raw(`/verify?chain=base&address=${LISTED}&signed=0`)), vplain = await off.raw(`/verify?chain=base&address=${LISTED}`)
  check('off: /verify with signed=0: the answer as without it', vz.status === 200 && vz.text === vplain.text, vz.text.slice(0, 160))
  check('...signed=0 with a nonce: still refused (signing_off)', (await off.raw(`/verify?chain=base&address=${LISTED}&signed=0&nonce=0x${'5a'.repeat(32)}`)).status === 400)
  check('...signed=0 twice: refused, never read as one', (await off.raw(`/verify?chain=base&address=${LISTED}&signed=0&signed=0`)).status === 400)
  const cz = keep(await off.raw(`/api/check_before_buy?chain=base&token=${IMP}&usd=100&signed=0`)), cplain = await off.raw(`/api/check_before_buy?chain=base&token=${IMP}&usd=100`)
  check('off: check_before_buy GET with signed=0: the same status and decision as without it', cz.status === cplain.status && cz.status !== 400 && JSON.parse(cz.text).decision === JSON.parse(cplain.text).decision, cz.text.slice(0, 200))
  const czp = keep(await off.raw('/api/check_before_buy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: IMP, usd: 100, signed: false }) }))
  check('off: check_before_buy POST with signed: false: answered, not signing_off', czp.status === cplain.status && !/signing_off/.test(czp.text), czp.text.slice(0, 200))
  check('...POST with signed: false and a nonce: still signing_off', /signing_off/.test((await off.raw('/api/check_before_buy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: IMP, usd: 100, signed: false, nonce: '0x' + '5a'.repeat(32) }) })).text))
  const mz = await off.mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED], signed: false })
  check('off: verify_stock_tokens over MCP with signed: false: answered', !mz.error && mz.result && !mz.result.isError, JSON.stringify(mz).slice(0, 200))
  const mzc = await disabled.mcp('check_before_buy', { chain: 'base', token: IMP, usd: 100, signed: false })
  check('off: check_before_buy over MCP with signed: false: answered, not -32602', !mzc.error, JSON.stringify(mzc).slice(0, 200))
  check('off: check_before_buy with signed: false costs what the call costs (10), never the refusal\'s 1', units({ chain: 'base', token: IMP, usd: 100, signed: false }, false) === 10)
  check('off: no block hash was asked for', blocksAsked.length === 0)
  check('off: check_before_buy with signed costs what a refused call costs (1), as before', units({ chain: 'base', token: IMP, usd: 100, signed: true }, false) === 1)
  check('on: check_before_buy costs the same with or without signed (10, 15 with a wallet)', units({ chain: 'base', token: IMP, usd: 100, signed: true, nonce: '0x' + '0'.repeat(64) }, true) === 10 && units({ chain: 'base', token: IMP, usd: 100 }, true) === 10 && units({ chain: 'base', token: IMP, usd: 100, wallet: '0x' + '12'.repeat(20), signed: true }, true) === 15)

  console.log('on: the key file')
  const ks = keep(await on.get(KEYS_PATH))
  check('the key file names the address only, stage test, active', ks.version === 1 && ks.stage === 'test' && ks.keys.length === 1 && ks.keys[0].keyId === KEY.address && ks.keys[0].status === 'active', JSON.stringify(ks))
  const nowS = Math.floor(t / 1000)
  const vfy = (s, o = {}) => verifyVerdict(s, { keys: ks, nowS, allowTestStage: true, ...o })

  console.log('on: /verify on Robinhood Chain (both lists read): a definite statement')
  const rh = keep(await on.raw(`/verify?chain=robinhood&address=${R}&signed=1`))
  const rhb = JSON.parse(rh.text)
  const st = rhb.signed_verdict?.statement
  check('a listed answer with signed_verdict, its statement valid against the served key file', st && vfy(st, { expectToken: R, expectChain: 'robinhood' }).exit === 0, JSON.stringify(rhb.signed_verdict ?? rhb.signed_verdict_refused).slice(0, 300))
  check('...it says listed, issuer_listed_off_hours or issuer_listed, definite, both lists, the block and its hash, the engine', st.message.verdict === 'listed' && st.message.code === rhb.code && st.message.coverageVerdict === 'definite' && st.message.lists.map((l) => l.issuer).join() === 'ondo,robinhood' && st.message.blockNumber === '5000' && st.message.blockHash === BLOCK_HASH && st.message.engine === '0x' + ENGINE + '0'.repeat(24), JSON.stringify(st.message))
  const plain = JSON.parse((await on.raw(`/verify?chain=robinhood&address=${R}`)).text)
  check('...the answer\'s own fields unchanged, the statement among them', Object.keys(plain).every((k) => k in rhb) && Object.keys(rhb).filter((k) => !(k in plain)).join() === 'signed_verdict' && rhb.code === plain.code && rhb.listed === plain.listed, JSON.stringify([Object.keys(plain), Object.keys(rhb)]))
  check('...never shared by a cache', /no-store/.test(rh.headers['cache-control']))
  check('...the typed data hashes to the digest given', typedDataDigest({ ...rhb.signed_verdict.typed_data, types: rhb.signed_verdict.typed_data.types }).toString('hex') === rhb.signed_verdict.digest.slice(2))
  check('...the statement in another chain\'s domain does not verify', vfy({ ...st, domain: { ...st.domain, chainId: 8453 } }).exit !== 0)
  check('...the block named is the one the answer was read at, and its hash was asked for that chain and block', st.message.blockNumber === String(rhb.checked_block) && blocksAsked.includes('robinhood:5000'))
  const strict = verifyVerdict(st, { keys: ks, nowS })
  check('...a verifier that does not allow test keys: unknown_key, test_stage (exit 3)', strict.exit === 3 && strict.reason === 'test_stage' && strict.stage === 'test', JSON.stringify(strict))
  for (const [q, why] of [['&signed=true', 'signed takes 1'], ['&nonce=0x' + '5a'.repeat(32), 'nonce needs signed=1']]) {
    const x = await on.raw(`/verify?chain=robinhood&address=${R}${q}`)
    check(`on: ${why}: 400`, x.status === 400 && JSON.parse(x.text).error === why, x.text.slice(0, 160))
  }
  const nonce = '0x' + '5a'.repeat(32)
  const rn = keep(await on.get(`/verify?chain=robinhood&address=${R}&signed=1&nonce=${nonce}`))
  check('a nonce rides inside the signature', rn.signed_verdict?.statement.message.requestNonce === nonce && vfy(rn.signed_verdict.statement).exit === 0)
  const badNonce = await on.raw(`/verify?chain=robinhood&address=${R}&signed=1&nonce=0x12`)
  check('a malformed nonce: 400', badNonce.status === 400 && /nonce/.test(badNonce.text))
  const rr = keep(await on.get(`/verify?chain=robinhood&address=${R}&signed=1&receipt=1`))
  check('with receipt=1 too: the receipt and the statement', rr.receipt?.format && vfy(rr.signed_verdict.statement).exit === 0)
  const co = keep(await on.get(`/verify?chain=robinhood&address=${ONDO}&signed=1`))
  check('a token on Ondo\'s list: listed, definite, verifies', co.signed_verdict && vfy(co.signed_verdict.statement).exit === 0 && co.signed_verdict.statement.message.verdict === 'listed', JSON.stringify(co.signed_verdict_refused))

  console.log('on: Base, with Dinari\'s list unread: never definite')
  const bl = keep(await on.get(`/verify?chain=base&address=${LISTED}&signed=1`))
  check('a listed answer is not signed as listed: refused, coverage_not_definite', bl.listed === true && bl.signed_verdict === null && bl.signed_verdict_refused === 'coverage_not_definite', JSON.stringify({ s: bl.signed_verdict, r: bl.signed_verdict_refused }))
  const bi = keep(await on.get(`/verify?chain=base&address=${IMP}&signed=1`))
  check('a look-alike with no verdict (cannot_tell): signed as unknown, or refused for want of a block', (bi.signed_verdict && vfy(bi.signed_verdict.statement).exit === 0 && bi.signed_verdict.statement.message.verdict === 'unknown') || bi.signed_verdict_refused === 'no_block', JSON.stringify({ code: bi.code, r: bi.signed_verdict_refused }))
  check('every refusal reason is from the closed list', [bl, bi].every((b) => b.signed_verdict_refused == null || REASONS.includes(b.signed_verdict_refused)))

  console.log('on: the batch')
  const bt = keep(await on.get(`/verify?chain=robinhood&addresses=${R},${ONDO}&signed=1`))
  check('each result signed on its own, each valid for its own token', bt.results.length === 2 && bt.results.every((r) => r.signed_verdict && vfy(r.signed_verdict.statement, { expectToken: r.address }).exit === 0), JSON.stringify(bt.results.map((r) => r.signed_verdict_refused)))
  check('...the counts unchanged', bt.count === 2 && bt.listed === 2)

  console.log('on: MCP')
  const mv = keep(await on.mcp('verify_stock_tokens', { chain: 'robinhood', addresses: [R], signed: true, nonce }))
  const ms = mv.result?.structuredContent?.results?.[0]?.signed_verdict?.statement
  check('verify_stock_tokens: the statement survives the answer\'s bounding and verifies', ms && vfy(ms).exit === 0 && ms.message.requestNonce === nonce && ms.message.notice === NOTICE, JSON.stringify(mv).slice(0, 300))
  const mv0 = await on.mcp('verify_stock_tokens', { chain: 'robinhood', addresses: [R] })
  check('...without signed, no signed field', !JSON.stringify(mv0).includes('signed_verdict'))
  const mc = keep(await on.mcp('check_before_buy', { chain: 'base', token: IMP, usd: 100, signed: true }))
  const mcs = mc.result?.structuredContent
  check('check_before_buy over MCP takes signed: a decision, and a statement or a closed reason', mcs && ['deny', 'unknown'].includes(mcs.decision) && ((mcs.signed_verdict && vfy(mcs.signed_verdict.statement).exit === 0) || REASONS.includes(mcs.signed_verdict_refused)), JSON.stringify(mc).slice(0, 300))
  const mc0 = await on.mcp('check_before_buy', { chain: 'base', token: IMP, usd: 100 })
  check('...without signed, no signed field', !JSON.stringify(mc0).includes('signed_verdict') && mc0.result?.structuredContent?.decision === mcs.decision)
  const mBad = await on.mcp('verify_stock_tokens', { chain: 'robinhood', addresses: [R], signed: true, nonce: '0x12' })
  check('on: a malformed nonce over MCP: -32602 before any answer', mBad.error?.code === -32602, JSON.stringify(mBad).slice(0, 200))
  const mLone = await full.mcp('check_before_buy', { chain: 'robinhood', token: R, usd: 100, nonce })
  check('on: a nonce without signed over MCP: -32602', mLone.error?.code === -32602 && /nonce needs signed/.test(mLone.error.message), JSON.stringify(mLone).slice(0, 200))

  console.log('on: check_before_buy over HTTP')
  const hg = keep(await on.get(`/api/check_before_buy?chain=base&token=${IMP}&usd=100&signed=1`))
  check('GET with signed=1: a decision, and a statement or a closed reason', ['deny', 'unknown'].includes(hg.decision) && (hg.signed_verdict === null ? REASONS.includes(hg.signed_verdict_refused) : vfy(hg.signed_verdict.statement).exit === 0), JSON.stringify(hg).slice(0, 200))
  const hp = keep(await on.raw('/api/check_before_buy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: IMP, usd: 100, signed: true }) }))
  check('POST with signed: true: the same', hp.status === 200 && JSON.parse(hp.text).decision === hg.decision && 'signed_verdict' in JSON.parse(hp.text), hp.status + ' ' + hp.text.slice(0, 200))
  const hx = await on.raw('/api/check_before_buy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: IMP, usd: 100, signed: 'yes' }) })
  check('POST with signed not a boolean: 400', hx.status === 400)
  const h0 = await on.get(`/api/check_before_buy?chain=base&token=${IMP}&usd=100`)
  check('...without signed, no signed field', !('signed_verdict' in h0) && !('signed_verdict_refused' in h0))

  console.log('every list read (Dinari too): definite on Base; a look-alike is impostor and not signed')
  const fl = keep(await full.get(`/verify?chain=base&address=${LISTED}&signed=1`))
  check('a listed token on Base: listed, definite, both lists named', fl.signed_verdict && vfy(fl.signed_verdict.statement, { expectToken: LISTED, expectChain: 'base' }).exit === 0 && fl.signed_verdict.statement.message.verdict === 'listed' && fl.signed_verdict.statement.message.lists.map((l) => l.issuer).join() === 'coinbase,dinari', JSON.stringify({ r: fl.signed_verdict_refused, cov: fl.coverage_verdict }))
  const fi = keep(await full.get(`/verify?chain=base&address=${IMP}&signed=1`))
  // A look-alike's code is not read (only listed tokens' are), so its answer names no block and R10 refuses to sign it:
  // a known limit of this release (docs/reference/signed-verdicts.md). Its identity is still impostor, never listed.
  check('a look-alike with every list read: identity impostor, definite in the answer, and refused no_block (its code is not read)', Boolean(fi.impostor) && fi.listed === false && fi.coverage_verdict === 'definite' && identityOfBody(fi) === 'impostor' && fi.signed_verdict === null && fi.signed_verdict_refused === 'no_block', JSON.stringify({ code: fi.code, cov: fi.coverage_verdict, r: fi.signed_verdict_refused }))
  check('...identityOfBody: listed, not listed, impostor, and nothing to state', identityOfBody({ listed: true }) === 'listed' && identityOfBody({ listed: false }) === 'not_listed' && identityOfBody({ listed: false, impostor: true }) === 'impostor' && identityOfBody({}) === 'unknown' && identityOfBody({ listed: 'yes' }) === 'unknown')
  const lr = fl.signed_verdict?.statement.message.lists ?? []
  check('...each list as read: its hash and when, not stale', lr.length === 2 && lr.every((l) => /^0x[0-9a-f]{64}$/.test(l.listHash) && l.stale === false && Number(l.readAt) <= nowS && Number(l.readAt) > nowS - 3600), JSON.stringify(lr))
  const policy = { max_premium: 0.05 }
  const mr = keep(await full.mcp('check_before_buy', { chain: 'robinhood', token: R, usd: 100, policy, signed: true, nonce }))
  const mrs = mr.result?.structuredContent
  const mst = mrs?.signed_verdict?.statement
  check('check_before_buy on a listed token: the statement is of this answer: its code and action, its token, the policy hash and the nonce',
    mst && vfy(mst, { expectToken: R, expectChain: 'robinhood', expectNonce: nonce }).exit === 0 && mst.message.code === mrs.code && mst.message.action === ACTION_OF[mrs.code] &&
      mst.message.verdict === 'listed' && mst.message.policyHash === policyHashOf(mrs.policy ?? null) && mst.message.policyHash !== '0x' + '0'.repeat(64),
    JSON.stringify({ code: mrs?.code, policy: mrs?.policy, r: mrs?.signed_verdict_refused, m: mst?.message }).slice(0, 400))
  const hr = keep(await full.get(`/api/check_before_buy?chain=robinhood&token=${R}&usd=100&signed=1&nonce=${nonce}`))
  check('GET on a listed token: the statement is of this answer (code, action, token, nonce)', hr.signed_verdict && vfy(hr.signed_verdict.statement, { expectToken: R, expectNonce: nonce }).exit === 0 && hr.signed_verdict.statement.message.code === hr.code && hr.signed_verdict.statement.message.action === ACTION_OF[hr.code], JSON.stringify({ code: hr.code, r: hr.signed_verdict_refused }))
  const hl = await full.raw(`/api/check_before_buy?chain=robinhood&token=${R}&usd=100&nonce=${nonce}`)
  check('GET with a nonce and no signed=1: 400', hl.status === 400 && /nonce needs signed=1/.test(hl.text), hl.text.slice(0, 160))
  const hpl = await full.raw('/api/check_before_buy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'robinhood', token: R, usd: 100, nonce }) })
  check('POST with a nonce and no signed: true: 400', hpl.status === 400 && /nonce needs signed/.test(hpl.text), hpl.text.slice(0, 160))
  const before = keep(await full.get(`/verify?chain=robinhood&address=${R}&signed=1`))
  ondoFails = true
  fullClock += 1000
  await full.app.coRefresh()
  const after = keep(await full.get(`/verify?chain=robinhood&address=${R}&signed=1`))
  const ondoAfter = after.signed_verdict?.statement.message.lists.find((l) => l.issuer === 'ondo')
  check('a co-issuer list read once and then failing: never signed definite', before.signed_verdict?.statement.message.coverageVerdict === 'definite' && (after.signed_verdict === null ? after.signed_verdict_refused === 'coverage_not_definite' : after.signed_verdict.statement.message.coverageVerdict === 'none' && ondoAfter?.stale === true), JSON.stringify({ r: after.signed_verdict_refused, m: after.signed_verdict?.statement.message }).slice(0, 300))

  console.log('the key never leaves')
  for (const s2 of [off, disabled, on, full]) await s2.app.stop()
  stopped = true
  const files = []
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else files.push(fs.readFileSync(p)) } }
  walk(tmp)
  const everything = [...outputs, ...logs, ...files.map((b) => b.toString('latin1'))].join('\n').toLowerCase()
  check('no answer, header, log line or written file holds the key (hex, or its first 16 hex digits)', !everything.includes(SECRET_HEX) && !everything.includes(SECRET_HEX.slice(0, 16)) && !files.some((b) => b.includes(SECRET)), `${outputs.length} answers, ${logs.length} log lines, ${files.length} files`)
  check('...the log names the address that signs', logs.some((l) => l.includes(KEY.address)))
  const written = []
  const walk2 = (d) => { if (!fs.existsSync(d)) return; for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk2(p); else written.push(p) } }
  walk2(path.join(tmp, 'analytics-on'))
  check('the analytics files were written before the scan above (the sites were stopped first, so all of them)', written.length > 0, String(written.length))
} finally {
  if (!stopped) for (const s2 of [off, disabled, on, full]) await s2.app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

async function fetchStatus (s, p) { return (await s.raw(p)).status }

console.log('the docs say the key file only as a state of signing (live audit, 24.12: the file answered 404 while the docs said it read "stage": "test")')
{
  const ref = fs.readFileSync(new URL('../docs/reference/signed-verdicts.md', import.meta.url), 'utf8')
  const how = fs.readFileSync(new URL('../docs/how-to/keep-a-signed-verdict.md', import.meta.url), 'utf8')
  const threat = fs.readFileSync(new URL('../docs/explanation/threat-model.md', import.meta.url), 'utf8')
  const unconditional = SIGNING_TODAY
  check('the reference ties the test key to signing being on', /while it is on, the key that signs is a test key/.test(ref) && !unconditional.test(ref))
  check('...and the how-to too', /While signing is on, the key is a test key/.test(how) && !unconditional.test(how.replace(/\s+/g, ' ')))
  check('...and the threat model', /While signing is on, the key is a test key/.test(threat) && !unconditional.test(threat.replace(/\s+/g, ' ')))
  const security = fs.readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8').replace(/\s+/g, ' ')
  const httpRow = (fs.readFileSync(new URL('../docs/reference/http-api.md', import.meta.url), 'utf8').split('\n').find((l) => l.startsWith('| `signed` | no | `1`: add a `signed_verdict`')) || '')
  check('...and SECURITY.md and the HTTP reference\'s signed row', /While signing is on, they are signed with a test-stage key/.test(security) && !unconditional.test(security) && /while signing is on, a test-stage key/.test(httpRow) && !unconditional.test(httpRow), [security.match(/signed verdicts\.[^)]{0,120}/)?.[0], httpRow.slice(0, 160)])
  check('...and both say a 404 means no signing', /key file answers 404, this server does not sign/.test(ref) && /answers 404, the server does not sign/.test(how.replace(/\s+/g, ' ')))
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
