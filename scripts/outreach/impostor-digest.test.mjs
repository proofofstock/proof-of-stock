// @ts-check
// scripts/outreach/impostor-digest.test.mjs: the weekly Impostor Report digest drafts. Pins:
//   - every figure comes from the answer handed in (nothing written into the script), with the day stamped;
//   - a chain not read is named and left out of the figures, never counted as zero;
//   - the posts carry our words, the figures and cashtags only, and fit an X post; "since last week" from the last issue;
//   - English only: no other language is drafted (owner, 18.12: no Russian on POS);
//   - the cards are drawn at 1200 × 675 and 1080 × 1080; the script and this test pass tsc.
//
// Synthetic answers only. Run: node scripts/outreach/impostor-digest.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { digestOf, topFromPage, listedFromPage, postOf, EN, deltaOf, cardHtml, previousOf, usd, floor2, writeIssue, insideRepo, MAX_LIST_AGE_MS, BUYERS_METHOD } from './impostor-digest.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + String(detail) : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-17T14:00:00Z')
// The answer as the site gives it now (22.12): published, new_last_7_days, the 14-day window beside it, the distinct flags.
const chain = (/** @type {number} */ k) => ({ generated_at: `2026-12-17T1${k}:00:00Z`, listed: 100 * k + 1, published: 100 * k, new_last_7_days: 10 * k, window_days: 14, in_window: 15 * k, bought: { buyers: 20 * k, buyers_distinct: true, likely_real_buyers: 5 * k, likely_real_distinct: true, likely_real_usd: 1000.5 * k, likely_real_pending: 0, reading_history: 0, as_of: `2026-12-17T1${k}:30:00Z` } })
/** One chain with its bought block changed. @param {number} k @param {Record<string, unknown>} b */
const withBought = (k, b) => ({ ...chain(k), bought: { ...chain(k).bought, ...b } })
const API = { chains: { base: chain(2), robinhood: chain(1) } }
const PAGE = '<button data-share-text="Impostor Report: 300 contracts pose as issuer stock tokens on Base. Most copied: $GME $NVDA $AAPL. Check the contract, not the name." hidden>'

