// apps/changelog-feed.test.mjs: the changelog as an Atom feed (SEO T8, 23.12). Built and served:
//   - one entry per dated release of CHANGELOG.md, newest first, at most FEED_ENTRIES; the Unreleased section, a day
//     that does not exist and a release dated after the server's today are not entries; none at all is no feed (404);
//   - the feed is well-formed XML with what RFC 4287 requires (feed id, title, updated, author, self link; each entry's
//     id, title, updated and a link), its text escaped, dated by the changelog only, no person named;
//   - /changelog.atom answers it as application/atom+xml with the TDM headers and the security headers of any answer;
//     each entry links its release's heading on /docs/changelog.md, and that heading has that anchor;
//   - every page that takes the head tags names the feed with <link rel="alternate" type="application/atom+xml">,
//     and llms.txt lists it.
//
// All fixtures here are synthetic, except that the served feed is compared with the repository's own CHANGELOG.md.
// Run: node apps/changelog-feed.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { changelogReleases, changelogAtom, realDay, xmlText, FEED_PATH, FEED_TYPE, FEED_ENTRIES, FEED_TITLE } from './stocks-feed.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const SITE = 'https://proofofstock.com'

/** A small XML well-formedness check: every element closed in order, only the five entities, one root. */
function wellFormed (xml) {
  const body = String(xml).replace(/^<\?xml [^?]*\?>\s*/, '')
  if (/&(?!(amp|lt|gt|quot|apos);)/.test(body)) return 'a bare &'
  const stack = []
  let roots = 0
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|<|>/g)) {
    if (m[0] === '<') return 'a bare <'
    if (m[0] === '>') return 'a bare >'
    const [, close, name, , self] = m
    if (close) { if (stack.pop() !== name) return `</${name}> closes the wrong element` } else if (!self) { if (!stack.length) roots++; stack.push(name) } else if (!stack.length) roots++
  }
  if (stack.length) return `<${stack.at(-1)}> is never closed`
  return roots === 1 ? null : `${roots} root elements`
}
const all = (xml, re) => [...String(xml).matchAll(re)].map((m) => m[1])

