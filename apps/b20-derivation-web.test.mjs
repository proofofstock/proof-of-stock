// apps/b20-derivation-web.test.mjs: `base_precompile` on the served routes (evm/core/stocks/b20-derivation.mjs). The site
// runs on synthetic fixtures with a fake issuer list and a fake pair of Base nodes whose B20 factory precompile answers
// getB20Address and isB20Initialized; no outside call. Four cases:
//   agree        the precompile gives the token for Coinbase's factory and its salt: listed, the field says so.
//   disagree     Coinbase's list names it, the precompile gives another address: held (sources_disagree), never green,
//                and stp-health alerts.
//   unknown salt no salt pinned: listed as before, the field says salt_unknown.
//   unreachable  the precompile fails, or the nodes are down: the verdict as without it, the field unavailable.
//
// Run: node apps/b20-derivation-web.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { createStocksWeb as createWeb } from './stocks-web.mjs'
import { CO_READERS } from './stocks-co-issuers.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { MIRRORS } from '../scripts/stocks/issuer-mirror.mjs'
import { ISSUER_ADDRESS_PREFIX } from '../evm/core/stocks/verify.mjs'
import { createB20Chain, b20Node } from './simulate/fake-b20.mjs'
import { evaluate } from '../scripts/stocks/health-check.mjs'
import { levelOf } from '../scripts/lib/severity.mjs'
import { assembleNoVerdict } from '../evm/core/stocks/check-before-buy.mjs'
import { rpcPairOf } from './b20-reader.mjs'

const createStocksWeb = (o = {}) => createWeb({ ...o, coIssuers: { readers: { ondo: CO_READERS.ondo }, ...(o.coIssuers || {}) } })
let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const P = ISSUER_ADDRESS_PREFIX.base
const B = (n) => P + n.toString(16).padStart(18, '0')
const OK = B(1), BAD = B(2), NOS = B(3), OTHER = B(9), R = '0x' + 'cc'.repeat(20)
const NOW = Date.parse('2026-12-18T14:00:00Z')
const iso = (ms) => new Date(ms).toISOString()
const H = (c) => '0x' + c.repeat(32)
const tok = (address, extra = {}) => ({ address, block: MIRRORS.base.from_block + 10, block_hash: H('d2'), tx: H('bb'), log_index: 1, second_at: iso(NOW - 3600e3), ...extra })

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b20-derive-'))
const base = path.join(tmp, 'base'), rh = path.join(tmp, 'rh')
for (const r of [base, rh]) fs.mkdirSync(path.join(r, 'stock-peg', 'history'), { recursive: true })
const lastOk = { at: iso(NOW - 5 * 60e3), started_at: iso(NOW - 6 * 60e3), target_block: MIRRORS.base.from_block + 1000, target_block_time: iso(NOW - 20 * 60e3) }
// The factory mirror backs all three: the list locks trust them, so only the precompile can hold one.
fs.writeFileSync(path.join(base, 'stock-peg', 'mirror.json'), JSON.stringify({ schema: 2, chain: 'base', issuer: 'coinbase', factory: MIRRORS.base.factory, topic0: MIRRORS.base.topic0, from_block: MIRRORS.base.from_block, scanned_to: MIRRORS.base.from_block + 1000, sources: 2, tokens: [tok(OK), tok(BAD), tok(NOS)], revoked: [], last_ok: lastOk, last_error: null, updated_at: iso(NOW - 5 * 60e3) }))
fs.writeFileSync(path.join(rh, 'stock-peg', 'mirror.json'), JSON.stringify({ schema: 2, chain: 'robinhood', issuer: 'robinhood', factory: MIRRORS.robinhood.factory, topic0: MIRRORS.robinhood.topic0, from_block: 0, scanned_to: 1000, sources: 1, tokens: [tok(R, { block: 10 })], last_ok: { ...lastOk, target_block: 1000 }, last_error: null, updated_at: iso(NOW) }))
fs.writeFileSync(path.join(base, 'stock-peg', 'history', 'registry-2026-12-18.jsonl'), JSON.stringify({ _schema_version: '1.0', chain_id: 8453, issuer: 'coinbase', fetched_at: iso(NOW - 3 * 3600e3), hash: 'sha256:' + 'a'.repeat(64), prev_hash: null, records: 3, added: [], removed: [], changed: [], body: [OK, BAD, NOS].map((address) => ({ address })) }) + '\n')
fs.writeFileSync(path.join(base, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [OK]: 8, [BAD]: 8, [NOS]: 8 } }))
fs.writeFileSync(path.join(rh, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [R]: 18 } }))

