// apps/stocks-asn.test.mjs: the network table an MCP caller's network is named from (apps/stocks-asn.mjs), and the
// script that puts it on the host (scripts/stocks/asn-db.mjs). Every table here is synthetic, written by the test, with
// documentation addresses and private-use network numbers.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { Readable } from 'node:stream'
import { readTable, createAsn, netLabel, TABLE_LIMITS } from './stocks-asn.mjs'
import { install, readCapped, MAX_DOWNLOAD } from '../scripts/stocks/asn-db.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-asn-'))
const T = (lines) => lines.map((l) => l.join('\t')).join('\n') + '\n'
const ROWS = [
  ['192.0.2.0', '192.0.2.127', '64500', 'US', 'DOC-NET-A'],
  ['192.0.2.128', '192.0.2.255', '64500', 'US', 'DOC-NET-A'], // continues the one above: merged
  ['192.0.3.0', '192.0.3.255', '64507', 'US', 'NEXT-DOOR'], // continues it too, but another network: kept apart
  ['198.51.100.0', '198.51.100.255', '0', 'None', 'Not routed'],
  ['203.0.113.0', '203.0.113.255', '64501', 'DE', 'DOC-NET-B'],
  ['100.64.0.0', '100.64.0.255', '64502', 'NL', 'OUT-OF-ORDER'], // before the others: the table is sorted anyway
  ['2001:db8::', '2001:db8::ffff', '64503', 'FR', 'DOC-V6'],
  ['2001:db8:1::', '2001:db8:1::ffff', '64503', 'FR', 'DOC-V6'], // not next to the one above: kept apart
  ['203.0.114.0', '2001:db8:2::', '64504', 'XX', 'MIXED'], // two families: skipped
  ['203.0.115.9', '203.0.115.1', '64505', 'XX', 'BACKWARDS'], // runs backwards: skipped
  ['not', 'an address', '64506', 'XX', 'JUNK'],
  ['::ffff:0:0', '::ffff:ffff:ffff', '64508', 'XX', 'MAPPED'], // would cover all of IPv4: skipped
]

console.log('the label')
{
  check('a number and a name', netLabel('64500', 'EXAMPLE-CLOUD') === 'AS64500 EXAMPLE-CLOUD')
  check('...no network (0, a bad number) is null; "Not routed" is no name', netLabel('0', 'Not routed') === null && netLabel('x', 'A') === null && netLabel('-5', 'A') === null && netLabel('4294967296', 'A') === null && netLabel('7', 'Not routed') === 'AS7')
  check('...a name is plain printable text, cut to 48', netLabel('1', 'a\tb\u0000céd') === 'AS1 a b c d' && netLabel('1', 'x'.repeat(80)).length === 'AS1 '.length + 48)
}

console.log('the table')
{
  const t = await readTable(Readable.from([T(ROWS)]))
  check('a range answers for every address in it, IPv4 and IPv6', t.lookup('192.0.2.1') === 'AS64500 DOC-NET-A' && t.lookup('192.0.2.255') === 'AS64500 DOC-NET-A' && t.lookup('203.0.113.77') === 'AS64501 DOC-NET-B' && t.lookup('2001:db8::42') === 'AS64503 DOC-V6' && t.lookup('2001:db8:1::ffff') === 'AS64503 DOC-V6')
  check('...an IPv4-mapped IPv6 address is its IPv4 one', t.lookup('::ffff:203.0.113.1') === 'AS64501 DOC-NET-B')
  check('...a file out of order is sorted', t.lookup('100.64.0.10') === 'AS64502 OUT-OF-ORDER' && t.lookup('100.64.1.0') === null)
  check('...no range, a range with no network, or not an address: null', t.lookup('198.51.100.5') === null && t.lookup('8.8.8.8') === null && t.lookup('2001:db8:2::1') === null && t.lookup('') === null && t.lookup('junk') === null && t.lookup(undefined) === null)
  check('...neighbours of one network are merged, and lines it cannot take are skipped and counted', t.ranges === 6 && t.skipped === 4 && t.lookup('192.0.3.1') === 'AS64507 NEXT-DOOR' && t.lookup('192.0.2.200') === 'AS64500 DOC-NET-A', `${t.ranges} ranges, ${t.skipped} skipped`)
  check('...the edges of the space', (await readTable(Readable.from([T([['0.0.0.0', '255.255.255.255', '1', 'X', 'ALL'], ['::', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '2', 'X', 'ALL6']])]))).lookup('255.255.255.255') === 'AS1 ALL')
}