console.log('the figures')
{
  const top = topFromPage(PAGE)
  check('the most copied come from the page\'s own share text, as cashtags', top.join(' ') === '$GME $NVDA $AAPL')
  check('a page without the sentence gives none', topFromPage('<html></html>').length === 0)
  check('the sentence anywhere else on the page (a creator\'s text) is never read', topFromPage('<td>Most copied: $SCAM.</td>').length === 0)
  const d = digestOf(API, top, NOW, { builtAt: NOW })
  check('summed over the chains read, with the day and the oldest list time', d.listed === 300 && d.week === 30 && d.realUsd === 3001.5 && d.date === '2026-12-17' && d.generatedAt === '2026-12-17T11:00:00Z' && d.read.join() === 'base,robinhood' && d.boughtAsOf === '2026-12-17T11:30:00Z' && d.readingHistory === 0)
  check('the count is the published one (after the issuer gate), never the list file\'s own', d.listed === 300 && !digestOf({ chains: { base: { ...chain(2), listed: 5 } } }, [], NOW, { builtAt: NOW, chains: ['base'] }).listed.toString().startsWith('5'))
  let noPub = ''
  try { digestOf({ chains: { base: { ...chain(2), published: undefined } } }, [], NOW, { builtAt: NOW, chains: ['base'] }) } catch (e) { noPub = String(e) }
  check('an answer without the published count refuses the build, never reads the file\'s count', noPub.includes('no published count'), noPub)
  // Outside audit, 17.12: a wallet on both chains would be counted twice by a sum; the largest chain's is a lower bound.
  check('buyers are never summed across chains: the largest chain\'s, a lower bound', d.buyers === 40 && d.realBuyers === 10)
  const buys = digestOf({ chains: { base: { ...chain(2), bought: { ...chain(2).bought, buyers_distinct: false } }, robinhood: chain(1) } }, [], NOW, { builtAt: NOW })
  check('a chain that counts buys, not wallets: no buyer count at all, the dollars still', buys.buyers === null && buys.realBuyers === null && buys.realUsd === 3001.5 && !postOf(EN, buys, null, 'L').includes('buyers') && !cardHtml(buys, 'x', 'h').includes('likely real buyers on'))
  // S1, review 22.12: a flag the answer lacks is "not distinct", never "yes".
  const noFlag = digestOf({ chains: { base: withBought(2, { buyers_distinct: undefined }), robinhood: chain(1) } }, [], NOW, { builtAt: NOW })
  check('a missing buyers_distinct is not distinct: no buyer count', noFlag.buyers === null && noFlag.realBuyers === null && noFlag.buyersDistinct === false && noFlag.realUsd === 3001.5)
  // B1, review 22.12: a look-alike read again, its likely real buyers summed per look-alike: a wallet in two is two.
  const pending = digestOf({ chains: { base: withBought(2, { likely_real_distinct: false, likely_real_pending: 1, likely_real_buyers: 999 }), robinhood: chain(1) } }, [], NOW, { builtAt: NOW })
  check('likely real buyers not distinct: no "at least N likely real buyers", and the dollars kept in the summary but said nowhere', pending.realBuyers === null && pending.buyers === 40 && pending.realUsd === 3001.5 && !postOf(EN, pending, null, 'L').includes('999') && !postOf(EN, pending, null, 'L').includes('likely real buyers paid') && !postOf(EN, pending, null, 'L').includes(usd(3001.5)) && !cardHtml(pending, 'x', 'h').includes('999') && !cardHtml(pending, 'x', 'h').includes(usd(3001.5)), postOf(EN, pending, null, 'L'))
  check('...and a missing likely_real_distinct is the same', digestOf({ chains: { base: withBought(2, { likely_real_distinct: undefined }), robinhood: chain(1) } }, [], NOW, { builtAt: NOW }).realBuyers === null)
  // A chain with 1 or 2 bought look-alikes publishes no totals: no buyer figure for the issue at all, said why.
  const few = digestOf({ chains: { base: chain(2), robinhood: { ...chain(1), bought: { fewer_than: 3, note: 'x', as_of: '2026-12-17T11:30:00Z' } } } }, [], NOW, { builtAt: NOW })
  check('a chain with too few bought look-alikes: no buyer figure for the issue, and the reason kept', few.realUsd === null && few.realBuyers === null && few.buyers === null && String(few.boughtLeftOut).includes('1 or 2'))
  // S5: the buyers' counts are a step of their own, and judged by their own time.
  const stale = digestOf({ chains: { base: withBought(2, { as_of: '2026-12-10T00:00:00Z' }), robinhood: chain(1) } }, [], NOW, { builtAt: NOW })
  check('buyers\' counts older than the list allows: no buyer figure, the list still read, the reason kept', stale.read.length === 2 && stale.realUsd === null && stale.realBuyers === null && stale.buyers === null && String(stale.boughtLeftOut).includes('older'))
  const undated = digestOf({ chains: { base: withBought(2, { as_of: undefined }), robinhood: chain(1) } }, [], NOW, { builtAt: NOW })
  check('...and buyers\' counts with no time are stale too, said as such', undated.realUsd === null && String(undated.boughtLeftOut).includes('no time'), String(undated.boughtLeftOut))
  check('the dollars kept in the summary are a floor, never rounded up', digestOf({ chains: { base: withBought(2, { likely_real_usd: 1234.567 }) } }, [], NOW, { builtAt: NOW, chains: ['base'] }).realUsd === 1234.56)
  // S7: a figure that is no count, or a week larger than the list, is a broken answer.
  for (const [what, api, why] of /** @type {[string, any, string][]} */ ([
    ['a negative count', { chains: { base: { ...chain(2), published: -5 } } }, 'no published count'],
    ['a fraction of a look-alike', { chains: { base: { ...chain(2), new_last_7_days: 7.5 } } }, 'new_last_7_days is not a whole number'],
    ['more flagged this week than published', { chains: { base: { ...chain(2), new_last_7_days: 201 } } }, 'more flagged this week than published'],
    ['negative dollars', { chains: { base: withBought(2, { likely_real_usd: -1 }) } }, 'likely_real_usd is not an amount'],
    ['more likely real buyers than buyers', { chains: { base: withBought(2, { likely_real_buyers: 41 }) } }, 'more likely real buyers than buyers'],
    ['a count given as text', { chains: { base: withBought(2, { buyers: '40' }) } }, 'bought.buyers is not a whole number'],
  ])) {
    let refused = ''
    try { digestOf(api, [], NOW, { builtAt: NOW, chains: ['base'] }) } catch (e) { refused = String(e) }
    check(`${what} refuses the build, saying why`, refused.includes(why), refused)
  }
  // S6: the list is rebuilt hourly; ten hours old is a broken timer, not this week's news.
  check('a list ten hours old is not read', digestOf({ chains: { base: { ...chain(2), generated_at: new Date(NOW - 10 * 3600e3).toISOString() } } }, [], NOW, { builtAt: NOW, chains: ['base'] }).read.length === 0 && MAX_LIST_AGE_MS <= 6 * 3600e3)
  check('...nor buyers\' counts ten hours old', digestOf({ chains: { base: withBought(2, { as_of: new Date(NOW - 10 * 3600e3).toISOString() }) } }, [], NOW, { builtAt: NOW, chains: ['base'] }).realUsd === null)
  // Every chain is judged on its own age, against the real build time (48 h), and every chain the site serves is expected.
  const old = digestOf({ chains: { base: chain(2), robinhood: { ...chain(1), generated_at: '2026-11-26T11:00:00Z' } } }, [], NOW, { builtAt: NOW })
  check('a chain whose list is three weeks old is not read: named, left out', old.read.join() === 'base' && old.unread.join() === 'robinhood' && old.listed === 200)
  check('...judged against the build time, not the --date day', digestOf(API, [], Date.parse('2026-12-10T12:00:00Z'), { builtAt: NOW + MAX_LIST_AGE_MS + 3600e3 }).read.length === 0)
  check('a chain with no time at all is not read', digestOf({ chains: { base: chain(2), robinhood: { ...chain(1), generated_at: undefined } } }, [], NOW, { builtAt: NOW }).unread.join() === 'robinhood')
  const gone = digestOf({ chains: { base: chain(2) } }, [], NOW, { builtAt: NOW })
  check('a chain the answer leaves out is named as not read', gone.unread.join() === 'robinhood' && postOf(EN, gone, null, 'L').includes('Robinhood Chain: not read, not counted.'))
  const half = digestOf({ chains: { base: chain(2), robinhood: { error: 'not read' } } }, top, NOW, { builtAt: NOW })
  check('a chain not read is named and left out, never a zero', half.unread.join() === 'robinhood' && half.listed === 200 && half.realBuyers === 10)
  // The week is new_last_7_days from every chain read; the old 7-day window is no longer read, alone or mixed.
  const oldShape = (/** @type {number} */ k, /** @type {number} */ days) => ({ ...chain(k), new_last_7_days: undefined, window_days: days, in_window: 10 * k })
  let oldOnly = ''
  try { digestOf({ chains: { base: oldShape(2, 7), robinhood: oldShape(1, 7) } }, [], NOW, { builtAt: NOW }) } catch (e) { oldOnly = String(e) }
  check('no new_last_7_days: no issue, the old 7-day window is not read', oldOnly.includes('no new_last_7_days'), oldOnly)
  let mixed = ''
  try { digestOf({ chains: { base: { ...chain(2), window_days: 7 }, robinhood: oldShape(1, 7) } }, [], NOW, { builtAt: NOW }) } catch (e) { mixed = String(e) }
  check('one chain by new_last_7_days and one by the old window: never summed', mixed.includes('no new_last_7_days'), mixed)
  const extra = digestOf({ chains: { ...API.chains, '[x](y) $SCAM': chain(3) } }, [], NOW, { builtAt: NOW })
  check('a chain this digest does not know is not counted, only named aside', extra.listed === 300 && extra.ignored?.join() === '[x](y) $SCAM' && !postOf(EN, extra, null, 'L').includes('SCAM'))
  check('the most copied once each', digestOf(API, ['$GME', '$GME', '$NVDA'], NOW, { builtAt: NOW }).top.join() === '$GME,$NVDA')
  check('the page\'s own count from its share text', listedFromPage(PAGE) === 300 && listedFromPage('<b data-share-text="Impostor Report: 7,431 contracts pose as x">') === 7431 && listedFromPage('<p>Impostor Report: 9 contracts pose </p>') === null)
  check('a cashtag that is not a ticker is dropped', digestOf(API, ['$GME', 'scam<b>', '$NVDA'], NOW, { builtAt: NOW }).top.join() === '$GME,$NVDA')
  // N4, review 22.12: two figures, down, so an "at least" still holds when a few buyers are reclassified that day.
  check('dollars in short, two figures: $2.5M, $840K, $9.4K, $950, $1.2B', usd(2531234) === '$2.5M' && usd(842000) === '$840K' && usd(9480) === '$9.4K' && usd(950) === '$950' && usd(950.9) === '$950' && usd(1234567890) === '$1.2B', [usd(2531234), usd(842000), usd(1234567890)].join())
  check('rounded down, never up, since each is a lower bound: $990K, $1.9M', usd(999999) === '$990K' && usd(1999999) === '$1.9M' && usd(3799999) === '$3.7M')
  check('counts said as "at least" keep two figures, down: 8,764 is 8,700', floor2(8764) === 8700 && floor2(8701) === 8700 && floor2(99) === 99 && floor2(1999) === 1900)
  let neg = ''
  try { usd(-5) } catch (e) { neg = String(e) }
  check('no "$-5": a negative amount is refused', neg.includes('RangeError'))
  check('six most copied, or a ticker with a hyphen, still read', topFromPage('<b data-share-text="Impostor Report: x. Most copied: $A $B $C $D $E $BRK-B." hidden>').length === 6)
}

