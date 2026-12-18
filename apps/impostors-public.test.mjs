// apps/impostors-public.test.mjs: what of the look-alike list is published, route by route (owner, 17.12: counts are
// public; a list names only the last 14 days; no deployer or buyer field per look-alike; the rest is the 30-day key's).
// Pins:
//   - apps/stocks-impostors-public.mjs itself: the window, the hidden fields, the key's window, and tsc --strict;
//   - every route that hands out a list cuts it at PUBLIC_WINDOW_DAYS through that module: /impostors (table, case,
//     card), /api/impostors, /denylist.json, the per-share page, /api/find, MCP list_recent_impostors;
//   - an older look-alike keeps its own page with the bare verdict (indexed, never in the table, no picture of its own);
//   - one address asked about is still answered at any age (/api/verify, the passport), with no deployer field;
//   - a partner key is the 30-day key: /denylist.json and case events of the last 30 days, never cached, hidden fields dropped; a bad key is its 401;
//   - no deployer address, buyer address or per-look-alike buyer count leaves the server anywhere.
//
// All fixtures here are synthetic. Run: node apps/impostors-public.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MAX_VERIFY_BATCH } from './stocks-mcp-http.mjs'
import { PUBLIC_WINDOW_DAYS, KEY_WINDOW_DAYS, HIDDEN_ITEM_FIELDS, PUBLIC_ITEM_FIELDS, KEY_ONLY, KEY_CONTACT, BEYOND_KEY, KEY_INCLUDES, publicWindow, publicItem, inPublicWindow, inKeyWindow, tallyOf } from './stocks-impostors-public.mjs'
import { BUYERS_FILE } from './stocks-impostor-buyers.mjs'
import { newKey, writeKeysFile } from './partner-keys.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const NOW = Date.parse('2026-12-17T12:00:00Z')
const hex = (b) => '0x' + b.repeat(20)
const daysAgo = (d) => new Date(NOW - d * 86400e3).toISOString()
const REAL = '0xb200000000000000000000' + 'a1'.repeat(9), RH_REAL = hex('b5')
// TICKER_ONLY: a bare-ticker flag, a kind the denylist never names, so `listed` must not count it (audit of #611).
const TICKER_ONLY = hex('c7')
const NEW1 = hex('c1'), NEW2 = hex('c2'), OLD1 = hex('c3'), OLD2 = hex('c4'), RH_NEW = hex('c5'), RH_OLD = hex('c6')
const DEPLOYER = hex('de'), BUYER = hex('b1')
const lookalike = (address, d, extra = {}) => ({ address, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: REAL, first_seen_at: daysAgo(d), deployer: DEPLOYER, ...extra })

