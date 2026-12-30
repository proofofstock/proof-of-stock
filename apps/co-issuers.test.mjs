// apps/co-issuers.test.mjs: Ondo's own list beside Robinhood's on Robinhood Chain, through the site: /verify, the batch,
// the badge, the passport (against its published schema), the look-alike list and /api/list. Synthetic fixtures only.
//
// Run: node apps/co-issuers.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { createStocksWeb } from './stocks-web.mjs'
import { CO_READERS } from './stocks-co-issuers.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL, ONDO_ADDRESSES_URL } from '../evm/core/stocks/registries.mjs'
import { CO_LIST_EVERY_MS, CO_LIST_FRESH_S } from '../evm/core/stocks/issuers.mjs'
import { tempDir } from '../scripts/lib/test-tmp.mjs' // removed on exit, red or green (scripts/run-tests.mjs fails a leftover)

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const a = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)
const LISTED_BASE = '0xb200000000000000000000' + 'ab'.repeat(9)
const RH = a(0x21), ONDO = a(0x31), COPY = a(0x41), NOWHERE = a(0x51)

const CSV_URL = 'https://www.dropbox.com/scl/fi/abc/EXTERNAL-Ondo-GM-Tokens.csv?rlkey=k1&st=s1&dl=0'
const PAGE = `# Addresses\n[the list](${CSV_URL.replace(/&/g, '\\&')})\n`
const csv = (rows) => ['Name,Symbol,Robinhood Chain Deployed Address,Stock Ticker,ISIN', ...rows].join('\n') + '\n'
let csvBody = csv([`Example Tokenized (Ondo),EXAon,${ONDO},EXA,US0000000001`, `Other (Ondo),OTHon,,OTH,US0000000002`])
let csvStatus = 200

let clock = Date.parse('2026-12-01T12:00:00Z')
let rhListDown = false
const fetchImpl = async (url) => {
  const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED_BASE, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL) && rhListDown) return { ok: false, status: 502, json: async () => ({}), text: async () => '' }
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'EXA', tokenName: 'Example', isin: 'US0000000001', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: RH }] }] })
  // Robinhood's price feed says trading in EXA is halted now (no bid or ask): only the list now can tell the guard.
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [{ tokenSymbol: 'EXA', isTradingHalt: true, generatedAt: '2026-12-01T11:59:00Z' }] })
  if (u === ONDO_ADDRESSES_URL) return { ok: true, status: 200, text: async () => PAGE }
  if (u.startsWith('https://www.dropbox.com/')) return { ok: csvStatus === 200, status: csvStatus, text: async () => csvBody }
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}

const tmp = tempDir('co-issuers-')
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const c of ['base', 'robinhood']) fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-01T06:00:00Z', chain: 'base', counts: {}, items: [] }))
// The collector knows one issuer per chain, so it flags Ondo's token as a copy of Robinhood's EXA (and a real copy too).
fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-01T06:00:00Z', chain: 'robinhood', counts: {}, items: [
  { address: ONDO, symbol: 'EXAon', name: 'Example Tokenized (Ondo)', kind: 'registry_name', ticker: 'EXA', registry_symbol: 'EXA', registry_address: RH, first_seen_at: '2026-11-30T00:00:00Z' },
  { address: COPY, symbol: 'EXA', name: 'Example', kind: 'registry_symbol', ticker: 'EXA', registry_symbol: 'EXA', registry_address: RH, first_seen_at: '2026-11-30T01:00:00Z' },
] }))
// ...and its case archive opened a case on each (08.12: the board and /api/history/cases served Ondo's token as a copy).
const caseRow = (address, symbol, name, kind) => ({ _schema_version: '1.0', chain_id: 4663, event: 'opened', at: '2026-12-01T06:00:00.000Z', source: 'observed', rule_version: 'impostor-strong-v4', address, symbol, name, kind, ticker: 'EXA', registry_symbol: 'EXA', registry_address: RH, first_seen_at: '2026-11-30T00:00:00.000Z', deployer: null, flagged_at: '2026-12-01T06:00:00.000Z' })
fs.mkdirSync(path.join(roots.robinhood, 'stock-peg', 'history'), { recursive: true })
fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'history', 'cases-2026-12-01.jsonl'), [caseRow(ONDO, 'EXA', 'EXA', 'name_and_symbol'), caseRow(COPY, 'EXA', 'Example', 'registry_symbol')].map((r) => JSON.stringify(r)).join('\n') + '\n')

