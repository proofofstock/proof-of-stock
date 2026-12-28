// scripts/stocks/lookalike-rules.test.mjs: which tokens of BNB Chain and Solana are look-alikes, and which are never called
// one: the issuer's own, another issuer's, a wrapped one, an ordinary word. Made-up companies and addresses only.
//
// Run: node scripts/stocks/lookalike-rules.test.mjs
import { stopAtExpect } from '../lib/stop-at-expect.mjs'
import { encodeKey, decodeKey } from '../../evm/core/stocks/base58.mjs'
import { COMMON_WORD_TICKERS, BRAND_WORD_TICKERS } from '../../evm/core/stocks/impostor.mjs'
import { addressOn, bookOf, judge, stockOf, MORE_WORD_TICKERS, WORD_COMPANIES, PUBLISHED_ELSEWHERE } from './lookalike-rules.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail === undefined ? '' : ': ' + JSON.stringify(detail).slice(0, 300))
  console.log(line); stopAtExpect(line)
}
const hex = (b) => '0x' + b.repeat(20)
const key = (n) => encodeKey(new Uint8Array(32).fill(n))
/** The key with the case of one letter changed, still a key. */
const flipped = (k) => {
  for (let i = 5; i < k.length; i++) {
    const c = k[i], d = c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase(), t = k.slice(0, i) + d + k.slice(i + 1)
    if (d !== c && decodeKey(t)) return t
  }
  throw new Error('no letter of this key has another case')
}
const x = (address, ticker, company) => ({ issuer: 'xstocks', address, symbol: ticker + 'x', name: `${company} xStock`, underlying_symbol: ticker })
const on = (address, ticker, company) => ({ issuer: 'ondo', address, symbol: ticker + 'on', name: `${company} (Ondo Tokenized)`, underlying_symbol: ticker })
const bsc = bookOf('bsc', [x(hex('a1'), 'ZQXW', 'Zorblatt'), x(hex('a2'), 'QF', 'Quillfeather Motors'), x(hex('a3'), 'SOLV', 'Solv'), on(hex('b1'), 'ZQXW', 'Zorblatt'),
  { issuer: 'ondo', address: hex('b2'), symbol: 'ZFUNDon', name: 'Ondo Zed Portfolio', underlying_symbol: '-' }])
const sol = bookOf('solana', [x(key(11), 'ZQXW', 'Zorblatt'), x(key(12), 'QFM', 'Quillfeather Motors')])
const words = bookOf('solana', [x(key(21), 'TGT', 'Target'), x(key(22), 'GAP', 'Gap'), x(key(23), 'SHEL', 'Shell'), x(key(24), 'V', 'Visa')])
const kind = (book, symbol, name, address = book.chain === 'solana' ? key(99) : hex('ee')) => { const j = judge(book, { address, symbol, name }); return j === null ? null : 'match' in j ? j.match.kind : 'aside:' + j.aside }

console.log('the stock behind a listed token')
check('the ticker and the company come from the issuer\'s own symbol and name, without its endings', JSON.stringify(stockOf(x(hex('a1'), 'ZQXW', 'Zorblatt'))) === '{"ticker":"ZQXW","company":"Zorblatt"}' && stockOf(on(hex('b1'), 'ZQXW', 'Zorblatt')).company === 'Zorblatt')
check('a token of no one stock has none', stockOf({ issuer: 'ondo', address: hex('b2'), symbol: 'ZUSDon', name: 'Ondo Dollar', underlying_symbol: '-' }) === null)

