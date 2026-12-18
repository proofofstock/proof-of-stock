// apps/stocks-widget.mjs: the widget other sites put on their own token pages (owner, 17.12: "write widget.js, then the
// letters"). Three pure parts, wired in apps/stocks-web.mjs:
//
//   widgetScript(origin)  the text of /widget.js: it finds <div data-pos-widget> and puts one iframe of ours in each.
//   widgetModel(...)      the verdict as the widget says it, from the same verifyOf answer /verify and the badge give.
//   widgetFrame(model)    the iframe's page, server-rendered: one inline style and one inline script, both pinned by
//                         hash in its own CSP, no other file, font, image or request.
//
// ⚠ WHY AN IFRAME, NOT A SHADOW ROOT. Our code never runs in the host page's realm: the host's prototypes, globals and
// CSS cannot reach the card, and nothing of ours reaches theirs. The frame is sandboxed (no same-origin, no top
// navigation, no forms), so even a broken release of ours cannot act on the host page. widget.js itself only reads its
// own data-* attributes, creates the iframe and sets its height from one message the frame sends.
//
// ⚠ WHAT LEAVES THE HOST PAGE: the chain, the address or the ticker, and the theme. Never its URL (the iframe is
// referrerpolicy=no-referrer), cookies (the frame sets none, the script reads none), storage, wallet or user data.
// apps/widget.test.mjs and tests/locks/widget.mutations.json hold this.
//
// ⚠ NEVER GREEN ON OLD DATA. A verdict decided from an issuer list that is not fresh is amber ("Issuer list not fresh"),
// whatever it said; an answer that could not be given is amber. Only a fresh "listed" is green.
//
// ⚠ NEVER A SHORTENED ADDRESS AS IDENTITY. The card prints the full checksummed address, wrapped where it must, with a
// copy button, or no address at all.
//
// ⚠ THE FREE LOOK-ALIKE DATA IS A COUNT OVER THE LAST WIDGET_WINDOW_DAYS DAYS (owner, 17.12: free = a 14-day teaser).
// The widget never lists a look-alike, never names its own symbol (untrusted text) and never names a buyer.

import crypto from 'node:crypto'
import { checksumAddress } from '../evm/core/stocks/evm-tx.mjs'
import { ISSUER_LABEL, REGISTRY_FRESH_S } from '../evm/core/stocks/verify.mjs'
import { CO_ISSUERS, coListFreshS } from '../evm/core/stocks/issuers.mjs'

export const WIDGET_VERSION = 1
/** The look-alike count's window, in days: the free tier's teaser (owner, 17.12). */
export const WIDGET_WINDOW_DAYS = 14
/** How many widget frames or /api/widget answers one client address may ask for in a minute: its own limit, outside the API's. */
export const WIDGET_PER_MIN = 240
export const WIDGET_FRAME_PATH = '/widget/frame'
export const WIDGET_JSON_PATH = '/api/widget'
/** The `error` of a card past the widget's own limit. */
export const WIDGET_RATE_LIMITED = 'rate_limited'
/** The script's two addresses: the current one, and the one pinned to version 1 that the SRI hash in the docs names. */
export const WIDGET_SCRIPT_PATHS = Object.freeze(['/widget.js', `/widget@${WIDGET_VERSION}.js`])
/** The cap the script is held to, gzipped (apps/widget.test.mjs). */
export const WIDGET_GZIP_MAX = 10 * 1024
/** How old the published look-alike list may be before its count is no count, in hours. */
export const WIDGET_LOOKALIKE_STALE_H = 48
/**
 * How often a card on screen asks again, in seconds: a verdict; an amber card that may clear soon (a list not fresh, an
 * answer not given, a hold); a card past the limit, which backs off; and a wrong embed, which never changes by asking
 * again (0: it does not ask). The frame spreads every wait over ±20% (WIDGET_REFRESH_JITTER), so cards drawn together do
 * not ask together; a card past the limit waits twice as long each time it is refused again, up to WIDGET_BACKOFF_MAX
 * doublings, and starts over once an answer comes.
 */
