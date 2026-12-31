// apps/stocks-nav.mjs: the bar at the top of every page the site renders, and the footer at the bottom of every page.
//
// The bar (owner, 09.12: nine tabs were too many): the logo, which is the way home, then four tabs (the home cut, owner
// 24.12: Demo Agent, Look-alikes, Docs, Pricing; Now moved to the footer) and two buttons on the right, "Scan a wallet"
// and "Connect your agent", which opens the one-click MCP install on the landing (#mcp: Claude, Cursor, VS Code, LM
// Studio). On the landing the bar's Connect button stands aside while the hero's own one is on screen (siteBar below).
// Methodology, Proofs and the API reference are reached from Docs; Status and History from the footer, whose four columns (Product, Developers, Trust, Company) and bottom line
// are the same on every page. Every old address still answers: only the links moved.
//
// One function writes the bar for the landing (apps/stocks-web/index.html, through its <!--site-bar--> placeholder)
// and every other page, so the tabs are the same everywhere and only the current one changes. Plain links, no script:
// a reader that runs none (a crawler, an agent, a judge's AI helper) gets the same navigation.
//
// Every href is relative to the site's root, handed in as `root` ('./' at the top level, '../../' two folders down in
// the docs), because the public site lives at the domain's root and the app under /stocks (stocks-web.mjs BASE_PATH):
// a relative link is right in both.

import { SECURITY_PAGE_ON } from './stocks-security-page.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** The tabs, in order (owner, 09.12; the home cut, 24.12). No Home tab: the logo is the way home. Now, every issuer token
 * against the chain, is in the footer since 24.12: it is for people, and the site speaks to agents first. */
export const TABS = Object.freeze([
  // An agent buying through the guard, live (owner, 25.11). "Demo Agent", never a bare "Demo": alone it reads as if
  // the product itself were a demo.
  Object.freeze({ id: 'demo', label: 'Demo Agent', href: 'demo' }),
  // The look-alikes of the issuers' tokens, ranked and dated: the case archive and its history are under it. Called
  // Look-alikes since 24.12 (owner); the address stays /impostors.
  Object.freeze({ id: 'impostors', label: 'Look-alikes', href: 'impostors' }),
  // Docs carries what were tabs until 09.12: How we check (the methodology), Proofs and the API reference.
  Object.freeze({ id: 'docs', label: 'Docs', href: 'docs/' }),
  // What costs what (owner, 23.12: in the bar and the footer). The footer keeps it under Company, as Product keeps Now.
  Object.freeze({ id: 'pricing', label: 'Pricing', href: 'pricing' }),
])

/** The one primary button: the one-click MCP install on the landing (#402, #446). */
export const CTA = Object.freeze({ label: 'Connect your agent', href: '#mcp' })

/**
 * The wallet scan (owner, 17.12: a funnel in the bar's empty right side): an action, drawn as one, between the tabs and
 * the call. A visitor pastes a wallet and sees whether the stock tokens in it are the issuers' own (/scan). Plain words,
 * never "checker" (owner rule).
 */
export const SCAN = Object.freeze({ id: 'scan', label: 'Scan a wallet', short: 'Scan', href: 'scan' })

/** Which tab a docs page (its path under docs/) is under: all of them are under Docs since 09.12. */
export const tabOfDoc = () => 'docs'

/**
 * The site's tabs, the current one marked with aria-current="page". A page that is not a tab (/status, /history, a
 * token page) passes its own id, or null, and no tab is marked.
 * @param {object} p
 * @param {string|null} p.current  a TABS id
 * @param {string} [p.root]   the site's root relative to the page: './' or '../' …
 */
export function siteTabs ({ current, root = './' }) {
  return `<nav class="site-tabs" aria-label="Site">${TABS.map((t) =>
    `<a class="site-tab" href="${esc(root + t.href)}"${t.id === current ? ' aria-current="page"' : ''}>${esc(t.label)}</a>`).join('')}</nav>`
}

