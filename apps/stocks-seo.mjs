// apps/stocks-seo.mjs: what the site tells search engines, AI crawlers and agents about itself: robots.txt, the
// sitemap, and the JSON-LD that names the organisation, the site, the web app and the MCP server.
//
// Pure: the server (apps/stocks-web.mjs) passes in what it holds (origin, docs, registry symbols, release date).
//
// ⚠ THE ONLY CONTACT IS hello@proofofstock.com, and the only profiles the project's own (PROFILES). No person, host or
//   other project is named here.

import { SITE_NAME, SITE_DESCRIPTION, SITE_HEADLINE } from '../evm/core/stocks/page-meta.mjs'

export const CONTACT_EMAIL = 'hello@proofofstock.com'
// The project's own profiles (owner, 11.11): shown in the footer and as the organisation's sameAs.
export const PROFILES = Object.freeze(['https://x.com/proofofstock', 'https://t.me/proofofstockchannel'])

/**
 * Search and answer crawlers, by company: they index pages, or fetch one for a person who asked an assistant. They
 * read the pages (owner, 21.12: answer engines cite us, and that is how an agent finds us).
 */
export const ANSWER_CRAWLERS = Object.freeze([
  ['OpenAI', ['OAI-SearchBot', 'ChatGPT-User']],
  ['Anthropic', ['Claude-SearchBot', 'Claude-User']],
  ['Google', ['Googlebot']],
  ['Perplexity', ['PerplexityBot', 'Perplexity-User']],
  ['Meta', ['meta-externalfetcher']],
  ['Apple', ['Applebot']],
  ['Mistral', ['MistralAI-User']],
  ['Microsoft', ['bingbot']],
  ['DuckDuckGo', ['DuckAssistBot']],
])

/**
 * Crawlers that collect pages to train models, by company. robots.txt refuses them (owner, 21.12), on top of the TDM
 * reservation: the data is reserved from training (docs/legal.md#use-of-our-data). ⚠ A TOKEN HERE MUST NEVER BE ONE
 * THAT SEARCH OR AN ANSWER DEPENDS ON: Googlebot, bingbot, Applebot and the *-SearchBot / *-User names stay in
 * ANSWER_CRAWLERS. Google-Extended and Applebot-Extended are control tokens: they stop training use and leave search.
 */
export const TRAINING_CRAWLERS = Object.freeze([
  ['OpenAI', ['GPTBot']],
  ['Anthropic', ['ClaudeBot', 'anthropic-ai']],
  ['Google', ['Google-Extended', 'GoogleOther']],
  ['Apple', ['Applebot-Extended']],
  ['Meta', ['meta-externalagent', 'FacebookBot']],
  ['Amazon', ['Amazonbot']],
  ['Common Crawl', ['CCBot']],
  ['Cohere', ['cohere-ai', 'cohere-training-data-crawler']],
  ['Diffbot', ['Diffbot']],
  ['Others', ['omgili', 'omgilibot', 'ImagesiftBot', 'Timpibot']],
])

