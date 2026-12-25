// @ts-check
// apps/stocks-articles.mjs: the articles (/articles/ and /articles/<slug>): long pieces in markdown, each one file in
// apps/articles/, written there by scripts/articles-import.mjs from the editor's draft.
//
// Why not a guide: a guide answers one question in its first paragraph, carries a FAQ and never a live number
// (apps/stocks-guides.mjs). An article is longer, carries tables, code (JSON, curl) and figures measured on the day
// it is dated, so it has its own section, rendered from markdown like the docs, in the guides' layout.
//
// ⚠ THE TEXT IS ESCAPED. The markdown is rendered with the repository's own markdown library (marked), with every raw
//   HTML block or tag shown as text, an image shown as its alt text, and a link kept only when it is the site's own
//   (/x), an http(s) link or an in-page anchor; anything else (javascript:, data:) is shown as its words.
// ⚠ NOTHING INTERNAL. A draft's internal notes (its numbered source markers, its editor notes, its internal sources
//   section) never reach a file here: the import strips them and refuses a result that still carries one (LEAKS), and
//   this module leaves out any article that does (articleLeaks), so a slip shows as a missing page, never as a leak.
// ⚠ AN ARTICLE CAN WAIT FOR CODE. One that describes behaviour still in review names it in `requires` (REQUIREMENTS):
//   until that behaviour is in the code it runs with, the article is not published (no page, no index entry, no
//   sitemap or llms.txt line), so the two ship in the same deploy whichever is merged first.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Marked } from 'marked'
import { siteBar, siteFoot } from './stocks-nav.mjs'
import { slug as headingSlug } from './stocks-docs.mjs'
import { escapeHtml as esc, SITE_TITLE } from '../evm/core/stocks/page-meta.mjs'
import { REQUIREMENTS, requirementMet, parseFrontMatter } from './stocks-articles-gate.mjs'

export { REQUIREMENTS, parseFrontMatter }

/**
 * @typedef {object} Article
 * @property {string} slug         its address: /articles/<slug>
 * @property {string} h1           the heading on the page
 * @property {string} title        the head's title, with the site's name after it
 * @property {string} description  the meta description
 * @property {string} published    YYYY-MM-DD, the day it first went out
 * @property {string} updated      YYYY-MM-DD, the day its text last changed: the "Updated" line and the sitemap's lastmod
 * @property {string|null} requires  a key of REQUIREMENTS, or null
 * @property {string} body         the markdown under the heading
 */

/** The site's words under every article: the same as the guides'. */
export const ARTICLE_DISCLAIMER = 'Facts with their time and source, not advice. Proof of Stock never trades, never asks for a wallet, and never says what to do with a token.'

/** The articles index's own head. */
export const ARTICLES_INDEX = Object.freeze({
  title: 'Articles on tokenized stocks, look-alikes and pre-trade checks · Proof of Stock',
  h1: 'Articles: tokenized stocks, look-alikes and pre-trade checks',
  description: 'Longer pieces on tokenized stocks: look-alike waves, prices when the market is closed, and the checks an agent runs before it buys a stock token.',
})

/**
 * What must never be in an article: the draft's internal parts. The import refuses a result that matches one, and an
 * article file that matches one is not published.
 */
