// @ts-check
// apps/impostor-digest-page.test.mjs: the weekly digest on the site (/impostors/digest). Pins:
//   - an issue renders from its file only: the figures are the file's, whatever the live list says, and a file that is
//     off in any field is not shown at all;
//   - no folder is an empty archive (200, noindex), never a 500;
//   - the day in an address is a real day or a 404, never a path: no traversal, no file read outside the folder;
//   - the feed is well-formed Atom; the sitemap, llms.txt and /impostors point to the digest;
//   - each figure links to its rows on /impostors; the method line is said; English only, never "checker";
//   - the digest script's --publish writes the file this page reads, and refuses a forced issue.
//
// Synthetic files only. Run: node apps/impostor-digest-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { isIssueDay, issueOf, readIssues, readRegular, cardOf, MAX_ISSUE_FILES, digestIndexPage, digestIssuePage, digestFeed, issueLines, METHOD_LINE } from './stocks-impostor-digest.mjs'
import { publishIssue } from '../scripts/outreach/impostor-digest.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = undefined) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2000)])
/** @typedef {import('./stocks-impostor-digest.mjs').Issue} Issue */
/** A checked issue, for a case that must be one. */
const sure = (/** @type {Issue | null} */ x) => { if (!x) throw new Error('a synthetic issue was refused'); return x }
const issue = (/** @type {string} */ date, /** @type {Record<string, unknown>} */ extra = {}) => ({ date, builtAt: `${date}T13:00:00.000Z`, generatedAt: `${date}T12:20:00.000Z`, boughtAsOf: `${date}T12:35:00.000Z`, boughtLeftOut: null,
  read: ['base', 'robinhood'], unread: [], ignored: [], listed: 7777, week: 777, buyers: 9999, buyersDistinct: true, buyersMethod: 'largest-chain', realBuyers: 8764, realUsd: 3913578.62, readingHistory: 0,
  top: ['$NVDA', '$TSLA', '$AAPL'], origin: 'https://proofofstock.com', ...extra })
const ASSETS = { css: 'style.css?v=1', docsCss: 'docs.css?v=1' }
const tmp = (/** @type {string} */ p) => fs.mkdtempSync(path.join(os.tmpdir(), p))