/**
 * The crawlers of Chinese search and AI companies, by company. Refused like the training group (owner, 21.12): the site
 * has no Chinese audience, so a Baidu, Sogou, 360 or Shenma search result is no reach, and the model makers among them
 * collect pages to train. Each token below is one its operator or a crawler directory publishes; none is guessed.
 * Sources: Kimi crawlers page https://www.kimi.com/policies/kimi-crawlers (KimiBot trains, Kimi-SearchBot indexes,
 * Kimi-User acts for a user); 360 search robots page https://www.so.com/help/help_3_2.html (360Spider, -Image, -Video);
 * Baidu spider page https://www.baidu.com/search/spider.html (Baiduspider; a plain web search crawler, refused only
 * because we have no Chinese audience); Sogou webmaster page https://www.sogou.com/docs/help/webmasters.htm (its
 * crawler is called "sogou spider" and "Sogou web spider"; the token written is `Sogou`, since a product token takes no spaces, RFC 9309); Petal webmaster page https://webmaster.petalsearch.com/site/petalbot (PetalBot);
 * Known Agents / Dark Visitors directories (https://knownagents.com/agents/bytespider, /tiktokspider, /yisouspider,
 * /chatglm-spider, https://darkvisitors.com/agents/deepseekbot) for Bytespider and TikTokSpider (ByteDance),
 * YisouSpider (Shenma), ChatGLM-Spider (Zhipu) and DeepSeekBot. Not listed, for want of a published token: Alibaba's
 * ⚠ RFC 9309 product tokens hold only letters, `_` and `-`. 360Spider, 360Spider-Image and 360Spider-Video carry
 * digits: 360 publishes them so, and a strict parser may discard those lines. That is the best robots.txt can do for
 * them; the test exempts exactly these
 * three, by name. Every other token matches the grammar.
 * Qwen and Baidu's ERNIE crawlers (only third-party reports of an ERNIEBot string, unconfirmed by Baidu).
 */
export const CHINESE_CRAWLERS = Object.freeze([
  ['ByteDance', ['Bytespider', 'TikTokSpider']],
  ['Huawei', ['PetalBot']],
  ['Baidu', ['Baiduspider']],
  ['Sogou', ['Sogou']],
  ['Qihoo 360', ['360Spider', '360Spider-Image', '360Spider-Video']],
  ['Alibaba Shenma', ['YisouSpider']],
  ['Zhipu AI', ['ChatGLM-Spider']],
  ['Moonshot AI', ['KimiBot', 'Kimi-SearchBot', 'Kimi-User']],
  ['DeepSeek', ['DeepSeekBot']],
])

/** Every named crawler: answer, training, then Chinese. */
export const AI_CRAWLERS = Object.freeze([...ANSWER_CRAWLERS, ...TRAINING_CRAWLERS, ...CHINESE_CRAWLERS])

/**
 * Crawl everything a person reads (search and answer crawlers); keep the JSON API and the MCP endpoint out. `/verify` is the JSON lookup (the page
 * for a token is `/?chain=…&address=…`). The API answers also carry X-Robots-Tag: noindex, for a crawler that ignores
 * this file.
 * @param {string} site  origin plus public path, e.g. https://proofofstock.com
 * @param {string} [path] the public path alone ('' in production)
 */
/**
 * /.well-known/security.txt (RFC 9116): where to report a vulnerability. Expires a year ahead of each answer, so it is
 * never stale; once the source is public it also names GitHub's private reporting. Its Policy is /security, SECURITY.md
 * as the site serves it (owner, 20.12); when the server could not load SECURITY.md (`page: false`), /security answers
 * 404, so the Policy falls back to the file on GitHub, or is left out (outside review of #696).
 */
export function securityTxt (site, sourceUrl, now, { page = true } = {}) {
  const expires = new Date(now + 365 * 864e5)
  expires.setUTCHours(0, 0, 0, 0)
  return [
    `Contact: mailto:${CONTACT_EMAIL}`,
    ...(sourceUrl ? [`Contact: ${sourceUrl}/security/advisories/new`] : []),
    `Expires: ${expires.toISOString().replace('.000Z', 'Z')}`,
    'Preferred-Languages: en',
    `Canonical: ${site}/.well-known/security.txt`,
    ...(page ? [`Policy: ${site}/security`] : sourceUrl ? [`Policy: ${sourceUrl}/blob/main/SECURITY.md`] : []),
    '',
  ].join('\n')
}