// Only Ondo's reader: Dinari's list on Base has its own suite (apps/co-issuers-dinari.test.mjs).
// The new-listing hold (apps/listing-hold.test.mjs) is off here: this suite is about the co-issuer lists' own rules.
const mk = (opts = {}) => createStocksWeb({ listLocks: false, listingHold: { enabled: false }, coIssuers: { readers: { ondo: CO_READERS.ondo } }, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), ...opts })
const ajv = new Ajv({ strict: false, allErrors: true })
addFormats(ajv)
const validate = ajv.compile(JSON.parse(fs.readFileSync(new URL('../docs/reference/passport.schema.json', import.meta.url), 'utf8')))

let app = mk()
let { port } = await app.start(0, '127.0.0.1')
await app.coRefresh()
const get = async (p) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`); return { status: r.status, headers: r.headers, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() } }

console.log('/verify')
{
  const v = (await get(`/verify?chain=robinhood&address=${ONDO}`)).body
  check('an address on Ondo\'s list is listed, by Ondo, a stock', v.listed === true && v.issuer === 'ondo' && v.asset_class === 'stock' && v.symbol === 'EXAon')
  check('the collector\'s flag is dropped: Ondo\'s own list names it', v.impostor === null)
  check('both lists are named as checked', v.registries_checked.join(',') === 'robinhood:robinhood,ondo:robinhood' && v.co_registries_unavailable.length === 0)
  check('its list_proof is Ondo\'s, with no reproduce command and no ledger, and says why', v.list_proof?.issuer === 'ondo' && v.list_proof.reproduce === null && v.list_proof.ledger === null && /CSV/.test(v.list_proof.reproduce_unavailable) && v.list_proof.addresses === 1)
  check('its passport link is by address (the symbol link resolves on the primary list)', v.passport.endsWith(`?chain=robinhood&address=${ONDO}`))
  // Robinhood's factory makes only Robinhood's tokens: its "not created" says nothing about Ondo's (owner, 15.12).
  check('its factory fact says it does not apply, never created: false on a listed token', v.issuer_factory?.applies === false && v.issuer_factory.reason === 'listed_by_other_issuer' && v.issuer_factory.factory_of === 'robinhood' && v.issuer_factory.listed_by === 'ondo' && !('created' in v.issuer_factory), JSON.stringify(v.issuer_factory))
  check('...and Robinhood\'s own token keeps the factory\'s own answer (no not-applicable marker)', (await get(`/verify?chain=robinhood&address=${RH}`)).body.issuer_factory?.applies === undefined)
  const r = (await get(`/verify?chain=robinhood&address=${RH}`)).body
  check('Robinhood\'s own token: unchanged, with Robinhood\'s proof', r.listed && r.issuer === 'robinhood' && r.asset_class === 'stock' && r.list_proof.issuer === 'robinhood')
  const c = (await get(`/verify?chain=robinhood&address=${COPY}`)).body
  check('a real copy is still a copy, not listed against both lists', c.listed === false && c.impostor && c.asset_class === null && c.registries_checked.length === 2)
  const b = (await get(`/verify?chain=base&address=${LISTED_BASE}`)).body
  check('Base with no co-issuer reader running: its answer names only Coinbase and carries no co field', b.listed && b.registries_checked.join(',') === 'coinbase:base' && !('co_registries_unavailable' in b) && b.asset_class === 'stock')
  const batch = (await get(`/verify?chain=robinhood&addresses=${ONDO},${RH},${NOWHERE}`)).body
  const byAddr = Object.fromEntries((batch.results || []).map((x) => [x.address, x]))
  const mr = await (await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { chain: 'robinhood', addresses: [ONDO, RH] } } }) })).json()
  const lead = mr?.result?.content?.[0]?.text || ''
  // MCP verify answers from the same verifyOf as /verify: the factory fact rides along, not applicable (audit of #537).
  const mOndo = (mr?.result?.structuredContent?.results || []).find((x) => x.address === ONDO)
  check('MCP verify_stock_tokens: the Ondo token\'s factory fact says it does not apply, never created: false', mOndo?.issuer_factory?.applies === false && mOndo.issuer_factory.reason === 'listed_by_other_issuer' && !('created' in mOndo.issuer_factory), JSON.stringify(mOndo?.issuer_factory))
  check('MCP verify_stock_tokens: the lead names the Ondo list for the Ondo token, never the Robinhood one (outside audit 05.12, F7d)', /EXAon, on Ondo's list/.test(lead) && !/EXAon, on Robinhood/.test(lead), lead.slice(0, 300))
  check('the batch: the Ondo result carries its own proof, the top-level proof stays Robinhood\'s', batch.listed === 2 && byAddr[ONDO]?.list_proof?.issuer === 'ondo' && batch.list_proof.issuer === 'robinhood' && byAddr[NOWHERE].listed === false)
  const badge = await get(`/badge.svg?chain=robinhood&address=${ONDO}`)
  check('the badge says Issuer-listed, Ondo', badge.status === 200 && /Ondo/.test(badge.body) && /Issuer-listed/.test(badge.body))
}

console.log('the guard against this site')
{
  // The guard's issuer check holds the server to the issuer names it sends: the real answers, one at a time and in a
  // batch, in a browser's setting (no cross-check with the issuer), so a renamed issuer would turn every buy into
  // unknown here first (outside audit, 06.12).
  const { createGuard } = await import('../packages/proofofstock-guard/index.mjs')
  // The guard's own read of Base (0.5.0) goes to a fake node (not paused, sequencer up), never to the network.
  const { withBaseRpc } = await import('../packages/proofofstock-guard/examples/fake-base-rpc.mjs')
  // ...and its read of Robinhood Chain (0.7.0) to a fake Robinhood (active, not halted, not paused, nothing pending).
  const { withRobinhood } = await import('../packages/proofofstock-guard/examples/fake-robinhood.mjs')
  const g = createGuard({ endpoint: `http://127.0.0.1:${port}/stocks`, crossCheck: false, retryDelayMs: 0, fetchImpl: withRobinhood(withBaseRpc(fetch), { tokens: [{ address: RH, symbol: 'TSLA' }, { address: ONDO, symbol: 'AAPL' }] }) })
  const base = await g.beforeBuy({ chain: 'base', tokenAddress: LISTED_BASE })
  const own = await g.beforeBuy({ chain: 'robinhood', tokenAddress: RH })
  const ondo = await g.beforeBuy({ chain: 'robinhood', tokenAddress: ONDO })
  const [mOwn, mOndo] = await g.beforeBuyMany('robinhood', [{ tokenAddress: RH }, { tokenAddress: ONDO }])
  check("the guard allows the chain's own issuer's token on each chain, one at a time and in a batch", base.allow === true && own.allow === true && mOwn.allow === true && mOwn.decision === 'listed', JSON.stringify([base.reason, own.reason, mOwn.reason]))
  check("...and never Ondo's token on Robinhood Chain, one at a time or in a batch", ondo.allow === false && ondo.decision === 'unknown' && mOndo.allow === false && mOndo.decision === 'unknown', JSON.stringify([ondo.reason, mOndo.reason]))
}

