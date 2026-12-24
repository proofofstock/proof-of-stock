#!/usr/bin/env node
// scripts/stocks/denylist-decision.mjs: a maintainer's decision on a disputed look-alike flag (evm/core/stocks/
// denylist-decisions.mjs), as the line to append to denylist/decisions.jsonl in an ordinary pull request:
//
//   node scripts/stocks/denylist-decision.mjs --chain=base --address=0x... --decision=remove --reason="..." \
//     --kind=registry_symbol --symbol="..." --name="..." >> denylist/decisions.jsonl
//
// A removal names the flag it was decided on: its kind, symbol and name exactly as /api/impostors shows them now. If the
// flag later reads otherwise (a rename, a rename back), the removal no longer applies and the flag is published again.
//
// The line is checked before it is printed. The latest decision for an address is the one in force once the release
// with it is deployed; the log is public at /api/denylist/decisions and anchored daily. The reason is published: write
// it for the person who disputed the row.
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { chainWords } from '../../evm/core/stocks/chains.mjs'
import { decisionOf, flagKeyOf, DECISIONS, REASON_MAX } from '../../evm/core/stocks/denylist-decisions.mjs'

/** --key=value and --key value arguments. */
export function argsOf (argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z]+)(?:=(.*))?$/.exec(argv[i])
    if (!m) throw new Error(`unknown argument ${argv[i]}`)
    out[m[1]] = m[2] !== undefined ? m[2] : argv[++i]
  }
  return out
}

/** The line for a decision, or throws saying what is wrong. Pure. */
export function decisionRow ({ chain, address, decision, reason, at, kind = null, symbol = null, name = null }) {
  if (decision === 'remove' && !(typeof kind === 'string' && /^[a-z_]{1,40}$/.test(kind))) throw new Error('a removal needs the flag it is decided on: --kind, --symbol and --name as /api/impostors shows them')
  const d = decisionOf({ chain, address, decision, decided_at: new Date(at).toISOString(), reason, ...(decision === 'remove' ? { flag: flagKeyOf({ kind, symbol, name }) } : {}) })
  if (!d) throw new Error(`a decision needs --chain=${chainWords('impostors')}, --address=0x + 40 hex, --decision=${DECISIONS.join(' or ')} and a --reason in words (at most ${REASON_MAX} characters)`)
  return d
}

if (isEntryPoint(import.meta.url)) {
  try {
    const a = argsOf(process.argv.slice(2))
    process.stdout.write(JSON.stringify(decisionRow({ chain: a.chain, address: a.address, decision: a.decision, reason: a.reason, at: Date.now(), kind: a.kind ?? null, symbol: a.symbol ?? null, name: a.name ?? null })) + '\n')
  } catch (e) {
    console.error(`denylist-decision: ${e.message}`)
    process.exit(2)
  }
}
