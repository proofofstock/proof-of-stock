// apps/stocks-seo.mjs: what the site tells search engines, AI crawlers and agents about itself: robots.txt, the
// sitemap, and the JSON-LD that names the organisation, the site, the web app and the MCP server.
//
// Pure: the server (apps/stocks-web.mjs) passes in what it holds (origin, docs, registry symbols, release date).
//
// ⚠ THE ONLY CONTACT IS hello@proofofstock.com, and the only profiles the project's own (PROFILES). No person, host or
//   other project is named here.

import { SITE_NAME, SITE_DESCRIPTION } from '../evm/core/stocks/page-meta.mjs'

export const CONTACT_EMAIL = 'hello@proofofstock.com'
// The project's own profiles (owner, 11.11): shown in the footer and as the organisation's sameAs.
export const PROFILES = Object.freeze(['https://x.com/proofofstock', 'https://t.me/proofofstockchannel'])

/** The crawlers named in robots.txt, by company: search, AI training and AI answer-time fetchers. */
export const AI_CRAWLERS = Object.freeze([
  ['OpenAI', ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User']],
  ['Anthropic', ['ClaudeBot', 'Claude-SearchBot', 'Claude-User']],
  ['Google', ['Googlebot', 'Google-Extended', 'GoogleOther']],
  ['Perplexity', ['PerplexityBot', 'Perplexity-User']],
  ['Meta', ['meta-externalagent', 'meta-externalfetcher', 'FacebookBot']],
  ['Apple', ['Applebot', 'Applebot-Extended']],
  ['Amazon', ['Amazonbot']],
  ['Mistral', ['MistralAI-User']],
  ['Microsoft', ['bingbot']],
  ['Common Crawl', ['CCBot']],
  ['DuckDuckGo', ['DuckAssistBot']],
  ['Cohere', ['cohere-ai']],
])

/**
 * Crawl everything a person reads; keep the JSON API and the MCP endpoint out. `/verify` is the JSON lookup (the page
 * for a token is `/?chain=…&address=…`). The API answers also carry X-Robots-Tag: noindex, for a crawler that ignores
 * this file.
 * @param {string} site  origin plus public path, e.g. https://proofofstock.com
 * @param {string} [path] the public path alone ('' in production)
 */
/**
 * /.well-known/security.txt (RFC 9116): where to report a vulnerability. Expires a year ahead of each answer, so it is
 * never stale; once the source is public it also names GitHub's private reporting and the policy (SECURITY.md).
 */
export function securityTxt (site, sourceUrl, now) {
  const expires = new Date(now + 365 * 864e5)
  expires.setUTCHours(0, 0, 0, 0)
  return [
    `Contact: mailto:${CONTACT_EMAIL}`,
    ...(sourceUrl ? [`Contact: ${sourceUrl}/security/advisories/new`] : []),
    `Expires: ${expires.toISOString().replace('.000Z', 'Z')}`,
    'Preferred-Languages: en',
    `Canonical: ${site}/.well-known/security.txt`,
    ...(sourceUrl ? [`Policy: ${sourceUrl}/blob/main/SECURITY.md`] : []),
    '',
  ].join('\n')
}

export function robotsTxt (site, path = '') {
  const rules = [`Allow: ${path}/`, `Disallow: ${path}/api/`, `Disallow: ${path}/mcp`, `Disallow: ${path}/verify`]
  return [
    '# Proof of Stock: pages, docs, /llms.txt and /llms-full.txt are open to every crawler and agent.',
    '# The JSON API and the MCP endpoint are for programs: see /docs/reference/http-api.md and /mcp.',
    '',
    '# Search and AI crawlers, named so a rule written for one of them elsewhere never closes this site to it.',
    '# A crawler that finds its own name here follows this group and not the * group, so both carry the same rules.',
    ...AI_CRAWLERS.flatMap(([org, agents]) => [`# ${org}`, ...agents.map((a) => `User-agent: ${a}`)]),
    ...rules,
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

/** The canonical web address of a docs file: README.md is the docs home. */
export const docUrl = (site, rel) => rel === 'README.md' ? `${site}/docs/` : `${site}/docs/${rel}`

/** The site's sections, in the order of the header and the footer: the pages a search result may show as sitelinks. */
export const MAIN_SECTIONS = Object.freeze(['/', '/now', '/impostors', '/demo', '/docs/', '/api', '/history', '/status'])
/** The sections whose content changes with the chain, not with a release: their lastmod is the day the sitemap is built. */
const LIVE_SECTIONS = new Set(['/now', '/impostors', '/history', '/status'])
/**
 * The docs a search result should lead to: how to connect, the reference, the how-tos an agent needs before it buys, and
 * how we work. The rest (the changelog, the legal page, the narrower how-tos) stays linked from the docs and crawlable,
 * but out of the sitemap, so the sitemap names the site's structure rather than every file (SEO structure, 12.12).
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
  'explanation/how-it-works.md',
  'explanation/methodology.md',
  'explanation/threat-model.md',
])

/**
 * Every page worth a search result: the site's sections first (MAIN_SECTIONS, each with a lastmod), the key docs, and
 * one page per share that has an issuer-listed token (/token/NVDA). No URL carries a query: a passport by its short link
 * (?base=NVDAc) is a view of the home, and its share's /token page is the page of its own (SEO structure, 12.12).
 * The listed tickers come from the registries already in memory; an unlisted address is not a page of its own.
 * @param {object} p
 * @param {string} p.site
 * @param {Iterable<string>} p.docs      docs keys (README.md, how-to/x.md, …): only those in SITEMAP_DOCS are listed
 * @param {string|null} [p.released]     YYYY-MM-DD of this version: the home, the docs, /demo and /api change only with a release
 * @param {string|null} [p.today]        YYYY-MM-DD the sitemap is built: the lastmod of the live sections
 * @param {Iterable<string>} [p.tickers]  the shares the issuers list, one ticker page each (/token/NVDA)
 */
export function sitemapUrls ({ site, docs, released = null, today = null, tickers = [] }) {
  const have = new Set(docs)
  return [
    ...MAIN_SECTIONS.filter((p) => p !== '/docs/' || have.has('README.md'))
      .map((p) => ({ loc: site + p, lastmod: LIVE_SECTIONS.has(p) ? today : released })),
    ...SITEMAP_DOCS.filter((k) => have.has(k)).map((k) => ({ loc: docUrl(site, k), lastmod: released })),
    ...[...new Set(tickers)].filter(Boolean).sort().map((t) => ({ loc: `${site}/token/${encodeURIComponent(t)}` })),
  ].filter((u) => !u.loc.includes('?'))
}

/** The nodes every page shares, so its own node can point at them by @id. */
function siteNodes (site, { logo }) {
  return [
    {
      '@type': 'Organization', '@id': `${site}/#organization`, name: SITE_NAME, url: `${site}/`, email: CONTACT_EMAIL,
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

/** A docs page: a technical article in the site's documentation. */
export function docJsonLd ({ site, url, title, description, logo, image, version }) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteNodes(site, { logo }),
      {
        '@type': 'TechArticle', '@id': `${url}#article`, headline: String(title).slice(0, 110), description, url, image, inLanguage: 'en',
        version, isPartOf: { '@id': `${site}/#website` }, publisher: { '@id': `${site}/#organization` }, author: { '@id': `${site}/#organization` },
      },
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
