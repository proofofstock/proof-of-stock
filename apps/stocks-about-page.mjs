// @ts-check
// apps/stocks-about-page.mjs: /about, what Proof of Stock is, who it is for, what it never does, how it decides, how to
// check it, what it keeps, what it costs and how to reach it (owner, 23.12: the approved T5 text, published as written).
//
// ⚠ NO FIGURE IS WRITTEN HERE. Prices and limits are /pricing's; this page links there and repeats none.
// ⚠ NO PERSON IS NAMED, NEVER "CHECKER", NO ADVICE. The one contact is the site's own address.
// ⚠ NO LEGAL FORM IS CLAIMED. The issuers describe their tokens differently, so "What it is" says economic exposure on
//   the issuer's own terms and links the issuers' pages, ISSUER_TERMS, for who may buy and where. No country is named.
// Pure: handed the version and the asset paths, it returns HTML.

import { siteBar, siteFoot } from './stocks-nav.mjs'

export const ABOUT_PATH = '/about'
export const ABOUT_TITLE = 'About Proof of Stock: the pre-trade layer for AI agents'
export const ABOUT_DESCRIPTION = 'What Proof of Stock is, who it is for, what it never does, how it decides, how your data is used, and how to reach us.'
export const CONTACT = 'hello@proofofstock.com'
/** The issuers' own pages on what their tokens are, and who may buy them where (read 23.12). */
export const ISSUER_TERMS = Object.freeze([
  Object.freeze({ label: 'Robinhood Chain stock tokens', url: 'https://docs.robinhood.com/chain/stock-tokens' }),
  Object.freeze({ label: 'tokenized stocks on Base', url: 'https://docs.base.org/build-on-base/integrate-defi/integrate-tokenized-stocks' }),
  Object.freeze({ label: 'B20 tokenized stocks on Base', url: 'https://docs.base.org/specifications/b20/tokenized-stocks' }),
])

/** @type {Readonly<Record<string, string>>} */
const ENTITIES = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })
/** @param {unknown} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ENTITIES[c] || c)
/** @param {string} href @param {string} label */
const out = (href, label) => `<a href="${esc(href)}" rel="noopener">${esc(label)}</a>`

/**
 * The page.
 * @param {object} o
 * @param {string} o.version
 * @param {{ css: string, docsCss: string, beacon?: string }} o.assets
 * @returns {string}
 */
export function aboutPage ({ version, assets }) {
  /** @param {string} id @param {string} title @param {string} body */
  const sec = (id, title, body) => `
    <section class="ap-sec" id="${id}" aria-labelledby="${id}-title">
      <div class="ap-sec-head"><h2 id="${id}-title">${title}</h2></div>
      ${body}
    </section>`
  /** @param {string} html */
  const p = (html) => `<p class="ap-sec-lede">${html}</p>`
  /** @param {string[]} items */
  const ul = (items) => `<ul class="ap-sec-lede">${items.map((x) => `<li>${x}</li>`).join('')}</ul>`
  const issuers = ISSUER_TERMS.map((t) => out(t.url, t.label)).join(', ')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(ABOUT_TITLE)}</title>
  <meta name="description" content="${esc(ABOUT_DESCRIPTION)}">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx ap">
  ${siteBar({ current: null })}
  <main class="ap-main">
    <section class="ap-hero">
      <p class="ap-kicker">About</p>
      <h1>About Proof of Stock</h1>
      <p class="ap-lede">Proof of Stock is the pre-trade layer for AI agents buying tokenized stocks. Before anything is signed, we prove the token is the issuer's own, quote the buy at your size, dry-run the very swap unsigned, and hold your agent to the limits you set.</p>
    </section>