export const WIDGET_REFRESH_S = Object.freeze({ verdict: 300, amber: 60, limited: 300, embed: 0 })
export const WIDGET_REFRESH_JITTER = 0.2
export const WIDGET_BACKOFF_MAX = 2
/** How long a card waits before asking again: WIDGET_REFRESH_S by what it says. */
export function refreshOf (m) {
  if (m.tone !== 'amber') return WIDGET_REFRESH_S.verdict
  if (m.error === WIDGET_RATE_LIMITED || m.error === 'ticker_ambiguous') return WIDGET_REFRESH_S.limited
  if (m.error) return WIDGET_REFRESH_S.embed
  return WIDGET_REFRESH_S.amber
}
/** Whether the card backs off: refused for the limit, so asking again on the same beat would be refused again. */
export const backsOff = (m) => m.tone === 'amber' && m.error === WIDGET_RATE_LIMITED
export const WIDGET_CHAINS = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
export const WIDGET_THEMES = Object.freeze(['auto', 'dark', 'light'])
/** The frame's sandbox: scripts for the height and the copy button, popups for its links. Never same-origin, never top navigation. */
export const WIDGET_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
// A list read time this far ahead of our clock is still believed (two hosts' clocks); further ahead it proves nothing.
const CLOCK_SKEW_MS = 60e3
const TICKER = /^[A-Za-z0-9.-]{1,16}$/
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "17 Dec 2026, 14:05 UTC" from an ISO time; null when there is none. */
export function whenWords (iso) {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  const d = new Date(t)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`
}

/**
 * What the widget was asked for, from a query: { chain, address } or { chain, ticker }, the theme, or an error. Nothing
 * else of the query is read.
 * @param {URLSearchParams} q
 */
export function widgetArgs (q) {
  const chain = String(q.get('chain') || 'base').toLowerCase()
  const themeIn = String(q.get('theme') || 'auto').toLowerCase()
  const theme = WIDGET_THEMES.includes(themeIn) ? themeIn : 'auto'
  // An own key only: `constructor` or `__proto__` is no chain.
  if (!own(WIDGET_CHAINS, chain)) return { theme, error: 'bad_chain' }
  const address = q.get('address'), ticker = q.get('ticker')
  if (address != null && ticker != null) return { chain, theme, error: 'both' }
  if (address != null) return ADDRESS.test(address) ? { chain, theme, address: address.toLowerCase() } : { chain, theme, error: 'bad_address' }
  if (ticker != null) return TICKER.test(ticker) ? { chain, theme, ticker } : { chain, theme, error: 'bad_ticker' }
  return { chain, theme, error: 'missing' }
}

const ARG_ERRORS = Object.freeze({
  bad_chain: 'data-chain must be base or robinhood',
  both: 'give data-address or data-ticker, not both',
  bad_address: 'data-address is not a contract address',
  bad_ticker: 'data-ticker must be 1 to 16 letters, digits, dots or dashes',
  missing: 'give data-address or data-ticker',
})

/**
 * How long the list that decided an answer stays fresh after its read: a co-issuer's list of this chain on that issuer's
 * own cadence (issuers.mjs: Dinari's factory is read in full daily and checked for a change every 15 minutes, so its
 * read time is up to a day old on a healthy list), every other list REGISTRY_FRESH_S. An issuer this chain does not
 * co-list, or none, gets REGISTRY_FRESH_S: a wider window is never assumed.
 */
export function listFreshS (chain, issuer) {
  return typeof issuer === 'string' && Object.hasOwn(CO_ISSUERS, chain) && CO_ISSUERS[chain].includes(issuer) ? coListFreshS(issuer) : REGISTRY_FRESH_S
}

/**
 * Whether the list an ok answer was decided against is fresh NOW: never assumed. The answer must carry its chain's list
 * age as a finite number within REGISTRY_FRESH_S, the list must not be flagged stale, and when the list's read time is
 * known it must be within that list's window (listFreshS) at `now` too (an answer rendered late is judged at render
 * time). The wider window of a co-issuer is taken only when the answer says that issuer listed it: a proof from one
 * list never vouches for an answer from another. The co-issuer's change check is the server's: it lists by that list
 * only while coListIsFresh holds (its last check within the hour, no change seen), and `stale` says when a read failed.
 */
function listFresh (b, lp, now, chain) {
  if (lp?.stale === true) return false
  const age = b?.registry_age_s
  if (typeof age !== 'number' || !Number.isFinite(age) || age < 0 || age > REGISTRY_FRESH_S) return false
  const readAt = Date.parse(lp?.read_at)
  const windowS = lp?.issuer != null && lp.issuer === b?.issuer ? listFreshS(chain, lp.issuer) : REGISTRY_FRESH_S
  return !Number.isFinite(readAt) || ((now - readAt) / 1000 <= windowS && readAt - now <= CLOCK_SKEW_MS)
}

/**
 * The verdict as the widget says it. Pure. Every way it cannot be sure ends amber; green, red and grey each need an ok
 * answer about the very address asked, from a fresh list, not on hold, with at least one list read.
 * @param {object} p
 * @param {object} p.args          widgetArgs()
 * @param {object|null} p.result   verifyOf's answer for the address ({ status, body }), null when there is none
 * @param {object|null} [p.listProof]  the list_proof the answer was decided against (its `stale`, `read_at`)
 * @param {object|null} [p.ticker] for a ticker: { refusal } or { address, held }, or { unread: true } when the lists
 *                                 could not say
 * @param {object|null} [p.lookalikes]  for a ticker: { count } over the window, or { error }
 * @param {boolean} [p.limited]    past the widget's own limit
 * @param {string} p.origin        the site's public origin and path
 * @param {number} p.now
 */
export function widgetModel ({ args, result = null, listProof = null, ticker = null, lookalikes = null, limited = false, origin, now }) {
  const chain = own(WIDGET_CHAINS, args.chain) ? args.chain : null
  const label = chain ? WIDGET_CHAINS[chain] : null
  const base = { widget_version: WIDGET_VERSION, chain, chain_label: label, requested: args.ticker != null ? { ticker: args.ticker } : args.address != null ? { address: args.address } : null, site: origin + '/' }
  const amber = (head, detail, extra = {}) => ({ ...base, state: 'unavailable', tone: 'amber', head, detail, address: null, checked_at: new Date(now).toISOString(), ...extra })
  if (limited) return amber('Too many checks just now', 'this network asked for many cards in a minute; it shows again shortly', { error: WIDGET_RATE_LIMITED })
  if (args.error || !chain) return amber('Not embedded correctly', ARG_ERRORS[args.error] || 'check the widget\'s attributes', { error: args.error || 'bad_chain' })
  const look = args.ticker != null ? lookalikeBlock(lookalikes, { origin, ticker: args.ticker }) : null
  if (ticker && ticker.unread) return amber('Registry unavailable', `the ${label} issuer lists could not be read just now; this card says so rather than guess`)
  if (ticker && ticker.refusal === 'ticker_ambiguous') return amber(`More than one token is ${args.ticker}`, 'embed this card by contract address (data-address)', { error: 'ticker_ambiguous' })
  if (ticker && ticker.refusal) {
    // Grey only for the one refusal that is an answer: every list of the chain read fresh, and none names the ticker
    // exactly (the resolver throws, so `unread`, on any list it could not read). Any other refusal says nothing.
    // The same freshness proof green and red need: the chain's list read within the window, judged at `now`; no proof
    // or no read time is no proof.
    const readAt = Date.parse(listProof?.read_at)
    const proven = listProof && listProof.stale !== true && Number.isFinite(readAt) && (now - readAt) / 1000 <= REGISTRY_FRESH_S && readAt - now <= CLOCK_SKEW_MS
    if (ticker.refusal !== 'ticker_not_exact' || !proven) return amber('Registry unavailable', 'the issuer lists could not answer for this ticker just now; this card says so rather than guess', { lookalikes: look })
    return { ...base, state: 'not_listed', tone: 'grey', head: `No issuer token is ${args.ticker} on ${label}`, detail: 'no issuer list of this chain names that ticker exactly', address: null, checked_at: new Date(now).toISOString(), lookalikes: look }
  }
  const asked = String(args.address || ticker?.address || '').toLowerCase()
  const b = result && result.body ? result.body : {}
  // The card names the address that was asked, never another one an answer may carry.
  const addr = ADDRESS.test(asked) ? checksumAddress(asked) : null
  const checkedAt = typeof b.checked_at === 'string' ? b.checked_at : new Date(now).toISOString()
  const passport = addr ? `${origin}/?chain=${chain}&address=${addr.toLowerCase()}` : origin + '/'
  const some = { address: addr, checked_at: checkedAt, passport, lookalikes: look }
  const unsure = 'the issuer list could not be checked just now; this card says so rather than guess'
  // ⚠ ON HOLD IS NO VERDICT, whatever the answer's status: a new listing is neither green nor red until it clears.
  if (b.held === true || ticker?.held === true) return amber('Registry unavailable', 'this listing is new and on hold; no verdict until it clears', some)
  if (!result || result.status !== 'ok' || !addr) return amber('Registry unavailable', unsure, some)
  // ⚠ AN ANSWER ABOUT ANOTHER ADDRESS (or chain) IS NO ANSWER about this one.
  if (String(b.address || '').toLowerCase() !== asked || (b.chain != null && b.chain !== chain)) return amber('Registry unavailable', unsure, some)
  // ⚠ A VERDICT FROM NO LIST IS NO VERDICT.
  const checked = Array.isArray(b.registries_checked) ? b.registries_checked.filter((x) => typeof x === 'string' && x) : []
  if (!checked.length) return amber('Registry unavailable', unsure, some)
  // ⚠ OLD DATA IS NEVER GREEN, RED OR GREY: the list the answer was decided against, past its freshness, flagged stale, or
  //   with no age at all.
  const lp = listProof || b.list_proof || null
  if (!listFresh(b, lp, now, chain)) {
    const readAt = whenWords(lp?.read_at)
    return amber('Issuer list not fresh', `${readAt ? 'last read ' + readAt : 'not read lately'}; no verdict until it is read again`, { ...some, state: 'stale' })
  }
  const labelOf = (k) => own(ISSUER_LABEL, k) ? ISSUER_LABEL[k] : k
  const issuer = b.issuer ? labelOf(String(b.issuer)) : null
  const common = { ...base, ...some }
  if (b.listed === true) return { ...common, state: 'listed', tone: 'green', head: 'Issuer-listed', detail: `${b.symbol || ''} · ${issuer || 'the issuer'} · ${label}`.replace(/^ · /, ''), symbol: b.symbol || null, issuer }
  if (b.impostor) {
    const sym = b.impostor.imitates_symbol || null
    return { ...common, state: 'impostor', tone: 'red', head: sym ? `Imitates ${sym}` : 'Copies the issuer\'s naming', detail: `not the issuer's token · ${label}`, imitates: sym }
  }
  const lists = checked.map((x) => labelOf(x.split(':')[0]))
  // On an issuer's list on another chain: said, so a wrong data-chain reads as that, not as a token nobody lists.
  const other = b.listed_on_other_chain && own(WIDGET_CHAINS, b.listed_on_other_chain.chain) ? WIDGET_CHAINS[b.listed_on_other_chain.chain] : null
  return { ...common, state: 'not_listed', tone: 'grey', head: `Not in the ${lists.join(' / ')} registry`, detail: other ? `on ${b.listed_on_other_chain.symbol || 'an issuer'}'s list on ${other}, not on ${label}` : 'not on the issuer\'s own list; not necessarily fake' }
}