/**
 * The scan's entry in the bar: a radar mark and the words, marked as the page when /scan is open. The short word is for
 * the narrow widths, where the bar's CSS shows it instead (the link's name stays the whole phrase).
 * @param {object} p
 * @param {string|null} p.current
 * @param {string} [p.root]
 */
export function siteScan ({ current, root = './' }) {
  // On /scan itself the page's own form is the scan: a second one in the bar only repeated it (owner, 19.12).
  if (current === SCAN.id) return ''
  return `<a class="site-scan" href="${esc(root + SCAN.href)}" aria-label="${esc(SCAN.label)}"><span class="site-scan-radar" aria-hidden="true"></span><span class="site-scan-long" aria-hidden="true">${esc(SCAN.label)}</span><span class="site-scan-short" aria-hidden="true">${esc(SCAN.short)}</span></a>`
}

/**
 * The whole bar: the brand (home), the tabs, an optional slot (the docs search box) and the call to connect an agent.
 * @param {object} p
 * @param {string|null} p.current
 * @param {string} [p.root]
 * @param {string} [p.extra]  trusted HTML of our own, placed between the tabs and the call
 */
export function siteBar ({ current, root = './', extra = '' }) {
  // On /scan there is no scan entry, so on a phone the tabs take its place too (no-scan).
  // On the landing the hero has its own "Connect your agent" (owner, 24.12: shown twice on the first screen). The bar's
  // keeps its place and is drawn as written; app.js (laterCta) hides it, by visibility only so nothing moves, while the
  // hero's button is on screen or below it, and shows it once that one has scrolled up out of view. No script: it shows.
  const later = current === 'home'
  return `<header class="site-bar${extra ? ' has-extra' : ''}${current === SCAN.id ? ' no-scan' : ''}">
    <a class="site-brand" href="${esc(root)}" aria-label="Proof of Stock, home"><span class="site-logo" aria-hidden="true"></span><span class="site-name">Proof of Stock</span></a>
    ${siteTabs({ current, root })}${extra ? `\n    <div class="site-extra">${extra}</div>` : ''}
    ${siteScan({ current, root }) || '<!-- no scan entry: this page is the scan -->'}
    <a class="site-cta${later ? ' site-cta-later" id="site-cta' : ''}" href="${esc(root + CTA.href)}"><span aria-hidden="true">+</span> ${esc(CTA.label)}</a>
  </header>`
}

/**
 * The footer on every page (owner, 09.12): four columns of links and one bottom line. Product, Developers, Trust,
 * Company. Status and History, which left the bar, are under Trust. A link is relative to the site's root unless it
 * is a full address (mailto:, X, Telegram), which opens apart. Every page a column names exists (apps/site-tabs.test.mjs
 * opens each one); there is no About page and none is linked.
 */