console.log('the module')
{
  check('the window is 14 days', PUBLIC_WINDOW_DAYS === 14)
  check('a look-alike inside it is in, one a minute past it is out, one with no time is out', inPublicWindow({ first_seen_at: daysAgo(13.9) }, NOW) && !inPublicWindow({ first_seen_at: new Date(NOW - 14 * 86400e3 - 60e3).toISOString() }, NOW) && !inPublicWindow({}, NOW) && !inPublicWindow({ first_seen_at: 'soon' }, NOW))
  const full = { ...lookalike(NEW1, 1), same_deployer_impostors: 3, same_deployer: [DEPLOYER], buyers: 4, buys: 5, usd_spent: 6, likely_real_buyers: 1, likely_real_usd: 2, left_out: { creator: 1 }, first_buy_at: '2026-12-16', last_buy_at: '2026-12-16', buys_complete: true, pools: 1 }
  const shown = publicItem(full)
  // Pinned by name, not by the module's own list: a field taken off that list must still fail here.
  const PUBLIC_KEYS = ['address', 'first_seen_at', 'kind', 'name', 'registry_address', 'registry_symbol', 'symbol', 'ticker']
  check('a published item carries none of the hidden fields, and keeps the rest', Object.keys(shown).sort().join() === PUBLIC_KEYS.join() && shown.address === NEW1 && shown.ticker === 'NVDA' && shown.first_seen_at === full.first_seen_at, JSON.stringify(shown))
  check('...the hidden list names the deployer, its count and the buyer fields', ['deployer', 'same_deployer_impostors', 'buyers', 'buys', 'usd_spent', 'likely_real_buyers', 'likely_real_usd', 'left_out', 'first_buy_at', 'last_buy_at', 'buys_complete', 'pools'].every((k) => HIDDEN_ITEM_FIELDS.includes(k)))
  // Every field the collector writes on an item is classified (audit of #611): public, or hidden. A new field is on
  // neither until someone decides, and the test says so, so it is neither silently published nor silently dropped.
  const collector = fs.readFileSync(new URL('../scripts/stocks/impostor-list.mjs', import.meta.url), 'utf8')
  const lit = (collector.match(/items\.push\(\{([\s\S]*?)\}\)/) || [])[1] || ''
  const collectorKeys = [...lit.matchAll(/(?:^|,)\s*([a-z_]+)\s*(?=[:,]|$)/g)].map((m) => m[1])
  const unclassified = collectorKeys.filter((k) => !PUBLIC_ITEM_FIELDS.includes(k) && !HIDDEN_ITEM_FIELDS.includes(k))
  check('every field the collector writes on an item is public or hidden, none unclassified', collectorKeys.length >= 8 && collectorKeys.includes('deployer') && unclassified.length === 0, `${collectorKeys.join()} | unclassified: ${unclassified.join()}`)
  // An allowlist (audit of #588): a field the collector adds later is never published by default.
  const unknown = publicItem({ ...lookalike(NEW1, 1), deploy_tx: '0x' + 'ab'.repeat(32), first_buyer: BUYER, creator: DEPLOYER })
  check('a field on neither list (a deploy tx, a first buyer, a creator) is never published', Object.keys(unknown).sort().join() === PUBLIC_KEYS.join() && !JSON.stringify(unknown).includes(BUYER) && !JSON.stringify(unknown).includes(DEPLOYER))
  check('...the module\'s allowlist is exactly the pinned public keys', [...PUBLIC_ITEM_FIELDS].sort().join() === PUBLIC_KEYS.join())
  // A broken clock never widens the window; a first-seen time far ahead of the clock is not "recent".
  let threw = 0
  for (const bad of [0, -1, NaN, '2026-12-17', Date.UTC(2025, 5, 1)]) { try { inPublicWindow(lookalike(OLD2, 60), /** @type {any} */ (bad)) } catch (_) { threw++ } }
  check('a clock of 0, negative, NaN, a string or before 2026 throws, never lets the whole list in', threw === 5)
  let threwKey = 0
  for (const bad of [0, NaN, Date.UTC(2025, 5, 1)]) { try { inKeyWindow(lookalike(OLD2, 60), /** @type {any} */ (bad)) } catch (_) { threwKey++ } }
  check('...the key\'s window takes the same guard (audit of #611)', threwKey === 3)
  check('...and a first-seen time days ahead of the clock is out of the window', !inPublicWindow({ first_seen_at: new Date(NOW + 3 * 86400e3).toISOString() }, NOW) && inPublicWindow({ first_seen_at: new Date(NOW + 3600e3).toISOString() }, NOW))
  const list = [lookalike(NEW1, 1), lookalike(OLD1, 20), lookalike(NEW2, 10)]
  const pub = publicWindow(list, { now: NOW })
  check('publicWindow: only the window, every item stripped', pub.map((i) => i.address).join() === [NEW1, NEW2].join() && pub.every((i) => !('deployer' in i)))
  const sub = publicWindow([...list, lookalike(OLD2, 60)], { now: NOW, keyed: true })
  check('...a key gets the last 30 days, hidden fields dropped too, never older', KEY_WINDOW_DAYS === 30 && sub.length === 3 && sub.some((i) => i.address === OLD1) && sub.every((i) => !('deployer' in i)) && !sub.some((i) => i.address === OLD2))
  const t = tallyOf(list)
  check('the tally counts every look-alike and names no address', t.length === 3 && !JSON.stringify(t).includes(NEW1.slice(2)), JSON.stringify(t))
  check('the sentence names the 30-day key, its one payment, the contact and the free check, never a recurring plan', /30-day key/.test(KEY_ONLY) && /50 USDC as one x402 payment with no renewal/.test(KEY_ONLY) && /X-POS-Key/.test(KEY_ONLY) && /0\.01 USDC per-call pass does not open/.test(KEY_ONLY) && KEY_ONLY.includes(KEY_CONTACT) && /\/verify/.test(KEY_ONLY) && !/subscri|a month/i.test(KEY_ONLY + BEYOND_KEY + KEY_INCLUDES.join(' ')))
  // Where the key goes and where the free batch is, in each sentence that stops a list (audit of #617).
  check('...the key holder\'s sentence and the list\'s both name the header and the batch call with its parameter', /X-POS-Key/.test(BEYOND_KEY) && [KEY_ONLY, BEYOND_KEY].every((t) => t.includes('/api/verify?chain=<chain>&addresses=<a,b,...>') && t.includes(`up to ${MAX_VERIFY_BATCH} at once`)))
  check('...and no key text promises who bought a look-alike: that is in no list, with or without a key', /in no list, with or without a key/.test(KEY_ONLY) && !/who bought it/.test(BEYOND_KEY) && KEY_INCLUDES.some((x) => /^not with the key:/.test(x)))
}