export function robotsTxt (site, path = '') {
  const rules = [`Allow: ${path}/`, `Disallow: ${path}/api/`, `Disallow: ${path}/mcp`, `Disallow: ${path}/verify`]
  const names = (list) => list.flatMap(([org, agents]) => [`# ${org}`, ...agents.map((a) => `User-agent: ${a}`)])
  return [
    '# Proof of Stock: pages, docs, /llms.txt and /llms-full.txt are open to search and answer crawlers and to agents.',
    '# The JSON API and the MCP endpoint are for programs: see /docs/reference/http-api.md and /mcp.',
    '# Crawlers that collect pages to train models, and the Chinese search and AI crawlers, are refused below; the data is also reserved from training',
    '# (tdm-reservation header, /.well-known/tdmrep.json, /docs/legal.md#use-of-our-data).',
    '',
    '# GROUP 1 of 3: search and answer crawlers (index pages, or fetch one for a person who asked). Allowed.',
    '# Named, so a rule written for one of them elsewhere never closes this site to it. A crawler that finds its own',
    '# name here follows this group and not the * group, so both carry the same rules.',
    ...names(ANSWER_CRAWLERS),
    ...rules,
    '',
    '# GROUP 2 of 3: crawlers that collect pages to train models. Refused.',
    ...names(TRAINING_CRAWLERS),
    `Disallow: ${path}/`,
    '',
    '# GROUP 3 of 3: Chinese search and AI crawlers (Baidu, Sogou, 360, Shenma, Huawei, ByteDance, Zhipu, Moonshot, DeepSeek).',
    '# Refused: the site has no Chinese audience, and the model makers among them collect pages to train.',
    '# 360Spider names carry digits as 360 publishes them: a strict RFC 9309 parser may ignore those lines.',
    ...names(CHINESE_CRAWLERS),
    `Disallow: ${path}/`,
    '',
    'User-agent: *',
    ...rules,
    '',
    `Sitemap: ${site}/sitemap.xml`,
    '',
  ].join('\n')
}

const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&apos;' })[c])

/** @param {{ loc: string, lastmod?: string|null }[]} urls */
export function sitemapXml (urls) {
  const seen = new Set()
  const rows = urls.filter((u) => u && u.loc && !seen.has(u.loc) && seen.add(u.loc))
    .map((u) => `  <url><loc>${xml(u.loc)}</loc>${u.lastmod ? `<lastmod>${xml(u.lastmod)}</lastmod>` : ''}</url>`)
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...rows, '</urlset>', ''].join('\n')
}

/**
 * The most URLs one sitemap file carries before the sitemap becomes an index of parts. The protocol allows 50,000 and
 * 50 MB; a part this small stays quick to build and to read, and a crawler fetches only the parts whose lastmod moved.
 */
export const SITEMAP_PART_MAX = 1000

/**
 * The sitemap as files: one urlset while it fits in SITEMAP_PART_MAX URLs, else an index (served at /sitemap.xml, the
 * address robots.txt names) of parts served at /sitemap-<n>.xml, each with the newest lastmod of its own URLs.
 * @param {string} site
 * @param {{ loc: string, lastmod?: string|null }[]} urls
 * @param {number} [max]
 * @returns {{ index: string|null, parts: string[] }}  without an index, parts[0] is the whole sitemap
 */
export function sitemapFiles (site, urls, max = SITEMAP_PART_MAX) {
  const seen = new Set()
  const list = urls.filter((u) => u && u.loc && !seen.has(u.loc) && seen.add(u.loc))
  if (list.length <= max) return { index: null, parts: [sitemapXml(list)] }
  const chunks = []
  for (let i = 0; i < list.length; i += max) chunks.push(list.slice(i, i + max))
  const newest = (c) => c.map((u) => u.lastmod || '').sort().pop() || null
  const index = ['<?xml version="1.0" encoding="UTF-8"?>', '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...chunks.map((c, i) => `  <sitemap><loc>${xml(`${site}/sitemap-${i + 1}.xml`)}</loc>${newest(c) ? `<lastmod>${xml(newest(c))}</lastmod>` : ''}</sitemap>`),
    '</sitemapindex>', ''].join('\n')
  return { index, parts: chunks.map(sitemapXml) }
}

/** The canonical web address of a docs file: README.md is the docs home. */
export const docUrl = (site, rel) => rel === 'README.md' ? `${site}/docs/` : `${site}/docs/${rel}`

