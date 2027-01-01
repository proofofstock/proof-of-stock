// apps/privacy-page.test.mjs: /privacy (apps/stocks-privacy-page.mjs, owner 18.12). The page may say only what the code
// and the host config hold, so each claim on it is tied here to its source: the log fields to the nginx log format, the
// days to logrotate, the browser claims to the CSP and the front-end scripts, the counts and the bot to their modules,
// partner keys to apps/partner-keys.mjs, errors to apps/error-report.mjs. Change a source and this turns red until the
// page says the new truth. And the page itself: 200, in the footer, the sitemap and llms.txt.
//
// Run: node apps/privacy-page.test.mjs
import fs from 'node:fs'
import { SCANS_KEEP_DAYS, TAIL_CHARS } from './wallet-scan-log.mjs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { privacyPage, LOG_DAYS, PRIVACY_CONTACT } from './stocks-privacy-page.mjs'
import { KEEP_DAYS as VISIT_KEEP_DAYS, createAnalytics } from './stocks-analytics.mjs'
import { SET_DAYS, KEEP_DAYS as BOT_KEEP_DAYS, chatHash, createUsage, USAGE_FILE } from '../scripts/stocks/tg-bot-usage.mjs'
import { newKey, createPartnerKeys, writeKeysFile, KEY_HEADER } from './partner-keys.mjs'
import { scrub, createErrorReporter } from './error-report.mjs'
import { FIRST_PARTY_PAYERS, OUR_PAYERS, TRANSFER_TOPIC } from './base-rpc.mjs'
import { createPayers } from './stocks-product.mjs'
import { buyerStatsOf } from './stocks-impostor-buyers.mjs'
import { WIDGET_FRAME_CSP } from './stocks-widget.mjs'
import { issueKey30, confirmKey30Received } from './stocks-key-sale.mjs'
import { readKeysFile } from './partner-keys.mjs'
import { DEMO_HOSTS } from './stocks-demo-page.mjs'
import { FOOT_COLUMNS, FOOT_LEGAL } from './stocks-nav.mjs'
import { SECURITY_HEADERS } from './stocks-web.mjs'
import { KEEP_DAYS as PAYMENT_KEEP_DAYS } from './payment-context.mjs'
import { IDLE_DAYS as WATCH_IDLE_DAYS, WARN_DAYS as WATCH_WARN_DAYS, SENT_KEEP_DAYS as WATCH_SENT_DAYS, STORE_FILE as WATCH_STORE } from '../scripts/stocks/wallet-watch.mjs'
import { createOnBehalfLog, OBO_KEEP_DAYS } from './on-behalf-log.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const PROD = 'https://proofofstock.com'
const page = privacyPage({ version: 'test', assets: { css: 'style.css', docsCss: 'docs.css', beacon: 'beacon.js' } })
// The words a reader sees: tags dropped, entities read back, spaces made one.
const text = page.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const sectionOf = (id) => { const m = new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`).exec(page); return m ? m[0].replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ') : '' }

// ---------------------------------------------------------------------------------------------------------------------
console.log('the web server\'s logs, against the nginx conf and logrotate')
const conf = read('../deployment/nginx/proofofstock.xyz.conf').replace(/'[^']*'|#[^\n]*/g, (m) => m[0] === '#' ? '' : m)
const rot = read('../deployment/nginx/logrotate-proofofstock').replace(/#[^\n]*/g, '')
{
  // logrotate's `daily` with `rotate N` keeps the live file and N rotated ones: N+1 days.
  const rotates = [...rot.matchAll(/\brotate\s+(\d+)/g)].map((m) => Number(m[1]))
  check(`the days the page says (${LOG_DAYS}) are logrotate's: daily, rotate ${LOG_DAYS - 1}`, /(?:^|\n)\s*daily\b/.test(rot) && !/\b(hourly|weekly|monthly|yearly)\b/.test(rot) && rotates.length === 1 && rotates[0] + 1 === LOG_DAYS, JSON.stringify(rotates))
  check('...rotated every day even when empty (ifempty, never notifempty), and no rotated file older than that (maxage)', /(?:^|\n)\s*ifempty\b/.test(rot) && !/\bnotifempty\b/.test(rot) && [...rot.matchAll(/\bmaxage\s+(\d+)/g)].map((m) => Number(m[1])).join() === String(LOG_DAYS))
  check('...and the page says them for both logs', sectionOf('logs').includes(`Both logs are this site's own and are deleted after ${LOG_DAYS} days`))
  const stanza = new Set(rot.split('{')[0].split(/\s+/).filter(Boolean))
  check('...which logrotate rotates: the access log and the error log', stanza.has('/var/log/pos/access.log') && stanza.has('/var/log/pos/error.log'))

  // The access log: each field the format writes is named on the page, and nothing else is written.
  const fmt = (/log_format\s+pos_access((?:\s*'[^']*')+)\s*;/.exec(conf) || [])[1] || ''
  const vars = [...fmt.matchAll(/\$\{?(\w+)\}?/g)].map((m) => m[1])
  const WORDS = { remote_addr: 'IP address', time_local: 'time', request_method: 'method', uri: 'path', server_protocol: 'protocol', status: 'status', body_bytes_sent: 'size' }
  const logs = sectionOf('logs')
  check('the access log\'s fields are the ones the page names, and only those', vars.length > 0 && vars.every((v) => WORDS[v]) && Object.values(WORDS).every((w) => logs.includes(w)), vars.join(','))
  check('...never the query, the Referer or the browser\'s name, as the page says', !vars.some((v) => /request$|request_uri|args|query_string|arg_|http_|cookie|request_body/.test(v)) && logs.includes('never the part of the link after ? , never the page you came from (the Referer) and never your browser\'s name'))
  const servers = (conf.match(/(?:^|[;{}\s])server\s*\{/g) || []).length
  check('...in every server block (each sets access_log pos_access, so none uses nginx\'s combined format)', servers > 0 && (conf.match(/^ {4}access_log\s+\S+\s+pos_access\s*;/gm) || []).length === servers)

  // The error log: at nginx's default level it writes the whole line, the host and the Referer; the page says so.
  const QUIET = ['crit', 'alert', 'emerg']
  const errs = [...conf.matchAll(/(?:^|[;{}\s])error_log\s+([^;]*);/g)].map((m) => m[1].trim().split(/\s+/))
  const loud = errs.some((a) => !QUIET.includes(a[1] || 'error'))
  check('where the error log is at nginx\'s default level, the page names the exception: the whole line, query, host, Referer, failures and refusals', !loud || /error log is the exception/.test(logs) && /fails at the server itself or is refused for too many requests or connections/.test(logs) && /query included, with the reader's IP address, the host it was sent to and, when the browser sent one, the Referer/.test(logs), `loud=${loud}`)
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('the service\'s own log (the host\'s journal), against every log call')
{
  // Host read, 18.12: stp-web's stdout and stderr go to journald, whose conf is all defaults (kept until rotated out by
  // size, no time limit). What the page may promise is about what we write there: no log call of ours names a
  // request's link, its headers or its body.
  const files = []
  for (const d of ['./', '../evm/core/stocks/', '../scripts/stocks/']) {
    for (const f of fs.readdirSync(new URL(d, import.meta.url))) if (f.endsWith('.mjs') && !f.includes('.test.') && !f.includes('fixture')) files.push(d + f)
  }
  const REQ = /\breq\.(url|headers|body)\b|\burl\.(search|searchParams|href)\b|\bsearchParams\b|\bheaders\[|\brawBody\b|\binput\.wallet\b|\bbody\.wallet\b|\bargs\.wallet\b|\bm\.text\b|\bm\.from\b|\busername\b/
  const hits = []
  for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '')
      const m = /\b(?:log|console\.(?:log|error|warn|info))\s*\(/.exec(code)
      if (m && REQ.test(code.slice(m.index))) hits.push(`${f}:${i + 1}`)
    })
  }
  check('no log call of ours names a request\'s link, headers or body (nor a wallet argument or a bot message)', files.length > 50 && hits.length === 0, hits.slice(0, 8).join(' '))
  check('...and the page says so, with the journal kept until rotated out by size and no day count', sectionOf('logs').includes('writes its own warnings and errors to the host\'s system journal, which keeps them until it is rotated out by size, with no fixed number of days. No log line of ours writes a request\'s link, its headers or its body.'))
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('the browser, against the CSP and the front-end scripts')
{
  const web = 'stocks-web/'
  // Every front-end file, in subfolders too; and every server module, for a cookie header.
  const walk = (rel) => fs.readdirSync(new URL(rel, import.meta.url), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(rel + e.name + '/') : /\.(js|mjs|html)$/.test(e.name) ? [[rel.slice(web.length) + e.name, read(rel + e.name)]] : [])
  const all = walk(web)
  const qr = all.find(([file]) => file === 'key-qr.js')?.[1]
  check('the order card QR is drawn locally without making requests or using storage', Boolean(qr) && !/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|Image|localStorage|sessionStorage|indexedDB)\b|\bhttps?:/.test(qr))
  const server = fs.readdirSync(new URL('./', import.meta.url)).filter((f) => f.endsWith('.mjs') && !f.includes('.test.')).map((f) => read('./' + f)).join('\n')
  check('no cookie set or read: no document.cookie (in any spelling) anywhere in the front end, no Set-Cookie in any server module', all.length > 5 && !all.some(([, s]) => /document\s*(?:\.\s*cookie|\[\s*['"`]cookie)|cookieStore/.test(s)) && !/set-cookie/i.test(server))
  // Local storage is the theme switch's alone (owner, 01.01.2027): theme.js, one key, written only on a press.
  const local = all.filter(([, s]) => /localStorage/.test(s))
  const theme = local.length === 1 && local[0][0] === 'theme.js' ? local[0][1] : ''
  check('local storage: the theme choice in theme.js under its one key, nothing else, and no IndexedDB', /var KEY = 'pos-theme'/.test(theme) && (theme.match(/setItem\(/g) || []).length === 1 && /setItem\(KEY, light \? 'light' : 'dark'\)/.test(theme) && !all.some(([, s]) => /indexedDB|openDatabase/.test(s)))
  const sess = all.filter(([, s]) => /sessionStorage/.test(s))
  // The Buy button's signed payment is the one other entry (outside review, 18.12): kept until the key is received.
  const app = sess.find(([f]) => f === 'app.js'), buy = sess.find(([f]) => f === 'buy-key.js')
  const sessKeys = app ? [...app[1].matchAll(/setItem\(\s*(['"`])([^'"`]+)\1/g)].map((m) => m[2]) : []
  check('session storage: the home page\'s intro flag in app.js (written once), and the Buy button\'s signed payment in buy-key.js, nothing else', sess.length === 2 && Boolean(app) && sessKeys.join() === 'pos-intro' && (app[1].match(/setItem\(/g) || []).length === 1 && (app[1].match(/sessionStorage/g) || []).length === 1 && Boolean(buy) && (buy[1].match(/sessionStorage\.setItem\(/g) || []).length === 1 && /sessionStorage\.setItem\(STORE, JSON\.stringify\(p\)\)/.test(buy[1]) && /var STORE = 'pos-key30-payment'/.test(buy[1]), sess.map(([f]) => f).join())
  check('...as the page says', sectionOf('browser').includes('No cookies, set or read. Local storage holds one thing, and only if you press the theme switch: which theme you chose, light or dark, so the next page keeps it. It is never sent to us. The home page keeps one flag in the tab\'s session storage so its opening animation plays once per visit. When you buy the 30-day key, the Buy button keeps the payment you signed and a random number of its own in that tab\'s session storage until the key is in your hands, so a reload cannot lose it; then it removes them. It never keeps the key.'))
  // The service worker keeps only the site's own files, never an answer.
  const sw = read(web + 'sw.js')
  const shell = (/const SHELL = \/\^\(\?:(.*)\)\$\/\s*$/m.exec(sw) || [])[1] || ''
  const alts = shell.split('|')
  check('the service worker stores only the site\'s own files (styles, scripts, fonts, icons, the offline page), never a route that answers', alts.length > 5 && alts.every((a) => /\\\.(css|js|html|webmanifest|png|svg|woff2)$/.test(a)) && /never keeps an answer/i.test(sectionOf('browser')), alts.filter((a) => !/\\\.(css|js|html|webmanifest|png|svg|woff2)$/.test(a)).join(' '))
  // Every page's CSP: scripts, connections, fonts and images from this site only (images may be data: too).
  const cspOf = (s) => Object.fromEntries(s.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map((d) => [d[0], d.slice(1)]))
  const base = cspOf(SECURITY_HEADERS['content-security-policy'])
  // A source that is not a keyword, data: or a hash is a host, bare or with a scheme.
  const SOURCE_OK = /^(?:'self'|'none'|'unsafe-inline'|'strict-dynamic'|data:|blob:|'(?:sha256|sha384|sha512)-[A-Za-z0-9+/=]+'|'nonce-[A-Za-z0-9+/=]+')$/
  globalThis.noHost = (csp) => Object.entries(csp).filter(([d]) => !['frame-ancestors', 'upgrade-insecure-requests', 'block-all-mixed-content', 'report-uri', 'report-to', 'sandbox'].includes(d)).every(([, v]) => v.every((x) => SOURCE_OK.test(x)))
  globalThis.cspOf = cspOf
  const selfOnly = (list, extra = []) => Array.isArray(list) && list.length > 0 && list.every((v) => v === "'self'" || extra.includes(v))
  check('the site\'s CSP: script, connect and font from this site only, images from it or data:', selfOnly(base['script-src']) && selfOnly(base['connect-src']) && selfOnly(base['font-src']) && selfOnly(base['img-src'], ['data:']) && base['default-src']?.join() === "'none'")
  // A page that widens it may add only frame-src 'self' (the widget page) or its own hashes: never another host.
  const overrides = [...read('./stocks-web.mjs').matchAll(/SECURITY_HEADERS\['content-security-policy'\]\s*\+\s*("[^"]*"|'[^']*')/g)].map((m) => m[1])
  check('...and no page adds another host to it', overrides.length > 0 && overrides.every((o) => noHost(cspOf(o.slice(1, -1)))), overrides.join(' '))
  // The widget's frame has a CSP of its own: no host in it either (frame-ancestors says who may frame it, not where it
  // connects).
  check('...nor the widget frame\'s own CSP', noHost(cspOf(WIDGET_FRAME_CSP)), WIDGET_FRAME_CSP)
  check('...so no ad trackers, no third-party scripts, no third-party fonts, as the page says', sectionOf('browser').includes('lets it load scripts, fonts and images only from this site. So there are no ad trackers, no third-party scripts and no third-party fonts.'))
  check('the visit counter is our own script, with no cookie and no storage', !/cookie\s*=|localStorage|sessionStorage|indexedDB/.test(read(web + 'beacon.js')) && /its own small script and no cookie/.test(sectionOf('counting')))
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('counts, the bot, keys, payments and errors, against their modules')
{
  // The counter, run: a day's pseudonym is a keyed hash (no address in the file), a new one the next day, and a file
  // older than KEEP_DAYS is deleted.
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-visits-'))
    try {
      let t = Date.parse('2026-11-10T10:00:00Z')
      fs.writeFileSync(path.join(dir, 'hits-' + new Date(t - (VISIT_KEEP_DAYS + 1) * 86400e3).toISOString().slice(0, 10) + '.jsonl'), '{}\n')
      fs.writeFileSync(path.join(dir, 'hits-' + new Date(t - (VISIT_KEEP_DAYS - 2) * 86400e3).toISOString().slice(0, 10) + '.jsonl'), '{}\n')
      const an = createAnalytics({ dir, now: () => t, log: () => {} })
      const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'
      an.load('198.51.100.7', { 'user-agent': ua }, '/')
      t += 86400e3
      an.load('198.51.100.7', { 'user-agent': ua }, '/')
      const rows = fs.readdirSync(dir).filter((f) => /^hits-2026-11-1[01]\.jsonl$/.test(f)).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
      const v = rows.map((x) => (JSON.parse(x.trim().split('\n')[0]) || {}).visitor)
      check('a visitor is a pseudonym with no address in it, new the next day', rows.length === 2 && v[0] && v[1] && v[0] !== v[1] && !rows.join('').includes('198.51.100.7') && !rows.join('').includes('Chrome/131') && /a keyed hash of the address and browser string whose key is replaced every day/.test(sectionOf('counting')))
      // The labels (#628): a utm_source on the list as its label, any other as "other", never the query; a crawler by its
      // published name, never its user agent. Run through the counter, then held against the page's words.
      t += 86400e3
      an.load('198.51.100.8', { 'user-agent': ua }, '/', '/?utm_source=chatgpt.com&ref=private-campaign-1')
      an.load('198.51.100.9', { 'user-agent': ua }, '/', '/?utm_source=private-letter-2')
      an.load('198.51.100.10', { 'user-agent': 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot) build-3' }, '/')
      const day3 = fs.readFileSync(path.join(dir, 'hits-2026-11-12.jsonl'), 'utf8')
      const r3 = day3.trim().split('\n').map((l) => JSON.parse(l))
      const counting = sectionOf('counting')
      check('a utm_source is kept as a label from a fixed list, "other" off it, never the rest of the link, as the page says',
        r3[0].src === 'chatgpt' && r3[1].src === 'other' && !/private-campaign|private-letter|ref=/.test(day3) &&
        counting.includes('such as chatgpt.com , becomes chatgpt , any value not on the list becomes other , and the rest of the link after ? is never kept'))
      check('a crawler is kept by its published name, never its full browser string, as the page says',
        r3[2].bot === 'gptbot' && !/build-3|openai\.com/.test(day3) && counting.includes('such as GPTBot or ClaudeBot , or other ; never its full browser string'))
      const left = fs.readdirSync(dir).filter((f) => f.startsWith('hits-')).length
      check(`a visit day's file is deleted after ${VISIT_KEEP_DAYS} days, as the counter deletes it`, left === 4 && sectionOf('counting').includes(`deleted after ${VISIT_KEEP_DAYS} days`), fs.readdirSync(dir).join(' '))
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }
  const bot = sectionOf('bot')
  check(`the bot keeps chat hashes ${SET_DAYS} days and daily counts ${BOT_KEEP_DAYS}, as tg-bot-usage.mjs does`, bot.includes(`The hashes are deleted after ${SET_DAYS} days, the daily counts after ${BOT_KEEP_DAYS}`))
  check('...a keyed hash of the chat\'s number, never the number', chatHash('salt-a', 12345) !== chatHash('salt-b', 12345) && !chatHash('salt-a', 12345).includes('12345') && bot.includes('a keyed hash of each chat\'s number: never the number, a name, a username or the text'))
  check('...and the bot\'s usage module writes no message text: its kinds are a fixed list', !/\.text\b/.test(read('../scripts/stocks/tg-bot-usage.mjs').replace(/\/\/[^\n]*/g, '')))
  // The usage counter, run: what lands on disk, and what is deleted when.
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-bot-'))
    try {
      let t = Date.parse('2026-01-01T12:00:00Z')
      const u = createUsage({ dir, now: () => t })
      u.record(987654321, 'ticker'); u.record(987654321, 'not a kind'); u.save()
      const file = () => fs.readFileSync(path.join(dir, USAGE_FILE), 'utf8')
      const day1 = JSON.parse(file()).days['2026-01-01']
      check('the bot\'s usage file holds counts by kind and hashes, never the chat\'s number', !file().includes('987654321') && day1.ticker === 1 && day1.other === 1 && day1.chats.length === 1)
      t += SET_DAYS * 86400e3; u.record(5, 'start'); u.save()
      const after = JSON.parse(file()).days['2026-01-01']
      check(`...a day's hashes are gone after ${SET_DAYS} days, its counts kept`, after && !after.chats && after.ticker === 1)
      t = Date.parse('2026-01-01T12:00:00Z') + BOT_KEEP_DAYS * 86400e3; u.record(6, 'start'); u.save()
      check(`...and its counts after ${BOT_KEEP_DAYS}`, !JSON.parse(file()).days['2026-01-01'])
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }
  // The bot itself: it writes one file of its own (the look-alike alerts it has sent) and logs no message.
  {
    const bot = read('../scripts/stocks/tg-bot.mjs').replace(/\/\/[^\n]*/g, '')
    const writes = bot.match(/fs\.(writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile)\b[^\n]*/g) || []
    check('the bot writes no message to disk: its one file holds the alert keys it has sent', writes.length === 1 && /stateFile, JSON\.stringify\(\{ seen: \[\.\.\.seen\]/.test(writes[0]) && /const key = `\$\{e\.address\.toLowerCase\(\)\}@\$\{e\.at\}`/.test(bot) && sectionOf('bot').includes('It writes no message to disk.'), writes.join(' | '))
  }

  // Partner keys: only the hash is stored, with the fields the page names; read from the header only.
  const made = newKey({ name: 'Partner', now: Date.parse('2026-12-18T00:00:00Z') })
  const rec = made.record
  check('a partner key\'s record holds its SHA-256, never the key, and the fields the page names', !JSON.stringify(rec).includes(made.key.split('_').slice(3).join('_')) && /^sha256:[0-9a-f]{64}$/.test(rec.hash) &&
    // opens_pass (22.12) is one of the limits a key is issued under, which the page names.
    ['id', 'hash', 'name', 'created_at', 'units_per_minute', 'webhooks_max', 'expires_at', 'revoked_at', 'source', 'opens_pass'].join() === Object.keys(rec).join(), Object.keys(rec).join())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-keys-'))
  try {
    writeKeysFile(dir, { keys: [rec] })
    // The key's clock is the record's own (a key minted at a fixed time is checked at that time, never the wall clock).
    const keys = createPartnerKeys({ dir, now: () => Date.parse('2026-12-18T00:00:00Z') + 60e3 })
    check(`...and it is read from the ${KEY_HEADER} header only: the same key in a URL is no key`, keys.fromRequest({ headers: { [KEY_HEADER]: made.key } })?.ok === true && keys.fromRequest({ headers: {}, url: `/api/signals?key=${made.key}` }) === null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  check('...as the page says', /We store only the key's SHA-256 hash, never the key, with the name and limits it was issued under and when it was made, expires or was revoked/.test(sectionOf('keys')) && sectionOf('keys').includes('X-POS-Key'))
  // A 30-day key bought here: a partner key's record, plus the payment's reference and when its receipt was confirmed.
  {
    const kd = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-key30-'))
    try {
      const ref = 'ab'.repeat(16), t0 = Date.parse('2026-12-18T00:00:00Z')
      const k30 = issueKey30({ dir: kd, ref, now: t0, payer: '0x' + '7a'.repeat(20) })
      confirmKey30Received({ dir: kd, ref, key: k30.key, now: t0 + 1000 })
      const r30 = readKeysFile(kd).keys[0]
      const extra = Object.keys(r30).filter((k) => !Object.keys(rec).includes(k))
      check('a 30-day key\'s record is a partner key\'s plus the payment ref and when its receipt was confirmed, never the key, as the page says', !JSON.stringify(r30).includes(k30.key) && extra.sort().join() === 'delivered_at,paid_ref,payer_hash,payer_salt' && !JSON.stringify(r30).includes('7a'.repeat(20)) && /A 30-day key bought here is a partner key like any other, kept as its hash only, and its record also keeps the payment(?:'|&#39;|&#x27;)s reference, when you confirmed you had the key, and the paying wallet as a salted hash\. The key works only with a signature from the wallet that paid; one active session at a time\./.test(sectionOf('keys')), extra.join())
    } finally { fs.rmSync(kd, { recursive: true, force: true }) }
  }
  // The end-agent counts (X-POS-On-Behalf-Of): per key and day, calls and distinct ids, never the id, kept as long as the
  // page says, and outside the backup.
  {
    const od = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-obo-'))
    try {
      const T = Date.parse('2026-12-22T12:00:00Z'), ID = 'end-agent-privacy-42'
      const log = createOnBehalfLog({ dir: od, now: () => T, timers: false })
      log.record('0123abcd', ID); log.record('0123abcd', ID); log.record('0123abcd', 'end-agent-other-7')
      await log.stop()
      const files = fs.readdirSync(od), body = files.map((f) => fs.readFileSync(path.join(od, f), 'utf8')).join('')
      const day = JSON.parse(body)
      check('the end-agent counts hold, per key and day, the calls and the distinct ids, never an id, as the page says', files.join() === 'obo-2026-12-22.json' && !body.includes(ID) && !body.includes('end-agent') &&
        Object.keys(day).sort().join() === 'day,distinct_restarted,partners,partners_capped' && Object.keys(day.partners['0123abcd']).sort().join() === 'distinct,distinct_capped,requests' &&
        day.partners['0123abcd'].requests === 3 && day.partners['0123abcd'].distinct === 2, body)
    } finally { fs.rmSync(od, { recursive: true, force: true }) }
    const k = sectionOf('keys')
    check(`...and the page says so: X-POS-On-Behalf-Of, counts per key and day, a salt made each day in memory only, the id never stored, ${OBO_KEEP_DAYS} days, not in the backup`,
      k.includes('X-POS-On-Behalf-Of') && /counts per key and day/.test(k) && /a salt made for each day and held in memory only, never written/.test(k) && /The id itself is never stored or logged/.test(k) && k.includes(`kept for ${OBO_KEEP_DAYS} days and are not in the backup`))
    const backup = read('../deployment/BACKUP.md')
    check('...and the backup leaves the end-agent counts and the wallet scans out, by choice', !/^\| `\/var\/lib\/stp-(on-behalf|wallet-scans)`/m.test(backup) && /`\/var\/lib\/stp-on-behalf`[^\n]*`\/var\/lib\/stp-wallet-scans`[^\n]*stay out by choice/.test(backup))
  }
  // A webhook subscription's record: the fields the page names, nothing else.
  {
    const lit = (/const s = \{ (id: 'wh_'[\s\S]*?last_test_at: 0 \})/.exec(read('./signals-webhooks.mjs')) || [])[1] || ''
    const keysOf = [...lit.replace(/\{[^{}]*\}/g, (m, i) => i === 0 ? m : '{}').matchAll(/(?:^|[,{]\s*)(\w+):/g)].map((m) => m[1])
    const SAID = { id: 1, key_id: 1, url: 1, filter: 1, secret: 1, created_at: 1, epoch: 'delivery', cursor: 'delivery', attempt: 'delivery', next_at: 'delivery', delivered: 'delivery', missed: 'delivery', last_ok_at: 'delivery', last_error: 'delivery', last_status: 'delivery', disabled_reason: 'delivery', last_test_at: 'delivery', chain: 1, tokens: 1, types: 1 }
    check('a webhook subscription keeps its URL, chain, tokens, signal types, secret and delivery state, nothing else', keysOf.length > 10 && keysOf.every((k) => SAID[k]) && sectionOf('keys').includes('keeps the URL it delivers to, the chain, tokens and signal types it asked for, its signing secret and the state of its deliveries'), keysOf.filter((k) => !SAID[k]).join(','))
  }
  // The payers on /stats, run: our own wallet is kept apart, never an outside payer.
  {
    const PAYTO = '0x' + 'd6'.repeat(20), OURS = FIRST_PARTY_PAYERS[0].wallet, THEIRS = '0x' + '31'.repeat(20)
    const HEAD = 1_000_000, HEAD_TS = Date.parse('2026-12-17T00:00:00Z') / 1000
    const topic = (a) => '0x' + a.slice(2).toLowerCase().padStart(64, '0')
    const logs = [{ bn: HEAD - 100, from: OURS }, { bn: HEAD - 200, from: THEIRS }]
    const call = async (method, params) => {
      if (method === 'eth_blockNumber') return '0x' + HEAD.toString(16)
      if (method === 'eth_getBlockByNumber') return { timestamp: '0x' + HEAD_TS.toString(16) }
      if (method === 'eth_getLogs') { const q = params[0], f = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16); return logs.filter((l) => l.bn >= f && l.bn <= to).map((l, i) => ({ blockNumber: '0x' + l.bn.toString(16), transactionHash: '0x' + String(l.bn).padStart(64, '0'), logIndex: '0x' + i.toString(16), data: '0x' + (10000n).toString(16), topics: [TRANSFER_TOPIC, topic(l.from), topic(PAYTO)] })) }
      throw new Error('unexpected ' + method)
    }
    const pay = createPayers({ call, payTo: PAYTO, ownWallets: OUR_PAYERS, labels: Object.fromEntries(FIRST_PARTY_PAYERS.map((x) => [x.wallet, x.label])), now: () => HEAD_TS * 1000, pauseMs: 0, lookbackDays: 7, log: () => {} })
    await pay.refresh()
    const snap = pay.snapshot()
    check('our own paying wallets are kept apart, labelled, and never counted as outside payers, as the page says', snap.payments.length === 1 && snap.payments[0].from === THEIRS && snap.first_party.some((x) => x.from === OURS.toLowerCase() && x.label) && sectionOf('keys').includes('our own wallets are labelled and never counted as outside payers'), JSON.stringify(snap.payments))
    check('...and the page claims no ledger it cannot show: only what the chain shows of a paid pass', !/record of passes|on disk/.test(sectionOf('keys')))
  }
  // The buyers of look-alikes: what the site serves from the collector's file carries no buyer.
  {
    const LA = '0x' + '44'.repeat(20), BUYER = '0x' + '77'.repeat(20)
    const st = buyerStatsOf({ items: { [LA]: { buyers: 1, buys: 2, usd_spent: 5, buyer: BUYER, buyers_list: [BUYER], wallets: { [BUYER]: 1 }, first_buyer: BUYER } }, totals: { buyers: 1, buyer: BUYER } })
    const out = JSON.stringify({ items: [...st.items], totals: st.totals })
    check('no buyer\'s address reaches what the site publishes of the buyers, as the page says', out.includes(LA.slice(2)) && !out.includes(BUYER.slice(2)) && sectionOf('wallets').includes('None is ever published.'))
  }

  // Errors: nothing leaves without a DSN; with one, the message is scrubbed.
  let posted = 0
  const off = createErrorReporter({ dsn: null, fetchImpl: async () => { posted++; return { ok: true } } })
  off.report('test', new Error('boom'))
  await off.idle()
  const s = scrub('failed for 0x' + 'AB'.repeat(20) + ' from 203.0.113.7 and [2606:4700::6810:84e5]:443 and fe80::1 at https://example.com/x?wallet=1 by a@b.co')
  check('Sentry only when the host is set up: no DSN, nothing sent', off.enabled === false && posted === 0)
  // With a DSN: an error carrying a request (body, query, headers, an IPv6 client) sends none of it.
  const sent = []
  const on = createErrorReporter({ dsn: 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/42', fetchImpl: async (u, o) => { sent.push(String(o && o.body)); return { ok: true, status: 200 } }, log: () => {} })
  const ADDR = '0xAbCdEf' + '0123456789'.repeat(3) + 'AbCdEf0123'
  const e = Object.assign(new Error(`upstream refused ${ADDR} from 2606:4700::6810:84e5 via https://rpc.example.org/key123?wallet=${ADDR} for a@b.co`), {
    request: { url: '/api/simulate?q=SECRETQUERY', body: 'SECRETBODY', headers: { 'x-pos-key': 'SECRETKEY', 'x-forwarded-for': '2001:db8::1' } },
    body: 'SECRETBODY', headers: { cookie: 'SECRETCOOKIE' }, ip: '2001:db8::1', config: { data: 'SECRETBODY' },
  })
  on.report('route', e, { route: `/api/passport/${ADDR}?q=SECRETQUERY` })
  await on.idle()
  const env = sent.join('\n')
  check('with a DSN, an error with a request attached sends no body, query, header, IP (v4 or v6), address, link or e-mail', on.enabled === true && sent.length === 1 && !/SECRET|2606:4700|2001:db8|rpc\.example|a@b\.co/i.test(env) && !env.toLowerCase().includes(ADDR.slice(2).toLowerCase()) && /api\/passport/.test(env), env.slice(0, 400))
  check('...and a message is scrubbed of addresses, IPs, links and e-mail addresses, as the page says', !/0x[0-9a-f]{40}|203\.0\.113\.7|2606:4700|fe80::1|example\.com|a@b\.co/i.test(s) && /every address, IP, link and e-mail address replaced by a placeholder/.test(sectionOf('others')), s)
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('wallets, and the page on the server')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const r of Object.values(roots)) fs.mkdirSync(r, { recursive: true })
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { enabled: false }, roots, fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), publicOrigin: PROD })
const { port } = await app.start(0, '127.0.0.1')
const get = (p, o = {}) => fetch(`http://127.0.0.1:${port}/stocks${p}`, o)
try {
  const r = await get('/privacy')
  const h = await r.text()
  check('/privacy answers 200, as HTML, with no cookie', r.status === 200 && /^text\/html/.test(r.headers.get('content-type')) && !r.headers.get('set-cookie') && h.includes('What we keep'))
  check('...under the site\'s own CSP', r.headers.get('content-security-policy') === SECURITY_HEADERS['content-security-policy'])
  check('...with its canonical address', h.includes(`${PROD}/privacy`))
  const W = '0x' + '5a'.repeat(20)
  // Every route that takes a wallet: with it in the URL, alone or beside one in the body, the answer is a 400.
  const post = (p, body) => get(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const tries = [
    ['GET /api/simulate', () => get(`/api/simulate?chain=base&token=NVDA&amount_usd=10&wallet=${W}`)],
    ['POST /api/simulate', () => post(`/api/simulate?wallet=${W}`, { chain: 'base', token: 'NVDA', amount_usd: 10, wallet: W })],
    ['GET /api/check_before_buy', () => get(`/api/check_before_buy?chain=base&token=NVDA&amount_usd=10&wallet=${W}`)],
    ['POST /api/check_before_buy', () => post(`/api/check_before_buy?wallet=${W}`, { chain: 'base', token: 'NVDA', amount_usd: 10, wallet: W })],
    ['POST /api/scan', () => post(`/api/scan?wallet=${W}`, { wallet: W, chain: 'base' })],
    ['POST /api/scan_wallet', () => post(`/api/scan_wallet?wallet=${W}`, { wallet: W, chain: 'base' })],
    ['GET /api/scan_wallet', () => get(`/api/scan_wallet?wallet=${W}`)],
  ]
  const answers = []
  for (const [name, f] of tries) { const x = await f(); const t = await x.text(); answers.push([name, x.status, /\bURL\b/.test(t)]) }
  // Refused for the URL itself (a 400 that says so, or a 405 for a method the route never takes), never for something else.
  check('a wallet is never read from a link: every route that takes one refuses it in the URL, saying so', answers.every(([, st, says]) => (st === 400 && says) || st === 405) && answers.filter(([, st]) => st === 400).length >= 6, answers.map((a) => a.join(' ')).join(', '))
  // The routes that read a wallet are exactly these, and MCP reads its arguments from the body: no other module reads a
  // wallet from a query.
  const readers = fs.readdirSync(new URL('./', import.meta.url)).filter((f) => f.endsWith('.mjs') && !f.includes('.test.')).filter((f) => /searchParams\.get\(\s*['"]wallet['"]\s*\)|query\.wallet\b|\bq\.wallet\b/.test(read('./' + f)))
  check('...and no module reads a wallet from a query string', readers.length === 0, readers.join(' '))
  check('...as the page says', sectionOf('wallets').includes('A wallet address is never read from a link. The routes that take one (the wallet scan, the simulated buy and the pre-buy check) read it only from the request body, which neither web server log writes, and refuse a wallet in a URL.'))
  // The scan's counts (owner, 21.12, apps/wallet-scan-log.mjs) keep the last four characters of a scanned address: every
  // place that says a scanned wallet is not kept says the FULL address, Legal says what is kept, and /scan itself adds
  // nothing about it (the owner asked not to advertise it).
  const unq = (x) => x.replace(/&#39;|&#x27;/g, "'")
  const legal = read('../docs/legal.md').replace(/\n/g, ' ')
  check('Legal says once what the scan keeps: the last four characters, day, source and chain, 360 days; never the full address', TAIL_CHARS === 4 && SCANS_KEEP_DAYS === 360 && legal.includes('we keep the last four characters of a scanned address, its day, source and chain, for 360 days to count use') && legal.includes('The full address is never stored.'))
  check('...and the page: the full address used for that one answer, never kept', unq(sectionOf('wallets')).includes('The full address is used for that one answer and then dropped: never kept and never published.'))
  // What each payment keeps (apps/payment-context.mjs, owner 22.12): the page and Legal name the same retention, the
  // module's own constant, and both say the transaction names the paying wallet (review of #708).
  const paySec = unq(sectionOf('keys'))
  check('the page and Legal say the same retention for a payment\'s record, the module\'s own', paySec.includes(`For each payment we keep, for ${PAYMENT_KEEP_DAYS} days:`) && legal.includes(`we keep a short record of what it was for, for ${PAYMENT_KEEP_DAYS} days, and then delete it`), String(PAYMENT_KEEP_DAYS))
  check('...and both say the transaction names the paying wallet and where the record goes', paySec.includes('The transaction names the paying wallet on the chain') && paySec.includes('private Telegram message') && legal.includes('on the chain it names the paying wallet in full') && legal.includes('private Telegram message') && !/payment's record is deleted a day after it settled, a pass's when it ends\. The ledger/.test(legal))
  // Review of #708, round 3: the 30-day key's section names the payment record and its transaction, and the Telegram
  // copy is said, on both, to carry no wallet and no transaction and to outlive the 360 days.
  const keySec = legal.slice(legal.indexOf('## What a 30-day key keeps'), legal.indexOf('## Who our servers talk to'))
  check('Legal\'s 30-day key section points to the payment record and says it keeps the transaction', keySec.includes('(#what-we-keep-about-each-payment), for 360 days, and that record keeps the settlement transaction as it is') && keySec.includes(`for ${PAYMENT_KEEP_DAYS} days`))
  check('...and the Telegram copy carries no wallet or transaction and is not deleted at 360 days, on both texts', legal.includes('never a wallet address or the transaction; they stay in that private chat and are not deleted after 360 days') && paySec.includes('That message carries no wallet address and no transaction, and stays in that chat after the 360 days') && legal.includes('for a 30-day key or a case context call, when its request was answered and how') && /\*\*Telegram\*\*: alerts about our own service, to us, among them a message for each payment/.test(legal))
  const scanPage = unq(await (await get('/scan')).text())
  const tools = await (await get('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json()
  const said = {
    'the MCP tool': (tools.result?.tools || []).find((x) => x.name === 'scan_wallet')?.description || '',
    'llms.txt': await (await get('/llms.txt')).text(),
    '/api': unq(await (await get('/api')).text()),
    '/scan': scanPage,
    '/openapi.json (its source)': read('x402-discovery.mjs'),
    'http-api.md': read('../docs/reference/http-api.md'),
    'tools.md': read('../docs/reference/tools.md'),
  }
  const bare = Object.entries(said).filter(([, x]) => !/full (wallet )?address/i.test(x) || /[Tt]he wallet is not stored|sign\. Not stored, not logged, not shown|it is not stored|, not stored or logged|the address kept nowhere|own node and kept nowhere|or our counts/.test(x)).map(([k]) => k)
  check('...every other place that says a scanned wallet is not kept says the full address', bare.length === 0, bare.join(', '))
  check('/scan adds no line about the four characters or the 360 days', !/360 days|four characters|last four/i.test(scanPage))
  // Every CSP the server sends, page by page: no other host.
  const pages = ['/', '/privacy', '/widget', `/widget/frame?chain=base&ticker=NVDA`, '/api', '/docs/', '/impostors', '/demo', '/scan', '/status', '/now', '/history', '/agent-test', '/guides/', '/llms.txt', '/verify?chain=base&address=' + W]
  const cspSeen = []
  for (const pg of pages) { const x = await get(pg); await x.text(); const c = x.headers.get('content-security-policy'); if (c) cspSeen.push([pg, c]) }
  // The Demo Agent alone connects elsewhere, to exactly its DEMO_HOSTS, and nothing else is widened there.
  const unDemo = (pg, c) => pg === '/demo' ? c.replace(`connect-src 'self' ${DEMO_HOSTS.join(' ')}`, "connect-src 'self'") : c
  const badCsp = cspSeen.filter(([pg, c]) => !noHost(cspOf(unDemo(pg, c))))
  check('every CSP the server sends lets a page load from and connect to this site only, but the Demo Agent\'s connect-src', cspSeen.length >= 8 && cspSeen.some(([pg]) => pg === '/demo') && badCsp.length === 0, badCsp.map(([pg, c]) => pg + ': ' + c).join(' | ').slice(0, 300))
  check('...and the page names the Demo Agent and each host it connects to', DEMO_HOSTS.length > 0 && DEMO_HOSTS.every((h) => sectionOf('browser').includes(new URL(h).host)) && /Every page also connects only to this site, but one: the Demo Agent/.test(sectionOf('browser')) && /they see your IP address/.test(sectionOf('browser')))
  const sm = await (await get('/sitemap.xml')).text()
  const parts = [sm, ...await Promise.all([...sm.matchAll(/<loc>[^<]*\/(sitemap-[^<]+\.xml)<\/loc>/g)].map(async (m) => (await get('/' + m[1])).text()))]
  check('in the sitemap', parts.some((x) => x.includes(`<loc>${PROD}/privacy</loc>`)))
  const llms = await (await get('/llms.txt')).text()
  check('in llms.txt', llms.includes(`(${PROD}/privacy)`))
} finally {
  await app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('the page itself')
{
  const legal = FOOT_LEGAL
  check('the footer links it, beside Terms', legal.map((l) => l.label).join().startsWith('Terms,Privacy') && legal.find((l) => l.label === 'Privacy')?.href === 'privacy')
  check(`the contact is the one the site shows: ${PRIVACY_CONTACT}`, PRIVACY_CONTACT === 'hello@proofofstock.com' && FOOT_COLUMNS.flatMap((c) => c.links).find((l) => l.label === 'Contact')?.href === `mailto:${PRIVACY_CONTACT}` && page.includes(`mailto:${PRIVACY_CONTACT}`))
  check('no personal name, no other address', (text.match(/[\w.+-]+@[\w.-]+\.\w+/g) || []).every((a) => a === PRIVACY_CONTACT))
  check('every link into Legal lands on a heading Legal has', (() => { const heads = new Set([...read('../docs/legal.md').matchAll(/^## (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-'))); const used = [...page.matchAll(/docs\/legal\.md#([\w-]+)/g)].map((m) => m[1]); return used.length >= 3 && used.every((a) => heads.has(a)) })())
  const css = read('stocks-web/style.css') + read('stocks-web/docs.css')
  const classes = [...new Set([...page.replace(/<footer[\s\S]*<\/footer>/, '').replace(/<header[\s\S]*?<\/header>/, '').matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))]
  check('every class the page uses is styled in the two sheets it loads', classes.length > 3 && classes.every((c) => new RegExp('\\.' + c + '[\\s{.:,\\[>)]').test(css)), classes.filter((c) => !new RegExp('\\.' + c + '[\\s{.:,\\[>)]').test(css)).join(' '))
  // The wallet watch (owner 22.12): the one exception to "the full address is never kept", tied to its module and units.
  {
    const bot2 = sectionOf('bot'), wallets2 = sectionOf('wallets'), legal = read('../docs/legal.md')
    const watchSrc = read('../scripts/stocks/wallet-watch.mjs'), tgUnit = read('../deployment/systemd/stp-tg-bot.service'), backup = read('../deployment/BACKUP.md')
    check(`/privacy: a watch is deleted by /unwatch and /stop at once, a silent chat after ${WATCH_IDLE_DAYS} days with a warning ${WATCH_WARN_DAYS} before, as wallet-watch.mjs does`,
      bot2.includes(`a chat silent for ${WATCH_IDLE_DAYS} days is deleted, with a warning ${WATCH_WARN_DAYS} days before`) && /dropChat\(h\); save\(\)\s+return 'Done: everything this chat had/.test(watchSrc) && /idle >= IDLE_DAYS \* 86400e3\) \{ dropChat\(h\)/.test(watchSrc))
    check('...the wallets section names the watch as the one exception to "never kept"', wallets2.includes('The one exception is a wallet you ask the Telegram bot to watch'))
    check(`legal.md says it: 90 and 7 days, alerts kept ${WATCH_SENT_DAYS} at most, its directory 0700, in no backup`,
      legal.includes('## Wallet watch') && WATCH_IDLE_DAYS === 90 && WATCH_WARN_DAYS === 7 && legal.includes('for 90 days is deleted, with a warning 7 days before') && legal.includes(`in any case after ${WATCH_SENT_DAYS} days`) &&
      legal.includes('`/var/lib/stp-wallet-watch`, 0700') && /StateDirectory=stp-tg-bot stp-wallet-watch\nStateDirectoryMode=0700/.test(tgUnit) && legal.includes('It is in no backup') && backup.includes('/var/lib/stp-wallet-watch') && !/POS_BACKUP_SOURCE=[^\n]*stp-wallet-watch/.test(read('../deployment/systemd/pos-backup.service')))
    check('...the chat number encrypted, never a name or what is written; the store file is the one the module writes', legal.includes('the number itself, encrypted, so the bot can write to you') && /aes-256-gcm/.test(watchSrc) && WATCH_STORE === 'watch.json' && !/\.text\b|first_name|username/.test(watchSrc.replace(/\/\/[^\n]*/g, '')))
  }
  check('English only, and never the word "checker"', !/[\u0400-\u04FF]/.test(page) && !/checker/i.test(page))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log('\nfailures:'); for (const f of failures) console.log(f); process.exit(1) }
