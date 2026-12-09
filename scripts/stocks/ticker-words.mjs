// scripts/stocks/ticker-words.mjs: the listed tickers of 4+ letters and digits that COMMON_WORD_TICKERS does not hold.
//
// Why (post-deploy audit, 09.12): name_and_symbol publishes a token named just a ticker when the ticker is distinctive
// (impostor.mjs distinctiveTicker). A listed ticker that is an ordinary word (SPOT, GRAB, ALLY) is not: a memecoin calls
// itself that anyway. The word list is made by hand, so a new listing needs a person to read it.
//
// Prints the issuers' public tickers only (no token of anyone else, no dataset row), one line per chain. Read the list;
// a word, a name or a crypto ticker goes into COMMON_WORD_TICKERS. Usage: node scripts/stocks/ticker-words.mjs
import { CHAINS } from './stock-peg.mjs'
import { tickerOf, COMMON_WORD_TICKERS } from '../../evm/core/stocks/impostor.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

/** The 4+ keys of a registry's tickers that the word list does not hold, sorted. */
export function unreviewedTickers (registry) {
  const keys = new Set(registry.map((r) => String(tickerOf(r) || '').toLowerCase().replace(/[^a-z0-9]/g, '')).filter((k) => k.length >= 4))
  return [...keys].filter((k) => !COMMON_WORD_TICKERS.has(k)).sort()
}

if (isEntryPoint(import.meta.url)) {
  for (const [chain, C] of Object.entries(CHAINS)) {
    try { console.log(`${chain}: ${unreviewedTickers(await C.read(fetch, { chainId: C.chainId })).join(' ')}`) } catch (e) { console.error(`${chain}: not read (${String(e && e.message || e).slice(0, 120)})`) }
  }
}