function lookalikeBlock (l, { origin, ticker }) {
  const url = `${origin}/token/${encodeURIComponent(ticker)}`
  if (!l || l.error || !Number.isInteger(l.count)) return { count: null, window_days: WIDGET_WINDOW_DAYS, url, unavailable: true }
  return { count: l.count, window_days: WIDGET_WINDOW_DAYS, url }
}

/**
 * The look-alikes of one token over the window, counted: published items (the server's publishedImpostors, never the
 * raw list) that copy this exact address, or whose ticker is the one asked for, first seen within WIDGET_WINDOW_DAYS.
 * @param {object[]|null} items  publishedImpostors(chain).items, or null when the list cannot be given
 * @param {object} o  { address, ticker, now, generatedAt }: generatedAt is the list's generated_at; given, the count
 *                    needs it within WIDGET_LOOKALIKE_STALE_H
 */
export function lookalikeCount (items, { address, ticker, now, generatedAt }) {
  if (!Array.isArray(items)) return { error: 'unavailable' }
  // A list the collector has not written lately is no count: its 0 could be a stalled collector.
  const g = Date.parse(generatedAt)
  if (generatedAt !== undefined && (!Number.isFinite(g) || now - g > WIDGET_LOOKALIKE_STALE_H * 3600e3)) return { error: 'stale' }
  const a = String(address || '').toLowerCase(), T = String(ticker || '').toUpperCase()
  const from = now - WIDGET_WINDOW_DAYS * 86400e3
  let count = 0
  for (const i of items) {
    const seen = Date.parse(i?.first_seen_at)
    if (!Number.isFinite(seen) || seen < from) continue
    if ((a && String(i.registry_address || '').toLowerCase() === a) || (T && String(i.ticker || '').toUpperCase() === T)) count++
  }
  return { count }
}