console.log('what is a look-alike')
check('the issuer\'s exact symbol, whatever the name', kind(bsc, 'ZQXWx', 'anything') === 'registry_symbol' && kind(bsc, 'ZQXWon', 'anything') === 'registry_symbol')
check('the issuer\'s way of naming over a listed company', kind(bsc, 'FOO', 'Zorblatt xStock') === 'issuer_name_suffix' && kind(bsc, 'FOO', 'Zorblatt (Ondo Tokenized)') === 'issuer_name_suffix')
check('...and not over a company no list names', kind(bsc, 'FOO', 'Nobody Knows xStock') === null)
check('the company\'s whole name', kind(sol, 'FOO', 'Quillfeather Motors') === 'registry_name' && kind(sol, 'ZQXW', 'Zorblatt') === 'registry_name')
check('the ticker as both name and symbol', kind(sol, 'ZQXW', 'ZQXW') === 'name_and_symbol')
check('a letter drawn like a Latin one does not hide it', kind(sol, 'ZQ\u0425W', 'ZQ\u0425W') === 'name_and_symbol')
check('it says which listed token it was matched with', (() => { const { match: m } = judge(sol, { address: key(99), symbol: 'ZQXW', name: 'ZQXW' }); return m.ticker === 'ZQXW' && m.listed_symbol === 'ZQXWx' && m.listed_address === key(11) && m.issuer === 'xstocks' })())

console.log('what is not')
check('a borrowed ticker alone is set aside, as on Base', kind(sol, 'ZQXW', 'Zed The Dog') === 'aside:borrowed_ticker')
check('an ordinary word that is also a ticker', kind(bsc, 'SOLV', 'Solv') === 'aside:borrowed_ticker')
check('...unless a letter of it is another alphabet\'s', kind(bsc, 'S\u041ELV', 'S\u041ELV') !== 'aside:borrowed_ticker')
check('a ticker of two letters with the issuer\'s ending is a word too', kind(bsc, 'QFx', 'some game') === 'aside:borrowed_ticker')
check('...and counts with its company\'s name', kind(bsc, 'QFx', 'Quillfeather Motors') === 'registry_name')
check('a company whose name is an ordinary word is matched by that word alone only as the weakest kind', ['TARGET/Target', 'GAP/Gap', 'SHELL/Shell', 'SHELLY/Shell', 'VISA/Visa'].every((t) => kind(words, ...t.split('/')) === 'company_word'), ['TARGET/Target', 'GAP/Gap', 'SHELL/Shell', 'SHELLY/Shell', 'VISA/Visa'].map((t) => kind(words, ...t.split('/'))))
check('...and is by the word with the share\'s own ticker, its full name, or the issuer\'s naming', kind(words, 'TGT', 'Target') === 'registry_name' && kind(words, 'V', 'Visa') === 'registry_name' && kind(words, 'TARGET', 'Target Corp') === 'registry_name' && kind(words, 'GAP', 'Gap xStock') === 'issuer_name_suffix' && kind(words, 'GAPx', 'Gap') === 'registry_symbol')
check('...nor does a letter of another alphabet hide behind the word', kind(words, 'T\u0410RGET', 'Target') === 'registry_name')
check('the company words are single plain words, and no brand the owner named is one', [...WORD_COMPANIES].every((w) => /^[a-z]{3,}$/.test(w) && !BRAND_WORD_TICKERS.has(w)))
check('...nor is a made-up name or a brand that is no word', !['nvidia', 'tesla', 'uber', 'amazon', 'microsoft', 'intel'].some((w) => WORD_COMPANIES.has(w)))
check('a weak match is set aside for another issuer\'s mark as a strong one is', kind(words, 'TARGET.r', 'Target') === 'company_word' && kind(words, 'TARGETDINARI', 'Target') === 'company_word' && kind(words, 'BACKED TARGET', 'Target') === 'aside:other_issuer')
check('the added words are not on the shared list already, and are written as they are compared', [...MORE_WORD_TICKERS].every((w) => /^[a-z0-9]{4,}$/.test(w) && !COMMON_WORD_TICKERS.has(w)), [...MORE_WORD_TICKERS].filter((w) => COMMON_WORD_TICKERS.has(w)))
check('another issuer\'s token, whose list is not read here', kind(sol, 'ZQXW', 'Zorblatt') === 'registry_name' && kind(sol, 'ZQXWx', 'Zorblatt - Backpack Securities') === 'aside:other_issuer' && kind(bsc, 'ZQXWx', 'Zorblatt Tokenized bStocks') === 'aside:other_issuer')
check('...each of them by its own mark, in the name or the symbol', ['Zorblatt PreStocks', 'Zorblatt Backed', 'Zorblatt Dinari', 'Zorblatt dShares', 'Zorblatt Superstate', 'Zorblatt Opening Bell', 'Zorblatt Remora', 'Zorblatt rStock'].every((n) => kind(bsc, 'ZQXWx', n) === 'aside:other_issuer'))
check('Remora\'s ending on a listed ticker, on Solana where it issued', kind(sol, 'ZQXWr', 'Zorblatt') === 'aside:other_issuer' && kind(bsc, 'ZQXWr', 'Zorblatt') === 'registry_name')
{
  const glxy = bookOf('solana', [x(key(31), 'GLXY', 'Galaxy Digital')]), [own] = PUBLISHED_ELSEWHERE.solana
  check('a share its issuer put out with no mark at all is known by its address, and a copy of it is still found', kind(glxy, 'GLXY', 'Galaxy Digital Inc.', own) === 'aside:listed' && kind(glxy, 'GLXY', 'Galaxy Digital Inc.', flipped(own)) === 'aside:case_changed' && kind(glxy, 'GLXY', 'Galaxy Digital Inc.') === 'registry_name')
  check('the three pinned shares are the ones Superstate names', PUBLISHED_ELSEWHERE.solana.join() === '2HehXG149TXuVptQhbiWAWDjbbuCsXSAtLTB5wc2aajK,7GzQgf6DPo6ZANjnbhe9tNCpkGTv3zqHbsDx74jyQf9,3DBudkWQNbXGAjzEAtpjMKorb76sjozcHCzc8ZtkHDAQ' && PUBLISHED_ELSEWHERE.bsc.length === 0)
  check('...each address in its chain\'s own form', Object.entries(PUBLISHED_ELSEWHERE).every(([c, list]) => list.every((a) => addressOn(c, a) === a)))
}
check('Ondo\'s on Solana, where its list is not read: by its name and by its symbol', kind(sol, 'ZQXWx', 'Zorblatt (Ondo Tokenized)') === 'aside:other_issuer' && kind(sol, 'ZQXWon', 'Zorblatt') === 'aside:other_issuer')
check('...and on BNB Chain, where it is read, the same token is a look-alike', kind(bsc, 'ZQXWon', 'Zorblatt') === 'registry_symbol')
check('a token that says it is wrapped or came over a bridge', kind(sol, 'ZQXWx', 'Zorblatt xStock (Wormhole)') === 'aside:wrapped' && kind(bsc, 'ZQXWx', 'Wrapped Zorblatt') === 'aside:wrapped')
check('...in every word for it that is known', ['Bridged', 'Portal', 'LayerZero', 'Axelar', 'Celer', 'Allbridge', 'deBridge', 'Multichain'].every((w) => kind(bsc, 'ZQXWx', `Zorblatt (${w})`) === 'aside:wrapped'))
check('a token of nothing on the lists', kind(sol, 'FOO', 'Foo Coin') === null && kind(bsc, '', '') === null)