const rec = (address, symbol) => ({ contract_address: address, symbol, name: symbol + ' Inc.', isin: 'US0000000000', multiplier: '1', nav_price: '10', nav_price_updated_at: iso(NOW - 900e3), total_supply: '5' })
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [rec(OK, 'OKc'), rec(BAD, 'BADc'), rec(NOS, 'NOSc')] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const open = { policies: { sender: '0', receiver: '0', executor: '0' }, paused: false }
// Coinbase's factory made OK at salt 1 and OTHER at salt 2: the table pins BAD at salt 2, so the precompile gives OTHER.
// NOS has no salt pinned.
const SALTS = new Map([[OK, 1], [BAD, 2]])
// The reader's two RPCs, as it picks them with no host variables: the second can be given another chain.
const PAIR = rpcPairOf({})
const mkChain = () => createB20Chain({ tokens: { [OK]: open, [BAD]: open, [NOS]: open }, factory: { made: { 1: OK, 2: OTHER }, initialized: [OK, OTHER, NOS, BAD] } })

const schema = JSON.parse(fs.readFileSync(new URL('../docs/reference/passport.schema.json', import.meta.url), 'utf8'))
const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv)
const { $schema: _s, ...defs } = schema
const validField = ajv.compile({ definitions: defs.definitions, $ref: '#/definitions/base_precompile' })