const MARK = Object.freeze({ green: '✓', red: '✕', grey: '•', amber: '?' })

// The frame's one style. System fonts only: no font file is fetched. Dark and light, picked by data-theme or the
// reader's own setting; the iframe element is rounded by widget.js, so the card fills the frame square.
const FRAME_CSS = `:root{color-scheme:light;--bg:#fff;--fg:#10131a;--dim:#455066;--line:#d6dce6;--chip:#eef1f6;--green:#0f7d45;--red:#c62828;--grey:#586174;--amber:#8f5a00;--accent:#0047e0}
:root[data-theme=dark]{color-scheme:dark;--bg:#0b0d12;--fg:#f2f4f8;--dim:#8b94a8;--line:#1d2433;--chip:#121620;--green:#4fd18b;--red:#ff6b6b;--grey:#8b94a8;--amber:#f5b544;--accent:#4d8bff}
@media (prefers-color-scheme:dark){:root[data-theme=auto]{color-scheme:dark;--bg:#0b0d12;--fg:#f2f4f8;--dim:#8b94a8;--line:#1d2433;--chip:#121620;--green:#4fd18b;--red:#ff6b6b;--grey:#8b94a8;--amber:#f5b544;--accent:#4d8bff}}
*{box-sizing:border-box;margin:0}
html,body{background:var(--bg);color:var(--fg);font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.c{border:1px solid var(--line);border-left:4px solid var(--t);padding:10px 12px;display:grid;gap:7px}
.green{--t:var(--green)}.red{--t:var(--red)}.grey{--t:var(--grey)}.amber{--t:var(--amber)}
.h{display:flex;gap:9px;align-items:flex-start}
.m{flex:none;width:22px;height:22px;border-radius:50%;background:var(--t);color:var(--bg);font-weight:800;display:grid;place-items:center;font-size:13px;line-height:1}
.v{font-weight:700;font-size:15px;color:var(--t);line-height:1.25}
.d{color:var(--dim);font-size:12px}
.a{display:flex;gap:6px;align-items:center;background:var(--chip);border-radius:6px;padding:5px 6px 5px 8px}
.a code{flex:1;min-width:0;font:11.5px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;user-select:all}
button{flex:none;font:600 11px system-ui,sans-serif;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:5px;padding:3px 7px;cursor:pointer}
button:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.l{font-size:12px}.l b{color:var(--t)}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}.v a{color:inherit}
.f{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 10px;color:var(--dim);font-size:11px}
.f a{font-weight:600}
@media (min-width:420px){.c{padding:12px 14px}.a code{font-size:12px}}`

