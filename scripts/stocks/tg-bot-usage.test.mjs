// scripts/stocks/tg-bot-usage.test.mjs: the Telegram bot's usage counters (owner, 08.12). Per UTC day: messages by
// kind and distinct chats; distinct chats over 30 days; a chat only ever stored as a salted hash; never the id, the
// text or a name. The lock: a bot run over real-looking updates, then every byte the bot wrote is searched for the raw
// chat ids, the text sent and the names Telegram attached, and the search itself is shown to catch a planted leak.
//
// Run: node scripts/stocks/tg-bot-usage.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createUsage, chatHash, kindOf, loadSalt, summarize, KINDS, SET_DAYS, USAGE_FILE, SALT_FILE } from './tg-bot-usage.mjs'
import { createBot } from './tg-bot.mjs'
import { readBotUsage, statsPage } from '../../apps/stocks-stats.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const HERE = path.dirname(fileURLToPath(import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-usage-'))
const DAY = 86400e3
const T0 = Date.parse('2026-12-08T12:00:00Z')

/** Every file under dir whose bytes contain any of the needles: the leak search the lock rests on. */
export function leaks (dir, needles) {
  const out = []
  const walk = (d) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n)
      if (fs.statSync(p).isDirectory()) { walk(p); continue }
      const b = fs.readFileSync(p, 'utf8')
      for (const x of needles) if (b.includes(String(x))) out.push(`${n} holds ${JSON.stringify(String(x))}`)
    }
  }
  walk(dir)
  return out
}

console.log('what a message counts as')
{
  const A = '0xb20000000000000000000016e38fd364d271ba28'
  const got = [A, 'NVDA', 'Tesla', '/check NVDA', '/check@ProofofStockBot ' + A, '/start', '/start abc', '/help', '<script>', ''].map((t) => kindOf(t))
  check('address, ticker, ticker (a name), check, check, start, start, help, other, other', got.join(',') === 'address,ticker,ticker,check,check,start,start,help,other,other', got.join(','))
}

console.log('the salt and the hash')
{
  const d = path.join(tmp, 'salt')
  const s1 = loadSalt(d), s2 = loadSalt(d)
  check('a 32-byte salt is made once and then read back', /^[0-9a-f]{64}$/.test(s1) && s1 === s2)
  if (process.platform !== 'win32') check('...in a file only its owner can read (0600)', (fs.statSync(path.join(d, SALT_FILE)).mode & 0o777) === 0o600, (fs.statSync(path.join(d, SALT_FILE)).mode & 0o777).toString(8))
  const h = chatHash(s1, 9876543210)
  check('a chat becomes 16 hex characters, the same each time, and not its id', /^[0-9a-f]{16}$/.test(h) && h === chatHash(s1, '9876543210') && !h.includes('9876543210'))
  check('another install (another salt) hashes the same chat differently', chatHash('0'.repeat(64), 9876543210) !== h)
}