/** The site's sections, in the order of the header and the footer: the pages a search result may show as sitelinks. */
export const MAIN_SECTIONS = Object.freeze(['/', '/now', '/impostors', '/demo', '/docs/', '/api', '/history', '/status'])
/** The sections whose content changes with the chain, not with a release: their lastmod is the day the sitemap is built. */
const LIVE_SECTIONS = new Set(['/now', '/history', '/status'])
/**
 * The other pages a person reads that change only with a release: the wallet scan, the agent test's explainer, the
 * widget page and the privacy policy, pricing, the terms and the security policy (the
 * agent test's result pages are noindex and stay out). There is no /terminal page (the terminal is the home's #terminal)
 * and no case page without a query (/impostors?token=…), so neither is listed.
 */
export const RELEASE_PAGES = Object.freeze(['/scan', '/agent-test', '/widget', '/privacy', '/pricing', '/terms', '/security', '/integrators', '/about'])
/** Pages outside the sections whose content changes every day (the track record hub, computed live): lastmod is the build day. */
export const LIVE_PAGES = Object.freeze(['/record', '/desk'])
/**
 * The docs a search result should lead to: how to connect, the reference, the how-tos an agent needs before it buys, and
 * how we work. The changelog and the legal page stay linked from the docs and crawlable, but out of the sitemap, so the
 * sitemap names the site's pages rather than every file (SEO structure, 12.12). Every public how-to and explanation is
 * listed since 17.12 (search work): each answers a question somebody types.
 */
export const SITEMAP_DOCS = Object.freeze([
  'tutorials/connect-an-agent.md',
  'reference/tools.md',
  'reference/http-api.md',
  'reference/passport.md',
  'how-to/check-before-buy.md',
  'how-to/re-check-before-signing.md',
  'how-to/compare-venues.md',
  'how-to/test-your-agent.md',
  'how-to/check-us.md',
  'how-to/check-before-listing.md',
  'how-to/embed-a-badge.md',
  'how-to/keep-a-receipt.md',
  'how-to/pay-per-call.md',
  'how-to/alert-on-gap.md',
  'how-to/subscribe-to-signals.md',
  'how-to/verify-an-anchor.md',
  'explanation/how-it-works.md',
  'explanation/methodology.md',
  'explanation/threat-model.md',
  'explanation/history-dataset.md',
])

/** A YYYY-MM-DD no later than `today`: a lastmod in the future is a bug, and a search engine learns to ignore the field. */
export const notAfter = (d, today) => (d && today && d > today ? today : d || null)

/**
 * Every page worth a search result: the site's sections first (MAIN_SECTIONS, each with a lastmod), the other pages,
 * the guides, the key docs, and one page per share that has an issuer-listed token (/token/NVDA). No URL carries a
 * query: a passport by its short link (?base=NVDAc) is a view of the home, and its share's /token page is the page of
 * its own (SEO structure, 12.12). The listed tickers come from the registries already in memory; an unlisted address is
 * not a page of its own.
 *
 * ⚠ A LASTMOD IS WHEN THE PAGE CHANGED, NEVER WHEN THE SITEMAP WAS BUILT (search work, 17.12). A token page's is the day
 *   its issuer listing or verdict last changed (apps/stocks-token-lastmod.mjs), the impostor report's the day its
 *   newest look-alike was first seen, a guide's the day it was checked. Only the pages that change all day (/now,
 *   /history, /status) carry the build day. A page with no known date carries none rather than a made-up one.
 * @param {object} p
 * @param {string} p.site
 * @param {Iterable<string>} p.docs      docs keys (README.md, how-to/x.md, …): only those in SITEMAP_DOCS are listed
 * @param {string|null} [p.released]     YYYY-MM-DD of this version: the home, the docs, /demo and /api change only with a release
 * @param {string|null} [p.today]        YYYY-MM-DD the sitemap is built: the lastmod of the live sections, and the latest any lastmod may be
 * @param {Iterable<string>} [p.tickers]  the shares the issuers list, one ticker page each (/token/NVDA)
 * @param {Map<string, string>|null} [p.tokenDates]  ticker → YYYY-MM-DD its listing or verdict last changed
 * @param {string|null} [p.impostorsAt]  YYYY-MM-DD the newest published look-alike was first seen (null: the build day)
 * @param {{ path: string, lastmod: string|null }[]} [p.guides]  the guides' paths (/guides/x) and the day each was checked
 * @param {{ path: string, lastmod: string|null }[]} [p.articles]  the published articles' paths (/articles/x) and the day each was updated
 */