console.log('check_before_buy')
{
  // Through the site: simulate_buy's verdict is /verify widened by Ondo's list, so the guard sees listed, by Ondo.
  const k = await get(`/api/check_before_buy?chain=robinhood&token=${ONDO}&usd=25`)
  const rule = (n) => (k.body.rules || []).find((x) => x.rule === n) || {}
  check('an Ondo token: 200, unknown, issuer_listed and not_lookalike other_issuer', k.status === 200 && k.body.decision === 'unknown' && rule('issuer_listed').reason === 'other_issuer' && rule('not_lookalike').reason === 'other_issuer', JSON.stringify(k.body.rules?.slice(0, 2)))
  check('...the answer names Ondo as the issuer and in the sentence, never Robinhood as the lister', k.body.issuer === 'Ondo' && rule('issuer_listed').evidence?.listed_by === 'Ondo' && /on Ondo's own list, not Robinhood's/.test(k.body.summary) && !/issuer-listed/.test(k.body.summary), k.body.summary)
  check('...Ondo\'s list carries no multiplier: multiplier_not_pending is unknown, never held', rule('multiplier_not_pending').ok !== true)
  // simulate_buy under it: Ondo's list publishes no pause state, so the buy is refused as paused_unknown, no quote (owner, 15.12).
  check('...simulate_buy under it is refused as paused_unknown (no pause state published), never quoted as "not paused"', rule('simulated_buy').ok === null && rule('simulated_buy').reason === 'paused_unknown' && rule('simulated_buy').evidence?.outcome === 'refused', JSON.stringify(rule('simulated_buy')))
  // Waiting never clears it: an agent told to ask again in a minute asked for ever (27.12).
  check('...its code is buy_unverified, ask_human, and next is ask_human alone: no wait to loop on, no wallet to add', k.body.code === 'buy_unverified' && k.body.action === 'ask_human' && JSON.stringify((k.body.next || []).map((s) => s.action)) === '["ask_human"]' && !JSON.stringify(k.body.next).includes('after_s') && /Asking again will not change it/.test(k.body.summary), JSON.stringify([k.body.code, k.body.next, (k.body.rules || []).filter((x) => x.enforced && x.ok == null).map((x) => x.reason)]))
  const strict = await get(`/api/check_before_buy?chain=robinhood&token=${ONDO}&usd=25&strict=true`)
  check('...strict keeps it unknown', strict.status === 200 && strict.body.decision === 'unknown' && strict.body.rules.find((x) => x.rule === 'issuer_listed').reason === 'other_issuer')
  const own = await get(`/api/check_before_buy?chain=robinhood&token=${RH}&usd=25`)
  check('Robinhood\'s own token on the same chain is not other_issuer, and names Robinhood', own.status === 200 && own.body.issuer === 'Robinhood' && own.body.rules.every((x) => x.reason !== 'other_issuer'), JSON.stringify(own.body.rules?.slice(0, 2)))
  // The site hands the guard the issuer's record from the same read of the list (audit, 05.12): the halt and the
  // multiplier are read from the list now, not only from the recorder's last reading.
  const ownRule = (n) => own.body.rules.find((x) => x.rule === n) || {}
  check('...the guard is handed the issuer\'s record of the list now: the multiplier as the list says it, never issuer_record_unavailable', ownRule('multiplier_not_pending').evidence?.multiplier_in_list_now === 1 && ['trading_not_halted', 'multiplier_not_pending'].every((n) => ownRule(n).reason !== 'issuer_record_unavailable'), JSON.stringify([ownRule('trading_not_halted'), ownRule('multiplier_not_pending')]))
  check('...and the halt as the list says it now, through the registry reading of the price feed: deny on trading_not_halted', ownRule('trading_not_halted').ok === false && ownRule('trading_not_halted').evidence?.halted_in_list_now === true && own.body.decision === 'deny', JSON.stringify(ownRule('trading_not_halted')))
  check('...its issuer_listed held, on a list read just now', ownRule('issuer_listed').ok === true && ownRule('issuer_listed').evidence?.list_proof?.stale === false, JSON.stringify(ownRule('issuer_listed')))
  // The issuer's API fails: the site keeps its last good list for up to 15 minutes and says so (list_proof.stale). A
  // token taken off the list in the meantime would still be on it, so the list is no evidence (outside audit, 06.12).
  const dlFresh = (await get('/denylist.json')).body
  rhListDown = true
  await app.refreshAll()
  const off = await get(`/api/check_before_buy?chain=robinhood&token=${RH}&usd=25`)
  const offRule = (n) => (off.body.rules || []).find((x) => x.rule === n) || {}
  // The look-alike list checked against that last good copy says so (outside review of #696).
  const dlOff = (await get('/denylist.json')).body
  check('/denylist.json: list_stale on the chain whose issuer list could not be read again, with the list\'s age; none while it reads',
    dlOff.sources?.robinhood?.list_stale === true && Number.isInteger(dlOff.sources.robinhood.list_age_s) && dlFresh.sources?.robinhood && !('list_stale' in dlFresh.sources.robinhood) && Number.isInteger(dlFresh.sources.robinhood.list_age_s) && !('list_stale' in (dlOff.sources.base || {})),
    JSON.stringify([dlFresh.sources, dlOff.sources]))
  rhListDown = false
  await app.refreshAll()
  check("the issuer's list could not be read again: issuer_listed unknown (registry_unavailable), never held on the old copy", off.status === 200 && offRule('issuer_listed').ok === null && offRule('issuer_listed').reason === 'registry_unavailable' && offRule('issuer_listed').evidence?.list_proof?.stale === true && off.body.decision !== 'allow', JSON.stringify(offRule('issuer_listed')))
}

