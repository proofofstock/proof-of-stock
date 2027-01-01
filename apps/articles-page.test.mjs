// @ts-check
// apps/articles-page.test.mjs: the articles (/articles/, apps/stocks-articles.mjs): every article file reads as one
// and carries none of its draft's internal parts; the markdown is rendered with all HTML from the text escaped and only
// safe links kept; an article that waits for code is published only when that code is in; served, each page has its
// whole head (title, description, canonical, its Article JSON-LD), the index, the sitemap, llms.txt and the footer
// carry the published ones and none of the others.
//
// The article texts are checked for structure, never for their figures. Every other fixture is synthetic.
// Run: node apps/articles-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ARTICLES, ARTICLES_DIR, REQUIREMENTS, LEAKS, articleLeaks, readArticle, loadArticles, publishedArticles, articleSitemapEntries, renderArticleBody, articlePage, articlesIndexPage, safeHref, ARTICLE_DISCLAIMER, leadDescription } from './stocks-articles.mjs'
import { articleJsonLd } from './stocks-seo.mjs'
import { closedArticleFiles, requirementMet } from './stocks-articles-gate.mjs'
import { FOOT_COLUMNS } from './stocks-nav.mjs'
import { GUIDES } from './stocks-guides.mjs'
import { canonicalRedirect } from './stocks-redirects.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const SITE = 'https://proofofstock.com'
/** @type {Record<string, string>} */
const UNESCAPE = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'' }
/** @param {string} s */
const text = (s) => String(s).replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (m, e) => UNESCAPE[e])
const assets = { css: 'style.css?v=1', docsCss: 'docs.css?v=1' }
const files = fs.readdirSync(ARTICLES_DIR).filter((n) => n.endsWith('.md')).sort()
/** @param {string} body @param {Record<string, string>} [meta] */
const file = (body, meta = {}) => ['---', ...Object.entries({ slug: 'a-test', h1: '"A test"', title: '"A test · Proof of Stock"', description: '"A synthetic article."', published: '2030-01-01', updated: '2030-01-02', ...meta }).map(([k, v]) => `${k}: ${v}`), '---', '', body].join('\n')
/**
 * A synthetic article file that must read as one.
 * @param {string} body @param {Record<string, string>} [meta]
 * @returns {import('./stocks-articles.mjs').Article}
 */
const must = (body, meta) => { const a = readArticle(file(body, meta)).article; if (!a) throw new Error('a synthetic article did not read'); return a }

