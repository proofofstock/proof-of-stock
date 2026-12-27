// apps/stocks-analytics.test.mjs: the visit counter: what a beacon may carry, what a row holds, the daily pseudonym,
// the off switch, the wiring in the site, and the report.
import fs from 'node:fs'
import vm from 'node:vm'
import os from 'node:os'
import path from 'node:path'
import { createAnalytics, parseHit, uaClass, ipBytes, parseIgnore, parseIgnoreEntry, ignoredAddress, selfEntries, DAY_CAP_BYTES, KEEP_DAYS, SALT_DIR, SALT_FILE, LOADS_PER_VISITOR_DAY, BEACON_PAGES, SLUG_MAX, pageLabel, BEACONS_PER_VISITOR_DAY, CALLERS_MAX } from './stocks-analytics.mjs'
import { CANARY_UA } from '../scripts/canary.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { GUIDES } from './stocks-guides.mjs'
import { ARTICLES, publishedArticles } from './stocks-articles.mjs'
import { summarise, report, isCheckerName } from '../scripts/stocks/analytics-report.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-analytics-'))
const CH = ['base', 'robinhood']
const A = '0x' + 'ab'.repeat(20)
const sp = (q) => new URLSearchParams(q)
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
// The counter's day files only: the server's own timings file (server-YYYY-MM-DD.json) sits in the same directory.
const rowsOf = (dir) => fs.readdirSync(dir).filter((f) => /^hits-.*\.jsonl$/.test(f)).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))

console.log('what a beacon may carry')
{
  check('a view of the terminal with a passport', JSON.stringify(parseHit(sp(`k=view&p=/&c=base&a=${A.toUpperCase()}&r=x.com`), CH)) === JSON.stringify({ event: 'view', page: '/', visible_s: null, chain: 'base', token: A, symbol: null, ref_host: 'x.com' }))
  check('a hide carries its seconds, capped at an hour', parseHit(sp('k=hide&p=/history&t=99999'), CH).visible_s === 3600 && parseHit(sp('k=hide&p=/history&t=-4'), CH).visible_s === 0)
  check('a docs page is a page', parseHit(sp('k=view&p=/docs/reference/tools.md'), CH)?.page === '/docs/reference/tools.md')
  check('an unknown event or page is refused', parseHit(sp('k=click&p=/'), CH) === null && parseHit(sp('k=view&p=/api/find'), CH) === null && parseHit(sp('k=view&p=/../etc'), CH) === null && parseHit(sp('k=view&p=https://evil'), CH) === null)
  check('a token without a known chain, or a malformed one, is dropped', parseHit(sp(`k=view&p=/&c=solana&a=${A}`), CH).token === null && parseHit(sp('k=view&p=/&c=base&a=0x12'), CH).token === null)
  check('an action of a known kind and value is taken', JSON.stringify(parseHit(sp('k=act&p=/&x=search&v=ticker:none'), CH)) === JSON.stringify({ event: 'act', page: '/', action: 'search', value: 'ticker:none' }))
  check('...every kind the beacon and the terminal send', ['chip=NVDA', 'command=pick', 'search=address:impostor', 'tab=all', 'copy=mcp-cc', 'copy=mcp-gpt-url', 'faq=q6', 'section=foot', 'out=gecko', 'board=open', 'section=findings'].every((kv) => { const [x, v] = kv.split('='); return parseHit(sp(`k=act&p=/&x=${x}&v=${encodeURIComponent(v)}`), CH)?.action === x }))
  check('an action never carries text: an unknown kind, a free value or a query is dropped', parseHit(sp('k=act&p=/&x=typed&v=nvda'), CH) === null && parseHit(sp('k=act&p=/&x=search&v=NVIDIA+Corp'), CH) === null && parseHit(sp('k=act&p=/&x=chip&v=<b>'), CH) === null && parseHit(sp('k=act&p=/&x=faq&v=q10'), CH) === null && parseHit(sp('k=act&p=/&x=__proto__&v=x'), CH) === null)
  // The terminal's scan, widget and guides (owner, 18.12): the kind only, never the wallet a scan was given.
  check('...the terminal\'s scan, widget and guides as kinds; a scan\'s wallet in any shape is dropped', ['scan', 'widget', 'guides'].every((v) => parseHit(sp(`k=act&p=/&x=command&v=${v}`), CH)?.value === v) && ['scan 0x' + 'ab'.repeat(20), 'scan:0x' + 'ab'.repeat(20), 'scan0x' + 'ab'.repeat(20), 'scan ', 'widgets', 'guide'].every((v) => parseHit(sp(`k=act&p=/&x=command&v=${encodeURIComponent(v)}`), CH) === null))
  check('an action on a page the site does not have is dropped', parseHit(sp('k=act&p=/api/find&x=chip&v=NVDA'), CH) === null)
  check('a referrer that is not a host name is dropped', parseHit(sp('k=view&p=/&r=<script>'), CH).ref_host === null)
  check('user agents are classed', uaClass(CHROME) === 'browser' && uaClass('Googlebot/2.1') === 'bot' && uaClass('Mozilla/5.0 HeadlessChrome/120') === 'bot' && uaClass('curl/8.5') === 'bot' && uaClass('') === 'tool' && uaClass('Go-http-client/2.0') === 'bot')
}

console.log('every page with the beacon is a page (26.12)')
{
  const page = (p) => parseHit(sp(`k=view&p=${encodeURIComponent(p)}`), CH)?.page ?? null
  check('each fixed page is taken under its own name', BEACON_PAGES.every((p) => page(p) === p), BEACON_PAGES.filter((p) => page(p) !== p).join())
  check('an article, a guide and a digest issue are taken', ['/articles/some-long-read', '/guides/some-guide', '/impostors/digest/2026-11-02'].every((p) => page(p) === p))
  check('...an article slug up to the longest length', page('/articles/' + 'a'.repeat(SLUG_MAX)) !== null)
  check('...and hide and act rows take them too', parseHit(sp('k=hide&p=/articles/some-long-read&t=5'), CH)?.page === '/articles/some-long-read' && parseHit(sp('k=act&p=/pricing&x=copy&v=mcp-url'), CH)?.page === '/pricing')
  const slugs = [...GUIDES.map((g) => `/guides/${g.slug}`), ...ARTICLES.map((a) => `/articles/${a.slug}`)]
  check('every guide and every article, published or not, has a label', GUIDES.length > 0 && ARTICLES.length > 0 && slugs.every((p) => pageLabel(p) === p), slugs.filter((p) => pageLabel(p) !== p).join(' '))
  const passport = `c=base&a=${A}&s=NVDA`
  const other = parseHit(sp(`k=view&p=/now&${passport}`), CH), own = parseHit(sp(`k=view&p=/&${passport}`), CH)
  check('a passport is read from the landing\'s beacon alone', own.chain === 'base' && own.token === A && own.symbol === 'NVDA' && other.page === '/now' && other.chain === null && other.token === null && other.symbol === null, JSON.stringify([own, other]))
  check('a ticker page is /token, as its load row: no ticker written', page('/token/NVDA') === '/token' && page('/token/BRK.B') === '/token')
  check('the docs index is its README.md, as its load row', page('/docs/') === '/docs/README.md')
  const bad = ['/articles/../x', '/articles/..', '/articles/' + 'a'.repeat(SLUG_MAX + 1), '/articles/Upper', '/articles/a--b', '/articles/-a', '/articles/a/b', '/articles/a/', '/articles/a?x=1', '/articles', '/guides/../x', '/guides/a_b', '/token', '/token/', '/token/nvda', '/token/' + 'A'.repeat(13), '/token/NVDA/card.png', '/impostors/card.png', '/impostors/digest/', '/impostors/digest/x', '/impostors/digest.xml', '/pricing/', '/pricing/x', '/stats', '/terminal', '/agent-test', '/lab', '/mcp', '/docs/a.json', 'pricing', '']
  check('nothing else is', bad.every((p) => pageLabel(p) === null), bad.filter((p) => pageLabel(p) !== null).join(' '))
}