export const FOOT_COLUMNS = Object.freeze([
  Object.freeze({ label: 'Product', links: Object.freeze([
    Object.freeze({ id: 'now', label: 'Now', href: 'now' }),
    // Tokenized stocks on Solana against the share (apps/stocks-desk-page.mjs). Footer only: the top bar is unchanged.
    Object.freeze({ id: 'desk', label: 'Desk', href: 'desk' }),
    Object.freeze({ id: 'impostors', label: 'Look-alikes', href: 'impostors' }),
    Object.freeze({ id: 'demo', label: 'Demo Agent', href: 'demo' }),
    // The wallet scan, the bar's button (SCAN), named here too so the footer links it.
    Object.freeze({ id: 'scan', label: SCAN.label, href: SCAN.href }),
    // The check on the home page: the terminal where a person pastes an address or a ticker.
    Object.freeze({ id: 'check', label: 'Check a token', href: '#terminal' }),
    // Short answers to the questions people type about tokenized stocks (search work, 17.12): apps/stocks-guides.mjs.
    Object.freeze({ id: 'guides', label: 'Guides', href: 'guides/' }),
    // Longer, dated pieces (apps/stocks-articles.mjs).
    Object.freeze({ id: 'articles', label: 'Articles', href: 'articles/' }),
  ]) }),
  Object.freeze({ label: 'Developers', links: Object.freeze([
    // On a wide screen this column runs in two, filled down the first and then down the second (owner, 22.12: filled
    // row by row it zig-zagged and left a hole under a long name), so the order here is the order it reads in: the
    // first five make the left half, the last five the right.
    Object.freeze({ id: 'docs', label: 'Docs', href: 'docs/' }),
    // The data feeds (owner, 12.12: they were mono chips under the logo on the landing only): the issuers' tokens as a
    // token list, and the look-alikes as a deny list.
    Object.freeze({ id: 'tokenlist', label: 'Token list', href: 'tokenlist.json' }),
    // What an agent's builder looks for first: the tools by name, and the index written for a model to read.
    Object.freeze({ id: 'mcp-tools', label: 'MCP tools', href: 'docs/reference/tools.md' }),
    Object.freeze({ id: 'connect', label: 'Connect your agent', href: '#mcp' }),
    // The verdict as a card on a partner's own token page (/widget, apps/stocks-widget-page.mjs).
    Object.freeze({ id: 'widget', label: 'Widget', href: 'widget', title: 'widget.js: the verdict as a card on your own token pages' }),
    Object.freeze({ id: 'api', label: 'API reference', href: 'api' }),
    Object.freeze({ id: 'denylist', label: 'Look-alike list', href: 'denylist.json' }),
    Object.freeze({ id: 'llms', label: 'llms.txt', href: 'llms.txt' }),
    // The verdict on an address as an image to embed (/badge.svg), by its how-to.
    Object.freeze({ id: 'badge', label: 'Badge', href: 'docs/how-to/embed-a-badge.md', title: '/badge.svg: the verdict on an address as an image to embed' }),
    Object.freeze({ id: 'agent-test', label: 'Agent test', href: 'agent-test' }),
  ]) }),
  Object.freeze({ label: 'Trust', links: Object.freeze([
    Object.freeze({ id: 'methodology', label: 'How we check', href: 'docs/explanation/methodology.md' }),
    Object.freeze({ id: 'proofs', label: 'Proofs', href: 'docs/how-to/check-us.md' }),
    Object.freeze({ id: 'status', label: 'Status', href: 'status' }),
    Object.freeze({ id: 'history', label: 'History', href: 'history' }),
    // The track record hub (owner, 18.12): one link for a partner; it summarizes /history, /status, the lists, the anchors.
    Object.freeze({ id: 'record', label: 'Track record', href: 'record' }),
    // Where somebody looking for how to report a hole looks first (24.11): the security contact, as RFC 9116 has it.
    // The policy itself is /security, under Company beside Terms and Privacy (owner, 20.12).
    Object.freeze({ id: 'security-txt', label: 'security.txt', href: '.well-known/security.txt' }),
  ]) }),
  Object.freeze({ label: 'Company', links: Object.freeze([
    // What costs what (/pricing) and the terms (/terms, docs/legal.md as a page; /legal moves there).
    Object.freeze({ id: 'pricing', label: 'Pricing', href: 'pricing' }),
    Object.freeze({ id: 'legal', label: 'Terms', href: 'terms' }),
    // The short privacy policy (owner, 18.12), the long account being Legal.
    Object.freeze({ id: 'privacy', label: 'Privacy', href: 'privacy' }),
    // SECURITY.md as a page (apps/stocks-security-page.mjs): reporting, the tests, what is not audited, wallets.
    Object.freeze({ id: 'security', label: 'Security', href: 'security' }),
    // For whoever serves our answers onward (owner, 22.12): a free partner key and three rules (/integrators). In Company,
    // so the Developers column keeps its five and five; after Pricing, Terms and Privacy, which /privacy expects first.
    Object.freeze({ id: 'integrators', label: 'Integrators', href: 'integrators' }),
    // What Proof of Stock is, never does, and how to reach it (owner, 23.12: the approved /about text).
    Object.freeze({ id: 'about', label: 'About', href: 'about' }),
    // The one public address, the same as security.txt, the FAQ and the docs give.
    Object.freeze({ id: 'contact', label: 'Contact', href: 'mailto:hello@proofofstock.com' }),
    Object.freeze({ id: 'x', label: 'X', href: 'https://x.com/proofofstock' }),
    Object.freeze({ id: 'telegram', label: 'Telegram', href: 'https://t.me/ProofofStockBot' }),
  ]) }),
])

