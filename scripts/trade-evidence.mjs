// @ts-check
// scripts/trade-evidence.mjs: was there a Proof of Stock answer about this token before this trade? AN EARLY STEP.
//
//   node scripts/trade-evidence.mjs <receipt or signed verdict .json> <transaction hash>
//                                   [--wallet 0x...] [--rpc <url> --rpc <url> ...] [--keys <file>] [--json] [--html <file.html>]
//
// It takes an answer you saved (docs/how-to/keep-a-receipt.md, docs/how-to/keep-a-signed-verdict.md) and a transaction,
// reads the transaction from free public nodes of two different operators, and says what holds and what does not. It
// signs nothing, sends no transaction and holds no key. What leaves this machine: the transaction hash and block
// numbers, to the nodes; and for a signed verdict one plain read of our key file.
//
//   --wallet  the wallet you mean, when the transaction does not say which one it is (a Safe, an order somebody filled)
//   --rpc     your own nodes instead of the free ones; at least two operators. The report says they were yours, and never
//             gives exit 0 on their word
//   --keys    a key file you saved. It is not read from us, so the report then never says that we issued the answer
//   --html    also write the report as one page, to a new file; a file that exists is never overwritten
//
// Exit codes (closed; scripts/lib/trade-evidence/report.ts):
//   0  a signed answer that allowed a buy came before the transaction and was still valid, and in the transaction an
//      address received the token and gave money
//   1  the answer file does not hold     2  the answer was not in time     3  nothing with standing shows we issued it
//   4  cannot tell (a bad argument or an old Node too)                      5  received; that money was given is not shown
//   6  not brought to that wallet        7  received, and the answer did not allow a buy
// Every key we serve today is a test key, so 0 cannot come out yet.
//
// The tool is TypeScript that Node runs as it is (22.18 or newer). An older Node cannot even load such a file, so this
// one, which it can, says so in plain words.
import { isEntryPoint } from './lib/invoked-directly.mjs'

export const NEEDS = 'this tool needs Node 22.18 or newer: it is TypeScript that Node runs as it is'
/** Whether this Node runs TypeScript files: process.features.typescript is set from 22.18, and false when it was turned off. */
export const canRun = (/** @type {{ typescript?: unknown }} */ features = /** @type {any} */ (process.features)) => Boolean(features.typescript)

if (isEntryPoint(import.meta.url)) {
  if (!canRun()) {
    process.stderr.write(`${NEEDS}. This is ${process.version}.\n`)
    process.exitCode = 4
  } else {
    const { run } = await import('./lib/trade-evidence/command.ts')
    const { exit, out, err } = await run(process.argv.slice(2))
    if (out) process.stdout.write(out)
    if (err) process.stderr.write(err)
    process.exitCode = exit
  }
}
