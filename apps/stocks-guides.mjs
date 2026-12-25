// apps/stocks-guides.mjs: the guides (/guides/ and /guides/<slug>): short pages that answer one question people and
// agents type into a search box about tokenized stocks, which a ticker page does not answer on its own (search work,
// 17.12: the questions come from public search suggestions, kept outside the repository).
//
// Every guide has the same shape, because that shape is what an answer engine quotes and a search engine reads:
//   1. a direct answer in its first paragraph, one to three sentences;
//   2. the body: sections, a comparison table where one helps, steps for a how-to;
//   3. links to the issuers' own primary sources, by their own URLs;
//   4. "Checked on <date>": the day its facts were last checked against those sources, and its sitemap lastmod;
//   5. a FAQ, the same words in the page and in the FAQPage JSON-LD; an Article or a HowTo node beside it
//      (apps/stocks-seo.mjs guideJsonLd);
//   6. the site's disclaimer: facts with their source, not advice.
//
// ⚠ NO LIVE NUMBER IN A GUIDE. A count, a price or a gap is the ticker pages' and /now's, read at the time; a guide says
//   where to read it and never copies it, so it never goes stale between two checks. Issuers' facts (chains, suffixes,
//   where the list lives) are written with the source that says them.
// ⚠ NEVER "CHECKER", NEVER ADVICE. The positioning is "the pre-trade layer for AI agents buying tokenized stocks"; no
//   guide says what to buy, whether a token is a good buy, or what a gap means for a trade.
// ⚠ TEXT IS OURS. The inline markup below ([label](href) and `code`) is applied to our own strings only, after escaping;
//   no outside text reaches a guide.
// Pure: handed the guide and the asset paths, it returns HTML.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { escapeHtml as esc, SITE_TITLE } from '../evm/core/stocks/page-meta.mjs'
import { GUIDES } from './stocks-guides-content.mjs'
import { guideTermId } from './stocks-seo.mjs'

export { GUIDES }

/** The site's words under every guide: the same as the ticker pages'. */
export const GUIDE_DISCLAIMER = 'Facts with their time and source, not advice. Proof of Stock never trades, never asks for a wallet, and never says whether a stock is a good buy.'

/** The guides index's own head. */
export const GUIDES_INDEX = Object.freeze({
  title: 'Guides to tokenized stocks on Base and Robinhood Chain · Proof of Stock',
  h1: 'Guides: tokenized stocks, issuers and look-alikes',
  description: 'Short answers on tokenized stocks: how to tell a real stock token from a fake, where each issuer lists its contracts, and what a look-alike is.',
})

/** A guide by its slug, or null. */
export const guideOf = (slug) => GUIDES.find((g) => g.slug === slug) || null

/** The sitemap's entries for the guides: the index, then each guide, with the day it was checked. */
export function guideSitemapEntries (guides = GUIDES) {
  const newest = guides.map((g) => g.checked).sort().pop() || null
  return [{ path: '/guides/', lastmod: newest }, ...guides.map((g) => ({ path: `/guides/${g.slug}`, lastmod: g.checked }))]
}

/**
 * Our own text with two marks: [label](href) and `code`. Escaped first. A href starting with / is the site's own, made
 * relative to `root`; one starting with https:// opens apart; any other href is left as text.
 */
export function inline (s, root = '../') {
  return esc(String(s))
    .replace(/`([^`]+)`/g, (m, c) => `<code>${c}</code>`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
      if (/^https:\/\//.test(href)) return `<a href="${href}" rel="noopener">${label}</a>`
      if (/^\/[^/]/.test(href) || href === '/') return `<a href="${root}${href.slice(1)}">${label}</a>`
      return m
    })
}

const dateWords = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

function block (b, root) {
  if (b.p) return `<p>${inline(b.p, root)}</p>`
  if (b.list) return `<ul>${b.list.map((x) => `<li>${inline(x, root)}</li>`).join('')}</ul>`
  if (b.table) {
    const t = b.table
    return `<div class="nw-wrap"><table class="nw-table gd-table">
  ${t.caption ? `<caption>${inline(t.caption, root)}</caption>` : ''}
  <thead><tr>${t.head.map((h) => `<th scope="col">${inline(h, root)}</th>`).join('')}</tr></thead>
  <tbody>
${t.rows.map((r) => `<tr>${r.map((c, i) => i === 0 ? `<th scope="row">${inline(c, root)}</th>` : `<td>${inline(c, root)}</td>`).join('')}</tr>`).join('\n')}
  </tbody>