export function sitemapUrls ({ site, docs, released = null, today = null, tickers = [], tokenDates = null, impostorsAt = null, guides = [], articles = [], digest = [] }) {
  const have = new Set(docs)
  const sectionDate = (p) => (LIVE_SECTIONS.has(p) ? today : p === '/impostors' ? impostorsAt || today : released)
  return [
    ...MAIN_SECTIONS.filter((p) => p !== '/docs/' || have.has('README.md'))
      .map((p) => ({ loc: site + p, lastmod: sectionDate(p) })),
    // /security only where the docs carry SECURITY.md, as security.txt's Policy (outside review of #696).
    ...RELEASE_PAGES.filter((p) => p !== '/security' || have.has('security.md')).map((p) => ({ loc: site + p, lastmod: released })),
    ...LIVE_PAGES.map((p) => ({ loc: site + p, lastmod: today })),
    ...guides.map((g) => ({ loc: site + g.path, lastmod: g.lastmod || null })),
    ...articles.map((a) => ({ loc: site + a.path, lastmod: a.lastmod || null })),
    // The weekly digest: its index while one issue is published, dated by the newest, and each issue by its own day.
    ...(digest.length ? [{ loc: `${site}/impostors/digest`, lastmod: [...digest].sort().pop() }] : []),
    ...digest.map((d) => ({ loc: `${site}/impostors/digest/${d}`, lastmod: d })),
    ...SITEMAP_DOCS.filter((k) => have.has(k)).map((k) => ({ loc: docUrl(site, k), lastmod: released })),
    ...[...new Set(tickers)].filter(Boolean).sort().map((t) => ({ loc: `${site}/token/${encodeURIComponent(t)}`, lastmod: (tokenDates && tokenDates.get(t)) || null })),
  ].filter((u) => !u.loc.includes('?')).map((u) => ({ ...u, lastmod: notAfter(u.lastmod, today) }))
}

/**
 * What the organisation knows about, as an answer engine reads it from its Organization (SEO, 23.12): the subjects the
 * site's own pages already cover, named in their words. No new claim: each one is a section, a doc or a guide.
 */
export const KNOWS_ABOUT = Object.freeze([
  'Tokenized stocks',
  'Real-world assets (RWA) on chain',
  'Issuer registries of tokenized stocks',
  'Look-alike and impostor tokens',
  'Pre-trade checks for AI agents',
  'Swap dry runs before signing',
  'Model Context Protocol (MCP) servers',
  'x402 payments',
  'Base',
  'Robinhood Chain',
])

/** The nodes every page shares, so its own node can point at them by @id. */
function siteNodes (site, { logo }) {
  return [
    {
      '@type': 'Organization', '@id': `${site}/#organization`, name: SITE_NAME, url: `${site}/`, email: CONTACT_EMAIL,
      slogan: SITE_HEADLINE, knowsAbout: [...KNOWS_ABOUT],
      logo: { '@type': 'ImageObject', url: logo, width: 512, height: 512 },
      contactPoint: { '@type': 'ContactPoint', email: CONTACT_EMAIL, contactType: 'customer support', availableLanguage: 'en' },
      sameAs: [...PROFILES],
    },
    { '@type': 'WebSite', '@id': `${site}/#website`, name: SITE_NAME, alternateName: ['proofofstock', 'proofofstock.com', 'proofofstock.xyz'], url: `${site}/`, inLanguage: 'en', publisher: { '@id': `${site}/#organization` } },
  ]
}