console.log('an address is its chain\'s')
const mixed = '0x' + 'A1'.repeat(20)
check('on BNB Chain a listed address in other letters is the listed token', addressOn('bsc', mixed) === hex('a1') && kind(bsc, 'ZQXWx', 'Zorblatt xStock', addressOn('bsc', mixed)) === 'aside:listed')
check('on Solana an address is kept letter for letter', addressOn('solana', key(11)) === key(11) && addressOn('solana', flipped(key(11))) === flipped(key(11)) && flipped(key(11)) !== key(11))
check('...and a listed one is never its own look-alike', kind(sol, 'ZQXWx', 'Zorblatt xStock', key(11)) === 'aside:listed')
check('...nor when some tool changed its letters', kind(sol, 'ZQXWx', 'Zorblatt xStock', flipped(key(11))) === 'aside:case_changed')
check('an address of the other chain, or none, is no address', addressOn('bsc', key(11)) === null && addressOn('solana', hex('a1')) === null && addressOn('solana', null) === null && addressOn('bsc', '0x12') === null)
check('a token a list named once stays the issuer\'s own', kind(bookOf('solana', [x(key(11), 'ZQXW', 'Zorblatt')], [key(55)]), 'ZQXWx', 'Zorblatt xStock', key(55)) === 'aside:listed')

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