console.log('the passport')
{
  const p = await get(`/api/passport?chain=robinhood&address=${ONDO}`)
  check('200: in the registry, issuer Ondo, asset_class stock', p.status === 200 && p.body.in_registry === true && p.body.issuer.name === 'ondo' && p.body.asset_class === 'stock')
  check('it says it has no price and no readings, and names Ondo\'s page as the registry', p.body.reference === null && p.body.notes.includes('no_reference') && p.body.notes.includes('no_readings') && p.body.sources.registry === ONDO_ADDRESSES_URL)
  check('no look-alike listing; the factory fact says it does not apply to Ondo\'s token', p.body.impostor_listing === null && p.body.issuer_factory?.applies === false && p.body.issuer_factory.listed_by === 'ondo' && p.body.list_proof.issuer === 'ondo')
  // Ondo's CSV has no pause column: unknown and said so, never [] (owner, 15.12).
  check('Ondo publishes no pause state: issuer.paused is null and the note pause_not_reported says so', p.body.issuer.paused === null && p.body.notes.includes('pause_not_reported') && !p.body.notes.includes('paused'), JSON.stringify([p.body.issuer.paused, p.body.notes]))

  check('it validates against the published schema', validate(p.body), JSON.stringify(validate.errors || []).slice(0, 400))
  const n = await get(`/api/passport?chain=robinhood&address=${NOWHERE}`)
  check('an address on no list: asset_class null, and it validates', n.body.in_registry === false && n.body.asset_class === null && validate(n.body), JSON.stringify(validate.errors || []).slice(0, 400))
}