/**
 * The home page: who runs it, the site, the web app and the MCP server for agents.
 * @param {object} p
 * @param {string} p.site
 * @param {string} p.version
 * @param {string} p.image   the preview image URL
 * @param {string} p.logo    the 512×512 logo URL
 */
export function homeJsonLd ({ site, version, image, logo }) {
  const org = { '@id': `${site}/#organization` }
  const free = { '@type': 'Offer', price: '0', priceCurrency: 'USD' }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteNodes(site, { logo }),
      {
        '@type': 'WebApplication', '@id': `${site}/#app`, name: SITE_NAME, url: `${site}/`, description: SITE_DESCRIPTION, image,
        applicationCategory: 'FinanceApplication', operatingSystem: 'Any (web browser)', browserRequirements: 'Requires JavaScript',
        softwareVersion: version, isAccessibleForFree: true, offers: free, publisher: org, inLanguage: 'en',
        featureList: [
          'Issuer registry proof: is this contract the issuer\'s tokenized stock (Coinbase on Base), by the list\'s hash',
          'Quotes at your size on Base: Aerodrome\'s quoter at a named block, and KyberSwap beside it',
          'A dry run of the very swap with a wallet address, unsigned and never sent',
          'Spending limits held in the agent\'s own code by the guard npm package',
          'Issuer reference price with its age, against the NYSE calendar',
          'On-chain premium of the deepest pool, by US market session',
          'Impostor list: tokens that copy a listed symbol or the issuer\'s naming',
        ],
        isPartOf: { '@id': `${site}/#website` },
      },
      {
        '@type': 'SoftwareApplication', '@id': `${site}/#mcp`, name: `${SITE_NAME} MCP server`, url: `${site}/mcp`,
        description: 'The pre-trade layer for AI agents buying tokenized stocks, as a public read-only Model Context Protocol server (Streamable HTTP, no key): prove a token against the issuer registry, quote a buy at its size, dry-run the swap unsigned. It never trades and never signs anything for a caller.',
        applicationCategory: 'DeveloperApplication', operatingSystem: 'Any', softwareVersion: version, isAccessibleForFree: true, offers: free,
        softwareHelp: { '@type': 'CreativeWork', url: `${site}/docs/reference/tools.md` }, publisher: org,
      },
    ],
  }
}

/**
 * A docs page: a technical article in the site's documentation.
 *
 * SEO T4 (22.12): `dateModified` is the day of the release the page came with (the same as its sitemap lastmod), never
 * the day the server started; with no release date there is none. There is no datePublished: we do not keep one. The
 * `crumbs` are the trail the page shows above its title (apps/stocks-docs.mjs crumbsOf), as a BreadcrumbList.
 * @param {object} p
 * @param {string|null} [p.dateModified]  YYYY-MM-DD
 * @param {{ name: string, url: string }[]|null} [p.crumbs]
 */
export function docJsonLd ({ site, url, title, description, logo, image, version, dateModified = null, crumbs = null }) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dateModified || '') ? dateModified : null
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteNodes(site, { logo }),
      {
        '@type': 'TechArticle', '@id': `${url}#article`, headline: String(title).slice(0, 110), description, url, image, inLanguage: 'en',
        version, ...(day ? { dateModified: day } : {}),
        isPartOf: { '@id': `${site}/#website` }, publisher: { '@id': `${site}/#organization` }, author: { '@id': `${site}/#organization` },
      },
      ...(crumbs && crumbs.length ? [{
        '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`,
        itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })),
      }] : []),
    ],
  }
}

