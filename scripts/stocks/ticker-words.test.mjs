// scripts/stocks/ticker-words.test.mjs: the review list names exactly the listed 4+ tickers the word list does not hold.
import { unreviewedTickers } from './ticker-words.mjs'

let pass = 0, fail = 0
const check = (label, cond, detail) => { if (cond) { pass++; console.log('  ok   ' + label) } else { fail++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const reg = [['NVDA', 'robinhood'], ['SPOT', 'robinhood'], ['GME', 'robinhood'], ['TSLAc', 'coinbase'], ['BRK.B', 'robinhood'], ['nvda', 'robinhood'], ['COIN', 'robinhood']]
  .map(([symbol, issuer]) => ({ symbol, issuer }))
const out = unreviewedTickers(reg)
check('names a distinctive listed ticker once, with the Coinbase suffix taken off (nvda, tsla, brkb)', out.join() === 'brkb,nvda,tsla', out.join())
check('leaves out a ticker shorter than four and one the word list holds (GME, SPOT, COIN)', !out.includes('gme') && !out.includes('spot') && !out.includes('coin'))
check('an empty registry names nothing', unreviewedTickers([]).length === 0)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
