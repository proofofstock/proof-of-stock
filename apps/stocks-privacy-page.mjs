// apps/stocks-privacy-page.mjs: /privacy, the short privacy policy (owner, 18.12: a publisher profile asks for one, and
// the site had none). Plain and short; the long account is docs/legal.md, linked from each part.
//
// ⚠ EVERY SENTENCE HERE IS A FACT THE CODE OR THE HOST CONFIG HOLDS, AND apps/privacy-page.test.mjs TIES EACH ONE TO ITS
//   SOURCE: the log fields to the nginx log format, the days to logrotate, the browser to the CSP and the front-end
//   scripts, the counts to their modules' constants, the bot to its usage module, keys to apps/partner-keys.mjs. A claim
//   that cannot be tied to a file in this repository, or to a host read, is not written here (the paid pass's ledger
//   lives in a host-only module, so only what the public chain shows anyway is said of it). The journal sentence rests
//   on a host read of 18.12 (journald.conf all defaults: kept until rotated out by size, no time limit) and on the
//   test's check that no log call of ours writes a request's link, headers or body. Change a source and the test turns red until this
//   page is changed with it.
// Pure: handed the origin, it returns HTML.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { KEEP_DAYS as VISIT_KEEP_DAYS } from './stocks-analytics.mjs'
import { SET_DAYS as BOT_HASH_DAYS, KEEP_DAYS as BOT_COUNT_DAYS } from '../scripts/stocks/tg-bot-usage.mjs'
import { KEY_HEADER } from './partner-keys.mjs'
import { OBO_HEADER, OBO_KEEP_DAYS, headerName } from './on-behalf-log.mjs'
import { KEEP_DAYS as PAYMENT_KEEP_DAYS } from './payment-context.mjs'
import { DEMO_HOSTS } from './stocks-demo-page.mjs'
import { IDLE_DAYS as WATCH_IDLE_DAYS, WARN_DAYS as WATCH_WARN_DAYS } from '../scripts/stocks/wallet-watch.mjs'

