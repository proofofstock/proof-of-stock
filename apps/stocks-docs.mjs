// apps/stocks-docs.mjs: the documentation as web pages: the markdown in docs/ rendered in a docs layout (top bar with
// search, catalogs with icons on the left, the article with its lede, contents on the right, previous / next at the end),
// with stable heading anchors (#field-premium).
//
// A browser gets HTML; an agent, curl or `?format=md` gets the markdown itself (apps/stocks-web.mjs decides). The docs
// are this repository's own files, but raw HTML in them is still not passed through: only `<a id="...">` anchors are,
// everything else is escaped. The only script is docs.js, the search box; the page reads fully without it.

import { Marked } from 'marked'
import { PROFILES } from './stocks-seo.mjs'
import { siteBar, tabOfDoc, siteFoot } from './stocks-nav.mjs'
import { isOurs, LIST_ORIGINS } from '../evm/core/stocks/receipt.mjs'
// Any page of ours: what a docs link is resolved against before its origin is compared.
const DOCS_BASE = LIST_ORIGINS[0] + '/docs/'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const slug = (s) => String(s).toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const titleOf = (md) => (String(md).match(/^#\s+(.+)$/m) || [])[1] || 'Untitled'
const plainTitle = (md) => titleOf(md).replace(/`/g, '')
const leadOf = (md) => (String(md).split('\n').find((l) => /^[A-Z][^|#`>\-*]/.test(l.trim()) && !/^v\d/.test(l.trim())) || '').trim().replace(/\s+/g, ' ').replace(/[*`]/g, '').slice(0, 160)
// The docs home is what a search result shows for the docs as a whole: its title says what is there, not the README's
// heading, and its description is a whole sentence, not its first line cut at 160 (SEO structure, 12.12).
export const DOCS_HOME_HEAD = Object.freeze({
  title: 'Docs: MCP tools, HTTP API and how-tos for agents · Proof of Stock',
  description: 'How an AI agent uses Proof of Stock before it buys a tokenized stock: the MCP tools and the HTTP API, with how-tos to prove a token, quote a size and dry-run.',
})
// The search box (docs.js), in the site bar's slot beside the tabs.
const SEARCH_BOX = '<label class="dx-search"><span class="ic ic-search" aria-hidden="true"></span><input id="dx-q" type="search" placeholder="Search" autocomplete="off" spellcheck="false" aria-label="Search the docs"><kbd>⌘K</kbd><div id="dx-res" class="dx-res" hidden></div></label>'
const HTTP = /^(GET|POST|PUT|DELETE|PATCH)\s+(\S+)$/

// The catalogs, in reading order, and the icon of each page (docs.css .ic-*). A page not listed falls back to "doc".
const SECTIONS = [
  { label: 'Overview', match: (k) => !k.includes('/') && k !== 'legal.md' && k !== 'security.md' && k !== 'changelog.md' },
  { label: 'Get started', match: (k) => k.startsWith('tutorials/') },
  { label: 'Guides', match: (k) => k.startsWith('how-to/') },
  { label: 'Reference', match: (k) => k.startsWith('reference/') && k.endsWith('.md') },
  { label: 'Understand', match: (k) => k.startsWith('explanation/') },
  { label: 'Legal', match: (k) => k === 'legal.md' || k === 'security.md' },
  { label: 'Releases', match: (k) => k === 'changelog.md' },
]
const ICON = {
  'README.md': 'home', 'tutorials/connect-an-agent.md': 'plug', 'how-to/check-before-listing.md': 'shield', 'how-to/check-before-buy.md': 'shield', 'how-to/alert-on-gap.md': 'bell',
  'how-to/compare-venues.md': 'scale', 'reference/passport.md': 'id', 'reference/tools.md': 'terminal', 'reference/http-api.md': 'globe',
  'explanation/methodology.md': 'bulb', 'legal.md': 'doc', 'security.md': 'shield', 'changelog.md': 'doc',
}
const SHORT = {
  'tutorials/connect-an-agent.md': 'Connect an agent', 'how-to/check-before-listing.md': 'Check before listing', 'how-to/check-before-buy.md': 'Check before a buy', 'how-to/alert-on-gap.md': 'Alert on a gap',
  'how-to/compare-venues.md': 'Compare venues', 'reference/passport.md': 'The passport', 'reference/tools.md': 'MCP tools', 'reference/http-api.md': 'HTTP API',
  'explanation/methodology.md': 'How we check', 'how-to/check-us.md': 'Proofs', 'legal.md': 'Legal', 'security.md': 'Security', 'changelog.md': 'Changelog',
}
// What were tabs in the site bar until 09.12 (Methodology, Proofs, API) are reached from the docs: in the sidebar under
// these names, and as the three cards on the docs home. The API reference is the /api page, outside docs/, so the
// Reference section carries a link to it after the docs pages of its own.
const API_PAGE = Object.freeze({ label: 'API reference', href: 'api' })
const ORDER = ['README.md', 'tutorials/connect-an-agent.md', 'how-to/check-before-listing.md', 'how-to/check-before-buy.md', 'how-to/alert-on-gap.md', 'how-to/compare-venues.md',
  'reference/passport.md', 'reference/tools.md', 'reference/http-api.md', 'explanation/methodology.md', 'legal.md', 'security.md']

/**
 * @param {object} p
 * @param {Map<string,string>} p.docs  path → markdown (apps/stocks-web.mjs loadDocs)
 * @param {string} p.version
 * @param {string} p.released
 * @param {{css:string, docsCss:string, docsJs:string}} p.assets  versioned asset paths, relative to the site root
 */
export function createDocsRenderer ({ docs, version, released, releasedIso = null, assets, sourceUrl = null }) {
  const pages = [...docs.keys()].filter((k) => k.endsWith('.md'))
  const rank = (k) => { const i = ORDER.indexOf(k); return i < 0 ? ORDER.length : i }
  const ordered = pages.slice().sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  const nav = SECTIONS.map((s) => ({ label: s.label, items: ordered.filter(s.match) })).filter((s) => s.items.length)
  const label = (k) => (k === 'README.md' ? 'Welcome' : plainTitle(docs.get(k)))
  const short = (k) => SHORT[k] || label(k) // the sidebar and the pager: two or three words, the full title on the page

  /**
   * Where a docs page sits (SEO T4, 22.12): the site, the docs, the page's catalog on the docs home, the page. One list
   * for both the trail a reader sees above the title and the BreadcrumbList in the page's JSON-LD, so the two cannot
   * differ. Each path is relative to the site's root ('' is the home); the docs home has no catalog step.
   * @param {string} rel
   * @returns {{ name: string, path: string }[]|null}
   */
  function crumbsOf (rel) {
    if (!docs.has(rel) || !rel.endsWith('.md')) return null
    const trail = [{ name: 'Proof of Stock', path: '' }, { name: 'Docs', path: 'docs/' }]
    if (rel === 'README.md') return trail
    const section = nav.find((s) => s.items.includes(rel))
    if (section && section.label !== 'Overview') trail.push({ name: section.label, path: `docs/#${slug(section.label)}` })
    trail.push({ name: short(rel), path: `docs/${rel}` })
    return trail
  }

  function render (rel) {
    const md = docs.get(rel)
    if (md == null || !rel.endsWith('.md')) return null
    const toc = []
    let sawH1 = false, sawLede = false
    const marked = new Marked({ gfm: true })
    marked.use({
      renderer: {
        heading ({ tokens, depth }) {
          const html = this.parser.parseInline(tokens)
          const id = slug(html)
          if (depth === 1) { sawH1 = true; return `<h1>${html}</h1>\n` }
          // The heading's text as words: the inline HTML marked made, its tags dropped and its entities read back, so
          // the contents escape it once (07.12: "&quot;issuer-listed&quot;" and "reference&#39;s" showed in the contents).
          if (depth === 2 || depth === 3) toc.push({ depth, id, text: html.replace(/<[^>]+>/g, '').replace(/&(quot|#39|lt|gt|amp);/g, (m, e) => ({ quot: '"', '#39': "'", lt: '<', gt: '>', amp: '&' })[e]) })
          // A heading that is only a code span is a function: an MCP tool (`find_stock_token`) or an HTTP route
          // (`GET /verify`). It is drawn as a signature, so tools stand out while scrolling.
          const only = tokens.length === 1 && tokens[0].type === 'codespan' ? tokens[0].text : null
          if (only && depth <= 3) {
            const m = only.match(HTTP)
            return `<h${depth} id="${id}" class="fn"><span class="fn-kind${m ? ' http' : ''}">${esc(m ? m[1] : 'tool')}</span><code class="fn-name">${esc(m ? m[2] : only)}</code><a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${depth}>\n`
          }
          return `<h${depth} id="${id}">${html}<a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${depth}>\n`
        },
        paragraph ({ tokens }) {
          const html = this.parser.parseInline(tokens)
          const plain = html.replace(/<[^>]+>/g, '').trim()
          if (/^v\d+\.\d+\.\d+ · /.test(plain)) return '' // the version line moves into the page header
          if (!plain) return html + '\n' // an anchor alone: no empty paragraph, and it is not the lede
          // The first paragraph after the title is the page's lede, set larger and quieter.
          if (sawH1 && !sawLede) { sawLede = true; return `<p class="lede">${html}</p>\n` }
          return `<p>${html}</p>\n`
        },
        blockquote ({ tokens }) {
          return `<div class="callout"><span class="ic ic-info" aria-hidden="true"></span><div>${this.parser.parse(tokens)}</div></div>\n`
        },
        html ({ text }) {
          // Only anchors pass: <a id="field-premium"></a>. Inside a paragraph marked hands over each tag on its own, so
          // the opening and the closing tag are each accepted alone. A text that is one HTML comment and nothing else is
          // dropped: the markers of the tables written from the code (scripts/docs/doc-tables.mjs). Anything else in the
          // markdown is shown as text, a comment with anything after it included.
          if (/^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/.test(text)) return ''
          return /^\s*(?:<a id="[a-z0-9_-]+">|<\/a>|<a id="[a-z0-9_-]+"><\/a>)\s*$/i.test(text) ? text.trim() : esc(text)
        },
        link ({ href, title, tokens }) {
          const text = this.parser.parseInline(tokens)
          // Only web, mail, relative and in-page links: a javascript: or data: link is shown as its text.
          if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^(https?|mailto):/i.test(href)) return text
          // Ours is either of our hosts by its exact origin (LIST_ORIGINS): a link to .com opens in the same tab before
          // and after the move, and a look-alike such as proofofstock.xyz.example.com is outside. The link is resolved
          // against a page of ours first, so //example.com and HTTPS://example.com are seen as the web links they are
          // (outside review of #275); a relative link resolves to ours and a mailto: link is no web link, as before.
          let resolved = null
          try { resolved = new URL(href, DOCS_BASE) } catch (_) { /* unparseable: shown as written, in place */ }
          const external = Boolean(resolved && /^https?:$/.test(resolved.protocol) && !isOurs(resolved.href))
          return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}${external ? ' target="_blank" rel="noopener noreferrer nofollow"' : ''}>${text}</a>`
        },
        table (token) {
          const head = token.header.map((c) => `<th${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</th>`).join('')
          const body = token.rows.map((r) => '<tr>' + r.map((c) => `<td${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</td>`).join('') + '</tr>').join('')
          return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>\n`
        },
        code ({ text, lang }) {
          return `<div class="code"><div class="code-bar"><span>${esc(lang || 'text')}</span></div><pre><code>${esc(text)}</code></pre></div>\n`
        },
      },
    })
    // X, Telegram and, once the repository is public, GitHub: the same icons and order as the site's footer.
    const ICON = { 'x.com': ['x', 'Proof of Stock on X'], 't.me': ['tg', 'Proof of Stock on Telegram'] }
    const socials = '<span class="dx-social" aria-label="News and source">' + PROFILES.map((u) => { const [k, label] = ICON[new URL(u).hostname]; return `<a class="dx-ic" href="${esc(u)}" target="_blank" rel="me noopener noreferrer" aria-label="${label}"><span class="i i-${k}" aria-hidden="true"></span></a>` }).join('') +
      (sourceUrl ? `<a class="dx-ic" href="${esc(sourceUrl)}" target="_blank" rel="me noopener noreferrer" aria-label="Proof of Stock source on GitHub"><span class="i i-gh" aria-hidden="true"></span></a>` : '') + '</span>'
    const up = rel.split('/').length - 1
    const toRoot = up ? '../'.repeat(up) : './'
    const site = toRoot + '../'
    const body = rel === 'README.md' ? home(site) : marked.parse(md)
    const href = (k) => (k === rel ? '#top' : toRoot + (k === 'README.md' ? '' : k))
    // The trail, the page itself last and not a link; the version and the day it was released, as a <time>.
    const trail = crumbsOf(rel).map((c, i, a) => i === a.length - 1
      ? `<li aria-current="page">${esc(c.name)}</li>`
      : `<li><a href="${esc(site + c.path)}">${esc(c.name)}</a></li>`).join('')
    const when = releasedIso ? `updated <time datetime="${esc(releasedIso)}">${esc(released)}</time>` : esc(released)
    const side = nav.map((s) => `<div class="side-sec"><div class="side-label">${esc(s.label)}</div>${s.items.map((k) =>
      `<a class="side-link${k === rel ? ' on' : ''}" href="${href(k)}"><span class="ic ic-${ICON[k] || 'doc'}" aria-hidden="true"></span>${esc(short(k))}</a>`).join('')}${s.label === 'Reference'
      ? `<a class="side-link" href="${esc(site + API_PAGE.href)}"><span class="ic ic-globe" aria-hidden="true"></span>${esc(API_PAGE.label)}</a>` : ''}</div>`).join('')
    const idx = ordered.indexOf(rel)
    const prev = idx > 0 ? ordered[idx - 1] : null, next = idx >= 0 && idx < ordered.length - 1 ? ordered[idx + 1] : null
    const pager = `<nav class="pager">${prev ? `<a class="pg prev" href="${href(prev)}"><span class="pg-dir">Previous</span><span class="pg-t">${esc(short(prev))}</span></a>` : '<span></span>'}${next ? `<a class="pg next" href="${href(next)}"><span class="pg-dir">Next</span><span class="pg-t">${esc(short(next))}</span></a>` : ''}</nav>`
    const tocHtml = toc.length > 1 ? `<nav class="toc" aria-label="On this page"><div class="side-label">On this page</div>${toc.map((t) => `<a class="toc-link d${t.depth}" href="#${t.id}">${esc(t.text)}</a>`).join('')}</nav>` : '<div></div>'
    const searchIndex = JSON.stringify(ordered.map((k) => ({ u: href(k) === '#top' ? '' : href(k), t: label(k), h: (docs.get(k).match(/^#{2,3}\s+(.+)$/gm) || []).map((x) => x.replace(/^#+\s+/, '').replace(/`/g, '')).slice(0, 40) }))).replace(/</g, '\\u003c')
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(rel === 'README.md' ? DOCS_HOME_HEAD.title : plainTitle(md) + ' · Proof of Stock Docs')}</title>
  <meta name="description" content="${esc(rel === 'README.md' ? DOCS_HOME_HEAD.description : leadOf(md) || plainTitle(md))}">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2080%2092%22%20width%3D%2280%22%20height%3D%2292%22%20role%3D%22img%22%20aria-label%3D%22Proof%20of%20Stock%20guard%22%3E%3Ctitle%3EProof%20of%20Stock%20guard%3C%2Ftitle%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22g-plate%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220.35%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%231B2742%22%2F%3E%3Cstop%20offset%3D%220.45%22%20stop-color%3D%22%230D1526%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23070C18%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-rim%22%20x1%3D%220.1%22%20y1%3D%220%22%20x2%3D%220.9%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23A9C8FF%22%2F%3E%3Cstop%20offset%3D%220.35%22%20stop-color%3D%22%234B87FF%22%2F%3E%3Cstop%20offset%3D%220.75%22%20stop-color%3D%22%231E4FD8%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%2315347F%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-disc%22%20x1%3D%220.2%22%20y1%3D%220%22%20x2%3D%220.8%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%239CC0FF%22%2F%3E%3Cstop%20offset%3D%220.4%22%20stop-color%3D%22%234B87FF%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%232A5FD8%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-gloss%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220.26%22%2F%3E%3Cstop%20offset%3D%220.55%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220.06%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220%22%2F%3E%3C%2FlinearGradient%3E%3CradialGradient%20id%3D%22g-glow%22%20cx%3D%220.5%22%20cy%3D%220.42%22%20r%3D%220.6%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%234B87FF%22%20stop-opacity%3D%220.35%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%234B87FF%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%3Cpath%20id%3D%22g-shape%22%20d%3D%22M40%204%2072%2013v30c0%2018.5-12.8%2032.4-32%2041.6C20.8%2075.4%208%2061.5%208%2043V13z%22%2F%3E%3CclipPath%20id%3D%22g-clip%22%3E%3Cuse%20href%3D%22%23g-shape%22%2F%3E%3C%2FclipPath%3E%3Cfilter%20id%3D%22f-drop%22%20x%3D%22-30%25%22%20y%3D%22-25%25%22%20width%3D%22160%25%22%20height%3D%22160%25%22%3E%3CfeDropShadow%20dx%3D%220%22%20dy%3D%223%22%20stdDeviation%3D%223.2%22%20flood-color%3D%22%2304070F%22%20flood-opacity%3D%220.75%22%2F%3E%3C%2Ffilter%3E%3Cfilter%20id%3D%22f-emboss%22%20x%3D%22-40%25%22%20y%3D%22-20%25%22%20width%3D%22180%25%22%20height%3D%22140%25%22%3E%3CfeOffset%20in%3D%22SourceAlpha%22%20dx%3D%220%22%20dy%3D%221.4%22%20result%3D%22o%22%2F%3E%3CfeGaussianBlur%20in%3D%22o%22%20stdDeviation%3D%221.1%22%20result%3D%22b%22%2F%3E%3CfeFlood%20flood-color%3D%22%2304070F%22%20flood-opacity%3D%220.55%22%2F%3E%3CfeComposite%20in2%3D%22b%22%20operator%3D%22in%22%20result%3D%22sh%22%2F%3E%3CfeMerge%3E%3CfeMergeNode%20in%3D%22sh%22%2F%3E%3CfeMergeNode%20in%3D%22SourceGraphic%22%2F%3E%3C%2FfeMerge%3E%3C%2Ffilter%3E%3C%2Fdefs%3E%3Cg%20filter%3D%22url%28%23f-drop%29%22%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22url%28%23g-plate%29%22%2F%3E%3Cg%20clip-path%3D%22url%28%23g-clip%29%22%3E%3Crect%20x%3D%220%22%20y%3D%220%22%20width%3D%2280%22%20height%3D%2292%22%20fill%3D%22url%28%23g-glow%29%22%2F%3E%3Cpath%20d%3D%22M8%2013%2040%204l32%209v16c-10%206.5-22%2010-32%2010S18%2035.5%208%2029z%22%20fill%3D%22url%28%23g-gloss%29%22%2F%3E%3Cg%20filter%3D%22url%28%23f-emboss%29%22%20transform%3D%22translate%2840%2043%29%20scale%282.55%29%20translate%28-8%20-8%29%22%3E%3Ccircle%20cx%3D%228%22%20cy%3D%228%22%20r%3D%227%22%20fill%3D%22url%28%23g-disc%29%22%2F%3E%3Cpath%20d%3D%22M1%208h5V6h4v2h5A7%207%200%200%201%2014.928%209H9V7H7v2H1.072A7%207%200%200%201%201%208z%22%20fill%3D%22%230B1020%22%20fill-opacity%3D%220.92%22%2F%3E%3C%2Fg%3E%3C%2Fg%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22none%22%20stroke%3D%22url%28%23g-rim%29%22%20stroke-width%3D%223%22%20stroke-linejoin%3D%22round%22%2F%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22none%22%20stroke%3D%22%23FFFFFF%22%20stroke-opacity%3D%220.18%22%20stroke-width%3D%221%22%20stroke-linejoin%3D%22round%22%20transform%3D%22translate%280%201.1%29%20scale%280.985%29%20translate%280.6%200%29%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E">
  <link rel="stylesheet" href="${site}${assets.css}">
  <link rel="stylesheet" href="${site}${assets.docsCss}">
  <link rel="alternate" type="text/markdown" href="?format=md">
  <script src="${site}${assets.docsJs}" defer></script>
  ${assets.beacon ? `<script src="${site}${assets.beacon}" defer></script>` : ''}
</head>
<body class="dx" id="top">
  ${siteBar({ current: tabOfDoc(rel), root: site, extra: SEARCH_BOX })}
  <div class="dx-shell">
    <aside class="dx-side" aria-label="Documentation">${side}</aside>
    <main class="dx-main">
      <nav class="dx-crumbs" aria-label="Breadcrumb"><ol class="dx-trail">${trail}</ol><span class="dx-ver">v${esc(version)} · ${when}</span></nav>
      <article class="prose">${body}</article>
      ${pager}
      <footer class="dx-foot"><span>© 2026 Proof of Stock. Code under the MIT license.</span><span><a href="${href('legal.md')}">Not investment advice</a> · <a href="?format=md">View as markdown</a></span>${socials}</footer>
    </main>
    ${tocHtml}
  </div>
  ${siteFoot({ root: site })}
  <script type="application/json" id="dx-index">${searchIndex}</script>
</body>
</html>`
  }

  // The docs home: a lede, the "never" card, the questions it answers, and the catalogs as cards.
  function home (site) {
    const cards = nav.filter((s) => s.label !== 'Overview').map((s) => `<section class="cat" id="${slug(s.label)}"><div class="side-label">${esc(s.label)}</div>${s.items.map((k) =>
      `<a class="cat-item" href="${k}"><span class="ic ic-${ICON[k] || 'doc'}" aria-hidden="true"></span><span class="cat-text"><span class="cat-title">${esc(label(k))}</span><span class="cat-lead">${esc(leadOf(docs.get(k)))}</span></span></a>`).join('')}</section>`).join('')
    const never = [
      ['Hold your keys or your funds.', 'Our servers never trade for you or touch your money. The Buy skill runs on your machine.'],
      ['Buy what you didn\'t ask for.', 'Only the stock you name. In limit mode, only up to the limit you sign, and you can revoke it.'],
      ['Sell a token.', 'There is no Proof of Stock token. Any one is fake.'],
      ['Tell you what to buy.', 'Facts with their time and source. Not advice.'],
    ].map(([t, d]) => `<div class="never-item"><span class="ic ic-no" aria-hidden="true"></span><div><b>${esc(t)}</b><span>${esc(d)}</span></div></div>`).join('')
    return `<h1>Welcome to Proof of Stock</h1>
<p class="lede">The pre-trade layer for AI agents buying tokenized stocks, a kind of real-world asset (RWA). Before anything is signed: is a token the issuer's tokenized stock, what the issuer prices it at and how fresh that is, how far the chain trades from it, what your size gets and whether the very swap goes through. Base and Robinhood Chain, for people, agents and code.</p>
<div class="never"><div class="never-head"><span class="ic ic-shield" aria-hidden="true"></span><b>Stay safe: Proof of Stock will never</b></div><div class="never-grid">${never}</div><div class="never-foot"><span class="ic ic-check" aria-hidden="true"></span>A token is the issuer's only if its exact contract is in the issuer's registry. A name proves nothing.</div></div>
<h2 id="three-questions">Three questions, three answers</h2>
<div class="qa">
  <a class="qa-item" href="how-to/check-before-listing.md"><span class="qa-q">Is this the real stock token?</span><code>/verify</code><code>verify_stock_tokens</code></a>
  <a class="qa-item" href="reference/passport.md#reference"><span class="qa-q">What does the issuer say it is worth?</span><code>get_stock_passport → reference</code></a>
  <a class="qa-item" href="reference/passport.md#latest"><span class="qa-q">How far does the chain trade from it?</span><code>get_stock_passport → latest.premium</code></a>
</div>
<h2 id="how-we-check">How we check, and how to check us</h2>
<div class="qa">
  <a class="qa-item" href="explanation/methodology.md"><span class="qa-q">How we check</span><span class="cat-lead">The methodology: which lists, which pools, when an answer is stale.</span></a>
  <a class="qa-item" href="how-to/check-us.md"><span class="qa-q">Proofs</span><span class="cat-lead">Check an answer without us: the issuer's list, the past in Bitcoin, a price at its block.</span></a>
  <a class="qa-item" href="${esc(site + API_PAGE.href)}"><span class="qa-q">API reference</span><span class="cat-lead">Every route and its price, with examples to run.</span></a>
</div>
<div class="cats">${cards}</div>`
  }

  return { render, nav, crumbsOf }
}