// The frame's one script: the copy button, the card's height told to the page that embeds it (only a number, to the
// parent window, which checks the message came from this frame), and the card asked for again after data-refresh
// seconds, once the reader can see it: a card left open overnight never keeps an old verdict. Nothing is read from the
// parent. The wait is spread at random, so a page of cards does not ask in one second; 0 (a wrong embed) sets no timer at
// all. A card past the limit counts its refusals in the frame's own window.name (the only thing a sandboxed frame keeps
// across a reload; no storage, nothing the parent page can read) and waits twice as long each time, up to a cap.
const FRAME_JS = `(function(){var b=document.querySelector('button[data-copy]');if(b){b.hidden=false;b.addEventListener('click',function(){var t=document.getElementById('addr').textContent,done=function(w){b.textContent=w;setTimeout(function(){b.textContent='Copy'},1600)},sel=function(){var r=document.createRange();r.selectNodeContents(document.getElementById('addr'));var s=getSelection();s.removeAllRanges();s.addRange(r);done('Selected')};try{navigator.clipboard.writeText(t).then(function(){done('Copied')},sel)}catch(e){sel()}})}var last=0,tell=function(){var h=Math.ceil(document.querySelector('.c').getBoundingClientRect().height);if(h&&h!==last){last=h;parent.postMessage({posWidget:1,h:h},'*')}};tell();if(window.ResizeObserver)new ResizeObserver(tell).observe(document.querySelector('.c'));addEventListener('load',tell);var d=document.body,r=+d.getAttribute('data-refresh'),k=0,w=/^pos-wait:([0-9])$/.exec(window.name);if(d.hasAttribute('data-backoff')){k=w?Math.min(+w[1]+1,${WIDGET_BACKOFF_MAX}):0;window.name='pos-wait:'+k}else if(w)window.name='';if(r>0&&r<=86400)setTimeout(function(){var go=function(){if(document.visibilityState==='hidden')return;document.removeEventListener('visibilitychange',go);location.reload()};document.addEventListener('visibilitychange',go);go()},r*1e3*Math.pow(2,k)*(1-${WIDGET_REFRESH_JITTER}+2*${WIDGET_REFRESH_JITTER}*Math.random()))})()`

