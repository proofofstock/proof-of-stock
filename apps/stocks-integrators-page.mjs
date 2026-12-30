// @ts-check
// apps/stocks-integrators-page.mjs: /integrators, for anyone who serves our answers to other agents or users (owner,
// 22.12: "yes, write the page for resellers"). Instead of policing a pass shared by many agents behind one proxy, the page
// makes resale a channel: it is welcome, a free partner key is the better path than a proxied pass, and three rules hold
// for everybody: attribution, freshness, the signed receipt passed through.
//
// ⚠ NO FIGURE IS WRITTEN HERE. The free minute is the limiter's (handed in), a key's rate and webhooks are
//   apps/partner-keys.mjs's defaults, a pass is the x402 configuration's (handed in, or null with passes off), the
//   header's bounds and the days its counts are kept are apps/on-behalf-log.mjs's, a verdict's life is ANSWER_TTL_S.
//   RESALE_FRESH_S below is the one number this page owns, and apps/integrators-page.test.mjs ties it to the shared cache
//   lifetime /verify itself sends: a reseller may hold a verdict as long as any cache between us and a client may, no
//   longer. Every number on the page is checked against these sources by that test.
// ⚠ KEYS STAY MANUAL. No sign-up form: a key is asked for by mail and issued by the owner (scripts/stocks/partner-key.mjs).
// ⚠ NO NAMES INVENTED. "Powered by Proof of Stock" lists nobody until an integrator is live and has said yes.
// Pure: handed the figures, it returns HTML.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { DEFAULT_UNITS_PER_MINUTE, DEFAULT_WEBHOOKS_MAX, KEY_HEADER } from './partner-keys.mjs'
import { OBO_HEADER, OBO_MIN_CHARS, OBO_MAX_CHARS, OBO_KEEP_DAYS, OBO_NOT_COUNTED, OBO_STATUS_HEADER, OBO_IGNORED, headerName } from './on-behalf-log.mjs'
import { ANSWER_TTL_S } from '../evm/core/stocks/code-fingerprint.mjs'
import { KEY_STAGE } from './signed-verdicts.mjs'

export const INTEGRATORS_PATH = '/integrators'
/** The oldest a cached verdict may be when it is served as current: /verify's own shared cache lifetime (max-age). */
export const RESALE_FRESH_S = 60
export const CONTACT = 'hello@proofofstock.com'
/** Who is listed under "Powered by Proof of Stock": live integrators that said yes. Empty until one has. */
/** @type {ReadonlyArray<{ name: string, url: string }>} */
export const POWERED_BY = Object.freeze([])
/**
 * The two integration kits' samples (owner, 29.12: "make it a block on /integrators"). Shown as written here;
 * apps/integrators-page.test.mjs runs the two functions against stubbed answers, so a sample that stops working fails.
 */
export const KIT_SAMPLES = Object.freeze({
  venue: `async function checkToken (chain, address) {   // chain: 'base' | 'robinhood'
  let r, v
  const noAnswer = () => ({ state: 'no_answer', retryAfter: r ? r.headers.get('retry-after') : null }) // never "not listed"
  try {
    r = await fetch(\`https://proofofstock.com/verify?chain=\${chain}&address=\${encodeURIComponent(address)}\`, { signal: AbortSignal.timeout(10000) })
    if (!r.ok) return noAnswer()
    v = await r.json()
  } catch (e) { return noAnswer() }
  if (v.impostor || v.code === 'imitates') return { state: 'look_alike', of: v.impostor?.imitates_symbol, useInstead: v.impostor?.listed_address }
  if (v.code === 'issuer_listed' || v.code === 'issuer_listed_off_hours') return { state: 'issuer_listed', symbol: v.symbol, issuer: v.issuer, checkedAt: v.checked_at }
  if (v.code === 'not_listed') return { state: 'not_in_registry', checkedAt: v.checked_at }
  return noAnswer() // an old list, a list not read, anything else
}`,
  badge: `<a href="https://proofofstock.com/?chain=base&address=0x…">
  <img src="https://proofofstock.com/badge.svg?chain=base&address=0x…" alt="Proof of Stock verdict" height="40">
</a>`,
  mcp: 'claude mcp add --transport http proofofstock https://proofofstock.com/mcp',
  agent: `async function mayBuy (chain, token, usd) {
  let d = { decision: 'unknown' }
  try {
    const r = await fetch('https://proofofstock.com/api/check_before_buy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chain, token, usd }),
      signal: AbortSignal.timeout(10000)
    })
    if (r.ok) d = await r.json()
  } catch (e) {}
  return { buy: d.decision === 'allow', answer: d }   // unknown is "not now", never "yes"
}`,
  answers: `// a look-alike
{ "decision": "deny", "code": "buy_denied", "action": "do_not_buy",
  "failed": ["issuer_listed", "not_lookalike"],
  "use_instead": "0xb200000000000000000000397293cb8cda9a10c5" }

// an issuer's stock while its price is held
{ "decision": "unknown", "code": "buy_unknown", "action": "ask_again_later",
  "unchecked": ["max_reference_age", "…"] }

// every rule held
{ "decision": "allow", "valid_until": "…" }`,
  rule: `Before buying a tokenized stock, call check_before_buy with the exact contract and amount.
Buy only if decision is "allow". Otherwise do what "next" says, and do not loosen the policy
without your human's word. Keep the answer with the trade.`,
})

