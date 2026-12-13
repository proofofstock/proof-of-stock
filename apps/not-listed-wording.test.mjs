// apps/not-listed-wording.test.mjs: every not-listed answer says what "not listed" covers (evm/core/stocks/coverage.mjs),
// and a look-alike keeps its own sentence. /verify (single, batch, receipt), /api/passport, /api/find, simulate_buy,
// check_before_buy and the MCP tools, for a listed token, an unlisted one and a look-alike. Synthetic fixtures only.
//
// Run: node apps/not-listed-wording.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { CO_READERS } from './stocks-co-issuers.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { issuersOf } from '../evm/core/stocks/coverage.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const LISTED = '0x' + 'ab'.repeat(20), OUT = '0x' + 'ee'.repeat(20), COPY = '0x' + 'dd'.repeat(20)
let down = false
const fetchImpl = async (url) => {
  if (down && String(url).startsWith(COINBASE_URL)) return { ok: false, status: 502, json: async () => ({}), text: async () => '' }
  const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'not-listed-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const c of Object.keys(roots)) fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-01T06:00:00Z', chain: 'base', counts: {}, items: [
  { address: COPY, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-11-30T00:00:00Z' }] }))
const app = createStocksWeb({ listLocks: false, coIssuers: { readers: { ondo: CO_READERS.ondo } }, roots, fetchImpl, now: () => Date.parse('2026-12-01T12:00:00Z'), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at') })
const { port } = await app.start(0, '127.0.0.1')
const base = `http://127.0.0.1:${port}/stocks`
let n = 0
const ip = () => ({ 'x-real-ip': `198.51.100.${(n++ % 250) + 1}`, 'x-forwarded-for': `203.0.113.${Math.floor(n / 250) + 1}` })
const get = async (p) => (await fetch(base + p, { headers: ip() })).json()
const mcp = async (name, args) => (await (await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...ip() }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result
const FAKE = /does not mean it is fake/
const LABEL = { coinbase: 'Coinbase', dinari: 'Dinari' }
/** The note names exactly the lists the answer read (checked_issuers, from registries_checked), and says it is not "fake". */
const sound = (b, withFake = true) => {
  const ids = b.checked_issuers || []
  const want = `Not on the issuer lists we check for Base (${ids.map((i) => LABEL[i] || i).join(', ')}).`
  return ids.length > 0 && (b.registries_checked ? issuersOf(b.registries_checked).join() === ids.join() : true) && typeof b.coverage_note === 'string' && b.coverage_note.startsWith(want) && (!withFake || FAKE.test(b.coverage_note))
}

console.log('/verify')
{
  const u = await get(`/verify?chain=base&address=${OUT}`)
  check('not listed: checked_issuers from registries_checked, and the note names those lists', u.listed === false && u.coverage_note && sound(u) && u.checked_issuers.join() === issuersOf(u.registries_checked).join(), JSON.stringify([u.checked_issuers, u.coverage_note]))
  const l = await get(`/verify?chain=base&address=${LISTED}`)
  check('listed: no note, and listed is unchanged', l.listed === true && !('coverage_note' in l) && l.checked_issuers.length > 0)
  const b = await get(`/verify?chain=base&addresses=${LISTED},${OUT}`)
  check('batch: the unlisted result carries the note, the listed one does not', !('coverage_note' in b.results[0]) && sound(b.results[1]))
  const r = await get(`/verify?chain=base&address=${OUT}&receipt=1`)
  check('receipt=1: the same note', r.listed === false && sound(r) && r.receipt != null)
  const c = await get(`/verify?chain=base&address=${COPY}`)
  check('a look-alike: its own sentence, "looks like NVDAc, not NVDAc", and the lists named', c.listed === false && !!c.impostor && /It looks like NVDAc, not NVDAc/.test(c.coverage_note) && !FAKE.test(c.coverage_note) && sound(c, false), c.coverage_note)
}
console.log('/api/passport')
{
  const p = await get(`/api/passport?chain=base&address=${OUT}`)
  check('not in the registry: checked_issuers and the note', p.in_registry === false && sound(p), JSON.stringify([p.checked_issuers, p.coverage_note]))
  const l = await get(`/api/passport?chain=base&address=${LISTED}`)
  check('listed: no note', l.in_registry === true && !('coverage_note' in l) && l.checked_issuers.length > 0)
  const c = await get(`/api/passport?chain=base&address=${COPY}`)
  check('a look-alike passport keeps its own sentence', c.in_registry === false && /It looks like NVDAc, not NVDAc/.test(c.coverage_note || ''), c.coverage_note)
}
console.log('/api/find')
{
  const f = await get('/api/find?chain=base&q=zzzz')
  check('no match: the note names the list the search reads', f.matches.length === 0 && /^Not on the issuer lists we check for Base \(Coinbase\)\./.test(f.coverage_note || '') && f.checked_issuers.join() === 'coinbase', f.coverage_note)
  const h = await get('/api/find?chain=base&q=nvdac')
  check('a match: no note', h.matches.length === 1 && !('coverage_note' in h))
}
console.log('simulate_buy, check_before_buy')
{
  const s = await get(`/api/simulate?chain=base&token=${OUT}&usd=25`)
  const note = s.verdict?.coverage_note
  check('simulate: the verdict carries the note and the sentence says it', !!note && s.summary.includes(note) && /No quote was made/.test(s.summary), s.summary)
  const k = await get(`/api/check_before_buy?chain=base&token=${OUT}&usd=25`)
  const rule = k.rules.find((x) => x.rule === 'issuer_listed')
  check('check_before_buy: the rule\'s evidence carries both fields, and the decision is unchanged (deny)', k.decision === 'deny' && rule.reason === 'not_listed' && rule.evidence.coverage_note === note && rule.evidence.checked_issuers.length > 0, JSON.stringify(rule.evidence).slice(0, 200))
  check('...and the summary says what not listed covers', k.summary.includes(note), k.summary)
}
console.log('MCP')
{
  const v = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED, OUT] })
  check('verify_stock_tokens: the lead says it, not "not necessarily fake" in its old words', v.structuredContent.results[1].coverage_note && v.content[0].text.includes(v.structuredContent.results[1].coverage_note), v.content[0].text)
  const p = await mcp('stock_passport', { chain: 'base', address: OUT })
  check('stock_passport: the lead says it', p.content[0].text.includes(p.structuredContent.coverage_note) && !/^NOT an issuer token: [^.]*\.$/.test(p.content[0].text), p.content[0].text)
  const c = await mcp('stock_passport', { chain: 'base', address: COPY })
  check('stock_passport on a look-alike: still "NOT an issuer token", the imitation named, and looks like X, not X', /^NOT an issuer token: /.test(c.content[0].text) && /It looks like NVDAc, not NVDAc/.test(c.content[0].text), c.content[0].text)
  const f = await mcp('find_stock_token', { chain: 'base', query: 'zzzz' })
  check('find_stock_token with no match: the lead names the list searched', /The search reads only the list we check for Base \(Coinbase\)/.test(f.content[0].text), f.content[0].text)
  const sb = await mcp('simulate_buy', { chain: 'base', token: OUT, usd: 25 })
  check('simulate_buy: the lead carries the note', sb.content[0].text.includes(sb.structuredContent.verdict.coverage_note), sb.content[0].text)
  const cb = await mcp('check_before_buy', { chain: 'base', token: OUT, usd: 25 })
  check('check_before_buy: the lead carries the note', cb.content[0].text.includes(cb.structuredContent.rules.find((x) => x.rule === 'issuer_listed').evidence.coverage_note), cb.content[0].text)
}
console.log('answer codes over HTTP and MCP (evm/core/stocks/answer-codes.mjs)')
{
  const vL = await get(`/verify?chain=base&address=${LISTED}`), vO = await get(`/verify?chain=base&address=${OUT}`), vC = await get(`/verify?chain=base&address=${COPY}`)
  check('/verify: issuer_listed, not_listed and imitates as code', vL.code === 'issuer_listed' && vO.code === 'not_listed' && vC.code === 'imitates', [vL.code, vO.code, vC.code].join())
  check('...with their actions', vL.action === 'buy_ok' && vO.action === 'do_not_buy' && vC.action === 'do_not_buy', [vL.action, vO.action, vC.action].join())
  const vb = await get(`/verify?chain=base&addresses=${LISTED},${OUT}`)
  check('/verify batch: each result has its code', vb.results[0].code === 'issuer_listed' && vb.results[1].code === 'not_listed', vb.results.map((r) => r.code).join())
  const pL = await get(`/api/passport?chain=base&address=${LISTED}`), pO = await get(`/api/passport?chain=base&address=${OUT}`), pC = await get(`/api/passport?chain=base&address=${COPY}`)
  check('/api/passport: issuer_listed, not_listed and imitates as code', pL.code === 'issuer_listed' && pO.code === 'not_listed' && pC.code === 'imitates', [pL.code, pO.code, pC.code].join())
  const fE = await get('/api/find?chain=base&q=NVDAc'), fN = await get('/api/find?chain=base&q=zzzz')
  check('/api/find: an exact match is issuer_listed, none is not_listed', fE.code === 'issuer_listed' && fN.code === 'not_listed', [fE.code, fN.code].join())
  const bad = await fetch(base + '/api/passport?chain=base&address=nope', { headers: ip() })
  const badB = await bad.json()
  check('an HTTP error names its code: 400 is bad_arguments', bad.status === 400 && badB.code === 'bad_arguments' && badB.action === 'fix_arguments', badB)
  const nf = await fetch(base + '/api/nothing-here', { headers: ip() })
  check('...and 404 is not_found', nf.status === 404 && (await nf.json()).code === 'not_found')
  const mp = await mcp('stock_passport', { chain: 'base', address: OUT }), mc = await mcp('stock_passport', { chain: 'base', address: COPY }), ml = await mcp('stock_passport', { chain: 'base', address: LISTED })
  check('MCP stock_passport: the code and action in structuredContent', mp.structuredContent.action === 'do_not_buy' && ml.structuredContent.action === 'buy_ok' && mp.structuredContent.code === 'not_listed' && mc.structuredContent.code === 'imitates' && ml.structuredContent.code === 'issuer_listed', [mp, mc, ml].map((x) => x.structuredContent.code).join())
  const mvb = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED, OUT] })
  check('MCP verify_stock_tokens: the batch is not_listed, each result keeps its own code', mvb.structuredContent.code === 'not_listed' && mvb.structuredContent.results.map((r) => r.code).join() === 'issuer_listed,not_listed', mvb.structuredContent.code)
  const mf = await mcp('find_stock_token', { chain: 'base', query: 'zzzz' })
  check('MCP find_stock_token: no match is not_listed', mf.structuredContent.code === 'not_listed', mf.structuredContent.code)
  const raw = await (await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...ip() }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'stock_passport', arguments: { chain: 'base', address: 'nope' } } }) })).json()
  check('MCP: a refused argument carries its code and action in error.data', raw.error?.data?.code === 'bad_arguments' && raw.error.data.action === 'fix_arguments', JSON.stringify(raw.error))
}
console.log('B: the latest read of the list failed (its last good copy still answers)')
{
  down = true
  await app.refreshAll()
  for (const query of ['/api/find?q=NVDAc', '/api/find?chain=base&q=NVDAc']) {
    const stale = await get(query)
    check('an exact search from a failed registry asks again later, across chains too', stale.code === 'list_stale' && stale.action === 'ask_again_later' && stale.list_stale === true)
  }
  const u = await get(`/verify?chain=base&address=${OUT}`)
  check('verify: no verdict, never "Not on the issuer lists"', u.listed === false && /^No verdict: the latest read/.test(u.coverage_note || '') && !/Not on the issuer lists/.test(u.coverage_note) && !u.coverage_note.includes('()'), JSON.stringify([u.listed, u.coverage_note]))
  const p = await get(`/api/passport?chain=base&address=${OUT}`)
  check('passport: the same', /^No verdict/.test(p.coverage_note || ''), p.coverage_note)
  const m = await mcp('stock_passport', { chain: 'base', address: OUT })
  check('stock_passport leads CANNOT TELL, never "NOT an issuer token"', /^CANNOT TELL/.test(m.content[0].text) && !/NOT an issuer token/.test(m.content[0].text), m.content[0].text)
  const mv = await mcp('verify_stock_tokens', { chain: 'base', addresses: [OUT] })
  check('verify_stock_tokens says CANNOT TELL, not "not listed"', /^CANNOT TELL for 1 of 1/.test(mv.content[0].text) && !/not listed/.test(mv.content[0].text), mv.content[0].text)
  check('no verdict as code: /verify, /api/passport and the MCP passport and batch say cannot_tell', u.code === 'cannot_tell' && p.code === 'cannot_tell' && m.structuredContent.code === 'cannot_tell' && mv.structuredContent.code === 'cannot_tell' && u.action === 'ask_again_later' && m.structuredContent.action === 'ask_again_later', [u.code, p.code, m.structuredContent.code, mv.structuredContent.code].join())
  const fz = await get('/api/find?chain=base&q=zzzz')
  check('/api/find with no match from a last good copy: cannot_tell', fz.code === 'cannot_tell', fz.code)
  down = false
}
await app.stop()
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
