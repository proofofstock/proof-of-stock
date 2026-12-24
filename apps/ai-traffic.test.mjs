// apps/ai-traffic.test.mjs: telling AI-assistant traffic apart in our own counter (owner, 18.12). A load row may carry
// `src` (the utm_source as a label from a closed list) and, for a bot, `bot` (its crawler's label); an AI assistant's
// site as the Referer host is named when the counts are read. Labels only: never the query, never the user agent.
// Every value here is synthetic.
//
// Run: node apps/ai-traffic.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAnalytics, sourceLabel, botLabel, aiRefLabel, SOURCE_LABELS, BOT_GROUP, BOTS, SEARCH_SOURCES, SOURCE_MAX } from './stocks-analytics.mjs'
import { productOfRows } from '../scripts/stocks/analytics-report.mjs'
import { weeksOf, productBlock } from './stocks-product.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-ai-traffic-'))
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const rowsOf = (dir) => fs.readdirSync(dir).filter((f) => /^hits-.*\.jsonl$/.test(f)).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
let n = 0
const counter = () => { const dir = path.join(tmp, String(n++)); return { dir, an: createAnalytics({ dir, now: () => Date.parse('2026-12-18T10:00:00Z'), log: () => {}, timers: false, interfaces: () => ({}) }) } }

try {
  console.log('utm_source labels')
  check('chatgpt.com and its spellings are "chatgpt"',
    ['/?utm_source=chatgpt.com', '/?utm_source=ChatGPT.com', '/?utm_source=https://chatgpt.com/', '/?utm_source=chat.openai.com', '/docs/x?a=1&utm_source=openai'].every((u) => sourceLabel(u) === 'chatgpt'))
  check('the assistants on the list map to their short label',
    sourceLabel('/?utm_source=perplexity.ai') === 'perplexity' && sourceLabel('/?utm_source=perplexity') === 'perplexity' &&
    sourceLabel('/?utm_source=claude.ai') === 'claude' && sourceLabel('/?utm_source=gemini.google.com') === 'gemini' &&
    sourceLabel('/?utm_source=copilot.microsoft.com') === 'copilot' && sourceLabel('/?utm_source=grok.com') === 'grok' &&
    sourceLabel('/?utm_source=x.ai') === 'grok' && sourceLabel('/?utm_source=chat.deepseek.com') === 'deepseek' &&
    sourceLabel('/?utm_source=le+chat') === 'mistral' && sourceLabel('/?utm_source=meta.ai') === 'meta-ai' &&
    sourceLabel('/?utm_source=aistudio.google.com') === 'aistudio' && sourceLabel('/?utm_source=you.com') === 'you' &&
    sourceLabel('/?utm_source=phind') === 'phind' && sourceLabel('/?utm_source=kagi') === 'kagi' && sourceLabel('/?utm_source=www.bing.com') === 'bing' &&
    sourceLabel('/?utm_source=duckduckgo') === 'duckduckgo' && sourceLabel('/?utm_source=google') === 'google')
  check('a utm_source off the list is "other"; none, or an empty one, is null',
    sourceLabel('/?utm_source=newsletter-dec') === 'other' && sourceLabel('/?utm_source=chatgpt.com.evil.example') === 'other' &&
    sourceLabel('/') === null && sourceLabel('/?utm_medium=x') === null && sourceLabel('/?utm_source=') === null && sourceLabel('') === null)
  {
    const long = 'chatgpt.com' + '/'.repeat(200000)
    const t0 = process.hrtime.bigint()
    const got = sourceLabel('/?utm_source=' + long)
    const ms = Number(process.hrtime.bigint() - t0) / 1e6
    check(`a utm_source past ${SOURCE_MAX} characters is "other", read in linear time`, got === 'other' && ms < 200 && sourceLabel('/?utm_source=' + 'a'.repeat(SOURCE_MAX + 1)) === 'other', `${got} ${ms} ms`)
    check('trailing slashes within the cap are still cut', sourceLabel('/?utm_source=chatgpt.com///') === 'chatgpt')
  }
  check('URLSearchParams are read the same way', sourceLabel(new URLSearchParams('utm_source=claude.ai')) === 'claude')
  check('every label a utm_source can become is on SOURCE_LABELS', ['chatgpt', 'perplexity', 'claude', 'other'].every((l) => SOURCE_LABELS.includes(l)) && SEARCH_SOURCES.has('google') && !SEARCH_SOURCES.has('chatgpt'))

  console.log('crawler labels')
  const UA = {
    gptbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
    'chatgpt-user': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
    'oai-searchbot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
    claudebot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    'claude-user': 'Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
    'claude-searchbot': 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)',
    perplexitybot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    'perplexity-user': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
    googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    bingbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0 Safari/537.36',
    applebot: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
    bytespider: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
    ccbot: 'CCBot/2.0 (https://commoncrawl.org/faq/)',
    amazonbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot) Chrome/119.0 Safari/537.36',
    'meta-externalagent': 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
    duckassistbot: 'DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)',
    yandexbot: 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
    baiduspider: 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
  }
  const wrong = Object.entries(UA).filter(([label, ua]) => botLabel(ua) !== label).map(([l, ua]) => `${l}→${botLabel(ua)}`)
  check('each vendor\'s documented user agent maps to its label', !wrong.length, wrong.join(', '))
  check('a longer token is tried before one it contains: Applebot-Extended is not Applebot',
    botLabel('Mozilla/5.0 (compatible; Applebot-Extended/0.1)') === 'applebot-extended' && botLabel(UA.applebot) === 'applebot')
  check('the token a crawler names itself by wins over one it names after: TelegramBot (like TwitterBot) is telegrambot',
    botLabel('TelegramBot (like TwitterBot)') === 'telegrambot' && botLabel('Twitterbot/1.0') === 'twitterbot')
  check('a bot off the list is "other"', botLabel('SomeCrawler/1.0 (+https://crawler.example)') === 'other' && botLabel('') === 'other')
  check('a label inside a word is not a match', botLabel('NotGPTBotReally/1.0') === 'other')
  check('every label has a group, AI crawlers are "ai"', BOT_GROUP.gptbot === 'ai' && BOT_GROUP.claudebot === 'ai' && BOT_GROUP.googlebot === 'search' && BOT_GROUP.other === 'other' && BOTS.every((b) => BOT_GROUP[b.label]))

  console.log('AI hosts as Referer')
  check('an assistant\'s site is named with the same label', aiRefLabel('chatgpt.com') === 'chatgpt' && aiRefLabel('www.perplexity.ai') === 'perplexity' && aiRefLabel('claude.ai') === 'claude' && aiRefLabel('gemini.google.com') === 'gemini' && aiRefLabel('copilot.microsoft.com') === 'copilot')
  check('any other host is not an assistant', aiRefLabel('google.com') === null && aiRefLabel('chatgpt.com.evil.example') === null && aiRefLabel('x.com') === null && aiRefLabel(null) === null)

  console.log('what reaches the file')
  {
    const { dir, an } = counter()
    an.load('203.0.113.5', { 'user-agent': CHROME }, '/', '/?utm_source=chatgpt.com&utm_medium=referral&ref=secret-campaign-77')
    an.load('203.0.113.6', { 'user-agent': CHROME }, '/', '/?utm_source=my-private-newsletter-x91&q=0xabc')
    an.load('203.0.113.7', { 'user-agent': CHROME }, '/', '/')
    const rows = rowsOf(dir), text = fs.readFileSync(path.join(dir, 'hits-2026-12-18.jsonl'), 'utf8')
    check('a listed utm_source is written as its label', rows[0].src === 'chatgpt')
    check('a utm_source outside the list never reaches the file, only "other"', rows[1].src === 'other' && !text.includes('my-private-newsletter') && !text.includes('x91'))
    check('the rest of the query never reaches the file', !text.includes('secret-campaign') && !text.includes('referral') && !text.includes('0xabc') && !text.includes('utm_') && !text.includes('?'))
    check('no utm_source is null', rows[2].src === null)
    check('a browser load carries no bot field', !('bot' in rows[0]))
  }
  {
    const { dir, an } = counter()
    const RAW = 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot) unique-fingerprint-4711'
    const ODD = 'WeirdCrawler-XYZ/9.9 (bot; private-build-8842)'
    an.load('198.51.100.1', { 'user-agent': RAW }, '/')
    an.load('198.51.100.2', { 'user-agent': ODD }, '/')
    an.load('198.51.100.3', { 'user-agent': 'acme-agent/1.0' }, '/')
    const rows = rowsOf(dir), text = fs.readFileSync(path.join(dir, 'hits-2026-12-18.jsonl'), 'utf8')
    check('a known crawler is written as its label', rows[0].ua_class === 'bot' && rows[0].bot === 'gptbot')
    check('an unknown bot is written as "other"', rows[1].ua_class === 'bot' && rows[1].bot === 'other')
    // The short marker is looked for outside `visitor`: that field is a random salted hash, and a hex digest holds any
    // four digits now and then (CI, 22.12), so the whole line would fail by chance with no user agent in it. The long
    // markers cannot come by chance and are looked for everywhere, the hash included.
    const bare = rows.map(({ visitor, ...rest }) => JSON.stringify(rest)).join('\n')
    check('the raw user agent never reaches the file', !text.includes('unique-fingerprint') && !text.includes('WeirdCrawler') && !bare.includes('8842') && !text.includes('openai.com') && !text.includes('Mozilla'))
    check('a tool (not a bot) carries no bot field', rows[2].ua_class === 'tool' && !('bot' in rows[2]))
  }
  {
    // Through load() itself, not botLabel alone: only a requester classed as a bot gets the field.
    const { dir, an } = counter()
    an.load('198.51.100.9', { 'user-agent': CHROME }, '/', '/?utm_source=chatgpt.com')
    an.load('198.51.100.10', { 'user-agent': 'acme-agent/2.0' }, '/')
    an.load('198.51.100.11', { 'user-agent': 'Mozilla/5.0 (compatible; ClaudeBot/1.0)' }, '/')
    const rows = rowsOf(dir)
    check('load(): a browser and a tool never carry a bot field; a bot does', rows[0].ua_class === 'browser' && !('bot' in rows[0]) && rows[1].ua_class === 'tool' && !('bot' in rows[1]) && rows[2].ua_class === 'bot' && rows[2].bot === 'claudebot', JSON.stringify(rows.map((r) => [r.ua_class, r.bot])))
    check('no new per-visitor field: a load row holds exactly the known keys',
      rows.every((r) => Object.keys(r).every((k) => ['kind', 'at', 'visitor', 'ua_class', 'country', 'page', 'ref_host', 'src', 'bot'].includes(k))), JSON.stringify(Object.keys(rows[0])))
  }
  {
    const { dir, an } = counter()
    an.load('192.0.2.9', { 'user-agent': CHROME, referer: 'https://chatgpt.com/c/123?x=1' }, '/', '/')
    const r = rowsOf(dir)[0]
    check('an assistant\'s site as Referer is kept as its host only, as before', r.ref_host === 'chatgpt.com' && r.src === null && !JSON.stringify(r).includes('/c/123'))
  }
  {
    // The site passes req.url (path and query) to the counter at every page load.
    const src = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
    const calls = (src.match(/analytics\.load\(clientIp\(req\), req\.headers, [^\n]*?\)(?=[;\s]|$)/gm) || [])
    check('every page load in the site hands the counter its req.url', calls.length >= 10 && calls.every((c) => /, req\.url\)$/.test(c)), calls.filter((c) => !/, req\.url\)$/.test(c)).join(' | '))
  }

  console.log('the counts')
  const R = (o) => ({ kind: 'load', ua_class: 'browser', page: '/', ref_host: null, src: null, ...o })
  const day = productOfRows([
    R({ visitor: 'a', src: 'chatgpt' }), R({ visitor: 'a', src: 'chatgpt' }), // one visitor twice: once
    R({ visitor: 'b', ref_host: 'chatgpt.com' }), // a Referer counts the same way
    R({ visitor: 'c', src: 'chatgpt', ref_host: 'chatgpt.com' }), // both: once
    R({ visitor: 'd', src: 'other', ref_host: 'perplexity.ai' }), // an off-list utm_source gives way to the assistant's site
    R({ visitor: 'e', src: 'other' }), R({ visitor: 'f', src: 'google' }),
    R({ visitor: 'g', src: 'made-up-label' }), // not a label: never trusted
    R({ visitor: 'h', ua_class: 'bot', bot: 'gptbot' }), R({ visitor: 'h', ua_class: 'bot', bot: 'gptbot' }), R({ visitor: 'i', ua_class: 'bot', bot: 'googlebot' }),
    R({ visitor: 'j', ua_class: 'bot', bot: 'made-up-bot' }),
    R({ visitor: 'k', ua_class: 'bot', bot: 'gptbot', src: 'chatgpt' }), // a crawler on a tagged link: no referral
    R({ visitor: 'l', ua_class: 'tool', src: 'claude' }), // nor a program
  ])
  const m = (a) => Object.fromEntries(a)
  check('referrals: distinct visitors per label, utm_source or the assistant\'s site, once per visit',
    JSON.stringify(m(day.referrals)) === JSON.stringify(m([['chatgpt', 3], ['perplexity', 1], ['other', 1], ['google', 1]])) && !day.referrals.some(([k]) => k === 'made-up-label'), JSON.stringify(day.referrals))
  check('bots: page loads per crawler label; a label off the list is not counted',
    m(day.bots).gptbot === 3 && m(day.bots).googlebot === 1 && !day.bots.some(([k]) => k === 'made-up-bot'), JSON.stringify(day.bots))

  check('a crawler or a program on a tagged link is no referral: people only', !day.referrals.some(([k]) => k === 'claude') && m(day.referrals).chatgpt === 3)
  const before = productOfRows([{ kind: 'load', ua_class: 'browser', visitor: 'a', page: '/', ref_host: 'chatgpt.com' }, { kind: 'load', ua_class: 'bot', visitor: 'b', page: '/' }])
  check('a day whose load rows predate the labels has no referrals or bots: null, not empty', before.referrals === null && before.bots === null)
  const TODAY = '2026-12-18'
  const dayList = []
  for (let i = 55; i >= 0; i--) dayList.push({ day: new Date(Date.parse(TODAY + 'T00:00:00Z') - i * 864e5).toISOString().slice(0, 10), product: null })
  const set = (d, p) => { dayList.find((x) => x.day === d).product = { apps: [], verdicts: {}, embeds: [], ...p } }
  set('2026-12-01', productOfRows([{ kind: 'load', ua_class: 'browser', visitor: 'a', page: '/' }])) // a day before the labels, read as it is
  set('2026-12-16', { referrals: [['chatgpt', 3], ['google', 2], ['other', 1]], bots: [['gptbot', 5], ['googlebot', 4]] })
  set('2026-12-17', { referrals: [['claude', 1]], bots: [['claudebot', 2]] }) // yesterday: the newest week ends with it
  const weeks = weeksOf(dayList, { today: TODAY })
  const cur = weeks[weeks.length - 1], old = weeks[weeks.length - 3]
  check('AI referrals: assistants only, search engines and "other" left out', cur.ai_visits === 4 && cur.top_referrals.some(([k]) => k === 'google'), JSON.stringify(cur))
  check('AI crawlers: the "ai" group only, every bot counted apart', cur.ai_bot_loads === 7 && cur.bot_loads === 11)
  check('a week whose days predate the labels shows no number, not zero', old.days_with_data === 1 && old.ai_visits === null && old.ai_bot_loads === null)
  // /stats places the AI card on the Product tab (owner's spec, 23.12): its two tiles over the two lists, one card.
  const html = productBlock({ weeks, payers: null }).aiCard
  check('the AI card has an AI referrals tile and an AI crawlers tile, each with its eight-week line',
    html.includes('<span class="sx-kl">AI referrals <span class="sx-kt">· week</span></span><b class="sx-kn">4</b>') && html.includes('<span class="sx-kl">AI crawlers <span class="sx-kt">· week</span></span><b class="sx-kn">7</b>') &&
    html.includes('aria-label="AI referrals by week, eight weeks"') && html.includes('aria-label="Page loads by AI crawlers by week, eight weeks"'))
  check('the lists name labels and counts only', html.includes('google (search)') && html.includes('other (utm_source off the list)') && html.includes('gptbot · ai') && html.includes('googlebot · search'))
  const unlabelled = productBlock({ weeks: weeks.slice(0, -2), payers: null })
  check('...and weeks with no labels draw no AI card, and say why', unlabelled.aiCard === '' && unlabelled.missing.some(([w, why]) => w === 'AI assistants, per week' && /not counted before 18\.12/.test(why)))

  console.log('what we say')
  const legal = fs.readFileSync(new URL('../docs/legal.md', import.meta.url), 'utf8')
  const sec = legal.slice(legal.indexOf('## What we count'), legal.indexOf('\n## ', legal.indexOf('## What we count') + 5))
  check('docs/legal.md "What we count" says utm_source is kept as a label from a fixed list, never the rest of the query',
    /utm_source/.test(sec) && /fixed list/.test(sec) && /never any other part of the address after the `\?`/.test(sec))
  check('...and that a crawler is kept by its published name, never its full browser string',
    /GPTBot/.test(sec) && /never its full browser string/i.test(sec))
  const head = fs.readFileSync(new URL('./stocks-analytics.mjs', import.meta.url), 'utf8').split('\nimport ')[0]
  check('the counter\'s header comment names src and bot and what is never kept', /`src`/.test(head) && /`bot`/.test(head) && /never the rest of the query/.test(head) && /never the user agent/.test(head))
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