console.log('what a row holds')
{
  let t = Date.parse('2026-11-10T10:00:00Z')
  const dir = path.join(tmp, 'a')
  const an = createAnalytics({ dir, now: () => t, log: () => {} })
  const h = { 'user-agent': CHROME, 'cf-ipcountry': 'tr' }
  an.load('198.51.100.7', h, '/')
  an.hit('198.51.100.7', h, parseHit(sp(`k=view&p=/&c=base&a=${A}`), CH))
  an.hit('198.51.100.7', h, parseHit(sp('k=hide&p=/&t=42'), CH))
  an.mcp('203.0.113.5', { 'user-agent': 'claude-code/2' }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { addresses: [A] } } }), ['verify_stock_tokens'])
  an.mcp('203.0.113.5', { 'user-agent': 'claude-code/2' }, '{not json')
  const rows = rowsOf(dir)
  const text = fs.readFileSync(path.join(dir, 'hits-2026-11-10.jsonl'), 'utf8')
  check('rows go to the UTC day file', fs.readdirSync(dir).filter((f) => f !== SALT_DIR).join() === 'hits-2026-11-10.jsonl' && rows.length === 4)
  check('no address and no user agent is stored', !text.includes('198.51.100.7') && !text.includes('203.0.113.5') && !text.includes('Chrome/131'))
  check('the MCP row has the tool, never its arguments', rows[3].tool === 'verify_stock_tokens' && !text.includes('arguments') && rows[3].ua_class === 'tool')
  check('the country is Cloudflare\'s two letters, upper case', rows[0].country === 'TR')
  check('one visitor within a day', rows[0].visitor === rows[1].visitor && rows[1].visitor === rows[2].visitor && /^[0-9a-f]{16}$/.test(rows[0].visitor))
  t += 86400e3
  an.load('198.51.100.7', h, '/')
  const next = rowsOf(dir).find((r) => r.at.startsWith('2026-11-11'))
  check('the next day the same person is a new pseudonym', next && next.visitor !== rows[0].visitor)
  const b = createAnalytics({ dir, now: () => t - 86400e3, log: () => {} })
  b.load('198.51.100.7', h, '/')
  check('a salt of another day is never used: yesterday cannot be recomputed', rowsOf(dir).filter((r) => r.at.startsWith('2026-11-10')).at(-1).visitor !== rows[0].visitor)
}

console.log('the answer code of a tool call, and only that (owner, 15.12)')
{
  const dir = path.join(tmp, 'codes')
  const an = createAnalytics({ dir, now: () => Date.parse('2026-11-10T10:00:00Z'), log: () => {} })
  const ua = { 'user-agent': 'claude-code/2' }
  const call = (name, args) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  const T2 = ['check_before_buy', 'find_stock_token', 'list_stock_tokens']
  an.mcp('203.0.113.5', ua, call('check_before_buy', { chain: 'base', token: A, usd: 4321.5, wallet: '0x' + '77'.repeat(20) }), T2, { jsonrpc: '2.0', id: 1, result: { structuredContent: { code: 'buy_allowed', action: 'buy_ok', decision: 'allow', token: A } } })
  an.mcp('203.0.113.5', ua, call('check_before_buy', { chain: 'base', token: 'TWO', usd: 25 }), T2, { jsonrpc: '2.0', id: 1, result: { isError: true, structuredContent: { code: 'bad_arguments', action: 'fix_arguments', reason: 'ticker_ambiguous', candidates: [{ address: A }] } } })
  an.mcp('203.0.113.5', ua, call('find_stock_token', { chain: 'base', query: 'x' }), T2, { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'invalid arguments', data: { code: 'bad_arguments', action: 'fix_arguments' } } })
  an.mcp('203.0.113.5', ua, call('list_stock_tokens', { chain: 'base' }), T2, { jsonrpc: '2.0', id: 1, result: { structuredContent: { code: 'made_up_code' } } })
  an.mcp('203.0.113.5', ua, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), T2, { jsonrpc: '2.0', id: 2, result: { tools: [], code: 'buy_allowed', structuredContent: { code: 'buy_allowed' } } })
  an.mcp('203.0.113.5', ua, JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'safe_buy' } }), T2, { jsonrpc: '2.0', id: 3, result: {} })
  // The visitor id is 16 hex characters of a hash with a random daily salt: it can hold "4321" or "7777" by chance
  // (a public CI run once failed on that), so it is masked before the text is searched for what must not be there.
  const rows = rowsOf(dir), text = fs.readFileSync(path.join(dir, 'hits-2026-11-10.jsonl'), 'utf8').replace(/"[0-9a-f]{16}"/g, '""')
  check('a tool call keeps its answer code: the tool\'s own, or a protocol error\'s data.code', rows[0].code === 'buy_allowed' && rows[1].code === 'bad_arguments' && rows[2].code === 'bad_arguments', JSON.stringify(rows.map((r) => r.code)))
  check('...a code off the closed list is not kept, and a call that is not a tool call keeps none', !('code' in rows[3]) && !('code' in rows[4]) && !('code' in rows[5]))
  check('...and nothing else of the answer or the arguments: no address, amount, ticker, reason or candidates', !text.includes(A.slice(2, 12)) && !text.includes('4321') && !text.includes('7777') && !text.includes('TWO') && !text.includes('ticker_ambiguous') && !text.includes('candidates'))
  check('prompts/list and prompts/get are counted by name, not as "other"', rows[5].method === 'prompts/get')
  const s = summarise(rows)
  check('the report counts them as tool:code', JSON.stringify(s.mcp_codes) === JSON.stringify([['check_before_buy:buy_allowed', 1], ['check_before_buy:bad_arguments', 1], ['find_stock_token:bad_arguments', 1]]), JSON.stringify(s.mcp_codes))
  const forged = summarise([...rows, { ...rows[0], code: 'x'.repeat(10) }, { ...rows[0], code: 'buy_allowed\nsecret' }])
  check('...a row with a code off the list is not counted, as written or forged', forged.mcp_codes.length === 3 && forged.mcp_codes[0][1] === 1, JSON.stringify(forged.mcp_codes))
  const rd = path.join(tmp, 'codes-rep'); fs.mkdirSync(rd)
  fs.writeFileSync(path.join(rd, 'hits-2026-11-10.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  const md = report({ dir: rd, days: 1, today: '2026-11-10' })
  check('...and the report prints them on their own line', md.includes('**MCP answer codes** (tool:code, tool calls): check_before_buy:buy_allowed 1, check_before_buy:bad_arguments 1, find_stock_token:bad_arguments 1'), md.split('\n').find((l) => l.includes('answer codes')))
}

console.log('a restart keeps the day\'s pseudonyms (owner, 09.12)')
{
  let t = Date.parse('2026-11-10T10:00:00Z')
  const dir = path.join(tmp, 'restart')
  const logs = []
  const ua = { 'user-agent': 'claude-code/2' }
  const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'simulate_buy', arguments: {} } })
  const first = createAnalytics({ dir, now: () => t, log: (m) => logs.push(m), timers: false })
  first.mcp('203.0.113.5', ua, call, ['simulate_buy'])
  first.api('203.0.113.5', ua, 'verify')
  // The server restarts: a new module on the same folder, later the same day, and the same caller comes back.
  t += 3600e3
  const second = createAnalytics({ dir, now: () => t, log: (m) => logs.push(m), timers: false })
  second.mcp('203.0.113.5', ua, call, ['simulate_buy'])
  second.api('203.0.113.5', ua, 'verify')
  second.mcp('198.51.100.9', ua, call, ['simulate_buy'])
  const rows = rowsOf(dir)
  check('the same caller before and after a restart is one visitor', rows.length === 5 && new Set(rows.slice(0, 4).map((r) => r.visitor)).size === 1, JSON.stringify(rows.map((r) => r.visitor)))
  check('...and a different caller is still another', new Set(rows.map((r) => r.visitor)).size === 2)
  const file = path.join(dir, SALT_DIR, SALT_FILE)
  const text = fs.readFileSync(file, 'utf8')
  check('the salt is kept as the day and 64 hex digits', /^2026-11-10 [0-9a-f]{64}\n$/.test(text))
  const saltHex = text.trim().split(' ')[1]
  const everything = fs.readdirSync(dir).filter((f) => f.startsWith('hits-')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('') + logs.join('\n')
  check('the salt is never in a row or the log', !everything.includes(saltHex) && !everything.includes(saltHex.slice(0, 16)))
  if (process.platform !== 'win32') {
    check('the salt file is 0600 in a 0700 folder', (fs.statSync(file).mode & 0o777) === 0o600 && (fs.statSync(path.join(dir, SALT_DIR)).mode & 0o777) === 0o700)
  }
  check('no temp file is left beside it', fs.readdirSync(path.join(dir, SALT_DIR)).join() === SALT_FILE)
  // The next day: a new salt over the old one, and a restart on that day reads the new one.
  t += 86400e3
  second.mcp('203.0.113.5', ua, call, ['simulate_buy'])
  const next = fs.readFileSync(file, 'utf8')
  check('a new day writes a new salt over the old one', /^2026-11-11 [0-9a-f]{64}\n$/.test(next) && !next.includes(saltHex))
  const third = createAnalytics({ dir, now: () => t, log: () => {}, timers: false })
  third.mcp('203.0.113.5', ua, call, ['simulate_buy'])
  const day2 = rowsOf(dir).filter((r) => r.at.startsWith('2026-11-11'))
  check('...and a restart that day keeps that day\'s pseudonym', day2.length === 2 && day2[0].visitor === day2[1].visitor && day2[0].visitor !== rows[0].visitor)
  // A salt file that is not one (torn, foreign) is replaced, never used.
  fs.writeFileSync(file, '2026-11-11 nothex\n')
  const fourth = createAnalytics({ dir, now: () => t, log: () => {}, timers: false })
  fourth.mcp('203.0.113.5', ua, call, ['simulate_buy'])
  check('a malformed salt file is replaced', /^2026-11-11 [0-9a-f]{64}\n$/.test(fs.readFileSync(file, 'utf8')))
  // A folder that cannot hold the salt: the counter still counts, and says so once, without the salt.
  const blocked = path.join(tmp, 'restart-blocked')
  fs.mkdirSync(blocked, { recursive: true })
  fs.writeFileSync(path.join(blocked, SALT_DIR), 'a file where the folder should be')
  const said = []
  const fifth = createAnalytics({ dir: blocked, now: () => t, log: (m) => said.push(m), timers: false })
  fifth.mcp('203.0.113.5', ua, call, ['simulate_buy'])
  fifth.mcp('203.0.113.6', ua, call, ['simulate_buy'])
  check('a salt that cannot be kept: rows still written, one line said', rowsOf(blocked).length === 2 && said.filter((m) => /salt cannot be kept/.test(m)).length === 1 && !said.some((m) => /[0-9a-f]{64}/.test(m)), said.join(' | '))
}

