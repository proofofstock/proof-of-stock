// apps/stocks-nav.mjs: the bar at the top of every page the site renders, and the footer at the bottom of every page.
//
// The bar (owner, 09.12: nine tabs were too many): the logo, which is the way home, then four tabs (the home cut, owner
// 24.12: Demo Agent, Look-alikes, Docs, Pricing; Now moved to the footer) and two buttons on the right, "Scan a wallet"
// and "Connect your agent", which opens the one-click MCP install on the landing (#mcp: Claude, Cursor, VS Code, LM
// Studio). On the landing the bar's Connect button stands aside while the hero's own one is on screen (siteBar below).
// Methodology, Proofs and the API reference are reached from Docs; Status and History from the footer, whose three columns (Product, Build, Community) and bottom lines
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

/** The light theme's switch (owner, 01.01.2027): apps/stocks-web/theme.js answers it and remembers the choice; dark
 * is what a visitor sees until they press it. Hidden by style.css where no script runs. */
export const THEME_TOGGLE = '<button class="site-theme" type="button" data-theme-toggle aria-pressed="false" aria-label="Light theme" title="Light theme" hidden></button>'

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
    ${THEME_TOGGLE}
    <a class="site-cta${later ? ' site-cta-later" id="site-cta' : ''}" href="${esc(root + CTA.href)}"><span aria-hidden="true">+</span> ${esc(CTA.label)}</a>
  </header>`
}

/**
 * The footer on every page (owner, 09.12; redrawn 01.01): the brand on the left, three columns of links (Product, Build,
 * Community), a rule, the disclaimer, then the bottom line with the legal pages beside it. A link is relative to the
 * site's root unless it is a full address (mailto:, X, Telegram), which opens apart. Every page a column names exists
 * (apps/site-tabs.test.mjs opens each one).
 */
export const FOOT_COLUMNS = Object.freeze([
  Object.freeze({ label: 'Product', links: Object.freeze([
    Object.freeze({ id: 'now', label: 'Now', href: 'now' }),
    // Tokenized stocks against the share (apps/stocks-desk-page.mjs). Footer only: the top bar is unchanged.
    Object.freeze({ id: 'desk', label: 'Desk', href: 'desk' }),
    Object.freeze({ id: 'impostors', label: 'Look-alikes', href: 'impostors' }),
    Object.freeze({ id: 'demo', label: 'Demo Agent', href: 'demo' }),
    // The wallet scan, the bar's button (SCAN), named here too so the footer links it.
    Object.freeze({ id: 'scan', label: SCAN.label, href: SCAN.href }),
    // The check on the home page: the terminal where a person pastes an address or a ticker.
    Object.freeze({ id: 'check', label: 'Check a token', href: '#terminal' }),
    Object.freeze({ id: 'pricing', label: 'Pricing', href: 'pricing' }),
    Object.freeze({ id: 'status', label: 'Status', href: 'status' }),
    Object.freeze({ id: 'history', label: 'History', href: 'history' }),
  ]) }),
  Object.freeze({ label: 'Build', links: Object.freeze([
    Object.freeze({ id: 'docs', label: 'Docs', href: 'docs/' }),
    Object.freeze({ id: 'connect', label: 'Connect your agent', href: '#mcp' }),
    // What an agent's builder looks for first: the tools by name.
    Object.freeze({ id: 'mcp-tools', label: 'MCP tools', href: 'docs/reference/tools.md' }),
    Object.freeze({ id: 'api', label: 'API reference', href: 'api' }),
    // The verdict as a card on a partner's own token page (/widget, apps/stocks-widget-page.mjs).
    Object.freeze({ id: 'widget', label: 'Widget', href: 'widget', title: 'widget.js: the verdict as a card on your own token pages' }),
    // The verdict on an address as an image to embed (/badge.svg), by its how-to.
    Object.freeze({ id: 'badge', label: 'Badge', href: 'docs/how-to/embed-a-badge.md', title: '/badge.svg: the verdict on an address as an image to embed' }),
    Object.freeze({ id: 'agent-test', label: 'Agent test', href: 'agent-test' }),
    // The data feeds (owner, 12.12): the issuers' tokens as a token list, the look-alikes as a deny list, and the index
    // written for a model to read.
    Object.freeze({ id: 'tokenlist', label: 'Token list', href: 'tokenlist.json' }),
    Object.freeze({ id: 'denylist', label: 'Look-alike list', href: 'denylist.json' }),
    Object.freeze({ id: 'llms', label: 'llms.txt', href: 'llms.txt' }),
    // For whoever serves our answers onward (owner, 22.12): a free partner key and three rules (/integrators).
    Object.freeze({ id: 'integrators', label: 'Integrators', href: 'integrators' }),
  ]) }),
  Object.freeze({ label: 'Community', links: Object.freeze([
    // Short answers to the questions people type about tokenized stocks (apps/stocks-guides.mjs), and longer, dated pieces.
    Object.freeze({ id: 'guides', label: 'Guides', href: 'guides/' }),
    Object.freeze({ id: 'articles', label: 'Articles', href: 'articles/' }),
    Object.freeze({ id: 'methodology', label: 'How we check', href: 'docs/explanation/methodology.md' }),
    Object.freeze({ id: 'proofs', label: 'Proofs', href: 'docs/how-to/check-us.md' }),
    // The track record hub (owner, 18.12): /history, /status, the lists and the anchors in one link for a partner.
    Object.freeze({ id: 'record', label: 'Track record', href: 'record' }),
    // What Proof of Stock is, never does, and how to reach it (owner, 23.12).
    Object.freeze({ id: 'about', label: 'About', href: 'about' }),
    // The one public address, the same as security.txt, the FAQ and the docs give.
    Object.freeze({ id: 'contact', label: 'Contact', href: 'mailto:hello@proofofstock.com' }),
    Object.freeze({ id: 'x', label: 'X', href: 'https://x.com/proofofstock' }),
    Object.freeze({ id: 'telegram', label: 'Telegram', href: 'https://t.me/ProofofStockBot' }),
  ]) }),
])

/** The legal pages and the security contact, on the bottom line of every footer. */
export const FOOT_LEGAL = Object.freeze([
  // The terms (/terms, docs/legal.md as a page; /legal moves there) and the short privacy policy (owner, 18.12).
  Object.freeze({ id: 'legal', label: 'Terms', href: 'terms' }),
  Object.freeze({ id: 'privacy', label: 'Privacy', href: 'privacy' }),
  // SECURITY.md as a page (apps/stocks-security-page.mjs), and the security contact as RFC 9116 has it (24.11).
  Object.freeze({ id: 'security', label: 'Security', href: 'security' }),
  Object.freeze({ id: 'security-txt', label: 'security.txt', href: '.well-known/security.txt' }),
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
 * One footer link. A full address opens apart and passes no opener.
 * @param {{ id: string, label: string, href: string, title?: string }} l
 * @param {string} root
 * @param {boolean} [live]  the home page's Status link, with the dot app.js colours
 * @returns {string}
 */
const footLink = (l, root, live = false) => {
  const out = OUTSIDE.test(l.href) ? ' target="_blank" rel="me noopener noreferrer"' : ''
  return `<a class="sf-link" href="${esc(footHref(root, l.href))}"${live ? ' id="foot-status"' : ''}${out}${l.title ? ` title="${esc(l.title)}"` : ''}>${live ? '<span class="foot-dot" aria-hidden="true"></span>' : ''}${esc(l.label)}</a>`
}

/** The brand, its one line and the network, left of the columns. */
export const siteFootBrand = () => '<div class="sf-brand"><div class="foot-brand"><span class="foot-mark" aria-hidden="true"></span><div class="foot-name">Proof of Stock<span aria-hidden="true">™</span></div></div>' +
  '<p class="foot-tag">Proof before your agent buys a tokenized stock (RWA): the issuer\'s list, the price and a simulated buy, each with its time and source.</p>' +
  '<p class="sf-net"><span class="sf-net-dot" aria-hidden="true"></span>Base</p></div>'

/**
 * The three columns, the same on every page.
 * @param {{ root?: string, here?: string, home?: boolean }} [p]  here: the id of a link that is this page, left out.
 *   home: the home page's columns, without HOME_FOOT_OMIT and with the live dot app.js colours on Status.
 * @returns {string}
 */
export function siteFootCols ({ root = './', here, home = false } = {}) {
  // A page does not link to itself where its link was added with the home cut (the scan, 24.12).
  /** @param {{ id: string }} l */
  const kept = (l) => !home || !HOME_FOOT_OMIT.includes(l.id)
  return `<div class="sf-cols">${FOOT_COLUMNS.map((c) => `<nav class="sf-col" aria-label="${esc(c.label)}"><p class="sf-head">${esc(c.label)}</p>${c.links.filter((l) => l.id !== here).filter(kept).map((l) => footLink(l, root, home && l.id === 'status')).join('')}</nav>`).join('')}</div>`
}

/** The disclaimer and the data's sources, under the rule. */
export const siteFootNote = () => '<p class="foot-note">Data with its time and source. Not investment advice or a trading signal; holder rights are set by the issuer\'s prospectus. Registries: Coinbase (Base)<span class="rh-only">, Robinhood (Robinhood Chain)</span>. Pools: public DEX data, named in each answer and in the methodology.</p>'

/** The bottom line: the same words on every page; the landing adds its own row of icons after it. */
export const siteFootLine = () => `<span class="sf-copy">${esc(FOOT_LINE)}</span>`

/**
 * The legal pages, beside the bottom line.
 * @param {{ root?: string, security?: boolean }} [p]  security: /security only where SECURITY.md is there to serve it (a
 *   tree without the file answers 404 there).
 * @returns {string}
 */
export function siteFootLegal ({ root = './', security = SECURITY_PAGE_ON } = {}) {
  return `<nav class="sf-legal" aria-label="Legal">${FOOT_LEGAL.filter((l) => l.id !== 'security' || security).map((l) => footLink(l, root)).join('')}</nav>`
}

/**
 * The whole footer, for every page but the landing, which writes the same parts into its own footer
 * (apps/stocks-web/index.html) beside its version and icons.
 * @param {object} [p]
 * @param {string} [p.root]
 * @param {string} [p.here]  the id of the footer link that is this page, left out (/scan: 'scan')
 * @returns {string}
 */
export function siteFoot ({ root = './', here } = {}) {
  return `<footer class="site-foot">${siteFootBrand()}${siteFootCols({ root, here })}${siteFootNote()}<div class="sf-bottom">${siteFootLine()}${siteFootLegal({ root })}</div></footer>`
}

/** GeckoTerminal's terms: the credit under pool numbers its data may be a source of. A page with no such number carries none. */
export const DATA_CREDIT = '<p class="data-credit">On-chain data provided by <a class="inline-link" href="https://www.geckoterminal.com/" target="_blank" rel="noopener">GeckoTerminal</a></p>'
