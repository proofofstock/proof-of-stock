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
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL, ONDO_ADDRESSES_URL } from '../evm/core/stocks/registries.mjs'
import { issuersOf } from '../evm/core/stocks/coverage.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const LISTED = '0x' + 'ab'.repeat(20), OUT = '0x' + 'ee'.repeat(20), COPY = '0x' + 'dd'.repeat(20), BARE = '0x' + 'bb'.repeat(20)
let down = false
// Ondo's own list on Robinhood Chain (apps/stocks-co-issuers.mjs): one token, EXAon, that /verify calls listed by Ondo.
const ONDO = '0x' + '31'.repeat(20)
const ONDO_CSV = 'https://www.dropbox.com/scl/fi/abc/EXTERNAL-Ondo-GM-Tokens.csv?rlkey=k1&st=s1&dl=0'
let ondoDown = false
// 16:00 UTC on Tuesday 1 December 2026 is 11:00 in New York: the regular session, where a listed answer is issuer_listed (check_before_buy since 24.12; it was buy_ok).
const REGULAR = Date.parse('2026-12-01T16:00:00Z')
let clock = REGULAR
const fetchImpl = async (url) => {
  if (down && String(url).startsWith(COINBASE_URL)) return { ok: false, status: 502, json: async () => ({}), text: async () => '' }
  const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: '0x' + 'cc'.repeat(20) }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  if (u === ONDO_ADDRESSES_URL && !ondoDown) return { ok: true, status: 200, text: async () => `# Addresses\n[the list](${ONDO_CSV.replace(/&/g, '\\&')})\n` }
  if (u.startsWith('https://www.dropbox.com/') && !ondoDown) return { ok: true, status: 200, text: async () => `Name,Symbol,Robinhood Chain Deployed Address,Stock Ticker,ISIN\nExample Tokenized (Ondo),EXAon,${ONDO},EXA,US0000000001\n` }
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'not-listed-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const c of Object.keys(roots)) fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-01T06:00:00Z', chain: 'base', counts: {}, items: [
  { address: COPY, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-11-30T00:00:00Z' },
  { address: BARE, symbol: 'NVD', name: 'NVD', kind: 'ticker', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-11-30T00:00:00Z' },
  // The collector's ticker kind filing the issuer's own token under another symbol: never a look-alike in a search.
  { address: LISTED, symbol: 'NVDX', name: 'NVIDIA', kind: 'ticker', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-11-30T00:00:00Z' }] }))
// A look-alike on Robinhood Chain that carries the Ondo token's exact symbol: a real co-issuer listing outranks it.
const IMP_RH = '0x' + '41'.repeat(20), TSLA_RH = '0x' + 'cc'.repeat(20)
fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-01T06:00:00Z', chain: 'robinhood', counts: {}, items: [
  { address: IMP_RH, symbol: 'EXAon', name: 'Example', kind: 'ticker', ticker: 'EXA', registry_symbol: 'EXAon', registry_address: ONDO, first_seen_at: '2026-11-30T00:00:00Z' },
  // ...and filing the co-issuer's real token itself (review of #528 delta): /verify calls it listed by Ondo.
  { address: ONDO, symbol: 'EXAon', name: 'Example', kind: 'ticker', ticker: 'EXA', registry_symbol: 'EXAon', registry_address: ONDO, first_seen_at: '2026-11-30T00:00:00Z' },
  { address: ONDO, symbol: 'EXAX', name: 'Example', kind: 'ticker', ticker: 'EXA', registry_symbol: 'EXAon', registry_address: ONDO, first_seen_at: '2026-11-30T00:00:00Z' }] }))