// The reader's directory: where a contradiction is kept across a restart.
const STATE = path.join(tmp, 'b20-state')
async function boot (chain, mut = () => {}, dir = STATE) {
  const node = b20Node(chain, { now: () => NOW })
  mut(node)
  const app = createStocksWeb({ listingHold: { enabled: false }, roots: { base, robinhood: rh }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, b20: { fetchImpl: node.fetchImpl, env: {}, salts: SALTS, dir } })
  const { port } = await app.start(0, '127.0.0.1')
  await app.b20Refresh()
  const get = async (p) => { const res = await fetch(`http://127.0.0.1:${port}/stocks${p}`); return { status: res.status, json: await res.json().catch(() => null) } }
  const mcp = async (name, args) => { const j = await (await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json(); return { lead: j.result?.content?.[0]?.text, sc: j.result?.structuredContent } }
  return { app, node, get, mcp }
}

const chain = mkChain()
const s1 = await boot(chain)
const { get, mcp } = s1

console.log('agree')
{
  const v = await get(`/verify?chain=base&address=${OK}`)
  const f = v.json?.base_precompile
  check('/verify: listed, base_precompile agree, created by Coinbase\'s factory, with its block', v.status === 200 && v.json.listed === true && f?.state === 'agree' && f.created_by_issuer_factory === true && f.factory === MIRRORS.base.factory && Number.isInteger(f.block) && f.salt === 1, JSON.stringify(v.json).slice(0, 400))
  check('...its sentence names the factory and the block, never "Base confirms"', /^Created by Coinbase's factory at 0x4ba3…534d/.test(f?.says || '') && /at block \d+/.test(f?.says || '') && !/confirms/i.test(JSON.stringify(f)))
  check('...and the field validates against the passport schema', validField(f), JSON.stringify(validField.errors || []).slice(0, 300))
  check('...beside issuer_factory and list_proof, which are unchanged', v.json.issuer_factory?.created === true && v.json.list_proof && typeof v.json.list_proof.addresses_sha256 === 'string')
  const p = await get(`/api/passport?chain=base&address=${OK}`)
  check('the passport carries the same field', p.status === 200 && p.json.base_precompile?.state === 'agree' && validField(p.json.base_precompile))
  const m = await mcp('verify_stock_tokens', { chain: 'base', addresses: [OK] })
  check('MCP verify_stock_tokens: the result carries it, next to the answer\'s list_proof', m.sc?.results?.[0]?.base_precompile?.state === 'agree' && m.sc?.list_proof, JSON.stringify(m.sc || {}).slice(0, 300))
  const rv = await get(`/verify?chain=robinhood&address=${R}`)
  check('a Robinhood Chain answer has no base_precompile', rv.status === 200 && !('base_precompile' in rv.json))
}

console.log('disagree')
{
  const v = await get(`/verify?chain=base&address=${BAD}`)
  check('/verify: no verdict, held as sources_disagree (never listed, never green)', v.status === 503 && v.json.reason === 'sources_disagree' && v.json.held === true && v.json.listed === undefined, JSON.stringify(v.json).slice(0, 400))
  check('...its error names the precompile, and the field is its evidence', /B20 precompile/.test(v.json.error) && v.json.base_precompile?.state === 'sources_disagree' && v.json.base_precompile.created_by_issuer_factory === false && validField(v.json.base_precompile))
  const p = await get(`/api/passport?chain=base&address=${BAD}`)
  check('the passport: no verdict either, with the field', p.status === 503 && p.json.reason === 'sources_disagree' && p.json.base_precompile?.state === 'sources_disagree')
  const m = await mcp('verify_stock_tokens', { chain: 'base', addresses: [BAD] })
  check('MCP verify: an answer that gives no verdict, naming sources_disagree, and no listed result', m.sc && m.sc.code === 'cannot_tell' && /sources_disagree/.test(m.sc.error || '') && /B20 precompile/.test(m.lead || '') && !(m.sc.results || []).some((x) => x.listed === true), JSON.stringify(m).slice(0, 300))
  const nv = assembleNoVerdict({ input: { chain: 'base', token: BAD, policy: {} }, body: v.json, now: NOW })
  const rule = nv.rules.find((x) => x.rule === 'issuer_listed')
  check('check_before_buy on that answer: issuer_listed false (the chain contradicts the list), the precompile in its evidence, deny', rule.ok === false && rule.reason === 'listing_contradicted' && rule.evidence.base_precompile?.state === 'sources_disagree' && nv.decision === 'deny', JSON.stringify(rule).slice(0, 300) + ' ' + nv.decision)
  const st = await get('/api/status')
  const dv = st.json?.base?.b20?.derivation
  check('/api/status: the derivation counted (agree, disagree, salt unknown), the first disagreeing named', dv && dv.agree === 1 && dv.sources_disagree === 1 && dv.salt_unknown === 1 && dv.first_disagree === BAD && Number.isInteger(dv.block), JSON.stringify(dv))
  check('...and the held record counts as a list conflict', st.json?.base?.held_conflicts === 1)
  const alerts = evaluate({ status: st.json, runs: {}, now: NOW })
  const a = alerts.find((x) => x.key === 'b20:base:derivation')
  check('stp-health alerts at once, critical, naming the record and the block', a && a.bad === true && a.text.includes(BAD) && levelOf('b20:base:derivation') === 'critical', JSON.stringify(a))
  const sa = alerts.find((x) => x.key === 'b20:base:salts')
  check('...and the missing salt is told too, at a low level', sa && sa.bad === true && levelOf('b20:base:salts') === 'low')
  // The held record is read again next cycle, so it can come back.
  const before = chain.calls.filter((c) => c.kind === 'getB20Address' && c.salt === '2').length
  await s1.app.b20Refresh()
  check('the held record is read again next cycle', chain.calls.filter((c) => c.kind === 'getB20Address' && c.salt === '2').length > before)
  check('...and is still held after it', (await get(`/verify?chain=base&address=${BAD}`)).json?.reason === 'sources_disagree')
}

console.log('unknown salt')
{
  const v = await get(`/verify?chain=base&address=${NOS}`)
  check('/verify: listed as before, base_precompile salt_unknown, nothing against it', v.status === 200 && v.json.listed === true && v.json.base_precompile?.state === 'salt_unknown' && v.json.base_precompile.created_by_issuer_factory === null && validField(v.json.base_precompile), JSON.stringify(v.json?.base_precompile))
}

console.log('a contradiction stands until two RPCs agree it is lifted')
{
  const bad = async () => (await get(`/verify?chain=base&address=${BAD}`)).json
  const dvOf = async () => (await get('/api/status')).json?.base?.b20?.derivation
  // 1. The precompile fails its calls on both RPCs (an upgrade, say): nothing is decoded.
  chain.failFactory = true
  await s1.app.b20Refresh()
  let v = await bad()
  check('the precompile reverts: BAD stays held, the standing answer named with why the latest read could not check it', v.reason === 'sources_disagree' && v.held === true && v.base_precompile?.state === 'sources_disagree' && v.base_precompile.last_read?.state === 'unavailable' && v.base_precompile.last_read.reason === 'bad_answer' && validField(v.base_precompile), JSON.stringify(v).slice(0, 400))
  const ok = await get(`/verify?chain=base&address=${OK}`)
  check('...OK, never contradicted, stays listed with the field unavailable and its sentence', ok.status === 200 && ok.json.listed === true && ok.json.base_precompile?.state === 'unavailable' && /^No answer from Base's B20 precompile/.test(ok.json.base_precompile.says) && validField(ok.json.base_precompile))
  await s1.app.b20Refresh(); await s1.app.b20Refresh()
  let alerts = evaluate({ status: (await get('/api/status')).json, runs: {}, now: NOW })
  check('three dark cycles: stp-health says the precompile is dark, and the contradiction alert stays red', alerts.find((x) => x.key === 'b20:base:derivation-dark')?.bad === true && alerts.find((x) => x.key === 'b20:base:derivation')?.bad === true && levelOf('b20:base:derivation-dark') === 'medium', JSON.stringify(await dvOf()))
  chain.failFactory = false
  // 2. One RPC (the pair's first) flips to the favourable answer: the two disagree, and nothing is lifted.
  const kind = createB20Chain({ tokens: { [OK]: open, [BAD]: open, [NOS]: open }, factory: { made: { 1: OK, 2: BAD }, initialized: [OK, BAD, NOS] } })
  s1.node.chains.set(PAIR[0], kind)
  await s1.app.b20Refresh()
  v = await bad()
  check('one RPC says created, the other not: still held, last_read rpc_disagree', v.reason === 'sources_disagree' && v.base_precompile?.last_read?.reason === 'rpc_disagree', JSON.stringify(v.base_precompile))
  // 3. One RPC fails only the precompile's calls: one source, nothing lifted.
  s1.node.chains.delete(PAIR[0])
  s1.node.downMethods.set(PAIR[1], (body) => body.method === 'eth_call' && String(body.params?.[0]?.data || '').includes('b20f000000000000000000000000000000000000'))
  await s1.app.b20Refresh()
  v = await bad()
  check('one RPC fails the precompile\'s calls: still held, last_read single_source', v.reason === 'sources_disagree' && v.base_precompile?.last_read?.reason === 'single_source', JSON.stringify(v.base_precompile))
  const b20s = (await get('/api/status')).json?.base?.b20
  check('...and the cycle itself succeeded on both (the precompile\'s failure is its own)', b20s && b20s.last_error === null && typeof b20s.last_ok_at === 'string', JSON.stringify(b20s).slice(0, 300))
  s1.node.downMethods.delete(PAIR[1])
  // 3b. Both RPCs agree, at the same block, that the factory created it: lifted at once, then contradicted again.
  chain.factory = { made: { 1: OK, 2: BAD }, initialized: [OK, BAD, NOS] }
  await s1.app.b20Refresh()
  v = await bad()
  check('two RPCs agree at the same block that the factory created it: listed at once (the list locks see the new read)', v.listed === true && v.base_precompile?.state === 'agree', JSON.stringify(v).slice(0, 300))
  chain.factory = { made: { 1: OK, 2: OTHER }, initialized: [OK, OTHER, NOS, BAD] }
  await s1.app.b20Refresh()
  check('...and contradicted again by the next agreed read', (await bad()).reason === 'sources_disagree')
  // 4. A restart: the hold is in the reader's directory, and a node that is down cannot lift it.
  await s1.app.stop()
  const s3 = await boot(mkChain(), (node) => node.down.add('*'))
  const r3 = await s3.get(`/verify?chain=base&address=${BAD}`)
  check('after a restart with both nodes down: BAD still held, from the kept contradiction', r3.status === 503 && r3.json.reason === 'sources_disagree' && r3.json.base_precompile?.last_read?.state === 'unavailable', JSON.stringify(r3.json).slice(0, 300))
  await s3.app.stop()
  // 5. Both RPCs agree, at a later block, that the factory created it: lifted.
  const s4 = await boot(kind)
  const r4 = await s4.get(`/verify?chain=base&address=${BAD}`)
  check('two RPCs agree the factory created it: listed again, state agree', r4.status === 200 && r4.json.listed === true && r4.json.base_precompile?.state === 'agree', JSON.stringify(r4.json?.base_precompile))
  alerts = evaluate({ status: (await s4.get('/api/status')).json, runs: {}, now: NOW })
  check('...and the contradiction alert clears', alerts.find((x) => x.key === 'b20:base:derivation')?.bad === false)
  kind.failFactory = true
  await s4.app.b20Refresh()
  const r5 = await s4.get(`/verify?chain=base&address=${BAD}`)
  check('...and a lifted hold stays lifted when the precompile goes dark after it', r5.status === 200 && r5.json.listed === true && r5.json.base_precompile?.state === 'unavailable', JSON.stringify(r5.json?.base_precompile))
  await s4.app.stop()
}

console.log('unreachable: both nodes down from the start, nothing ever contradicted')
{
  const s2 = await boot(mkChain(), (node) => node.down.add('*'), fs.mkdtempSync(path.join(tmp, 'fresh-')))
  const v = await s2.get(`/verify?chain=base&address=${OK}`)
  check('/verify: listed, never blocked; base_precompile unavailable with its reason', v.status === 200 && v.json.listed === true && v.json.base_precompile?.state === 'unavailable' && ['read_failed', 'single_source', 'not_read_yet'].includes(v.json.base_precompile.reason) && validField(v.json.base_precompile), JSON.stringify(v.json?.base_precompile))
  const vb = await s2.get(`/verify?chain=base&address=${BAD}`)
  check('BAD too: listed, as before this source existed', vb.status === 200 && vb.json.listed === true)
  await s2.app.stop()
}

console.log('a new listing: the salt its creation event names (19.12)')
{
  // Another data root, whose factory mirror recorded each creation's salt (scripts/stocks/issuer-mirror.mjs tokenOf).
  // NOS has no pinned salt; its event names 3. BAD's event names 5, but its pinned salt 2 wins.
  const rootWith = (nosSalt) => {
    const r = fs.mkdtempSync(path.join(tmp, 'ev-'))
    fs.cpSync(base, r, { recursive: true })
    const f = path.join(r, 'stock-peg', 'mirror.json'), m = JSON.parse(fs.readFileSync(f, 'utf8'))
    m.tokens = [tok(OK, { salt: 1 }), tok(BAD, { salt: 5 }), tok(NOS, { salt: nosSalt })]
    fs.writeFileSync(f, JSON.stringify(m))
    return r
  }
  const bootAt = async (root, ch) => {
    const node = b20Node(ch, { now: () => NOW })
    const app = createStocksWeb({ listingHold: { enabled: false }, roots: { base: root, robinhood: rh }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, b20: { fetchImpl: node.fetchImpl, env: {}, salts: SALTS, dir: fs.mkdtempSync(path.join(tmp, 'evs-')) } })
    const { port } = await app.start(0, '127.0.0.1')
    await app.b20Refresh()
    return { app, get: async (p) => { const res = await fetch(`http://127.0.0.1:${port}/stocks${p}`); return { status: res.status, json: await res.json().catch(() => null) } } }
  }
  const OTHER2 = B(10)
  const ch = createB20Chain({ tokens: { [OK]: open, [BAD]: open, [NOS]: open }, factory: { made: { 1: OK, 2: OTHER, 3: NOS, 5: BAD, 4: OTHER2 }, initialized: [OK, OTHER, NOS, BAD, OTHER2] } })
  const a = await bootAt(rootWith(3), ch)
  const v = await a.get(`/verify?chain=base&address=${NOS}`)
  const f = v.json?.base_precompile
  check('the event\'s salt gives the address: agree, salt 3, salt_from creation_event, and it validates', v.status === 200 && v.json.listed === true && f?.state === 'agree' && f.salt === 3 && f.salt_from === 'creation_event' && /the salt its creation event names/.test(f.says) && validField(f), JSON.stringify(f))
  const vb = await a.get(`/verify?chain=base&address=${BAD}`)
  check('...a pinned salt wins over an event\'s: BAD is still read at salt 2 and held', vb.status === 503 && vb.json.reason === 'sources_disagree' && vb.json.base_precompile?.salt === 2, JSON.stringify(vb.json?.base_precompile))
  const dv = (await a.get('/api/status')).json?.base?.b20?.derivation
  check('/api/status: no salt_unknown left', dv && dv.salt_unknown === 0 && dv.agree === 2, JSON.stringify(dv))
  await a.app.stop()
  // The event names a salt that gives another address: no salt, never a contradiction.
  const b = await bootAt(rootWith(4), ch)
  const w = await b.get(`/verify?chain=base&address=${NOS}`)
  const g = w.json?.base_precompile
  check('an event salt that does not give the address: salt_unknown (event_salt_not_derived), listed, not held', w.status === 200 && w.json.listed === true && g?.state === 'salt_unknown' && g.reason === 'event_salt_not_derived' && g.created_by_issuer_factory === null && /^Salt not found/.test(g.says) && validField(g), JSON.stringify(g))
  await b.app.b20Refresh()
  check('...and it stays listed the next cycle (no hold was made)', (await b.get(`/verify?chain=base&address=${NOS}`)).json?.listed === true)
  await b.app.stop()
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