console.log('on the host')
{
  let t = 0
  const logs = []
  const file = path.join(tmp, 'ip2asn-combined.tsv.gz')
  fs.writeFileSync(file, zlib.gzipSync(T(ROWS)))
  const a = createAsn({ file, log: (m) => logs.push(m), now: () => t })
  check('nothing is answered before the table is read, and nothing throws', a.lookup('192.0.2.1') === null)
  await a.ready()
  check('a gzipped file is read in the background and answers', a.lookup('192.0.2.1') === 'AS64500 DOC-NET-A' && /network table read: 6 ranges/.test(logs.join('\n')))
  check('...the log never names an address', !/192\.0\.2|203\.0\.113|2001:db8/.test(logs.join('\n')))
  fs.writeFileSync(file, zlib.gzipSync(T([['192.0.2.0', '192.0.2.255', '64599', 'US', 'NEW-OWNER'], ...ROWS.slice(2)])))
  t += 59 * 60e3
  a.lookup('192.0.2.1'); await a.ready()
  check('...a changed file is not looked at again within the hour', a.lookup('192.0.2.1') === 'AS64500 DOC-NET-A')
  t += 2 * 60e3
  a.lookup('192.0.2.1'); await a.ready()
  check('...and is read again after it, the old table answering meanwhile', a.lookup('192.0.2.1') === 'AS64599 NEW-OWNER')
  fs.writeFileSync(file, 'not gzip')
  t += 61 * 60e3
  a.lookup('192.0.2.1'); await a.ready()
  check('...a broken file keeps the last good table and says so', a.lookup('192.0.2.1') === 'AS64599 NEW-OWNER' && /cannot read the network table/.test(logs.at(-1)))
  const plain = path.join(tmp, 'plain.tsv')
  fs.writeFileSync(plain, T(ROWS))
  const p = createAsn({ file: plain, log: () => {}, now: () => 0 }); await p.ready()
  check('...a plain text file is read too', p.lookup('2001:db8::1') === 'AS64503 DOC-V6')
  const missing = [], m = createAsn({ file: path.join(tmp, 'absent.gz'), log: (x) => missing.push(x), now: () => t })
  m.lookup('192.0.2.1'); t += 2 * 3600e3; m.lookup('192.0.2.1')
  check('no file: every lookup is null, said once in the log', m.lookup('192.0.2.1') === null && missing.length === 1 && /no network table/.test(missing[0]))
  const off = createAsn({ file: null, log: (x) => missing.push(x) })
  check('...no setting at all: null, and nothing said', off.lookup('192.0.2.1') === null && missing.length === 1)
}

console.log('putting it on the host')
{
  const out = path.join(tmp, 'installed.tsv.gz')
  fs.writeFileSync(out, 'the old table')
  let refused = null
  try { await install(zlib.gzipSync(T(ROWS)), out, { min: 10 }) } catch (e) { refused = e.message }
  check('a table with too few ranges does not replace the old one', /only 6 ranges/.test(refused || '') && fs.readFileSync(out, 'utf8') === 'the old table')
  try { await install(Buffer.from('<html>error page</html>'), out, { min: 1 }); refused = null } catch (e) { refused = e.message }
  check('...nor an error page in place of the file', refused && fs.readFileSync(out, 'utf8') === 'the old table')
  const n = await install(zlib.gzipSync(T(ROWS)), out, { min: 6 })
  const fresh = createAsn({ file: out, log: () => {}, now: () => 0 }); await fresh.ready()
  check('...a whole one does, and the site reads it', n === 6 && fresh.lookup('203.0.113.1') === 'AS64501 DOC-NET-B' && fs.readdirSync(tmp).every((f) => !f.endsWith('.tmp')))
}