console.log('every article file')
{
  const { articles, skipped } = loadArticles()
  check('at least one article file, and every one reads as an article', files.length >= 1 && skipped.length === 0 && articles.length === files.length, skipped.map((s) => `${s.file}: ${s.problems.join(', ')}`).join(' | '))
  for (const n of files) {
    const raw = fs.readFileSync(new URL(n, ARTICLES_DIR), 'utf8')
    const { article: a } = readArticle(raw)
    if (!a) continue
    const html = articlePage({ article: a, assets })
    // The draft's internal parts: none in the file, none on the page.
    check(`${a.slug}: no source marker, editor note, internal sources section or local path, in the file or the page`, articleLeaks(raw).length === 0 && articleLeaks(text(html)).length === 0, [...articleLeaks(raw), ...articleLeaks(text(html))].join(', '))
    check(`${a.slug}: its file is named by its slug`, n === `${a.slug}.md`)
    check(`${a.slug}: a title with the site after it, a description of at most 160 characters`, / · Proof of Stock$/.test(a.title) && a.description.length >= 50 && a.description.length <= 160, String(a.description.length))
    const h2s = [...html.matchAll(/<h2(?: [^>]*)?>/g)].map((m) => m[0]).filter((t) => !/sr-only/.test(t))
    const ids = h2s.map((t) => (/ id="([a-z0-9-]+)"/.exec(t) || [])[1])
    check(`${a.slug}: every h2 of its text has an id of its own, a section a citation can point at`, h2s.length >= 2 && ids.every(Boolean) && new Set(ids).size === ids.length && ids.every((id) => html.includes(`href="#${id}"`)))
    check(`${a.slug}: one h1, its heading, and an "Updated" line with its day`, (html.match(/<h1[\s>]/g) || []).length === 1 && html.includes(`<h1>`) && html.includes(`Updated <time datetime="${a.updated}">`) && /^\d{4}-\d{2}-\d{2}$/.test(a.updated) && a.updated >= a.published)
    check(`${a.slug}: no raw HTML from its text: no script but the beacon, no inline style or handler, no iframe or image`, !/<script(?![^>]*src=)|<style|\sstyle=|\son[a-z]+=|<iframe|<img/i.test(html))
    // A link to a guide, a doc or another article names one that exists (an article it names must not wait longer).
    const own = [...a.body.matchAll(/\]\((?:https:\/\/proofofstock\.com)?(\/(?:guides|docs|articles)\/[^)#?\s]*)/g)].map((m) => m[1])
    /** @param {string} p */
    const exists = (p) => p.startsWith('/guides/') ? GUIDES.some((g) => `/guides/${g.slug}` === p) || p === '/guides/'
      // /docs/changelog.md is served from the repo's CHANGELOG.md, not from docs/.
      : p.startsWith('/docs/') ? p === '/docs/' || fs.existsSync(new URL('..' + p, import.meta.url)) || (p === '/docs/changelog.md' && fs.existsSync(new URL('../CHANGELOG.md', import.meta.url)))
        : ARTICLES.some((x) => `/articles/${x.slug}` === p && (!x.requires || x.requires === a.requires)) || p === '/articles/'
    check(`${a.slug}: every link to a guide, a doc or an article names one that exists`, own.every(exists), own.filter((p) => !exists(p)).join(' '))
    const body = (html.match(/<article class="prose">([\s\S]*?)<\/article>/) || [])[1] || ''
    const hrefs = [...body.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1])
    check(`${a.slug}: every link in its text is the site's own, an http(s) link or an anchor`, body.length > 1000 && hrefs.every((h) => /^(\.\.\/|#|https?:\/\/)/.test(h)), hrefs.filter((h) => !/^(\.\.\/|#|https?:\/\/)/.test(h)).join(' '))
    check(`${a.slug}: the disclaimer, never "checker"`, html.includes(ARTICLE_DISCLAIMER.replace(/'/g, '&#39;')) && !/checker/i.test(raw))
    check(`${a.slug}: a requirement, if any, is a known one`, !a.requires || Object.hasOwn(REQUIREMENTS, a.requires))
  }
  // A leak in a file keeps the article off the site (synthetic files, one per kind).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'articles-'))
  try {
    // Each shape with the leak it must be named as; every kind in LEAKS has at least one.
    /** @type {[string, string][]} */
    const samples = [
      ['Text with a marker [n3] here.', 'a numbered source marker such as [n1]'],
      ['Text.\n\n> EDITOR NOTE: not for readers.', 'an editor note'],
      ['Text.\n\nEditors note: not for readers.', 'an editor note'],
      ['Text.\n\nEditor\'s note: not for readers.', 'an editor note'],
      ['Text.\n\nNote to editor: check this.', 'an editor note'],
      ['Text.\n\nNOTE FOR EDITORS: check this.', 'an editor note'],
      ['Text.\n\n## Sources (internal)\n\n- one', 'a sources heading'],
      ['Text.\n\n## Internal sources\n\n- one', 'a sources heading'],
      ['Text.\n\n### Source notes\n\n- one', 'a sources heading'],
      ['Text.\n\n## References\n\n- one', 'a references heading'],
      ['Text.\n\n**Sources**\n\n- one', 'a sources line'],
      ['Text.\n\nSources:\n\n- one', 'a sources line'],
      ['Text, remove this line before publishing.', 'a note to remove something before publishing'],
      ['Text.\n\n<!-- a hidden note -->', 'an HTML comment'],
      ['Text with a footnote.[^1]\n\n[^1]: the note.', 'a footnote marker such as [^1]'],
      ['Read C:\\GT\\Report for it.', 'a local path'],
      ['Read C:/x/report.md for it.', 'a local path'],
      ['Read c:/gt for it.', 'a local path'],
      ['Text.\n\n## Sources (internal, remove later)\n\n- one', 'a sources heading'],
    ]
    samples.forEach(([b], i) => fs.writeFileSync(path.join(dir, `a-leak-${i}.md`), file(b, { slug: `a-leak-${i}` })))
    fs.writeFileSync(path.join(dir, 'a-test.md'), file('A clean text.'))
    const got = loadArticles(dir)
    check('a file that carries any internal part is left out, a clean one is read', got.articles.length === 1 && got.articles[0].slug === 'a-test' && got.skipped.length === samples.length)
    const missed = samples.filter(([b, name]) => !(readArticle(file(b)).problems.includes(name)))
    check('each internal shape is refused under its own name', missed.length === 0, missed.map(([b]) => JSON.stringify(b)).join(' | '))
    check('every kind of leak has a shape here', LEAKS.every((l) => samples.some(([, name]) => name === l.name)), LEAKS.filter((l) => !samples.some(([, n]) => n === l.name)).map((l) => l.name).join(', '))
    // Ordinary words stay: a heading about a reference price, a sentence about sources, a time with a colon.
    const fine = readArticle(file('The issuer\'s price has two sources.\n\n## How Proof of Stock marks a held reference\n\nAt 9:30 the market opens, and Plan B:/x is prose.\n\n## Which price source to trust\n\nText.\n\n## Two sources of a price\n\nText.\n\n## Reference price when closed\n\nText.'))
    check('...and ordinary words that mention a reference or sources are not refused', Boolean(fine.article), fine.problems.join(', '))
    const second = readArticle(file('# Another top heading\n\nText.'))
    check('a file with a second top heading in its text is refused', !second.article && second.problems.includes('a second h1 in the body'))
    const fenced = readArticle(file('```bash\n# a shell comment\n```'))
    check('...but a "#" line inside a code block is no heading', Boolean(fenced.article))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log('rendering: escaped, safe links')
{
  const md = [
    'First paragraph with <b>bold</b> and <script>alert(1)</script>.',
    '',
    '<div onclick="x()">raw block</div>',
    '',
    '[ours](/token/NVDA) [web](https://example.com/p) [js](javascript:alert(1)) [data](data:text/html,x) [anchor](#step-1) [rel](foo.html)',
    '',
    '![alt words](https://example.com/i.png)',
    '',
    '## A <i>heading</i> & more',
    '',
    '| `code` | Field |',
    '|---|---|',
    '| <u>x</u> | y |',
    '',
    '```json',
    '{ "a": "<b>" }',
    '```',
    '',
    '> A quoted note.',
  ].join('\n')
  const { html, headings } = renderArticleBody(md, '../')
  check('raw HTML from the text is shown as text', !/<(b|script|u|i)[\s>]|<div onclick/.test(html) && html.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && html.includes('&lt;div onclick=&quot;x()&quot;&gt;'), html.slice(0, 300))
  check('the first paragraph is the lede', /^<p class="lede">First paragraph/.test(html))
  check('links: ours made relative, the web kept, an anchor kept, javascript:, data: and a bare relative link are only words',
    html.includes('<a href="../token/NVDA">ours</a>') && html.includes('<a href="https://example.com/p" rel="noopener noreferrer">web</a>') && html.includes('<a href="#step-1">anchor</a>') &&
    !/href="(javascript|data):/i.test(html) && !html.includes('href="foo.html"') && / js /.test(text(html)))
  check('an image is its alt text', !/<img/.test(html) && html.includes('alt words'))
  check('a heading gets its anchor, its markup escaped', headings.length === 1 && headings[0].depth === 2 && /^<h2 id="[a-z0-9-]+">A &lt;i&gt;heading&lt;\/i&gt; &amp; more<a class="anchor"/m.test(html), JSON.stringify(headings))
  check('the list of headings carries their words escaped', headings[0].text === 'A &lt;i&gt;heading&lt;/i&gt; &amp; more', headings[0].text)
  check('a table renders, with no inline style', /<table><thead><tr><th scope="col"><code>code<\/code><\/th>/.test(html) && !/style=/.test(html) && html.includes('<td>&lt;u&gt;x&lt;/u&gt;</td>'))
  check('a code block is escaped and labelled', html.includes('<div class="code"><div class="code-bar"><span>json</span></div><pre><code>{ &quot;a&quot;: &quot;&lt;b&gt;&quot; }') )
  check('a quoted note is a callout', /<div class="callout">[\s\S]*A quoted note/.test(html))
  check('safeHref: a backslash after the slash is no link of ours (a browser reads /\\x as //x)', safeHref('/\\evil.example', '../') === null && safeHref('/a\\b', '../') === null && !renderArticleBody('[a](/\\evil.com)').html.includes('href='))
  check('safeHref: a protocol-relative link and a link with credentials are no links', safeHref('//evil.example/x', '../') === null && safeHref('https://u:p@example.com/', '../') === null && safeHref('https://proofofstock.com/now', '../')?.outside === false)
}

console.log('an article that waits for code')
{
  const a = must('Text.', { slug: 'waits', requires: 'listed-asks-check-before-buy' })
  const b = must('Text.', { slug: 'free' })
  check('a file with an unknown requirement is refused', !readArticle(file('Text.', { requires: 'no-such-thing' })).article)
  check('unmet, it is not published; met, it is; one without a requirement always is',
    JSON.stringify(publishedArticles([a, b], () => false).map((x) => x.slug)) === '["free"]' && JSON.stringify(publishedArticles([a, b], () => true).map((x) => x.slug)) === '["waits","free"]')
  check('the sitemap entries follow what is published: the index with the newest update, then each', JSON.stringify(articleSitemapEntries(publishedArticles([a, b], () => false))) === JSON.stringify([{ path: '/articles/', lastmod: '2030-01-02' }, { path: '/articles/free', lastmod: '2030-01-02' }]) && articleSitemapEntries([]).length === 0)
  check('the index lists what it is handed and nothing else', (() => { const h = articlesIndexPage({ articles: [b], assets }); return h.includes('<a href="free">') && !h.includes('<a href="waits">') })())
  // The gate the public export asks (scripts/export-public.sh): the files that wait, by name.
  const gdir = fs.mkdtempSync(path.join(os.tmpdir(), 'articles-gate-'))
  try {
    fs.writeFileSync(path.join(gdir, 'waits.md'), file('Text.', { slug: 'waits', requires: 'listed-asks-check-before-buy' }))
    fs.writeFileSync(path.join(gdir, 'unknown.md'), file('Text.', { slug: 'unknown', requires: 'no-such-thing' }))
    fs.writeFileSync(path.join(gdir, 'free.md'), file('Text.', { slug: 'free' }))
    // A requirement whose check throws counts as closed.
  const table = { throws: { met: () => { throw new Error('a check of another shape') } }, yes: { met: () => true } }
  check('a requirement whose check throws is closed, not met and not a crash', (() => { try { return requirementMet('throws', table) === false && requirementMet('yes', table) === true && requirementMet('absent', table) === false } catch { return false } })())
  check('the export gate names the files whose requirement is unmet, and one whose requirement is unknown, never the others',
      JSON.stringify(closedArticleFiles(gdir, () => false)) === '["unknown.md","waits.md"]' && JSON.stringify(closedArticleFiles(gdir, (k) => k === 'listed-asks-check-before-buy')) === '["unknown.md"]' && closedArticleFiles(gdir).includes('unknown.md'))
  } finally { fs.rmSync(gdir, { recursive: true, force: true }) }
  // The gate asked in a tree of its own, as the public export asks it: a copy of the gate beside stand-in modules,
  // one tree without the changes the requirements wait for and one with them. Once a change is in here, a requirement
  // that stopped reading the code answers just as the real one does in this tree; only the tree without the change
  // tells them apart, whichever way the code here stands.
  /**
   * @param {string} codes the stand-in evm/core/stocks/answer-codes.mjs
   * @param {string} impostor the stand-in evm/core/stocks/impostor.mjs
   * @returns {Promise<{ listed: unknown, word: unknown }>}
   */
  const gateIn = async (codes, impostor) => {
    const troot = fs.mkdtempSync(path.join(os.tmpdir(), 'articles-gate-tree-'))
    try {
      fs.mkdirSync(path.join(troot, 'apps'))
      fs.mkdirSync(path.join(troot, 'evm', 'core', 'stocks'), { recursive: true })
      fs.copyFileSync(new URL('./stocks-articles-gate.mjs', import.meta.url), path.join(troot, 'apps', 'stocks-articles-gate.mjs'))
      fs.writeFileSync(path.join(troot, 'evm', 'core', 'stocks', 'answer-codes.mjs'), codes)
      fs.writeFileSync(path.join(troot, 'evm', 'core', 'stocks', 'impostor.mjs'), impostor)
      const g = await import(pathToFileURL(path.join(troot, 'apps', 'stocks-articles-gate.mjs')).href)
      /** @param {string} key */
      const ask = (key) => { try { return g.REQUIREMENTS[key].met() } catch (e) { return `threw: ${e}` } }
      return { listed: ask('listed-asks-check-before-buy'), word: ask('word-ticker-not-a-claim') }
    } finally { fs.rmSync(troot, { recursive: true, force: true }) }
  }
  // Without: a listed answer still says buy_ok; the impostor module has a word-ticker rule of the wrong shape (it calls
  // "Root, Inc." a word ticker too). Older: an impostor module from before the change, with no isWordTicker at all (the
  // tree the gate's namespace import is for). With: both answering as the changes do.
  const without = await gateIn("export const ACTION_OF = Object.freeze({ issuer_listed: 'buy_ok' })\n", 'export const isWordTicker = () => true\n')
  const older = await gateIn("export const ACTION_OF = Object.freeze({ issuer_listed: 'buy_ok' })\n", 'export const isImpostor = () => false\n')
  const withChange = await gateIn("export const ACTION_OF = Object.freeze({ issuer_listed: 'check_before_buy' })\n", "export const isWordTicker = (symbol, name, ticker) => name === symbol && symbol.toUpperCase() === ticker\n")
  // Each requirement reads the code it names: here, the action an issuer-listed answer carries.
  const r = REQUIREMENTS['listed-asks-check-before-buy']
  const codes = fs.readFileSync(new URL('../evm/core/stocks/answer-codes.mjs', import.meta.url), 'utf8')
  const live = /issuer_listed: '([a-z_]+)'/.exec(codes)?.[1]
  check('the requirement of the pull request that makes a listed token ask for check_before_buy is met exactly when the code says so',
    r && r.pr > 0 && r.met() === (live === 'check_before_buy') && without.listed === false && withChange.listed === true, `here ${live}; without the change ${without.listed}, with it ${withChange.listed}`)
  // The second requirement: the word-ticker rule of its pull request, read from the impostor module's own exports.
  const w = REQUIREMENTS['word-ticker-not-a-claim']
  const imp = fs.readFileSync(new URL('../evm/core/stocks/impostor.mjs', import.meta.url), 'utf8')
  check('the requirement of the pull request that makes an ordinary-word ticker no claim is met exactly when the code has that rule',
    w && w.pr > 0 && w.met() === /export const isWordTicker = /.test(imp) && without.word === false && older.word === false && withChange.word === true, `here ${w && w.met()}; without the change ${without.word}, with no such export ${older.word}, with it ${withChange.word}`)
  const waiting = ARTICLES.filter((x) => x.requires && !REQUIREMENTS[x.requires].met()).map((x) => x.slug)
  check('an article whose requirement is unmet in this build is not published', waiting.every((s) => !publishedArticles().some((x) => x.slug === s)))
}

console.log('description')
{
  const noDesc = readArticle(file('The first paragraph, which says what the piece is about.\n\nThe second one.', { description: '""' })).article
  check('with no description in its front matter, the first paragraph is its description', noDesc && noDesc.description === 'The first paragraph, which says what the piece is about.')
  const long = leadDescription('> a note\n\n' + 'A [linked](/x) `word` and more words. '.repeat(10))
  check('...as plain words, after any note, cut at a word to at most 160 characters', long.length <= 160 && long.startsWith('A linked word and more') && !/[\[\]`(]/.test(long) && /\u2026$/.test(long), long)
}

console.log('JSON-LD')
{
  const a = must('Text.')
  /** @type {{ '@graph': any[] }} */
  const ld = JSON.parse(JSON.stringify(articleJsonLd({ site: SITE, url: `${SITE}/articles/a-test`, article: a, logo: SITE + '/logo.png' })))
  /** @param {string} t */
  const node = (t) => ld['@graph'].find((n) => n['@type'] === t)
  const art = node('Article')
  check('an Article with its headline, both days and its publisher, a WebPage and the breadcrumb Articles', art && art.headline === 'A test' && art.datePublished === '2030-01-01' && art.dateModified === '2030-01-02' && art.publisher && node('WebPage') && node('BreadcrumbList')?.itemListElement[1].item === `${SITE}/articles/`)
  const ids = new Set(ld['@graph'].map((n) => n['@id']))
  const refs = (JSON.stringify(ld).match(/\{"@id":"[^"]+"\}/g) || []).map((x) => JSON.parse(x)['@id'])
  /** @param {{ '@id': string }|undefined} ref */
  const byId = (ref) => ref && ld['@graph'].find((n) => n['@id'] === ref['@id'])
  const author = byId(art.author), publisher = byId(art.publisher)
  check('its author and its publisher are the Organization Proof of Stock with the site\'s logo, and no person is named', author && author === publisher && author['@type'] === 'Organization' && author.name === 'Proof of Stock' && author.logo && author.logo['@type'] === 'ImageObject' && author.logo.url === SITE + '/logo.png' && !/"Person"/.test(JSON.stringify(ld)))
  check('it carries a headline, a description and both days', art.headline && art.description === 'A synthetic article.' && art.datePublished && art.dateModified)
  check('every @id reference resolves inside the graph', refs.length > 0 && refs.every((x) => ids.has(x)), refs.filter((x) => !ids.has(x)).join(' '))
}

console.log('served')
{
  // After every article's day: a lastmod is never later than the day the sitemap is built (notAfter).
  const NOW = Date.parse('2030-06-01T12:00:00Z')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'articles-web-'))
  for (const c of ['base', 'rh']) { fs.mkdirSync(path.join(root, c, 'stock-peg'), { recursive: true }); fs.writeFileSync(path.join(root, c, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-17T10:00:00Z', chain: c === 'rh' ? 'robinhood' : 'base', items: [] })) }
  /** @type {any} */
  const fetchImpl = async (/** @type {unknown} */ url) => {
    const u = String(url), ok = (/** @type {unknown} */ body) => ({ ok: true, status: 200, json: async () => body })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
  const { port } = /** @type {{ port: number }} */ (await app.start(0, '127.0.0.1'))
  /** @param {string} p */
  const get = (p) => fetch(`http://127.0.0.1:${port}/stocks${p}`, { redirect: 'manual', headers: { accept: 'text/html' } })
  const shown = publishedArticles(), hidden = ARTICLES.filter((a) => !shown.includes(a))
  try {
    check('at least one article is published in this build', shown.length >= 1)
    for (const a of shown) {
      const r = await get(`/articles/${a.slug}`)
      const h = await r.text()
      const lds = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]) } catch (_) { return null } })
      const art = lds[0] && lds[0]['@graph'].find((/** @type {any} */ n) => n['@type'] === 'Article')
      check(`/articles/${a.slug}: 200, with its title, description, canonical URL, og tags and one JSON-LD Article dated as the page`,
        r.status === 200 && h.includes(`<title>${a.title.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')}</title>`) && h.includes('<meta name="description" content="') &&
        h.includes(`<link rel="canonical" href="${SITE}/articles/${a.slug}">`) && /<meta property="og:title"/.test(h) && /<meta property="og:description"/.test(h) &&
        lds.length === 1 && art && art.dateModified === a.updated && art.datePublished === a.published, `${r.status}`)
      const org = lds[0] && lds[0]['@graph'].find((/** @type {any} */ n) => art && n['@id'] === art.author?.['@id'])
      check(`/articles/${a.slug}: its Article has its headline and description, by the Organization Proof of Stock with the logo, no person`, art && art.headline === a.h1.slice(0, 110) && art.description === a.description && org && org['@type'] === 'Organization' && org.name === 'Proof of Stock' && org.logo?.url && art.publisher?.['@id'] === org['@id'] && !/"Person"/.test(JSON.stringify(lds[0])))
      check(`/articles/${a.slug}: no internal part of its draft on the served page`, articleLeaks(text(h.replace(/<script[\s\S]*?<\/script>/g, ''))).length === 0)
    }
    for (const a of hidden) check(`/articles/${a.slug} waits for ${a.requires}: a 404`, (await get(`/articles/${a.slug}`)).status === 404)
    const idx = await get('/articles/')
    const ih = await idx.text()
    check('/articles/ answers 200 and lists the published articles only, /articles moves there, an unknown one is a 404',
      idx.status === 200 && shown.every((a) => ih.includes(`<a href="${a.slug}">`)) && hidden.every((a) => !ih.includes(`<a href="${a.slug}">`)) &&
      (await get('/articles')).status === 301 && (await get('/articles/nope')).status === 404 && canonicalRedirect('/Articles') === '/articles/')
    const sm = await (await get('/sitemap.xml')).text()
    const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
    const pages = locs.length === 1 && /sitemap/.test(locs[0]) ? [] : locs
    // The sitemap may be an index of files: read every file it names.
    const all = pages.length ? pages : (await Promise.all(locs.map(async (l) => (await (await get(l.slice(SITE.length))).text())))).flatMap((x) => [...x.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]))
    const every = [...new Set([...locs, ...all])]
    const xmls = [sm, ...(pages.length ? [] : await Promise.all(locs.map(async (l) => (await (await get(l.slice(SITE.length))).text()))))]
    const lastmod = new Map(xmls.flatMap((x) => [...x.matchAll(/<url>\s*<loc>([^<]+)<\/loc>\s*(?:<lastmod>([^<]+)<\/lastmod>)?/g)].map((m) => [m[1], m[2] || null])))
    check('the sitemap gives each published article the day it was updated as its lastmod', shown.every((a) => lastmod.get(`${SITE}/articles/${a.slug}`) === a.updated), shown.map((a) => `${a.slug}=${lastmod.get(`${SITE}/articles/${a.slug}`)}`).join(' '))
    check('the sitemap has the index and each published article, and no waiting one', every.includes(`${SITE}/articles/`) && shown.every((a) => every.includes(`${SITE}/articles/${a.slug}`)) && hidden.every((a) => !every.includes(`${SITE}/articles/${a.slug}`)), every.filter((l) => l.includes('/articles')).join(' '))
    const llms = await (await get('/llms.txt')).text()
    check('llms.txt has a line per published article: its title, its URL, its day and its one-line summary', shown.every((a) => llms.includes(`- [${a.h1}](${SITE}/articles/${a.slug}) (${a.updated}): ${a.description}\n`)) && /^## Articles$/m.test(llms))
    check('llms.txt lists each published article by its URL, and no waiting one', shown.every((a) => llms.includes(`(${SITE}/articles/${a.slug})`)) && hidden.every((a) => !llms.includes(`/articles/${a.slug})`)))
  } finally {
    await app.stop?.()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

console.log('linked')
{
  const readme = fs.readFileSync(new URL('../docs/README.md', import.meta.url), 'utf8')
  check('the docs home links the articles', readme.includes('(https://proofofstock.com/articles/)'))
  check('the footer links the articles under Community', FOOT_COLUMNS.find((c) => c.label === 'Community')?.links.some((l) => l.href === 'articles/'))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