console.log('the posts')
{
  const d = digestOf(API, ['$GME', '$NVDA'], NOW, { builtAt: NOW })
  const en = postOf(EN, d, null, 'https://proofofstock.com/impostors')
  check('English with the link and the cashtags', en.startsWith('Impostor Report as of Dec 17') && en.includes('Most copied: $GME $NVDA') && en.endsWith('https://proofofstock.com/impostors'), en)
  // S6: the oldest data in the issue, its time said in the post.
  check('the post says the time of its oldest data, as of the oldest list', en.startsWith('Impostor Report as of Dec 17, 11:00 UTC\n'), en.split('\n')[0])
  check('...that day\'s, when the data is from the day before', postOf(EN, { ...d, generatedAt: '2026-12-16T23:40:00Z' }, null, 'L').startsWith('Impostor Report as of Dec 16, 23:40 UTC\n'))
  check('...or the buyers\' counts, when they are older than the lists', postOf(EN, { ...d, boughtAsOf: '2026-12-17T10:05:00Z' }, null, 'L').startsWith('Impostor Report as of Dec 17, 10:05 UTC\n'))
  // S8: what is measured is when we first flagged it, the page's words.
  check('the figures as the site gives them, the week as first flagged', en.includes('300 look-alike stock tokens on Base and Robinhood Chain, 30 flagged this week; none authorized.') && en.includes('\n10+ likely real buyers paid $3K+ for them.') && !en.includes('new this week'), en)
  check('a lower bound of buyers is said in two figures', postOf(EN, { ...d, realBuyers: 8764, realUsd: 3456789 }, null, 'L').includes('\n8,700+ likely real buyers paid $3.4M+ for them.'))
  let tooLong = ''
  try { postOf(EN, d, null, 'L', { limit: 60 }) } catch (e) { tooLong = String(e) }
  check('a post still too long with nothing left to drop is refused, never cut by X', tooLong.includes('characters'), tooLong)
  // The owner's frame (17.12), in the token pages' word (pos-search, #605): a look-alike is not authorized by the issuer.
  check('the post says the look-alikes are not authorized, and asks to buy what the issuer authorized', en.includes('; none authorized.') && en.includes('Buy what its issuer authorized: https://proofofstock.com/impostors') && !en.includes('Check the contract, not the name'), en)
  const cardWords = cardHtml(d, 'x', 'proofofstock.com')
  check('the card says the same: not authorized by their issuers, buy what its issuer authorized', cardWords.includes('not authorized by their issuers') && cardWords.includes('Buy what its issuer authorized.') && cardWords.includes('Look-alikes, none authorized') && !cardWords.includes('Check the contract, not the name'))
  check('fits an X post (a link counts 23)', en.replace('https://proofofstock.com/impostors', 'x'.repeat(23)).length <= 280, en.length)
  // Wallets are the largest chain's: "+N buyers" only between issues of one chain each, counted the same way.
  const one = digestOf({ chains: { base: API.chains.base } }, ['$GME'], NOW, { builtAt: NOW, chains: ['base'] })
  const prev = { ...one, date: '2026-12-10', realUsd: one.realUsd == null ? null : one.realUsd - 2001.5, realBuyers: (one.realBuyers ?? 0) - 5, buyers: 40, listed: 250 }
  const delta = deltaOf(one, prev)
  check('since the last issue: the dollars and buyers added', delta?.realUsd === 2001.5 && delta.realBuyers === 5 && postOf(EN, one, delta, 'L').includes(', +5 buyers.'), postOf(EN, one, delta, 'L'))
  // S4: while a purchase history is still being read back, the growth is partly old purchases: no "since".
  const reading = deltaOf({ ...one, readingHistory: 2 }, prev)
  check('history still being read in this issue: no "since" for dollars or buyers', reading?.realUsd === null && reading.realBuyers === null && !postOf(EN, one, reading, 'L').includes('Since'))
  check('...nor in the last one, nor in one that did not say (before 22.12)', deltaOf(one, { ...prev, readingHistory: 1 })?.realUsd === null && deltaOf(one, { ...prev, readingHistory: undefined })?.realUsd === null)
  check('no "since" from an issue not earlier than this one, or forced under another day', deltaOf(one, { ...prev, date: '2026-12-24' }) === null && deltaOf(one, { ...prev, date: one.date }) === null && deltaOf(one, { ...prev, forced: true }) === null)
  const two = deltaOf(d, { ...d, date: '2026-12-10', realUsd: 1000, realBuyers: 5 })
  check('two chains read: the dollars may change, but no "+N buyers" (overlap moves the largest chain\'s count either way)', two?.realBuyers === null && two.buyers === null && !postOf(EN, d, two, 'L').includes('buyers.'))
  check('an issue counted another way (no method: a sum) is no base for "+N buyers"', deltaOf(one, { ...prev, buyersMethod: undefined })?.realBuyers === null && one.buyersMethod === BUYERS_METHOD)
  check('the build time is the real clock unless a test gives one', digestOf({ chains: { base: { ...API.chains.base, generated_at: new Date(Date.now() - 3600e3).toISOString() } } }, [], Date.parse('2026-12-01T12:00:00Z'), { chains: ['base'] }).read.join() === 'base' && digestOf({ chains: { base: { ...API.chains.base, generated_at: '2026-11-01T00:00:00Z' } } }, [], Date.parse('2026-11-01T12:00:00Z'), { chains: ['base'] }).read.length === 0)
  check('a list dated a day ahead of the build is not read', digestOf({ chains: { base: { ...API.chains.base, generated_at: new Date(NOW + 86400e3).toISOString() } } }, [], NOW, { builtAt: NOW, chains: ['base'] }).read.length === 0)
  check('the oldest list time by the clock, not by the letters', digestOf({ chains: { base: { ...API.chains.base, generated_at: new Date(NOW - 3600e3).toISOString() }, robinhood: { ...API.chains.robinhood, generated_at: new Date(NOW - 7200e3).toISOString().replace('Z', '+00:00') } } }, [], NOW, { builtAt: NOW }).generatedAt === new Date(NOW - 7200e3).toISOString().replace('Z', '+00:00'))
  check('fewer buyers than last time: no "since" line, never "+-3"', !postOf(EN, d, { ...(delta || { since: '2026-12-10', listed: 0, buyers: 0, realUsd: 10 }), realBuyers: -3 }, 'L').includes('Since'))
  check('one likely real buyer, or none paid: no "at least N buyers" line, and no "$0+" lead', !postOf(EN, { ...d, realBuyers: 1 }, null, 'L').includes('likely real buyers paid') && !cardHtml({ ...d, realUsd: 0 }, 'x', 'h').includes('$0+'))
  check('no "since" between issues that read different chains, either way', deltaOf({ ...one, read: ['base', 'robinhood'] }, prev) === null && deltaOf(one, { ...prev, read: ['base', 'robinhood'] }) === null)
  const half = digestOf({ chains: { base: chain(2), robinhood: { error: 'x' } } }, [], NOW, { builtAt: NOW })
  const long = postOf(EN, { ...half, top: ['$GOOGL', '$NVDA', '$AAPL'], listed: 12345, week: 1234, realBuyers: 12345, realUsd: 12345678 }, { since: '2026-12-10', listed: 1, buyers: 1, realBuyers: 999, realUsd: 999999 }, 'https://proofofstock.com/impostors')
  check('a long week still fits an X post: the "since" line goes first', long.replace('https://proofofstock.com/impostors', 'x'.repeat(23)).length <= 280 && !long.includes('Since'), long.length)
  check('a chain not read is said in the post', postOf(EN, half, null, 'L').includes('Robinhood Chain: not read, not counted.'))
  // The longest post a week can make: one chain read under the longest name, five-figure counts, the other chain named.
  const wide = digestOf({ chains: { base: { error: 'x' }, robinhood: { ...chain(1), published: 88888, new_last_7_days: 8888, in_window: 9999, bought: { ...chain(1).bought, buyers: 99999, likely_real_buyers: 77777, likely_real_usd: 3456789012 } } } }, ['$GOOGL', '$NVDA', '$AAPL'], NOW, { builtAt: NOW })
  const widePost = postOf(EN, wide, { since: '2026-12-10', listed: 1, buyers: 1, realBuyers: 999, realUsd: 999999 }, 'https://proofofstock.com/impostors')
  // A usual week, both chains read with four-figure counts: the cashtags still fit beside every figure (they carry the reach).
  const usual = { ...d, listed: 8888, week: 888, realBuyers: 8888, realUsd: 8888888, top: ['$GOOGL', '$NVDA', '$AAPL'] }
  check('a usual week keeps the most copied and the as-of time', postOf(EN, usual, null, 'https://proofofstock.com/impostors').includes('Most copied: $GOOGL $NVDA $AAPL'), postOf(EN, usual, null, 'https://proofofstock.com/impostors'))
  check('the longest week still fits, keeping every figure and the chain not read', widePost.includes('77,000+ likely real buyers paid $3.4B+') && widePost.includes('Base: not read, not counted.') && widePost.includes('88,888'), widePost)
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'digest-'))
  try {
    fs.mkdirSync(path.join(out, '2026-12-10')); fs.writeFileSync(path.join(out, '2026-12-10', 'summary.json'), JSON.stringify(prev))
    fs.mkdirSync(path.join(out, '2026-12-17')); fs.writeFileSync(path.join(out, '2026-12-17', 'summary.json'), JSON.stringify(d))
    check('the last issue is the newest one before this day', previousOf(out, '2026-12-17')?.date === '2026-12-10' && previousOf(out, '2026-12-10') === null)
    fs.mkdirSync(path.join(out, '2026-12-14')); fs.writeFileSync(path.join(out, '2026-12-14', 'summary.json'), JSON.stringify({ ...prev, date: '2026-12-14', forced: true }))
    fs.mkdirSync(path.join(out, '2026-12-15')); fs.writeFileSync(path.join(out, '2026-12-15', 'summary.json'), JSON.stringify({ ...prev, date: '2026-12-03' }))
    check('...skipping an issue forced under another day, or one whose date is not its folder\'s', previousOf(out, '2026-12-17')?.date === '2026-12-10')
  } finally { fs.rmSync(out, { recursive: true, force: true }) }
}