console.log('daily counts, distinct chats, 30 days')
{
  const d = path.join(tmp, 'counts')
  let t = T0
  const u = createUsage({ dir: d, now: () => t })
  u.record(1, 'address'); u.record(1, 'ticker'); u.record(2, 'check'); u.record(3, 'start'); u.record(3, 'help'); u.record(2, 'paced'); u.record(4, 'nonsense')
  u.save()
  let s = u.summary(3)
  const today = s.days[0]
  check('today: each kind counted, an unknown kind as other', KINDS.map((k) => today[k]).join(',') === '1,1,1,1,1,1,1', JSON.stringify(today))
  check('...checks are every answer, the paced ones apart', today.checks === 6, String(today.checks))
  check('...and four distinct chats', today.distinct_chats === 4 && s.distinct_chats_30d === 4)
  t = T0 + DAY
  const u2 = createUsage({ dir: d, now: () => t })
  u2.record(1, 'ticker'); u2.record(5, 'ticker'); u2.save()
  s = u2.summary(3)
  check('a restart keeps the counts; the next UTC day starts afresh', s.days[0].day === '2026-12-09' && s.days[0].checks === 2 && s.days[1].checks === 6, JSON.stringify(s.days.slice(0, 2)))
  check('distinct over 30 days is the union: a chat seen on both days counts once', s.days[0].distinct_chats === 2 && s.distinct_chats_30d === 5, String(s.distinct_chats_30d))
  t = T0 + (SET_DAYS + 1) * DAY
  const u3 = createUsage({ dir: d, now: () => t })
  u3.record(9, 'help'); u3.save()
  const file = JSON.parse(fs.readFileSync(path.join(d, USAGE_FILE), 'utf8'))
  check(`hashed chat sets older than ${SET_DAYS} days are dropped`, !file.days['2026-12-08'].chats && !file.days['2026-12-09'].chats && file.days[Object.keys(file.days).sort().pop()].chats.length === 1, JSON.stringify(Object.fromEntries(Object.entries(file.days).map(([k, v]) => [k, !!v.chats]))))
  check('...but the day\'s counts and its distinct number stay', file.days['2026-12-08'].distinct === 4 && file.days['2026-12-08'].address === 1)
  check('...and the 30-day distinct no longer counts them', u3.summary(1).distinct_chats_30d === 1)
  if (process.platform !== 'win32') check('the counts file is 0600', (fs.statSync(path.join(d, USAGE_FILE)).mode & 0o777) === 0o600)
  check('a file with anything else in it is read as only the allowed fields', summarize({ days: { '2026-12-08': { address: 2, chats: ['zz', 'raw-chat-1', 'abcdef0123456789'], text: 'x' }, 'bad': {} } }, { today: '2026-12-08', days: 1 }).distinct_chats_30d === 1)
}

