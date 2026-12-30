// apps/integrators-page.test.mjs: /integrators (owner, 22.12) and X-POS-On-Behalf-Of.
//   - the page renders, and every number on it is one of the code's own constants (no other figure);
//   - its freshness rule is the shared cache lifetime /verify itself sends;
//   - it is in the sitemap, the footer's Company column, llms.txt and the docs index;
//   - the page and the Terms (docs/legal.md) say the same about resale: anyone, under the three rules, no key needed,
//     bulk mirroring still forbidden; the HTTP reference and /openapi.json document the header with the code's bounds;
//   - a refused header is answered before the key is charged: it leaves the key's minute untouched, and a spent key
//     still gets 400 for it, not 429;
//   - the header is a short opaque token: junk and two values are refused, before the key is charged, in fixed words
//     that never echo it; a personal-looking value is dropped: served, not counted, X-POS-On-Behalf-Of-Status on the
//     answer; a batch is counted once; without a key it is ignored;
//   - the header's value is never stored: not in the day file, not in a log line; only per-key counts are kept.
//
// Run: node apps/integrators-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, FREE_PER_MINUTE } from './stocks-web.mjs'
import { integratorsPage, KIT_SAMPLES, RESALE_FRESH_S, INTEGRATORS_PATH, POWERED_BY, RESALE_TERMS } from './stocks-integrators-page.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { openApiOf, ON_BEHALF_NOT_ON, ON_BEHALF_REF } from './x402-discovery.mjs'
import { oboCheck, createOnBehalfLog, OBO_ERRORS, OBO_MIN_CHARS, OBO_MAX_CHARS, OBO_KEEP_DAYS, OBO_HEADER, OBO_NOT_COUNTED, OBO_STATUS_HEADER, OBO_IGNORED } from './on-behalf-log.mjs'
import { DEFAULT_UNITS_PER_MINUTE, DEFAULT_WEBHOOKS_MAX, newKey, writeKeysFile } from './partner-keys.mjs'
import { ANSWER_TTL_S } from '../evm/core/stocks/code-fingerprint.mjs'
import { FOOT_COLUMNS } from './stocks-nav.mjs'
import { RELEASE_PAGES } from './stocks-seo.mjs'
import { SLASHLESS_PAGES } from './stocks-redirects.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-integrators-'))
const text = (h) => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
/** A page's numbers outside <code>: a code span is a parameter or a status, not a figure. */
const pageNumbers = (html) => numbersIn(text(html.replace(/<code[^>]*>[\s\S]*?<\/code>/g, ' ')))
const numbersIn = (t) => [...t.matchAll(/(?<![\w.\-])\d+(?:\.\d+)?(?![\w\-]|\.\d)/g)].map((m) => Number(m[0]))
const ASSETS = { css: 'a.css', docsCss: 'b.css', beacon: 'c.js' }
/**
 * Where a text names redistribution with no "bulk" within three words of it ("bulk redistribution", "redistributing it in
 * bulk"): the Terms allow resale, so only bulk is banned. Returns the words around each such place.
 * @param {string} t
 */
const redistributionWithoutBulk = (t) => {
  const w = t.split(/\s+/)
  return w.flatMap((x, i) => (/redistribut/i.test(x) && !w.slice(Math.max(0, i - 3), i + 4).some((y) => /^\W*bulk\b/i.test(y)) ? [w.slice(Math.max(0, i - 6), i + 4).join(' ')] : []))
}
// A pass no other test uses, so a figure copied into the page could not pass for the configured one.
const PASS = { priceUsd: 0.037, passMinutes: 13, passRate: 777 }
const ALLOWED = new Set([FREE_PER_MINUTE, DEFAULT_UNITS_PER_MINUTE, DEFAULT_WEBHOOKS_MAX, RESALE_FRESH_S, ANSWER_TTL_S, OBO_MIN_CHARS, OBO_MAX_CHARS, OBO_KEEP_DAYS, PASS.priceUsd, PASS.passMinutes, PASS.passRate])