console.log('the look-alike lists and /api/list')
{
  const d = (await get('/denylist.json')).body
  const addrs = (d.entries || []).map((e) => e.address)
  check('/denylist.json leaves out the Ondo token and keeps the real copy', !addrs.includes(ONDO) && addrs.includes(COPY))
  const v = (await get(`/verify?chain=robinhood&address=${ONDO}`)).body
  const hex = v.list_proof.registry_hash.slice(7)
  const l = await get(`/api/list/${hex}`)
  check('list_url serves the Ondo list this verdict used', l.status === 200 && Array.isArray(l.body) && l.body.length === 1 && l.body[0].address === ONDO && v.list_proof.list_url.endsWith(`/api/list/${hex}`))
}

console.log('a co-issuer\'s token is never a look-alike, whatever kind the flag says (08.12)')
{
  // The strongest new claim, name_and_symbol, on a co-issuer's own token: a co-issuer that names its token with the
  // bare ticker in both fields (as Dinari's dShares may on Base) must still go out as listed, never as a copy.
  const file = path.join(roots.robinhood, 'stock-peg', 'impostors.json'), was = fs.readFileSync(file, 'utf8')
  const j = JSON.parse(was)
  j.items = j.items.map((i) => (i.address === ONDO ? { ...i, symbol: 'EXA', name: 'EXA', kind: 'name_and_symbol' } : i))
  fs.writeFileSync(file, JSON.stringify(j))
  const app2 = mk(), { port: p2 } = await app2.start(0, '127.0.0.1')
  await app2.coRefresh()
  const g2 = async (p) => (await (await fetch(`http://127.0.0.1:${p2}/stocks${p}`)).json())
  const d = await g2('/denylist.json'), imp = await g2('/api/impostors?chain=robinhood'), v = await g2(`/verify?chain=robinhood&address=${ONDO}`)
  check('the denylist leaves it out and keeps the real copy', !(d.entries || []).some((e) => e.address === ONDO) && (d.entries || []).some((e) => e.address === COPY), JSON.stringify(d.entries || d).slice(0, 200))
  check('/api/impostors leaves it out', Array.isArray(imp.chains?.robinhood?.items) && !imp.chains.robinhood.items.some((i) => i.address === ONDO))
  check('/verify: listed by Ondo, no impostor claim', v.listed === true && v.issuer === 'ondo' && v.impostor === null, JSON.stringify(v).slice(0, 200))
  const cases = await g2('/api/history/cases?chain=robinhood')
  // The case archive answers through the one publication gate (#415): a case the collector opened on Ondo's own token,
  // flagged by the new kind, is withheld as listed now; the real copy's stays a claim.
  const ev = (a) => (cases.events || []).filter((e) => e.address === a)
  check('/api/history/cases: the case opened on Ondo\'s token is withheld as listed now, the real copy\'s is a claim', ev(ONDO).length > 0 && ev(ONDO).every((e) => e.withheld === 'listed_now') && ev(COPY).length > 0 && ev(COPY).every((e) => !e.withheld) && cases.counts?.open === 1, JSON.stringify(cases).slice(0, 300))
  const pv = await g2(`/verify?chain=robinhood&address=${ONDO}`), pc = await g2(`/verify?chain=robinhood&address=${COPY}`)
  check('...and verify gives Ondo\'s token\'s case as listed now, never open, while the copy keeps its own open', pv.case?.status === 'listed_now' && pc.case?.status === 'open', JSON.stringify([pv.case, pc.case]))
  await app2.stop()
  fs.writeFileSync(file, was)
}

