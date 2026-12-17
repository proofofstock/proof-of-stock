// apps/impostors-public.test.mjs: what of the look-alike list is published, route by route (owner, 17.12: counts are
// public; a list names only the last 14 days; no deployer or buyer field per look-alike; the rest is the subscription's).
// Pins:
//   - apps/stocks-impostors-public.mjs itself: the window, the hidden fields, the subscriber bypass, and tsc --strict;
//   - every route that hands out a list cuts it at PUBLIC_WINDOW_DAYS through that module: /impostors (table, case,
//     card), /api/impostors, /denylist.json, the per-share page, /api/find, MCP list_recent_impostors;
//   - an older look-alike keeps its own page with the bare verdict (indexed, never in the table, no picture of its own);
//   - one address asked about is still answered at any age (/api/verify, the passport), with no deployer field;
//   - a partner key is the subscription: the whole /denylist.json, never cached; a bad key is its 401;
//   - no deployer address, buyer address or per-look-alike buyer count leaves the server anywhere.
//
// All fixtures here are synthetic. Run: node apps/impostors-public.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PUBLIC_WINDOW_DAYS, SUBSCRIBER_WINDOW_DAYS, HIDDEN_ITEM_FIELDS, SUBSCRIBERS_ONLY, SUBSCRIPTION_CONTACT, publicWindow, publicItem, inPublicWindow, tallyOf } from './stocks-impostors-public.mjs'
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
const NEW1 = hex('c1'), NEW2 = hex('c2'), OLD1 = hex('c3'), OLD2 = hex('c4'), RH_NEW = hex('c5'), RH_OLD = hex('c6')
const DEPLOYER = hex('de'), BUYER = hex('b1')
const lookalike = (address, d, extra = {}) => ({ address, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: REAL, first_seen_at: daysAgo(d), deployer: DEPLOYER, ...extra })