console.log('the cards')
{
  const d = digestOf(API, ['$GME'], NOW, { builtAt: NOW })
  const x = cardHtml(d, 'x', 'proofofstock.com'), sq = cardHtml(d, 'square', 'proofofstock.com')
  check('X: 1200 × 675; square: 1080 × 1080', x.includes('width: 1200px; height: 675px') && sq.includes('width: 1080px; height: 1080px'))
  check('the lead is what likely real buyers paid, a lower bound, on the chains named; the date and time are stamped', x.includes('$3K+') && x.includes('at least 10 likely real buyers on Base and Robinhood Chain') && x.includes('WEEK TO DEC 17 2026') && x.includes('AS OF 11:00 UTC') && x.includes('proofofstock.com/impostors'))
  check('the week\'s tile in the page\'s words', x.includes('Flagged in the last 7 days') && !x.includes('New in the last 7 days'))
  const bare = cardHtml({ ...d, buyers: null, realBuyers: null }, 'x', 'h')
  check('a figure the issue lacks is no tile: never "n/a" on the card', !bare.includes('n/a') && !bare.includes('Buyer wallets') && bare.includes('repeat(2, 1fr)'))
  check('a hostile word is escaped, never markup', !cardHtml({ ...d, top: ['<script>'] }, 'x', 'h').includes('<script>'))
}

