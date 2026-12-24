// apps/stocks-product.test.mjs: "Product, per week" on /stats (owner, 08.12): the app label and verdict class the
// counter writes, the embed row, a day's product numbers, the weeks, the paying wallets read from Transfer logs, and
// the block. Every number here is synthetic.
//
// Run: node apps/stocks-product.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAnalytics, appLabel, verdictClassOf, verdictsOf, mcpVerdicts, refererHost, EMBED_HOSTS_PER_DAY } from './stocks-analytics.mjs'
import { productOfRows } from '../scripts/stocks/analytics-report.mjs'
import { productDays, weeksOf, productBlock, createPayers, ownWalletsOf, shortWallet, LOG_SPAN_MIN, RATE_LIMIT_TRIES, RATE_LIMIT_WAIT_MS, PAUSE_MAX_MS } from './stocks-product.mjs'
import { statsPage } from './stocks-stats.mjs'
import { USDC_BASE, TRANSFER_TOPIC, FIRST_PARTY_PAYERS, OUR_PAYERS } from './base-rpc.mjs'
// productBlock gives the parts /stats places (owner's spec, 23.12): four tiles for the top row, the week card and the AI
// card for the Product tab. The checks read them as one string, in that order.
/** @param {any} o */
const pb = (o) => { const b = productBlock(o); return b.tiles.join('') + b.weekCard + b.aiCard }

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

console.log('which app called')
check('an MCP client name is the app, lowercased',
  appLabel({ name: 'Claude-Code', ua: 'node' }) === 'claude-code')
check('without a name, the first word of the user agent: the program, not its version',
  appLabel({ ua: 'python-requests/2.31.0' }) === 'python-requests' && appLabel({ ua: 'curl/8.4.0' }) === 'curl' && appLabel({ ua: 'Go-http-client/1.1' }) === 'go-http-client')
check('the clients we ship keep their names',
  appLabel({ ua: 'proofofstock-guard/0.5.0 (+https://x)' }) === 'guard')
check('a browser and a crawler are no app, whatever name they send',
  appLabel({ ua: 'Mozilla/5.0 (X11) Firefox/130' }) === null && appLabel({ ua: 'Mozilla/5.0 (compatible; Googlebot/2.1)' }) === null && appLabel({ name: 'x', ua: 'SomeCrawler/1.0' }) === null)
check('a word that is not plain is "other", so nothing longer a caller wrote is kept',
  appLabel({ ua: '<script>alert(1)</script>' }) === 'other' && appLabel({ name: 'a'.repeat(80) }) === 'other' && appLabel({ ua: '' }) === '(no user agent)')

console.log('what an answer said')
check('check_before_buy: ALLOW ok, UNKNOWN unknown',
  verdictClassOf({ decision: 'allow' }) === 'ok' && verdictClassOf({ decision: 'unknown' }) === 'unknown')
check('...DENY by its failed rule, the most specific first, else deny',
  verdictClassOf({ decision: 'deny', rules: [{ rule: 'max_premium', ok: false }, { rule: 'not_lookalike', ok: false }] }) === 'impostor' &&
  verdictClassOf({ decision: 'deny', rules: [{ rule: 'max_premium', ok: false }] }) === 'premium' &&
  verdictClassOf({ decision: 'deny', rules: [{ rule: 'max_reference_age', ok: false }, { rule: 'max_premium', ok: true }] }) === 'stale' &&
  verdictClassOf({ decision: 'deny', rules: [{ rule: 'trading_not_halted', ok: false }] }) === 'held' &&
  verdictClassOf({ decision: 'deny', rules: [{ rule: 'issuer_listed', ok: false }] }) === 'deny')
check('verify and passport: impostor, not listed, held, stale list, no verdict',
  verdictClassOf({ listed: false, impostor: { kinds: ['symbol'] } }) === 'impostor' && verdictClassOf({ in_registry: false, resembles: { symbol: 'NVDAc' } }) === 'impostor' &&
  verdictClassOf({ listed: false, impostor: null }) === 'deny' && verdictClassOf({ error: 'no verdict', held_since: '2026-12-01' }) === 'held' &&
  verdictClassOf({ listed: true, list_proof: { stale: true } }) === 'stale' && verdictClassOf({ error: 'registry unavailable' }) === 'unknown' &&
  verdictClassOf({ listed: true, impostor: null, list_proof: { stale: false } }) === 'ok')
