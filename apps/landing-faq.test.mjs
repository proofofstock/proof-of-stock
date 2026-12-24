// apps/landing-faq.test.mjs: the questions on the landing: what a visitor reads and what search engines read
// (FAQPage JSON-LD) are the same questions and answers, and the answers keep to what the code does.
//
// Run: node apps/landing-faq.test.mjs
import fs from 'node:fs'
import { SECURITY_HEADERS } from './stocks-web.mjs'
import { installLinks } from './mcp-install-links.mjs'
import { toolsFor } from './stocks-mcp-http.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const html = fs.readFileSync(new URL('./stocks-web/index.html', import.meta.url), 'utf8')
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

const section = (html.match(/<section class="faq sec"[\s\S]*?<\/section>/) || [''])[0]
// An answer is plain text, so the page and the JSON-LD say the same words; its one link, where it has one, is a line of
// its own under it (since 23.12).
const shown = [...section.matchAll(/<details class="qa">\s*<summary>([^<]*)<\/summary>\s*<p>([^<]*)<\/p>(?:\s*<p class="qa-link"><a class="inline-link" href="[a-z]+">[^<]+<\/a><\/p>)?\s*<\/details>/g)].map((m) => [unesc(m[1]), unesc(m[2])])
// The questions the landing answered until 23.12 live on the methodology page, under their own heading.
const methodology = fs.readFileSync(new URL('../docs/explanation/methodology.md', import.meta.url), 'utf8')
const oldQs = ((methodology.match(/\n## Questions the home page used to answer\n([\s\S]*?)(?=\n## )/) || [])[1] || '').replace(/\s+/g, ' ')
const ldText = (section.match(/<script type="application\/ld\+json" id="faq-ld">([^<]*)<\/script>/) || [])[1]
let ld = null
try { ld = JSON.parse(ldText) } catch (_) { /* checked below */ }

console.log('the questions')
check('no "official site" question (more issuers to come)', !shown.some(([q]) => /official/i.test(q)))
// Owner, 23.12 (hero C): exactly three, in this order; the rest went to the methodology page, linked under them.
check('three questions, the owner\'s, in order, each with an answer', JSON.stringify(shown.map(([q]) => q)) === JSON.stringify(['Is it safe to buy what you verify?', 'Is it safe to connect my agent?', 'Is it paid?']) && shown.every(([, a]) => a.length > 40), shown.map(([q]) => q).join(' | '))
check('...the connect answer links Security and the paid one Pricing, each under its answer', /<summary>Is it safe to connect my agent\?<\/summary>\s*<p>[^<]*<\/p>\s*<p class="qa-link"><a class="inline-link" href="security">/.test(section) && /<summary>Is it paid\?<\/summary>\s*<p>[^<]*<\/p>\s*<p class="qa-link"><a class="inline-link" href="pricing">/.test(section))
check('...and the questions it no longer asks are a link away, on a page that holds them', /<p class="faq-more">[^\n]*<a class="inline-link" href="docs\/explanation\/methodology\.md#questions-the-home-page-used-to-answer">/.test(section) && ['A token is not on the list. Is it fake?', 'Where does the data come from?', 'How old can an answer be, and what if a source is down?', 'Has anyone audited it? Why trust it?', 'Can I check an answer myself, months later?'].every((q) => oldQs.includes('**' + q + '**')))
check('the section has a heading and is reachable as #faq', /id="faq"/.test(section) && /aria-labelledby="faq-title"/.test(section) && /<h2 id="faq-title">/.test(section))
check('it sits after the agents section and before the footer', html.indexOf('class="agents sec"') < html.indexOf('class="faq sec"') && html.indexOf('class="faq sec"') < html.indexOf('<footer class="site-foot foot sec">'))

console.log('what search engines read')
check('the FAQPage JSON-LD parses', ld && ld['@type'] === 'FAQPage' && Array.isArray(ld.mainEntity))
check('...with the same questions and answers, in the same order', ld && ld.mainEntity.length === shown.length && ld.mainEntity.every((e, i) => e['@type'] === 'Question' && e.name === shown[i][0] && e.acceptedAnswer?.text === shown[i][1]))
check('...and no raw < inside the script (it cannot end the block early)', ldText != null && !ldText.includes('<'))
check('a data block, not a script: the CSP needs no change', /script-src 'self'/.test(SECURITY_HEADERS['content-security-policy']) && !/<script(?![^>]*application\/ld\+json)[^>]*>[^<]+<\/script>/.test(section))

console.log('the answers keep to the code')
const all = shown.map(([q, a]) => q + ' ' + a).join(' ')
check('independence is said, and no answer frames the site around one issuer', /Proof of Stock is independent/.test(all) && !/Coinbase|Robinhood/.test(all))
check('read-only, no sign-in, no transaction for a caller', /never touches your wallet: no sign-in/.test(all) && /signs or sends a transaction/.test(all))
// The keys we do have are said here, in the answer about safety, and not only in a document nobody opens: once they
// exist, "no key" or "one key" would be a false claim, and the whole product is that we do not make those (spec H4).
check('...and both keys we hold are disclosed where the question is asked', /two keys/.test(all) && /value zero/.test(all) && /cannot change who is paid or how much/.test(all))
check('the cadences and the stale mark: lists 5 min, prices 15, stale past 30, no verdict past 15 min', /every 5 minutes/.test(oldQs) && /recorded every 15/.test(oldQs) && /past 30 minutes it is marked stale/.test(oldQs) && /more than 15 minutes/.test(oldQs) && /never "not listed"/.test(oldQs))
check('listed is not a price verdict, and the first question says so', /safe to buy what you verify\?$/.test((shown[0] || [''])[0]) && /says nothing about the price/.test((shown[0] || ['', ''])[1]))
check('an impostor is a distinctive copy, not a shared ticker', /distinctive symbol/.test(oldQs) && /shares a ticker/.test(oldQs))
check('not advice', /not investment advice/i.test(all))
check('no other contact than hello@', (all.match(/[\w.+-]+@[\w.-]+/g) || []).length === 0 && (section.match(/[\w.+-]+@[\w.-]+\.\w+/g) || []).every((e) => e === 'hello@proofofstock.com'))

console.log('the footer: the project\'s own profiles')
{
  const foot = (html.match(/<footer class="site-foot foot sec">[\s\S]*?<\/footer>/) || [''])[0]
  const { FOOT_COLUMNS } = await import('./stocks-nav.mjs')
  const mails = FOOT_COLUMNS.flatMap((c) => c.links).filter((l) => /^mailto:/.test(l.href))
  const links = [...foot.matchAll(/<a class="foot-ic" href="([^"]+)"([^>]*)>/g)].map((m) => [m[1], m[2]])
  // 11.11 the owner kept the email out of the footer (spam); 09.12 the owner asked for one Contact link in its Company
  // column, to hello@, the one public address; the same day an Email icon beside the profiles, to the same address.
  check('X, Telegram, the bot, then Email, in that order; the only mail goes to hello@: the Email icon and the Contact link in the columns', JSON.stringify(links.map(([h]) => h)) === JSON.stringify(['https://x.com/proofofstock', 'https://t.me/proofofstockchannel', 'https://t.me/ProofofStockBot', 'mailto:hello@proofofstock.com']) && [...foot.matchAll(/mailto:[^"]*/g)].every((m) => m[0] === 'mailto:hello@proofofstock.com') && /<a class="foot-ic" href="mailto:hello@proofofstock.com" aria-label="Email"/.test(foot) && mails.length === 1 && mails[0].label === 'Contact' && mails[0].href === 'mailto:hello@proofofstock.com')
  // Where somebody looking for how to report a hole looks first: the footer, beside Legal (24.11).
  // Since 09.12 both are in the columns every page shows: security.txt under Trust, Terms under Company; since 20.12 the
  // security policy (/security, SECURITY.md as a page) beside Terms and Privacy.
  const col = (label) => (FOOT_COLUMNS.find((c) => c.label === label) || { links: [] }).links
  check('the footer links the security contact, security.txt, and the Terms, in its columns', col('Trust').some((l) => l.label === 'security.txt' && l.href === '.well-known/security.txt') && col('Company').some((l) => l.label === 'Terms' && l.href === 'terms'))
  check('each has a label a screen reader says, and its icon is hidden from it', links.every(([, at]) => /aria-label="[^"]+"/.test(at)) && (foot.match(/class="i i-(x|tg|bot|mail)" aria-hidden="true"/g) || []).length === 4)
  check('the outside ones open apart and pass no opener or referrer', links.filter(([h]) => h.startsWith('https:')).every(([, at]) => /target="_blank"/.test(at) && /rel="me noopener noreferrer"/.test(at)))
  const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')
  const iconSrc = (k) => decodeURIComponent((css.match(new RegExp('\\.i-' + k + ' \\{ --i: url\\("data:image/svg\\+xml,([^"]+)"\\)')) || [])[1] || '')
  check('the icons are drawn here in the site\'s style: inline masks on the 16-unit grid, no image file, no third party', ['x', 'tg', 'bot', 'mail'].every((k) => /viewBox='0 0 16 16'/.test(iconSrc(k)) && /stroke-linecap='round'/.test(iconSrc(k))))
  const { PROFILES } = await import('./stocks-seo.mjs')
  check('the organisation names the same profiles as sameAs', JSON.stringify(PROFILES) === JSON.stringify(['https://x.com/proofofstock', 'https://t.me/proofofstockchannel']))
  // The bot is a tool, not a profile of the organisation: it is in the footer, never in sameAs or the docs' profiles.
  check('the bot is the footer\'s, not a profile: not in sameAs', !PROFILES.some((u) => /ProofofStockBot/i.test(u)))
}

console.log('switching chains does not repeat a question')
{
  const js = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')
  const re = new RegExp((js.match(/const LOOKUP = \/(.+)\/\n/) || [])[1] || '$^')
  check('lookups (find, passport, verify) are kept a minute, the live views are not', ['api/find?q=NVDA', 'api/passport?chain=base&address=0x1', 'api/verify?chain=base'].every((p) => re.test(p)) && ['api/status', 'api/overview', 'api/history/cases?limit=8', 'api/impostors?limit=10'].every((p) => !re.test(p)) && /KEEP_MS = 60e3/.test(js))
  check('...a failure is never kept, and every caller gets its own copy', /p\.catch\(\(\) => kept\.delete\(path\)\)/.test(js) && (js.match(/structuredClone\(b\)/g) || []).length === 2)
}

console.log('examples and captions say what they are')
{
  // Outside review, 21.11: a price with no stock ("$188.42") and two squares captioned "Seal" and "Record now" read as
  // unexplained. The example names its token; each mosaic says which seal it is.
  // 09.12: a fixed "$188.42" beside the live answer's real price read as a contradiction. The static line names its token
  // and holds no figure; the server writes the current price and its age in (apps/stocks-price-example.mjs).
  // 23.12 (hero C): the step cards and their price example left the page with "How it works"; no slot for it is left.
  check('the price example left with the step cards: no slot for it, and no server code fills one', !html.includes('nav-ex') && !fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8').includes('nav-ex'))
  // 16.12 (home cuts): the seal's demo left the page; one line says what is sealed and links to how to check a seal.
  // 23.12: trust in one line, linking Security and Docs; checking a seal yourself is on how it works, linked from the terminal.
  check('...and the seal is one line that says what is sealed, links Security and Docs, and how to check a seal is a page away', /<p class="seal-line" id="seal">[^\n]*sealed in Bitcoin\. <a class="inline-link" href="security">Security<\/a> · <a class="inline-link" href="docs\/">Docs<\/a><\/p>/.test(html) && !html.includes('seal-card') && /\[Verify an anchor\]\(\.\.\/how-to\/verify-an-anchor\.md\)/.test(fs.readFileSync(new URL('../docs/explanation/how-it-works.md', import.meta.url), 'utf8')))
}

console.log('no Bankr line in the connect list')
{
  // The Bankr catalog submission is closed (owner, 08.12: they will not take it), so the site no longer names or links it.
  const agents = (html.match(/<section class="agents sec"[\s\S]*?<\/section>/) || [''])[0]
  check('the agents section names no Bankr skill and links no Bankr submission', !/Bankr/.test(agents) && !agents.includes('BankrBot/skills'))
}

console.log('the wall of findings')
{
  const board = (html.match(/<section class="board sec"[\s\S]*?<\/section>/) || [''])[0]
  check('it sits after connecting an agent and before the trust questions, reachable as #findings', html.indexOf('class="agents sec"') > 0 && html.indexOf('class="agents sec"') < html.indexOf('class="board sec"') && html.indexOf('class="board sec"') < html.indexOf('class="faq sec"') && /id="findings"/.test(board) && /aria-labelledby="board-title"/.test(board))
  check('...says what it is and is not', /A claim with evidence, not a verdict:/.test(board))
  check('...links nowhere outside the site: it must not advertise a fake', !/href="https?:/.test(board))
  const js = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')
  const fn = (js.match(/async function findingsBoard \(\) \{[\s\S]*?\n {2}\}\n/) || [''])[0]
  // A reader that runs no script (a search engine, an agent, a judge's crawler) takes a hidden sentence as a claim: on
  // 21.11 it read "No new look-alikes" in the page while the board showed 24 rows. The page says nothing about the
  // count; the script writes the empty state, and only when the 7-day window came back empty.
  check('...the empty state is written by the script, only for an empty window, never by the page', !/No new look-alikes|nothing flagged|no look-alikes/i.test(board) && /empty\.textContent = ev\.length \? '' : 'No new look-alikes flagged in the last 7 days\.'/.test(fn))
  check('...fills its rows as text only, from the 7-day case window, and shows our misses', fn && !/innerHTML|insertAdjacentHTML/.test(fn) && /api\/history\/cases\?limit=\d+/.test(fn) && /later listed by the issuer: we were early or wrong/.test(js))
  // Most look-alikes copy the listed company's NAME, not its ticker, so a row that shows only symbols reads as
  // arbitrary: "CHIPSTER copies NVDA" is true because that contract calls itself NVIDIA. Owner asked, 13.11.
  check('...and each row says what the token calls itself and what it matched on', /board-name/.test(fn) && /board-why/.test(fn) && /by name/.test(fn) && /by ticker/.test(fn), fn.slice(0, 60))
}

console.log('the terminal script')
{
  {
    // 12.11: a quote lost in an edit left app.js unparseable and the whole terminal dead, with every suite green.
    const { Script } = await import('node:vm')
    let err = null
    try { new Script(fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8'), { filename: 'app.js' }) } catch (e) { err = e }
    check('app.js parses', !err, err && err.message)
  }
  const js = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')
  {
    // The hidden commands. A joke swallowing a real question is the one thing that would really hurt, and a list of
    // patterns cannot prove it will not: the search matches a ticker by its first two characters and a company name
    // by the first three of a word, so "sl" is the start of SLB and "wen" is Wendy's. The guarantee is structural
    // instead, and that is what is locked here: egg() is reachable from exactly one place, the branch of lookup()
    // where the issuers matched nothing. (Review finding, 13.11; the first version ran them before the lookup.)
    const eggs = (js.match(/\/\*\*\n {3}\* One of the hidden commands[\s\S]*?\n {2}\}\n/) || [''])[0]
    // Comments talk about egg() too, so the call sites are counted in the code alone.
    const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    const calls = [...code.matchAll(/\begg\(/g)].length
    check('the hidden commands are called from one place only', calls === 1, String(calls) + ' calls')
    const run = (code.match(/function run \([\s\S]*?\n {2}\}\n/) || [''])[0]
    check('...and never from run(), which is where a real question is still on its way', !/\begg\(/.test(run) && /lookup\(input, typed\)/.test(run))
    const look = (code.match(/async function lookup \([\s\S]*?\n {2}\}\n/) || [''])[0]
    check('...only where the issuers matched nothing, and counted as a command rather than a search', /if \(!r\.matches\.length && egg\(q, out\)\)/.test(look) && look.indexOf('egg(q, out)') < look.indexOf("act('search'"))
    check('the hidden commands answer from the page alone: nothing fetched, nothing navigated, nothing timed', eggs.length > 800 && !/\bapi\(|fetch\(|location|window\.open|set(Timeout|Interval)|innerHTML|insertAdjacentHTML|eval\(|new Function/.test(eggs), String(eggs.length))
    const wanted = ['sudo', '\\^rm', 'whoami', 'chmod', "'sl'", 'vim', 'cowsay', 'fortune', 'hodl', "'42'", 'towel', 'xyzzy', 'npm']
    check('...and each one the owner picked is there', wanted.every((w) => new RegExp(w).test(eggs)), wanted.filter((w) => !new RegExp(w).test(eggs)).join())
    const says = [...(js.match(/const COW_SAYS = \[[\s\S]*?\n {2}\]/) || [''])[0].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1])
    const max = Number((js.match(/const COW_MAX = (\d+)/) || [0, 0])[1])
    check('the cow is given only lines that fit it whole, never a sentence it would cut', says.length >= 6 && max > 0 && says.every((s) => s.length <= max), says.filter((s) => s.length > max).join(' | '))
    check('help admits they exist without naming them', /not on this list/.test(js) && !/xyzzy|cowsay/.test((js.match(/function help \([\s\S]*?\n {2}\}\n/) || [''])[0]))
  }
  // 12.11: a second "function board" (the wall of findings) silently replaced the one behind the "now" command, and
  // the "biggest gaps now" button did nothing. A name declared twice is a bug, always.
  const names = [...js.matchAll(/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)].map((m) => m[1])
  const twice = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))]
  check('no function is declared twice in app.js', twice.length === 0, twice.join(', '))
  const bar = (html.match(/<footer class="statusbar">[\s\S]*?<\/footer>/) || [''])[0]
  check('every key in the status bar is a button that does something: history, help, clear', /<button type="button" class="key" data-hist[^>]*><kbd>/.test(bar) && /<button type="button" class="key" data-run="help"><kbd>help<\/kbd>/.test(bar) && /<button type="button" class="key" data-win="clear"><kbd>clear<\/kbd>/.test(bar) && !/<span class="key">/.test(bar))
  check('...and the history key has its handler', /querySelectorAll\('\[data-hist\]'\)/.test(js))
}

console.log('the public exam on the landing')
{
  const js = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')
  const { EXAM_CHIP_HTML, EXAM_REPORTS_URL } = await import('./stocks-exam.mjs')
  const bar = (html.match(/<footer class="statusbar">[\s\S]*?<\/footer>/) || [''])[0]
  check('the exam is not in the terminal status bar: that line carries the state of the data, nothing else', !/exam/i.test(bar))
  // Since 09.12 Status is in the footer's Trust column, which the server writes into the landing (apps/stocks-nav.mjs).
  // Since 23.12 the landing's footer is one row of links (apps/stocks-landing-foot.mjs); Status keeps the chip after it.
  const { landingFootRow } = await import('./stocks-landing-foot.mjs')
  check('...it sits with the proof links instead, right after Status', /id="foot-status"[\s\S]{0,80}<!--exam-->/.test(landingFootRow({ root: './' })) && html.includes('<!--site-foot-row-->'))
  check('...the chip links to the reports on GitHub, opens apart, and is hidden until filled', EXAM_REPORTS_URL === 'https://github.com/proofofstock/proof-of-stock/tree/exam' && EXAM_CHIP_HTML.startsWith(`<a id="exam-chip" class="sf-link exam" href="${EXAM_REPORTS_URL}" target="_blank" rel="noopener noreferrer" hidden>`))
  // The same one class as Status's row, and nothing else: no pill or chip class beside it.
  check('...a plain row like Status (owner, 12.12): the live dot, the name, then the count, small and muted', (EXAM_CHIP_HTML.match(/^<a id="exam-chip" class="([^"]*)"/) || [])[1] === 'sf-link exam' && /<span class="foot-dot" aria-hidden="true"><\/span><span class="exam-k">Exam<\/span> <span class="exam-n">· <span class="exam-s"><\/span><\/span><\/a>$/.test(EXAM_CHIP_HTML) && /\.exam \.exam-n \{[^}]*font-size: var\(--fs-xs\)/.test(fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')) && !/\.exam[^{]*\{[^}]*(border|var\(--mono\)|border-radius)/.test(fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')))
  const fns = ['examChip', 'examView'].map((n) => (js.match(new RegExp(`async function ${n} \\([^)]*\\) \\{[\\s\\S]*?\\n {2}\\}\\n`)) || [''])[0])
  check('...both read only our own api/exam, never GitHub from the browser (connect-src self)',fns.every((f) => /api\('api\/exam'\)/.test(f)) && !/githubusercontent|fetch\(['"`]https?:/.test(js) && /connect-src 'self'/.test(SECURITY_HEADERS['content-security-policy']))
  check('...and put everything in as text: no innerHTML anywhere in them', fns.every((f) => f && !/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(f)))
  // The chip run on a stub element: green and "· N held" for a clean run whose only gaps are held listings, amber otherwise.
  const chipOf = async (e) => {
    const cls = new Set(), s = { textContent: '' }
    const el = { hidden: true, title: '', querySelector: () => s, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) }, removeAttribute () {} }
    const run = new Function('$', 'api', 'fresh', 'shortDay', `return (${fns[0].trim()})`)(() => el, async () => e, () => true, (d) => d)
    await run()
    return { text: s.textContent, miss: cls.has('miss') }
  }
  const ex = (o) => ({ day: '2026-12-16', age_s: 60, total: 841, passed: 830, failures_total: 0, metrics: { refused: 11 }, held: 11, unasked: 0, clean: true, ...o })
  const green = await chipOf(ex()), amber = await chipOf(ex({ clean: false, held: 0 })), full = await chipOf(ex({ passed: 841, held: 0, clean: undefined, metrics: { refused: 0 } }))
  check('...the chip is green and says "· 11 held" when the only gaps are held new listings; amber when the run is not clean; plain when all passed', !green.miss && green.text === '830/841 \u00b7 11 held' && amber.miss && amber.text === '830/841' && !full.miss && full.text === '841/841', JSON.stringify({ green, amber, full }))
  check('...the chip stays hidden without a report from the last 36 hours', /EXAM_MAX_AGE_S = 36 \* 3600/.test(js) && /if \(!fresh\(e\)\) \{ el\.hidden = true; return \}/.test(fns[0]))
  check('...the command is in help, prints the metrics, the set hash and how to rerun it', /\['exam', '[^']+'\]/.test(js) && /if \(cmd === 'exam'\) return examView\(input\)/.test(js) && /set SHA-256/.test(fns[1]) && /rerun it yourself: /.test(fns[1]) && /false "listed"/.test(fns[1]))
  // The audit question left the landing on 23.12; its answer is on the methodology page with the others.
  const exq = [null, (oldQs.match(/\*\*Has anyone audited it\? Why trust it\?\*\* ([^*]*)/) || [])[1]]
  check('...and the old FAQ says how the answers are checked: the daily public exam and its branch, under the audit question, which says no audit has been published', exq && /public exam/.test(exq[1]) && /exam branch/.test(exq[1]) && /rerun/.test(exq[1]) && /^No independent audit has been published, and we do not claim one./.test(exq[1]))
  const sec = fs.readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8')
  const reward = sec.slice(sec.indexOf('## Reward'), sec.indexOf('## Threat model'))
  check('...and says, as SECURITY.md does, that money rewards are paused from 8 December 2026, while reports are still answered and credited', exq && /From 8 December 2026 money rewards for reports are paused/.test(exq[1]) && !/\d+ USD/.test(exq[1]) && /From 8 December 2026 money rewards are paused/.test(reward) && /Reports received before 8 December 2026 are paid under the table in force when they arrived\./.test(reward) && !/\d+ USD/.test(reward))
}

console.log('the passport fits a phone')
{
  const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')
  // Owner, 12.11: on a phone the passport ran past the right edge; a value like "$167.63 Coinbase NAV, updated ..."
  // could not wrap. In the phone layout every value may wrap and no value is wider than its row.
  const phone = (css.match(/@media \(max-width: 700px\) \{\n {2}body \{[\s\S]*?\n\}/) || [''])[0]
  check('on a phone a passport value wraps instead of pushing the card off the screen', /\.field \.v, \.field \.v small \{ white-space: normal; overflow-wrap: anywhere; \}/.test(phone) && /\.field \.v \{ margin-left: auto; min-width: 0; max-width: 100%; \}/.test(phone))
}

console.log('a jump to a section stops below the sticky bar')
{
  const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')
  // Owner, 12.11: "Ask it from your agent" landed under the sticky ticker. Since 22.11 the sticky thing at the top is
  // the site bar with the tabs, and the ticker sits under the terminal and scrolls with the page. The page keeps a scroll
  // padding taller than the bar, and the terminal's own margin adds to it rather than doubling it.
  const bar = Number((css.match(/^\.site-bar \{[^}]*height: (\d+)px/m) || [])[1])
  check('the site bar is sticky and the ticker no longer is', /^\.site-bar \{[^}]*position: sticky; top: 0;/m.test(css) && !/^\.tape \{[^}]*position: sticky/m.test(css))
  // Scoped to the landing (the page with the ticker): the docs and history pages load the same sheet and keep their own offsets.
  const pad = Number((css.match(/^html:has\(\.tape\) \{ scroll-padding-top: (\d+)px; \}/m) || [])[1])
  const termMargin = Number((css.match(/\.term \{[^}]*scroll-margin-top: (\d+)px/) || [])[1])
  check('the scroll padding clears the sticky site bar with room to spare', bar > 0 && pad >= bar + 12, `bar ${bar}, padding ${pad}`)
  check('...and the terminal lands 20px under the bar (padding plus its margin, 80px)', pad + termMargin === 80, `${pad} + ${termMargin}`)
}

console.log('the guard has a mark, and it is a door')
{
  // Owner, 16.11: the package needed a face and a way in. The shield carries our own emblem, and it sits where the
  // install line is, so the picture and the thing it stands for are in the same row.
  const svg = fs.readFileSync(new URL('./stocks-web/shield.svg', import.meta.url), 'utf8')
  // A reference to #something inside this file is how a shape is reused and a clip is named. A reference to anything
  // else is a fetch, and this file must make none: it is served under a policy that allows no outside image, and a
  // badge that quietly loads something from elsewhere is the exact thing we tell people to watch for.
  const refs = [...svg.matchAll(/(?:xlink:)?href\s*=\s*"([^"]*)"/g)].map((m) => m[1])
    .concat([...svg.matchAll(/url\(\s*['"]?([^'")]*)/g)].map((m) => m[1]))
  const outside = refs.filter((r) => !r.startsWith('#'))
  check('the shield is one file, drawn here, with nothing fetched from anywhere', /<svg[\s\S]*<\/svg>/.test(svg) && !/<image[\s>]/.test(svg) && outside.length === 0, outside.join())
  // The badge is lit, so it needs shades: a light rim, a deep one, a gloss, a shadow. What it must never do is
  // bring in a colour that is not ours. Every colour here is either our blue (blue the strongest channel) or a
  // neutral (white for light, near-black for shadow), and nothing else.
  const colours = [...new Set(svg.match(/#[0-9A-Fa-f]{6}/g) || [])]
  const foreign = colours.filter((c) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
    const neutral = Math.max(r, g, b) - Math.min(r, g, b) <= 12
    return !neutral && !(b > r && b >= g)
  })
  check('...in our blue and neutrals, with no colour of its own invented', colours.length > 0 && foreign.length === 0, foreign.join())
  check('...and it says what it is to a screen reader', /role="img"/.test(svg) && /aria-label="Proof of Stock guard"/.test(svg) && /<title>/.test(svg))
  const head = (html.match(/<div class="code-head">(?:(?!<\/div>)[\s\S])*guard-head[\s\S]*?<\/div>/) || [''])[0]
  check('it stands beside the line that installs the package', /guard-shield/.test(head) && /npm, for your own code/.test(head))
  check('...and the whole thing is a link to what the package does', /<a class="guard-head" href="docs\/how-to\/check-before-listing\.md">/.test(head) && fs.existsSync(new URL('../docs/how-to/check-before-listing.md', import.meta.url)))
  // A picture that repeats the words beside it is noise to a screen reader: the link already says them.
  check('...with the picture itself hidden from a screen reader, because the link already speaks', /class="guard-shield"[^>]*alt=""[^>]*aria-hidden="true"/.test(head), head.slice(0, 80))
  const web = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  check('and the site serves it', /'\/shield\.svg': \['shield\.svg', 'image\/svg\+xml'\]/.test(web))
}

console.log('what kind of service this is, said once')
{
  // Owner, 16.11: it cannot be sold as decentralised, and the honest sentence is stronger than the fashionable one.
  // Since 23.12 the page says it in one line that opens the trust section; the whole sentence is in llms.txt and the README.
  const seal = (html.match(/<p class="seal-line" id="seal">([^\n]*)<\/p>/) || [])[1] || ''
  check('the page says it is centralised, and why that is the reason for the proofs', /^We are a centralized service, so every answer carries its proof:/.test(seal))
  check('...where a reader meets it: opening the trust section, after the look-alikes', html.indexOf('class="board sec"') < html.indexOf('class="faq sec"') && /<h2 id="faq-title">[^<]+<\/h2>\n {4}<p class="seal-line" id="seal">/.test(html))
  const web = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  const forAgents = (web.match(/head\.push\('## How to check us'[\s\S]*?\n\s*'',/) || [''])[0]
  check('the whole sentence heads the section an agent reads, and says what the chain is for', forAgents.includes('centralized service') && forAgents.includes('cannot rewrite yesterday'), forAgents.slice(0, 60))
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  check('...and the repository says it too, where it says what this is', /centralized service/.test(readme) && /cannot rewrite yesterday/.test(readme))
}

console.log('one question, one frame')
{
  // Owner, 16.11: in a long feed an answer ran into the next question and a passport read as more of the same wall of
  // text. Each answered question is a rectangle now. Two things keep it from becoming a form: the greeting, which
  // answers nothing, has no frame, and the passport inside drops its own box rather than sitting in a second one.
  const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')
  const framed = (css.match(/^\.block:has\(> \.echo\) \{([^}]*)\}/m) || [])[1] || ''
  check('a block that answers a question is a thin rectangle', /border: 1px solid var\(--line\)/.test(framed) && /border-radius: 12px/.test(framed), framed.trim().slice(0, 60))
  check('...with the question itself as its head, cut off from the answer by a hairline', /^\.block > \.echo \{[^}]*border-bottom: 1px solid var\(--line\)/m.test(css) && /^\.block > \.echo \{[^}]*padding:/m.test(css))
  // Not one rule: every rule in the sheet that reaches a plain .block, phone overrides included. One of them giving
  // the greeting a border of any kind is what this has to catch (outside review, 16.11).
  const plainBlock = [...css.matchAll(/(^|\})\s*([^{}@]*?\.block(?![\w:.-])[^{}]*?)\{([^}]*)\}/g)]
    .filter((m) => !/:has|\.echo/.test(m[2])).map((m) => m[3])
  check('...and the greeting, which answers nothing, keeps none: the frame is tied to the echo, not to the block', plainBlock.length > 0 && !plainBlock.some((d) => /(^|[;\s])border(-\w+)*\s*:/.test(d)), plainBlock.join(' | ').slice(0, 80))
  const inner = (css.match(/^\.block:has\(> \.echo\) \.card \{([^}]*)\}/m) || [])[1] || ''
  check('the passport inside drops its own box rather than being a frame in a frame', /border-top: 0/.test(inner) && /border-right: 0/.test(inner) && /border-bottom: 0/.test(inner) && /border-radius: 0/.test(inner))
  // The verdict's colour has to survive that: it is the one thing in the card a reader takes at a glance. It travels
  // as a variable now, so the spine keeps it whether the card is a box or a panel against the frame's edge. This reads
  // the sheet, not a rendered page: that the three shapes look right was checked in a browser, by a person.
  check('...but keeps the spine, in the colour of the verdict, in both shapes', ['ok', 'bad', 'warn'].every((k) => new RegExp(`\\.card\\.is-${k} \\{ --spine: var\\(--${k}\\); \\}`).test(css)) && /\.card\.is-ok, \.card\.is-bad, \.card\.is-warn \{ border-left: 3px solid var\(--spine/.test(css) && /border-left: 3px solid var\(--spine, var\(--line\)\)/.test(inner))
  check('and the frame itself takes a hint of the verdict, quieter than the spine', ['ok', 'bad', 'warn'].every((k) => new RegExp(`\\.block:has\\(\\.card\\.is-${k}\\) \\{ border-color: color-mix\\(in srgb, var\\(--${k}\\) \\d\\d%, var\\(--line\\)\\)`).test(css)))
}

console.log('what a phone does not get')
{
  // Owner, 15.11: the page reads long on a phone. The cut is a class, not a second copy of the text: .wide-only is a
  // clause the phone drops. Two things have to hold, or the cut starts telling a phone something untrue - what stays
  // must still be a whole sentence, and nothing only a phone-sized screen hides may be the sole place a fact or a
  // link lives.
  const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')
  const phone = (css.match(/@media \(max-width: 700px\) \{\n([\s\S]*?)\n\}/g) || []).join('\n')
  check('the cut lives in one rule, and only on a phone', /\.wide-only \{ display: none; \}/.test(phone) && (css.match(/\.wide-only \{/g) || []).length === 1)
  // Every element the class is on, whatever its tag: the chips wear it too, and a check that looked only at spans
  // would have said nothing about them (outside review, 15.11).
  const hidden = [...html.matchAll(/<(\w+)[^>]*class="[^"]*\bwide-only\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[2])
  const chips = [...html.matchAll(/<button type="button" class="chip( wide-only)?" data-run="([^"]+)">/g)].map((m) => [!m[1], m[2]])
  // Since 23.12 the page is short enough that the cut is the long Telegram label and the extra example chips.
  check('something is actually dropped, and no link goes with it', hidden.length >= 3 && hidden.every((t) => !/<a[\s>]/.test(t)), String(hidden.length))
  // What this can prove is punctuation, not grammar: strip the clause and whatever ended in a full stop still does,
  // with no comma or double space left hanging where it was. That a phone's shorter sentence still says something
  // true is a human reading, and it is the reason the cut is a clause and never a fact of its own.
  const paras = [...html.matchAll(/<(p|li)(?=[ >])[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[2]).filter((t) => t.includes('wide-only'))
  const plain = (t) => t.replace(/<[^>]*>/g, '').trim()
  const short = paras.map((t) => [plain(t), plain(t.replace(/<span class="[^"]*wide-only[^"]*">[\s\S]*?<\/span>/g, ''))])
  check('...and the phone is left with punctuation that closes: no comma or gap where the clause was', paras.length >= 1 && short.every(([full, cut]) => cut.length > 12 && !/[,;] *[.?]?$/.test(cut) && !/ {2}/.test(cut) && (!/[.?]$/.test(full) || /[.?]$/.test(cut))), short.filter(([full, cut]) => /[.?]$/.test(full) && !/[.?]$/.test(cut)).map(([, c]) => c).join(' | '))
  check('the hero keeps a few examples and help on a phone, not the whole row', chips.filter(([keep]) => keep).length >= 3 && chips.filter(([keep]) => keep).length <= 4 && chips.some(([keep, run]) => keep && run === 'help') && chips.some(([keep]) => !keep), chips.filter(([k]) => k).map(([, r]) => r).join())
  // The narrow branch itself, not the pair: a check that only found the counts somewhere in the file would pass with
  // a narrow greeting that dropped them (outside review, 15.11).
  const js = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')
  const narrowHello = (js.match(/const counts = st\n\s*\? \(narrow\n\s*\? (`[^`]*`)/) || [])[1] || ''
  const wideHello = (js.match(/const counts = st\n[\s\S]*?\n\s*: (`[^`]*`)\)\n/) || [])[1] || ''
  const greet = (js.match(/const lines = narrow \? \[\n([\s\S]*?)\n {4}\] : \[\n([\s\S]*?)\n {4}\]/) || [])
  check('the terminal greets a narrow screen in fewer words', /const narrow = \(window\.innerWidth \|\| 1024\) < 560/.test(js) && narrowHello.length > 0 && narrowHello.length < wideHello.length && greet[1] && greet[1].length < greet[2].length, `${narrowHello.length} vs ${wideHello.length}`)
  check('...with both chains still counted in it, and a way in still offered', /counted\(st\.base\)/.test(narrowHello) && /counted\(st\.robinhood\)/.test(narrowHello) && /help/.test(greet[1] || ''), narrowHello)
}

console.log('the prompt waits with a cursor')
{
  const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')
  const form = (html.match(/<form id="prompt"[\s\S]*?<\/form>/) || [''])[0]
  check('a cursor block sits in the input line, hidden from screen readers', /<span class="cmd-wrap"><input id="cmd"[^>]*><span class="cmd-cursor" aria-hidden="true"><\/span><\/span>/.test(form))
  check('...shown only on an empty, unfocused line, blinking, and still under reduced motion', /\.cmd-wrap:focus-within \.cmd-cursor, \.cmd-wrap input:not\(:placeholder-shown\) \+ \.cmd-cursor \{ display: none; \}/.test(css) && /\.cmd-cursor \{[^}]*animation: blink/.test(css) && /prefers-reduced-motion: reduce\) \{ \.cmd-cursor \{ animation: none; \} \}/.test(css))
}

console.log('connecting an agent: one tab per client')
{
  const agents = (html.match(/<section class="agents sec"[\s\S]*?<\/section>/) || [''])[0]
  const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')
  // Owner, 23.12 (hero C): a heading, one lead line, then the client tabs; under them at most three short points and the
  // tools folded away. The tabs are radios and labels, and CSS alone shows the chosen panel: no script, no inline style.
  const points = [...agents.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1])
  check('the section: a heading, one lead line, the tabs, then at most three short points', /<p class="sec-eye" aria-hidden="true">For agents<\/p>\s*<h2 id="mcp-title">Connect your agent<\/h2>\s*<p class="sec-lead">A public MCP server: no key, no account, read-only\.[^<]*<\/p>\s*<div class="ctabs">/.test(agents) && points.length >= 1 && points.length <= 3 && points.every((p) => p.replace(/<[^>]*>/g, '').length < 110))
  check('...the points: a proof with every verdict and up to 50 addresses a call, each with its link', /^<b>Every verdict carries its proof,?<\/b>.*href="docs\/how-to\/keep-a-receipt\.md"/.test(points[0] || '') && /^<b>Up to 50 addresses per call<\/b>.*href="docs\/reference\/tools\.md"/.test(points[1] || ''))
  const TABS = [['claude', 'Claude'], ['gpt', 'ChatGPT'], ['cursor', 'Cursor'], ['code', 'Code']]
  const radios = [...agents.matchAll(/<input class="ctab-r" type="radio" name="ctab" id="ct-([a-z]+)"( checked)?>/g)].map((m) => [m[1], !!m[2]])
  const labels = [...agents.matchAll(/<label for="ct-([a-z]+)">([^<]+)<\/label>/g)].map((m) => [m[1], m[2]])
  const panel = (k) => (agents.match(new RegExp(`<div class="ctab-p ctab-${k}">([\\s\\S]*?)\\n {6}</div>\\n`)) || [])[1] || ''
  check('four tabs, Claude, ChatGPT, Cursor and Code: one radio, one label and one panel each, Claude chosen when the page loads', JSON.stringify(radios) === JSON.stringify(TABS.map(([k], i) => [k, i === 0])) && JSON.stringify(labels) === JSON.stringify(TABS) && TABS.every(([k]) => panel(k).length > 40), JSON.stringify({ radios, labels }))
  check('...the radios come before the labels and panels, so CSS alone shows the chosen one; no script and no style in the section', agents.indexOf('class="ctab-r"') < agents.indexOf('class="ctab-list"') && agents.indexOf('class="ctab-list"') < agents.indexOf('class="ctab-p ') && !/<script|<style|\sstyle=|\son[a-z]+=/i.test(agents))
  check('...the stylesheet hides every panel and shows the one whose radio is checked, and marks its label', /\.ctab-p \{ display: none;/.test(css) && TABS.every(([k]) => css.includes(`#ct-${k}:checked ~ .ctab-${k}`) && css.includes(`#ct-${k}:checked ~ .ctab-list label[for="ct-${k}"]`)))
  check('...the radios stay reachable from the keyboard (visually hidden, never display: none) and a focused tab is outlined', /\.ctab-r \{ position: absolute; opacity: 0;/.test(css) && !/\.ctab-r \{[^}]*display: none/.test(css) && /:focus-visible ~ \.ctab-list label\[for="ct-[a-z]+"\][^{]*\{[^}]*outline: 2px solid var\(--accent-hi\)/.test(css))
  check('...each panel names the server URL once', TABS.every(([k]) => panel(k).split('__MCP_URL__').length === 2), TABS.map(([k]) => panel(k).split('__MCP_URL__').length - 1).join())
  // The names are the server's own, in its order: a rename on the server (verb_noun, #412) cannot leave the page behind.
  const tools = (agents.match(/<details class="agent-tools"(?: open)?>\s*<summary>(\d+) tools<\/summary>([\s\S]*?)<\/details>/) || [])
  const named = [...(tools[2] || '').matchAll(/<code>([a-z_]+)<\/code>/g)].map((m) => m[1])
  check('...the tool names are folded under a summary that counts them', tools.length > 0 && Number(tools[1]) === named.length && named.length >= 10, String(tools[1]) + ' vs ' + named.length)
  // Owner, 19.12: the list opens on a click, never on its own; the page loads with it folded.
  check('...and folded when the page loads: no open attribute', /<details class="agent-tools">/.test(agents) && !/<details class="agent-tools"[^>]*\bopen\b/.test(html))
  check('...and they are the names the server lists, in its order', JSON.stringify(named) === JSON.stringify(toolsFor(24).map((t) => t.name)), named.join(','))
  // The remote MCP servers list takes an entry only when the provider's own website links there (owner, 05.12.2026).
  check('the MCP section links to its Glama listing', agents.includes('href="https://glama.ai/mcp/connectors/com.proofofstock/proof-of-stock"'))
  const claude = panel('claude'), gpt = panel('gpt'), cursor = panel('cursor'), code = panel('code')
  const card = agents
  const gptSteps = (gpt.match(/<pre id="mcp-gpt" class="wrap">([\s\S]*?)<\/pre>/) || [])[1] || ''
  const gptUrl = (gptSteps.match(/<span class="url-line" id="mcp-gpt-url">([^<]*)<\/span>/) || [])[1]
  const ccUrl = (claude.match(/<pre id="mcp-cc" class="wrap">claude mcp add --transport http proofofstock <span class="url-line" id="mcp-url">([^<\s]+)<\/span><\/pre>/) || [])[1]
  const jsonUrl = (cursor.match(/"url": "([^"]+)"/) || [])[1]
  const curlUrl = (code.match(/<pre id="mcp-curl" class="wrap">curl -s (\S+) /) || [])[1]
  check('...Claude: the Claude Code command, and the path for Claude desktop and web with a button that copies the URL alone', ccUrl === '__MCP_URL__' && /Claude desktop or web: Settings → Connectors → Add custom connector, and paste the URL\. <button type="button" class="btn" data-copy="mcp-url">copy URL<\/button>/.test(claude))
  check('...every tab names the same URL', [ccUrl, gptUrl, jsonUrl, curlUrl].every((u) => u === '__MCP_URL__'), JSON.stringify([ccUrl, gptUrl, jsonUrl, curlUrl]))
  check('...ChatGPT keeps the two things a reader cannot guess: which plans have it, and where the button is, and links the tutorial', /<span>ChatGPT \(web, paid plans\)<\/span>/.test(gpt) && /href="docs\/tutorials\/connect-an-agent\.md">Step by step<\/a>/.test(gpt) && fs.existsSync(new URL('../docs/tutorials/connect-an-agent.md', import.meta.url)))
  check('...the ChatGPT block is one line, like Claude Code: the same path as the tutorial', !gptSteps.includes('\n') && /^Plugins → \+ → Add custom MCP server → .+ → No authentication → Create as a plugin$/.test(gptSteps))
  check('...its copy button copies just that URL', /<button type="button" class="btn" data-copy="mcp-gpt-url">copy URL<\/button>/.test(gpt) && (gptSteps.match(/<span/g) || []).length === 1)
  check('...Cursor: the one-click buttons, then mcp.json for every other client', cursor.indexOf('<p class="install"') >= 0 && cursor.indexOf('<p class="install"') < cursor.indexOf('id="mcp-json"'))
  check('...Code: the npm package, which the page says has no dependencies, then plain HTTP and the references', /<pre id="npm-i" class="wrap">npm install @proofofstock\/guard<\/pre>/.test(code) && /no dependencies/i.test(code) && code.indexOf('id="npm-i"') < code.indexOf('id="mcp-curl"') && /href="docs\/reference\/tools\.md">Tool reference<\/a>/.test(code) && /href="api">HTTP API reference<\/a>/.test(code))
  check('...every copy button names a block that is on the page', [...agents.matchAll(/data-copy="([^"]+)"/g)].every((m) => agents.includes(`id="${m[1]}"`)))
  const howTo = ['../README.md', '../docs/README.md', '../docs/stocks-passport-agent.md', '../docs/tutorials/connect-an-agent.md'].map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8'))
  const tut = howTo[3]
  const appJs = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')
  check('...after a click every copy button gets its own label back (copy URL stays copy URL)', /const label = copy\.textContent\n/.test(appJs) && /setTimeout\(\(\) => \{ copy\.textContent = label \}, 1600\)/.test(appJs) && !/copy\.textContent = 'copy'/.test(appJs))
  check('the client name is proofofstock in the command and the JSON, here and in every how-to; stock-passport is left only in the tutorial\'s remove line', /<pre id="mcp-cc" class="wrap">claude mcp add --transport http proofofstock /.test(agents) && /"mcpServers": \{\n {4}"proofofstock": \{\n {6}"type": "http",\n {6}"url": "[^"]+"\n {4}\}\n {2}\}/.test(agents) && ![agents, ...howTo].some((t) => t.replace('claude mcp remove stock-passport', '').includes('stock-passport')) && tut.includes('claude mcp remove stock-passport') &&howTo.every((t) => !/claude mcp add/.test(t) || /claude mcp add --transport http proofofstock https:\/\/proofofstock\.com\/mcp/.test(t)))
  // One click (08.12): the buttons are our own links and CSS, never a badge image or script from the vendor (the CSP is
  // default-src 'none'), and their hrefs are placeholders the server fills from the same URL (apps/stocks-web.test.mjs
  // decodes what it serves). The docs carry the production links, the same the module builds, so README and site agree.
  const row = (card.match(/<p class="install"[^>]*>([\s\S]*?)<\/p>/) || [])[1] || ''
  check('...the one-click row links Cursor, VS Code, LM Studio and VS Code Insiders by placeholder, with no image', JSON.stringify([...row.matchAll(/href="([^"]+)"/g)].map((m) => m[1])) === JSON.stringify(['__MCP_ADD_CURSOR__', '__MCP_ADD_VSCODE__', '__MCP_ADD_LMSTUDIO__', '__MCP_ADD_VSCODE_INSIDERS__']) && !/<img|<script|src=/.test(row) && /rel="noopener noreferrer"/.test(row), row.slice(0, 200))
  const prod = installLinks('https://proofofstock.com/mcp')
  const oneClick = `[Add to Cursor](${prod.cursor}) · [Add to VS Code](${prod.vscode}) ([Insiders](${prod.vscodeInsiders})) · [Add to LM Studio](${prod.lmstudio})`
  check('...README, docs/README and the tutorial carry the same one-click links, for https://proofofstock.com/mcp as proofofstock', [howTo[0], howTo[1], tut].every((t) => t.includes(oneClick)) && /### Cursor, VS Code or LM Studio: one click\n/.test(tut))
  check('...the production links decode to the server URL and the name, read without the module', Buffer.from(new URL(prod.cursor).searchParams.get('config'), 'base64').toString() === '{"url":"https://proofofstock.com/mcp"}' && new URL(prod.cursor).searchParams.get('name') === 'proofofstock' && decodeURIComponent(new URL(prod.vscode).searchParams.get('url')) === 'vscode:mcp/install?{"name":"proofofstock","type":"http","url":"https://proofofstock.com/mcp"}' && prod.cursorApp === prod.cursor.replace('https://cursor.com/install-mcp?', 'cursor://anysphere.cursor-deeplink/mcp/install?') && prod.lmstudioApp === prod.lmstudio.replace('https://lmstudio.ai/install-mcp?', 'lmstudio://add_mcp?'))
  // The registry line (08.12): a reader searching the registry for "proof of stock" finds nothing (its search is a
  // substring of the name), so the page, docs/README and README name the entry and link the search that finds it, with
  // the name read from server.json: the page never names a registry entry we no longer publish.
  const regName = JSON.parse(fs.readFileSync(new URL('../server.json', import.meta.url), 'utf8')).name
  const regSearch = 'https://registry.modelcontextprotocol.io/v0.1/servers?search=proofofstock'
  const regLine = (agents.match(/<p class="faint registry-line">([\s\S]*?)<\/p>/) || [])[1] || ''
  check('the connect block names the registry entry from server.json, linked to the search that finds it, and says what .xyz is', regName === 'com.proofofstock/proof-of-stock' && regLine.includes(`<a class="inline-link" href="${regSearch}"><code>${regName}</code></a>`) && /<code>xyz\.proofofstock<\/code>, our older domain, still ours/.test(regLine), regLine.slice(0, 160))
  check('...and so do docs/README and README', howTo[1].includes(`[\`${regName}\`](${regSearch})`) && /`xyz\.proofofstock`, our older domain, still ours/.test(howTo[1]) && howTo[0].includes(`<a href="${regSearch}"><code>${regName}</code></a>`))
  const tutGpt = (tut.match(/### ChatGPT \(web\)\n([\s\S]*?)\n### /) || [])[1] || ''
  check('...the tutorial gives the same ChatGPT plans and steps as the card, install and @ included, with the public URL', /\*\*Plugins\*\*/.test(tutGpt) && /\*\*Add custom MCP server\*\*/.test(tutGpt) && /`https:\/\/proofofstock\.com\/mcp`/.test(tutGpt) && /\*\*No authentication\*\*/.test(tutGpt) && /\*\*Create as a plugin\*\*/.test(tutGpt) && /Pro, Business or Enterprise\/Edu/.test(tutGpt) && /Install the plugin\. In a new chat, type `@` and pick it/.test(tutGpt))
}

// Outside review (21.11): "units" is our internal word. The FAQ says calls, in the page and in its FAQ markup alike,
// and the README puts the exam score beside its title from the live site, never as a number written into git.
console.log('plain words, and the exam beside the README title')
{
  const faq = (html.match(/<section class="faq sec"[\s\S]*?<\/section>/) || [''])[0]
  const ld = (html.match(/<script type="application\/ld\+json" id="faq-ld">([\s\S]*?)<\/script>/) || [, ''])[1]
  const said = 'Each client gets 60 calls in any 60 seconds across the API and MCP; a passport counts as 3 calls and a live quote as 10.'
  check('the FAQ says calls, not units, and the page and its FAQ markup say the same', faq.includes(said) && ld.includes(said) && !/\bunits?\b/.test(faq) && !/\bunits?\b/.test(ld))
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const head = readme.split('\n## ')[0]
  check('the README shows the public exam beside its title, read live from the site', head.includes('https://img.shields.io/endpoint?url=https%3A%2F%2Fproofofstock.com%2Fapi%2Fexam%2Fbadge.json') && head.includes('](https://github.com/proofofstock/proof-of-stock/tree/exam)'))
  check('...and writes no score into the repository', !/exam[^\n]*\b\d+\/\d+\b/i.test(head))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