console.log('what an MCP row may hold')
{
  const dir = path.join(tmp, 'mcp')
  const an = createAnalytics({ dir, now: () => Date.parse('2026-11-10T10:00:00Z'), log: () => {} })
  const H = { 'user-agent': 'x/1' }
  an.mcp('1.1.1.1', H, JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'ping' }]), [])
  an.mcp('1.1.1.1', H, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'my phone is +90 555 0000' }), [])
  an.mcp('1.1.1.1', H, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'free text of my choosing' } }), ['get_stock_passport'])
  an.mcp('1.1.1.1', H, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'call me +90 555 0000' } } }), [])
  an.mcp('1.1.1.1', H, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } }), [])
  const rows = fs.existsSync(dir) ? rowsOf(dir) : []
  check('a batch writes nothing', rows.length === 4, String(rows.length))
  check('a method or tool the server does not define is stored as "other"', rows[0].method === 'other' && rows[1].tool === 'other')
  check('a client name that is not a short plain word is "other"; a plain one is kept', rows[2].client === 'other' && rows[3].client === 'claude-code')
  // The visitor pseudonym is random hex, so it may contain "555" by chance (about one run in seventy, CI 20.11): the
  // search runs over every field but that one, and the pseudonym is held to its own shape instead.
  const chosen = rows.map(({ visitor, ...r }) => JSON.stringify(r)).join('\n')
  check('no text the caller chose is stored', !/555|phone|choosing/.test(chosen) && rows.every((r) => r.visitor == null || /^[0-9a-f]{16}$/.test(r.visitor)), chosen.slice(0, 200))
}

console.log('the network an MCP call came from, never its address')
{
  // Owner, 08.12: "who are the unnamed callers?". The row keeps the network's owner from the lookup, never the address.
  const dir = path.join(tmp, 'net')
  const asked = []
  const nets = { '203.0.113.5': 'AS64500 EXAMPLE-CLOUD', '198.51.100.9': '198.51.100.9', '192.0.2.1': 'AS64505 two\u0007bell','192.0.2.2': 'AS64500 ' + 'x'.repeat(60) }
  const an = createAnalytics({ dir, now: () => Date.parse('2026-11-10T10:00:00Z'), log: () => {}, network: (ip) => { asked.push(ip); if (ip === '192.0.2.66') throw new Error('boom'); return nets[ip] ?? null } })
  const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stock_passport' } })
  for (const ip of ['203.0.113.5', '198.51.100.9', '192.0.2.1', '192.0.2.2', '192.0.2.66', '2001:db8::7']) { try { an.mcp(ip, { 'user-agent': 'x/1' }, call, ['stock_passport']) } catch { /* counted below: the row is missing */ } }
  an.load('203.0.113.5', { 'user-agent': CHROME }, '/')
  const rows = rowsOf(dir)
  const text = fs.readFileSync(path.join(dir, 'hits-2026-11-10.jsonl'), 'utf8')
  check('an MCP row carries the network as its owner\'s number and name', rows[0].kind === 'mcp' && rows[0].net === 'AS64500 EXAMPLE-CLOUD')
  check('...and no address: not the caller\'s, not one a lookup handed back in place of a label', !/203\.0\.113|198\.51\.100|192\.0\.2|2001:db8/.test(text) && rows[1].net === null, text.slice(0, 300))
  check('...a label that is not "AS<number> <plain name>" is not written, and a lookup that throws leaves the row without one', rows[2].net === null && rows[3].net === null && rows[4].net === null && rows[5].net === null && rows.filter((r) => r.kind === 'mcp').length === 6)
  check('...only MCP rows: a page load keeps no network', rows[6].kind === 'load' && !('net' in rows[6]))
  const before = asked.length
  const ign = createAnalytics({ dir: path.join(tmp, 'net-ign'), now: () => 0, log: () => {}, ignore: '203.0.113.0/24', network: (ip) => { asked.push(ip); return 'AS1 X' } })
  ign.mcp('203.0.113.5', { 'user-agent': 'x/1' }, call, ['stock_passport'])
  check('...an ignored requester is never looked up', asked.length === before)
  const none = createAnalytics({ dir: path.join(tmp, 'net-none'), now: () => 0, log: () => {} })
  none.mcp('203.0.113.5', { 'user-agent': 'x/1' }, call, ['stock_passport'])
  check('...with no lookup the row says no network', rowsOf(path.join(tmp, 'net-none'))[0].net === null)
}