console.log('an issue is written whole, once')
{
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'digest-out-'))
  try {
    const d = digestOf(API, ['$GME'], NOW, { builtAt: NOW })
    /** @type {string[]} */
    const order = []
    const draw = (/** @type {any} */ _d, /** @type {string} */ dir) => { for (const f of ['card-x.png', 'card-square.png']) { fs.writeFileSync(path.join(dir, f), Buffer.alloc(2000)); order.push(f) } check('the cards are drawn before summary.json exists', !fs.existsSync(path.join(dir, 'summary.json'))) }
    const dir = writeIssue({ d, out, origin: 'https://proofofstock.com', draw })
    check('written into <out>/<date>, every file, no draft left over', dir === path.join(out, '2026-12-17') && ['post-en.md', 'card-x.png', 'card-square.png', 'summary.json'].every((f) => fs.existsSync(path.join(dir, f))) && !fs.readdirSync(out).some((f) => f.startsWith('.draft')))
    check('English only: the issue holds the English post and no other language (owner, 18.12)', fs.readdirSync(dir).filter((f) => f.startsWith('post-')).join() === 'post-en.md')
    let refused = ''
    const drawsBefore = order.length
    try { writeIssue({ d: { ...d, listed: 1 }, out, origin: 'https://proofofstock.com', draw }) } catch (e) { refused = String(e) }
    check('an issue already there is refused before any drawing (a --date typo never rewrites last week)', refused.includes('already holds an issue') && order.length === drawsBefore && JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')).listed === 300)
    writeIssue({ d: { ...d, listed: 7 }, out, origin: 'https://proofofstock.com', draw, replace: true })
    check('...and replaced whole only with --replace', JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')).listed === 7)
    let failedDraw = ''
    try { writeIssue({ d: { ...d, date: '2026-12-24' }, out, origin: 'https://proofofstock.com', draw: () => { throw new Error('no browser') } }) } catch (e) { failedDraw = String(e) }
    // A second run that finished first: its issue appears while this one draws. Never deleted, never overwritten.
    let raced = ''
    try { writeIssue({ d: { ...d, date: '2026-12-31', listed: 2 }, out, origin: 'https://proofofstock.com', draw: (a, b) => { draw(a, b); fs.mkdirSync(path.join(out, '2026-12-31')); fs.writeFileSync(path.join(out, '2026-12-31', 'summary.json'), '{"listed":1}') } }) } catch (e) { raced = String(e) }
    check('an issue that appeared while this one drew is kept, not deleted', raced.includes('already holds an issue') && fs.readFileSync(path.join(out, '2026-12-31', 'summary.json'), 'utf8') === '{"listed":1}' && !fs.readdirSync(out).some((f) => f.startsWith('.draft')))
    let keptOld = ''
    try { writeIssue({ d: { ...d, listed: 9 }, out, origin: 'https://proofofstock.com', replace: true, draw: () => { throw new Error('no browser') } }) } catch (e) { keptOld = String(e) }
    check('--replace with a card not drawn keeps the approved issue as it was', keptOld.includes('no browser') && JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')).listed === 7 && !fs.readdirSync(out).some((f) => f.startsWith('.old') || f.startsWith('.draft')))
    check('a card not drawn: no issue folder, no summary, no draft left', failedDraw.includes('no browser') && !fs.existsSync(path.join(out, '2026-12-24')) && !fs.readdirSync(out).some((f) => f.startsWith('.draft')))
  } finally { fs.rmSync(out, { recursive: true, force: true }) }
  const root = fileURLToPath(new URL('../..', import.meta.url))
  check('--out inside the repository is refused, whatever the case of the letters on Windows', insideRepo(path.join(root, 'x'), root) && insideRepo(path.join(root.toUpperCase(), 'x'), root, 'win32') && !insideRepo(os.tmpdir(), root))
  check('...and a sibling whose name starts with the repository\'s is not inside it', !insideRepo(root.replace(/[\\/]+$/, '') + '-x', root))
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL('./impostor-digest.mjs', import.meta.url)), '--origin', 'http://127.0.0.1:9', '--out', path.join(root, 'drafts-here')], { encoding: 'utf8', timeout: 30000 })
  check('the command refuses --out inside the repository before it reads anything', ran.status === 1 && ran.stderr.includes('never go inside the repository') && !fs.existsSync(path.join(root, 'drafts-here')), ran.stderr)
  const card = cardHtml(digestOf({ chains: { base: chain(2), robinhood: { error: 'x' } } }, [], NOW, { builtAt: NOW }), 'x', 'h')
  check('the card names a chain not read, as the post does', card.includes('Robinhood Chain not read: not counted'))
}

console.log('typed')
{
  // The type check itself is scripts/typecheck.test.mjs: one tsc run over every file that opts in.
  const files = ['./impostor-digest.mjs', './impostor-digest.test.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)))
  for (const f of files) check(`${path.basename(f)} opts in with // @ts-check`, fs.readFileSync(f, 'utf8').startsWith('// @ts-check\n'))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
