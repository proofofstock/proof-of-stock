import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { verifyJournal } from '../cli.mjs'
import { offlineGuardOptions, LISTED } from './offline-world.mjs'

export async function journalCases (check, actions) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-framework-journal-'))
  try {
    const file = path.join(dir, 'decisions.jsonl'), seen = []
    const { buy, check: advisory } = actions(offlineGuardOptions({ journal: { path: file }, onDecision: (r) => seen.push(r) }), async () => ({ ok: true }))
    const input = { chain: 'base', tokenAddress: LISTED, usd: 20 }
    await buy.invoke(input)
    await buy.guard.journal.flush()
    await advisory.invoke(input)
    await advisory.guard.journal.flush()
    await buy.invoke(input)
    await buy.guard.journal.flush()
    const rows = fs.readFileSync(file, 'utf8').trim().split('\n')
    check('buy, check, buy keeps one valid journal chain', rows.length === 2 && verifyJournal(file).ok === true)
    check('the advisory check keeps no ring; both actions call onDecision', advisory.guard.journal().length === 0 && seen.length === 3)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