console.log('today\'s callers\' addresses, in memory only')
{
  // Owner, 08.12: "the panel is only for me". The address of an MCP caller is held in memory for the UTC day, for the
  // owner's /stats, and reaches no file and no log line.
  let t = Date.parse('2026-11-10T10:00:00Z')
  const dir = path.join(tmp, 'held')
  const logs = []
  const an = createAnalytics({ dir, now: () => t, log: (m) => logs.push(m), ignore: '192.0.2.99', network: (ip) => (ip.startsWith('203.0.113.') ? 'AS64500 DOC-NET' : null) })
  const J = (method, params) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  const U = (ua) => ({ 'user-agent': ua })
  an.mcp('203.0.113.5', U('a/1'), J('initialize', { clientInfo: { name: 'BrickBlueBot' } }), [])
  an.mcp('203.0.113.5', U('a/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  an.mcp('203.0.113.5', U('a/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  an.mcp('198.51.100.9', U('b/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  an.mcp('198.51.100.10', U('c/1'), J('tools/list'), [])
  an.mcp('2001:db8::5', U('d/1'), J('initialize', { clientInfo: { name: 'mcpbeat' } }), [])
  an.mcp('2001:db8::5', U('d/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  an.mcp('192.0.2.99', U('e/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  an.mcp('not an address', U('f/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  const c = an.callersToday({ checker: isCheckerName })
  check('today\'s tool callers come back with name, address, network and calls, most calls first', JSON.stringify(c.callers) === JSON.stringify([{ name: 'BrickBlueBot', ip: '203.0.113.5', net: 'AS64500 DOC-NET', calls: 2 }, { name: '(no name)', ip: '198.51.100.9', net: null, calls: 1 }]) && c.day === '2026-11-10', JSON.stringify(c))
  check('...a caller that called no tool, a checker, an ignored address and a malformed one are not in it', !JSON.stringify(c).includes('198.51.100.10') && !JSON.stringify(c).includes('2001:db8') && !JSON.stringify(c).includes('192.0.2.99') && !JSON.stringify(c).includes('not an address'))
  const files = fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n')
  check('...and no address reaches a file or a log line', files.length > 0 && !/203\.0\.113|198\.51\.100|2001:db8|192\.0\.2/.test(files + logs.join('\n')), files.slice(0, 200))
  t = Date.parse('2026-11-11T00:00:01Z')
  check('...gone at UTC midnight, before any new request, from memory itself and not only from the view', an.held.callers === 4 && an.callersToday().callers.length === 0 && an.held.callers === 0 && an.callersToday().day === '2026-11-11')
  an.mcp('203.0.113.7', U('a/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  check('...the new day starts empty and holds its own', JSON.stringify(an.callersToday().callers.map((x) => x.ip)) === '["203.0.113.7"]' && an.callersToday().since === '2026-11-11T00:00:00.000Z')
  // The midnight timer, on a clock and a timer of the test's own, with no request and nobody reading the page. The
  // clock stands 50 ms before midnight and moves only when told, so no load on the machine can carry it past midnight
  // before the timer is set.
  let clock = Date.parse('2026-11-12T00:00:00Z') - 50
  const midnight = clock + 50
  const armed = []
  const realSetTimeout = globalThis.setTimeout
  let heldBefore, heldAfter, night
  globalThis.setTimeout = /** @type {any} */ ((fn, ms) => { armed.push({ fn, at: clock + ms }); return { unref () {} } })
  try {
    night = createAnalytics({ dir: path.join(tmp, 'held-night'), now: () => clock, log: () => {} })
    night.mcp('203.0.113.9', U('a/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
    heldBefore = night.held.callers
    if (armed.length === 1 && armed[0].at > midnight && armed[0].at <= midnight + 1000) {
      clock = armed[0].at
      armed[0].fn()
    }
    heldAfter = night.held.callers
  } finally { globalThis.setTimeout = realSetTimeout }
  check('...and a timer drops them at midnight on a quiet night, with no request and no read of the page', heldBefore === 1 && heldAfter === 0, `${heldBefore} -> ${heldAfter}; armed for ${armed.map((x) => new Date(x.at).toISOString())}`)
  check('...and is set again for the midnight after', armed.length === 2 && armed[1].at > midnight + 86400e3 - 1 && armed[1].at <= midnight + 86400e3 + 1000, armed.map((x) => new Date(x.at).toISOString()).join())
  const again = createAnalytics({ dir, now: () => t, log: () => {} })
  check('...and gone on restart: a new process holds nothing, whatever the files hold', again.callersToday().callers.length === 0 && again.callersToday().since === new Date(t).toISOString())
  const off = createAnalytics({ dir: null, now: () => t, log: () => {} })
  off.mcp('203.0.113.8', U('a/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  check('...a counter that is off holds nothing', off.callersToday().callers.length === 0)
  const many = createAnalytics({ dir: path.join(tmp, 'held-many'), now: () => t, log: () => {} })
  for (let i = 0; i < CALLERS_MAX + 30; i++) many.mcp(`10.${i >> 16 & 255}.${i >> 8 & 255}.${i & 255}`, U('m/1'), J('tools/call', { name: 'stock_passport' }), ['stock_passport'])
  const m = many.callersToday()
  check('...at most CALLERS_MAX callers a day are held; the rest are only counted', m.callers.length === CALLERS_MAX && m.dropped === 30, `${m.callers.length} held, ${m.dropped} dropped`)
}

console.log('the counter stays bounded')
{
  const dir = path.join(tmp, 'cap')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'hits-2026-01-01.jsonl'), '{}\n')
  fs.writeFileSync(path.join(dir, 'hits-2026-11-01.jsonl'), '{}\n')
  fs.writeFileSync(path.join(dir, 'hits-2026-11-10.jsonl'), 'x'.repeat(DAY_CAP_BYTES - 100))
  const msgs = []
  const an = createAnalytics({ dir, now: () => Date.parse('2026-11-10T10:00:00Z'), log: (m) => msgs.push(m) })
  for (let i = 0; i < 5; i++) an.load('1.2.3.4', { 'user-agent': CHROME }, '/')
  const size = fs.statSync(path.join(dir, 'hits-2026-11-10.jsonl')).size
  check('a day file stops at its cap, said once', size <= DAY_CAP_BYTES && msgs.filter((m) => /reached/.test(m)).length === 1, `${size} ${msgs}`)
  check(`day files older than ${KEEP_DAYS} days are deleted; recent ones kept`, !fs.existsSync(path.join(dir, 'hits-2026-01-01.jsonl')) && fs.existsSync(path.join(dir, 'hits-2026-11-01.jsonl')))
  check('a beacon may only name a page the site has', parseHit(sp('k=view&p=/docs/made/up.md'), CH, (p) => p === '/') === null && parseHit(sp('k=view&p=/'), CH, (p) => p === '/') !== null)
}

{
  let t = Date.parse('2026-11-10T10:00:00Z')
  const dir = path.join(tmp, 'per-visitor')
  const an = createAnalytics({ dir, now: () => t, log: () => {} })
  const h = { 'user-agent': CHROME }
  for (let i = 0; i < LOADS_PER_VISITOR_DAY + 50; i++) an.load('1.2.3.4', h, '/')
  for (let i = 0; i < BEACONS_PER_VISITOR_DAY + 50; i++) an.hit('1.2.3.4', h, parseHit(sp('k=view&p=/'), CH))
  an.load('5.6.7.8', h, '/')
  let rows = rowsOf(dir)
  const loads = () => rows.filter((r) => r.kind === 'load').length
  check('one client re-requesting a page stops at its daily cap of loads', rows.filter((r) => r.kind === 'load').length === LOADS_PER_VISITOR_DAY + 1)
  check('its beacons stop at their own cap', rows.filter((r) => r.kind === 'view').length === BEACONS_PER_VISITOR_DAY)
  check('another visitor is still counted', new Set(rows.filter((r) => r.kind === 'load').map((r) => r.visitor)).size === 2)
  t += 86400e3
  an.load('1.2.3.4', h, '/')
  rows = rowsOf(dir)
  check('the cap starts over the next day', fs.existsSync(path.join(dir, 'hits-2026-11-11.jsonl')) && loads() === LOADS_PER_VISITOR_DAY + 2)
}

console.log('the off switch')
{
  const saved = process.env.STP_ANALYTICS_DIR; delete process.env.STP_ANALYTICS_DIR
  const an = createAnalytics({ log: () => {} })
  an.load('1.2.3.4', {}, '/')
  check('without a directory the counter is off and writes nothing', an.disabled === true)
  const file = path.join(tmp, 'a-file'); fs.writeFileSync(file, 'x')
  const msgs = []
  const bad = createAnalytics({ dir: path.join(file, 'sub'), log: (m) => msgs.push(m) })
  bad.load('1.2.3.4', {}, '/'); bad.load('1.2.3.4', {}, '/')
  check('a directory it cannot write turns it off, said once', bad.disabled === true && msgs.length === 1 && /disabled/.test(msgs[0]))
  if (saved != null) process.env.STP_ANALYTICS_DIR = saved
}

console.log('what we never count')
{
  // Every address here is a documentation range (RFC 5737, RFC 3849). The owner's own address is configuration on the
  // host (deployment/STATS.md), never a line in this repository.
  check('an address parses to its bytes; a mapped one to its four IPv4 bytes', ipBytes('198.51.100.7').join() === '198,51,100,7' && ipBytes('::ffff:198.51.100.7').join() === '198,51,100,7' && ipBytes('2001:db8::1').length === 16 && ipBytes('fe80::1%eth0').length === 16 && ipBytes('[2001:db8::1]').length === 16)
  check('text that is not an address is refused, never thrown', [null, {}, '', ' ', '1.2.3', '198.51.100.400', '::ffff:1.2.3.4.5', '1:2:3', 'g::1', '1::2::3', 'localhost'].every((x) => ipBytes(x) === null))
  check('an entry is an address or a range; a bad width is refused', parseIgnoreEntry('203.0.113.0/24').bits === 24 && parseIgnoreEntry('198.51.100.7').bits === 32 && parseIgnoreEntry('::ffff:203.0.113.0/120').bits === 24 && ['203.0.113.0/33', '203.0.113.0/x', '2001:db8::/129', '/24', ''].every((x) => parseIgnoreEntry(x) === null))
  const list = parseIgnore('# ours\n198.51.100.7 , 203.0.113.0/24\n\nnope nope\n2001:db8::/32 # at home\n')
  check('comments, blank lines, commas and spaces are read; bad words are counted, not kept', list.entries.length === 3 && list.bad === 2)
  check('an address that merely starts with the same digits is a different address', ignoredAddress(list.entries, '198.51.100.7') && !ignoredAddress(list.entries, '198.51.100.70') && !ignoredAddress(list.entries, '98.51.100.7'))
  check('a range matches by bits, not by text', ignoredAddress(parseIgnore('198.51.100.0/26').entries, '198.51.100.63') && !ignoredAddress(parseIgnore('198.51.100.0/26').entries, '198.51.100.64'))
  check('an IPv4 entry never matches an IPv6 address, or the other way round', !ignoredAddress(parseIgnore('0.0.0.0/0').entries, '2001:db8::1') && !ignoredAddress(parseIgnore('::/0').entries, '198.51.100.7'))
  check('the reason the list is unreadable is a code, or a message, cut short, and never more', selfEntries(() => { throw new Error('y'.repeat(200)) }).unreadable.length === 80 && selfEntries(() => { throw 'plain' }).unreadable === 'plain')
  check('our own interfaces are read, and a host that cannot list them says why', selfEntries(() => ({ eth0: [{ address: '192.0.2.10' }, { address: 'fe80::1%eth0' }] })).entries.length === 2 && selfEntries(() => null).entries.length === 0 && selfEntries(() => { const e = new Error('no'); e.code = 'ERR_SYSTEM_ERROR'; throw e }).unreadable === 'ERR_SYSTEM_ERROR')
}
{
  const t = Date.parse('2026-11-10T10:00:00Z')
  const h = { 'user-agent': CHROME }
  const none = () => ({})
  const dir = path.join(tmp, 'ignore')
  const msgs = []
  const an = createAnalytics({ dir, now: () => t, log: (m) => msgs.push(m), interfaces: none, ignore: '198.51.100.7  # my laptop\n203.0.113.0/24, 2001:db8:abcd::/48\n\nnot-an-address\n' })
  const rows = () => (fs.existsSync(dir) ? rowsOf(dir).length : 0)
  const counted = (ip, ua) => { const before = rows(); an.load(ip, { 'user-agent': ua || CHROME }, '/'); return rows() > before }
  check('a configured address is not counted', !counted('198.51.100.7'))
  check('an address that merely starts with the same digits is still counted', counted('198.51.100.70') && counted('198.51.100.71'))
  check('an address inside a configured range is not counted; one just outside it is', !counted('203.0.113.1') && !counted('203.0.113.254') && counted('203.0.114.1'))
  check('loopback is not counted, in any of its forms', !counted('127.0.0.1') && !counted('127.0.0.53') && !counted('::1') && !counted('::ffff:127.0.0.1'))
  check('an IPv6 range is not counted; another IPv6 address is', !counted('2001:db8:abcd:1::5') && counted('2001:db8:ef00::5'))
  check('our own canary leaves no row, whatever address it calls from', !counted('192.0.2.9', CANARY_UA) && !counted('203.0.114.9', CANARY_UA))
  check('a malformed entry is skipped, said once and never quoted', msgs.length === 1 && /3 configured/.test(msgs[0]) && /1 entry/.test(msgs[0]) && !/not-an-address|198\.51\.100|203\.0\.113/.test(msgs[0]), msgs.join(' | '))
  const kinds = () => rowsOf(dir).map((r) => r.kind).join()
  const before = kinds()
  an.hit('198.51.100.7', h, parseHit(sp('k=view&p=/'), CH))
  an.hit('203.0.113.1', h, parseHit(sp('k=act&p=/&x=chip&v=NVDA'), CH))
  an.mcp('2001:db8:abcd::2', h, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), [])
  check('an ignored beacon, action and MCP call write nothing either', kinds() === before && !kinds().includes('view'), kinds())
  const quiet = []
  const dir2 = path.join(tmp, 'ignore-off')
  const plain = createAnalytics({ dir: dir2, now: () => t, log: (m) => quiet.push(m), interfaces: none, ignore: '' })
  plain.load('198.51.100.7', h, '/')
  plain.load('203.0.113.1', h, '/')
  check('an empty setting ignores nothing beyond ourselves, and says nothing', rowsOf(dir2).length === 2 && quiet.length === 0 && plain.ignored('127.0.0.1') === true, quiet.join())
  const dir3 = path.join(tmp, 'ignore-self')
  const self = createAnalytics({ dir: dir3, now: () => t, log: () => {}, interfaces: () => ({ eth0: [{ address: '192.0.2.10' }, { address: '2001:db8:1::10' }], lo: [{ address: '127.0.0.1' }] }) })
  for (const ip of ['192.0.2.10', '2001:db8:1::10', '192.0.2.11']) self.load(ip, h, '/')
  check('the server\'s own addresses are not counted, with nothing configured', rowsOf(dir3).length === 1)
  // A host that cannot read its own addresses counts its own visits, which is exactly what happened on the live host
  // on 13.11: the sandbox had no AF_NETLINK, getifaddrs threw, and nothing said so. Both halves are pinned here.
  const loud = []
  const blind = createAnalytics({ dir: path.join(tmp, 'ignore-blind'), now: () => t, log: (m) => loud.push(m), interfaces: () => { const e = new Error('no netlink'); e.code = 'ERR_SYSTEM_ERROR'; throw e } })
  blind.load('192.0.2.10', h, '/')
  check('a host whose own addresses cannot be read says so, and still ignores loopback', loud.length === 1 && /cannot read this host's own addresses/.test(loud[0]) && /AF_NETLINK/.test(loud[0]) && blind.ignored('127.0.0.1') === true && blind.ignored('192.0.2.10') === false, loud.join())
  const unit = fs.readFileSync(new URL('../deployment/systemd/stp-web.service', import.meta.url), 'utf8')
  check('the unit reads the list from a host file that may be absent, and holds no address itself', /^EnvironmentFile=-\/etc\/pos\/analytics\.env$/m.test(unit) && !/^Environment=STP_ANALYTICS_IGNORE/m.test(unit))
  check('the unit lets the counter read the interface list it needs, and says what for', /^RestrictAddressFamilies=(?=.*\bAF_NETLINK\b)(?=.*\bAF_INET\b)(?=.*\bAF_INET6\b)(?=.*\bAF_UNIX\b)[A-Z_6 ]+$/m.test(unit) && /getifaddrs\(\) needs a netlink socket/.test(unit))
}

console.log('in the site')
{
  const dir = path.join(tmp, 'site')
  const roots = { base: path.join(tmp, 'rb'), robinhood: path.join(tmp, 'rr') }
  // nginx is what talks to the app on the real host: the peer is loopback, which the counter ignores, and the visitor's
  // own address arrives in X-Real-IP, which the app trusts only from loopback. The tests ask the same way.
  const app = createStocksWeb({ listLocks: false, roots, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), now: () => Date.parse('2026-11-10T12:00:00Z'), log: () => {}, analytics: { dir, ignore: '203.0.113.9', interfaces: () => ({}) } })
  const { port } = await app.start(0, '127.0.0.1')
  const get = (p, h = {}) => fetch(`http://127.0.0.1:${port}${p}`, { headers: { 'user-agent': CHROME, 'x-real-ip': '198.51.100.7', ...h } })
  const html = await (await get('/stocks/')).text()
  check('the terminal loads the counter by content hash', /<script src="beacon\.js\?v=[0-9a-f]{12}" defer><\/script>/.test(html))
  check('the counter script is served', (await get('/stocks/beacon.js')).status === 200)
  const hist = await (await get('/stocks/history')).text()
  check('the history and status pages load it too', /beacon\.js\?v=/.test(hist) && /beacon\.js\?v=/.test(await (await get('/stocks/status')).text()))
  check('a docs page loads it from the site root', /src="(\.\.\/)+beacon\.js\?v=/.test(await (await get('/stocks/docs/reference/tools.md', { accept: 'text/html' })).text()))
  const r = await get(`/stocks/api/hit?k=view&p=/&c=base&a=${A}`)
  check('a beacon is answered 204, not cached', r.status === 204 && r.headers.get('cache-control') === 'no-store')
  check('a bad beacon is answered 204 too, and not written', (await get('/stocks/api/hit?k=nope')).status === 204)
  check('a beacon naming a docs page that does not exist is not written', (await get('/stocks/api/hit?k=view&p=/docs/nope/nope.md')).status === 204)
  // Every page the site serves with the beacon: the page carries the script, and its beacon is written under the label
  // of its load row. Each asks as its own visitor, so no cap is near.
  const paths = [...BEACON_PAGES, '/docs/', '/docs/reference/tools.md', ...GUIDES.map((g) => `/guides/${g.slug}`), ...publishedArticles().map((a) => `/articles/${a.slug}`), '/token/NVDA']
  const wrong = []
  for (const [n, p] of paths.entries()) {
    const who = { 'x-real-ip': `198.51.101.${n + 1}`, accept: 'text/html' }
    const before = rowsOf(dir).length
    const res = await get('/stocks' + p, who), body = await res.text()
    await get(`/stocks/api/hit?k=view&p=${encodeURIComponent(p)}`, who)
    const added = rowsOf(dir).slice(before)
    const load = added.find((x) => x.kind === 'load'), view = added.find((x) => x.kind === 'view')
    // A ticker page needs the issuers' lists, which this test does not serve: its labels alone are compared.
    if (!load || !view || load.page !== view.page || (res.status === 200 && !/beacon\.js\?v=/.test(body))) wrong.push(`${p} ${res.status} load=${load?.page} view=${view?.page}`)
  }
  check('every page with the beacon: its view is written under its load row\'s label', wrong.length === 0, wrong.join('; '))
  const beforeNone = rowsOf(dir).length
  for (const p of ['/articles/no-such-article', '/guides/no-such-guide', '/impostors/digest/2026-11-02']) await get(`/stocks/api/hit?k=view&p=${p}`)
  check('an article, a guide or a digest issue that does not exist is not written', rowsOf(dir).length === beforeNone)
  const mcpPost = (body, ip = '198.51.100.7') => fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': ip }, body })
  await mcpPost(JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'm' }))))
  await mcpPost(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }))
  // A page, a beacon and an MCP call from the address this host ignores, and a page from our own canary.
  const beforeQuiet = rowsOf(dir).length
  const quiet = [await get('/stocks/', { 'x-real-ip': '203.0.113.9' }), await get('/stocks/api/hit?k=view&p=/', { 'x-real-ip': '203.0.113.9' }), await mcpPost(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }), '203.0.113.9'), await get('/stocks/', { 'user-agent': CANARY_UA })]
  await app.stop()
  const rows = rowsOf(dir)
  check('an ignored visitor is served like anyone else and counted nowhere', quiet.map((r) => r.status).join() === '200,204,200,200' && rows.length === beforeQuiet, `${beforeQuiet} -> ${rows.length}`)
  check('a rejected MCP batch writes no row; an accepted request writes one', rows.filter((x) => x.kind === 'mcp').length === 1 && rows.find((x) => x.kind === 'mcp').method === 'ping')
  const mine = rows.filter((x) => x.kind === 'view' && x.visitor === rows.find((r) => r.kind === 'view').visitor)
  check('only real pages were counted from beacons', mine.every((x) => x.page === '/'))
  check('the site wrote loads and the one good beacon', mine.length === 1 && rows.filter((x) => x.kind === 'load').length >= 3)
  const page = fs.readFileSync(new URL('./stocks-web/beacon.js', import.meta.url), 'utf8')
  check('the counter sets no cookie and keeps nothing in the browser', !/document\.cookie|localStorage|sessionStorage|indexedDB/.test(page) && /credentials: 'omit'/.test(page))
  const unit = fs.readFileSync(new URL('../deployment/systemd/stp-web.service', import.meta.url), 'utf8')
  check('the unit writes no core file, which would hold the callers\' addresses', /^LimitCORE=0$/m.test(unit))
  check('the unit names the network table, read only', /^Environment=STP_ASN_DB=\/var\/lib\/stp-asn\/ip2asn-combined\.tsv\.gz$/m.test(unit) && !/ReadWritePaths=[^\n]*stp-asn/.test(unit))
  check('the unit turns the counter on, in its own state directory', /Environment=STP_ANALYTICS_DIR=\/var\/lib\/stp-analytics/.test(unit) && /StateDirectory=stp-analytics/.test(unit))
}

console.log('the caller\'s address in the site: the owner\'s /stats only')
{
  const dir = path.join(tmp, 'site-ip')
  const roots = { base: path.join(tmp, 'rb'), robinhood: path.join(tmp, 'rr') }
  const logs = []
  const IP = '203.0.113.44'
  const mk = () => createStocksWeb({ listLocks: false, roots, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), now: () => Date.parse('2026-11-10T12:00:00Z'), log: (m) => logs.push(String(m)), analytics: { dir, interfaces: () => ({}), network: (ip) => (ip === IP ? 'AS64500 DOC-NET' : null) } })
  const app = mk()
  const { port } = await app.start(0, '127.0.0.1')
  const post = (body) => fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': IP, 'user-agent': 'claude-code/2' }, body: JSON.stringify(body) })
  await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } } })
  const call = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_stock_tokens', arguments: {} } })
  const get = (p, h = {}) => fetch(`http://127.0.0.1:${port}${p}`, { headers: { 'x-real-ip': '198.51.100.1', ...h } })
  const gated = await get('/stocks/stats', { 'x-pos-stats': 'gate' })
  const stats = await gated.text()
  check('the owner\'s /stats shows today\'s caller with its address and network, not cached', call.status === 200 && gated.status === 200 && stats.includes(`${IP} · AS64500 DOC-NET · 1 call`) && /claude-code/.test(stats) && /no-store/.test(gated.headers.get('cache-control')) && /private/.test(gated.headers.get('cache-control')), stats.split('Who called a tool')[1]?.slice(0, 600))
  const ungated = await get('/stocks/stats')
  const pub = []
  for (const p of ['/stocks/', '/stocks/status', '/stocks/history', '/stocks/now', '/stocks/stats?x=1', '/stocks/api/overview?chain=base', '/stocks/docs/legal.md', '/stocks/apps']) { const r = await get(p); pub.push(await r.text()) }
  check('...no route without the gate shows it: /stats is a 404, and no public page or API holds the address', ungated.status === 404 && !(await ungated.text()).includes(IP) && pub.every((x) => !x.includes(IP)))
  await app.stop()
  const walk = (d) => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [fs.readFileSync(path.join(d, e.name), 'latin1')]) : []
  const disk = [...walk(dir), ...walk(roots.base), ...walk(roots.robinhood)].join('\n')
  check('...nothing on disk and no log line holds it', disk.includes('AS64500 DOC-NET') && !disk.includes(IP) && !logs.join('\n').includes(IP))
  const app2 = mk()
  const p2 = (await app2.start(0, '127.0.0.1')).port
  const after = await (await fetch(`http://127.0.0.1:${p2}/stocks/stats`, { headers: { 'x-pos-stats': 'gate' } })).text()
  await app2.stop()
  check('...and after a restart the owner\'s page no longer has it, while the day file still counts the call', !after.includes(IP) && /claude-code/.test(after), after.split('Who called a tool')[1]?.slice(0, 300))
}