const app = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, coIssuers: { readers: { ondo: CO_READERS.ondo } }, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at') })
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
  check('a look-alike: its own sentence, "it copies NVDAc, but it is not the issuer\'s NVDAc", and the lists named', c.listed === false && !!c.impostor && /It copies NVDAc's symbol or name, but it is not the issuer's NVDAc\./.test(c.coverage_note) && !FAKE.test(c.coverage_note) && sound(c, false), c.coverage_note)
}
console.log('/api/passport')
{
  const p = await get(`/api/passport?chain=base&address=${OUT}`)
  check('not in the registry: checked_issuers and the note', p.in_registry === false && sound(p), JSON.stringify([p.checked_issuers, p.coverage_note]))
  const l = await get(`/api/passport?chain=base&address=${LISTED}`)
  check('listed: no note', l.in_registry === true && !('coverage_note' in l) && l.checked_issuers.length > 0)
  const c = await get(`/api/passport?chain=base&address=${COPY}`)
  check('a look-alike passport keeps its own sentence', c.in_registry === false && /It copies NVDAc's symbol or name, but it is not the issuer's NVDAc\./.test(c.coverage_note || ''), c.coverage_note)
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
  check('stock_passport on a look-alike: still "NOT an issuer token", the imitation named, and that it is not the issuer\'s', /^NOT an issuer token: /.test(c.content[0].text) && /It copies NVDAc's symbol or name, but it is not the issuer's NVDAc\./.test(c.content[0].text), c.content[0].text)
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
  check('...with their actions', vL.action === 'check_before_buy' && vO.action === 'do_not_buy' && vC.action === 'do_not_buy', [vL.action, vO.action, vC.action].join())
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
  check('MCP stock_passport: the code and action in structuredContent', mp.structuredContent.action === 'do_not_buy' && ml.structuredContent.action === 'check_before_buy' && mp.structuredContent.code === 'not_listed' && mc.structuredContent.code === 'imitates' && ml.structuredContent.code === 'issuer_listed', [mp, mc, ml].map((x) => x.structuredContent.code).join())
  const mvb = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED, OUT] })
  check('MCP verify_stock_tokens: the batch is not_listed, each result keeps its own code', mvb.structuredContent.code === 'not_listed' && mvb.structuredContent.results.map((r) => r.code).join() === 'issuer_listed,not_listed', mvb.structuredContent.code)
  // (review of #528) Batch rows carry what their code rests on: an all-listed batch in the regular session, row by row.
  const hb = await get(`/verify?chain=base&addresses=${LISTED}`), mb = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED] })
  const rows = [...hb.results, ...mb.structuredContent.results]
  check('an all-listed batch in the regular session: each row carries market (regular) and coverage_verdict (definite), and is issuer_listed / check_before_buy (never buy_ok on the list alone), over HTTP and MCP', rows.length === 2 && rows.every((r) => r.market?.session === 'regular' && r.coverage_verdict === 'definite' && r.code === 'issuer_listed' && r.action === 'check_before_buy') && mb.structuredContent.code === 'issuer_listed', JSON.stringify(rows.map((r) => [r.market?.session, r.coverage_verdict, r.code])) + ' ' + mb.structuredContent.code)
  const mf = await mcp('find_stock_token', { chain: 'base', query: 'zzzz' })
  check('MCP find_stock_token: no match is not_listed', mf.structuredContent.code === 'not_listed', mf.structuredContent.code)
  // Answer-code audit, 14.12 (C2): issuer_listed rests on a field the answer shows, a listed answer says its coverage too.
  check('a listed answer carries coverage_verdict definite, the field issuer_listed rests on', vL.coverage_verdict === 'definite' && pL.coverage_verdict === 'definite' && fE.coverage_verdict === 'definite', [vL.coverage_verdict, pL.coverage_verdict, fE.coverage_verdict].join())
  // C3: a search by brand or company name that matches, with no exact ticker or ISIN, is the agent's to check, never do_not_buy.
  const fB = await get('/api/find?chain=base&q=NVIDIA'), fP = await get('/api/find?chain=base&q=nvid')
  check('/api/find: matches by name or prefix and no exact hit are name_match / check_before_buy, never not_listed', fB.match !== 'exact' && fB.matches.length > 0 && fB.code === 'name_match' && fB.action === 'check_before_buy' && fP.code === 'name_match', [fB.match, fB.code, fP.code].join())
  const mB = await mcp('find_stock_token', { chain: 'base', query: 'NVIDIA' })
  const mE = await mcp('find_stock_token', { chain: 'base', query: 'NVDAc' })
  check('MCP find_stock_token: an exact match in the regular session is issuer_listed / check_before_buy', mE.structuredContent.code === 'issuer_listed' && mE.structuredContent.action === 'check_before_buy', mE.structuredContent.code)
  check('MCP find_stock_token: the same, name_match / check_before_buy', mB.structuredContent.code === 'name_match' && mB.structuredContent.action === 'check_before_buy', mB.structuredContent.code)
  // C5: across chains the code comes from each chain's own coverage, not from nothing.
  const xB = await get('/api/find?q=NVIDIA'), xN = await get('/api/find?q=zzzz'), xE = await get('/api/find?q=NVDAc')
  check('/api/find across chains: name matches are name_match, none is not_listed, an exact one issuer_listed', xB.code === 'name_match' && xN.code === 'not_listed' && xE.code === 'issuer_listed', [xB.code, xN.code, xE.code].join())
  check('...each chain\'s own coverage named in coverage_by_chain, definite on both', xN.coverage_verdict === 'definite' && xN.coverage_by_chain?.base?.coverage_verdict === 'definite' && xN.coverage_by_chain?.robinhood?.coverage_verdict === 'definite', JSON.stringify(xN.coverage_by_chain))
  const raw = await (await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...ip() }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'stock_passport', arguments: { chain: 'base', address: 'nope' } } }) })).json()
  check('MCP: a refused argument carries its code and action in error.data', raw.error?.data?.code === 'bad_arguments' && raw.error.data.action === 'fix_arguments', JSON.stringify(raw.error))
}
console.log('a search names what it read (review of #528, 15.12)')
{
  // (1) A look-alike whose symbol is exactly the query outranks a name match on the list: do_not_buy, never name_match.
  const fI = await get('/api/find?chain=base&q=NVD'), xI = await get('/api/find?q=NVD'), mI = await mcp('find_stock_token', { chain: 'base', query: 'NVD' })
  check('a query that is exactly a look-alike\'s symbol is imitates / do_not_buy on /api/find, across chains and in find_stock_token', fI.match !== 'exact' && fI.matches.length > 0 && [fI, xI, mI.structuredContent].every((b) => b.code === 'imitates' && b.action === 'do_not_buy') && fI.impostor_matches?.[0]?.address === BARE, [fI.code, xI.code, mI.structuredContent.code].join())
  const IMP_KEYS = 'address,chain,imitates_symbol'
  check('impostor_matches carries addresses only: exactly chain, address and imitates_symbol, one item for the one look-alike with that symbol', [fI, xI, mI.structuredContent].every((b) => b.impostor_matches?.length === 1 && b.impostor_matches.every((m) => Object.keys(m).sort().join() === IMP_KEYS)), JSON.stringify(fI.impostor_matches))
  check('...and find_stock_token says DO NOT BUY with the look-alike\'s address, never its symbol', /^DO NOT BUY a contract that carries exactly that symbol: /.test(mI.content[0].text) && mI.content[0].text.includes(BARE), mI.content[0].text.slice(0, 160))
  // (2) A co-issuer's token: /verify says listed by Ondo, so a search by its symbol is never not_listed / do_not_buy.
  const vO = await get(`/verify?chain=robinhood&address=${ONDO}`)
  const fO = await get('/api/find?chain=robinhood&q=EXAon'), xO = await get('/api/find?q=EXAon'), mO = await mcp('find_stock_token', { chain: 'robinhood', query: 'EXAon' })
  check('control: /verify calls the Ondo token listed, by Ondo', vO.listed === true && vO.issuer === 'ondo', [vO.listed, vO.issuer].join())
  check('a search by a co-issuer token\'s exact symbol is answered as listed, as /verify does, one chain, across chains and in find_stock_token', [fO, xO, mO.structuredContent].every((b) => b.code === 'issuer_listed' && b.action === 'check_before_buy' && b.coverage_verdict === 'definite' && !('coverage_note' in b)) && fO.co_issuer_matches?.[0]?.address === ONDO && fO.checked_issuers.join() === 'robinhood,ondo', [fO.code, xO.code, mO.structuredContent.code, fO.checked_issuers].join())
  down = true
  await app.refreshAll()
  const xD = await get('/api/find?q=EXAon')
  check('across chains a co-issuer\'s exact ticker rests on its own chain: listed while another chain\'s list is down', xD.code === 'issuer_listed' && xD.coverage_verdict === 'definite', [xD.code, xD.coverage_verdict].join())
  down = false
  await app.refreshAll()
  const fN = await get('/api/find?chain=robinhood&q=Example'), mN = await mcp('find_stock_token', { chain: 'robinhood', query: 'Example' })
  check('a search by a co-issuer token\'s company name names it in co_issuer_matches and is name_match / check_before_buy, never do_not_buy', [fN, mN.structuredContent].every((b) => b.code === 'name_match' && b.action === 'check_before_buy') && fN.co_issuer_matches?.[0]?.address === ONDO, [fN.code, mN.structuredContent.code].join())
  // (2b) A real exact listing outranks a look-alike carrying the same symbol: listed, the look-alike named as a warning.
  check('...and the look-alike with that symbol is a warning, never the answer (review of #528 delta)', [fO, xO, mO.structuredContent].every((b) => b.impostor_matches?.some((m) => m.address === IMP_RH)) && !/^DO NOT BUY/.test(mO.content[0].text) && mO.content[0].text.includes(ONDO) && mO.content[0].text.includes(IMP_RH) && /Do not buy a look-alike that carries the same symbol/.test(mO.content[0].text) && !/No issuer-listed token/.test(mO.content[0].text), mO.content[0].text.slice(0, 300))
  check('an address on a co-issuer\'s list is never named a look-alike, even when the collector filed it', [fO, xO, mO.structuredContent].every((b) => b.impostor_matches.every((m) => m.address !== ONDO) && b.impostor_matches.every((m) => Object.keys(m).sort().join() === 'address,chain,imitates_symbol')), JSON.stringify(fO.impostor_matches))
  const fX = await get('/api/find?chain=robinhood&q=EXAX'), fV = await get('/api/find?chain=base&q=NVDX'), mV = await mcp('find_stock_token', { chain: 'base', query: 'NVDX' })
  check('a symbol filed only for a real listed token (issuer or co-issuer) is never imitates / do_not_buy', [fX, fV, mV.structuredContent].every((b) => b.code !== 'imitates' && !b.impostor_matches) && !/DO NOT BUY/.test(mV.content[0].text), [fX.code, fV.code, mV.structuredContent.code].join())
  const fC = await get('/api/find?chain=base&q=NVDAc'), mC = await mcp('find_stock_token', { chain: 'base', query: 'NVDAc' })
  check('the issuer\'s own exact ticker outranks a look-alike with the same symbol too, and the look-alike is named', [fC, mC.structuredContent].every((b) => b.code === 'issuer_listed' && b.impostor_matches?.some((m) => m.address === COPY)) && /Do not buy a look-alike that carries the same symbol/.test(mC.content[0].text) && mC.content[0].text.includes(COPY), mC.content[0].text.slice(0, 300))
  ondoDown = true
  clock += 7 * 86400e3
  await app.refreshAll()
  const fU = await get('/api/find?chain=robinhood&q=zzzz'), xU = await get('/api/find?q=zzzz')
  check('a miss on a chain whose co-issuer list is not fresh is cannot_tell, one chain and across chains', fU.code === 'cannot_tell' && fU.coverage_verdict === 'none' && xU.code === 'cannot_tell' && xU.coverage_by_chain?.robinhood?.coverage_verdict === 'none', [fU.code, xU.code].join())
  check('...while the other chain alone stays definite', (await get('/api/find?chain=base&q=zzzz')).code === 'not_listed')
  // Another issuer's list unread gates misses only: an exact hit on the issuer's own fresh list stays listed, as on /verify.
  const vT = await get(`/verify?chain=robinhood&address=${TSLA_RH}`)
  const fT = await get('/api/find?chain=robinhood&q=TSLA'), xT = await get('/api/find?q=TSLA'), mT = await mcp('find_stock_token', { chain: 'robinhood', query: 'TSLA' })
  check('an exact hit on the issuer\'s fresh list while a co-issuer list is unread: issuer_listed / check_before_buy like /verify, one chain, across chains and in find_stock_token', [vT, fT, xT, mT.structuredContent].every((b) => b.code === 'issuer_listed' && b.action === 'check_before_buy' && b.coverage_verdict === 'definite'), [vT.listed, fT.code, xT.code, mT.structuredContent.code].join())
  // Across chains: the exact hit is on Base; Robinhood Chain, with Ondo's list unread, keeps its no-verdict coverage.
  const xR = await get('/api/find?q=NVDAc')
  check('across chains an exact hit on one chain leaves another chain\'s unread co-issuer list said: that chain stays none, the answer rests on the exact chain', xR.code === 'issuer_listed' && xR.coverage_by_chain?.robinhood?.coverage_verdict === 'none' && xR.coverage_by_chain?.base?.coverage_verdict === 'definite', [xR.code, xR.coverage_by_chain?.robinhood?.coverage_verdict].join())
  // Ondo's list unread: the look-alike gate gives no look-alike list on the chain at all, so Ondo's own token (filed by
  // the collector) is never named a look-alike, and the search of its symbol is no verdict, never imitates.
  const fD = await get('/api/find?chain=robinhood&q=EXAon'), mD = await mcp('find_stock_token', { chain: 'robinhood', query: 'EXAon' })
  check('with Ondo\'s list unread, a search of its token\'s symbol names no look-alike and is cannot_tell, never imitates or buy_ok', [fD, mD.structuredContent].every((b) => b.code === 'cannot_tell' && !b.impostor_matches) && !mD.content[0].text.includes(ONDO.slice(2, 12)) && !/DO NOT BUY|Do not buy a look-alike/.test(mD.content[0].text), [fD.code, mD.structuredContent.code, JSON.stringify(fD.impostor_matches)].join())
  ondoDown = false
  clock = REGULAR
  await app.refreshAll()
  check('control: with every list fresh again a miss is not_listed on both', (await get('/api/find?q=zzzz')).code === 'not_listed')
  // (3) The freshness /verify uses: a list not read within its window is no verdict even when no read has failed yet.
  clock = REGULAR + 3 * 3600e3
  const oM = await (await fetch(base + '/api/find?chain=base&q=zzzz', { headers: ip() })).json(), oE = await (await fetch(base + '/api/find?chain=base&q=NVDAc', { headers: ip() })).json()
  const oV = await fetch(base + `/verify?chain=base&address=${OUT}`, { headers: ip() })
  check('a list past its window with no failed read: /verify gives no verdict, and a search is never definite (503, or a miss cannot_tell and an exact hit list_stale)', oV.status === 503 && ['cannot_tell', 'unavailable'].includes(oM.code) && ['list_stale', 'cannot_tell', 'unavailable'].includes(oE.code), [oV.status, oM.code, oE.code].join())
  clock = REGULAR
  await app.refreshAll()
}
console.log('outside the regular session a listed answer is never an unqualified buy_ok (answer-code audit, 14.12)')
{
  // 12:00 UTC on the same Tuesday is 07:00 in New York: pre-market. Saturday is closed.
  // (review of #528) The session is the clock's at answer time, with the NYSE calendar: a weekday holiday and the hour
  // after a 13:00 early close are off hours too.
  for (const [when, at] of [['pre-market', Date.parse('2026-12-01T12:00:00Z')], ['a Saturday', Date.parse('2026-12-05T16:00:00Z')], ['Christmas Day (a Friday)', Date.parse('2026-12-25T16:00:00Z')], ['13:30 New York on the day after Thanksgiving (closed at 13:00)', Date.parse('2026-11-27T18:30:00Z')]]) {
    clock = at
    await app.refreshAll()
    const v = await get(`/verify?chain=base&address=${LISTED}`), p = await get(`/api/passport?chain=base&address=${LISTED}`), fe = await get('/api/find?chain=base&q=NVDAc'), x = await get('/api/find?q=NVDAc')
    const ml = await mcp('stock_passport', { chain: 'base', address: LISTED }), mf = await mcp('find_stock_token', { chain: 'base', query: 'NVDAc' })
    const mv = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED] })
    const codes = [v.code, p.code, fe.code, x.code, ml.structuredContent.code, mf.structuredContent.code, mv.structuredContent.code]
    check(`${when}: /verify, the passport, /api/find and MCP are issuer_listed_off_hours / check_before_buy`, codes.every((c) => c === 'issuer_listed_off_hours') && [v, p, fe, x, ml.structuredContent, mf.structuredContent, mv.structuredContent].every((b) => b.action === 'check_before_buy'), codes.join())
  }
  clock = Date.parse('2026-11-27T16:00:00Z')
  await app.refreshAll()
  const half = await get(`/api/passport?chain=base&address=${LISTED}`)
  check('control: 11:00 New York on that half day is the regular session, issuer_listed / check_before_buy', half.code === 'issuer_listed' && half.action === 'check_before_buy' && half.market?.session === 'regular', [half.code, half.market?.session].join())
  clock = REGULAR
  await app.refreshAll()
}
console.log('B: the latest read of the list failed (its last good copy still answers)')
{
  down = true
  await app.refreshAll()
  for (const query of ['/api/find?q=NVDAc', '/api/find?chain=base&q=NVDAc']) {
    const stale = await get(query)
    check('an exact search from a failed registry asks again later, across chains too', stale.code === 'list_stale' && stale.action === 'ask_again_later' && stale.list_stale === true)
  }
  // C5: a chain the answer rests on read from its last good copy is no verdict, across chains too.
  for (const query of ['/api/find?q=NVIDIA', '/api/find?q=zzzz', '/api/find?chain=base&q=NVIDIA']) {
    const nv = await get(query)
    check(`a search by name or with no match on a failed registry is cannot_tell (${query})`, nv.code === 'cannot_tell' && nv.action === 'ask_again_later' && nv.coverage_verdict === 'none', [nv.code, nv.coverage_verdict].join())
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