console.log('the two kits')
{
  const html = integratorsPage({ version: '0', assets: ASSETS, freePerMinute: FREE_PER_MINUTE, pass: PASS })
  check('both kits are on the page and linked from the top', ['venue', 'agent'].every((id) => html.includes(`id="${id}"`) && html.includes(`href="integrators#${id}"`)))
  const shown = [...html.matchAll(/<pre class="ap-code"><code>([\s\S]*?)<\/code><\/pre>/g)].map((m) => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'))
  check('every sample is shown as it is written', shown.length === 6 && Object.values(KIT_SAMPLES).every((s) => shown.includes(s)))
  /** @param {string} code @param {string} name */
  const load = (code, name, fetch) => new Function('fetch', code + '; return ' + name)(fetch)
  const answer = (body, ok = true) => async (url) => { asked.push(String(url)); return { ok, headers: { get: () => '7' }, json: async () => body } }
  const asked = []
  const venue = (body, ok) => load(KIT_SAMPLES.venue, 'checkToken', answer(body, ok))('base', '0xabc')
  check('venue: a listed answer', (await venue({ listed: true, code: 'issuer_listed', symbol: 'X' })).state === 'issuer_listed')
  check('venue: a look-alike names the listed contract', (await venue({ listed: false, code: 'imitates', impostor: { imitates_symbol: 'X', listed_address: '0xdef' } })).useInstead === '0xdef')
  check('venue: neither is not in the registry', (await venue({ listed: false, code: 'not_listed', impostor: null })).state === 'not_in_registry')
  check('venue: an old list is no answer, even for a listed address', (await venue({ listed: true, code: 'list_stale' })).state === 'no_answer')
  check('venue: a list not read is no answer, never "not in the registry"', (await venue({ listed: false, code: 'cannot_tell' })).state === 'no_answer')
  check('venue: a refused call is no answer, never "not listed"', (await venue({ code: 'issuer_listed' }, false)).state === 'no_answer')
  check('venue: it asks /verify for that chain and address', asked[0] === 'https://proofofstock.com/verify?chain=base&address=0xabc')
  const agent = async (body, ok) => (await load(KIT_SAMPLES.agent, 'mayBuy', answer(body, ok))('base', '0xabc', 5)).buy
  check('agent: it buys on allow only', (await agent({ decision: 'allow' })) === true && (await agent({ decision: 'unknown' })) === false && (await agent({ decision: 'deny' })) === false)
  check('a call that fails on the network is no answer and no buy', (await load(KIT_SAMPLES.venue, 'checkToken', async () => { throw new Error('down') })('base', '0xabc')).state === 'no_answer' && (await load(KIT_SAMPLES.agent, 'mayBuy', async () => { throw new Error('down') })('base', '0xabc', 5)).buy === false)
  check('agent: a refused call never buys', (await agent({ decision: 'allow' }, false)) === false)
}

console.log('the quick start')
{
  const html = integratorsPage({ version: '0', assets: { ...ASSETS, js: 'integrators.js?v=x' }, freePerMinute: FREE_PER_MINUTE })
  check('three ways in, each with its own panel, and the script that switches them', ['venue', 'agent', 'key'].every((r) => html.includes(`data-role="${r}"`) && html.includes(`data-panel="${r}"`)) && html.includes('<script src="integrators.js?v=x" defer>'))
  check('every copy button names a block on the page', [...html.matchAll(/data-copy="([^"]+)"/g)].length === 3 && [...html.matchAll(/data-copy="([^"]+)"/g)].every((m) => html.includes(`id="${m[1]}"`)))
  // The script against a page of stand-ins: what it shows and what it would copy.
  /** @returns {any} */
  const el = (attrs = {}) => ({ attrs, hidden: false, disabled: false, value: '', textContent: '', src: '', on: {}, getAttribute (k) { return this.attrs[k] ?? null }, setAttribute (k, v) { this.attrs[k] = v }, addEventListener (e, f) { this.on[e] = f } })
  const tabs = ['venue', 'agent'].map((r) => el({ 'data-role': r })), panels = ['venue', 'agent'].map((r) => el({ 'data-panel': r })), chains = ['base', 'robinhood'].map((c) => el({ 'data-chain': c }))
  const byId = { 'qs-address': el(), 'qs-badge': el(), 'qs-badge-code': el(), 'qs-note': el() }, copy = el({ 'data-copy': 'qs-badge-code' })
  const root = { querySelectorAll: (s) => ({ '[data-role]': tabs, '[data-panel]': panels, '[data-chain]': chains, '[data-copy]': [copy] })[s] || [], querySelector: () => copy }
  const address = '0x' + 'Ab'.repeat(20)
  byId['qs-address'].value = address
  new Function('document', 'navigator', fs.readFileSync(new URL('./stocks-web/integrators.js', import.meta.url), 'utf8'))({ getElementById: (id) => (id === 'quick' ? root : byId[id] || null) }, {})
  const code = () => byId['qs-badge-code'].textContent
  check('script: the panels wait for a choice, and a choice shows its own only', panels.every((p) => p.hidden) && (tabs[1].on.click(), panels[0].hidden && !panels[1].hidden))
  check('script: the snippet is the badge of the address typed, lower case', code().includes(`badge.svg?chain=base&address=${address.toLowerCase()}`) && !copy.disabled)
  chains[1].on.click()
  check('script: the other chain redraws it', code().includes('chain=robinhood&') && byId['qs-badge'].src.includes('chain=robinhood&'))
  byId['qs-address'].value = '0x12'; byId['qs-address'].on.input()
  check('script: half an address leaves nothing to copy', code() === '' && copy.disabled && byId['qs-badge'].hidden)
}

console.log('the long sections are closed, and a link opens its own')
{
  const html = integratorsPage({ version: '0', assets: ASSETS, freePerMinute: FREE_PER_MINUTE })
  const folds = [...html.matchAll(/<details class="ap-sec ap-fold" id="([^"]+)"( open)?>/g)]
  check('every section under the quick start is a closed <details> with its heading in the summary', folds.map((m) => m[1]).join() === 'venue,agent,key,rules,on-behalf,breaking,powered-by' && folds.every((m) => !m[2]) && [...html.matchAll(/<summary><h2>/g)].length === folds.length)
  class Element { constructor (hash) { this.hash = hash } closest () { return this } }
  const venue = { tagName: 'DETAILS', open: false }, key = { tagName: 'DETAILS', open: false }, on = {}
  const doc = { getElementById: (id) => ({ venue, key })[id] || null, addEventListener: (t, f) => { on[t] = f } }
  const location = { hash: '#venue' }
  new Function('document', 'navigator', 'location', 'addEventListener', 'Element', fs.readFileSync(new URL('./stocks-web/integrators.js', import.meta.url), 'utf8'))(doc, {}, location, (t, f) => { on[t] = f }, Element)
  check('script: the section named in the address is open on arrival', venue.open && !key.open)
  venue.open = false; location.hash = '#key'; on.hashchange()
  check('script: a change of the hash opens that section', key.open && !venue.open)
  on.click({ target: new Element('#venue') })
  check('script: a second press on the same link opens it again', venue.open)
}

console.log('the page, pure')
{
  const html = integratorsPage({ version: '0', assets: ASSETS, freePerMinute: FREE_PER_MINUTE, pass: PASS, signing: true, easNetwork: 'base-sepolia' })
  const words = text(html)
  check('it says plainly that reselling is welcome, at any price', words.includes('Reselling is welcome. Charge your users whatever you like.'))
  check('who it is for: wallets, agent frameworks, MCP hubs, bots, API resellers', ['wallets', 'agent frameworks', 'MCP hubs', 'bots', 'API resellers'].every((w) => words.includes(w)))
  check('the key: its rate is the partner keys\' default, its own bucket', words.includes(`${DEFAULT_UNITS_PER_MINUTE} units a minute`) && /counted for the key alone/.test(words) && words.includes(`${DEFAULT_WEBHOOKS_MAX} signed webhooks`))
  check('...asked for by mail with name, URL and calls a minute; no sign-up form', html.includes('href="mailto:hello@proofofstock.com') && /your name, a URL, and the calls a minute you expect/.test(words) && !/<form\b|type="email"/.test(html))
  check('the pass it replaces is the x402 configuration\'s', words.includes(`${PASS.priceUsd} USDC for ${PASS.passMinutes} minutes at ${PASS.passRate} units a minute`))
  check('rule 1: attribution, the verdict\'s time (checked_at) and a link', /Attribution\./.test(words) && words.includes('checked_at') && html.includes('href="https://proofofstock.com"'))
  check('rule 2: freshness is RESALE_FRESH_S, and never past valid_until (ANSWER_TTL_S)', words.includes(`older than ${RESALE_FRESH_S} seconds`) && words.includes(`at most ${ANSWER_TTL_S} seconds`) && words.includes('valid_until'))
  check('rule 3: the signed receipt passed through unchanged, with the verify tools and docs linked', /byte for byte/.test(words) && words.includes('scripts/verdict-check.mjs') && words.includes('scripts/receipt-check.mjs') &&
    ['docs/how-to/keep-a-signed-verdict.md', 'docs/how-to/keep-a-receipt.md', 'docs/reference/signed-verdicts.md'].every((h) => html.includes(`href="${h}"`)))
  check('...and honest about the key: test stage today, receipts on a testnet, named from the signer\'s network', /test-stage key/.test(words) && /attested with EAS on Base Sepolia, a testnet\./.test(words))
  check('...and about what proves what: only signed_verdict (or EAS) proves origin, against a trusted key; a plain receipt only the list hash', /Only signed_verdict \(and, on a receipt, its EAS attestation\) proves the answer came from us, and only against a signing key the agent at the end already trusts/.test(words) && /A plain receipt proves less: which issuer list the verdict was decided against, by that list's hash/.test(words))
  check('rule 2: an answer marked no-store is never cached; follow our Cache-Control', /An answer we mark no-store \([^)]*\) is never cached at all: follow our Cache-Control/.test(words))
  check('the header row is honest about what a form can catch, and that such a value is dropped, not refused; never a username', words.includes(`${OBO_NOT_COUNTED}: the call is served as usual, and the answer carries X-POS-On-Behalf-Of-Status: ${OBO_IGNORED}`) && /ignored_personal_looking \. We cannot detect a username, so never send one/.test(words) && OBO_NOT_COUNTED === 'Obvious wallets (EVM, Bitcoin, Solana), hashes and phones are not counted, nor UUIDs and digits-only ids')
  check('the heading asks the question in plain words; never your own name (Rule 1 is attribution)', /<h1>Is this token the real stock\? <em>Ask before you list it or buy it<\/em><\/h1>/.test(html) && !/under your own name/i.test(words))
  // The Terms and the page, in the same words (owner, 22.12: "Anyone, under the rules").
  {
    const flat = (s) => s.replace(/\s+/g, ' ')
    const legal = fs.readFileSync(new URL('../docs/legal.md', import.meta.url), 'utf8')
    const use = flat((legal.split('\n## Use of our data\n')[1] || '').split('\n## ')[0]), lic = flat((legal.split('\n## Data licensing\n')[1] || '').split('\n## ')[0])
    const allowed = (use.split('**Allowed:**')[1] || '').split('**Not allowed:**')[0], banned = (use.split('**Not allowed:**')[1] || '')
    check('the page says what the Terms allow: anyone, the three rules, a key recommended not required, mirroring forbidden', Object.values(RESALE_TERMS).every((w) => words.includes(w)) && html.includes('href="terms#use-of-our-data"'))
    check('...and the Terms\' Allowed list says the same, linking the page', Object.values(RESALE_TERMS).filter((w) => w !== RESALE_TERMS.mirror && w !== RESALE_TERMS.lists).every((w) => allowed.includes(w)) && allowed.includes('(https://proofofstock.com/integrators)') && /Reselling our answers, or serving them onward free/.test(allowed))
    check('...and their Not allowed list keeps bulk mirroring, never resale itself', banned.includes(RESALE_TERMS.mirror) && !/Reselling/.test(banned) && /Bulk mirroring/.test(banned))
    // The look-alike list (owner, 22.12): your own wallet, app or agent may load it; a public copy of the file is mirroring.
    check('the look-alike list: own use allowed, a public copy is bulk mirroring, in the same words on the page and in the Terms', banned.includes(`The look-alike list (\`/denylist.json\`) too: ${RESALE_TERMS.lists}.`) && words.includes(`The look-alike list too: ${RESALE_TERMS.lists}.`) && /Loading the token list or the look-alike list into a wallet, app or agent/.test(allowed))
    check('...and Data licensing too: resale under the rules, a key not required', [RESALE_TERMS.who, RESALE_TERMS.rules, RESALE_TERMS.key].every((w) => lic.includes(w)))
    // No surface bans redistribution outright (the resale the Terms allow): wherever it is named, it is bulk.
    const SURFACES = ['README.md', ...(function walk (d) { return fs.readdirSync(new URL(`../${d}`, import.meta.url), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : (e.name.endsWith('.md') ? [`${d}/${e.name}`] : [])) })('docs'),
      ...fs.readdirSync(new URL('./', import.meta.url)).filter((n) => n.endsWith('.mjs') && !n.endsWith('.test.mjs')).map((n) => `apps/${n}`)]
    const unbulked = SURFACES.flatMap((f) => redistributionWithoutBulk(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).map((s) => `${f}: ${s.slice(0, 90)}`))
    check('no doc, README or app source names redistribution without "bulk" beside it', SURFACES.length > 20 && unbulked.length === 0, unbulked.join(' | '))
    check('...with no "partner key = written permission" variant anywhere', !/partner key[^.]*(is|counts as|as) (our )?written permission/i.test(legal) && !/partner key[^.]*written permission/i.test(words))
  }
  // The header documented with the code's bounds.
  {
    const api = fs.readFileSync(new URL('../docs/reference/http-api.md', import.meta.url), 'utf8').replace(/\s+/g, ' ')
    const sec = api.split('**`X-POS-On-Behalf-Of`**')[1]?.slice(0, 1800) || ''
    check('the HTTP reference documents X-POS-On-Behalf-Of: its bounds, the 400 before the charge, never stored, no username', sec.includes(`${OBO_MIN_CHARS} to ${OBO_MAX_CHARS} letters, digits`) && /with `400`, before the key is charged/.test(sec) && /never stored or logged/.test(sec) && /We cannot detect a username, so never send one/.test(sec) && sec.includes(OBO_NOT_COUNTED) && sec.includes(`X-POS-On-Behalf-Of-Status: ${OBO_IGNORED}`) && /served as usual, not counted/.test(sec))
    const doc = openApiOf({ origin: 'https://x.test', priceUsd: PASS.priceUsd, passMinutes: PASS.passMinutes, passRate: PASS.passRate, freeRate: FREE_PER_MINUTE, version: '0' })
    const oa = doc.components?.parameters?.OnBehalfOf
    const ops = Object.entries(doc.paths).flatMap(([route, o]) => Object.values(o).map((op) => [route, (op.parameters || []).filter((x) => x.$ref === ON_BEHALF_REF).length]))
    check('...referenced once by every limited operation in /openapi.json, and not by the pass purchase', ops.length >= 7 && ops.every(([route, n]) => n === (route === ON_BEHALF_NOT_ON ? 0 : 1)) && ON_BEHALF_REF === '#/components/parameters/OnBehalfOf', JSON.stringify(ops))
    check('...and /openapi.json: a header parameter whose pattern is the code\'s', oa?.name === 'X-POS-On-Behalf-Of' && oa.in === 'header' && oa.required === false && oa.schema.pattern === `^[A-Za-z0-9_-]{${OBO_MIN_CHARS},${OBO_MAX_CHARS}}$` && oa.description.includes('anything else is a 400 before the key is charged') && oa.description.includes(`${OBO_NOT_COUNTED}: such a call is served as usual, and the answer carries X-POS-On-Behalf-Of-Status: ${OBO_IGNORED}`) && oboCheck('z'.repeat(OBO_MAX_CHARS)).ok && new RegExp(oa.schema.pattern).test('z'.repeat(OBO_MAX_CHARS)) && !new RegExp(oa.schema.pattern).test('z'.repeat(OBO_MAX_CHARS + 1)))
  }
  {
    const off = text(integratorsPage({ version: '0', assets: ASSETS, freePerMinute: FREE_PER_MINUTE, pass: null, signing: false, easNetwork: null }))
    check('signing off: it says so (signing_off), never "test-stage"; passes off: no pass figure', /signing_off/.test(off) && !/test-stage/.test(off) && !/Base Sepolia/.test(off) && off.includes('Passes are not sold on this server') && !off.includes(String(PASS.passRate)))
  }
  {
    // FREE_PER_MINUTE is also RESALE_FRESH_S (60), so the number check above cannot tell a typed-in free minute from the
    // handed one. Handed a figure no constant has, the page must say it and nothing else as the free minute.
    const odd = text(integratorsPage({ version: '0', assets: ASSETS, freePerMinute: 137, pass: PASS, signing: true, easNetwork: 'base-sepolia' }))
    check('the free minute on the page is the one handed in, never a figure of its own', odd.includes('free minute of 137 units') && !odd.includes(`free minute of ${FREE_PER_MINUTE} units`), (odd.match(/.{30}free minute of.{30}/) || [''])[0])
    const web = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
    const route = (/if \(sub === INTEGRATORS_PATH\) \{[\s\S]*?\n    \}\n/.exec(web) || [''])[0]
    check('...and the server hands it the limiter\'s rate as it stands (RATE.perMinute), keyed by it, never the bare constant',
      /const freeNow = RATE\.perMinute\b/.test(route) && /integratorsHtml\.rate !== freeNow/.test(route) && /freePerMinute: freeNow,/.test(route) && !route.includes('FREE_PER_MINUTE'), route.slice(0, 300))
  }
  check('the optional header: its name, bounds and retention from on-behalf-log', words.includes('X-POS-On-Behalf-Of') && words.includes(`${OBO_MIN_CHARS} to ${OBO_MAX_CHARS} characters`) && words.includes(`after ${OBO_KEEP_DAYS} days`) && /never stored or logged/.test(words))
  check('breaking the rules: the key is revoked, no legal language', /the key is revoked/.test(words) && !/indemnif|liabilit|hereby|jurisdiction|breach of contract/i.test(words))
  check('"Powered by Proof of Stock": empty, says integrators come with consent, invents no name', POWERED_BY.length === 0 && /Integrators will be listed here once they are live, and only with their consent/.test(words) && !/<ul class="ap-powered">/.test(html))
  check('no "checker" in public text', !/checker/i.test(words))
  const nums = pageNumbers(html)
  check('every number on the page is one of the code\'s constants', nums.length > 0 && nums.every((n) => ALLOWED.has(n)), JSON.stringify(nums.filter((n) => !ALLOWED.has(n))))
}

console.log('X-POS-On-Behalf-Of: the check')
{
  for (const good of ['agent-7f3a9c', 'user_ABCDEFGH', 'z'.repeat(OBO_MAX_CHARS), 'acme-agent-0042', 'ab12cd34ef', 'customerAgent2024xyz', 'Agent_Session_Alpha7', 'bc1-agent-007', 'ShortBase58Ab3Ab3Ab3']) check(`accepts ${JSON.stringify(good.slice(0, 20))}`, oboCheck(good).ok)
  const junk = [undefined, null, '', 'short', 'a'.repeat(OBO_MAX_CHARS + 1), 'Ab9_' + 'xY7-'.repeat(10) + 'zz', '0x' + 'ab'.repeat(32), 'has space x', 'semi;colon1', 'mail@example.com', 'agent-1, agent-2', 'üñíçødé-id', '../../etc/x', '<script>a</script>', 'line\nbreak1']
  for (const j of junk) { const r = oboCheck(j); check(`refuses junk ${JSON.stringify(String(j).slice(0, 20))}`, !r.ok && r.kind === 'form' && r.error === OBO_ERRORS.form) }
  // Wallet shapes, made up to the format: Bitcoin bech32 and base58 (1..., 3...), and a Solana-like base58 run.
  const personal = ['bc1q' + 'w508d6qejxtdg4y5r3zarvary0c5xw7k', 'tb1q' + 'qqqqqp399et2xygdj5xreqhjjvcmzhxw4', '1' + 'BoatSLRHtKNngkdXEeobR76b53LETtpyT', '3' + 'J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', 'Gh7Kp'.repeat(7), '0x' + 'ab'.repeat(20), '0x' + 'cd'.repeat(12), 'ab'.repeat(16), 'id-' + 'ef'.repeat(16), '0123abcd-ef45-6789-abcd-ef0123456789', '0123ABCD-EF45-6789-ABCD-EF0123456789', '15551234567', '555-123-4567', 'pos_pk_0123abcd_' + 'A'.repeat(20)]
  for (const p of personal) { const r = oboCheck(p); check(`refuses a personal-looking value ${JSON.stringify(p.slice(0, 14))}`, !r.ok && r.kind === 'personal' && r.error === OBO_ERRORS.personal) }
  check('its refusals are fixed words that never carry the value', Object.values(OBO_ERRORS).every((e) => !/mail@|0xabab|1555/.test(e)))
}

console.log('the counts: per key and day, never the value')
{
  const dir = path.join(tmp, 'unit')
  let t = Date.parse('2026-12-22T10:00:00Z')
  const logs = []
  const ob = createOnBehalfLog({ dir, now: () => t, log: (m) => logs.push(m), timers: false })
  for (const v of ['end-agent-alpha', 'end-agent-alpha', 'end-agent-bravo']) ob.record('0123abcd', v)
  ob.record('89abcdef', 'end-agent-alpha')
  check('a bad key id or a bad value is not counted', !ob.record('nothex!!', 'end-agent-alpha') && !ob.record('0123abcd', 'bad value'))
  await ob.stop()
  const file = path.join(dir, 'obo-2026-12-22.json')
  const raw = fs.readFileSync(file, 'utf8'), day = JSON.parse(raw)
  check('per key: calls and distinct end agents', day.partners['0123abcd'].requests === 3 && day.partners['0123abcd'].distinct === 2 && day.partners['89abcdef'].distinct === 1, raw)
  check('the values are not in the file, nor any hash of them', !/end-agent|alpha|bravo/.test(raw) && !/[0-9a-f]{16}/.test(raw.replace(/"(0123abcd|89abcdef)"/g, '')), raw)
  check('nor in a log line', !logs.some((l) => /end-agent/.test(l)))
  if (process.platform !== 'win32') check('the file is 0600', (fs.statSync(file).mode & 0o777) === 0o600)
  // A restart: a new salt; the day's counts are read back and added, and the day says distinct is "at most".
  const ob2 = createOnBehalfLog({ dir, now: () => t, timers: false })
  ob2.record('0123abcd', 'end-agent-alpha')
  await ob2.stop()
  const d2 = JSON.parse(fs.readFileSync(file, 'utf8'))
  check('after a restart the counts add up, and the day is marked distinct_restarted', d2.partners['0123abcd'].requests === 4 && d2.partners['0123abcd'].distinct === 3 && d2.distinct_restarted === true, JSON.stringify(d2))
  // OBO_KEEP_DAYS, then gone.
  fs.writeFileSync(path.join(dir, 'obo-2025-01-01.json'), '{}')
  t = Date.parse('2026-12-23T10:00:00Z')
  check('a day file older than the keep days is deleted, a recent one kept', ob2.prune() >= 1 && !fs.existsSync(path.join(dir, 'obo-2025-01-01.json')) && fs.existsSync(file))
  const unread = path.join(tmp, 'unread'); fs.mkdirSync(unread)
  fs.writeFileSync(path.join(unread, 'obo-2026-12-23.json'), '{cut short')
  const ob3 = createOnBehalfLog({ dir: unread, now: () => t, timers: false })
  ob3.record('0123abcd', 'end-agent-alpha'); await ob3.stop()
  check('a day file that cannot be read is never overwritten', fs.readFileSync(path.join(unread, 'obo-2026-12-23.json'), 'utf8') === '{cut short')
  {
    const capDir = path.join(tmp, 'obo-cap')
    const oc = createOnBehalfLog({ dir: capDir, now: () => t, timers: false, distinctMax: 3, distinctTotalMax: 4 })
    for (const v of ['end-agent-a1', 'end-agent-a2', 'end-agent-a3', 'end-agent-a4']) oc.record('0123abcd', v)
    for (const v of ['end-agent-b1', 'end-agent-b2', 'end-agent-b3']) oc.record('89abcdef', v)
    const capDay = oc.read({ days: 1 }).days[0].partners
    await oc.stop()
    check('a key\'s distinct set stops at its cap, and all keys\' together at the total cap; both say capped', capDay['0123abcd']?.distinct === 3 && capDay['0123abcd'].distinct_capped === true && capDay['89abcdef']?.distinct === 1 && capDay['89abcdef'].distinct_capped === true && capDay['89abcdef'].requests === 3, JSON.stringify(capDay))
  }
  check('no directory: nothing kept, nothing thrown', createOnBehalfLog({ dir: null }).record('0123abcd', 'end-agent-alpha') === false)
}

console.log('the site')
{
  const fx = (f) => JSON.parse(fs.readFileSync(new URL('../tests/fixtures/issuers/' + f, import.meta.url), 'utf8'))
  const CB = fx('coinbase-tokenized-stocks.json'), RHA = fx('robinhood-assets.json'), RHP = fx('robinhood-prices.json')
  const ok = (body) => ({ ok: true, status: 200, json: async () => structuredClone(body) })
  const fetchImpl = async (url) => {
    const u = String(url)
    if (u.startsWith(COINBASE_URL)) return ok(CB)
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok(RHP)
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok(RHA)
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const keysDir = path.join(tmp, 'keys'), oboDir = path.join(tmp, 'obo')
  const { key, record } = newKey({ name: 'Reseller', unitsPerMinute: 50 })
  // A second key with a minute of two units: what a refused header does to its minute shows in two calls.
  const small = newKey({ name: 'Small', unitsPerMinute: 2 })
  // A third, for the batch: what one MCP batch call adds to its count shows alone.
  const batcher = newKey({ name: 'Batcher', unitsPerMinute: 50 })
  writeKeysFile(keysDir, { keys: [record, small.record, batcher.record] })
  const logs = []
  const SECRET = 'end-agent-SECRET-7f3a'
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl, now: () => Date.now(), log: (m) => logs.push(String(m)),
    analytics: { enabled: false }, exam: { url: null }, signals: { keysDir, dir: null }, limits: { file: null }, onBehalf: { dir: oboDir, timers: false } })
  const { port } = await app.start(0, '127.0.0.1')
  const at = (p) => `http://127.0.0.1:${port}/stocks${p}`
  try {
    const r = await fetch(at(INTEGRATORS_PATH))
    const page = await r.text()
    check('GET /integrators is a page: 200, text/html, titled Integrators & resellers', r.status === 200 && /text\/html/.test(r.headers.get('content-type')) && page.includes('<title>Integrators &amp; resellers · Proof of Stock</title>'))
    check('...its figures are the server\'s: the free minute and the key\'s rate', text(page).includes(`free minute of ${FREE_PER_MINUTE} units`) && text(page).includes(`${DEFAULT_UNITS_PER_MINUTE} units a minute`))
    const links = [...new Set([...page.matchAll(/href="((?:docs\/|terms|privacy)[^"#]*)/g)].map((m) => m[1]))]
    const st = await Promise.all(links.map(async (h) => [h, (await fetch(new URL(h, at(INTEGRATORS_PATH)), { headers: { accept: 'text/html' } })).status]))
    check('its own links open', st.length >= 4 && st.every(([, s]) => s === 200), JSON.stringify(st))
    check('/integrators/ moves to /integrators', (await fetch(at('/integrators/'), { redirect: 'manual' })).status === 301 && SLASHLESS_PAGES.includes(INTEGRATORS_PATH))

    // Rule 2's N is what /verify itself lets a shared cache hold.
    const LISTED = CB.tokens[0].contract_address.toLowerCase()
    const v = await fetch(at(`/api/verify?chain=base&address=${LISTED}`), { headers: { 'x-real-ip': '203.0.113.9' } })
    check('RESALE_FRESH_S is the max-age /verify sends', v.status === 200 && v.headers.get('cache-control') === `public, max-age=${RESALE_FRESH_S}`, `${v.status} ${v.headers.get('cache-control')}`)
    const vb = await fetch(at(`/verify?chain=base&addresses=${LISTED},${LISTED}`), { headers: { 'x-real-ip': '203.0.113.9' } })
    check('...on a batch too', vb.status === 200 && vb.headers.get('cache-control') === `public, max-age=${RESALE_FRESH_S}`, `${vb.status} ${vb.headers.get('cache-control')}`)

    // The header, live.
    const q = at(`/api/verify?chain=base&address=${LISTED}`)
    const send = (h) => fetch(q, { headers: { 'x-real-ip': '198.51.100.7', 'x-pos-key': key, ...h } })
    const good = await send({ [OBO_HEADER]: SECRET })
    check('with a key, a good X-POS-On-Behalf-Of is served', good.status === 200)
    await send({ [OBO_HEADER]: SECRET }); await send({ [OBO_HEADER]: 'end-agent-other-01' }); await send({})
    const bad = await send({ [OBO_HEADER]: 'mail@example.com' })
    const badBody = await bad.text()
    check('with a key, junk is a 400 in fixed words that does not echo it', bad.status === 400 && JSON.parse(badBody).error === OBO_ERRORS.form && !badBody.includes('mail@'), badBody)
    // A personal-looking value is dropped, not refused: a random id of the partner's may look like one now and then.
    const dropped = []
    for (const v of ['0x' + '12'.repeat(20), '0123abcd-ef45-6789-abcd-ef0123456789', '15551234567']) { const r = await fetch(q, { headers: { 'x-real-ip': '198.51.100.7', 'x-pos-key': key, origin: 'https://example.com', [OBO_HEADER]: v } }); dropped.push({ s: r.status, h: r.headers.get(OBO_STATUS_HEADER), x: r.headers.get('access-control-expose-headers') || '', b: await r.text() }) }
    check('with a key, a wallet, a UUID or digits only is served, not refused, and the answer says it was ignored', dropped.every((d) => d.s === 200 && d.h === OBO_IGNORED && !d.b.includes('1212121212')), JSON.stringify(dropped.map(({ s, h }) => ({ s, h }))))
    check('...in a header a browser caller can read', dropped.every((d) => d.x.split(/,\s*/).includes(OBO_STATUS_HEADER)), JSON.stringify(dropped.map((d) => d.x)))
    check('...and a good id\'s answer carries no such header', good.headers.get(OBO_STATUS_HEADER) === null)
    const mcpDropped = await fetch(at('/mcp'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '198.51.100.7', 'x-pos-key': key, [OBO_HEADER]: '0x' + '56'.repeat(20) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
    check('...over MCP too', mcpDropped.status === 200 && mcpDropped.headers.get(OBO_STATUS_HEADER) === OBO_IGNORED, String(mcpDropped.status))
    // A batch over MCP passes the gate twice (its extra units); the call is counted once.
    const batch = await fetch(at('/mcp'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '198.51.100.5', 'x-pos-key': batcher.key, [OBO_HEADER]: 'end-agent-batch-01' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { chain: 'base', addresses: Array(25).fill(LISTED) } } }) })
    check('an MCP batch with extra units is served', batch.status === 200, String(batch.status))
    const mcp = await fetch(at('/mcp'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '198.51.100.7', 'x-pos-key': key, [OBO_HEADER]: 'x y' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
    const mcpBody = await mcp.text()
    check('over MCP the refusal is a JSON-RPC error', mcp.status === 400 && /"jsonrpc":"2.0"/.test(mcpBody) && mcpBody.includes('X-POS-On-Behalf-Of must be'), `${mcp.status} ${mcpBody.slice(0, 160)}`)
    // Before the charge: refused headers leave the small key's two units untouched; once spent, junk is still a 400.
    const viaSmall = (h) => fetch(q, { headers: { 'x-real-ip': '198.51.100.6', 'x-pos-key': small.key, ...h } })
    const junks = []
    for (const j of ['mail@example.com', 'x y z w', 'short', 'a;b;c;d;e;f']) junks.push((await viaSmall({ [OBO_HEADER]: j })).status)
    const s1 = (await viaSmall({ [OBO_HEADER]: 'end-agent-small-1' })).status, s2 = (await viaSmall({})).status, s3 = (await viaSmall({})).status
    check('a refused header is answered before the charge: four refusals leave a 2-unit key both its units', junks.every((s) => s === 400) && s1 === 200 && s2 === 200 && s3 === 429, JSON.stringify({ junks, s1, s2, s3 }))
    const spent = await viaSmall({ [OBO_HEADER]: 'mail@example.com' })
    check('...and a spent key sending junk gets 400 for the junk, not 429', spent.status === 400 && (await spent.json()).error === OBO_ERRORS.form)
    const nokey = await fetch(q, { headers: { 'x-real-ip': '198.51.100.8', [OBO_HEADER]: 'mail@example.com' } })
    check('without a key the header is ignored: no refusal, nothing counted', nokey.status === 200)
  } finally { await app.stop() }
  const files = fs.readdirSync(oboDir)
  const all = files.map((f) => fs.readFileSync(path.join(oboDir, f), 'utf8')).join('\n')
  const dayFile = files.find((f) => /^obo-\d{4}-\d{2}-\d{2}\.json$/.test(f))
  const day = dayFile ? JSON.parse(fs.readFileSync(path.join(oboDir, dayFile), 'utf8')) : { partners: {} }
  check('the key\'s served calls with a good header and its distinct end agents are counted; dropped values are not', day.partners[record.id]?.requests === 3 && day.partners[record.id]?.distinct === 2, JSON.stringify(day))
  check('one MCP batch is one call in the count, though it passed the gate twice', day.partners[batcher.record.id]?.requests === 1 && day.partners[batcher.record.id]?.distinct === 1, JSON.stringify(day.partners[batcher.record.id]))
  check('no raw header value is stored', !all.includes(SECRET) && !all.includes('end-agent') && !all.includes('mail@') && !all.includes('1212121212'), all)
  check('...nor logged', !logs.some((l) => l.includes(SECRET) || l.includes('mail@example.com')))
}

console.log('wired in')
{
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(tmp, 'b2'), robinhood: path.join(tmp, 'r2') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: () => {}, analytics: { enabled: false }, exam: { url: null } })
  const { port } = await app.start(0, '127.0.0.1')
  const b = `http://127.0.0.1:${port}/stocks`
  try {
    const sm = await (await fetch(b + '/sitemap.xml')).text()
    check('the sitemap lists /integrators', RELEASE_PAGES.includes(INTEGRATORS_PATH) && sm.includes('<loc>https://proofofstock.com/integrators</loc>'))
    const llms = await (await fetch(b + '/llms.txt')).text()
    const line = llms.split('\n').find((l) => l.startsWith('- [Integrators & resellers](https://proofofstock.com/integrators)')) || ''
    check('llms.txt names redistribution only as bulk, and points resellers to /integrators', redistributionWithoutBulk(llms).length === 0 && /## Use of our data[\s\S]*?bulk mirroring[\s\S]*?https:\/\/proofofstock\.com\/integrators/.test(llms), redistributionWithoutBulk(llms).join(' | '))
    check('llms.txt lists it, with the key\'s rate and the freshness rule from their constants', line.includes(`${DEFAULT_UNITS_PER_MINUTE} units a minute`) && line.includes(`older than ${RESALE_FRESH_S} seconds`), line)
    const company = FOOT_COLUMNS.find((c) => c.label === 'Company'), dev = FOOT_COLUMNS.find((c) => c.label === 'Developers')
    check('the footer\'s Company column links it, and Developers keeps its ten', company.links.some((l) => l.href === 'integrators') && !dev.links.some((l) => l.href === 'integrators') && dev.links.length === 10)
    const docs = await (await fetch(b + '/docs/', { headers: { accept: 'text/html' } })).text()
    check('the docs index links it', /href="(?:https:\/\/proofofstock\.com|\.\/\.\.)\/integrators"/.test(docs))
  } finally { await app.stop() }
}

console.log('typed')
{
  // Owner rule (docs/CONTRIBUTING.md): a new module is typed. Both carry // @ts-check and pass tsc --strict.
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  const files = ['./on-behalf-log.mjs', './stocks-integrators-page.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)))
  check('both modules opt in with // @ts-check on their first line', files.every((f) => fs.readFileSync(f, 'utf8').startsWith('// @ts-check\n')))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--strict', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--skipLibCheck', '--types', 'node', ...files], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('they pass tsc --strict', r.status === 0, (r.stdout + r.stderr).slice(0, 1600))
  }
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