console.log('the files')
{
  check('a real day only: no Feb 30, no month 13, no path', isIssueDay('2026-12-22') && !isIssueDay('2026-02-30') && !isIssueDay('2026-13-01') && !isIssueDay('../2026-12-22') && !isIssueDay('2026-12-22.json') && !isIssueDay('2026-12-22/..') && !isIssueDay(undefined))
  check('a whole issue is kept, with only its known fields', (() => { const x = issueOf({ ...issue('2026-12-22'), evil: '<script>' }, '2026-12-22'); return x && x.listed === 7777 && !('evil' in x) && !('origin' in x) })())
  for (const [what, j, day] of [
    ['a file whose date is not its name', issue('2026-12-15'), '2026-12-22'],
    ['an issue forced under another day', issue('2026-12-22', { forced: true }), '2026-12-22'],
    ['a chain the digest does not know', issue('2026-12-22', { read: ['base', 'solana'] }), '2026-12-22'],
    ['no chain read', issue('2026-12-22', { read: [] }), '2026-12-22'],
    ['a week larger than the list', issue('2026-12-22', { week: 7778 }), '2026-12-22'],
    ['a negative count', issue('2026-12-22', { listed: -1 }), '2026-12-22'],
    ['a fraction of a look-alike', issue('2026-12-22', { week: 7.5 }), '2026-12-22'],
    ['negative dollars', issue('2026-12-22', { realUsd: -1 }), '2026-12-22'],
    ['more likely real buyers than buyers', issue('2026-12-22', { realBuyers: 10000 }), '2026-12-22'],
    ['a time that is no time', issue('2026-12-22', { generatedAt: 'soon' }), '2026-12-22'],
    ['a week that is missing (an issue before 22.12)', issue('2026-12-22', { week: null }), '2026-12-22'],
  ].map((x) => /** @type {[string, object, string]} */ (x))) check(`${what}: not shown`, issueOf(j, day) === null)
  check('a ticker that is not one is dropped, never printed', issueOf(issue('2026-12-22', { top: ['$NVDA', '<b>x</b>', '$NVDA'] }), '2026-12-22')?.top.join() === '$NVDA')

  /** @returns {{ issues: Issue[], threw?: string }} */
  const safely = (/** @type {() => { issues: Issue[] }} */ f) => { try { return f() } catch (e) { return { issues: [], threw: String(e) } } }
  const noDir = [safely(() => readIssues(null)), safely(() => readIssues(path.join(os.tmpdir(), 'no-such-digest-folder-x')))]
  check('no folder set, or no folder there: an empty archive', noDir.every((r) => r.issues.length === 0 && !r.threw), noDir.map((r) => r.threw).join())
  const dir = tmp('digest-files-')
  try {
    fs.writeFileSync(path.join(dir, '2026-12-15.json'), JSON.stringify(issue('2026-12-15')))
    fs.writeFileSync(path.join(dir, '2026-12-22.json'), JSON.stringify(issue('2026-12-22')))
    fs.writeFileSync(path.join(dir, '2026-12-22.png'), PNG)
    fs.writeFileSync(path.join(dir, '2026-12-08.json'), '{"date":"2026-12-08", cut')
    fs.writeFileSync(path.join(dir, '2026-12-01.json'), JSON.stringify(issue('2026-12-01', { listed: -3 })))
    fs.writeFileSync(path.join(dir, '2026-12-29.png'), Buffer.from('not a png at all'))
    fs.writeFileSync(path.join(dir, '2026-12-15.png'), Buffer.from('not a png at all, but long enough to pass a size check'))
    fs.writeFileSync(path.join(dir, 'notes.json'), JSON.stringify(issue('2026-12-30')))
    /** @type {string[]} */
    const logged = []
    const { issues, threw } = safely(() => readIssues(dir, { log: (s) => logged.push(s) }))
    check('newest first, a broken or contradictory file left out and logged', issues.map((i) => i.date).join() === '2026-12-22,2026-12-15' && logged.length === 2, threw || logged.join(' | '))
    check('a card is a PNG beside its issue, never another file under its name', issues[0]?.card === true && issues[1]?.card === false)
    check('...and the card route serves only a PNG', cardOf(dir, '2026-12-22')?.equals(PNG) === true && cardOf(dir, '2026-12-15') === null && cardOf(dir, '2026-12-29') === null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log('the pages')
{
  const a = sure(issueOf(issue('2026-12-22'), '2026-12-22')), b = sure(issueOf(issue('2026-12-15', { read: ['base'], unread: ['robinhood'], listed: 1234, week: 123 }), '2026-12-15'))
  const index = digestIndexPage({ issues: [{ ...a, card: true }, { ...b, card: false }], assets: ASSETS, feedUrl: 'https://proofofstock.com/impostors/digest.xml' })
  check('the newest issue on top, in full, with its card', index.indexOf('week to Dec 22, 2026') < index.indexOf('Earlier issues') && index.includes('src="../impostors/digest/2026-12-22.png"'))
  check('then the earlier ones, each at its own address', index.includes('href="../impostors/digest/2026-12-15"'))
  check('each figure links to its rows on /impostors', index.includes('<a href="../impostors">7,777 look-alike stock tokens</a>') && index.includes('<a href="../impostors">777 flagged this week</a>') && index.includes('<a href="../impostors">8,700+ likely real buyers paid $3.9M+</a>') && index.includes('<a href="../impostors?sort=reach">$NVDA</a>'))
  const one = digestIssuePage({ issue: { ...b, card: false }, newer: a, assets: ASSETS, feedUrl: 'f' })
  check('an issue of one chain links that chain\'s rows, and names the chain not read', one.includes('<a href="../../impostors?chain=base">1,234 look-alike stock tokens</a>') && one.includes('Robinhood Chain: not read that week, not counted.'))
  check('...and the issue after it', one.includes('href="2026-12-22" rel="next"'))
  check('the as-of time of the oldest data', index.includes('As of <time datetime="2026-12-22T12:20:00.000Z">12:20 UTC on Dec 22, 2026</time>'))
  check('the method line under every page: what a look-alike is, the window, our archive', index.includes(METHOD_LINE.replace(/"/g, '&quot;').replace(/'/g, '&#39;')) && /7 days/.test(METHOD_LINE) && /our own archive/.test(METHOD_LINE))
  check('the feed is named in the head', index.includes('<link rel="alternate" type="application/atom+xml"'))
  check('English only, never "checker", never "n/a", no inline script or style', ![index, one].some((h) => /checker|\bn\/a\b|<script(?![^>]*\ssrc=)|style="|<style/i.test(h)))
  const empty = digestIndexPage({ issues: [], assets: ASSETS, feedUrl: 'f' })
  check('no issue yet: says so', empty.includes('No issue has been published yet.'))
  check('no buyer line for an issue without one, never a "$0+"', !issueLines(sure(issueOf(issue('2026-12-22', { realBuyers: null }), '2026-12-22'))).flat().some((p) => /buyers/.test(typeof p === 'string' ? p : p.text)))
}

console.log('the feed')
/** Well-formed XML, enough for our own feed: one root, every tag closed in order, only the five escapes. */
function wellFormed (/** @type {string} */ x) {
  const body = x.replace(/^<\?xml[^?]*\?>\s*/, '')
  const stack = []
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:.-]*)([^>]*?)(\/?)>|&([^;\s]*);|[<&]/g)) {
    if (m[0] === '<' || m[0] === '&') return false
    if (m[5] !== undefined) { if (!['amp', 'lt', 'gt', 'quot', 'apos'].includes(m[5])) return false; continue }
    if (m[4]) continue
    if (m[1]) { if (stack.pop() !== m[2]) return false } else stack.push(m[2])
  }
  return stack.length === 0
}
{
  const a = { ...sure(issueOf(issue('2026-12-22'), '2026-12-22')), card: true }, b = { ...sure(issueOf(issue('2026-12-15'), '2026-12-15')), card: false }
  const feed = digestFeed({ issues: [a, b], site: 'https://proofofstock.com', since: '2026-12-22' })
  check('well-formed XML, an Atom feed', wellFormed(feed) && feed.includes('<feed xmlns="http://www.w3.org/2005/Atom"'), feed.slice(0, 200))
  check('its id, its self link, updated as the newest issue', feed.includes('<id>https://proofofstock.com/impostors/digest</id>') && feed.includes('rel="self" type="application/atom+xml" href="https://proofofstock.com/impostors/digest.xml"') && feed.includes('<updated>2026-12-22T13:00:00Z</updated>'))
  check('one entry per issue, newest first, each with its own id and link', (feed.match(/<entry>/g) || []).length === 2 && feed.indexOf('/2026-12-22</id>') < feed.indexOf('/2026-12-15</id>'))
  check('the summary is the issue in words', feed.includes('7,777 look-alike stock tokens on Base and Robinhood Chain, 777 flagged this week'))
  const none = digestFeed({ issues: [], site: 'https://proofofstock.com', since: '2026-12-22' })
  check('no issue: still a valid feed, with no entry', wellFormed(none) && !none.includes('<entry>') && none.includes('<updated>2026-12-22T00:00:00Z</updated>'))
  check('every text in it is escaped, a site address with an ampersand too', wellFormed(digestFeed({ issues: [a], site: 'https://proofofstock.com/a&b<c', since: '2026-12-22' })))
  check('the check would see a broken one', !wellFormed('<feed><a></feed>') && !wellFormed('<feed>&nbsp;</feed>') && !wellFormed('<feed>a & b</feed>'))
}

console.log('served')
const NOW = Date.parse('2026-12-22T14:00:00Z')
let clock = NOW
const A = (/** @type {string} */ k) => '0x' + k.repeat(40)
const fetchImpl = async (/** @type {unknown} */ url) => {
  const u = String(url)
  const ok = (/** @type {unknown} */ body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A('e'), symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: new Date(NOW - 3600e3).toISOString(), total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const root = tmp('digest-served-')
const dir = path.join(root, 'digest')
for (const c of ['base', 'rh']) fs.mkdirSync(path.join(root, c, 'stock-peg'), { recursive: true })
fs.mkdirSync(dir)
fs.writeFileSync(path.join(dir, '2026-12-15.json'), JSON.stringify(issue('2026-12-15')))
fs.writeFileSync(path.join(dir, '2026-12-22.json'), JSON.stringify(issue('2026-12-22')))
fs.writeFileSync(path.join(dir, '2026-12-22.png'), PNG)
fs.writeFileSync(path.join(root, 'secret.json'), JSON.stringify(issue('2026-12-22', { listed: 4242 })))
/** @type {any} the server's options, its own typing is not checked here */
const opts = { listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') }, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } }
const app = createStocksWeb({ ...opts, impostorDigestDir: dir })
const { port } = /** @type {{ port: number }} */ (await app.start(0, '127.0.0.1'))
const bare = createStocksWeb({ ...opts, impostorDigestDir: path.join(root, 'not-there') })
const { port: barePort } = /** @type {{ port: number }} */ (await bare.start(0, '127.0.0.1'))
const get = (/** @type {string} */ p, o = port) => fetch(`http://127.0.0.1:${o}/stocks${p}`, { redirect: 'manual', headers: { accept: 'text/html' } })
try {
  const idx = await get('/impostors/digest')
  const h = await idx.text()
  check('/impostors/digest: 200, the newest issue on top, from its file (no list is loaded here at all)', idx.status === 200 && h.includes('7,777 look-alike stock tokens') && h.includes('Impostor Report, week to Dec 22, 2026'))
  check('...its card as the link preview', h.includes('<meta property="og:image" content="') && h.includes('/impostors/digest/2026-12-22.png"'))
  check('...at the card\'s own size, 1200 × 675, with what it shows', h.includes('<meta property="og:image:width" content="1200">') && h.includes('<meta property="og:image:height" content="675">') && h.includes('<meta property="og:image:alt" content="Impostor Report, week to Dec 22, 2026">'))
  const oneCard = await (await get('/impostors/digest/2026-12-22')).text()
  check('an issue page says its card is 1200 × 675', oneCard.includes('<meta property="og:image:height" content="675">') && !oneCard.includes('content="630"'))
  const one = await get('/impostors/digest/2026-12-15')
  check('an issue at its own address', one.status === 200 && (await one.text()).includes('<link rel="canonical" href="https://proofofstock.com/impostors/digest/2026-12-15">'))
  const png = await get('/impostors/digest/2026-12-22.png')
  check('its card as a PNG', png.status === 200 && png.headers.get('content-type') === 'image/png' && Buffer.from(await png.arrayBuffer()).equals(PNG))
  check('an issue without a card has no PNG', (await get('/impostors/digest/2026-12-15.png')).status === 404)
  // A dot segment is resolved by the URL itself before any route: /impostors/digest/%2E%2E is /impostors/, moved there.
  const dots = await get('/impostors/digest/%2E%2E')
  check('/impostors/digest/%2E%2E is the URL /impostors/, never a file', [301, 404].includes(dots.status) && !/digest/.test(dots.headers.get('location') || ''), `${dots.status} ${dots.headers.get('location')}`)
  for (const p of ['/impostors/digest/2026-12-23', '/impostors/digest/2026-02-30', '/impostors/digest/..%2Fsecret', '/impostors/digest/..%2F..%2Fsecret', '/impostors/digest/2026-12-22.json', '/impostors/digest/2026-12-22/x', '/impostors/digest/secret']) {
    const r = await get(p)
    const t = await r.text()
    check(`${p}: 404, nothing read outside the folder`, r.status === 404 && !t.includes('4,242') && !t.includes('4242'), `${r.status}`)
  }
  const slash = await get('/impostors/digest/')
  check('/impostors/digest/ moves to /impostors/digest', slash.status === 301 && /\/impostors\/digest$/.test(slash.headers.get('location') || ''), slash.headers.get('location'))
  const feed = await get('/impostors/digest.xml')
  const ft = await feed.text()
  check('the feed: 200, Atom, well-formed, both issues', feed.status === 200 && /^application\/atom\+xml/.test(feed.headers.get('content-type') || '') && wellFormed(ft) && (ft.match(/<entry>/g) || []).length === 2)
  // An issue is its file: changed on disk, the page says the new figure once the minute's cache is past; removed, gone.
  fs.writeFileSync(path.join(dir, '2026-12-22.json'), JSON.stringify(issue('2026-12-22', { listed: 8888 })))
  clock += 61e3
  check('the page follows its file, nothing else', (await (await get('/impostors/digest/2026-12-22')).text()).includes('8,888 look-alike stock tokens'))
  fs.rmSync(path.join(dir, '2026-12-22.json'))
  clock += 61e3
  check('a file taken away is a page gone', (await get('/impostors/digest/2026-12-22')).status === 404)
  const sm = await (await fetch(`http://127.0.0.1:${port}/stocks/sitemap.xml`)).text()
  const smAll = sm.includes('<sitemapindex') ? (await Promise.all([...sm.matchAll(/<loc>[^<]*\/(sitemap[^<]*\.xml)<\/loc>/g)].map(async (m) => (await fetch(`http://127.0.0.1:${port}/stocks/${m[1]}`)).text()))).join('') : sm
  check('the sitemap names the digest and each issue', smAll.includes('/impostors/digest</loc>') && smAll.includes('/impostors/digest/2026-12-15</loc>'))
  const llms = await (await fetch(`http://127.0.0.1:${port}/stocks/llms.txt`)).text()
  check('llms.txt names the digest and its feed', llms.includes('/impostors/digest)') && llms.includes('/impostors/digest.xml'))
  const ir = await (await get('/impostors')).text()
  check('/impostors links the digest and names its feed', ir.includes('href="impostors/digest"') && ir.includes('href="impostors/digest.xml"'))

  const noneLlms = await (await fetch(`http://127.0.0.1:${barePort}/stocks/llms.txt`)).text()
  check('llms.txt names no digest while none is published', noneLlms.includes('# Proof of Stock') && !noneLlms.includes('/impostors/digest'))
  const none = await get('/impostors/digest', barePort)
  const nt = await none.text()
  check('no folder: an empty archive, 200, never a 500', none.status === 200 && nt.includes('No issue has been published yet.'))
  check('...and not for search engines while empty', /<meta name="robots" content="noindex">/.test(nt))
  const nf = await get('/impostors/digest.xml', barePort)
  check('...and its feed is valid, with no entry', nf.status === 200 && wellFormed(await nf.text()))
  // The same server, once its first issue appears: llms.txt says so (the llms cache knows the digest's state).
  fs.mkdirSync(path.join(root, 'not-there'))
  fs.writeFileSync(path.join(root, 'not-there', '2026-12-22.json'), JSON.stringify(issue('2026-12-22')))
  clock += 61e3
  const laterLlms = await (await fetch(`http://127.0.0.1:${barePort}/stocks/llms.txt`)).text()
  check('...and names it once the first issue is published', laterLlms.includes('/impostors/digest)'))
} finally {
  await app.stop?.()
  await bare.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('only plain files are read, and only so many')
{
  const d = tmp('digest-files-')
  const logs = /** @type {string[]} */ ([])
  try {
    fs.writeFileSync(path.join(d, '2026-12-22.json'), JSON.stringify(issue('2026-12-22')))
    fs.mkdirSync(path.join(d, '2026-12-15.json'))
    fs.writeFileSync(path.join(d, '2026-12-22.png'), PNG)
    /** @type {{ issues: Issue[] } | null} */
    let r = null
    try { r = readIssues(d, { log: (s) => logs.push(s) }) } catch (_) {}
    check('a folder named like an issue is not read, and nothing throws', r != null && r.issues.length === 1 && r.issues[0].date === '2026-12-22' && logs.some((l) => l.includes('2026-12-15.json')))
    check('a plain file\'s bytes, at most the cap', readRegular(path.join(d, '2026-12-22.png'), PNG.length)?.body.equals(PNG) === true && readRegular(path.join(d, '2026-12-22.png'), PNG.length - 1) === null)
    check('...a head reads only that many bytes', readRegular(path.join(d, '2026-12-22.png'), PNG.length, 8)?.body.length === 8)
    check('a folder is never read as a file', (() => { try { return readRegular(path.join(d, '2026-12-15.json'), 1e6) === null } catch (_) { return false } })())
    // A link to another file (on Linux, also a FIFO): skipped, never followed, never waited on.
    let linked = false
    try { fs.symlinkSync(path.join(d, '2026-12-22.json'), path.join(d, '2026-12-08.json')); linked = true } catch (_) {}
    if (linked) {
      const l = readIssues(d).issues
      check('a link named like an issue is not followed', !l.some((i) => i.date === '2026-12-08'))
    } else console.log('  (no symlink here: the link case runs where one can be made)')
    if (process.platform !== 'win32') {
      try { execFileSync('mkfifo', [path.join(d, '2026-12-01.json')]) } catch (_) {}
      if (fs.existsSync(path.join(d, '2026-12-01.json'))) check('a FIFO named like an issue is not read, and nothing waits on it', !readIssues(d).issues.some((i) => i.date === '2026-12-01'))
    }
    const many = tmp('digest-many-')
    try {
      const start = Date.parse('2000-01-03T00:00:00Z')
      const days = Array.from({ length: MAX_ISSUE_FILES + 3 }, (_, k) => new Date(start + k * 7 * 864e5).toISOString().slice(0, 10))
      for (const day of days) fs.writeFileSync(path.join(many, `${day}.json`), JSON.stringify(issue(day)))
      const logged = /** @type {string[]} */ ([])
      const got = readIssues(many, { log: (s) => logged.push(s) }).issues
      check('the archive reads only the newest files, up to its cap, and says so', got.length === MAX_ISSUE_FILES && got[0].date === days[days.length - 1] && !got.some((i) => i.date === days[0]) && logged.some((l) => l.includes('only the newest')))
    } finally { fs.rmSync(many, { recursive: true, force: true }) }
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
}

console.log('the script publishes the file this page reads')
{
  const out = tmp('digest-out-'), to = tmp('digest-to-')
  try {
    fs.mkdirSync(path.join(out, '2026-12-22'))
    fs.writeFileSync(path.join(out, '2026-12-22', 'summary.json'), JSON.stringify(issue('2026-12-22')))
    fs.writeFileSync(path.join(out, '2026-12-22', 'card-x.png'), PNG)
    publishIssue({ out, date: '2026-12-22', to })
    const { issues } = readIssues(to)
    check('--publish writes the issue and its card, and the page reads them', issues.length === 1 && issues[0].date === '2026-12-22' && issues[0].card === true && !fs.readdirSync(to).some((f) => f.includes('.tmp-')))
    let again = ''
    try { publishIssue({ out, date: '2026-12-22', to }) } catch (e) { again = String(e) }
    check('...never twice without --replace', again.includes('already published'))
    fs.mkdirSync(path.join(out, '2026-11-03'))
    fs.writeFileSync(path.join(out, '2026-11-03', 'summary.json'), JSON.stringify(issue('2026-11-03', { forced: true })))
    let forced = ''
    try { publishIssue({ out, date: '2026-11-03', to }) } catch (e) { forced = String(e) }
    check('...and never an issue forced under another day', forced.includes('never published') && !fs.existsSync(path.join(to, '2026-11-03.json')))
    // Nothing is "published" that the page would hide: the page's own check runs first.
    fs.mkdirSync(path.join(out, '2026-12-08'))
    fs.writeFileSync(path.join(out, '2026-12-08', 'summary.json'), JSON.stringify(issue('2026-12-08', { week: 99, listed: 10 })))
    fs.writeFileSync(path.join(out, '2026-12-08', 'card-x.png'), PNG)
    let hidden = ''
    try { publishIssue({ out, date: '2026-12-08', to }) } catch (e) { hidden = String(e) }
    check('...never an issue the page would hide (a week over the list)', hidden.includes('does not pass the page\'s check') && !fs.existsSync(path.join(to, '2026-12-08.json')) && !fs.existsSync(path.join(to, '2026-12-08.png')))
    let badDay = ''
    try { publishIssue({ out, date: '2026-02-30', to }) } catch (e) { badDay = String(e) }
    check('...never a day that is not one', badDay.includes('a real day'))
    // An issue goes out with its card: a replaced one never keeps the card of the issue before it.
    fs.writeFileSync(path.join(out, '2026-12-22', 'summary.json'), JSON.stringify(issue('2026-12-22', { listed: 9999 })))
    fs.rmSync(path.join(out, '2026-12-22', 'card-x.png'))
    let noCard = ''
    try { publishIssue({ out, date: '2026-12-22', to, replace: true }) } catch (e) { noCard = String(e) }
    const kept = JSON.parse(fs.readFileSync(path.join(to, '2026-12-22.json'), 'utf8'))
    check('...never without its card, so a replaced issue never shows the old card beside new figures', noCard.includes('card-x.png is missing') && kept.listed !== 9999)
    fs.writeFileSync(path.join(out, '2026-12-22', 'card-x.png'), Buffer.alloc(2000))
    let notPng = ''
    try { publishIssue({ out, date: '2026-12-22', to, replace: true }) } catch (e) { notPng = String(e) }
    check('...and never with a card the page would not serve', notPng.includes('not a card the page serves'))
    const NEW = Buffer.concat([PNG, Buffer.from('new')])
    fs.writeFileSync(path.join(out, '2026-12-22', 'card-x.png'), NEW)
    publishIssue({ out, date: '2026-12-22', to, replace: true })
    check('...and --replace puts the new card beside the new figures', fs.readFileSync(path.join(to, '2026-12-22.png')).equals(NEW) && JSON.parse(fs.readFileSync(path.join(to, '2026-12-22.json'), 'utf8')).listed === 9999)
  } finally { fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(to, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exitCode = 1 }