console.log('the report')
{
  const R = (o) => ({ at: '2026-11-10T10:00:00Z', country: null, ...o })
  const rows = [
    R({ kind: 'load', visitor: 'p1', ua_class: 'browser', page: '/' }),
    R({ kind: 'view', visitor: 'p1', ua_class: 'browser', page: '/', chain: 'base', symbol: 'NVDAc', ref_host: 'x.com', country: 'TR' }),
    R({ kind: 'hide', visitor: 'p1', ua_class: 'browser', page: '/', visible_s: 50 }),
    R({ kind: 'hide', visitor: 'p1', ua_class: 'browser', page: '/', visible_s: 20 }),
    R({ kind: 'load', visitor: 'p2', ua_class: 'browser', page: '/' }),
    R({ kind: 'view', visitor: 'p2', ua_class: 'browser', page: '/history', country: 'US' }),
    R({ kind: 'hide', visitor: 'p2', ua_class: 'browser', page: '/history', visible_s: 5 }),
    R({ kind: 'load', visitor: 'p3', ua_class: 'browser', page: '/' }),
    R({ kind: 'load', visitor: 'b1', ua_class: 'bot', page: '/' }),
    R({ kind: 'view', visitor: 'h1', ua_class: 'bot', page: '/' }),
    R({ kind: 'act', visitor: 'p1', ua_class: 'browser', page: '/', action: 'chip', value: 'NVDA' }),
    R({ kind: 'act', visitor: 'p1', ua_class: 'browser', page: '/', action: 'chip', value: 'NVDA' }),
    R({ kind: 'act', visitor: 'p2', ua_class: 'browser', page: '/', action: 'chip', value: 'NVDA' }),
    R({ kind: 'act', visitor: 'p2', ua_class: 'browser', page: '/', action: 'section', value: 'faq' }),
    R({ kind: 'act', visitor: 'h1', ua_class: 'bot', page: '/', action: 'chip', value: 'now' }),
    R({ kind: 'mcp', visitor: 'm1', ua_class: 'tool', method: 'initialize', tool: null, client: 'claude-code' }),
    R({ kind: 'mcp', visitor: 'm1', ua_class: 'tool', method: 'tools/call', tool: 'verify_stock_tokens', client: null }),
  ]
  const s = summarise(rows)
  check('people are browsers whose script ran; a bot running scripts is not one', s.people === 2)
  check('a person\'s visible time adds up across hides', s.engaged === 1 && s.median_visible_s === 37.5)
  check('a browser that loaded and sent nothing is counted apart', s.browsers_without_beacon === 1 && s.bots === 1)
  check('passports, referrers, countries and MCP calls are counted', s.tokens[0][0] === 'base:NVDAc' && s.refs[0][0] === 'x.com' && s.countries.length === 2 && s.mcp_clients === 1 && s.mcp_calls.some(([k]) => k === 'tools/call verify_stock_tokens'))
  const dir = path.join(tmp, 'rep'); fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'hits-2026-11-10.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  const md = report({ dir, days: 2, today: '2026-11-10' })
  check('the report has a section per day and says when a day has no file', /## 2026-11-09\n\nno file/.test(md) && /## 2026-11-10/.test(md) && /\*\*people:\*\* 2/.test(md))
  check('actions count people, once each, and never a bot', JSON.stringify(s.actions.chip) === JSON.stringify([['NVDA', 2]]) && JSON.stringify(s.actions.section) === JSON.stringify([['faq', 1]]))
  check('the report has a line per kind of action', md.includes('**buttons under the headline** (people): NVDA 2') && md.includes('**sections seen (a second on screen)** (people): faq 1') && md.includes('**searches (kind:outcome)** (people): none'))
  check('the report prints no pseudonym', !/\bp1\b|\bm1\b/.test(md))
  // A day with people but no reported time (the morning of a day, mostly). It used to print "median visible time per
  // person: ,  s", which reads as a broken counter rather than as no data yet. Found reading the live report, 14.11.
  const dir2 = path.join(tmp, 'rep2'); fs.mkdirSync(dir2)
  fs.writeFileSync(path.join(dir2, 'hits-2026-11-10.jsonl'), JSON.stringify(R({ kind: 'act', visitor: 'q1', ua_class: 'browser', page: '/', action: 'section', value: 'why' })) + '\n')
  const md2 = report({ dir: dir2, days: 1, today: '2026-11-10' })
  check('a day with no reported time says so, instead of printing an empty number', /median visible time per person: not yet/.test(md2) && !/: ,  s/.test(md2), md2.split('\n').find((l) => l.includes('people:')))
}

console.log('MCP: discovery apart from use')
{
  // What an agent DID in the day decides, never what it calls itself (owner, 13.11: the catalogues that index our
  // registry entry are not demand). A name list would go stale the day a new crawler appears.
  const M = (visitor, method, o = {}) => ({ at: '2026-11-13T10:00:00Z', country: null, kind: 'mcp', visitor, ua_class: 'tool', method, tool: null, client: null, ...o })
  const rows = [
    M('probe1', 'initialize', { client: 'posthog-mcp-registry-probe' }), M('probe1', 'tools/list'), M('probe1', 'notifications/initialized'),
    M('probe2', 'initialize', { client: 'mcpbeat' }), M('probe2', 'ping'),
    M('agent1', 'initialize', { client: 'claude-code' }), M('agent1', 'tools/list'), M('agent1', 'tools/call', { tool: 'verify_stock_tokens' }),
  ]
  const s = summarise(rows)
  check('an agent that never called a tool is discovery; one that did is use', s.mcp_clients === 3 && s.mcp_use_agents === 1 && s.mcp_discovery_agents === 2)
  check('every request of a using agent counts as use, and the rest as discovery', s.mcp_requests === 8 && s.mcp_use_requests === 3 && s.mcp_discovery_requests === 5 && s.mcp_use_requests + s.mcp_discovery_requests === s.mcp_requests)
  const named = summarise([...rows, M('probe3', 'initialize', { client: 'mcpbeat' }), M('probe3', 'tools/call', { tool: 'other' })])
  check('a probe that calls a tool is use, whatever it calls itself', named.mcp_use_agents === 2 && named.mcp_discovery_agents === 2)
  // The row order must not matter: the tool call may be the first thing an agent does or the last.
  const callFirst = summarise([M('a', 'tools/call', { tool: 'verify_stock_tokens' }), M('a', 'initialize'), M('a', 'ping'), M('b', 'initialize')])
  check('the tool call may come first in the day and still marks the whole agent', callFirst.mcp_use_agents === 1 && callFirst.mcp_use_requests === 3 && callFirst.mcp_discovery_requests === 1)
  const quiet = summarise([M('probe1', 'initialize'), M('probe1', 'tools/list')])
  check('a day nobody called a tool is all discovery, with no use', quiet.mcp_use_agents === 0 && quiet.mcp_use_requests === 0 && quiet.mcp_discovery_requests === 2)
  check('the count of requests comes from the rows, not from the top calls, which is capped', summarise(Array.from({ length: 40 }, (_, i) => M('v' + i, 'tools/call', { tool: 'tool' + i }))).mcp_requests === 40)
  // The view without checkers (owner, 21.11): by the name a client sends, beside the split, never instead of it.
  check('the view without checkers hides the clients that name themselves probes or catalogues', s.mcp_checker_agents === 2 && s.mcp_agent_clients === 1 && s.mcp_agent_use_agents === 1 && s.mcp_agent_requests === 3 && s.mcp_agent_use_requests === 3 && s.mcp_agent_tool_calls === 1 && JSON.stringify(s.mcp_agent_names) === JSON.stringify([['claude-code', 1]]))
  check('...a checker that calls a tool stays use in the split, and is hidden in the view', named.mcp_use_agents === 2 && named.mcp_agent_use_agents === 1 && named.mcp_agent_tool_calls === 1 && summarise([M('p', 'tools/call', { tool: 'find_stock_token', client: 'mcpbeat' })]).mcp_use_agents === 1)
  const plain = summarise([M('x', 'tools/call', { tool: 'find_stock_token' }), M('y', 'initialize', { client: 'kitscout-live-check' }), M('y', 'tools/call', { tool: 'list_stock_tokens' })])
  check('...one row with a checker name marks the agent, and an agent with no name is not hidden', plain.mcp_agent_clients === 1 && plain.mcp_agent_use_agents === 1 && JSON.stringify(plain.mcp_agent_names) === JSON.stringify([['(no name)', 1]]))
  check('...the words catch a new checker by its name, and a plain name passes', ['glimind-probe', 'hostedmcp-liveness', 'mcptry-health-check', 'talaria-catalog', 'glama', 'registry-census', 'FaceabotProbe', 'trustrank', 'agent-collector'].every(isCheckerName) && !['claude-code', 'BrickBlueBot', 'cursor', 'pi', null, undefined].some(isCheckerName))
  const md2 = (() => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-mcp-')); fs.writeFileSync(path.join(d, 'hits-2026-11-13.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); const out = report({ dir: d, days: 1, today: '2026-11-13' }); fs.rmSync(d, { recursive: true, force: true }); return out })()
  check('the report says the split, and that a client name is only a label', /3 agents, 1 of them called a tool/.test(md2) && /5 discovery and 3 use/.test(md2) && /a label, not the split/.test(md2))
  check('...and the view without checkers on its own line', /\*\*MCP without checkers\*\*.*1 agents, 1 of them called a tool; requests 3, tool calls 1; who called a tool: claude-code 1/.test(md2))
  // Networks per caller (owner, 08.12): counted in agents, "(no name)" split too; a checker's network is hidden with it.
  const N = [
    M('n1', 'tools/call', { tool: 'find_stock_token', net: 'AS64500 EXAMPLE-CLOUD' }), M('n1', 'ping', { net: 'AS64500 EXAMPLE-CLOUD' }),
    M('n2', 'tools/call', { tool: 'find_stock_token', net: 'AS64500 EXAMPLE-CLOUD' }),
    M('n3', 'tools/call', { tool: 'find_stock_token', net: 'AS64501 EXAMPLE-HOSTING' }),
    M('n4', 'tools/call', { tool: 'find_stock_token' }),
    M('b1', 'initialize', { client: 'BrickBlueBot', net: 'AS64502 EXAMPLE-ISP' }), M('b1', 'tools/call', { tool: 'stock_passport', net: 'AS64502 EXAMPLE-ISP' }),
    M('c1', 'initialize', { client: 'constructor' }), M('c1', 'tools/call', { tool: 'stock_passport', net: 'AS64506 ONE' }),
    M('p1', 'initialize', { client: 'mcpbeat', net: 'AS64504 CHECKERNET' }), M('p1', 'tools/call', { tool: 'stock_passport', net: 'AS64504 CHECKERNET' }),
    M('d1', 'initialize', { client: 'claude-code', net: 'AS2 TWO' }),
  ]
  const sn = summarise(N)
  check('the networks under each caller count its agents, "(no name)" split by network too', JSON.stringify(sn.mcp_agent_names) === JSON.stringify([['(no name)', 4], ['BrickBlueBot', 1], ['constructor', 1]]) && JSON.stringify(sn.mcp_agent_nets) === JSON.stringify([['(no name)', [['AS64500 EXAMPLE-CLOUD', 2], ['AS64501 EXAMPLE-HOSTING', 1]]], ['BrickBlueBot', [['AS64502 EXAMPLE-ISP', 1]]], ['constructor', [['AS64506 ONE', 1]]]]), JSON.stringify(sn.mcp_agent_nets))
  check('...a checker\'s network and an agent that called no tool are not in it; rows without a network (older days) give none', !JSON.stringify(sn.mcp_agent_nets).includes('CHECKERNET') && !JSON.stringify(sn.mcp_agent_nets).includes('TWO') && JSON.stringify(summarise(rows).mcp_agent_nets) === '[]')
  const md3 = (() => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-mcp-')); fs.writeFileSync(path.join(d, 'hits-2026-11-13.jsonl'), N.map((r) => JSON.stringify(r)).join('\n') + '\n'); const out = report({ dir: d, days: 1, today: '2026-11-13' }); fs.rmSync(d, { recursive: true, force: true }); return out })()
  check('...and the report names them beside each caller', /who called a tool: \(no name\) 4 \(AS64500 EXAMPLE-CLOUD 2, AS64501 EXAMPLE-HOSTING 1\), BrickBlueBot 1 \(AS64502 EXAMPLE-ISP 1\)/.test(md3), md3.split('\n').find((l) => l.includes('who called')))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log('the beacon in a page')
{
  // beacon.js run in a fake page: a passport A is shown for a while, then the terminal moves the URL to passport B.
  const src = fs.readFileSync(new URL('./stocks-web/beacon.js', import.meta.url), 'utf8')
  const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20)
  const sent = []
  let clock = 1_000_000
  const listeners = {}
  class FakeEl { constructor (sel, data) { this.sel = sel; this.dataset = data || {} } closest (q) { return q.split(',').some((p) => p.trim() === this.sel) ? this : null } }
  const loc = { host: 'proofofstock.com', pathname: '/', search: `?chain=base&address=${A}`, get href () { return 'https://proofofstock.com' + this.pathname + this.search } }
  const history = { pushState (_s, _t, url) { const u = new URL(url, loc.href); loc.pathname = u.pathname; loc.search = u.search }, replaceState (s, t, url) { this.pushState(s, t, url) } }
  const ctx = vm.createContext({
    URL, URLSearchParams, location: loc, history,
    document: { currentScript: { src: 'https://proofofstock.com/beacon.js' }, visibilityState: 'visible', referrer: '', addEventListener (t, fn) { (listeners[t] ||= []).push(fn) }, querySelectorAll: () => [], querySelector: () => null },
    Element: FakeEl,
    addEventListener () {}, fetch: (u) => { sent.push(Object.fromEntries(new URL(u).searchParams)); return Promise.resolve() },
    Date: { now: () => clock }, Math,
  })
  ctx.window = ctx
  vm.runInContext(src, ctx)
  clock += 30_000
  ctx.history.pushState(null, '', `/?chain=base&address=${B}`)
  const hideA = sent.find((e) => e.k === 'hide')
  check('the beacon counts the first passport when it is shown', sent[0]?.k === 'view' && sent[0].a === A)
  check('moving to another passport closes the first one with ITS address and seconds', hideA && hideA.a === A && hideA.t === '30', JSON.stringify(hideA))
  check('...and opens the second one', sent.at(-1)?.k === 'view' && sent.at(-1).a === B)
  // Actions: what the terminal says (pos:act) and clicks on known controls go out as kinds, with the page.
  listeners['pos:act'][0]({ detail: { x: 'search', v: 'ticker:one' } })
  const s1 = sent.at(-1)
  check('an action from the terminal goes out as act, its kind and value, with the page', s1.k === 'act' && s1.x === 'search' && s1.v === 'ticker:one' && s1.p === '/' && !('a' in s1), JSON.stringify(s1))
  listeners.click[0]({ target: new FakeEl('.term-try [data-run]', { run: 'NVDA' }) })
  check('a button under the headline goes out as chip', sent.at(-1).k === 'act' && sent.at(-1).x === 'chip' && sent.at(-1).v === 'NVDA')
  listeners.click[0]({ target: new FakeEl('[data-copy]', { copy: 'mcp-url' }) })
  check('a copy button goes out as copy', sent.at(-1).x === 'copy' && sent.at(-1).v === 'mcp-url')
  const n = sent.length
  listeners.click[0]({ target: new FakeEl('p') })
  check('a click on anything else sends nothing', sent.length === n)
}
{
  // Sections: a section passed on the way down (as when a restored scroll or #faq jumps past it) is not counted; one
  // that stays half on screen for a second is, once.
  const src = fs.readFileSync(new URL('./stocks-web/beacon.js', import.meta.url), 'utf8')
  const sent = [], timers = new Map()
  let tid = 0, observer = null
  const els = Object.fromEntries(['.checks', '.why', '.agents', '.faq', '.foot'].map((s) => [s, { sel: s, dataset: {} }]))
  const ctx = vm.createContext({
    URL, URLSearchParams, location: { host: 'proofofstock.com', pathname: '/', search: '', href: 'https://proofofstock.com/' }, history: { pushState () {}, replaceState () {} },
    document: { currentScript: { src: 'https://proofofstock.com/beacon.js' }, visibilityState: 'visible', referrer: '', addEventListener () {}, querySelectorAll: () => [], querySelector: (s) => els[s] || null },
    Element: class {}, addEventListener () {}, fetch: (u) => { sent.push(Object.fromEntries(new URL(u).searchParams)); return Promise.resolve() },
    Date: { now: () => 1_000_000 }, Math,
    setTimeout: (fn) => { timers.set(++tid, fn); return tid }, clearTimeout: (id) => timers.delete(id),
    IntersectionObserver: class { constructor (cb) { this.cb = cb; this.watched = new Set(); observer = this } observe (el) { this.watched.add(el) } unobserve (el) { this.watched.delete(el) } },
  })
  ctx.window = ctx
  vm.runInContext(src, ctx)
  const seen = (s, on) => observer.cb([{ target: els[s], isIntersecting: on }])
  const tick = () => { const fns = [...timers.values()]; timers.clear(); for (const f of fns) f() }
  const sections = () => sent.filter((e) => e.x === 'section').map((e) => e.v)
  seen('.checks', true); seen('.why', true); seen('.checks', false); seen('.why', false)
  tick()
  check('sections passed by in an instant are not counted', sections().length === 0, JSON.stringify(sections()))
  seen('.faq', true); tick()
  check('a section a second on screen is counted', JSON.stringify(sections()) === '["faq"]')
  seen('.faq', false); seen('.faq', true); tick()
  check('...once per page load', JSON.stringify(sections()) === '["faq"]' && !observer.watched.has(els['.faq']))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