const sha = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`
/** The frame's CSP: its one style and one script by hash, nothing else loads, and any site may frame it. */
export const WIDGET_FRAME_CSP = `default-src 'none'; style-src ${sha(FRAME_CSS)}; script-src ${sha(FRAME_JS)}; base-uri 'none'; form-action 'none'; frame-ancestors *`

/** The iframe's page for one model. Every value is escaped; every link opens a new tab with no referrer and no opener. */
export function widgetFrame (m, { theme = 'auto' } = {}) {
  const ln = (href, text, cls = '') => `<a${cls ? ` class="${cls}"` : ''} href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`
  const when = whenWords(m.checked_at)
  const addr = m.address
    ? `<div class="a"><code id="addr" title="The full contract address">${esc(m.address)}</code><button type="button" data-copy hidden>Copy</button></div>`
    : ''
  const l = m.lookalikes
  const look = !l ? ''
    : l.unavailable ? `<p class="l">The look-alike list cannot be read just now. ${ln(l.url, 'See the token')}</p>`
      : `<p class="l"><b>${esc(String(l.count))}</b> look-alike${l.count === 1 ? '' : 's'} seen in ${esc(String(l.window_days))} days · ${ln(l.url, 'See the list')}</p>`
  const title = `${m.head}. ${m.detail}`
  return `<!doctype html>