console.log('the lock: a bot run writes no chat id, no text, no name')
{
  const d = path.join(tmp, 'bot')
  fs.mkdirSync(d)
  const PRIVATE = 9876543210, GROUP = -1001234567890
  const TEXTS = ['0xb20000000000000000000016e38fd364d271ba28', 'Zyxwq', '/check Qwertyuiop', '/start', '/help', 'meet me at Kowloon 77 <b>']
  const NAMES = ['zelda_private_handle', 'Zelda', 'Quiverworth', 'Secret Group Title']
  let id = 1
  const msg = (chat, text) => ({ update_id: id++, message: { message_id: id, date: 1765195200, chat: chat > 0 ? { id: chat, type: 'private', username: NAMES[0], first_name: NAMES[1], last_name: NAMES[2] } : { id: chat, type: 'supergroup', title: NAMES[3] }, from: { id: PRIVATE, is_bot: false, username: NAMES[0], first_name: NAMES[1], language_code: 'en' }, text } })
  // Six answered from the private chat, then two refused by the pacer; one from the group.
  const updates = [...TEXTS.map((t) => msg(PRIVATE, t)), msg(PRIVATE, 'NVDA'), msg(PRIVATE, 'NVDA'), msg(GROUP, '/start')]
  let served = false
  const fetchImpl = async (url, init) => {
    const u = String(url)
    if (u.includes('/getUpdates')) { const r = served ? [] : updates; served = true; return { json: async () => ({ ok: true, result: r }) } }
    if (u.includes('/sendMessage')) return { json: async () => ({ ok: true, result: {} }) }
    return { status: 200, json: async () => ({ listed: true, symbol: 'ANTc', match: 'none', matches: [] }) }
  }
  const pub = path.join(tmp, 'bot-stats'), summaryFile = path.join(pub, 'usage-summary.json')
  fs.mkdirSync(pub) // the host's (tmpfiles, 2750 pos:stp-web): the bot never makes it
  const bot = createBot({ token: '123456:' + 'A'.repeat(35), fetchImpl, log: () => {}, now: () => T0, stateFile: path.join(d, 'state.json'), usageDir: d, usageSummary: summaryFile })
  await bot.answerOnce(0)
  const sum = summarize(JSON.parse(fs.readFileSync(path.join(d, USAGE_FILE), 'utf8')), { today: '2026-12-08', days: 1 })
  const day = sum.days[0]
  check('the run is counted: kinds, paced, two distinct chats', day.address === 1 && day.ticker === 1 && day.check === 1 && day.start === 2 && day.help === 1 && day.other === 1 && day.paced === 2 && day.distinct_chats === 2, JSON.stringify(day))
  const needles = [String(PRIVATE), String(GROUP), String(-GROUP), ...TEXTS.filter((t) => t.length > 5 && !t.startsWith('/')), 'Qwertyuiop', 'Kowloon', 'Zyxwq', ...NAMES]
  const found = leaks(d, needles)
  check('no file the bot wrote holds a chat id, a message text or a name', found.length === 0, found.join('; '))
  const pubFound = leaks(pub, needles)
  check('...nor the summary the site reads', pubFound.length === 0, pubFound.join('; '))
  const summaryText = fs.readFileSync(summaryFile, 'utf8')
  check('the summary holds no hash: no 16-hex run, no "chats" field, no salt', !/[0-9a-f]{16}/.test(summaryText) && !/"chats"/.test(summaryText) && !/salt/i.test(summaryText), summaryText.slice(0, 200))
  check('...and the same counts, with the day counting began', JSON.parse(summaryText).since === '2026-12-08' && JSON.parse(summaryText).days[0].checks === 7 && JSON.parse(summaryText).distinct_chats_30d === 2)
  // The site reads the summary as its own user, through the group of the summary's directory (deployment/WEB-USER.md):
  // the summary is group-readable, the salt and the counts with hashed chats never are, whatever the umask.
  if (process.platform !== 'win32') {
    const modeOf = (f) => (fs.statSync(f).mode & 0o777).toString(8)
    check('the summary the site reads is 0640: the group reads it, nobody else, nobody but the bot writes it', modeOf(summaryFile) === '640', modeOf(summaryFile))
    check('...while the salt and the counts stay 0600', modeOf(path.join(d, SALT_FILE)) === '600' && modeOf(path.join(d, USAGE_FILE)) === '600', `${modeOf(path.join(d, SALT_FILE))} ${modeOf(path.join(d, USAGE_FILE))}`)
  }
  check('...the state directory holds only the known files', fs.readdirSync(d).sort().join(',') === [SALT_FILE, USAGE_FILE].sort().join(','), fs.readdirSync(d).join(','))
  // The search must be able to fail: a planted raw id and a planted text are each found.
  fs.writeFileSync(path.join(d, 'planted-id'), JSON.stringify({ chats: [PRIVATE] }))
  fs.writeFileSync(path.join(d, 'planted-text'), 'meet me at Kowloon 77')
  const caught = leaks(d, needles)
  check('mutation: a raw chat id written anywhere in the directory is caught', caught.some((x) => x.startsWith('planted-id')), caught.join('; '))
  check('mutation: a message text written anywhere in the directory is caught', caught.some((x) => x.startsWith('planted-text')), caught.join('; '))
  // And the bot hands the counter only a kind, never the text, nor the sender.
  const src = fs.readFileSync(path.join(HERE, 'tg-bot.mjs'), 'utf8')
  const calls = [...src.matchAll(/usage\.record\(([^\n]*)\)\s*$/gm)].map((m) => m[1])
  check('tg-bot.mjs calls usage.record once, with the chat id and kindOf(text) or a fixed kind only', calls.length === 1 && /^m\.chat\.id, allowed \? kindOf\(m\.text, \{ addressRe: ADDRESS_RE \}\) : 'paced'$/.test(calls[0]), calls.join(' | '))
  const usageSrc = fs.readFileSync(path.join(HERE, 'tg-bot-usage.mjs'), 'utf8')
  const idLines = usageSrc.split('\n').filter((l) => /chatId/.test(l) && !/^\s*\/\//.test(l)).map((l) => l.trim())
  const allowed = [/^export const chatHash = \(salt, chatId\) => crypto\.createHmac\('sha256', salt\)\.update\(String\(chatId\)\)/, /^function record \(chatId, kind\) \{$/, /^s\.add\(chatHash\(salt, chatId\)\)$/]
  check('the counter touches a chat id only to hash it', idLines.length === 3 && idLines.every((l) => allowed.some((re) => re.test(l))), idLines.join(' | '))
}

console.log('the owner sees it on /stats')
{
  const page = (bot) => statsPage({ days: [], runs: {}, exam: null, now: T0, version: '0', assets: { css: 'a.css', docsCss: 'b.css' }, bot })
  const block = (html) => { const i = html.indexOf('Telegram bot @ProofofStockBot'); return i < 0 ? '' : html.slice(i - 400, i + 4000) }
  // A bot that has just started: counting since today, nothing yet. Words, never zeros.
  const d0 = path.join(tmp, 'fresh'), f0 = path.join(tmp, 'fresh-stats', 'usage-summary.json')
  const said = []
  createUsage({ dir: d0, summaryFile: f0, now: () => T0, log: (m) => said.push(m) })
  check('a summary directory that is missing is not made (a 0700 one of the bot would shut the site out), and said', !fs.existsSync(path.dirname(f0)) && said.some((m) => /ALERT usage summary not written: its directory .* is missing/.test(m)), said.join('; '))
  fs.mkdirSync(path.dirname(f0))
  createUsage({ dir: d0, summaryFile: f0, now: () => T0 })
  check('a fresh bot writes a summary at once, with the day counting began', readBotUsage(f0)?.since === '2026-12-08')
  let b = block(page(readBotUsage(f0)))
  check('with no message yet the block says "counting since <date>", not zeros', /counting since 2026-12-08: no message yet/.test(b) && !/checks today/.test(b), b.slice(0, 600))
  b = block(page(null))
  check('with no summary at all it says so, still without a number', /not counting: no summary from the bot/.test(b) && !/checks today/.test(b))
  // A week of use, the first day counted 3 days ago.
  const d1 = path.join(tmp, 'week'), f1 = path.join(tmp, 'week-stats', 'usage-summary.json')
  fs.mkdirSync(path.dirname(f1))
  let t = T0 - 3 * DAY
  const u = createUsage({ dir: d1, summaryFile: f1, now: () => t })
  u.record(1, 'address'); u.record(2, 'ticker'); u.save()
  t = T0 - DAY; u.record(1, 'check'); u.record(3, 'help'); u.save()
  t = T0; u.record(1, 'address'); u.record(4, 'start'); u.record(4, 'paced'); u.save()
  const html = page(readBotUsage(f1))
  b = block(html)
  const v = (label) => { const m = b.match(new RegExp(`<span class="k">${label}</span><span class="v">(.*?)</span></li>`)); return m ? m[1].replace(/<\/?small>/g, '') : null }
  check('checks today, over 7 days and over 30 days; a span longer than the counting says since when', v('checks today') === '2' && v('checks, 7 days') === '6 since 2026-12-05' && v('checks, 30 days') === '6 since 2026-12-05', [v('checks today'), v('checks, 7 days'), v('checks, 30 days')].join(','))
  check('distinct chats today and over 30 days', v('distinct chats today') === '2' && v('distinct chats, 30 days') === '4 since 2026-12-05', b.slice(0, 1500))
  check('the split by kind: address, ticker or search, /check, /start, help', v('address') === '1 today · 2 in 30 days' && v('ticker or search') === '0 today · 1 in 30 days' && v('/check') === '0 today · 1 in 30 days' && v('/start') === '1 today · 1 in 30 days' && v('help') === '0 today · 1 in 30 days', ['address', 'ticker or search', '/check', '/start', 'help'].map(v).join(' | '))
  check('days before counting began are "before counting began", not zero bars', /2026-12-04: before counting began/.test(html) && /2026-12-06: 0 checks from 0 chats/.test(html))
  check('the page carries no hash', !/[0-9a-f]{16}/.test(html.replace(/(href|src)="[^"]*"/g, '')))
  // The site reads numbers and day keys only: a summary that somehow held a hash set loses it on the way in.
  const evil = path.join(tmp, 'evil.json')
  fs.writeFileSync(evil, JSON.stringify({ since: '2026-12-08', today: '2026-12-08', distinct_chats_30d: 1, days: [{ day: '2026-12-08', checks: 1, distinct_chats: 1, chats: ['abcdef0123456789'], text: 'hi <b>' }], salt: 'x' }))
  const got = JSON.stringify(readBotUsage(evil))
  check('readBotUsage keeps numbers and day keys only', !/abcdef0123456789|chats"\s*:\s*\[|hi <b>|salt/.test(got), got)
  // The units: the site cannot see the bot's state directory; the bot writes the summary to a directory of its own.
  const unit = (n) => fs.readFileSync(path.join(HERE, '..', '..', 'deployment', 'systemd', n), 'utf8')
  const web = unit('stp-web.service'), botUnit = unit('stp-tg-bot.service')
  check('stp-web cannot see /var/lib/stp-tg-bot (the salt and the hashed sets)', /^InaccessiblePaths=.*-\/var\/lib\/stp-tg-bot(\s|$)/m.test(web))
  check('...and reads the summary from the bot\'s stats directory, the same path the bot writes', /^Environment=STP_TG_USAGE_SUMMARY=\/var\/lib\/stp-tg-bot-stats\/usage-summary\.json$/m.test(web) && /^Environment=STP_TG_USAGE_SUMMARY=\/var\/lib\/stp-tg-bot-stats\/usage-summary\.json$/m.test(botUnit))
  // The summary's directory is shared with the site's own user by group (deployment/WEB-USER.md): writable by the bot,
  // but not its StateDirectory, which systemd would give back to pos:pos 0700 at every start.
  check('the bot unit writes its state, the wallet watch\'s store and the summary\'s directory (ProtectSystem=strict leaves it nothing else to write)', /^StateDirectory=stp-tg-bot stp-wallet-watch$/m.test(botUnit) && /^ReadWritePaths=-\/var\/lib\/stp-tg-bot-stats$/m.test(botUnit) && /^ProtectSystem=strict$/m.test(botUnit))
  const webSrc = fs.readFileSync(path.join(HERE, '..', '..', 'apps', 'stocks-web.mjs'), 'utf8')
  check('the /stats route passes the bot summary through readBotUsage', /bot: readBotUsage\(process\.env\.STP_TG_USAGE_SUMMARY/.test(webSrc))
}

console.log('the owner reads it on the host')
{
  const d = path.join(tmp, 'counts')
  const r = spawnSync(process.execPath, [path.join(HERE, 'tg-bot-usage.mjs'), '--days=40', '--json'], { encoding: 'utf8', env: { ...process.env, STP_TG_USAGE_DIR: d } })
  let j = null; try { j = JSON.parse(r.stdout) } catch (_) { /* below */ }
  check('tg-bot-usage.mjs --json prints the aggregates', r.status === 0 && j && Number.isInteger(j.distinct_chats_30d) && Array.isArray(j.days) && j.days.length === 40, r.stdout.slice(0, 200) + r.stderr)
  check('...with no hash in them', !/[0-9a-f]{16}/.test(r.stdout))
  const none = spawnSync(process.execPath, [path.join(HERE, 'tg-bot-usage.mjs')], { encoding: 'utf8', env: { ...process.env, STP_TG_USAGE_DIR: path.join(tmp, 'nothing') } })
  check('...and says so plainly when nothing is recorded yet', none.status === 0 && /no usage recorded yet/.test(none.stdout), none.stdout)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