console.log('the module')
{
  check('the window is 14 days', PUBLIC_WINDOW_DAYS === 14)
  check('a look-alike inside it is in, one a minute past it is out, one with no time is out', inPublicWindow({ first_seen_at: daysAgo(13.9) }, NOW) && !inPublicWindow({ first_seen_at: new Date(NOW - 14 * 86400e3 - 60e3).toISOString() }, NOW) && !inPublicWindow({}, NOW) && !inPublicWindow({ first_seen_at: 'soon' }, NOW))
  const full = { ...lookalike(NEW1, 1), same_deployer_impostors: 3, buyers: 4, buys: 5, usd_spent: 6, likely_real_buyers: 1, likely_real_usd: 2, left_out: { creator: 1 }, first_buy_at: '2026-12-16', last_buy_at: '2026-12-16', buys_complete: true, pools: 1 }
  const shown = publicItem(full)
  // Pinned by name, not by the module's own list: a field taken off that list must still fail here.
  const PUBLIC_KEYS = ['address', 'first_seen_at', 'kind', 'name', 'registry_address', 'registry_symbol', 'symbol', 'ticker']
  check('a published item carries none of the hidden fields, and keeps the rest', Object.keys(shown).sort().join() === PUBLIC_KEYS.join() && shown.address === NEW1 && shown.ticker === 'NVDA' && shown.first_seen_at === full.first_seen_at, JSON.stringify(shown))
  check('...the hidden list names the deployer, its count and the buyer fields', ['deployer', 'same_deployer_impostors', 'buyers', 'buys', 'usd_spent', 'likely_real_buyers', 'likely_real_usd', 'left_out', 'first_buy_at', 'last_buy_at', 'buys_complete', 'pools'].every((k) => HIDDEN_ITEM_FIELDS.includes(k)))
  const list = [lookalike(NEW1, 1), lookalike(OLD1, 20), lookalike(NEW2, 10)]
  const pub = publicWindow(list, { now: NOW })
  check('publicWindow: only the window, every item stripped', pub.map((i) => i.address).join() === [NEW1, NEW2].join() && pub.every((i) => !('deployer' in i)))
  const sub = publicWindow([...list, lookalike(OLD2, 60)], { now: NOW, subscriber: true })
  check('...a subscriber gets the last 30 days as they are, never older', SUBSCRIBER_WINDOW_DAYS === 30 && sub.length === 3 && sub.some((i) => i.address === OLD1 && i.deployer === DEPLOYER) && !sub.some((i) => i.address === OLD2))
  const t = tallyOf(list)
  check('the tally counts every look-alike and names no address', t.length === 3 && !JSON.stringify(t).includes(NEW1.slice(2)), JSON.stringify(t))
  check('the sentence names the price, the contact and the free check', /\$50 a month/.test(SUBSCRIBERS_ONLY) && SUBSCRIBERS_ONLY.includes(SUBSCRIPTION_CONTACT) && /\/verify/.test(SUBSCRIBERS_ONLY))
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
  fs.writeFileSync(path.join(dir('base'), 'impostors.json'), JSON.stringify({ generated_at: daysAgo(0.01), chain: 'base', counts: { registry_symbol: 4 }, listed: 4, items: [lookalike(NEW1, 2), lookalike(NEW2, 10), lookalike(OLD1, 20), lookalike(OLD2, 60)] }))
  const rh = (address, d) => ({ address, symbol: 'NVDA', name: 'NVIDIA Robinhood Token', kind: 'issuer_name_suffix', ticker: 'NVDA', registry_symbol: 'NVDA', registry_address: RH_REAL, first_seen_at: daysAgo(d), deployer: DEPLOYER })
  fs.writeFileSync(path.join(dir('robinhood'), 'impostors.json'), JSON.stringify({ generated_at: daysAgo(0.01), chain: 'robinhood', counts: { issuer_name_suffix: 2 }, listed: 2, items: [rh(RH_NEW, 3), rh(RH_OLD, 30)] }))
  const bought = (n) => ({ buyers: n, buys: n, usd_spent: 10 * n, unpriced_buys: 0, likely_real_buyers: n, likely_real_buys: n, likely_real_usd: 10 * n, left_out: { creator: 0, bot: 0, round_trip: 0, wallet: BUYER }, first_buy_at: daysAgo(1), last_buy_at: daysAgo(1), pools: 1, complete: true })
  fs.writeFileSync(path.join(dir('base'), BUYERS_FILE), JSON.stringify({ generated_at: daysAgo(0.02), chain: 'base', as_of: daysAgo(0.02), ledger_bytes: 1, totals: { lookalikes_bought: 2, buyers: 9, buys: 9, usd_spent: 90, top_buyer: BUYER }, items: { [NEW1]: bought(6), [OLD1]: bought(3) } }))
  const fetchImpl = async (url) => {
    const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: REAL, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: daysAgo(0.1), total_supply: '5' }] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'NVDA', tokenName: 'NVIDIA Robinhood Token', isin: 'US67066G1040', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: RH_REAL }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const keysDir = path.join(tmp, 'keys')
  const issued = newKey({ name: 'Subscriber', now: NOW })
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
    check('/api/impostors: only the last 14 days, newest first', b.items.map((i) => i.address).join() === [NEW1, NEW2].join() && r.items.map((i) => i.address).join() === RH_NEW, JSON.stringify(b.items.map((i) => i.address)))
    check('...no item carries a hidden field', hiddenIn([...b.items, ...r.items]).length === 0, hiddenIn([...b.items, ...r.items]).join())
    check('...the counts are of the whole list, and it says where the rest is', b.window_days === 14 && b.in_window === 2 && b.listed === 4 && b.new_last_7_days === 1 && b.older === SUBSCRIBERS_ONLY && b.bought && b.bought.buyers === 9, JSON.stringify({ ...b, items: undefined }).slice(0, 300))

    const report = await (await get('/impostors')).text()
    texts.push(report)
    check('/impostors: the table names the window\'s look-alikes and no older one', report.includes(`t-${NEW1}`) && report.includes(`t-${RH_NEW}`) && namesOld(report).length === 0, namesOld(report).join())
    check('...no "Same deployer" or "Bought by" column, and "Show all" is the subscription', !/Same deployer|Bought by/.test(report) && /href="#subscription"[^>]*>Show all/.test(report) && report.includes(`mailto:${SUBSCRIPTION_CONTACT}`))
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
    check('/denylist.json: the window only, the whole count beside it, cached for everyone', d.entries.map((e) => e.address).sort().join() === [NEW1, NEW2, RH_NEW].sort().join() && d.window_days === 14 && d.sources.base.listed === 4 && d.history.includes(SUBSCRIBERS_ONLY) && dl.headers.get('cache-control') === 'public, max-age=60', JSON.stringify({ e: d.entries.map((e) => e.address.slice(0, 6)), w: d.window_days, s: d.sources, o: d.older === SUBSCRIBERS_ONLY, cc: dl.headers.get('cache-control') }))
    const kd = await get('/denylist.json', { 'x-pos-key': issued.key })
    const k = await kd.json()
    check('...with a partner key: the subscription\'s 30 days, never older, never cached by anyone', k.entries.map((e) => e.address).sort().join() === [NEW1, NEW2, OLD1, RH_NEW, RH_OLD].sort().join() && k.window_days === 30 && !k.history.includes(SUBSCRIBERS_ONLY) && kd.headers.get('cache-control') === 'private, no-store' && /x-pos-key/i.test(kd.headers.get('vary') || ''), `${k.entries.length} ${kd.headers.get('cache-control')} ${kd.headers.get('vary')} ${'window_days' in k}`)
    const bad = await get('/denylist.json', { 'x-pos-key': 'pos_pk_00000000_' + 'A'.repeat(43) })
    check('...a key that is not one: its 401, no list', bad.status === 401 && !('entries' in await bad.json()))

    const tokenPage = await (await get('/token/NVDA')).text()
    texts.push(tokenPage)
    check('/token/NVDA: its look-alikes from the window only', tokenPage.includes(NEW1.slice(2)) && namesOld(tokenPage).length === 0, namesOld(tokenPage).join())

    const found = await (await fetch(`${base}/api/find?q=NVDAc`)).json()
    texts.push(JSON.stringify(found))
    const im = found.impostor_matches || []
    check('/api/find: look-alikes from the window only', im.some((i) => i.address === NEW1) && !im.some((i) => OLDS.includes(i.address)), JSON.stringify(im))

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
    check('...its page still warns, and is not indexed; a recent one\'s is', /<meta name="robots" content="noindex/.test(oldPage) && !/<meta name="robots" content="noindex/.test(newPage) && /is not the issuer's NVDAc/.test(oldPage))

    texts.push(await (await get('/llms.txt')).text())
    const leaked = [DEPLOYER, BUYER].filter((a) => texts.some((t) => t.toLowerCase().includes(a.slice(2))))
    check('no deployer or buyer address leaves the server on any of these routes', leaked.length === 0, leaked.join())
    check('no same-deployer count on any of them', texts.every((t) => !/same_deployer/.test(t)))
  } finally {
    await app.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