${sec('what', 'What it is', [
  p('Tokenized stocks are tokens on a blockchain that give economic exposure to shares of real companies, on the terms their issuer publishes. A token is not necessarily the share itself, and one token need not equal one share: what each one is, is in its issuer\'s own documents. Anyone can deploy a token with the same name and symbol, so a name proves nothing.'),
  p(`These tokens are not offered everywhere: who may buy them, and where, is in each issuer's own terms (${issuers}).`),
  p('Proof of Stock answers one question for a program about to buy: is this exact contract the issuer\'s token, and would this buy go through as expected? We cover Base, against Coinbase\'s own list, and Robinhood Chain, against Robinhood\'s.'),
  p('You can ask it in four ways:'),
  ul([
    '<b>From an agent:</b> a public, read-only MCP server at <code>/mcp</code>, with no key and no account. <a href="docs/tutorials/connect-an-agent.md">Connect an agent</a>.',
    '<b>From a program:</b> a read-only HTTP API. <a href="docs/reference/http-api.md">HTTP API</a>.',
    '<b>In the agent\'s own code:</b> the guard package, <code>@proofofstock/guard</code>, which refuses a token the issuer did not list and fails closed. <a href="docs/how-to/check-before-listing.md">Pre-trade guard</a>.',
    '<b>By hand:</b> the site itself, a ticker page such as <a href="token/NVDA">/token/NVDA</a>, and the Telegram bot.',
  ]),
].join('\n      '))}
${sec('who', 'Who it is for', [
  p('People who build agents that buy or hold tokenized stocks, wallets that want to warn before a swap, screeners and token lists that want to leave out look-alikes, and issuers who want their real contracts easy to tell apart. <a href="guides/who-needs-a-pre-trade-check">Who needs this</a> has more.'),
].join('\n      '))}
${sec('never', 'What it never does', [
  ul([
    'It never trades, never signs and never holds anyone\'s funds or keys. Every answer is read-only.',
    'It is not investment advice, and it does not say whether a stock is a good buy.',
    'It is not affiliated with the issuers whose lists it reads. The full wording is in the <a href="terms">Terms</a>.',
  ]),
].join('\n      '))}
${sec('decides', 'How it decides', [
  p('A request goes through four checks in turn: the issuer\'s own list, the chain\'s price against the reference price the issuer publishes, the pools\' depth and the sell-back, and look-alikes and paused transfers. The answer is allow, deny or unknown, and a rule that could not be checked is never an allow. <a href="docs/explanation/how-it-works.md">How it works</a> and <a href="docs/explanation/methodology.md">Methodology</a> show where each piece of data comes from.'),
].join('\n      '))}
${sec('check-us', 'How you can check us', [
  p('Every verdict names the issuer list it was decided against by its hash, a receipt can be kept and checked later without us, and once a day a manifest of that day\'s record files is timestamped into Bitcoin, so a reading cannot be rewritten after its anchor. An anchor proves what we said and when, not that it was right.'),
  p('<a href="docs/how-to/check-us.md">How to check us</a> and the <a href="record">Track record</a>.'),
].join('\n      '))}
${sec('data', 'Your data', [
  p('No cookies and no third-party scripts. A full wallet address sent for a scan or a simulated buy is not kept: it is used for that one answer, and a scan keeps only the address\'s last four characters, to count use.'),
  p('<a href="privacy">Privacy</a>, and how others may use our data: <a href="docs/legal.md#use-of-our-data">Use of our data</a>.'),
].join('\n      '))}
${sec('price', 'Price', [
  p('Free up to a limit per minute for every caller; past it, paid per call in USDC on Base over x402. <a href="pricing">Pricing</a>.'),
].join('\n      '))}
${sec('contact', 'Contact', [
  ul([
    `Email: <a href="mailto:${esc(CONTACT)}">${esc(CONTACT)}</a>`,
    `X: ${out('https://x.com/proofofstock', '@proofofstock')}`,
    `Telegram channel: ${out('https://t.me/proofofstockchannel', 't.me/proofofstockchannel')}`,
    'Security reports: <a href="security">Security</a> and <a href=".well-known/security.txt"><code>/.well-known/security.txt</code></a>',
  ]),
].join('\n      '))}
${sec('version', 'Version and changes', [
  p('The version at the foot of this page is the one running. Every release is in the <a href="docs/changelog.md">Changelog</a>, also as a feed at <a href="changelog.atom"><code>/changelog.atom</code></a>.'),
].join('\n      '))}

    <p class="st-note">v${esc(version)} · <a href="terms">Terms</a> · <a href="privacy">Privacy</a> · facts with their time and source, not investment advice.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