/**
 * What the Terms allow (docs/legal.md "Use of our data", owner 22.12: "Anyone, under the rules"), in the words both say:
 * apps/integrators-page.test.mjs checks that the page and the Terms each carry every one of them.
 */
export const RESALE_TERMS = Object.freeze({
  who: 'to anyone who keeps the three rules',
  rules: 'attribution, freshness, the signed receipt passed through unchanged when you ask for one',
  key: 'A partner key is recommended, not required.',
  mirror: 'copying the dataset or the history wholesale',
  // The look-alike list (owner, 22.12, "Approve as recommended"): a wallet's own use is allowed, a public copy is mirroring.
  lists: 'loading it into your own wallet, app or agent and warning your users from it is allowed; republishing the file publicly as your own list or feed is bulk mirroring',
})

/** @type {Readonly<Record<string, string>>} */
const ENTITIES = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })
/** @param {unknown} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ENTITIES[c] || c)
/**
 * The networks an attestation can be on, as people name them; a testnet says so.
 * @type {Readonly<Record<string, string>>}
 */
export const EAS_NETWORK_NAMES = Object.freeze({ 'base-sepolia': 'Base Sepolia, a testnet', base: 'Base' })

/**
 * The page. `freePerMinute`: the limiter's free units a minute. `pass`: { priceUsd, passMinutes, passRate } or null when
 * passes are off here. `signing`: whether this server signs verdicts now (signed=1), and `easNetwork` the network its
 * EAS signer attests receipts on (easSigner.network), or null when it attests none.
 * @param {object} o
 * @param {string} o.version
 * @param {{ css: string, docsCss: string, beacon?: string, js?: string }} o.assets
 * @param {number} o.freePerMinute
 * @param {{ priceUsd: number, passMinutes: number, passRate: number } | null} [o.pass]
 * @param {boolean} [o.signing]
 * @param {string | null} [o.easNetwork]
 * @returns {string}
 */