console.log('the releases of a changelog')
{
  const md = [
    '# Changelog', '', 'Intro.', '',
    '## [Unreleased]', '', '### Added', '- not out yet', '',
    '## [0.3.0] - 2026-12-01', '', '### Added', '- **Three.** a & b < c', '',
    '## [0.2.1] - 2026-02-30', '', '- an impossible day', '',
    '## [0.2.0] - 2026-11-20', '', '### Fixed', '- two', '',
    '## [0.1.0] - 2026-11-08', '', '- one', '',
  ].join('\n')
  const rs = changelogReleases(md)
  check('the dated releases, in the changelog\'s order; Unreleased and an impossible day are not releases', JSON.stringify(rs.map((r) => [r.version, r.date])) === JSON.stringify([['0.3.0', '2026-12-01'], ['0.2.0', '2026-11-20'], ['0.1.0', '2026-11-08']]), JSON.stringify(rs.map((r) => r.version)))
  check('...each with its markdown up to the next heading', rs[0].body === '### Added\n- **Three.** a & b < c' && rs[2].body === '- one', JSON.stringify(rs[0].body))
  check('...and a CRLF changelog reads the same', JSON.stringify(changelogReleases(md.replace(/\n/g, '\r\n'))) === JSON.stringify(rs))

  const feed = changelogAtom({ md, site: SITE, today: '2026-11-25' })
  check('a release dated after today waits for its day', feed !== null && !feed.includes('0.3.0') && feed.includes('Proof of Stock 0.2.0'))
  check('...and joins on its day', (changelogAtom({ md, site: SITE, today: '2026-12-01' }) || '').includes('Proof of Stock 0.3.0'))
  check('no release left to show is no feed', changelogAtom({ md, site: SITE, today: '2026-11-01' }) === null && changelogAtom({ md: '# Changelog\n\n## [Unreleased]\n- x\n', site: SITE, today: '2026-12-01' }) === null)
  const f = changelogAtom({ md, site: SITE, today: '2026-12-02' }) || ''
  check('the feed is well-formed XML', wellFormed(f) === null, String(wellFormed(f)))
  check('...an Atom feed in English', f.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">'))
  check('...with its id, title, updated, author and self link', /<feed[^>]*>\s*<id>https:\/\/proofofstock\.com\/docs\/changelog\.md<\/id>/.test(f) && f.includes(`<title>${FEED_TITLE}</title>`) && f.includes('<updated>2026-12-01T00:00:00Z</updated>\n  <author>') && f.includes(`<link rel="self" type="application/atom+xml" href="${SITE}${FEED_PATH}"/>`))
  check('...its author the organisation, no person', all(f, /<author><name>([^<]*)<\/name>/g).join() === 'Proof of Stock')
  const entries = f.split('<entry>').slice(1)
  check('...one entry per release shown, each with id, title, updated, published, link and content', entries.length === 3 && entries.every((e) => /<id>[^<]+<\/id>/.test(e) && /<title>[^<]+<\/title>/.test(e) && /<updated>\d{4}-\d{2}-\d{2}T00:00:00Z<\/updated>/.test(e) && /<published>/.test(e) && /<link rel="alternate" type="text\/html" href="[^"]+"\/>/.test(e) && /<content type="text">/.test(e)), String(entries.length))
  check('...each entry linking its heading\'s anchor on the changelog page', all(f, /<entry>\s*<id>([^<]+)<\/id>/g).join(' ') === `${SITE}/docs/changelog.md#0-3-0-2026-12-01 ${SITE}/docs/changelog.md#0-2-0-2026-11-20 ${SITE}/docs/changelog.md#0-1-0-2026-11-08`)
  check('...its text escaped', f.includes('- **Three.** a &amp; b &lt; c') && !f.includes('a & b'))
  check('the feed holds at most its count of entries, the newest', (changelogAtom({ md, site: SITE, today: '2026-12-02', entries: 2 }) || '').split('<entry>').length - 1 === 2 && FEED_ENTRIES === 20)
  // #740 review: a month past 12 made an invalid Date whose toISOString() threw, so one typo in a heading was a 500.
  check('a day past the calendar is not a day, and asking never throws', (() => { try { return ['2026-13-01', '2026-00-10', '2026-02-30', '2026-12-32', 'x'].every((d) => realDay(d) === false) && realDay('2026-02-28') && realDay('2028-02-29') } catch (_) { return false } })())
  {
    let built = null, threw = null
    try { built = changelogAtom({ md: '## [1.0.0] - 2026-13-01\nx\n\n## [0.9.0] - 2026-11-20\n- y\n', site: SITE, today: '2027-01-01' }) } catch (e) { threw = e }
    check('a heading dated 2026-13-01 is no release, and the feed is built from the rest', threw === null && built !== null && !built.includes('1.0.0') && built.includes('Proof of Stock 0.9.0'), String(threw))
  }
  {
    const fenced = ['## [0.2.0] - 2026-11-20', '', '```md', '## [0.1.5] - 2026-11-15', 'not a heading', '```', '- after the code', '', '~~~', '## [0.1.4] - 2026-11-14', '~~~', '', '## [0.1.0] - 2026-11-08', '- one'].join('\n')
    const rs = changelogReleases(fenced)
    check('a ## line inside a fenced code block is the body\'s text, not a release', JSON.stringify(rs.map((r) => r.version)) === JSON.stringify(['0.2.0', '0.1.0']) && rs[0].body.includes('## [0.1.5] - 2026-11-15') && rs[0].body.includes('- after the code') && rs[0].body.includes('## [0.1.4]'), JSON.stringify(rs.map((r) => r.version)))
  }
  check('xmlText drops what XML cannot hold and escapes the rest', xmlText('a\u0000b\u0008c&<>"') === 'abc&amp;&lt;&gt;&quot;')
}

console.log('served')
const NOW = Date.parse('2026-12-23T10:00:00Z')
const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-feed-'))
const baseRoot = path.join(root, 'base'), rhRoot = path.join(root, 'rh')
for (const r of [baseRoot, rhRoot]) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
for (const [r, chain] of [[baseRoot, 'base'], [rhRoot, 'robinhood']]) fs.writeFileSync(path.join(r, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-23T09:00:00Z', chain, items: [] }))
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-23T09:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla  Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const local = (loc) => `http://127.0.0.1:${port}/stocks${loc.slice(SITE.length)}`
const get = (loc, accept = 'text/html') => fetch(local(loc), { redirect: 'manual', headers: { accept } })
try {
  const r = await get(SITE + FEED_PATH, 'application/atom+xml')
  const body = await r.text()
  check('/changelog.atom answers 200 as application/atom+xml', r.status === 200 && r.headers.get('content-type') === FEED_TYPE, `${r.status} ${r.headers.get('content-type')}`)
  check('...with the TDM headers every answer carries', r.headers.get('tdm-reservation') === '1' && /#/.test(r.headers.get('tdm-policy') || ''))
  check('...and the security headers of any answer', Boolean(r.headers.get('content-security-policy')) && r.headers.get('x-content-type-options') === 'nosniff', String(r.headers.get('content-security-policy')))
  check('...cached for an hour, readable from any origin', r.headers.get('cache-control') === 'public, max-age=3600' && r.headers.get('access-control-allow-origin') === '*')
  check('...well-formed', wellFormed(body) === null, String(wellFormed(body)))
  const own = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
  const want = changelogReleases(own).filter((x) => x.date <= '2026-12-23').slice(0, FEED_ENTRIES)
  check('...its entries the repository changelog\'s dated releases, newest first', JSON.stringify(all(body, /<title>Proof of Stock (\d+\.\d+\.\d+)<\/title>/g)) === JSON.stringify(want.map((x) => x.version)) && want.length > 0, all(body, /<title>Proof of Stock ([^<]+)<\/title>/g).join(','))
  const docs = await (await get(SITE + '/docs/changelog.md')).text()
  const anchors = all(body, /<entry>\s*<id>[^#<]+#([^<]+)<\/id>/g)
  check('...each entry\'s link is a heading of the changelog page', anchors.length === want.length && anchors.every((a) => docs.includes(`id="${a}"`)), anchors.filter((a) => !docs.includes(`id="${a}"`)).join(' '))

  console.log('the pages name it')
  const link = `<link rel="alternate" type="application/atom+xml" title="${FEED_TITLE}" href="${SITE}${FEED_PATH}">`
  const sitemap = await (await get(SITE + '/sitemap.xml')).text()
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  const missing = []
  for (const loc of locs) { const h = await (await get(loc)).text(); if (h.split(link).length !== 2) missing.push(loc) }
  check('every page in the sitemap names the feed, once', locs.length > 5 && missing.length === 0, missing.slice(0, 5).join(' '))
  {
    // #740 review: the day is cached only after its feed is built, so a build that threw is tried again, never left as a
    // day with no feed (a 404 until midnight).
    const src = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
    const body = (src.match(/const feedFor = \(day\) => \{([^\n]*)\}/) || [])[1] || ''
    check('the feed\'s day is cached only once its feed is built', body.indexOf('changelogAtom(') > 0 && body.indexOf('feedDay = day') > body.indexOf('changelogAtom('), body.slice(0, 160))
  }
  const llms = await (await get(SITE + '/llms.txt', 'text/plain')).text()
  check('llms.txt lists the feed', llms.includes(`- [Changelog feed](${SITE}${FEED_PATH}):`))
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