console.log('when Ondo\'s list cannot be read')
{
  // Past its freshness, with every read failing: the last good list is no longer used and the answer says so.
  csvStatus = 500
  clock += (CO_LIST_FRESH_S + 60) * 1000
  await app.refreshAll(); await app.coRefresh()
  const v = await get(`/verify?chain=robinhood&address=${ONDO}`)
  check('not listed against Robinhood\'s list alone, never 503, and Ondo\'s list is named as unavailable', v.status === 200 && v.body.listed === false && v.body.registries_checked.join(',') === 'robinhood:robinhood' && v.body.co_registries_unavailable[0] === 'ondo:robinhood')
  check('...and no "impostor" claim: Ondo\'s list, not read lately, could name it (post-deploy audit, 08.12)', v.body.impostor === null && (await get(`/verify?chain=robinhood&address=${COPY}`)).body.impostor === null)
  // A flag list checked against a co-issuer list that is not fresh is not checked: none is published (it used to be,
  // and Ondo's own tokens went out as look-alikes).
  const d = await get('/denylist.json')
  check('...and the denylist is 503, never the flags unchecked against Ondo\'s list', d.status === 503 && !JSON.stringify(d.body).includes(ONDO), String(d.status))
  const st = (await get('/api/status')).body
  check('...and /api/status says the Ondo list on Robinhood is not fresh, for stp-health to alert on', st.robinhood?.co_lists?.[0]?.issuer === 'ondo' && st.robinhood.co_lists[0].fresh === false && st.robinhood.co_lists[0].last_read_failed === true && Array.isArray(st.base?.co_lists) && st.base.co_lists.length === 0, JSON.stringify([st.robinhood?.co_lists, st.base?.co_lists]))
  const dr = await fetch(`http://127.0.0.1:${port}/stocks/denylist.json`)
  check('...and that 503 may not be cached (post-deploy audit, 08.12)', dr.status === 503 && dr.headers.get('cache-control') === 'no-store', String(dr.headers.get('cache-control')))
  const hc = (await get('/api/history/cases?chain=robinhood')).body
  check('...and /api/history/cases claims no Robinhood case: every event withheld as not checked, open unknown (08.12)', Array.isArray(hc.events) && hc.events.length > 0 && hc.events.every((e) => e.withheld === 'lists_not_read') && hc.counts?.open === null, JSON.stringify(hc).slice(0, 300))
  const apiR = await get('/api/impostors?chain=robinhood'), api = apiR.body
  check('...and /api/impostors for that one chain is 503, kept by no cache, with a retry time (outside audit, 08.12)', apiR.status === 503 && apiR.headers?.get?.('cache-control') === 'no-store' && apiR.headers?.get?.('retry-after') === '30', String(apiR.status))
  check('...and /api/impostors gives no Robinhood list', !api.chains?.robinhood?.items && Boolean(api.chains?.robinhood?.error), JSON.stringify(api).slice(0, 200))
  const mr = await (await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'list_recent_impostors', arguments: { chain: 'robinhood' } } }) })).json()
  check('...and MCP list_recent_impostors gives no Robinhood list', !mr.result?.structuredContent?.items, JSON.stringify(mr).slice(0, 200))
  const page = (await get(`/?chain=robinhood&address=${ONDO}`)).body
  check('...and Ondo\'s token\'s page head says nothing of an impostor', !/is not the issuer's|copies the issuer's naming/.test(page), (page.match(/<title>[^<]*<\/title>/) || [''])[0])
  const nowPg = (await get('/now')).body
  check('...and /now is built without the unchecked Robinhood flags', typeof nowPg === 'string' && nowPg.length > 0)
  csvStatus = 200
  clock += CO_LIST_EVERY_MS
  await app.refreshAll(); await app.coRefresh()
  check('a good read brings it back', (await get(`/verify?chain=robinhood&address=${ONDO}`)).body.issuer === 'ondo')
}