export function integratorsPage ({ version, assets, freePerMinute, pass = null, signing = false, easNetwork = null }) {
  /** @param {string} id @param {string} title @param {string} body */
  const sec = (id, title, body) => `
    <details class="ap-sec ap-fold" id="${id}">
      <summary><h2>${title}</h2></summary>
      ${body}
    </details>`
  /** @param {string} html */
  const p = (html) => `<p class="ap-sec-lede">${html}</p>`
  /** @param {[string, string][]} rows */
  const kv = (rows) => `<ul class="sx-kv">${rows.map(([k, v]) => `<li><span class="k">${k}</span><span class="v">${v}</span></li>`).join('')}</ul>`
  /** @param {string} code */
  const sample = (code) => `<pre class="ap-code"><code>${esc(code)}</code></pre>`
  const KEY = headerName(KEY_HEADER), OBO = headerName(OBO_HEADER)
  const mail = `mailto:${CONTACT}?subject=${encodeURIComponent('Partner key')}`
  const passLine = pass
    ? `A pass (${esc(pass.priceUsd)} USDC for ${esc(pass.passMinutes)} minutes at ${esc(pass.passRate)} units a minute) is bought for one client. Shared behind a proxy, every agent you serve draws on that one minute, and it runs out when they do.`
    : 'Passes are not sold on this server.'
  const signedState = signing
    ? (KEY_STAGE === 'test' ? 'Today the signing key is a <b>test-stage key</b>, and the verify tool trusts it only when told to (<code>--allow-test-keys</code>). A production key will be announced on the reference page.' : 'The signing key is a production key, published in the key file.')
    : 'Signed verdicts are <b>off on this server right now</b>: an answer asked with <code>signed=1</code> is refused with <code>signing_off</code>, never sent unsigned as if signed.'
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Integrators &amp; resellers · Proof of Stock</title>
  <meta name="description" content="${esc(`Serve Proof of Stock's answers to your own agents and users, and charge what you like. A free partner key at ${DEFAULT_UNITS_PER_MINUTE} units a minute, and three rules: attribution, freshness, the signed receipt passed through.`)}">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
  ${assets.js ? `<script src="${esc(assets.js)}" defer></script>` : ''}
</head>
<body class="dx ap">
  ${siteBar({ current: null })}
  <main class="ap-main">
    <section class="ap-hero">
      <p class="ap-kicker">Integrate</p>
      <h1>Is this token the real stock? <em>Ask before you list it or buy it</em></h1>
      <p class="ap-lede">Anyone can make a token with a real company's name. Send us a contract address and we tell you whether it is on the issuer's own list, with the time we checked.</p>
      <p class="ap-lede">On Base we check Coinbase's and Dinari's own lists, on Robinhood Chain Robinhood's and Ondo's. Free to try, no account and no key: ${esc(freePerMinute)} units a minute per IP address, and checking one contract is one unit. <a href="pricing">What the rest costs</a>.</p>
    </section>
    <section class="ap-sec" id="quick" aria-labelledby="quick-title">
      <div class="ap-sec-head"><h2 id="quick-title">Set it up in a few clicks</h2></div>
      <div class="ap-doors">
        <button type="button" data-role="venue" aria-pressed="false"><b>I show tokens to people</b><span>Venue, launchpad or wallet</span></button>
        <button type="button" data-role="agent" aria-pressed="false"><b>I run an AI agent or bot</b><span>It buys for someone</span></button>
        <button type="button" data-role="key" aria-pressed="false"><b>I resell the answers</b><span>To my own users</span></button>
      </div>
      <div class="ap-quick" data-panel="venue">
        <p class="ap-sec-lede"><b>Put a live badge next to any token.</b> Pick the chain, paste the contract, copy.</p>
        <div class="ap-row">
          <button type="button" class="ap-btn" data-chain="base" aria-pressed="true">Base</button>
          <button type="button" class="ap-btn" data-chain="robinhood" aria-pressed="false">Robinhood Chain</button>
          <input id="qs-address" aria-label="Contract address" spellcheck="false" autocomplete="off" value="0xb2000000000000000000001e800a7f5189430cd0" placeholder="0x…">
        </div>
        <p class="ap-sec-lede" id="qs-note" aria-live="polite"></p>
        <p class="ap-badges"><img id="qs-badge" src="badge.svg?chain=base&amp;address=0xb2000000000000000000001e800a7f5189430cd0" alt="Preview of the badge" height="40"></p>
        <pre class="ap-code ap-snip"><code id="qs-badge-code">${esc(KIT_SAMPLES.badge)}</code></pre>
        <p class="ap-row"><button type="button" class="ap-btn ap-btn-main" data-copy="qs-badge-code">Copy the badge</button> <a href="integrators#venue">Or check by code</a></p>
      </div>
      <div class="ap-quick" data-panel="agent">
        <p class="ap-sec-lede"><b>Connect your agent with one line.</b> Then give it the rule.</p>
        <pre class="ap-code ap-snip"><code id="qs-mcp">${esc(KIT_SAMPLES.mcp)}</code></pre>
        <p class="ap-row"><button type="button" class="ap-btn ap-btn-main" data-copy="qs-mcp">Copy the command</button> <span>Another MCP client: add <code>https://proofofstock.com/mcp</code></span></p>
        <pre class="ap-code ap-snip"><code id="qs-rule">${esc(KIT_SAMPLES.rule)}</code></pre>
        <p class="ap-row"><button type="button" class="ap-btn ap-btn-main" data-copy="qs-rule">Copy the rule</button> <a href="integrators#agent">What the answers mean</a></p>
      </div>
      <div class="ap-quick" data-panel="key">
        <p class="ap-sec-lede"><b>Free.</b> One email gets you a partner key; keys are issued by hand.</p>
        <p class="ap-row"><a class="ap-btn ap-btn-main" href="${esc(mail + '&body=' + encodeURIComponent('Name:\nURL:\nCalls a minute I expect:'))}">Write the email</a> <a href="integrators#key">The three rules</a></p>
      </div>
    </section>
${sec('venue', 'Venue kit: before you list or show a contract', [
  p('When a token is submitted for listing, a pool is paired with it, or a user opens its page. It checks a deployed contract address: is it on the issuer\'s own list?'),
  p('You send an address and get one of four answers. Show every one, not only the good one:'),
  kv([
    ['Issuer-listed', 'the exact contract is on the issuer\'s own list'],
    ['Look-alike', 'not listed, and it copies a listed stock: block it or warn, and name the listed contract'],
    ['Not in the registry', 'on no list we check, and no copy we recognise: treat it as unverified, not as fake'],
    ['No answer', 'the check could not be made: never show it as passed'],
  ]),
  p('The call:'),
  sample(KIT_SAMPLES.venue),
  p('Without code, the badge says the same on your page. These two are live:'),
  `<p class="ap-badges"><img src="badge.svg?chain=base&amp;address=0xb2000000000000000000001e800a7f5189430cd0" alt="Badge of an issuer-listed stock" height="40"> <img src="badge.svg?chain=base&amp;address=0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703" alt="Badge of a look-alike" height="40"></p>`,
  sample(KIT_SAMPLES.badge),
  p('More: <a href="docs/how-to/check-before-listing.md">Check before listing</a> and <a href="docs/how-to/embed-a-badge.md">Embed a badge</a>.'),
].join('\n      '))}
${sec('agent', 'Agent kit: before your agent signs a buy', [
  p('<b>Know this first: on Base the default policy never answers <code>allow</code> today.</b> The issuer\'s token list has no field for trading halts or pending multipliers. Your agent asks its human, who can accept the weaker check with <code>strict: false</code>. Look-alikes are denied either way.'),
  p('Right before a buy, send the exact contract and amount. You get one of three decisions:'),
  kv([
    ['allow', 'may buy, within your limits, until <code>valid_until</code>'],
    ['deny', 'does not buy; for a look-alike, <code>use_instead</code> names the listed contract'],
    ['unknown', 'does not buy now; <code>next</code> says whether to wait or to ask its human'],
  ]),
  p('What comes back, shortened:'),
  sample(KIT_SAMPLES.answers),
  p('Connect over MCP:'),
  sample(KIT_SAMPLES.mcp),
  p('Or call it from your code:'),
  sample(KIT_SAMPLES.agent),
  p('And give the agent one rule:'),
  sample(KIT_SAMPLES.rule),
  p('More: <a href="docs/how-to/check-before-buy.md">Check before buy</a>, with your own limits.'),
].join('\n      '))}
${sec('key', 'Reselling: take a free partner key', [
  p('<b>In short:</b> it is free for you. Write us an email for a key, then keep three rules: say the answer is from Proof of Stock and when it was made, never show an old answer as current, and pass a signed receipt on unchanged if you ask for one.'),
  p('Reselling is welcome. Charge your users whatever you like. It fits wallets, agent frameworks, MCP hubs, bots and API resellers: wrap our answers, put them behind your own API or price list. We do not take a share.'),
  p(`${passLine} With a partner key you need no pass, and it is better for you and for us:`),
  kv([
    ['Its own rate', `<b>${esc(DEFAULT_UNITS_PER_MINUTE)} units a minute</b>, counted for the key alone, on every limited route of the API and the MCP server`],
    ['No shared limits', `never charged to the free minute of ${esc(freePerMinute)} units an address gets, nor to anyone else`],
    ['Signals', `the signal feed live rather than an hour late, and up to ${esc(DEFAULT_WEBHOOKS_MAX)} signed webhooks`],
    ['Price', 'free'],
  ]),
  p(`Send it in the <code>${esc(KEY)}</code> header, never in a URL. To ask for one, write to <a href="${esc(mail)}">${esc(CONTACT)}</a> with your name, a URL, and the calls a minute you expect. Keys are issued by hand; there is no sign-up form.`),
].join('\n      '))}
${sec('rules', 'Three rules', [
  p(`For everyone who serves our answers onward, with a key or without one. Our <a href="terms#use-of-our-data">Terms</a> allow reselling ${RESALE_TERMS.who} (${RESALE_TERMS.rules}). ${RESALE_TERMS.key} Bulk mirroring, ${RESALE_TERMS.mirror}, is not resale and stays forbidden. The look-alike list too: ${RESALE_TERMS.lists}.`),
  `<ol class="ap-sec-lede ap-rules">
        <li><b>Attribution.</b> Show <b>Proof of Stock</b> as the source, the time the verdict was made (its <code>checked_at</code>), and a link to <a href="https://proofofstock.com">proofofstock.com</a> or the token's page.</li>
        <li><b>Freshness.</b> Never serve a cached verdict older than <b>${esc(RESALE_FRESH_S)} seconds</b> as current: that is as long as our own answer lets any cache hold it. Past that, ask again, or show it with its age as an old answer. Never serve one past its <code>valid_until</code>, at most ${esc(ANSWER_TTL_S)} seconds after it was made. An answer we mark <code>no-store</code> (a list we could not read just now, a source that is unavailable) is never cached at all: follow our <code>Cache-Control</code>.</li>
        <li><b>The signed receipt, unchanged.</b> When you ask for one (<code>signed=1</code> or <code>receipt=1</code>), pass <code>signed_verdict</code> and <code>receipt</code> through byte for byte. Only <code>signed_verdict</code> (and, on a receipt, its EAS attestation) proves the answer came from us, and only against a signing key the agent at the end already trusts. A plain receipt proves less: which issuer list the verdict was decided against, by that list's hash, and that the receipt was not edited since; anyone could have written it.</li>
      </ol>`,
  p(`How to check one: <a href="docs/how-to/keep-a-signed-verdict.md">Keep a signed verdict</a> (<code>scripts/verdict-check.mjs</code>), <a href="docs/how-to/keep-a-receipt.md">Keep a receipt</a> (<code>scripts/receipt-check.mjs</code>), and the format in <a href="docs/reference/signed-verdicts.md">Signed verdicts</a>. ${signedState}${easNetwork ? ` Receipts are attested with EAS on ${esc(EAS_NETWORK_NAMES[easNetwork] || easNetwork)}.` : ''}`),
].join('\n      '))}
${sec('on-behalf', `Optional: ${esc(OBO)}`, [
  p(`With a partner key, you may send <code>${esc(OBO)}</code>: an opaque id of your own for the end agent a call serves. It is used for one thing, counting how many end agents each key serves a day; it changes no answer and no limit.`),
  kv([
    ['Form', `${esc(OBO_MIN_CHARS)} to ${esc(OBO_MAX_CHARS)} characters of letters, digits, <code>-</code> and <code>_</code>; anything else is refused with <code>400</code> before the call is charged`],
    ['No personal data', `make up an id of your own. ${OBO_NOT_COUNTED}: the call is served as usual, and the answer carries <code>${esc(headerName(OBO_STATUS_HEADER))}: ${esc(OBO_IGNORED)}</code>. We cannot detect a username, so never send one, nor an email or a name`],
    ['What we keep', `per key and day, the calls and the count of distinct ids, through a salt that changes every day and is never written; the id itself is never stored or logged. Counts are deleted after ${esc(OBO_KEEP_DAYS)} days`],
    ['Without a key', 'the header is ignored'],
  ]),
].join('\n      '))}
${sec('breaking', 'Breaking the rules', [
  p('With a key, the key is revoked; revoking takes effect within seconds, with no restart on our side. Without one, our Terms no longer allow you to serve our answers onward, and we may refuse your access. Write to us if you think it was a mistake.'),
].join('\n      '))}
${sec('powered-by', 'Powered by Proof of Stock', [
  POWERED_BY.length
    ? `<ul class="ap-powered">${POWERED_BY.map((x) => `<li><a href="${esc(x.url)}">${esc(x.name)}</a></li>`).join('')}</ul>`
    : p('Integrators will be listed here once they are live, and only with their consent. None is listed yet.'),
].join('\n      '))}

    <p class="st-note">v${esc(version)} · <a href="terms">Terms</a> · <a href="privacy">Privacy</a> · facts with their time and source, not investment advice.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