/**
 * A ticker page (/token/<TICKER>, apps/stocks-token-page.mjs): the web page with the time of its data, its breadcrumb,
 * and its questions as a FAQPage. The questions are the ones the page shows, in the same words (tokenFaq).
 * @param {object} p
 * @param {string} p.site
 * @param {string} p.url
 * @param {string} p.ticker
 * @param {string} p.title
 * @param {string} p.description
 * @param {string} p.logo
 * @param {{ q: string, a: string }[]} p.faq
 * @param {string|null} p.dateModified  ISO time of the newest data behind the page
 */
export function tokenJsonLd ({ site, url, ticker, title, description, logo, faq = [], dateModified = null }) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteNodes(site, { logo }),
      {
        '@type': 'WebPage', '@id': `${url}#page`, name: title, description, url, inLanguage: 'en',
        ...(dateModified ? { dateModified } : {}),
        isPartOf: { '@id': `${site}/#website` }, publisher: { '@id': `${site}/#organization` }, breadcrumb: { '@id': `${url}#breadcrumb` },
        ...(faq.length ? { mainEntity: { '@id': `${url}#faq` } } : {}),
      },
      {
        '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${site}/` },
          { '@type': 'ListItem', position: 2, name: ticker, item: url },
        ],
      },
      ...(faq.length ? [{
        '@type': 'FAQPage', '@id': `${url}#faq`,
        mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
      }] : []),
    ],
  }
}

/**
 * A guide's text as the page reads it, for JSON-LD (outside review, 18.12): a [label](href) link is its label and a
 * `code` span its words, never the markup or a relative href an answer engine would quote as text.
 * @param {string} s
 */
export const plainText = (s) => String(s).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1').replace(/`([^`]+)`/g, '$1')

/**
 * A guide (/guides/<slug>, apps/stocks-guides.mjs): an Article, or a HowTo with its steps, with its breadcrumb and its
 * questions as a FAQPage, in the words the page shows. dateModified is the day it was checked, not the build time.
 * @param {object} p
 * @param {string} p.site
 * @param {string} p.url
 * @param {{ title: string, h1: string, description: string, checked: string, type?: 'Article'|'HowTo', steps?: { name: string, text: string }[], faq?: { q: string, a: string }[], terms?: { term: string, text: string }[] }} p.guide
 * @param {string} p.logo
 * @param {string} [p.image]
 */
export function guideJsonLd ({ site, url, guide, logo, image }) {
  const faq = guide.faq || []
  const org = { '@id': `${site}/#organization` }
  const main = guide.type === 'HowTo'
    ? { '@type': 'HowTo', '@id': `${url}#howto`, name: guide.h1, description: guide.description, url, inLanguage: 'en', ...(image ? { image } : {}),
        step: (guide.steps || []).map((s, i) => ({ '@type': 'HowToStep', position: i + 1, name: plainText(s.name), text: plainText(s.text), url: `${url}#step-${i + 1}` })) }
    : { '@type': 'Article', '@id': `${url}#article`, headline: String(guide.h1).slice(0, 110), description: guide.description, url, inLanguage: 'en', ...(image ? { image } : {}),
        author: org, publisher: org }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteNodes(site, { logo }),
      {
        '@type': 'WebPage', '@id': `${url}#page`, name: guide.title, description: guide.description, url, inLanguage: 'en', dateModified: guide.checked,
        isPartOf: { '@id': `${site}/#website` }, publisher: org, breadcrumb: { '@id': `${url}#breadcrumb` }, mainEntity: { '@id': main['@id'] },
      },
      { ...main, dateModified: guide.checked, isPartOf: { '@id': `${url}#page` } },
      {
        '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${site}/` },
          { '@type': 'ListItem', position: 2, name: 'Guides', item: `${site}/guides/` },
          { '@type': 'ListItem', position: 3, name: guide.h1, item: url },
        ],
      },
      ...(faq.length ? [{
        '@type': 'FAQPage', '@id': `${url}#faq`,
        mainEntity: faq.map((f) => ({ '@type': 'Question', name: plainText(f.q), acceptedAnswer: { '@type': 'Answer', text: plainText(f.a) } })),
      }] : []),
      // A glossary (guide.terms): each word a DefinedTerm at its own anchor, the same words as the page (guideTermId).
      ...(guide.terms && guide.terms.length ? [{
        '@type': 'DefinedTermSet', '@id': `${url}#terms`, name: guide.h1, url, inLanguage: 'en',
        hasDefinedTerm: guide.terms.map((t) => ({ '@type': 'DefinedTerm', '@id': `${url}#${guideTermId(t.term)}`, name: plainText(t.term),
          description: termText(t.text), url: `${url}#${guideTermId(t.term)}`, inDefinedTermSet: { '@id': `${url}#terms` } })),
      }] : []),
    ],
  }
}