export const LEAKS = Object.freeze([
  Object.freeze({ name: 'a numbered source marker such as [n1]', re: /\[n\d+[a-z]?(?:\s*[,;-]\s*n?\d+[a-z]?)*\]/i }),
  // "EDITOR NOTE", "Editor's note", "Editors note", "Note to editor", "NOTE FOR EDITORS".
  Object.freeze({ name: 'an editor note', re: /\beditors?'?s?[\s_-]*notes?\b|\bnotes?\s+(?:to|for)\s+(?:the\s+)?editors?\b/i }),
  // A heading that is nothing but its sources: "## Sources", "## Internal sources", "## Source notes", "## Sources
  // (internal, ...)". A heading about something else that names a source ("## Which price source to trust") is text.
  Object.freeze({ name: 'a sources heading', re: /^#{1,6}\s*(?:internal\s+)?sources?(?:\s*\([^)\n]*\)|\s+notes?)?\s*:?\s*$/im }),
  Object.freeze({ name: 'a references heading', re: /^#{1,6}\s*(?:internal\s+)?references?(?:\s*\([^)\n]*\)|\s+notes?)?\s*:?\s*$/im }),
  // "Sources", "**Sources**", "Sources:" on a line of their own.
  Object.freeze({ name: 'a sources line', re: /^[ \t]*[*_]*[ \t]*(?:internal\s+)?sources?[ \t]*[*_]*[ \t]*:?[ \t]*[*_]*[ \t]*$/im }),
  Object.freeze({ name: 'a note to remove something before publishing', re: /remove[^.\n]{0,40}before publish/i }),
  // An HTML comment would show on the page as text, since all HTML from the text is escaped.
  Object.freeze({ name: 'an HTML comment', re: /<!--/ }),
  Object.freeze({ name: 'a footnote marker such as [^1]', re: /\[\^[^\]\s]+\]/ }),
  // A drive path of two parts or more (C:/x/y, D:\x\y), or the GT folder alone, any case; "Plan B:/x" is prose.
  // The notes folder's name is assembled so no copy of this file names it.
  Object.freeze({ name: 'a local path', re: new RegExp('(?:^|[^A-Za-z0-9])[A-Za-z]:[\\\\/][A-Za-z0-9_.-]+[\\\\/]|(?:^|[^A-Za-z0-9])[A-Za-z]:[\\\\/]GT\\b|' + ['side', 'session', 'notes'].join('-'), 'i') }),
])

/**
 * The leaks in a text, by name; none is an empty list.
 * @param {string} text
 * @returns {string[]}
 */
export const articleLeaks = (text) => LEAKS.filter((l) => l.re.test(String(text))).map((l) => l.name)

/**
 * The description an article has when its front matter gives none: its first paragraph as plain words, cut at a word
 * to at most 160 characters. Empty when the text opens with no paragraph.
 * @param {string} md
 * @returns {string}
 */
export function leadDescription (md) {
  const blocks = String(md).replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean)
  const p = blocks.find((b) => !/^(#|>|\||```|~~~|[-*+] |\d+\. |<)/.test(b)) || ''
  const words = p.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim()
  if (words.length <= 160) return words
  const cut = words.slice(0, 159).replace(/\s+\S*$/, '')
  return cut.replace(/[\s,;:.]+$/, '') + '\u2026'
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * One article file as an Article, or the reason it is not one.
 * @param {string} text  the file: front matter (slug, h1, title, description, published, updated, requires) and markdown
 * @returns {{ article: Article|null, problems: string[] }}
 */
export function readArticle (text) {
  const { meta, body } = parseFrontMatter(text)
  const problems = []
  if (!SLUG.test(meta.slug || '')) problems.push('slug')
  if (!meta.h1) problems.push('h1')
  if (!meta.title) problems.push('title')
  const description = meta.description || leadDescription(body)
  if (!description) problems.push('description')
  if (!DAY.test(meta.published || '')) problems.push('published')
  if (!DAY.test(meta.updated || '') || (meta.updated || '') < (meta.published || '')) problems.push('updated')
  if (meta.requires && !Object.hasOwn(REQUIREMENTS, meta.requires)) problems.push('requires')
  if (/^#\s/m.test(body.replace(/^(```|~~~)[\s\S]*?^\1/gm, ''))) problems.push('a second h1 in the body')
  for (const l of articleLeaks(text)) problems.push(l)
  if (problems.length) return { article: null, problems }
  return {
    article: Object.freeze({
      slug: meta.slug, h1: meta.h1, title: meta.title, description,
      published: meta.published, updated: meta.updated, requires: meta.requires || null, body: body.trim() + '\n',
    }),
    problems,
  }
}

/** Where the article files are. */
export const ARTICLES_DIR = new URL('./articles/', import.meta.url)

/**
 * Every article file in a directory that reads as an article, newest first. A file that does not (a missing field, a
 * leak) is left out and named in `skipped`.
 * @param {URL|string} [dir]
 * @returns {{ articles: Article[], skipped: { file: string, problems: string[] }[] }}
 */
export function loadArticles (dir = ARTICLES_DIR) {
  /** @type {Article[]} */
  const articles = []
  /** @type {{ file: string, problems: string[] }[]} */
  const skipped = []
  const base = dir instanceof URL ? fileURLToPath(dir) : dir
  /** @type {string[]} */
  let names = []
  try { names = fs.readdirSync(base).filter((n) => n.endsWith('.md')).sort() } catch { return { articles, skipped } }
  for (const n of names) {
    const { article, problems } = readArticle(fs.readFileSync(path.join(base, n), 'utf8'))
    if (article && article.slug + '.md' !== n) { skipped.push({ file: n, problems: ['file name is not its slug'] }); continue }
    if (article) articles.push(article)
    else skipped.push({ file: n, problems })
  }
  articles.sort((a, b) => b.published.localeCompare(a.published) || a.slug.localeCompare(b.slug))
  return { articles, skipped }
}

/** The articles in this repository (apps/articles/), read once. */
export const ARTICLES = Object.freeze(loadArticles().articles)

/**
 * The articles this server publishes: those whose requirement, if any, its code meets.
 * @param {readonly Article[]} [articles]
 * @param {(key: string) => boolean} [met]  whether a requirement is met (REQUIREMENTS by default)
 * @returns {Article[]}
 */
export function publishedArticles (articles = ARTICLES, met = (k) => requirementMet(k)) {
  return articles.filter((a) => !a.requires || met(a.requires))
}

/**
 * A published article by its slug, or null.
 * @param {string} slug
 * @param {readonly Article[]} [published]
 */
export const articleOf = (slug, published = publishedArticles()) => published.find((a) => a.slug === slug) || null

/**
 * The sitemap's entries: the index with the newest update, then each article with its own.
 * @param {readonly Article[]} [published]
 * @returns {{ path: string, lastmod: string|null }[]}
 */
export function articleSitemapEntries (published = publishedArticles()) {
  if (!published.length) return []
  const newest = published.map((a) => a.updated).sort().pop() || null
  return [{ path: '/articles/', lastmod: newest }, ...published.map((a) => ({ path: `/articles/${a.slug}`, lastmod: a.updated }))]
}

/** @param {string} d YYYY-MM-DD */
export const dateWords = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/**
 * Where a link may go. The site's own path (/x) is made relative to `root`; http(s) links and in-page anchors stay;
 * anything else is no link.
 * @param {string} href
 * @param {string} root
 * @returns {{ href: string, outside: boolean }|null}
 */
export function safeHref (href, root) {
  const h = String(href || '').trim()
  if (/^#[\w-]+$/.test(h)) return { href: h, outside: false }
  // A backslash after the slash is refused: a browser reads /\evil.example as //evil.example, another site.
  if (/^\/(?![/\\])/.test(h)) return h.includes('\\') ? null : { href: root + h.slice(1), outside: false }
  if (/^https?:\/\/[^\s/?#]+/i.test(h)) {
    let u = null
    try { u = new URL(h) } catch { return null }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null
    return { href: u.href, outside: !/^(www\.)?proofofstock\.(com|xyz)$/i.test(u.hostname) }
  }
  return null
}

/**
 * The markdown body as HTML: escaped, with heading anchors and the first paragraph as the lede.
 * @param {string} md
 * @param {string} [root]  from the page to the site's root
 * @returns {{ html: string, headings: { depth: number, id: string, text: string }[] }}
 */
export function renderArticleBody (md, root = '../') {
  /** @type {{ depth: number, id: string, text: string }[]} */
  const headings = []
  const used = new Set()
  let sawLede = false
  const plain = (/** @type {string} */ html) => html.replace(/<[^>]+>/g, '').replace(/&(quot|#39|lt|gt|amp);/g, (m, e) => (/** @type {Record<string, string>} */ ({ quot: '"', '#39': '\'', lt: '<', gt: '>', amp: '&' }))[e])
  const marked = new Marked({ gfm: true, breaks: false })
  marked.use({
    renderer: {
      heading ({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens)
        const level = Math.min(Math.max(depth, 2), 4) // the page's own h1 is its title; a heading in the text is under it
        let id = headingSlug(inner) || 'section'
        for (let i = 2; used.has(id); i++) id = `${headingSlug(inner) || 'section'}-${i}`
        used.add(id)
        // Escaped where it is made: whoever writes the list into a page needs no escaping of its own.
        headings.push({ depth: level, id, text: esc(plain(inner)) })
        return `<h${level} id="${id}">${inner}<a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${level}>\n`
      },
      paragraph ({ tokens }) {
        const inner = this.parser.parseInline(tokens)
        if (!sawLede && plain(inner).trim()) { sawLede = true; return `<p class="lede">${inner}</p>\n` }
        return `<p>${inner}</p>\n`
      },
      blockquote ({ tokens }) {
        return `<div class="callout"><span class="ic ic-info" aria-hidden="true"></span><div>${this.parser.parse(tokens)}</div></div>\n`
      },
      // Raw HTML from the text is shown as text, never passed through.
      html ({ text }) { return esc(text) },
      // An image is its alt text: an article carries no picture from its text.
      image ({ text }) { return esc(text) },
      link ({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens)
        const to = safeHref(href, root)
        if (!to) return inner
        return `<a href="${esc(to.href)}"${title ? ` title="${esc(title)}"` : ''}${to.outside ? ' rel="noopener noreferrer"' : ''}>${inner}</a>`
      },
      table (token) {
        const head = token.header.map((c) => `<th scope="col">${this.parser.parseInline(c.tokens)}</th>`).join('')
        const body = token.rows.map((r) => '<tr>' + r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join('') + '</tr>').join('\n')
        return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table></div>\n`
      },
      code ({ text, lang }) {
        const l = /^[\w+-]{1,20}$/.test(lang || '') ? String(lang) : 'text'
        return `<div class="code"><div class="code-bar"><span>${esc(l)}</span></div><pre><code>${esc(text)}</code></pre></div>\n`
      },
    },
  })
  const html = /** @type {string} */ (marked.parse(String(md), { async: false }))
  return { html, headings }
}

/**
 * @typedef {{ css: string, docsCss: string, beacon?: string }} Assets
 */

/**
 * The head both pages share.
 * @param {{ title: string, description: string, root: string, assets: Assets }} p
 */
function head ({ title, description, root, assets }) {
  return `<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${esc(root + assets.css)}">
  <link rel="stylesheet" href="${esc(root + assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(root + assets.beacon)}" defer></script>` : ''}
</head>`
}

/**
 * One article.
 * @param {{ article: Article, assets: Assets }} p
 */
export function articlePage ({ article: a, assets }) {
  const root = '../'
  const { html } = renderArticleBody(a.body, root)
  const published = a.published !== a.updated ? ` · first published <time datetime="${esc(a.published)}">${esc(dateWords(a.published))}</time>` : ''
  return `<!doctype html>
<html lang="en">
${head({ title: a.title, description: a.description, root, assets })}
<body class="dx">
  ${siteBar({ current: null, root })}
  <main class="nw-main tk-main gd-main">
    <nav class="tk-crumbs" aria-label="Breadcrumb"><a href="${root}">${esc(SITE_TITLE)}</a> › <a href="./">Articles</a> › <span aria-current="page">${esc(a.h1)}</span></nav>
    <article class="prose">
    <h1>${esc(a.h1)}</h1>
    <p class="st-note">Updated <time datetime="${esc(a.updated)}">${esc(dateWords(a.updated))}</time>${published}</p>
${html}
    </article>
    <p class="gd-related">More: <a href="./">All articles</a> · <a href="${root}guides/">Guides</a> · <a href="${root}docs/">Docs</a></p>
    <p class="nw-never">${esc(ARTICLE_DISCLAIMER)}</p>
  </main>
  ${siteFoot({ root })}
</body>
</html>`
}

/**
 * The articles index: each published article by its heading, its day and its description.
 * @param {{ articles?: readonly Article[], assets: Assets }} p
 */
export function articlesIndexPage ({ articles = publishedArticles(), assets }) {
  const root = '../'
  return `<!doctype html>
<html lang="en">
${head({ title: ARTICLES_INDEX.title, description: ARTICLES_INDEX.description, root, assets })}
<body class="dx">
  ${siteBar({ current: null, root })}
  <main class="nw-main tk-main gd-main">
    <nav class="tk-crumbs" aria-label="Breadcrumb"><a href="${root}">${esc(SITE_TITLE)}</a> › <span aria-current="page">Articles</span></nav>
    <h1>${esc(ARTICLES_INDEX.h1)}</h1>
    <p class="tk-answer">Longer pieces, each dated, with the figures as they read that day. For short answers to one question, see <a href="${root}guides/">the guides</a>; for one share's tokens and their contracts, its ticker page, for example <a href="${root}token/NVDA">/token/NVDA</a>.</p>
    <h2 class="sr-only">All articles</h2>
    <ul class="gd-list">
${articles.map((a) => `      <li><a href="${esc(a.slug)}"><b>${esc(a.h1)}</b></a><span class="nw-sub"><time datetime="${esc(a.updated)}">${esc(dateWords(a.updated))}</time>: ${esc(a.description)}</span></li>`).join('\n')}
    </ul>
    <p class="nw-never">${esc(ARTICLE_DISCLAIMER)}</p>
  </main>
  ${siteFoot({ root })}
</body>
</html>`
}