check('simulate_buy: a refusal by its reason, a premium over the limit',
  verdictClassOf({ outcome: 'refused', verdict: { reason: 'paused' } }) === 'held' && verdictClassOf({ outcome: 'refused', verdict: { reason: 'not_listed' } }) === 'deny' &&
  verdictClassOf({ outcome: 'quoted', premium_check: { within: false } }) === 'premium' && verdictClassOf({ outcome: 'quoted', premium_check: { within: true } }) === 'ok')
check('a batch counts each of its answers',
  JSON.stringify(verdictsOf({ results: [{ listed: true }, { listed: false }, { listed: false, impostor: {} }] })) === JSON.stringify({ ok: 1, deny: 1, impostor: 1 }))
check('an MCP tool error is unknown; a protocol error is no answer at all',
  JSON.stringify(mcpVerdicts({ result: { isError: true } })) === '{"unknown":1}' && mcpVerdicts({ error: { code: -32602 } }) === null &&
  JSON.stringify(mcpVerdicts({ result: { structuredContent: { decision: 'allow' } } })) === '{"ok":1}')

console.log('the rows the counter writes')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-product-'))
  let t = Date.parse('2026-12-01T10:00:00Z')
  const a = createAnalytics({ dir, now: () => t, log: () => {}, interfaces: () => ({}) })
  const IP = '198.51.100.20', UA = { 'user-agent': 'node' }
  const IP2 = '198.51.100.21', IP3 = '198.51.100.22'
  // A name only one caller sends would tie its days together: it is "other" until a second pseudonym sends it.
  a.mcp(IP3, UA, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'Lone-Tool' } } }), [])
  a.mcp(IP3, UA, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verify_stock_tokens' } }), ['verify_stock_tokens'], { result: { structuredContent: { listed: true } } })
  a.mcp(IP2, UA, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'Acme-Agent' } } }), [])
  a.mcp(IP, UA, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'Acme-Agent' } } }), [])
  a.mcp(IP, UA, JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_stock_passport' } }), ['get_stock_passport'], { result: { structuredContent: { in_registry: false, resembles: { symbol: 'X' } } } })
  a.api('203.0.113.30', { 'user-agent': 'rarelib/1.0' }, 'find', 1)
  a.api('203.0.113.31', { 'user-agent': 'Cursor/1.0' }, 'find', 1)
  a.mcp(IP, UA, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verify_stock_tokens' } }), ['verify_stock_tokens'], { result: { structuredContent: { results: [{ listed: true }, { listed: false, impostor: { kinds: ['symbol'] } }] } } })
  a.mcp(IP, UA, JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'data_freshness' } }), ['data_freshness'], { result: { structuredContent: { error: 'x' } } })
  a.api('203.0.113.5', { 'user-agent': 'python-requests/2.31' }, 'verify', 1, { deny: 1, bogus: 4, ok: -2 })
  a.api('203.0.113.6', { 'user-agent': 'python-requests/2.31', referer: 'https://x.example/p' }, 'find', 1)
  a.embed('203.0.113.7', { referer: 'https://Blog.Example.org/post/42?utm=1', 'user-agent': 'Mozilla/5.0' }, 'badge')
  a.embed('203.0.113.8', { referer: 'https://blog.example.org/other', 'user-agent': 'Mozilla/5.0' }, 'badge')
  a.embed('203.0.113.9', { referer: 'https://proofofstock.com/', 'user-agent': 'Mozilla/5.0' }, 'badge')
  a.embed('203.0.113.9', { 'user-agent': 'Mozilla/5.0' }, 'badge')
  a.embed('127.0.0.1', { referer: 'https://ours.example/' }, 'badge')
  a.embed('203.0.113.9', { referer: 'https://x.example/' }, 'not-an-image')
  const file = path.join(dir, 'hits-2026-12-01.jsonl')
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const call = rows.filter((r) => r.kind === 'mcp' && r.tool === 'verify_stock_tokens').pop()
  check('a tool call carries the name its client sent in initialize, as the app, once two pseudonyms sent it', call && call.app === 'acme-agent', JSON.stringify(call))
  check('a name only one pseudonym sent that day is written as "other", from its initialize to its calls', rows.filter((r) => r.visitor && rows.some((x) => x.visitor === r.visitor && x.client === 'Lone-Tool')).every((r) => r.app === 'other') && !/lone-tool/.test(JSON.stringify(rows.map((r) => r.app))), JSON.stringify(rows.filter((r) => r.client === 'Lone-Tool' || r.tool === 'verify_stock_tokens').map((r) => r.app)))
  check('...a user agent word one caller sends too; a known client is written from its first call', rows.find((r) => r.kind === 'api' && r.ua_class && r.app === 'other') && rows.some((r) => r.kind === 'api' && r.app === 'cursor'))
  check('the passport under its new name counts its answer too', JSON.stringify(rows.find((r) => r.tool === 'get_stock_passport')?.verdicts) === '{"impostor":1}')
  check('...and the classes of its answers, a batch counted per answer', call && JSON.stringify(call.verdicts) === '{"ok":1,"impostor":1}')
  check('a tool that decides nothing about a token writes no verdicts', rows.some((r) => r.tool === 'data_freshness' && r.verdicts === undefined))
  const api = rows.find((r) => r.kind === 'api' && r.route === 'verify')
  check('an api row carries the user agent\'s word as the app, and known classes only, as whole counts', api && api.app === 'python-requests' && JSON.stringify(api.verdicts) === '{"deny":1}', JSON.stringify(api))
  const embeds = rows.filter((r) => r.kind === 'embed')
  check('an embed is the host of the page alone: no path, no query, lowercased, once per host and day', embeds.length === 1 && embeds[0].host === 'blog.example.org' && embeds[0].what === 'badge', JSON.stringify(embeds))
  check('...and nothing else of the request: no pseudonym, no country, no user agent', embeds[0] && Object.keys(embeds[0]).sort().join() === 'at,host,kind,what')
  const text = fs.readFileSync(file, 'utf8')
  check('no row holds an address or a page path', !/198\.51\.100|203\.0\.113|127\.0\.0|\/post\/42|utm/.test(text))
  t = Date.parse('2026-12-02T09:00:00Z')
  a.embed('203.0.113.7', { referer: 'https://blog.example.org/' }, 'badge')
  a.mcp(IP, UA, JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'verify_stock_tokens' } }), ['verify_stock_tokens'], { result: { structuredContent: { listed: true } } })
  const next = fs.readFileSync(path.join(dir, 'hits-2026-12-02.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  check('the next day the host is written again: a day of its own', next.filter((r) => r.kind === 'embed').length === 1)
  check('...and yesterday\'s client name is forgotten with the day\'s key: the call falls back to its user agent', next.find((r) => r.kind === 'mcp')?.app === 'node' && a.held.names === 0 && a.held.embeds === 1 && a.held.apps === 0, JSON.stringify(a.held))
  check('the referer is read for its host only', refererHost('https://a.b.example:8443/x?y') === 'a.b.example' && refererHost('javascript:alert(1)') === null && refererHost('') === null)
  check('a page at a bare address is no site: its address is never written', refererHost('http://203.0.113.5/page') === null && refererHost('http://[2001:db8::1]/x') === null && refererHost('http://3405803781/') === null)
  // The cap: a page that rotates hosts cannot grow a day without end.
  const b = createAnalytics({ dir, now: () => Date.parse('2026-12-03T00:00:00Z'), log: () => {}, interfaces: () => ({}) })
  for (let i = 0; i < EMBED_HOSTS_PER_DAY + 5; i++) b.embed('203.0.113.7', { referer: `https://h${i}.example/` }, 'badge')
  const capped = fs.readFileSync(path.join(dir, 'hits-2026-12-03.jsonl'), 'utf8').trim().split('\n').length
  check('at most EMBED_HOSTS_PER_DAY embed rows a day', capped === EMBED_HOSTS_PER_DAY, String(capped))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a day\'s product numbers')
{
  const p = productOfRows([
    { kind: 'mcp', method: 'initialize', app: 'acme' },
    { kind: 'mcp', method: 'tools/call', tool: 'verify_stock_tokens', app: 'acme', verdicts: { ok: 2, impostor: 1 } },
    { kind: 'mcp', method: 'tools/call', tool: 'verify_stock_tokens', app: 'acme', net: 'AS64500 Example', verdicts: { deny: 1 } },
    { kind: 'mcp', method: 'tools/call', tool: 'verify_stock_tokens', app: 'smithery-probe', verdicts: { ok: 9 } },
    { kind: 'mcp', method: 'tools/call', tool: 'verify_stock_tokens', app: null, verdicts: { ok: 9 } },
    { kind: 'api', route: 'verify', app: 'curl', verdicts: { stale: 1 } },
    { kind: 'embed', what: 'badge', host: 'a.example' },
    { kind: 'embed', what: 'agent-test-badge', host: 'a.example' },
    { kind: 'embed', what: 'badge', host: 'b.example' },
  ])
  const apps = Object.fromEntries(p.apps)
  check('an app is its label, and one name on another network is another app', apps.acme === 1 && apps['acme · AS64500 Example'] === 1 && apps.curl === 1)
  check('discovery alone, a checker by name and a row with no app are not calls', Object.keys(apps).length === 3 && apps.acme === 1 && !apps['smithery-probe'])
  check('...and their answers are not counted either', JSON.stringify(p.verdicts) === JSON.stringify({ ok: 2, impostor: 1, deny: 1, stale: 1 }))
  check('a host counts once a day, whatever it embeds', JSON.stringify(p.embeds) === JSON.stringify([['a.example', 1], ['b.example', 1]]))
}

console.log('the weeks')
// Today 2026-12-17: the newest week is 12-10..12-16, the one before 12-03..12-09.
const TODAY = '2026-12-17'
const prod = (apps, verdicts = {}, embeds = []) => ({ apps, verdicts, embeds })
const days = []
for (let i = 55; i >= -1; i--) days.push({ day: new Date(Date.parse(TODAY) - i * 864e5).toISOString().slice(0, 10), product: null })
const at = (d) => days.find((x) => x.day === d)
at('2026-12-04').product = prod([['acme', 3]], { ok: 8, deny: 2 }, [['a.example', 1]])
at('2026-12-10').product = prod([['acme', 5], ['curl', 1]], { ok: 6, impostor: 2, premium: 1 }, [['a.example', 1], ['b.example', 1]])
at('2026-12-16').product = prod([['beta', 2], ['acme', 1]], { ok: 0, impostor: 1 }, [['a.example', 1]])
at('2026-12-17').product = prod([['today-only', 50]], { impostor: 50 }, [['t.example', 1]])
const P = (d, from, value) => ({ at: Date.parse(d + 'T12:00:00Z'), from, value })
const W1 = '0x' + '1'.repeat(40), W2 = '0x' + 'ab'.repeat(20)
const payments = [P('2026-12-05', W1, 0.01), P('2026-12-11', W1, 0.01), P('2026-12-12', W2, 0.01), P('2026-12-13', W2, 0.02), P('2026-12-17', W1, 5)]
const weeks = weeksOf(days, { today: TODAY, payments })
const cur = weeks[weeks.length - 1], prev = weeks[weeks.length - 2]
check('eight weeks, oldest first, the newest ending yesterday', weeks.length === 8 && cur.first === '2026-12-10' && cur.last === '2026-12-16' && prev.first === '2026-12-03' && weeks[0].first === '2026-10-22', `${cur.first} ${cur.last} ${weeks[0].first}`)
check('today is in no week: a part of a day is not compared with whole ones', !cur.top_apps.some(([k]) => k === 'today-only') && cur.hosts === 2 && cur.payments === 3)
check('calling apps: distinct across the week\'s days, with their calls', cur.apps === 3 && cur.calls === 9 && cur.top_apps[0][0] === 'acme' && cur.top_apps[0][1] === 6 && prev.apps === 1)
check('warning share: answers that are not ok, over all, with the classes', cur.answers === 10 && cur.warnings === 4 && Math.abs(cur.warning_share - 0.4) < 1e-9 && JSON.stringify(cur.by_class) === JSON.stringify([['impostor', 3], ['premium', 1]]) && Math.abs(prev.warning_share - 0.2) < 1e-9)
check('embedding sites: distinct hosts in the week', cur.hosts === 2 && prev.hosts === 1 && cur.top_hosts[0][0] === 'a.example' && cur.top_hosts[0][1] === 2)
check('paying wallets: distinct payers and payments in the week', cur.payers === 2 && cur.payments === 3 && Math.abs(cur.usdc - 0.04) < 1e-9 && prev.payers === 1 && cur.top_payers[0].wallet === W2)
check('a week with no file says so rather than zero', weeks[0].days_with_data === 0 && cur.days_with_data === 2)
{
  const AUTOPAY = '0x' + 'fe'.repeat(20)
  const fp = [{ ...P('2026-12-14', AUTOPAY, 0.01), label: 'Bazaar autopay' }, { ...P('2026-12-15', AUTOPAY, 0.01), label: 'Bazaar autopay' }, { ...P('2026-12-04', AUTOPAY, 0.01), label: 'Bazaar autopay' }]
  const fw = weeksOf(days, { today: TODAY, payments, firstParty: fp })
  const fc = fw[fw.length - 1]
  check('first-party payments are counted apart, never into external payers', fc.payers === 2 && fc.payments === 3 && fc.fp_payers === 1 && fc.fp_payments === 2 && Math.abs(fc.fp_usdc - 0.02) < 1e-9 && !fc.top_payers.some((r) => r.wallet === AUTOPAY))
  check('a first-party payer keeps its label', fc.fp_top[0].label === 'Bazaar autopay' && fc.fp_top[0].wallet === AUTOPAY && fw[fw.length - 2].fp_payments === 1)
  const fh = pb({ weeks: fw, payers: { configured: true, read_at: 1, payments, first_party: fp, ours_left_out: 3, own_wallets: 3 } })
  const payTile = (h) => (h.match(/<span class="sx-kl">External payers <span class="sx-kt">· week<\/span><\/span><b class="sx-kn">([^<]*)<\/b>/) || [])[1]
  const extPart = fh.slice(fh.indexOf('aria-label="External payers, this week"'), fh.indexOf('First-party, ours, not counted above'))
  check('the block shows first-party payers apart, labelled, and says they are not counted', fh.includes('2 first-party apart') && fh.includes('First-party, ours, not counted above') && fh.includes(`Bazaar autopay · ${shortWallet(AUTOPAY)}`))
  check('the external tile and list hold no first-party payer', payTile(fh) === '2' && extPart.length > 0 && extPart.includes(shortWallet(W2)) && !extPart.includes(shortWallet(AUTOPAY)), `${payTile(fh)} ${extPart.length}`)
  check('first-party not read: the list is absent, not "none"', !pb({ weeks: weeksOf(days, { today: TODAY, payments, firstParty: null }), payers: { configured: true, read_at: 1, payments, ours_left_out: 0, own_wallets: 1 } }).includes('First-party, ours'))
  check('no first-party payment says so', pb({ weeks: weeksOf(days, { today: TODAY, payments, firstParty: [] }), payers: { configured: true, read_at: 1, payments, ours_left_out: 0, own_wallets: 1 } }).includes('no first-party payment this week'))
}
check('without a chain read, payments are unknown, not none', weeksOf(days, { today: TODAY, payments: null }).every((w) => w.payers === null))

console.log('the block')
{
  const html = pb({ weeks, payers: { configured: true, read_at: 1, payments, ours_left_out: 2, own_wallets: 1 } })
  check('four tiles: calling apps, warning share, embedding sites, external payers', ['Calling apps', 'Warning share', 'Embedding sites', 'External payers'].every((w) => html.includes(`<span class="sx-kl">${w} <span class="sx-kt">· week</span></span>`)))
  check('each number with its trend against the week before', /<b class="sx-kn">3<\/b>/.test(html) && html.includes('▲ +2 vs the week before') && html.includes('<b class="sx-kn">40%</b>') && html.includes('▲ +20 pt vs the week before'), html.match(/px-tr[^<]*/g)?.join(' | '))
  check('...and an eight-week line beside each of the four (the AI tiles wait for weeks with labels)', (html.match(/<svg class="px-spark"/g) || []).length === 4 && !html.includes('AI referrals'))
  check('the warning tile says the counts, and the classes are listed', html.includes('4 of 10 answers') && html.includes('impostor') && html.includes('premium over limit'))
  check('embeds say they count hosts, not views, because of the CDN\'s cache', /hosts, not views/.test(html) && /caches it 4 h/.test(html))
  check('wallets shortened, never whole', html.includes(shortWallet(W2)) && !html.includes(W2) && !html.includes(W1))
  check('our own wallets are said to be kept apart', html.includes('1 wallet of ours kept apart (2 transfers in all)'))
  // Every row the week kept, in a list that scrolls in its own box, its row count in the heading (owner's spec, 23.12).
  check('top apps: every row, counted in the heading, in a list box', (() => { const many = weeksOf([{ day: '2026-12-16', product: prod(Array.from({ length: 14 }, (_, i) => [`app${i}`, 14 - i])) }], { today: TODAY }); const h = pb({ weeks: many }); return h.includes('app13') && h.includes('<p class="sx-lh">14 apps</p><div class="sx-list" tabindex="0"') && !/\+\d+ more/.test(h) })())
  const evil = weeksOf([{ day: '2026-12-16', product: prod([['<img src=x onerror=alert(1)>', 1]], {}, [['"><b>', 1]]) }], { today: TODAY })
  const eh = pb({ weeks: evil })
  check('every label from outside is escaped', !eh.includes('<img src=x') && !eh.includes('"><b>') && eh.includes('&lt;img'))
  check('a week before with no file gets no arrow, rather than growth from nothing', eh.includes('no week before') && !eh.includes('▲'))
  check('no payee: the tile says so rather than zero', pb({ weeks, payers: { configured: false } }).includes('passes are not sold on this server'))
  check('a chain not read yet says it is reading, and one that failed says why', pb({ weeks, payers: { configured: true, read_at: null, error: null } }).includes('reading the chain') && pb({ weeks, payers: { configured: true, read_at: null, error: 'eth_getLogs: the node answered 503' } }).includes('chain not read: eth_getLogs: the node answered 503'))
  const page = statsPage({ days: [], runs: {}, exam: null, now: Date.parse('2026-12-17T08:00:00Z'), version: '0', assets: { css: 'a', docsCss: 'b' }, product: productBlock({ weeks, payers: { configured: true, read_at: 1, payments, ours_left_out: 2, own_wallets: 1 } }) })
  const tiles = page.slice(page.indexOf('<div class="sx-kpis">'), page.indexOf('<nav class="sx-tabs"'))
  check('/stats: the four weekly tiles sit in the top row, after the two day tiles', ['People', 'Agents with calls', 'Calling apps', 'Warning share', 'Embedding sites', 'External payers'].every((w, i, a) => tiles.indexOf(`<span class="sx-kl">${w} `) >= 0 && (!i || tiles.indexOf(`<span class="sx-kl">${w} `) > tiles.indexOf(`<span class="sx-kl">${a[i - 1]} `))))
  check('...and the weekly lists are one card on Overview and the Product tab', /<div class="sx-blk w-third t-overview t-product"><section class="sx-card sx-views px" aria-label="Product, per week">/.test(page))
}

console.log('paying wallets, from the chain')
{
  const PAYTO = '0x' + 'd6'.repeat(20), OURS = '0x' + '99'.repeat(20), OURS2 = '0x' + '98'.repeat(20)
  const topic = (a) => '0x' + a.slice(2).padStart(64, '0')
  const HEAD = 1_000_000, HEAD_TS = Date.parse('2026-12-17T00:00:00Z') / 1000
  const logs = [
    { bn: HEAD - 43200, from: W1, value: 10000n }, // a day before the head
    { bn: HEAD - 43200 * 3, from: W2, value: 20000n },
    { bn: HEAD - 100, from: OURS, value: 10000n },
    { bn: HEAD - 110, from: OURS2, value: 10000n }, // ours, with no label
    { bn: HEAD - 120, from: OURS, value: 1n }, // our own dust: in neither list
    { bn: HEAD - 200, from: '0x' + '55'.repeat(20), value: 1n }, // dust: a millionth of a dollar
    { bn: HEAD - 10, from: W1, value: 10000n, to: '0x' + '77'.repeat(20) }, // to someone else: not ours
  ]
  const asked = []
  let refuseWide = true
  const call = async (method, params) => {
    if (method === 'eth_blockNumber') return '0x' + HEAD.toString(16)
    if (method === 'eth_getBlockByNumber') return { timestamp: '0x' + HEAD_TS.toString(16) }
    if (method === 'eth_getLogs') {
      const q = params[0], from = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16)
      asked.push([from, to, q])
      if (refuseWide && to - from + 1 > 5000) throw new Error('eth_getLogs: block range too large')
      return logs.filter((l) => l.bn >= from && l.bn <= to).map((l, i) => ({ blockNumber: '0x' + l.bn.toString(16), transactionHash: '0x' + String(l.bn).padStart(64, '0'), logIndex: '0x' + i.toString(16), data: '0x' + l.value.toString(16), topics: [TRANSFER_TOPIC, topic(l.from), topic(l.to || PAYTO)] }))
    }
    throw new Error('unexpected ' + method)
  }
  const p = createPayers({ call, payTo: PAYTO, minUsdc: 0.01, ownWallets: [OURS.toUpperCase().replace('0X', '0x'), OURS2], labels: { [OURS.toUpperCase().replace('0X', '0x')]: 'Checked Buyer' }, now: () => HEAD_TS * 1000, pauseMs: 0, lookbackDays: 7, span: 20000 })
  let refreshErr = null
  try { await p.refresh() } catch (e) { refreshErr = e }
  const s = p.snapshot()
  check('the logs asked for: USDC on Base, Transfer, to our payee', asked.length > 0 && asked.every(([, , q]) => q.address === USDC_BASE && q.topics[0] === TRANSFER_TOPIC && q.topics[1] === null && q.topics[2] === topic(PAYTO)))
  check('a node that refuses the range gets a narrower one, and nothing is skipped', !refreshErr && asked.some(([f, t]) => t - f + 1 === 20000) && asked.filter(([f, t]) => t - f + 1 <= 5000).length > 0 && (() => { const ok = asked.filter(([f, t]) => t - f + 1 <= 5000).sort((a, b) => a[0] - b[0]); return ok.every((x, i) => i === 0 || x[0] === ok[i - 1][1] + 1) && ok[ok.length - 1][1] === HEAD })())
  check('a payment is the sender, its USDC, and its time counted back from the head at two seconds a block', s.payments.length === 2 && s.payments[1].from === W1 && s.payments[1].value === 0.01 && s.payments[1].at === (HEAD_TS - 86400) * 1000 && s.payments[0].from === W2)
  check('a transfer under the pass price is no payment, and is counted apart', s.below_price === 1 && !s.payments.some((x) => x.from === '0x' + '55'.repeat(20)))
  check('our own wallets are left out and counted', s.ours_left_out === 3 && s.own_wallets === 2 && !s.payments.some((x) => x.from === OURS || x.from === OURS2))
  const fpOf = (w) => s.first_party.find((x) => x.from === w)
  check('our own payments are kept apart as first-party, with their label', s.first_party.length === 2 && fpOf(OURS)?.label === 'Checked Buyer' && fpOf(OURS)?.value === 0.01 && !s.first_party.some((x) => !(x.from === OURS || x.from === OURS2)), JSON.stringify(s.first_party))
  check('a wallet of ours with no label is shown as "ours"', fpOf(OURS2)?.label === 'ours')
  check('our own dust is no first-party payment either, and is counted apart', s.first_party.every((x) => x.value >= 0.01) && s.ours_below_price === 1)
  check('...and the note says so', pb({ weeks, payers: s }).includes('3 transfers in all, 1 of them under the pass price'))
  check('the first-party wallets in the code: lowercase addresses, each labelled, exactly the test wallet, the autopay and Checked Buyer', FIRST_PARTY_PAYERS.every((x) => /^0x[0-9a-f]{40}$/.test(x.wallet) && x.label && x.does) && OUR_PAYERS.length === FIRST_PARTY_PAYERS.length && JSON.stringify([...OUR_PAYERS].sort()) === JSON.stringify(['0x376a832d9827b157c9e7502e11af1e45c8224a88', '0x37ae2d86d16c47c081d95e80405b3d890aa176a2', '0xfe0e21f7e76621daf2715d066e923f0b5d9a80a3']))
  check('a transfer to another address in the answer is not a payment to us', !s.payments.some((x) => x.at > (HEAD_TS - 100) * 1000))
  refuseWide = false
  asked.length = 0
  await p.refresh()
  check('the next read starts after the last block read', asked.length === 0 && p.snapshot().payments.length === 2, JSON.stringify(asked.map(([f, t]) => [f, t])))
  check('no payee, no read: nothing is asked of any node', createPayers({ call: async () => { throw new Error('asked') }, payTo: '' }).snapshot().configured === false)
  check('our wallets from configuration: addresses only, comments and junk dropped', JSON.stringify(ownWalletsOf(`# ours\n${W1.toUpperCase().replace('0X', '0x')}, nope\n${W2} # second`)) === JSON.stringify([W1, W2]))
  check('the narrowest range has a floor', LOG_SPAN_MIN > 0)
  const failing = createPayers({ call: async () => { throw new Error('node down') }, payTo: PAYTO, pauseMs: 0, log: () => {} })
  failing.snapshot()
  await new Promise((r) => setTimeout(r, 20))
  check('a node that fails is said, and no payment is made up', failing.snapshot().error === 'node down' && failing.snapshot().payments.length === 0 && failing.snapshot().read_at === null)

  // A node that says 429 (09.12): waited for, the wait doubling, never read as a range too wide; the scan slows down.
  const slept = [], calls = []
  let busy = 2
  const limited = async (method, params) => {
    calls.push(method)
    if (method === 'eth_getLogs' && busy > 0) { busy--; throw Object.assign(new Error('eth_getLogs: the node answered 429'), { status: 429 }) }
    return call(method, params)
  }
  const rl = createPayers({ call: limited, payTo: PAYTO, minUsdc: 0.01, ownWallets: [OURS, OURS2], now: () => HEAD_TS * 1000, pauseMs: 100, lookbackDays: 7, span: 20000, sleep: async (ms) => { slept.push(ms) } })
  let rlErr = null
  try { await rl.refresh() } catch (e) { rlErr = e }
  const logCalls = asked.filter(([f, t]) => t - f + 1 === 20000)
  check('a 429 is asked again after a wait that doubles, and the scan reads through', !rlErr && rl.snapshot().payments.length === 2 && slept.includes(RATE_LIMIT_WAIT_MS) && slept.includes(RATE_LIMIT_WAIT_MS * 2), JSON.stringify(slept))
  check('...never taken for a range too wide: the span is kept', logCalls.length > 0 && !asked.some(([f, t]) => t - f + 1 < 20000 && t !== HEAD), JSON.stringify(asked.slice(-3).map(([f, t]) => t - f + 1)))
  check('...and the pause between the calls of the scan doubles after it, never past PAUSE_MAX_MS', slept.filter((x) => x !== RATE_LIMIT_WAIT_MS && x !== RATE_LIMIT_WAIT_MS * 2).some((x) => x > 100) && Math.max(...slept.filter((x) => x < RATE_LIMIT_WAIT_MS)) <= PAUSE_MAX_MS, JSON.stringify(slept))
  // A node that keeps saying 429: given up after RATE_LIMIT_TRIES retries, said, and nothing made up.
  let tries = 0
  const stuck = createPayers({ call: async (m) => { if (m === 'eth_getLogs') { tries++; throw Object.assign(new Error('eth_getLogs: the node answered 429'), { status: 429 }) } return call(m, []) }, payTo: PAYTO, now: () => HEAD_TS * 1000, pauseMs: 0, lookbackDays: 7, span: 20000, sleep: async () => {} })
  let stuckErr = null
  try { await stuck.refresh() } catch (e) { stuckErr = e }
  // A 429 is known by its status, never by a number in the text: an error that only mentions 429 is not a rate limit.
  // A range refusal that happens to contain 429 is a range refusal: the next ask is narrower, never the same range again.
  const oddSpans = [], oddSlept = []
  const oddP = createPayers({ call: async (m, p) => { if (m === 'eth_getLogs') { const q = p[0]; oddSpans.push(parseInt(q.toBlock, 16) - parseInt(q.fromBlock, 16) + 1); if (oddSpans.length === 1) throw new Error('eth_getLogs: block range too large, 429 blocks max at this tier') } return call(m, p) }, payTo: PAYTO, now: () => HEAD_TS * 1000, pauseMs: 0, lookbackDays: 7, span: 20000, sleep: async (ms) => { oddSlept.push(ms) } })
  try { await oddP.refresh() } catch (_) {}
  check('a 429 is known by the status on the error, never by the number in a message: a range refusal narrows the range', oddSpans.length >= 2 && oddSpans[1] < oddSpans[0] && oddSlept.length === 0, JSON.stringify(oddSpans.slice(0, 3)))
  let jsonRl = 0
  const jr = createPayers({ call: async (m, p) => { if (m === 'eth_getLogs' && jsonRl++ === 0) throw new Error('eth_getLogs: Too Many Requests'); return call(m, p) }, payTo: PAYTO, now: () => HEAD_TS * 1000, pauseMs: 0, lookbackDays: 7, span: 20000, sleep: async () => {} })
  let jrErr = null
  try { await jr.refresh() } catch (e) { jrErr = e }
  check('...and a JSON-RPC error that says too many requests (no status) is waited for too', !jrErr && jsonRl >= 2, String(jrErr))
  check('a node that keeps saying 429: asked RATE_LIMIT_TRIES more times, then the read fails as it is', tries === RATE_LIMIT_TRIES + 1 && /429/.test(String(stuckErr && stuckErr.message)) && stuck.snapshot().payments.length === 0, `${tries} ${stuckErr}`)
}

console.log('the day files, read once')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-product-days-'))
  fs.writeFileSync(path.join(dir, 'hits-2026-12-16.jsonl'), JSON.stringify({ kind: 'api', route: 'verify', app: 'curl', verdicts: { ok: 1 } }) + '\n{torn\n')
  const cache = new Map()
  const d1 = productDays({ dir, days: 3, today: '2026-12-17', cache })
  check('a day with a file has its numbers, a torn line is skipped, a day without one is null', d1.length === 3 && d1[1].day === '2026-12-16' && d1[1].product.apps[0][0] === 'curl' && d1[0].product === null && d1[2].product === null)
  fs.appendFileSync(path.join(dir, 'hits-2026-12-16.jsonl'), JSON.stringify({ kind: 'api', route: 'verify', app: 'wget' }) + '\n')
  const d2 = productDays({ dir, days: 3, today: '2026-12-17', cache })
  check('a file that grew is read again', d2[1].product.apps.length === 2)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
