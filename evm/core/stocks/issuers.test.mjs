// evm/core/stocks/issuers.test.mjs: a second issuer on one chain (Ondo on Robinhood Chain), read from its own list, and
// asset_class. Synthetic fixtures only: no row of a real list is in this file.
//
// Run: node evm/core/stocks/issuers.test.mjs
import v8 from 'node:v8'
import vm from 'node:vm'
import { readOndo, ondoCsvUrlOf, ondoRecordsOf, parseCsv, mintedOf, ONDO_ADDRESSES_URL } from './registries.mjs'
import { assetClassOf, freshCoLists, coListingOf, withCoListing, coListIsFresh, coListCheck, CO_ISSUERS, VERIFY_ONLY_ISSUERS, CO_LIST_FRESH_S, ISSUERS } from './issuers.mjs'
import { verifyToken, ISSUER_LABEL } from './verify.mjs'
import { buildPassport } from './passport.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const throwsLike = async (fn, re) => { try { await fn(); return false } catch (e) { return re.test(e.message) } }
const a = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)

const HEAD = ['Name', 'Symbol', 'Ethereum Deployed Address', 'Robinhood Chain Deployed Address', 'Stock Ticker', 'ISIN', 'Description']
const row = (cells) => cells.map((c) => (/[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c)).join(',')
const csvOf = (rows, head = HEAD) => [row(head), ...rows.map(row)].join('\r\n') + '\r\n'
const ROWS = [
  ['Example One (Ondo Tokenized)', 'EXAon', a(1), a(0x11), 'EXA', 'US0000000001', 'one, with a comma'],
  ['Example Two (Ondo Tokenized)', 'EXBon', a(2), '', 'EXB', 'US0000000002', 'a "quoted"\nmultiline cell'],
  ['Example Three (Ondo Tokenized)', 'EXCon', a(3), a(0x13).toUpperCase().replace('0X', '0x'), 'EXC', '', 'three'],
]
const CSV_URL = 'https://www.dropbox.com/scl/fi/abc/EXTERNAL-Ondo-GM-Tokens.csv?rlkey=k1&st=s1&dl=0'
const PAGE = `# Addresses\n\nThe full list: [download](${CSV_URL.replace(/&/g, '\\&')})\n`

console.log('the CSV')
{
  const rows = parseCsv(csvOf(ROWS))
  check('quoted commas, doubled quotes and newlines stay inside their field', rows.length === 4 && rows[1][6] === 'one, with a comma' && rows[2][6] === 'a "quoted"\nmultiline cell')
  check('CRLF line ends are not part of a field', rows.every((r) => r.length === HEAD.length) && rows[3][6] === 'three')
  check('an unterminated quote throws', await throwsLike(() => parseCsv('a,"b\n'), /unterminated/))
}

console.log('the CSV, rule by rule: this text gives exactly these rows')
{
  const is = (label, text, rows) => { const got = parseCsv(text); check(label, JSON.stringify(got) === JSON.stringify(rows), JSON.stringify(got).slice(0, 200)) }
  const long = 'x'.repeat(50_000)
  is('a quoted field loses its quotes', '"a","b c"\n', [['a', 'b c']])
  is('a doubled quote is one quote', '"a""b","""","""a"""\n', [['a"b', '"', '"a"']])
  is('a comma inside quotes is text', '"a,b",c\n', [['a,b', 'c']])
  is('a newline inside quotes is text', '"a\nb",c\nd,e\n', [['a\nb', 'c'], ['d', 'e']])
  is('CRLF inside quotes is kept whole', '"a\r\nb",c\r\n', [['a\r\nb', 'c']])
  is('CRLF ends a row, and the CR is no part of the last field', 'a,b\r\nc,d\r\n', [['a', 'b'], ['c', 'd']])
  is('a lone CR is text, and ends nothing', 'a\rb,c\r,d\n', [['a\rb', 'c\r', 'd']])
  is('one CR only is taken off the end of a row', 'a,b\r\r\n', [['a', 'b\r']])
  is('a CR at the very end of the text is taken off too', 'a,b\r', [['a', 'b']])
  is('a CR that ends the last field from inside its quotes is taken off as well', '"a\r"\n"b\r","c\r"', [['a'], ['b\r', 'c']])
  is('a BOM is text here (ondoRecordsOf takes it off)', '\uFEFFa,b\n', [['\uFEFFa', 'b']])
  is('empty fields are empty strings', ',a,,"",\n', [['', 'a', '', '', '']])
  is('a last line without a newline is a row', 'a,b\nc,d', [['a', 'b'], ['c', 'd']])
  is('a comma at the very end leaves an empty last field', 'a,', [['a', '']])
  is('an empty line is no row, wherever it stands', '\na\n\r\n\nb\n\n', [['a'], ['b']])
  is('...nor is a line of one empty quoted field', 'a\n""\nb\n""', [['a'], ['b']])
  is('a line of one space is a row', ' \na\n', [[' '], ['a']])
  is('a row whose fields are all empty is a row', ',,\n', [['', '', '']])
  is('an empty text has no rows', '', [])
  is('a quote in the middle of a field opens quotes there', 'a"b,c"d,e\n', [['ab,cd', 'e']])
  is('text after a closing quote joins the field', '"a"b"c" ,d\n', [['abc ', 'd']])
  is('spaces around a quoted field are kept', ' "a" , b \n', [[' a ', ' b ']])
  is('very long fields, plain and quoted, come whole', `${long},"${long}""${long}"\n`, [[long, long + '"' + long]])
  is('text outside ASCII, a lone surrogate included, comes unchanged', '\u00e9\u6f22,"\ud83d\ude00""\u2028"\n\ud83d,\u0000\n', [['\u00e9\u6f22', '\ud83d\ude00"\u2028'], ['\ud83d', '\u0000']])
  is('what is not a string is read as its string', null, [['null']])
  const open = (t) => throwsLike(() => parseCsv(t), /unterminated/)
  check('an unclosed quote throws wherever it opens', await open('"') && await open('a,b\nc,"d') && await open('a"b\n') && await open('"a""') && await open('"a""\nb,c\n'))
}

console.log('the link on the addresses page')
{
  const u = ondoCsvUrlOf(PAGE)
  check('the markdown-escaped link is read whole, as a direct download', u && new URL(u).searchParams.get('st') === 's1' && new URL(u).searchParams.get('dl') === '1' && !u.includes('%5C'))
  check('the same file linked twice (another share token) is one list', ondoCsvUrlOf(PAGE + `\nAgain: [csv](${CSV_URL.replace('st=s1', 'st=s2')})`) !== null)
  check('two different files linked is no list: it throws, never takes the first', await throwsLike(() => ondoCsvUrlOf(PAGE + '\n[other](https://www.dropbox.com/scl/fi/zzz/Other.csv?rlkey=k2&dl=0)'), /more than one CSV/))
  check('a page without a CSV link has none',ondoCsvUrlOf('# Addresses\n[x](https://www.dropbox.com/scl/fi/abc/readme.pdf?dl=0)') === null)
}

console.log('the records')
{
  const recs = ondoRecordsOf(csvOf(ROWS), 4663)
  check('only rows deployed on the chain, addresses lowercased', recs.length === 2 && recs[0].address === a(0x11) && recs[1].address === a(0x13))
  check('issuer, symbol, name, ISIN and the underlying ticker', recs[0].issuer === 'ondo' && recs[0].symbol === 'EXAon' && recs[0].name === 'Example One (Ondo Tokenized)' && recs[0].isin === 'US0000000001' && recs[0].underlying_symbol === 'EXA')
  check('an empty ISIN is null, never ""', recs[1].isin === null)
  check('no price, no multiplier, supply unknown: nothing is invented', recs[0].reference === null && recs[0].multiplier === null && recs[0].supply_known === false && mintedOf(recs[0]) === null)
  check('another chain reads its own column', ondoRecordsOf(csvOf(ROWS), 1).length === 3)
  check('a chain the list has no column for throws', await throwsLike(() => ondoRecordsOf(csvOf(ROWS), 8453), /no column/))
  check('a missing column throws', await throwsLike(() => ondoRecordsOf(csvOf(ROWS.map((r) => r.slice(0, 3)), HEAD.slice(0, 3)), 4663), /no "/))
  check('a row of the wrong width throws', await throwsLike(() => ondoRecordsOf(csvOf(ROWS) + 'x,y\r\n', 4663), /fields/))
  check('a cell that is not an address throws, never skipped', await throwsLike(() => ondoRecordsOf(csvOf([[...ROWS[0].slice(0, 3), 'TBD', ...ROWS[0].slice(4)]]), 4663), /not an address/))
  check('an address listed twice throws', await throwsLike(() => ondoRecordsOf(csvOf([ROWS[0], ROWS[0]]), 4663), /twice/))
  check('a header alone throws', await throwsLike(() => ondoRecordsOf(csvOf([]), 4663), /no rows/))
  const read = (text) => { try { return ondoRecordsOf(text, 4663) } catch (e) { return e.message } }
  check('a BOM before the header does not hide its first column', read('\uFEFF' + csvOf(ROWS)).length === 2)
  // trim() alone would pass the line above. Before an empty line a BOM left in place is a row, taken for the header.
  const bom = read('\uFEFF\r\n' + csvOf(ROWS))
  check('a BOM is taken off before the rows are read: an empty line after it is still no row', bom.length === 2 && bom[0].address === a(0x11), String(bom))
  const cell = (c) => read(csvOf([[...ROWS[0].slice(0, 3), c, ...ROWS[0].slice(4)], ROWS[2]]))
  const spaced = cell(` ${a(0x11)}  `)
  check('spaces around an address are not part of it', spaced.length === 2 && spaced[0].address === a(0x11), String(spaced))
  const blank = cell('  ')
  check('a chain cell of spaces only is an empty one: the token is not on the chain', blank.length === 1 && blank[0].address === a(0x13), String(blank))
  const odd = ondoRecordsOf(csvOf([[' \u00c9xample \ud83d\ude00 \ud83d ', ...ROWS[0].slice(1)]]), 4663)[0]
  check('a name outside ASCII is kept as written, trimmed', odd.name === '\u00c9xample \ud83d\ude00 \ud83d')
}

console.log('records kept for long do not keep the file')
{
  v8.setFlagsFromString('--expose-gc')
  const gc = vm.runInNewContext('gc')
  const used = () => { gc(); gc(); const m = process.memoryUsage(); return m.heapUsed + m.external }
  const FILE = 6 * 1024 * 1024
  const read = () => ondoRecordsOf(csvOf([...ROWS, ['Not On This Chain', 'EXDon', a(4), '', 'EXD', '', 'y'.repeat(FILE)]]), 4663)
  // No read before this one: the last string a regular expression matched may still hold that read's file.
  const before = used()
  const recs = read()
  const grown = used() - before
  check('the records hold copies, not views that keep the whole file', recs.length === 2 && grown < FILE / 4, `${grown} bytes more`)
}

console.log('the reader')
{
  const fake = (over = {}) => async (url) => {
    const u = String(url)
    const t = (body, status = 200) => ({ ok: status === 200, status, text: async () => body })
    if (u === ONDO_ADDRESSES_URL) return over.page ?? t(PAGE)
    if (u.startsWith('https://www.dropbox.com/')) return over.csv ?? t(csvOf(ROWS))
    return t('', 404)
  }
  const recs = await readOndo(fake(), { chainId: 4663 })
  check('reads the page, follows its link, returns the chain\'s records', recs.length === 2 && recs.source && new URL(recs.source).searchParams.get('dl') === '1')
  check('the source is not an enumerable field (records stay plain)', !Object.keys(recs).includes('source'))
  // The CSV has no pause column: unknown, never [] read as "not paused" (owner, 15.12).
  check('Ondo publishes no pause state: every record has paused null, never []', recs.every((r) => r.paused === null), JSON.stringify(recs.map((r) => r.paused)))
  check('a page that answers 500 throws', await throwsLike(() => readOndo(fake({ page: { ok: false, status: 500, text: async () => '' } }), { chainId: 4663 }), /answered 500/))
  check('a page with no link throws', await throwsLike(() => readOndo(fake({ page: { ok: true, status: 200, text: async () => '# nothing' } }), { chainId: 4663 }), /links no CSV/))
  check('a share that answers HTML (a login page) throws, never parsed as an empty list', await throwsLike(() => readOndo(fake({ csv: { ok: true, status: 200, text: async () => '<!DOCTYPE html><html>' } }), { chainId: 4663 }), /HTML/))
  check('no chain id throws', await throwsLike(() => readOndo(fake(), {}), /chainId/))
}

console.log('asset_class')
{
  check('every issuer read today issues stocks', ['coinbase', 'robinhood', 'ondo', 'dinari', 'xstocks'].every((i) => assetClassOf(i) === 'stock') && Object.keys(ISSUERS).length === 5)
  check('a chain served for verify alone has its own table, and is in none of the price recorder\'s', VERIFY_ONLY_ISSUERS.bsc.primary === 'xstocks' && VERIFY_ONLY_ISSUERS.bsc.co.join() === 'ondo' && VERIFY_ONLY_ISSUERS.constructor === undefined && CO_ISSUERS.bsc === undefined && !Object.values(CO_ISSUERS).flat().includes('xstocks'))
  check('an unknown issuer, or none, is null', assetClassOf('acme') === null && assetClassOf(null) === null && assetClassOf('__proto__') === null)
  check('labels exist for every issuer', Object.keys(ISSUERS).every((i) => ISSUER_LABEL[i] === ISSUERS[i].label))
  check('Ondo is a co-issuer on Robinhood Chain only', CO_ISSUERS.robinhood.join() === 'ondo' && !CO_ISSUERS.base.includes('ondo') && CO_ISSUERS.constructor === undefined)
  check('Dinari is a co-issuer on Base only (08.12)', CO_ISSUERS.base.join() === 'dinari' && !CO_ISSUERS.robinhood.includes('dinari'))
}

console.log('a co-issuer list widens the answer')
{
  const NOW = Date.parse('2026-12-01T12:00:00Z')
  const RH = a(0x21)
  const primary = [{ issuer: 'robinhood', chain_id: 4663, address: RH, symbol: 'EXA', name: 'Example', isin: 'US0000000001', supplied: true, supply_known: false, paused: [], reference: null }]
  const ondo = ondoRecordsOf(csvOf(ROWS), 4663)
  const lists = [{ issuer: 'ondo', records: ondo, at: NOW - 60e3 }]
  const { fresh, stale } = freshCoLists(lists, NOW)
  check('a list read a minute ago is fresh', fresh.length === 1 && stale.length === 0)
  check('a list older than CO_LIST_FRESH_S is not, and is named', freshCoLists([{ ...lists[0], at: NOW - (CO_LIST_FRESH_S + 1) * 1000 }], NOW).stale[0] === 'ondo')
  check('a list never read is not', freshCoLists([{ issuer: 'ondo', records: null, at: null }], NOW).stale[0] === 'ondo')
  // Dinari's rule (10.12): a full read within 24 h, a good length check within the hour, no changed length since.
  const H = 3600e3, dl = (o) => ({ issuer: 'dinari', records: [{ address: a(0x61) }], at: NOW - 20 * H, checked_at: NOW - 10 * 60e3, ...o })
  check('Dinari: read 20 h ago, length-checked 10 min ago: fresh', coListIsFresh(dl(), NOW))
  check('...its last good check over an hour old: not fresh', !coListIsFresh(dl({ checked_at: NOW - H - 1000 }), NOW))
  check('...its full read over 24 h old: not fresh, whatever the checks say', !coListIsFresh(dl({ at: NOW - 24 * H - 1000, checked_at: NOW - 60e3 }), NOW))
  check('...a changed length seen since the read: not fresh', !coListIsFresh(dl({ changed: true }), NOW))
  check('...no confirmed list: never fresh, however recent a check', !coListIsFresh(dl({ records: null, at: null, checked_at: NOW }), NOW) && !coListIsFresh(dl({ records: null }), NOW))
  check('...a full read counts as a check', coListIsFresh(dl({ at: NOW - 30 * 60e3, checked_at: undefined }), NOW))
  check('Ondo has no check: read within the hour is fresh, as before', coListCheck('ondo') === null && coListIsFresh({ issuer: 'ondo', records: [], at: NOW - 59 * 60e3 }, NOW) && !coListIsFresh({ issuer: 'ondo', records: [], at: NOW - 61 * 60e3 }, NOW))
  check('an exact address matches, a symbol never does', coListingOf(a(0x11).toUpperCase().replace('0X', '0x'), fresh)?.issuer === 'ondo' && coListingOf(a(0x99), fresh) === null)

  const v = (address, impostor = null) => verifyToken({ chain: 'robinhood', issuer: 'robinhood', address, records: primary, registryAt: NOW - 60e3, now: NOW, impostor }).body
  const listedPrimary = withCoListing(v(RH), { chain: 'robinhood', fresh, stale, now: NOW })
  check('the primary answer is kept when the primary list has the address', listedPrimary.listed && listedPrimary.issuer === 'robinhood' && listedPrimary.asset_class === 'stock')
  check('...and the co-issuer list is named among those checked', listedPrimary.registries_checked.join(',') === 'robinhood:robinhood,ondo:robinhood')

  // A copy of the primary's symbol would be flagged by a collector that knows one issuer per chain.
  const imp = { kind: 'registry_name', registry_symbol: 'EXA', registry_address: RH }
  const before = v(a(0x11), imp)
  check('without the co-issuer the token reads as not listed, a look-alike', before.listed === false && before.impostor && before.asset_class === null)
  const co = withCoListing(before, { chain: 'robinhood', fresh, stale, now: NOW })
  check('with it: listed, by Ondo, a stock', co.listed === true && co.issuer === 'ondo' && co.asset_class === 'stock' && co.symbol === 'EXAon' && co.isin === 'US0000000001')
  check('the look-alike labels are dropped: the issuer\'s own list names the address', co.impostor === null && co.issuer_like_address === null && co.delisted_at === null)
  check('minted is unknown (the list reports no supply); co_registry_age_s is its list\'s age', co.minted === null && co.minted_basis === 'not_reported' && co.co_registry_age_s === 60)
  check('registry_age_s stays the primary list\'s', co.registry_age_s === before.registry_age_s)

  const none = withCoListing(v(a(0x99)), { chain: 'robinhood', fresh, stale, now: NOW })
  check('an address on neither list: not listed, against both lists', none.listed === false && none.registries_checked.length === 2 && none.co_registries_unavailable.length === 0)
  const old = withCoListing(v(a(0x11)), { chain: 'robinhood', fresh: [], stale: ['ondo'], now: NOW })
  check('with the co-issuer list stale: not listed against the primary alone, and the stale list is named', old.listed === false && old.registries_checked.join(',') === 'robinhood:robinhood' && old.co_registries_unavailable[0] === 'ondo:robinhood')
}

console.log('the passport')
{
  const NOW = Date.parse('2026-12-01T12:00:00Z')
  const ondo = ondoRecordsOf(csvOf(ROWS), 4663)
  const p = buildPassport({ address: a(0x11), chainId: 4663, registry: ondo, now: NOW })
  check('a co-issuer record: in_registry, issuer ondo, asset_class stock', p.in_registry === true && p.issuer.name === 'ondo' && p.asset_class === 'stock')
  check('no price and no readings are said, never filled', p.reference === null && p.notes.includes('no_reference') && p.notes.includes('no_readings') && p.issuer.minted === null)
  const q = buildPassport({ address: a(0x99), chainId: 4663, registry: ondo, now: NOW })
  check('an address on no list: asset_class null', q.in_registry === false && q.asset_class === null)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