/** How long the web server's two logs are kept, in days: logrotate's `daily` with `rotate 2` (the live file and two). */
export const LOG_DAYS = 3
/** The one public address. */
export const PRIVACY_CONTACT = 'hello@proofofstock.com'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function privacyPage ({ version, assets }) {
  const sec = (id, title, body) => `
    <section class="ap-sec" id="${id}" aria-labelledby="${id}-title">
      <div class="ap-sec-head"><h2 id="${id}-title">${title}</h2></div>
      ${body}
    </section>`
  const p = (html) => `<p class="ap-sec-lede">${html}</p>`
  const more = (anchor, words) => ` <a href="docs/legal.md#${anchor}">${words}</a>`
  const header = esc(KEY_HEADER.split('-').map((w) => w.toUpperCase() === 'POS' ? 'POS' : w[0].toUpperCase() + w.slice(1)).join('-'))
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Privacy · Proof of Stock</title>
  <meta name="description" content="What Proof of Stock keeps about you, and for how long: no cookies, no third-party scripts, a web server log of ${LOG_DAYS} days, and the full address of a wallet you send for a scan or a simulated buy never kept.">
  <meta name="theme-color" content="#08090c">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx ap">
  ${siteBar({ current: null })}
  <main class="ap-main">
    <section class="ap-hero">
      <p class="ap-kicker">Privacy</p>
      <h1>What we keep, <em>and for how long</em></h1>
      <p class="ap-lede">Proof of Stock answers questions about tokenized stocks. It needs nothing about you to do that. This page says what it keeps anyway, in short; <a href="docs/legal.md">Legal</a> says it in full.</p>
    </section>
${sec('browser', 'In your browser', [
  p('No cookies, set or read. Local storage holds one thing, and only if you press the theme switch: which theme you chose, light or dark, so the next page keeps it. It is never sent to us. The home page keeps one flag in the tab\'s session storage so its opening animation plays once per visit. When you buy the 30-day key, the Buy button keeps the payment you signed and a random number of its own in that tab\'s session storage until the key is in your hands, so a reload cannot lose it; then it removes them. It never keeps the key.'),
  p('A service worker keeps the site\'s own files (styles, scripts, fonts, icons) so the app opens quickly, and a page to show when you are offline. It never keeps an answer.'),
  p(`Every page is served with a Content-Security-Policy that lets it load scripts, fonts and images only from this site. So there are no ad trackers, no third-party scripts and no third-party fonts. Every page also connects only to this site, but one: the <a href="demo">Demo Agent</a>, which works as an agent would, so your browser asks ${DEMO_HOSTS.map((h) => `<code>${esc(new URL(h).host)}</code>`).join(', ').replace(/, ([^,]*)$/, ' and $1')} directly, and they see your IP address.`),
].join('\n      '))}
${sec('counting', 'What we count', [
  p(`The site counts its own visits, with its own small script and no cookie: which page, how long it was on screen, and what kind of thing was done on it, from a fixed list. Never the text you type. A visitor is a pseudonym, a keyed hash of the address and browser string whose key is replaced every day, so nobody, us included, can turn it back into an address. A day's file is deleted after ${VISIT_KEEP_DAYS} days.${more('what-we-count', 'What we count, in full.')}`),
  p('Whether a page was opened from an AI assistant or a search engine is kept as a short label from a fixed list: a link\'s <code>utm_source</code>, such as <code>chatgpt.com</code>, becomes <code>chatgpt</code>, any value not on the list becomes <code>other</code>, and the rest of the link after <code>?</code> is never kept. A crawler is kept by the name its maker publishes, such as <code>GPTBot</code> or <code>ClaudeBot</code>, or <code>other</code>; never its full browser string. A label is the same for everyone who sends it.'),
].join('\n      '))}
${sec('logs', 'The web server\'s logs', [
  p(`Like any web server, ours keeps a log. Its access log keeps each request's IP address, time, method, path, protocol, status and size: never the part of the link after <code>?</code>, never the page you came from (the Referer) and never your browser's name.`),
  p('The error log is the exception. When a request fails at the server itself or is refused for too many requests or connections at once, nginx writes the whole request line there, query included, with the reader\'s IP address, the host it was sent to and, when the browser sent one, the Referer.'),
  p(`Both logs are this site's own and are deleted after ${LOG_DAYS} days. We read them when something breaks, and for nothing else.${more('what-the-web-server-logs', 'What the web server logs, in full.')}`),
  p('The service behind the site writes its own warnings and errors to the host\'s system journal, which keeps them until it is rotated out by size, with no fixed number of days. No log line of ours writes a request\'s link, its headers or its body.'),
].join('\n      '))}
${sec('wallets', 'Wallets and tokens you check', [
  p('A wallet address is never read from a link. The routes that take one (the wallet scan, the simulated buy and the pre-buy check) read it only from the request body, which neither web server log writes, and refuse a wallet in a URL. The full address is used for that one answer and then dropped: never kept and never published. Only the chain\'s node sees it, and, for a simulated buy with a wallet, the swap aggregator that builds the route. The one exception is a wallet you ask the Telegram bot to watch (below).'),
  p('A token\'s contract address that is part of a page\'s path is in the access log like any path.'),
  p(`For the Impostor Report we read from the public chain who bought each look-alike, and keep those buyers' addresses on our own server for research and safety work. None is ever published.${more('what-we-count', 'How they are kept.')}`),
].join('\n      '))}
${sec('bot', 'The Telegram bot', [
  p(`<a href="https://t.me/ProofofStockBot">@ProofofStockBot</a> reads the messages sent to it and answers them. It writes no message to disk. To count its use it keeps, per day, how many messages of each kind it answered, and a keyed hash of each chat's number: never the number, a name, a username or the text. The hashes are deleted after ${BOT_HASH_DAYS} days, the daily counts after ${BOT_COUNT_DAYS}.`),
  p(`Wallet watch, only if you ask for it with <code>/watch</code> in a private chat with the bot. A watch has to read the same wallet again every day, so for as long as it lasts we keep the wallet's full address, the chains you chose, the stock tokens found in it (the contract, whether it is the issuer's own or a look-alike, and the issuer's ticker), when it was last read and which alerts were sent; and for your chat a keyed hash of its number, the number itself encrypted so the bot can write to you, and when you last sent a watch command. Never a name, a username or your messages. It is read from the chain's node about once a day, as a scan is. <code>/unwatch</code> deletes a watch and <code>/stop</code> everything of your chat, at once; a chat silent for ${WATCH_IDLE_DAYS} days is deleted, with a warning ${WATCH_WARN_DAYS} days before. It is on the bot's server only, readable by the bot's service account and the server's administrator, in no backup and no log, and never published; the site's owner sees daily counts only.${more('wallet-watch', 'Wallet watch, in full.')}`),
].join('\n      '))}
${sec('keys', 'Partner keys and paid passes', [
  p(`A partner key travels in the <code>${header}</code> header, and the server reads it from that header only, never from a URL. We store only the key's SHA-256 hash, never the key, with the name and limits it was issued under and when it was made, expires or was revoked. A webhook subscription keeps the URL it delivers to, the chain, tokens and signal types it asked for, its signing secret and the state of its deliveries.`),
  p('A 30-day key bought here is a partner key like any other, kept as its hash only, and its record also keeps the payment\'s reference, when you confirmed you had the key, and the paying wallet as a salted hash. The key works only with a signature from the wallet that paid; one active session at a time.'),
  p(`An integrator calling with a partner key may send an id of its own for the end agent, in the <code>${headerName(OBO_HEADER)}</code> header. We keep counts per key and day: the calls that carried it, and how many different ids there were, counted through a salt made for each day and held in memory only, never written. The id itself is never stored or logged. The counts are kept for ${OBO_KEEP_DAYS} days and are not in the backup.`),
  p('A paid pass is paid in USDC on Base, so the payment, its wallet and its transaction are public on the chain. The paying wallets counted on our stats are read from the chain; our own wallets are labelled and never counted as outside payers.'),
  p(`For each payment we keep, for ${PAYMENT_KEEP_DAYS} days: its time, price and kind, the route or tool that asked for it, the kind of client it came from (a short name such as curl or browser, never the user agent itself), the last four characters of the paying wallet, the public transaction, and for a pass how many units it used on which routes. Never your IP address. The transaction names the paying wallet on the chain, so this is a record of what that wallet paid for, a 30-day key's payment included; it goes to the site's owner in a private Telegram message and is not published. That message carries no wallet address and no transaction, and stays in that chat after the 360 days.${more('what-we-keep-about-each-payment', 'What we keep about each payment.')}`),
].join('\n      '))}
${sec('others', 'Who else is involved', [
  p('Cloudflare serves the site, so your requests pass through it. Our server\'s own errors go to Sentry, only when the host is set up for it, with every address, IP, link and e-mail address replaced by a placeholder, and never a request body, query, header or IP. To do its work the server reads from the issuers, market data, the chains and a few other services; apart from a wallet you send for a scan or a simulated buy, which goes to the chain\'s node and the swap aggregator for that one answer, and a wallet you ask the bot to watch, which goes to the chain\'s node each time it is read, it sends them nothing about you.' + more('who-our-servers-talk-to', 'Who our servers talk to.')),
].join('\n      '))}
${sec('contact', 'Contact', [
  p(`Questions about this page, or a request about your data: <a href="mailto:${PRIVACY_CONTACT}">${PRIVACY_CONTACT}</a>.`),
].join('\n      '))}

    <p class="st-note">v${esc(version)} · <a href="docs/legal.md">Legal</a></p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