/** The bottom line of the footer, the same on every page. */
export const FOOT_LINE = '© Proof of Stock · Built on Base'

const OUTSIDE = /^https:\/\//
const footHref = (root, href) => (/^(https:|mailto:)/.test(href) ? href : root + href)

/**
 * A rendered page with the footer's Security link taken out. Each server instance applies it to its own HTML answers
 * when its docs map has no security.md, the same source its /security route answers from (outside review of #696), so
 * one instance's state never changes another's footer.
 */
export const withoutSecurityLink = (html) => String(html).replace(/<a class="sf-link" href="[^"]*security">Security<\/a>/g, '')

/** Left out of the home page's columns: the icons under them give each already. */
export const HOME_FOOT_OMIT = Object.freeze(['contact', 'x', 'telegram'])

/**
 * The four columns, the same on every page.
 * @param {{ root?: string, security?: boolean, here?: string, home?: boolean }} [p]  here: the id of a link that is this
 *   page, left out. home: the home page's columns, without HOME_FOOT_OMIT and with the live dot app.js colours on Status.
 */
export function siteFootCols ({ root = './', security = SECURITY_PAGE_ON, here, home = false } = {}) {
  // /security only where SECURITY.md is there to serve it: a tree without the file answers 404 there. A page does not
  // link to itself where its link was added with the home cut (the scan, 24.12).
  const shown = (l) => (l.id !== 'security' || security) && l.id !== here
  /** @param {{ id: string }} l */
  const kept = (l) => !home || !HOME_FOOT_OMIT.includes(l.id)
  return `<div class="sf-cols">${FOOT_COLUMNS.map((c) => `<nav class="sf-col" aria-label="${esc(c.label)}"><p class="sf-head">${esc(c.label)}</p>${c.links.filter(shown).filter(kept).map((l) => {
    const out = OUTSIDE.test(l.href) ? ' target="_blank" rel="me noopener noreferrer"' : ''
    const live = home && l.id === 'status'
    return `<a class="sf-link" href="${esc(footHref(root, l.href))}"${live ? ' id="foot-status"' : ''}${out}${l.title ? ` title="${esc(l.title)}"` : ''}>${live ? '<span class="foot-dot" aria-hidden="true"></span>' : ''}${esc(l.label)}</a>`
  }).join('')}</nav>`).join('')}</div>`
}

/** The bottom line: the same words on every page; the landing adds its own row of icons after it. */
export const siteFootLine = () => `<span class="sf-copy">${esc(FOOT_LINE)}</span>`

/**
 * The whole footer, for every page but the landing, which writes the same columns and line into its own footer
 * (apps/stocks-web/index.html, <!--site-foot-cols-->) around its lead and its icons.
 * @param {object} [p]
 * @param {string} [p.root]
 * @param {string} [p.here]  the id of the footer link that is this page, left out (/scan: 'scan')
 */
export function siteFoot ({ root = './', here } = {}) {
  return `<footer class="site-foot">${siteFootCols({ root, here })}<div class="sf-bottom">${siteFootLine()}</div></footer>`
}

/** GeckoTerminal's terms: the credit under pool numbers its data may be a source of. A page with no such number carries none. */
export const DATA_CREDIT = '<p class="data-credit">On-chain data provided by <a class="inline-link" href="https://www.geckoterminal.com/" target="_blank" rel="noopener">GeckoTerminal</a></p>'
