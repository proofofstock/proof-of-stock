// apps/site-tabs.test.mjs: the bar at the top of every page (owner, 22.11; four tabs and one button since 09.12). Every
// page the site renders arrives with the same header set: the logo home, Now, Impostors, Demo Agent, Docs and Pricing (23.12) in
// that order, and one primary button, "Connect your agent", that opens the one-click MCP install on the landing (#mcp).
// The current tab is marked, and only it. Methodology, Proofs and the API reference are reached from Docs; Status and
// History from the footer of every page; none of their old addresses is gone. The landing's ticker sits under the terminal,
// and Robinhood Chain stays hidden there.
//
// Run: node apps/site-tabs.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { TABS, CTA, FOOT_COLUMNS, FOOT_LINE, siteTabs, siteBar, siteFoot, siteFootCols, tabOfDoc } from './stocks-nav.mjs'
import { tokenPage, notFoundPage } from './stocks-token-page.mjs'
import { labPage } from './stocks-lab-page.mjs'
import { LANDING_FOOT_IDS, landingFootRow } from './stocks-landing-foot.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const css = read('./stocks-web/style.css'), docsCss = read('./stocks-web/docs.css'), html = read('./stocks-web/index.html')
const barOf = (page) => (String(page).match(/<header class="site-bar[^"]*">[\s\S]*?<\/header>/) || [''])[0]
const navOf = (page) => (String(page).match(/<nav class="site-tabs" aria-label="Site">[\s\S]*?<\/nav>/) || [''])[0]
const tabsOf = (nav) => [...nav.matchAll(/<a class="site-tab" href="([^"]*)"( aria-current="page")?>([^<]*)<\/a>/g)].map((m) => ({ href: m[1], current: Boolean(m[2]), label: m[3] }))
const ctaOf = (bar) => { const m = String(bar).match(/<a class="site-cta(?: site-cta-later" id="site-cta)?" href="([^"]*)">[\s\S]*?<\/a>/); return m ? { href: m[1], text: m[0].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() } : null }
const brandOf = (bar) => (String(bar).match(/<a class="site-brand" href="([^"]*)"/) || [])[1]

// The home cut (owner, 24.12): four tabs; Now moved to the footer, Impostors reads Look-alikes (its address unchanged).
const OWNER_TABS = 'Demo Agent,Look-alikes,Docs,Pricing'

console.log('the bar itself')
{
  check('four tabs in the owner\'s order: Demo Agent, Look-alikes, Docs, Pricing (24.12); Now is in the footer', TABS.map((t) => t.label).join(',') === OWNER_TABS && !TABS.some((t) => t.id === 'now') && FOOT_COLUMNS.some((c) => c.links.some((l) => l.id === 'now' && l.href === 'now')))
  check('no Home tab: the logo is the way home', !TABS.some((t) => /home/i.test(t.id) || /^home$/i.test(t.label) || t.href === ''))
  check('Look-alikes opens the Impostor Report, at its old address', TABS.find((t) => t.id === 'impostors')?.href === 'impostors' && TABS.find((t) => t.id === 'impostors')?.label === 'Look-alikes')
  check('the button reads "Connect your agent" and opens the one-click install on the landing', CTA.label === 'Connect your agent' && CTA.href === '#mcp')
  for (const t of TABS) {
    const tabs = tabsOf(siteTabs({ current: t.id, root: '../' }))
    check(`with ${t.id} current, exactly that one tab is marked`, tabs.length === TABS.length && tabs.filter((x) => x.current).length === 1 && tabs.find((x) => x.current).label === t.label)
  }
  check('every href is relative to the root it is handed', tabsOf(siteTabs({ current: 'now', root: '../../' })).every((x, i) => x.href === '../../' + TABS[i].href))
  check('a page that is not a tab (status, history, a token) marks none', ['status', 'history', null, 'nope'].every((c) => tabsOf(siteTabs({ current: c })).every((x) => !x.current)))
  check('every docs page is under Docs, the methodology, proofs and API reference included', ['explanation/methodology.md', 'how-to/check-us.md', 'reference/http-api.md', 'README.md'].every((r) => tabOfDoc(r) === 'docs'))
  const bar = siteBar({ current: 'docs', root: '../../', extra: '<b>x</b>' })
  check('the bar: the logo links home, then the tabs, the slot, and the button last', brandOf(bar) === '../../' && bar.indexOf('site-brand') < bar.indexOf('site-tabs') && bar.indexOf('site-tabs') < bar.indexOf('site-extra') && bar.indexOf('site-extra') < bar.indexOf('site-cta'))
  check('the button is in the bar, relative to the root', ctaOf(bar)?.href === '../../#mcp' && ctaOf(bar)?.text === '+ Connect your agent', JSON.stringify(ctaOf(bar)))
  check('the bar needs nothing the CSP forbids: no inline style, script or handler', !/<script|<style|\sstyle=|\son[a-z]+=/.test(siteBar({ current: 'now' }) + siteFoot()))
  check('every class the bar and the footer use is styled in style.css, which every page loads', [...new Set([...(bar + siteFoot()).matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))].every((c) => new RegExp('\\.' + c + '[\\s{.:,\\[]').test(css)))
  check('the current tab is told to screen readers, not only drawn', /\.site-tab\[aria-current="page"\]/.test(css) && bar.includes('aria-current="page"'))
  // Owner, 09.12: a footer of four columns and one line, the same on every page.
  // The home cut (owner, 24.12): Impostors reads Look-alikes, and Product names the wallet scan, which the landing's row takes.
  const COLS = 'Product: Now, Look-alikes, Demo Agent, Scan a wallet, Check a token, Guides, Articles | Developers: Docs, Token list, MCP tools, Connect your agent, Widget, API reference, Look-alike list, llms.txt, Badge, Agent test | Trust: How we check, Proofs, Status, History, Track record, security.txt | Company: Pricing, Terms, Privacy, Security, Integrators, About, Contact, X, Telegram'
  check('the footer: four columns in the owner\'s order, each with its links', FOOT_COLUMNS.map((c) => `${c.label}: ${c.links.map((l) => l.label).join(', ')}`).join(' | ') === COLS)
  check('the footer\'s bottom line', FOOT_LINE === '© Proof of Stock · Built on Base' && siteFoot().includes('<span class="sf-copy">© Proof of Stock · Built on Base</span>'))
  const company = Object.fromEntries(FOOT_COLUMNS[3].links.map((l) => [l.label, l.href]))
  check('Company: Pricing, Terms, Privacy, a Contact that mails hello@, the project\'s X and Telegram', company.Pricing === 'pricing' && company.Terms === 'terms' && company.Privacy === 'privacy' && company.Contact === 'mailto:hello@proofofstock.com' && company.X === 'https://x.com/proofofstock' && company.Telegram === 'https://t.me/ProofofStockBot')
  check('a link out of the site opens apart and passes no opener; a link in it does not', [...siteFoot({ root: '../' }).matchAll(/<a class="sf-link" href="([^"]*)"([^>]*)>/g)].every((m) => /^https:/.test(m[1]) === /target="_blank" rel="me noopener noreferrer"/.test(m[2])))
  // Owner, 23.12: /about is published, and Company links it once, after Integrators.
  check('About is linked once, in Company, to /about', FOOT_COLUMNS.flatMap((c) => c.links.filter((l) => /about/i.test(l.label + l.href)).map((l) => `${c.label}:${l.href}`)).join() === 'Company:about')
  // The exam's place after Status left the footer with the home cut (owner, 24.12): the hero card's Proof names it.
  check('on the landing, Status carries the live dot and nothing after it; elsewhere a plain link', /<a class="sf-link" href="\.\/status" id="foot-status"><span class="foot-dot" aria-hidden="true"><\/span>Status<\/a><a /.test(landingFootRow({ root: './' })) && !/<!--exam-->/.test(landingFootRow({ root: './' }) + siteFootCols()) && !/foot-status|<!--exam-->/.test(siteFoot()))
}

console.log('the bar fits: the button never hidden, the tabs never wrapped or scrolled sideways')
{
  // Measured in a browser on 09.12, every width from 320 to 1600px on the landing, /now, /token, /impostors, /status,
  // /api and the docs: no element of the bar outside the window, the tabs on one row, nothing overlapping, the button
  // shown. One row from 901px (from 1101px beside the docs search box); below that the tabs take a row of their own.
  // One exception (the home cut, owner 24.12): on the landing, while the hero's own Connect button is on screen, the bar's
  // stands aside by visibility, keeping its place; app.js sets .is-off, and without the script it shows.
  const hides = [...css.matchAll(/(^|\n)([^{}\n]*\.site-cta[^{}\n]*)\{([^}]*)\}/g)].filter((m) => /visibility: hidden|display: none/.test(m[3])).map((m) => m[2].trim())
  check('the button is never hidden by a rule, but on the landing while the hero\'s own shows, by visibility only', !/\.site-cta \{[^}]*display: none/.test(css) && JSON.stringify(hides) === JSON.stringify(['.site-cta-later.is-off']) && /\.site-cta-later\.is-off \{ visibility: hidden; opacity: 0; pointer-events: none; \}/.test(css), JSON.stringify(hides))
  check('...only the landing\'s bar carries that class, and only app.js adds .is-off', siteBar({ current: 'home' }).includes('class="site-cta site-cta-later" id="site-cta"') && !['now', 'docs', null].some((c) => siteBar({ current: c }).includes('site-cta-later')) && !html.includes('is-off'))
  check('the tabs never wrap and never scroll sideways', /\.site-tabs \{[^}]*flex-wrap: nowrap;/.test(css) && !/\.site-tabs \{[^}]*overflow-x: auto/.test(css) && !/\.site-tabs \{ flex-wrap: wrap/.test(css))
  check('below 900px the brand, the scan and the button share a row and the tabs take their own', /@media \(max-width: 900px\) \{\n  \.site-bar, \.site-bar\.has-extra \{ grid-template-columns: minmax\(0, 1fr\) auto auto; grid-template-areas: "brand scan cta" "tabs tabs tabs" "extra extra extra";/.test(css))
  check('on a phone the scan joins the tabs\' row, after them, with no row of its own (owner, 19.12; measured by apps/site-bar-phone-browser.test.mjs)', /@media \(max-width: 560px\) \{\n  \.site-bar, \.site-bar\.has-extra \{ grid-template-columns: minmax\(0, 1fr\) auto auto; grid-template-areas: "brand cta cta" "tabs tabs scan" "extra extra extra"; column-gap: 0; \}/.test(css))
  check('the scan is never hidden by a rule, and its words shorten only where the row is tight', !/\.site-scan \{[^}]*display: none/.test(css) && /@media \(max-width: 1240px\) and \(min-width: 901px\) \{ \.site-scan-long \{ display: none; \} \.site-scan-short \{ display: inline; \}/.test(css))
  check('beside the docs search box below 1100px the search takes a row under the tabs, the scan and the button', /@media \(max-width: 1100px\) \{\n  \.site-bar\.has-extra \{ grid-template-columns: auto minmax\(0, 1fr\) auto auto; grid-template-areas: "brand tabs scan cta" "extra extra extra extra";/.test(css))
  check('on the narrowest phones the logo stands alone and the tabs tighten, so all four fit at 320px', /@media \(max-width: 360px\) \{ \.site-name \{ display: none; \} \.site-tab, \.site-scan \{ padding: 8px 4px; font-size: var\(--fs-sm\); \} \}/.test(css))
  check('on a phone the bar scrolls away with the page', /@media \(max-width: 760px\) \{\n  \.site-bar, \.site-bar\.has-extra \{ position: static;/.test(css))
  check('docs: the sticky sidebar starts below the taller bar between a phone and a wide window', /@media \(max-width: 1100px\) and \(min-width: 901px\) \{ \.dx-side \{ top: 109px;/.test(docsCss) && /@media \(max-width: 900px\) and \(min-width: 761px\) \{ \.dx-side \{ top: 144px;/.test(docsCss))
}

console.log('the landing: the bar\'s Connect waits until the hero\'s own has scrolled away (the home cut, owner 24.12)')
{
  const src = (read('./stocks-web/app.js').match(/\n {2}function laterCta\(win\) \{[\s\S]*?\n {2}\}\n {2}laterCta\(window\)\n/) || [''])[0]
  const laterCta = src ? new Function(src.replace(/\n {2}laterCta\(window\)\n$/, '\nreturn laterCta'))() : null
  // A stand-in page: the bar's button, the hero's at a given place, and an observer the test calls.
  const run = (heroBottom, withIo = true) => {
    const cls = new Set(), attrs = new Map()
    const top = { classList: { toggle: (c, on) => { if (on) cls.add(c); else cls.delete(c) } }, setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k) }
    const hero = { getBoundingClientRect: () => ({ bottom: heroBottom }) }
    let cb = null
    const win = { document: { getElementById: (id) => (id === 'site-cta' ? top : id === 'hero-cta' ? hero : null) }, IntersectionObserver: withIo ? function (f) { cb = f; this.observe = () => {} } : undefined }
    const ran = laterCta(win)
    return { ran, off: () => cls.has('is-off') && attrs.get('aria-hidden') === 'true' && attrs.get('tabindex') === '-1', on: () => !cls.has('is-off') && !attrs.has('aria-hidden') && !attrs.has('tabindex'), fire: (e) => cb && cb([e]) }
  }
  check('the script holds the bar\'s button for the landing\'s hero button, by their ids, on the page and in the bar', laterCta && html.includes('<a class="hero-cta" id="hero-cta" href="#mcp">') && siteBar({ current: 'home' }).includes('id="site-cta"'))
  const atTop = run(600)
  check('at the top, with the hero\'s button on screen, the bar\'s steps aside: unseen, unheard, out of the tab order', atTop.ran === true && atTop.off())
  atTop.fire({ isIntersecting: false, boundingClientRect: { bottom: -10 } })
  check('...and once the hero\'s has scrolled up out of view, it is back', atTop.on())
  atTop.fire({ isIntersecting: true, boundingClientRect: { bottom: 300 } })
  check('...and steps aside again when the hero\'s comes back', atTop.off())
  const below = run(-50)
  check('a page opened scrolled past the hero shows it at once', below.ran === true && below.on())
  below.fire({ isIntersecting: false, boundingClientRect: { bottom: 900 } })
  check('...and a hero below the screen (not yet reached) is not "passed": it stays aside', below.off())
  const noIo = run(600, false)
  check('without IntersectionObserver (or without the script) nothing is hidden: the button shows', noIo.ran === false && noIo.on())
  check('it holds its place while aside: hidden by visibility, never removed, so nothing shifts', /\.site-cta-later\.is-off \{ visibility: hidden; opacity: 0; pointer-events: none; \}/.test(css) && !/\.site-cta-later[^{]*\{[^}]*display: none/.test(css))
}

console.log('the landing: the bar on top, the terminal, the install the button opens')
{
  check('the landing has one placeholder for the bar, right after the background and before the hero', /<div class="bg"[^\n]*\n  <!--site-bar-->\n\n  <header class="hero">/.test(html) && html.split('<!--site-bar-->').length === 2)
  // The home cut (owner, 24.12) took the ticker; it is back as a thin band since 25.12, where it stood: under the
  // comparison, above the terminal. motion.js loops it; app.js writes nothing into it.
  const tape = html.indexOf('<!--tape-->'), cut = html.indexOf('id="dry-run"'), term = html.indexOf('id="terminal"'), agents = html.indexOf('<section class="agents sec"')
  check('the tape stands where the ticker stood: under the comparison, above the terminal', html.split('<!--tape-->').length === 2 && tape > cut && cut > 0 && tape < term && term < agents, `cut ${cut}, tape ${tape}, terminal ${term}, agents ${agents}`)
  check('...and app.js writes nothing into it', !/\$\('#tape'\)|getElementById\('tape'\)|function tape \(/.test(read('./stocks-web/app.js')))
  check('Robinhood Chain stays hidden on the landing', /<body class="no-rh">/.test(html))
  check('the one-click install the button opens is on the landing, once', html.split(' id="mcp"').length === 2)
  // Owner, 23.11: out of beta. Neither the landing's footer nor a docs page's header says beta any more.
  check('no page says beta: not the landing footer, not the docs header', !/beta-tag|>beta</i.test(html) && !/beta-tag|>beta</i.test(read('./stocks-docs.mjs')))
  // The landing keeps its own lead (the brand, the links for agents) and its icons around the shared columns and line,
  // which the server writes in (stocks-web.mjs), so they are the same as on every other page.
  const foot = (html.match(/<footer class="site-foot foot sec">[\s\S]*?<\/footer>/) || [''])[0]
  // Since 23.12 the landing's footer is one row of about ten of the columns' links (apps/stocks-landing-foot.mjs).
  check('the landing footer: its lead (the brand only: no row of chips, owner 12.12), then its row of links, the note, and the shared line before its icons', /<div class="sf-lead">\s*<div class="foot-brand">[\s\S]*?<\/div>\s*<\/div>\s*<\/div>\s*<!--site-foot-row-->\s*<p class="foot-note">[\s\S]*<div class="sf-bottom">\s*<!--site-foot-line-->\s*<span class="foot-meta">/.test(foot), foot.slice(0, 200))
  // Owner, 09.12: an Email button beside X, Telegram, the bot and GitHub, the same size and stroke, to hello@.
  const mailSvg = decodeURIComponent((css.match(/\.i-mail \{ --i: url\("data:image\/svg\+xml,([^"]+)"\)/) || [])[1] || '')
  check('the icon row ends with Email before GitHub: a mailto hello@, named Email, an envelope drawn in the icons\' stroke', /<span class="i i-bot" aria-hidden="true"><\/span><\/a>\s*<a class="foot-ic" href="mailto:hello@proofofstock\.com" aria-label="Email"[^>]*><span class="i i-mail" aria-hidden="true"><\/span><\/a>\s*<!--source-->/.test(foot) && /viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1\.5' stroke-linecap='round' stroke-linejoin='round'/.test(mailSvg))
  check('the landing lead carries no links: the feeds and the badge are rows in Developers, the methodology one in Trust (owner, 12.12)', !/<a |foot-nav|foot-link/.test((foot.match(/<div class="sf-lead">[\s\S]*?<!--site-foot-row-->/) || ['<a '])[0]) && ['tokenlist.json', 'denylist.json', 'docs/how-to/embed-a-badge.md'].every((h) => FOOT_COLUMNS[1].links.some((l) => l.href === h)))
  check('the disclaimer under the columns is plain text: no dotted link inside it', /<p class="foot-note">[^<]*(<span class="rh-only">[^<]*<\/span>[^<]*)?<\/p>/.test(foot) && /named in each answer and in the methodology\.<\/p>/.test(foot))
}

console.log('served: every page has the same header set, and nothing that left the bar is out of reach')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'site-tabs-'))
const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const base = `http://127.0.0.1:${port}`
const get = (p) => fetch(base + p, { headers: { accept: 'text/html' } })
const abs = (href, from) => { const u = new URL(href, base + from); return u.pathname + u.hash }
try {
  // [path, the tab marked (null: none)]
  const pages = [
    ['/stocks/', null], ['/stocks/now', null], ['/stocks/impostors', 'impostors'], ['/stocks/demo', 'demo'], ['/stocks/pricing', 'pricing'],
    ['/stocks/status', null], ['/stocks/history', null], ['/stocks/api', 'docs'], ['/stocks/agent-test', null],
    ['/stocks/docs/', 'docs'], ['/stocks/docs/explanation/methodology.md', 'docs'], ['/stocks/docs/how-to/check-us.md', 'docs'],
    ['/stocks/docs/reference/http-api.md', 'docs'], ['/stocks/docs/how-to/alert-on-gap.md', 'docs'],
  ]
  const sets = new Map(), feet = new Map(), opened = new Map()
  // A token page needs issuer lists and /lab a private folder, which this server has neither of: their own renderers
  // write them, read as if served at their address.
  const rendered = new Map([
    ['/stocks/token/NVDA', tokenPage({ ticker: 'NVDA', versions: [], lookalikes: { items: [], unavailable: [] }, faq: [], dataAt: Date.now(), now: Date.now(), assets: { css: 'a', docsCss: 'b' } })],
    ['/stocks/token/ZZQ', notFoundPage({ word: 'ZZQ', suggest: [], assets: { css: 'a', docsCss: 'b' } })],
    ['/stocks/lab', labPage({ board: null, golden: null, crash: null, version: '9.9.9', assets: { css: 'a', docsCss: 'b', labCss: 'c' } })],
  ])
  for (const p of rendered.keys()) pages.push([p, null])
  for (const [p, current] of pages) {
    const r = rendered.has(p) ? { status: 200, text: async () => rendered.get(p) } : await get(p)
    const page = await r.text()
    const bar = barOf(page)
    const tabs = tabsOf(navOf(bar))
    const cta = ctaOf(bar)
    check(`${p}: answers with one bar and no placeholder left over`, r.status === 200 && page.split('class="site-bar').length === 2 && !page.includes('<!--site-bar-->'), String(r.status))
    // The header set, as a browser resolves it from this page: the logo's target, each tab's label and target, the button.
    const set = JSON.stringify({ home: abs(brandOf(bar) || '#none', p), tabs: tabs.map((t) => `${t.label}=${abs(t.href, p)}`), cta: cta && `${cta.text}=${abs(cta.href, p)}` })
    sets.set(p, set)
    check(`${p}: the four tabs in order and the button`, tabs.map((t) => t.label).join(',') === OWNER_TABS && cta?.text === '+ Connect your agent', set)
    // The wallet scan (owner, 17.12): its entry on every page, between the tabs and the button, to /scan.
    const scanA = (bar.match(/<a class="site-scan" href="([^"]*)"/) || [])[1]
    check(`${p}: the "Scan a wallet" entry, between the tabs and the button, to /scan`, scanA && abs(scanA, p) === '/stocks/scan' && bar.indexOf('site-tabs') < bar.indexOf('site-scan') && bar.indexOf('site-scan') < bar.indexOf('site-cta'), String(scanA))
    check(`${p}: ${current || 'no tab'} marked, and only it`, tabs.filter((t) => t.current).map((t) => t.label).join() === (current ? TABS.find((t) => t.id === current).label : ''))
    // The footer set: each column's name and its links' words and targets as a browser resolves them, and the line.
    const footers = page.match(/<footer class="site-foot[ "]/g) || []
    const cols = (page.match(/<div class="sf-cols">[\s\S]*?<\/div>/) || [''])[0]
    const fset = JSON.stringify({ cols: [...cols.matchAll(/<nav class="sf-col" aria-label="([^"]+)"><p class="sf-head">[^<]*<\/p>([\s\S]*?)<\/nav>/g)].map((m) => `${m[1]}: ` + [...m[2].matchAll(/<a class="sf-link" href="([^"]*)"[^>]*>(?:<span[^>]*><\/span>)?([^<]+)<\/a>/g)].map((a) => `${a[2]}=${/^(https|mailto):/.test(a[1]) ? a[1] : abs(a[1], p)}`).join(', ')), line: (page.match(/<span class="sf-copy">([^<]*)<\/span>/) || [])[1] })
    feet.set(p, fset)
    check(`${p}: one footer, after the page's own content`, footers.length === 1 && page.lastIndexOf('<footer class="site-foot') > page.lastIndexOf('</main>'), String(footers.length))
    if (p === '/stocks/') {
      // The landing's row: each link is a column's, with the column's words and target, none twice, Pricing among them.
      const row = (page.match(/<nav class="sf-row" aria-label="Footer">([\s\S]*?)<\/nav>/) || [])[1] || ''
      const got = [...row.matchAll(/<a class="sf-link" href="([^"]*)"[^>]*>(?:<span[^>]*><\/span>)?([^<]+)<\/a>/g)].map((a) => `${a[2]}=${abs(a[1], p)}`)
      const all = FOOT_COLUMNS.flatMap((c) => c.links)
      const secOn = page.includes('href="./security"')
      const wantRow = LANDING_FOOT_IDS.map((id) => (id === 'security' && !secOn ? 'security-txt' : id)).map((id) => all.find((l) => l.id === id)).filter((l) => !!l).map((l) => `${l.label}=${abs('./' + l.href, p)}`)
      // The home cut (owner, 24.12): these twelve. Guides, Proofs and Integrators left the row: the docs reach them (below).
      const OWNER_ROW = ['Now=/stocks/now', 'Look-alikes=/stocks/impostors', 'Demo Agent=/stocks/demo', 'Scan a wallet=/stocks/scan', 'Docs=/stocks/docs/', 'API reference=/stocks/api', 'Pricing=/stocks/pricing', 'Track record=/stocks/record', 'Status=/stocks/status', secOn ? 'Security=/stocks/security' : 'security.txt=/stocks/.well-known/security.txt', 'Terms=/stocks/terms', 'Privacy=/stocks/privacy']
      check('/stocks/: the footer is one row of the owner\'s twelve of the columns\' links, each with its words and target, none twice, and the same line', !page.includes('class="sf-cols"') && got.length === 12 && new Set(got).size === got.length && JSON.stringify(got) === JSON.stringify(wantRow) && JSON.stringify(got) === JSON.stringify(OWNER_ROW) && (page.match(/<span class="sf-copy">([^<]*)<\/span>/) || [])[1] === FOOT_LINE.replace(/&/g, '&amp;'), got.join(' '))
      for (const m of row.matchAll(/href="([^"]*)"/g)) { if (/^(https|mailto):/.test(m[1])) continue; const u = abs(m[1], p).split('#')[0]; if (!opened.has(u)) opened.set(u, (await get(u)).status) }
      // security.txt is off the row because /security, which the row links, links it in its own text; without that page
      // it stands in the row itself. Either way the home page leads to it.
      if (got.some((x) => x.startsWith('Security='))) {
        const sec = await (await get('/stocks/security')).text()
        const own = sec.replace(/<footer class="site-foot[\s\S]*?<\/footer>/, '')
        check('/stocks/: security.txt is off the row, and /security links it in its own text', !got.some((x) => /security\.txt/.test(x)) && /<a href="https:\/\/proofofstock\.com\/\.well-known\/security\.txt">/.test(own))
      } else check('/stocks/: with no /security page, security.txt is in the row itself', got.includes('security.txt=/stocks/.well-known/security.txt'), got.join(' '))
      const off = landingFootRow({ root: './', security: false })
      check('the row built without /security links security.txt in its place, and Security not at all', off.includes('<a class="sf-link" href="./.well-known/security.txt">security.txt</a>') && !off.includes('href="./security"') && off.indexOf('security.txt') > off.indexOf('Status') && off.indexOf('security.txt') < off.indexOf('Terms'))
    }
    for (const m of cols.matchAll(/href="([^"]*)"/g)) { if (/^(https|mailto):/.test(m[1])) continue; const u = abs(m[1], p).split('#')[0]; if (!opened.has(u)) opened.set(u, (await get(u)).status) }
    for (const u of [brandOf(bar), ...tabs.map((t) => t.href)].map((h) => abs(h, p))) if (!opened.has(u)) opened.set(u, (await get(u)).status)
  }
  const want = JSON.stringify({ home: '/stocks/', tabs: TABS.map((t) => `${t.label}=/stocks/${t.href}`), cta: '+ Connect your agent=/stocks/#mcp' })
  const odd = [...sets].filter(([, s]) => s !== want).map(([p]) => p)
  check('every page has the same header set: the logo home, the four tabs to the same pages, the button to the landing\'s #mcp', odd.length === 0, odd.join(' ') + ' ' + (odd[0] ? sets.get(odd[0]) : ''))
  const fwant = JSON.stringify({ cols: FOOT_COLUMNS.map((c) => `${c.label}: ` + c.links.map((l) => `${l.label}=${/^(https|mailto):/.test(l.href) ? l.href : '/stocks/' + l.href.replace(/^#/, '#')}`).join(', ').replaceAll('=/stocks/#', '=/stocks/#')), line: FOOT_LINE })
  const fodd = [...feet].filter(([p, s]) => p !== '/stocks/' && s !== fwant).map(([p]) => p)
  check('every page but the landing has the same footer: the four columns with the same links to the same pages, and the same line', fodd.length === 0, fodd.join(' ') + ' ' + (fodd[0] ? feet.get(fodd[0]) : '') + ' WANT ' + fwant)
  // The scan joined the footer with the home cut (owner, 24.12); /scan itself is the one page whose footer leaves it out,
  // so a page never links to itself there (outside review of #777). Every other footer link stays.
  {
    /** @param {string} p */
    const footLinks = async (p) => [...(((await (await get(p)).text()).match(/<footer class="site-foot[\s\S]*?<\/footer>/) || [''])[0]).matchAll(/class="sf-link" href="([^"]*)"/g)].map((m) => /^(https|mailto):/.test(m[1]) ? m[1] : abs(m[1], p))
    const onScan = await footLinks('/stocks/scan'), onNow = await footLinks('/stocks/now')
    check('/stocks/scan: its footer does not link /scan, and keeps every other link', onNow.includes('/stocks/scan') && JSON.stringify(onScan) === JSON.stringify(onNow.filter((u) => u !== '/stocks/scan')), onScan.join(' '))
  }
  // The two data feeds fail closed with a 503 while their list is not read, as here: an answer, not a broken link. Here
  // exactly 503: a 200 would be a list served that was never read.
  const FEEDS = new Set(['/stocks/tokenlist.json', '/stocks/denylist.json'])
  check('every page the logo, a tab or a footer link opens answers 200 (a data feed: 503, its list not read here)', [...opened].every(([u, s]) => FEEDS.has(u) ? s === 503 : s === 200) && [...FEEDS].every((u) => opened.has(u)), JSON.stringify(Object.fromEntries(opened)))
  const landing = await (await get('/stocks/')).text()
  check('the served landing: the bar before the hero, the tape over the terminal, and the #mcp install the button opens', landing.indexOf('class="site-bar') < landing.indexOf('<header class="hero">') && landing.split('<!--tape-->').length === 2 && landing.indexOf('<!--tape-->') < landing.indexOf('id="terminal"') && landing.indexOf('<header class="hero">') < landing.indexOf('id="terminal"') && / id="mcp"/.test(landing))
  check('the anchors the footer points at on the landing are there: the check (#terminal) and the install (#mcp)', FOOT_COLUMNS.flatMap((c) => c.links).filter((l) => l.href.startsWith('#')).every((l) => landing.includes(` id="${l.href.slice(1)}"`)))
  check('the served landing has no footer placeholder left', !/<!--site-foot-(cols|line)-->/.test(landing))
  // The home cut (owner, 24.12): the landing's row is twelve links. Every other link the columns hold is on every docs
  // page's footer, and every page among them is in the sitemap: dropped from the home page, never from the site.
  {
    const rowIds = new Set(LANDING_FOOT_IDS)
    const dropped = FOOT_COLUMNS.flatMap((c) => c.links).filter((l) => !rowIds.has(l.id) && !/^(https|mailto):|^#/.test(l.href))
    const docsFoot = (await (await get('/stocks/docs/')).text()).match(/<div class="sf-cols">[\s\S]*?<\/div>/)?.[0] || ''
    const sitemap = await (await get('/stocks/sitemap.xml')).text()
    const inDocs = new Set([...docsFoot.matchAll(/href="([^"]*)"/g)].map((m) => abs(m[1], '/stocks/docs/')))
    const notInDocs = dropped.filter((l) => !inDocs.has(abs('/stocks/' + l.href, '/stocks/')))
    const FEED = /\.(json|txt|svg)$/
    const notMapped = dropped.filter((l) => !FEED.test(l.href) && !sitemap.includes(`/${l.href.replace(/^\.\//, '')}</loc>`))
    check('every link the landing\'s row dropped is on the docs\' footer, Guides, Proofs, Integrators, Widget, Badge, About and History among them', dropped.length >= 10 && notInDocs.length === 0 && ['guides', 'proofs', 'integrators', 'widget', 'badge', 'about', 'history'].every((id) => dropped.some((l) => l.id === id)), notInDocs.map((l) => l.id).join() + ' | ' + dropped.map((l) => l.id).join())
    check('...and every page among them is in the sitemap', notMapped.length === 0, notMapped.map((l) => l.href).join())
  }
  const docsPage = await (await get('/stocks/docs/how-to/alert-on-gap.md')).text()
  check('the docs keep their search box, in the bar', /<header class="site-bar has-extra">[\s\S]*?<input id="dx-q"[\s\S]*?<\/header>/.test(docsPage))
  // What left the bar on 09.12 is still there: every old address answers, and Docs reaches each of them.
  const old = ['/stocks/docs/explanation/methodology.md', '/stocks/docs/how-to/check-us.md', '/stocks/api', '/stocks/status', '/stocks/history']
  const st = await Promise.all(old.map(async (u) => [u, (await get(u)).status]))
  check('every page that was a tab still answers at its old address', st.every(([, s]) => s === 200), JSON.stringify(st))
  const side = (docsPage.match(/<aside class="dx-side"[\s\S]*?<\/aside>/) || [''])[0]
  const sideLinks = new Map([...side.matchAll(/<a class="side-link[^"]*" href="([^"]*)">[\s\S]*?<\/span>([^<]+)<\/a>/g)].map((m) => [m[2], abs(m[1], '/stocks/docs/how-to/alert-on-gap.md')]))
  check('the docs sidebar has How we check, Proofs and API reference, to their pages', sideLinks.get('How we check') === '/stocks/docs/explanation/methodology.md' && sideLinks.get('Proofs') === '/stocks/docs/how-to/check-us.md' && sideLinks.get('API reference') === '/stocks/api', JSON.stringify(Object.fromEntries(sideLinks)))
  const home = await (await get('/stocks/docs/')).text()
  const cards = new Map([...home.matchAll(/<a class="qa-item" href="([^"]*)"><span class="qa-q">([^<]+)<\/span>/g)].map((m) => [m[2], abs(m[1], '/stocks/docs/')]))
  check('the docs home leads to How we check, Proofs and API reference', cards.get('How we check') === '/stocks/docs/explanation/methodology.md' && cards.get('Proofs') === '/stocks/docs/how-to/check-us.md' && cards.get('API reference') === '/stocks/api', JSON.stringify(Object.fromEntries(cards)))
  const report = await (await get('/stocks/impostors')).text()
  check('the Impostor Report links History beside its case archive', /<p><b>Case archive<\/b> <a href="history">History<\/a>/.test(report))
} finally {
  await app.stop()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