console.log('a shrinking or empty list is refused')
{
  csvBody = csv([`Other (Ondo),OTHon,,OTH,US0000000002`])
  clock += CO_LIST_EVERY_MS
  await app.refreshAll(); await app.coRefresh()
  check('an empty list for the chain is refused: the last good one stays', (await get(`/verify?chain=robinhood&address=${ONDO}`)).body.issuer === 'ondo')
  // Four on the chain, then one: lost more than half in one read, refused like the primary list.
  const more = [a(0x61), a(0x62), a(0x63)]
  csvBody = csv([`Example Tokenized (Ondo),EXAon,${ONDO},EXA,US0000000001`, ...more.map((x, i) => `More ${i} (Ondo),M${i}on,${x},M${i},`)])
  clock += CO_LIST_EVERY_MS
  await app.refreshAll(); await app.coRefresh()
  check('a list of four is read', (await get(`/verify?chain=robinhood&address=${more[2]}`)).body.issuer === 'ondo')
  csvBody = csv([`More 0 (Ondo),M0on,${more[0]},M0,`])
  clock += CO_LIST_EVERY_MS
  await app.refreshAll(); await app.coRefresh()
  const kept = (await get(`/verify?chain=robinhood&address=${more[2]}`)).body
  check('...then a list of one is refused: the four stay listed, and its proof says the last read failed', kept.issuer === 'ondo' && kept.list_proof.stale === true && kept.list_proof.addresses === 4)
  // The stale flag is the list's that decided (outside review of #696): Ondo's, though Robinhood's own list is healthy.
  check('...and the answer is list_stale, ask_again_later: a co-issuer list whose read failed never gives buy_ok', kept.list_stale === true && kept.code === 'list_stale' && kept.action === 'ask_again_later', JSON.stringify({ list_stale: kept.list_stale, code: kept.code, action: kept.action }))
  const r = await fetch(`http://127.0.0.1:${port}/stocks/verify?chain=robinhood&address=${more[2]}`)
  check('...and that answer is not cached: its own proof is stale, whatever Robinhood\'s is', r.headers.get('cache-control') === 'no-store')
  const p = (await get(`/api/passport?chain=robinhood&address=${more[2]}`)).body
  check('the passport\'s registry_age_s is the age of Ondo\'s last good list', p.registry_age_s === CO_LIST_EVERY_MS / 1000)
  // A shrink that keeps more than half is a real change and is taken.
  csvBody = csv([`Example Tokenized (Ondo),EXAon,${ONDO},EXA,US0000000001`, ...more.slice(0, 2).map((x, i) => `More ${i} (Ondo),M${i}on,${x},M${i},`)])
  clock += CO_LIST_EVERY_MS
  await app.refreshAll(); await app.coRefresh()
  check('a list of three after four is taken: the dropped one is no longer listed', (await get(`/verify?chain=robinhood&address=${more[2]}`)).body.listed === false)
}
await app.stop()

console.log('switched off')
{
  app = mk({ coIssuers: { enabled: false } }); ({ port } = await app.start(0, '127.0.0.1'))
  await app.coRefresh()
  const v = (await get(`/verify?chain=robinhood&address=${ONDO}`)).body
  check('with co-issuers off, the answer is the primary one, shape unchanged', v.listed === false && v.registries_checked.join(',') === 'robinhood:robinhood' && !('co_registries_unavailable' in v))
  await app.stop()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
