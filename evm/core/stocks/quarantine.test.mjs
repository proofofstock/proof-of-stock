// evm/core/stocks/quarantine.test.mjs: readings known to be wrong leave the window; correct ones around them stay.
//
// Run: node evm/core/stocks/quarantine.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { quarantined, ageUnknown, KNOWN_BAD, FIRST_NIGHT_END, POOLS_RULE_SHIPPED, OLD_ROW_APART } from './quarantine.mjs'
import { loadWindow } from './readings-window.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const T = '0x' + 'd7'.repeat(20)
const row = (iso, premium, quote) => ({ token_address: T, observed_at: iso, premium, pools: { top: [{ quote_symbol: quote }] } })

console.log('the 09.11 circular-price window')
check('a memecoin-priced reading inside the window is quarantined', Boolean(quarantined(row('2026-11-09T18:10:00Z', 241, 'IALI'))))
check('a USDG-priced reading inside the window is kept', quarantined(row('2026-11-09T18:10:00Z', 0.004, 'USDG')) === null)
check('a memecoin-priced reading outside the window is kept (the recorder no longer writes them)', quarantined(row('2026-11-09T20:30:00Z', 0.01, 'IALI')) === null)
check('a reading with no premium is not touched', quarantined(row('2026-11-09T18:10:00Z', null, 'IALI')) === null)

console.log('the first night of the Robinhood recorder')
{
  const rh = (iso, premium, ref, quote = 'USDG') => ({ token_address: T, issuer: 'robinhood', observed_at: iso, premium, reference: { kind: 'token_bid_ask_mid', ...ref }, pools: { top: [{ quote_symbol: quote }] } })
  check('a one-sided quote before 17:30 on 09.11 is quarantined', Boolean(quarantined(rh('2026-11-09T00:40:00Z', 0.83, { bid: 0.01, ask: 60 }))))
  check('...and a crossed one', Boolean(quarantined(rh('2026-11-08T20:00:00Z', 0.01, { bid: 101, ask: 100 }))))
  check('...and a quote wider than the premium rule allows', Boolean(quarantined(rh('2026-11-08T20:00:00Z', 0.02, { bid: 98, ask: 100.5 }))))
  check('...and a pool against another stock token', Boolean(quarantined(rh('2026-11-08T20:00:00Z', 0.01, { bid: 99.99, ask: 100.01 }, 'TSLA'))))
  check('a narrow quote against a stable that night is kept', quarantined(rh('2026-11-08T20:00:00Z', 0.002, { bid: 99.99, ask: 100.01 })) === null)
  check('the same one-sided quote on 10.11 is not this entry\'s (the recorder refuses it since)', quarantined(rh('2026-11-10T00:40:00Z', 0.83, { bid: 0.01, ask: 60 })) === null)
  check('a Base row that night is not touched', quarantined({ ...rh('2026-11-08T20:00:00Z', 0.02, { bid: 0.01, ask: 60 }), issuer: 'coinbase' }) === null)
  check('the span ends where the circular-price entry begins', FIRST_NIGHT_END === Date.parse('2026-11-09T17:30:00Z') && KNOWN_BAD[0].to === FIRST_NIGHT_END - 1)
}

console.log('a deepest pool apart from its token\'s other pools')
{
  const P = (n) => '0x' + String(n).repeat(40)
  const pr = (iso, premium, top, evidence = 'none') => ({ token_address: T, issuer: 'robinhood', observed_at: iso, premium, ...(evidence === null ? {} : { price_evidence: { evidence } }), pools: { top: top.map(([a, price, liq]) => ({ pair_address: P(a), price_usd: price, liquidity_usd: liq, quote_symbol: 'USDG' })) } })
  const lone = [[1, 436, 620_000], [2, 289.4, 576_000], [3, 288.1, 266_000], [4, 288.5, 251_000]]
  check('a misread deepest pool the chain did not read is quarantined', Boolean(quarantined(pr('2026-11-15T12:00:00Z', 0.5, lone))))
  check('...not when the chain read it', quarantined(pr('2026-11-15T12:00:00Z', 0.5, lone, 'onchain')) === null)
  check('...not when the other pools agree with it (a real move)', quarantined(pr('2026-11-15T12:00:00Z', 0.5, [[1, 436, 620_000], [2, 435, 576_000], [3, 437, 266_000]])) === null)
  check('...not a row without a premium', quarantined(pr('2026-11-15T12:00:00Z', null, lone)) === null)
  check('a row from before the chain was read: a pool far apart is quarantined', Boolean(quarantined(pr('2026-11-10T12:00:00Z', 0.5, lone, null))))
  check('...a pool a little apart is kept, since there the source cannot tell a lag from a misread', quarantined(pr('2026-11-10T12:00:00Z', 0.04, [[1, 104, 620_000], [2, 100, 576_000], [3, 100.2, 266_000]], null)) === null && OLD_ROW_APART === 0.1)
  check('the entry ends after the rule shipped (rows since are refused at the source)', quarantined(pr('2026-12-08T12:00:00Z', 0.5, lone)) === null && POOLS_RULE_SHIPPED === Date.parse('2026-12-07T00:00:00Z'))
}

console.log('a reference age the recorder did not yet track')
{
  const r = (iso, kind = 'token_bid_ask_mid', issuer = 'robinhood') => ({ issuer, observed_at: iso, reference: { kind, age_s: 30 } })
  check('a Robinhood bid/ask age before 18:40 on 09.11 is unknown', ageUnknown(r('2026-11-09T18:39:00Z')) === true)
  check('...from 18:40 it is tracked', ageUnknown(r('2026-11-09T18:40:00Z')) === false)
  check('...and a Coinbase NAV carries its own time', ageUnknown(r('2026-11-09T10:00:00Z', 'nav_total_return', 'coinbase')) === false)
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quar-'))
fs.mkdirSync(path.join(root, 'stock-peg'))
fs.writeFileSync(path.join(root, 'stock-peg', 'stock-peg-2026-11-09.jsonl'), [row('2026-11-09T17:00:00Z', 0.001, 'USDG'), row('2026-11-09T18:10:00Z', 241, 'IALI'), row('2026-11-09T18:25:00Z', 0.002, 'USDG')].map((r) => JSON.stringify(r)).join('\n') + '\n')
const w = await loadWindow(root, Date.parse('2026-11-09T21:00:00Z'), 72)
const pts = w.byToken.get(T).points
check('the window loads the good readings and counts the quarantined one', pts.length === 2 && pts.every(([, p]) => p < 1) && w.quarantined === 1, JSON.stringify({ pts, q: w.quarantined }))
fs.rmSync(root, { recursive: true, force: true })

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