console.log('a table past its bounds')
{
  const refusal = async (rows, limits) => { try { await readTable(Readable.from([typeof rows === 'string' ? rows : T(rows)]), limits); return null } catch (e) { return e.message } }
  check('a table over its byte bound is refused', /over 100 bytes/.test(await refusal(ROWS, { bytes: 100 }) || ''))
  check('...a line over its length bound', /a line of the table is over 40 bytes/.test(await refusal(ROWS, { line: 40 }) || ''))
  check('...a long line split across chunks', /a line of the table is over 40 bytes/.test(await (async () => { try { await readTable(Readable.from(['192.0.2.0\t192.0.2.255\t64500\tUS\t', 'X'.repeat(20) + '\n']), { line: 40 }); return '' } catch (e) { return e.message } })()))
  check('...more lines than its bound', /over 5 lines/.test(await refusal(ROWS, { lines: 5 }) || ''))
  check('...more ranges than its bound', /over 3 ranges/.test(await refusal(ROWS, { ranges: 3 }) || ''))
  check('...more networks than its bound', /over 2 networks/.test(await refusal(ROWS, { labels: 2 }) || ''))
  check('...and the same table inside its bounds is read', (await readTable(Readable.from([T(ROWS)]), { lines: ROWS.length, ranges: ROWS.length, labels: ROWS.length })).ranges === 6)
  check('the bounds leave room for the real table', TABLE_LIMITS.lines >= 1e6 && TABLE_LIMITS.ranges >= 1e6 && TABLE_LIMITS.labels >= 1e5 && TABLE_LIMITS.line >= 256 && TABLE_LIMITS.bytes >= 64 * 2 ** 20)
  const file = path.join(tmp, 'bounded.tsv.gz')
  fs.writeFileSync(file, zlib.gzipSync(T(ROWS)))
  let t = 0
  const logs = [], a = createAsn({ file, log: (x) => logs.push(x), now: () => t })
  await a.ready()
  fs.writeFileSync(file, zlib.gzipSync(T([['192.0.2.0', '192.0.2.255', '64599', 'US', 'X'.repeat(TABLE_LIMITS.line + 1)]])))
  t += 2 * 3600e3; a.lookup('192.0.2.1'); await a.ready()
  check('...a file past them keeps the table already held, and says why', a.lookup('203.0.113.1') === 'AS64501 DOC-NET-B' && /a line of the table/.test(logs.at(-1) || ''))
}

console.log('the download')
{
  const resp = (body, length) => ({ headers: new Headers(length == null ? {} : { 'content-length': String(length) }), body: Readable.from(body.map((b) => Buffer.from(b))) })
  let said = null
  try { await readCapped(resp(['abc'], MAX_DOWNLOAD + 1)); said = null } catch (e) { said = e.message }
  check('a download that says it is too big is refused before reading', /says \d+ bytes, over/.test(said || ''))
  try { await readCapped(resp(['ab', 'cd', 'ef'], null), 5); said = null } catch (e) { said = e.message }
  check('...one that streams past the cap is refused while reading', /over 5 bytes/.test(said || ''))
  check('...a small body is read whole', (await readCapped(resp(['a', 'bc'], 3), 5)).toString() === 'abc')
  check('the cap is tens of megabytes, not more', MAX_DOWNLOAD >= 10 * 2 ** 20 && MAX_DOWNLOAD <= 64 * 2 ** 20)
  const src = fs.readFileSync(new URL('../scripts/stocks/asn-db.mjs', import.meta.url), 'utf8')
  check('the script follows no redirect and reads through the cap', /fetch\(SOURCE, \{[^}]*redirect: 'error'/.test(src) && /await readCapped\(r\)/.test(src))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