/**
 * An article (/articles/<slug>, apps/stocks-articles.mjs): an Article with the day it was first published and the day
 * its text last changed, its page and its breadcrumb.
 * @param {object} p
 * @param {string} p.site
 * @param {string} p.url
 * @param {{ title: string, h1: string, description: string, published: string, updated: string }} p.article
 * @param {string} p.logo
 * @param {string} [p.image]
 */
export function articleJsonLd ({ site, url, article, logo, image }) {
  const org = { '@id': `${site}/#organization` }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteNodes(site, { logo }),
      {
        '@type': 'WebPage', '@id': `${url}#page`, name: article.title, description: article.description, url, inLanguage: 'en', dateModified: article.updated,
        isPartOf: { '@id': `${site}/#website` }, publisher: org, breadcrumb: { '@id': `${url}#breadcrumb` }, mainEntity: { '@id': `${url}#article` },
      },
      {
        '@type': 'Article', '@id': `${url}#article`, headline: String(article.h1).slice(0, 110), description: article.description, url, inLanguage: 'en', ...(image ? { image } : {}),
        datePublished: article.published, dateModified: article.updated, author: org, publisher: org, isPartOf: { '@id': `${url}#page` },
      },
      {
        '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${site}/` },
          { '@type': 'ListItem', position: 2, name: 'Articles', item: `${site}/articles/` },
          { '@type': 'ListItem', position: 3, name: article.h1, item: url },
        ],
      },
    ],
  }
}

/**
 * A glossary word's sense for its DefinedTerm: the words, without a trailing sentence that is only a link to the page
 * that explains it ("[Pricing](/pricing)."), which as plain text would read as a stray title.
 * @param {string} s
 */
export const termText = (s) => plainText(String(s).replace(/(\s*\[[^\]]+\]\([^)\s]+\)\.)+\s*$/, ''))

/**
 * A glossary word's anchor: `term-` and its words in lower case, joined by dashes.
 * @param {string} term
 */
export const guideTermId = (term) => 'term-' + String(term).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/**
 * /about (apps/stocks-about-page.mjs): an AboutPage whose subject is the Organization, under the home in its breadcrumb.
 * @param {{ site: string, url: string, title: string, description: string, logo: string }} p
 */
export function aboutJsonLd ({ site, url, title, description, logo }) {
  const org = { '@id': `${site}/#organization` }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteNodes(site, { logo }),
      { '@type': 'AboutPage', '@id': `${url}#page`, name: title, description, url, inLanguage: 'en', isPartOf: { '@id': `${site}/#website` },
        publisher: org, about: org, mainEntity: org, breadcrumb: { '@id': `${url}#breadcrumb` } },
      {
        '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${site}/` },
          { '@type': 'ListItem', position: 2, name: 'About', item: url },
        ],
      },
    ],
  }
}

/** Any other page (/status, /history, a passport): a web page of the site. */
export function pageJsonLd ({ site, url, title, description, logo }) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteNodes(site, { logo }),
      { '@type': 'WebPage', '@id': `${url}#page`, name: title, description, url, inLanguage: 'en', isPartOf: { '@id': `${site}/#website` }, publisher: { '@id': `${site}/#organization` } },
    ],
  }
}