</table></div>`
  }
  return ''
}

/**
 * One guide.
 * @param {object} p
 * @param {object} p.guide   one of GUIDES
 * @param {{ css: string, docsCss: string, beacon?: string }} p.assets
 */
export function guidePage ({ guide: g, assets }) {
  const root = '../'
  const steps = g.type === 'HowTo' && g.steps ? `<section id="steps">
      <h2>${esc(g.stepsTitle || 'Step by step')}</h2>
      <ol class="gd-steps">
${g.steps.map((s, i) => `        <li id="step-${i + 1}"><b>${esc(s.name)}.</b> ${inline(s.text, root)}</li>`).join('\n')}
      </ol>
    </section>` : ''
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(g.title)}</title>
  <meta name="description" content="${esc(g.description)}">
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${esc(root + assets.css)}">
  <link rel="stylesheet" href="${esc(root + assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(root + assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx">
  ${siteBar({ current: null, root })}
  <main class="nw-main tk-main gd-main">
    <nav class="tk-crumbs" aria-label="Breadcrumb"><a href="${root}">${esc(SITE_TITLE)}</a> › <a href="./">Guides</a> › <span aria-current="page">${esc(g.h1)}</span></nav>
    <article>
    <h1>${esc(g.h1)}</h1>
    <p class="tk-answer">${inline(g.answer, root)}</p>
    <p class="st-note">Checked on <time datetime="${esc(g.checked)}">${esc(dateWords(g.checked))}</time> against the sources below.</p>
${(g.sections || []).map((s) => `    <section${s.id ? ` id="${esc(s.id)}"` : ''}>
      <h2>${esc(s.h2)}</h2>
      ${s.blocks.map((b) => block(b, root)).join('\n      ')}
    </section>`).join('\n')}
    ${steps}
    ${g.terms && g.terms.length ? `<section id="terms">
      <h2>The words</h2>
      <dl class="gd-terms">
${g.terms.map((t) => `        <dt id="${esc(guideTermId(t.term))}">${esc(t.term)}</dt>\n        <dd>${inline(t.text, root)}</dd>`).join('\n')}
      </dl>
    </section>` : ''}
    <section id="sources">
      <h2>Primary sources</h2>
      <ul>
${g.sources.map((s) => `        <li><a href="${esc(s.url)}" rel="noopener">${esc(s.label)}</a>${s.note ? `: ${inline(s.note, root)}` : ''}</li>`).join('\n')}
      </ul>
    </section>
    <section class="tk-faq" id="faq">
      <h2>Questions</h2>
${g.faq.map((f) => `      <h3>${esc(f.q)}</h3>\n      <p>${esc(f.a)}</p>`).join('\n')}
    </section>
    </article>
    ${g.related && g.related.length ? `<p class="gd-related">Related: ${g.related.map((r) => inline(`[${r.label}](${r.href})`, root)).join(' · ')}</p>` : ''}
    <p class="nw-never">${esc(GUIDE_DISCLAIMER)}</p>
  </main>
  ${siteFoot({ root })}
</body>
</html>`
}

/** The guides index: each guide by its question and its answer's first sentence. */
export function guidesIndexPage ({ guides = GUIDES, assets }) {
  const root = '../'
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(GUIDES_INDEX.title)}</title>
  <meta name="description" content="${esc(GUIDES_INDEX.description)}">
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${esc(root + assets.css)}">
  <link rel="stylesheet" href="${esc(root + assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(root + assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx">
  ${siteBar({ current: null, root })}
  <main class="nw-main tk-main gd-main">
    <nav class="tk-crumbs" aria-label="Breadcrumb"><a href="${root}">${esc(SITE_TITLE)}</a> › <span aria-current="page">Guides</span></nav>
    <h1>${esc(GUIDES_INDEX.h1)}</h1>
    <p class="tk-answer">Each guide answers one question in its first paragraph and links the issuers' own sources. For one share's tokens and their contracts, open its ticker page, for example <a href="${root}token/NVDA">/token/NVDA</a>.</p>
    <h2 class="sr-only">All guides</h2>
    <ul class="gd-list">
${guides.map((g) => `      <li><a href="${esc(g.slug)}"><b>${esc(g.h1)}</b></a><span class="nw-sub">${esc(g.description)}</span></li>`).join('\n')}
    </ul>
    <p class="nw-never">${esc(GUIDE_DISCLAIMER)}</p>
  </main>
  ${siteFoot({ root })}
</body>
</html>`
}