<html lang="en" data-theme="${esc(WIDGET_THEMES.includes(theme) ? theme : 'auto')}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<title>${esc(title)} · Proof of Stock</title>
<style>${FRAME_CSS}</style>
</head>
<body data-refresh="${refreshOf(m)}"${backsOff(m) ? ' data-backoff' : ''}>
<div class="c ${esc(own(MARK, m.tone) ? m.tone : 'amber')}" role="group" aria-label="${esc(title)}">
<div class="h"><span class="m" aria-hidden="true">${esc(own(MARK, m.tone) ? MARK[m.tone] : '?')}</span><div><p class="v">${m.passport ? ln(m.passport, m.head) : esc(m.head)}</p><p class="d">${esc(m.detail)}</p></div></div>
${addr}${look}<p class="f"><span>${when ? `Checked ${esc(when)}` : ''}</span>${ln(m.site, 'Proof of Stock ↗')}</p>
</div>
<script>${FRAME_JS}</script>
</body>
</html>`
}

/**
 * The text of /widget.js for a site at `origin`. Readable on purpose: a partner reviews what they embed. It reads only
 * its own elements' data-chain, data-address, data-ticker and data-theme; sets no cookie and touches no storage; adds no
 * global; fetches nothing itself. Each element gets one sandboxed iframe of ours, with no referrer.
 * A page that adds elements later dispatches `pos-widget:scan` on document.
 */
export function widgetScript (origin) {
  const o = JSON.stringify(String(origin).replace(/\/+$/, ''))
  const host = JSON.stringify(new URL(origin).origin)
  // The banner is a comment: only URL characters reach it, never a newline or a `*/`.
  const shown = String(origin).replace(/\/+$/, '').replace(/[^A-Za-z0-9:/.@_-]/g, '')
  return `/*! Proof of Stock widget v${WIDGET_VERSION} · MIT · ${shown}/widget
 * Puts the issuer verdict for one stock token in each <div data-pos-widget>. It sends us only the chain, the address
 * or ticker and the theme: never this page's URL, cookies, storage or anything about its reader. */
(function () {
  'use strict'
  var ORIGIN = ${o}
  var HOST = ${host}
  var FRAME = ORIGIN + ${JSON.stringify(WIDGET_FRAME_PATH)}
  var frames = []
  function attr (el, k) { var v = el.getAttribute(k); return v == null ? null : String(v).trim() }
  function mount (el) {
    if (el.getAttribute('data-pos-mounted') === '1') return
    el.setAttribute('data-pos-mounted', '1')
    var q = 'v=${WIDGET_VERSION}&chain=' + encodeURIComponent((attr(el, 'data-chain') || 'base').toLowerCase())
    var a = attr(el, 'data-address'), t = attr(el, 'data-ticker')
    if (a != null) q += '&address=' + encodeURIComponent(a)
    if (t != null) q += '&ticker=' + encodeURIComponent(t)
    q += '&theme=' + encodeURIComponent((attr(el, 'data-theme') || 'auto').toLowerCase())
    var f = document.createElement('iframe')
    f.src = FRAME + '?' + q
    f.title = 'Proof of Stock: is this the issuer\\'s token?'
    f.referrerPolicy = 'no-referrer'
    f.setAttribute('referrerpolicy', 'no-referrer')
    f.setAttribute('sandbox', ${JSON.stringify(WIDGET_SANDBOX)})
    f.setAttribute('allow', 'clipboard-write')
    f.setAttribute('loading', 'lazy')
    f.setAttribute('scrolling', 'no')
    var s = f.style
    s.display = 'block'; s.width = '100%'; s.minWidth = '280px'; s.height = '128px'
    s.border = '0'; s.borderRadius = '10px'; s.overflow = 'hidden'; s.colorScheme = 'normal'
    while (el.firstChild) el.removeChild(el.firstChild)
    el.appendChild(f)
    frames.push(f)
  }
  function scan () {
    var els = document.querySelectorAll('[data-pos-widget]')
    for (var i = 0; i < els.length; i++) mount(els[i])
  }
  window.addEventListener('message', function (e) {
    var d = e.data
    if (!d || d.posWidget !== 1 || typeof d.h !== 'number' || (e.origin !== HOST && e.origin !== 'null')) return
    for (var i = frames.length - 1; i >= 0; i--) {
      // A card the page has taken away is forgotten.
      if (frames[i].isConnected === false) { frames.splice(i, 1); continue }
      if (frames[i].contentWindow === e.source) { frames[i].style.height = Math.max(60, Math.min(480, Math.ceil(d.h))) + 'px'; return }
    }
  })
  document.addEventListener('pos-widget:scan', scan)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan)
  else scan()
})()
`
}

/** The SRI value of a script body: what a host puts in integrity="…". */
export const sriOf = (body) => 'sha384-' + crypto.createHash('sha384').update(body).digest('base64')
