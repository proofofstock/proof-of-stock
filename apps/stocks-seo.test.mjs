// apps/stocks-seo.test.mjs: robots.txt keeps the API and /mcp out and names the sitemap; the sitemap lists the pages
// and the listed tokens, escaped and once each; the JSON-LD names only hello@proofofstock.com.
//
// Run: node apps/stocks-seo.test.mjs

import { robotsTxt, AI_CRAWLERS, ANSWER_CRAWLERS, TRAINING_CRAWLERS, CHINESE_CRAWLERS, sitemapXml, sitemapUrls, sitemapFiles, SITEMAP_PART_MAX, RELEASE_PAGES, MAIN_SECTIONS, SITEMAP_DOCS, docUrl, homeJsonLd, docJsonLd, pageJsonLd, CONTACT_EMAIL } from './stocks-seo.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
const SITE = 'https://proofofstock.com'

console.log('robots.txt')
{
  const r = robotsTxt(SITE)
  // RFC 9309: a crawler obeys the group that names it, else the * group. Parse the groups once and judge each on its own.
  const groups = r.split(/\n\s*\n/).filter((g) => /^User-agent:/m.test(g)).map((g) => ({
    agents: g.split('\n').filter((l) => /^User-agent:/.test(l)).map((l) => l.slice(12).trim()),
    rules: g.split('\n').filter((l) => /^(Allow|Disallow):/.test(l)),
    text: g,
  }))
  const star = groups.find((g) => g.agents.includes('*'))
  const answer = groups.find((g) => g.agents.includes('OAI-SearchBot'))
  const training = groups.find((g) => g.agents.includes('GPTBot'))
  const chinese = groups.find((g) => g.agents.includes('DeepSeekBot'))
  const answerNames = ANSWER_CRAWLERS.flatMap(([, a]) => a)
  const trainingNames = TRAINING_CRAWLERS.flatMap(([, a]) => a)
  const chineseNames = CHINESE_CRAWLERS.flatMap(([, a]) => a)
  check('four groups: search and answer crawlers, training crawlers, Chinese crawlers, and *', groups.length === 4 && answer && training && chinese && star && new Set([answer, training, chinese, star]).size === 4)
  check('the * group and every other reader may read the pages', star.rules.includes('Allow: /') && !star.rules.includes('Disallow: /'))
  check('the JSON API, the JSON lookup and the MCP endpoint are kept out', /^Disallow: \/api\/$/m.test(r) && /^Disallow: \/verify$/m.test(r) && /^Disallow: \/mcp$/m.test(r))
  check('docs, llms.txt and the badge are not disallowed', !/^Disallow: \/(docs|llms|badge)/m.test(r))
  check('it names the sitemap by its absolute URL', /^Sitemap: https:\/\/proofofstock\.com\/sitemap\.xml$/m.test(r))
  check('the answer group names every search and answer crawler, by company, and has the same rules as *', answerNames.length >= 10 && answerNames.every((a) => answer.agents.includes(a)) && answer.agents.length === answerNames.length && answer.rules.join('|') === star.rules.join('|') && /Disallow: \/api\//.test(answer.rules.join('|')) && !answer.rules.includes('Disallow: /'))
  check('the search and answer bots a person reaches us through are open', ['Googlebot', 'bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Perplexity-User', 'Claude-SearchBot', 'Claude-User', 'DuckAssistBot', 'Applebot'].every((a) => answer.agents.includes(a) && !training.agents.includes(a)))
  check('the training group names every training crawler and refuses the whole site', trainingNames.length >= 15 && trainingNames.every((a) => training.agents.includes(a)) && training.agents.length === trainingNames.length && training.rules.join('|') === 'Disallow: /')
  check('the crawlers of the owner\'s list are refused: GPTBot, CCBot, Google-Extended, ClaudeBot, anthropic-ai, Applebot-Extended, Bytespider, meta-externalagent, cohere, Diffbot', ['GPTBot', 'CCBot', 'Google-Extended', 'ClaudeBot', 'anthropic-ai', 'Applebot-Extended', 'meta-externalagent', 'cohere-ai', 'cohere-training-data-crawler', 'Diffbot'].every((a) => training.agents.includes(a)))
  check('the Chinese group names every Chinese crawler and refuses the whole site: Bytespider, TikTokSpider, PetalBot, Baiduspider, Sogou, 360Spider, YisouSpider, ChatGLM-Spider, KimiBot, DeepSeekBot', chineseNames.length >= 12 && chineseNames.every((a) => chinese.agents.includes(a)) && chinese.agents.length === chineseNames.length && chinese.rules.join('|') === 'Disallow: /' && ['Bytespider', 'TikTokSpider', 'PetalBot', 'Baiduspider', 'Sogou', '360Spider', 'YisouSpider', 'ChatGLM-Spider', 'KimiBot', 'DeepSeekBot'].every((a) => chinese.agents.includes(a)))
  const DIGIT_TOKENS = ['360Spider', '360Spider-Image', '360Spider-Video'] // published so by Qihoo 360; the one named exemption
  check('every product token follows RFC 9309 (letters, _ and -, no spaces) except the three 360Spider names, which carry digits as 360 publishes them', AI_CRAWLERS.flatMap(([, a]) => a).every((a) => /^[A-Za-z_-]+$/.test(a) || DIGIT_TOKENS.includes(a)) && DIGIT_TOKENS.every((a) => chineseNames.includes(a)))
  check('no crawler is in two groups, and every named one is in exactly one group', [...answerNames, ...trainingNames].every((a) => !chineseNames.includes(a)) && answerNames.every((a) => !trainingNames.includes(a)) && AI_CRAWLERS.flatMap(([, a]) => a).length === answerNames.length + trainingNames.length + chineseNames.length && new Set(AI_CRAWLERS.flatMap(([, a]) => a.map((x) => x.toLowerCase()))).size === answerNames.length + trainingNames.length + chineseNames.length)
  check('each group says in a comment which it is, and the companies are named', /^# GROUP 1 of 3: search and answer crawlers.*Allowed\.$/m.test(r) && /^# GROUP 2 of 3: crawlers that collect pages to train models\. Refused\.$/m.test(r) && /^# GROUP 3 of 3: Chinese search and AI crawlers.*$/m.test(r) && /no Chinese audience/.test(r) && ['OpenAI', 'Anthropic', 'Google', 'Perplexity', 'Meta', 'Apple', 'Amazon', 'Mistral'].every((o) => r.includes('# ' + o + '\n')))
  const p = robotsTxt('https://e.test/x', '/x')
  check('under a public path the rules carry it', /^Allow: \/x\/$/m.test(p) && /^Disallow: \/x\/api\/$/m.test(p) && /^Disallow: \/x\/$/m.test(p) && !/^Disallow: \/$/m.test(p) && /^Sitemap: https:\/\/e\.test\/x\/sitemap\.xml$/m.test(p))
}

console.log('sitemap')
{
  const urls = sitemapUrls({ site: SITE, docs: ['README.md', 'how-to/check-before-buy.md', 'how-to/b.md', 'reference/tools.md', 'reference/passport.schema.json', 'legal.md', 'changelog.md'], released: '2026-11-11', today: '2026-12-12', tickers: ['NVDA', 'A&B', 'NVDA'] })
  const locs = urls.map((u) => u.loc)
  check('the site\'s sections first, in the header\'s order (SEO structure, 12.12)', MAIN_SECTIONS.join() === '/,/now,/impostors,/demo,/docs/,/api,/history,/status' && locs.slice(0, MAIN_SECTIONS.length).join() === MAIN_SECTIONS.map((p) => SITE + p).join())
  check('each section has a lastmod: the release for the home, the docs, /demo and /api, the build day for the live ones', urls.slice(0, MAIN_SECTIONS.length).every((u) => u.lastmod === (/\/(now|impostors|history|status)$/.test(u.loc) ? '2026-12-12' : '2026-11-11')), JSON.stringify(urls.slice(0, 8)))
  check('then the key docs only, with the release date: not every file, not the schema, not the changelog or legal page', locs.includes(SITE + '/docs/how-to/check-before-buy.md') && locs.includes(SITE + '/docs/reference/tools.md') && !locs.some((l) => /schema\.json|README|legal|changelog|how-to\/b\.md/.test(l)) && urls.find((u) => u.loc === SITE + '/docs/reference/tools.md').lastmod === '2026-11-11' && SITEMAP_DOCS.every((k) => k.endsWith('.md')))
  check('one /token page per ticker, encoded, duplicates folded, after the docs', locs.filter((l) => l === SITE + '/token/NVDA').length === 1 && locs.includes(SITE + '/token/A%26B') && locs.indexOf(SITE + '/token/A%26B') > locs.indexOf(SITE + '/docs/reference/tools.md'))
  check('no URL carries a query: no passport by its short link (?base=NVDAc)', !locs.some((l) => l.includes('?')) && !sitemapUrls({ site: SITE, docs: [], symbols: { base: ['NVDAc'] } }).some((u) => u.loc.includes('?')))
  check('without a docs home there is no /docs/ to list', !sitemapUrls({ site: SITE, docs: [] }).some((u) => u.loc === SITE + '/docs/'))
  const x = sitemapXml([{ loc: SITE + '/?a=1&b=<2>' }, { loc: SITE + '/?a=1&b=<2>' }, { loc: SITE + '/', lastmod: '2026-11-11' }, null])
  check('XML is escaped and each URL is listed once', x.includes('<loc>https://proofofstock.com/?a=1&amp;b=&lt;2&gt;</loc>') && (x.match(/<url>/g) || []).length === 2 && x.includes('<lastmod>2026-11-11</lastmod>'))
  check('the urlset is the sitemaps.org one', /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">\n/.test(x) && x.trimEnd().endsWith('</urlset>'))
  check('no released date and no build day, no lastmod', !sitemapXml(sitemapUrls({ site: SITE, docs: ['README.md', 'reference/tools.md'] })).includes('lastmod'))
  // Search work, 17.12: a lastmod is when the page changed, never in the future, never the build day for a page that did not change.
  const dated = sitemapUrls({ site: SITE, docs: ['README.md', 'reference/tools.md'], released: '2026-12-20', today: '2026-12-17', tickers: ['NVDA', 'TSLA'], tokenDates: new Map([['NVDA', '2026-12-01'], ['TSLA', '2027-01-01']]), impostorsAt: '2026-12-15', guides: [{ path: '/guides/', lastmod: '2026-12-17' }, { path: '/guides/x', lastmod: '2026-12-10' }] })
  const at = (p) => dated.find((u) => u.loc === SITE + p)?.lastmod
  check('no lastmod is after the day the sitemap is built: a release dated ahead and a token date ahead both become that day', dated.every((u) => !u.lastmod || u.lastmod <= '2026-12-17') && at('/') === '2026-12-17' && at('/token/TSLA') === '2026-12-17', JSON.stringify(dated.filter((u) => u.lastmod > '2026-12-17')))
  check('a ticker page carries the day its listing or verdict changed, not the build day', at('/token/NVDA') === '2026-12-01')
  check('a ticker page with no known date carries none', sitemapUrls({ site: SITE, docs: [], today: '2026-12-17', tickers: ['AMD'], tokenDates: new Map() }).find((u) => u.loc.endsWith('/token/AMD')).lastmod === null)
  check('the Impostor Report carries the day its newest look-alike was first seen; /now, /history and /status the build day', at('/impostors') === '2026-12-15' && ['/now', '/history', '/status'].every((p) => at(p) === '2026-12-17'))
  check('the agent test\'s explainer is listed (its result pages are not), and each guide with the day it was checked', RELEASE_PAGES.includes('/agent-test') && dated.some((u) => u.loc === SITE + '/agent-test') && dated.some((u) => u.loc === SITE + '/widget') && at('/guides/x') === '2026-12-10' && at('/guides/') === '2026-12-17')
  check('there is no /terminal page and no case page to list', !dated.some((u) => /\/terminal|\/agent-test\/|token=/.test(u.loc)))
  const many = Array.from({ length: 2501 }, (_, i) => ({ loc: `${SITE}/token/T${i}`, lastmod: i === 5 ? '2026-12-09' : '2026-12-01' }))
  const split = sitemapFiles(SITE, many, 1000)
  check('past the part size the sitemap is an index of parts, each URL in exactly one', split.index && split.parts.length === 3 && split.parts.reduce((n, x) => n + (x.match(/<url>/g) || []).length, 0) === 2501 && /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/.test(split.index))
  check('...the index names each part by its absolute URL with the newest lastmod of its own URLs', split.index.includes(`<sitemap><loc>${SITE}/sitemap-1.xml</loc><lastmod>2026-12-09</lastmod></sitemap>`) && split.index.includes(`<loc>${SITE}/sitemap-3.xml</loc>`))
  const one = sitemapFiles(SITE, many.slice(0, 10))
  check('under the part size it is one urlset and no index', one.index === null && one.parts.length === 1 && one.parts[0].includes('<urlset') && SITEMAP_PART_MAX >= 1000 && SITEMAP_PART_MAX <= 50000)
  check('docUrl: README.md is the docs home', docUrl(SITE, 'README.md') === SITE + '/docs/' && docUrl(SITE, 'legal.md') === SITE + '/docs/legal.md')
}

console.log('JSON-LD')
{
  const seo = { image: SITE + '/og.png?v=1', logo: SITE + '/logo.png?v=1' }
  const home = homeJsonLd({ site: SITE, version: '9.9.9', ...seo })
  const g = home['@graph'], t = (k) => g.find((n) => n['@type'] === k)
  check('schema.org, one graph', home['@context'] === 'https://schema.org' && Array.isArray(g))
  check('the organisation is Proof of Stock, reachable at hello@ only, with a raster logo', t('Organization').name === 'Proof of Stock' && t('Organization').email === CONTACT_EMAIL && t('Organization').contactPoint.email === CONTACT_EMAIL && t('Organization').logo.url === seo.logo && CONTACT_EMAIL === 'hello@proofofstock.com')
  check('the site is also known as proofofstock, the name people search for (SEO structure, 12.12)', t('WebSite').alternateName.includes('proofofstock') && t('WebSite').url === SITE + '/')
  check('the site, the organisation and the app share one name, the old product name gone', t('WebSite').name === 'Proof of Stock' && t('WebApplication').name === 'Proof of Stock' && t('SoftwareApplication').name === 'Proof of Stock MCP server' && !JSON.stringify(home).includes('Stock Token Passport'))
  check('the web app: free, its version, the preview image', t('WebApplication').softwareVersion === '9.9.9' && t('WebApplication').offers.price === '0' && t('WebApplication').image === seo.image)
  check('the MCP server is its own application, pointing at its tools reference', t('SoftwareApplication').url === SITE + '/mcp' && t('SoftwareApplication').softwareHelp.url === SITE + '/docs/reference/tools.md')
  check('every @id reference resolves inside the graph', (() => { const ids = new Set(g.map((n) => n['@id'])); const refs = JSON.stringify(home).match(/\{"@id":"[^"]+"\}/g) || []; return refs.length > 0 && refs.every((r) => ids.has(JSON.parse(r)['@id'])) })())
  const all = JSON.stringify([home, docJsonLd({ site: SITE, url: SITE + '/docs/legal.md', title: 'Legal', description: 'd', version: '1', ...seo }), pageJsonLd({ site: SITE, url: SITE + '/status', title: 'S', description: 'd', logo: seo.logo })])
  check('no address but hello@proofofstock.com appears in any graph', (all.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).every((e) => e === CONTACT_EMAIL))
  const doc = docJsonLd({ site: SITE, url: SITE + '/docs/legal.md', title: 'x'.repeat(200), description: 'd', version: '1', ...seo })
  check('a docs page is a TechArticle with a headline search engines accept', doc['@graph'].some((n) => n['@type'] === 'TechArticle' && n.headline.length === 110 && n.url === SITE + '/docs/legal.md'))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