console.log('the type check')
{
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    // tsc turns on Node's compile cache, which would leave a directory in the suite's temp dir: off for this run.
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--checkJs', '--strict', '--target', 'es2022', '--skipLibCheck', fileURLToPath(new URL('./stocks-impostors-public.mjs', import.meta.url))], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('apps/stocks-impostors-public.mjs passes tsc --checkJs --strict', r.status === 0 && /^\/\/ @ts-check/.test(fs.readFileSync(new URL('./stocks-impostors-public.mjs', import.meta.url), 'utf8')), (r.stdout + r.stderr).slice(0, 800))
  }
}

console.log('served')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-impostors-public-'))
  const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
  const dir = (c) => { const d = path.join(roots[c], 'stock-peg'); fs.mkdirSync(d, { recursive: true }); return d }
  fs.writeFileSync(path.join(dir('base'), 'impostors.json'), JSON.stringify({ generated_at: daysAgo(0.01), chain: 'base', counts: { registry_symbol: 4 }, listed: 4, items: [lookalike(NEW1, 2), lookalike(NEW2, 10), lookalike(OLD1, 20), lookalike(OLD2, 60, { symbol: 'TSLAc', ticker: 'TSLA', registry_symbol: 'TSLAc' }), lookalike(TICKER_ONLY, 4, { kind: 'ticker', symbol: 'NVDA' })] }))
  const rh = (address, d) => ({ address, symbol: 'NVDA', name: 'NVIDIA Robinhood Token', kind: 'issuer_name_suffix', ticker: 'NVDA', registry_symbol: 'NVDA', registry_address: RH_REAL, first_seen_at: daysAgo(d), deployer: DEPLOYER })
  fs.writeFileSync(path.join(dir('robinhood'), 'impostors.json'), JSON.stringify({ generated_at: daysAgo(0.01), chain: 'robinhood', counts: { issuer_name_suffix: 2 }, listed: 2, items: [rh(RH_NEW, 3), rh(RH_OLD, 30)] }))
  const bought = (n) => ({ buyers: n, buys: n, usd_spent: 10 * n, unpriced_buys: 0, likely_real_buyers: n, likely_real_buys: n, likely_real_usd: 10 * n, left_out: { creator: 0, bot: 0, round_trip: 0, wallet: BUYER }, first_buy_at: daysAgo(1), last_buy_at: daysAgo(1), pools: 1, complete: true })
  fs.writeFileSync(path.join(dir('base'), BUYERS_FILE), JSON.stringify({ generated_at: daysAgo(0.02), chain: 'base', as_of: daysAgo(0.02), ledger_bytes: 1, totals: { lookalikes_bought: 3, buyers: 9, buys: 10, usd_spent: 100, top_buyer: BUYER }, items: { [NEW1]: bought(6), [OLD1]: bought(3), [NEW2]: bought(1) } }))
  const fetchImpl = async (url) => {
    const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: REAL, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: daysAgo(0.1), total_supply: '5' }] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'NVDA', tokenName: 'NVIDIA Robinhood Token', isin: 'US67066G1040', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: RH_REAL }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const keysDir = path.join(tmp, 'keys')
  const issued = newKey({ name: 'Key holder', now: NOW })
  writeKeysFile(keysDir, { keys: [issued.record] })
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { enabled: false }, roots, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), signals: { dir: keysDir } })
  const { port } = await app.start(0, '127.0.0.1')
  const base = `http://127.0.0.1:${port}/stocks`
  const get = (u, headers = {}) => fetch(`${base}${u}`, { headers: { accept: 'text/html', ...headers } })
  const mcp = async (name, args) => (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result
  const OLDS = [OLD1, OLD2, RH_OLD]
  const namesOld = (text) => OLDS.filter((a) => text.toLowerCase().includes(a.slice(2)))
  const hiddenIn = (items) => items.flatMap((i) => HIDDEN_ITEM_FIELDS.filter((k) => k in i))
  const texts = []
  try {
    const apiRes = await get('/api/impostors')
    const api = await apiRes.json()
    const b = api.chains.base, r = api.chains.robinhood
    texts.push(JSON.stringify(api))
    check('/api/impostors: only the last 14 days, strongest kind first, then newest', b.items.map((i) => i.address).join() === [NEW1, NEW2, TICKER_ONLY].join() && r.items.map((i) => i.address).join() === RH_NEW, JSON.stringify(b.items.map((i) => i.address)))
    check('...no item carries a hidden field', hiddenIn([...b.items, ...r.items]).length === 0, hiddenIn([...b.items, ...r.items]).join())
    check('...the counts are of the whole list, and it says where the rest is', b.window_days === 14 && b.in_window === 3 && b.listed === 4 && b.new_last_7_days === 2 && b.older === KEY_ONLY && b.bought && b.bought.buyers === 9, JSON.stringify({ ...b, items: undefined }).slice(0, 300))

    const report = await (await get('/impostors')).text()
    texts.push(report)
    check('/impostors: the table names the window\'s look-alikes and no older one', report.includes(`t-${NEW1}`) && report.includes(`t-${RH_NEW}`) && namesOld(report).length === 0, namesOld(report).join())
    check('...no "Same deployer" or "Bought by" column, and "Show all" is the 30-day key', !/Same deployer|Bought by/.test(report) && /href="#key"[^>]*>Show all/.test(report) && report.includes(`mailto:${KEY_CONTACT}`))
    const all = await (await get('/impostors?show=all&sort=money')).text()
    check('...?show=all and ?sort=money change nothing: still the window', namesOld(all).length === 0 && !/sort=money/.test(all))

    const oldCase = await (await get(`/impostors?chain=base&token=${OLD1}`)).text()
    texts.push(oldCase)
    // The fact and the verdict stay public at any age, on the token's own page (owner, 17.12): the same teaser row as a
    // new case, indexed, never in the table; the texts below are swept for the deployer and the buyer like every page.
    check('an older look-alike keeps its own page: the verdict, indexed, never in the table', /<section class="ir-case/.test(oldCase) && oldCase.includes(OLD1) && /class="ir-notice ir-older"/.test(oldCase) && !oldCase.includes(`t-${OLD1}`) && !/<meta name="robots" content="noindex/.test(oldCase) && oldCase.includes(`token=${OLD1}`), (oldCase.match(/<p class="ir-notice[^\n]*/) || [''])[0].slice(0, 200))
    const notListed = await (await get('/impostors?chain=base&token=0x' + 'e'.repeat(40))).text()
    check('...while an address not on the list is still a notice, not indexed', !/<section class="ir-case/.test(notListed) && /<meta name="robots" content="noindex/.test(notListed))
    const newCase = await (await get(`/impostors?chain=base&token=${NEW1}`)).text()
    texts.push(newCase)
    check('...a recent one keeps its case, indexed, with no purchase line', newCase.includes(`t-${NEW1}`) && !/<meta name="robots" content="noindex/.test(newCase) && !/bought this fake/.test(newCase))
    const pic = Buffer.from(await (await get(`/impostors/card.png?chain=base&token=${OLD1}`)).arrayBuffer())
    const reportPic = Buffer.from(await (await get('/impostors/card.png')).arrayBuffer())
    check('...and its picture is the report\'s, never a case picture', pic.length > 0 && pic.equals(reportPic))

    const dl = await get('/denylist.json')
    const d = await dl.json()
    texts.push(JSON.stringify(d))
    check('/denylist.json: the window only, the whole count beside it, cached for everyone', d.entries.map((e) => e.address).sort().join() === [NEW1, NEW2, RH_NEW].sort().join() && d.window_days === 14 && d.sources.base.listed === 4 && d.history.includes(KEY_ONLY) && dl.headers.get('cache-control') === 'public, max-age=60', JSON.stringify({ e: d.entries.map((e) => e.address.slice(0, 6)), w: d.window_days, s: d.sources, o: d.older === KEY_ONLY, cc: dl.headers.get('cache-control') }))
    const kd = await get('/denylist.json', { 'x-pos-key': issued.key })
    const k = await kd.json()
    check('...with a partner key: its 30 days, never older, never cached by anyone', k.entries.map((e) => e.address).sort().join() === [NEW1, NEW2, OLD1, RH_NEW, RH_OLD].sort().join() && k.window_days === 30 && !k.history.includes(KEY_ONLY) && kd.headers.get('cache-control') === 'private, no-store' && /x-pos-key/i.test(kd.headers.get('vary') || ''), `${k.entries.length} ${kd.headers.get('cache-control')} ${kd.headers.get('vary')} ${'window_days' in k}`)
    const bad = await get('/denylist.json', { 'x-pos-key': 'pos_pk_00000000_' + 'A'.repeat(43) })
    check('...a key that is not one: its 401, no list', bad.status === 401 && !('entries' in await bad.json()))
    // pos-denylist/2 (audit of #588): partial and saying so, on the free file and the key's alike.
    check('/denylist.json is pos-denylist/2: complete false, the window, its start, the note and what each chain leaves out', d.format === 'pos-denylist/2' && d.complete === false && typeof d.window_from === 'string' && /NOT cleared/.test(d.partial) && d.sources.base.left_out === d.sources.base.listed - d.sources.base.count && d.sources.base.left_out > 0 && k.format === 'pos-denylist/2' && k.complete === false && k.window_days === 30)
    // The note sends agents to the free batch (audit of #617): the route, its parameter and the served cap, tested above.
    check('/denylist.json: the window, its stated partial note naming the free batch check, and no hidden field', d.partial.includes(`/api/verify?chain=<chain>&addresses=<a,b,...> checks up to ${MAX_VERIFY_BATCH} at once, free.`) && hiddenIn(d.entries).length === 0, d.partial)
    // The free batch is the protection a shortened list leaves (pass plan, 17.12): both notes name it, with its real cap.
    check('...the file\'s note and names the free batch check at its real cap', d.partial.includes(`checks up to ${MAX_VERIFY_BATCH} at once, free`))
    check('...and the free copy says it varies on the key', /x-pos-key/i.test(dl.headers.get('vary') || ''))
    // A key's answer inside the free window is never shared by a cache either (audit of #588).
    const kc = await get('/api/history/cases?chain=base', { 'x-pos-key': issued.key })
    const fc = await get('/api/history/cases?chain=base')
    check('/api/history/cases asked with a key, inside the free window: private, no-store; without one: public, varying on the key', kc.status === 200 && kc.headers.get('cache-control') === 'private, no-store' && fc.status === 200 && /public/.test(fc.headers.get('cache-control') || '') && /x-pos-key/i.test(fc.headers.get('vary') || ''))

    const tokenPage = await (await get('/token/NVDA')).text()
    texts.push(tokenPage)
    check('/token/NVDA: its look-alikes from the window only', tokenPage.includes(NEW1.slice(2)) && namesOld(tokenPage).length === 0, namesOld(tokenPage).join())

    const found = await (await fetch(`${base}/api/find?q=NVDAc`)).json()
    texts.push(JSON.stringify(found))
    const im = found.impostor_matches || []
    check('/api/find: look-alikes from the window only', im.some((i) => i.address === NEW1) && !im.some((i) => OLDS.includes(i.address)), JSON.stringify(im))
    // A symbol whose only look-alike is older than the window (audit of #611): still imitates, with how many, never
    // their addresses; a symbol walk learns that a copy exists, not where it is.
    const oldOnly = await (await fetch(`${base}/api/find?q=TSLAc`)).json()
    texts.push(JSON.stringify(oldOnly))
    check('...a symbol whose only look-alike is older than the window is still imitates, counted, its address never named', oldOnly.code === 'imitates' && oldOnly.impostor_matches_older === 1 && !oldOnly.impostor_matches && !JSON.stringify(oldOnly).toLowerCase().includes(OLD2.slice(2)), JSON.stringify({ code: oldOnly.code, older: oldOnly.impostor_matches_older }))
    check('...and the window\'s own symbol counts its older copies beside the named ones', found.impostor_matches_older === 1 && !JSON.stringify(found).toLowerCase().includes(OLD1.slice(2)))
    const none = await (await fetch(`${base}/api/find?q=ZZZZc`)).json()
    const said = (x) => JSON.stringify(x).match(/"impostors_searched":\{"window_days":14,"complete":false,"note":"[^"]*not cleared[^"]*"\}/)
    check('...and every search says it covers the window only and that no match is not clearance, found or not', Boolean(said(found)) && Boolean(said(none)) && JSON.stringify(none).includes(`up to ${MAX_VERIFY_BATCH} at once with addresses=`), JSON.stringify(none).slice(0, 300))

    const m = await mcp('list_recent_impostors', { chain: 'base' })
    const mi = m?.structuredContent?.items || []
    texts.push(JSON.stringify(m))
    check('MCP list_recent_impostors: no older look-alike, no hidden field', mi.some((i) => i.address === NEW1) && !mi.some((i) => OLDS.includes(i.address)) && hiddenIn(mi).length === 0, JSON.stringify(mi).slice(0, 300))

    const sitemap = await (await get('/sitemap.xml')).text()
    check('the sitemap names no look-alike', ![NEW1, NEW2, ...OLDS].some((a) => sitemap.includes(a.slice(2))))

    const v = await (await fetch(`${base}/api/verify?chain=base&address=${OLD1}`)).json()
    texts.push(JSON.stringify(v))
    check('one address asked about is still answered at any age: /api/verify calls an older look-alike one', v.impostor && v.listed === false, JSON.stringify(v).slice(0, 300))
    const p = await (await fetch(`${base}/api/passport?chain=base&address=${OLD1}`)).json()
    texts.push(JSON.stringify(p))
    check('...and the passport, whose listing names no deployer and no count of its others', p.impostor_listing && Object.keys(p.impostor_listing).join() === 'first_seen_at', JSON.stringify(p.impostor_listing))
    const oldPage = await (await get(`/?chain=base&address=${OLD1}`)).text()
    const newPage = await (await get(`/?chain=base&address=${NEW1}`)).text()
    // Both address pages go through the deployer and buyer sweep below (audit of #611): the old one is indexed.
    texts.push(oldPage, newPage)
    // The verdict is public at any age (owner, 17.12): an old look-alike's passport page warns and stays indexed, as its
    // /impostors?token= page does; only the sitemap and the lists leave it out.
    check('...its page still warns and stays indexed, as a recent one\'s does', !/<meta name="robots" content="noindex/.test(oldPage) && !/<meta name="robots" content="noindex/.test(newPage) && /is not the issuer's NVDAc/.test(oldPage))

    texts.push(await (await get('/llms.txt')).text())
    // What an agent reads first: the MCP tool list and the OpenAPI document (audit of #617).
    const toolList = await (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) })).text()
    texts.push(toolList)
    check('the MCP tool list was read, and goes through the same sweep', toolList.includes('check_before_buy') && toolList.includes('list_recent_impostors'))
    const openapi = await get('/openapi.json')
    if (openapi.status === 200) texts.push(await openapi.text())
    const leaked = [DEPLOYER, BUYER].filter((a) => texts.some((t) => t.toLowerCase().includes(a.slice(2))))
    check('no deployer or buyer address leaves the server on any of these routes', leaked.length === 0, leaked.join())
    check('no same-deployer count on any of them', texts.every((t) => !/same_deployer/.test(t)))
    // A pass, never a recurring plan (owner, 17.12, option 1): no public answer or page about look-alikes offers one.
    // The webhook how-to (an HTTP delivery target, a technical term) is the one link llms.txt may carry with the word.
    const noHooks = (t) => t.replace(/\[[^\]]*\]\([^)]*subscribe-to-signals\.md\)/g, '')
    const k403 = await get('/api/history/cases?chain=base&since=2026-09-01T00:00:00Z')
    texts.push(await k403.text())
    check('no page or answer here offers a subscription or a monthly price; older look-alikes are a 30-day key', texts.map(noHooks).every((t) => !/subscri|a month|per month|\/mo\b/i.test(t)) && texts.some((t) => /30-day key/.test(t)), texts.map(noHooks).map((t) => (t.match(/.{60}(subscri|a month).{40}/i) || [''])[0]).filter(Boolean).join(' | '))
  } finally {
    await app.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
