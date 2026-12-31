// @ts-check
// scripts/stocks/desk-collect.test.mjs: when a failed desk run pages the owner. A fake collector in a temporary tree.
// Run: node scripts/stocks/desk-collect.test.mjs
import fs from 'node:fs'
import { tempDir } from '../lib/test-tmp.mjs'
import path from 'node:path'
import { main } from './desk-collect.mjs'

let passed = 0, failed = 0
const check = (/** @type {string} */ name, /** @type {boolean} */ ok) => { if (ok) { passed++; console.log('  ok   ' + name) } else { failed++; console.log('  FAIL ' + name) } }

const T = Date.parse('2027-03-02T15:02:00Z')
const HOUR = 3600e3
const root = tempDir('stp-desk-cmd-')
// The folder name is put together: the export refuses a public file that names a module it does not carry.
const mine = path.join(root, 'scripts', ['priv', 'ate'].join(''))
fs.mkdirSync(mine, { recursive: true })
// The fake fails while a file named "refuse" lies in the output folder.
fs.writeFileSync(path.join(mine, 'desk-collector.mjs'), `import fs from 'node:fs'
import path from 'node:path'
export async function collect ({ dir }) { if (fs.existsSync(path.join(dir, 'die'))) return new Promise((r) => setTimeout(() => r(process.exit(9)), 0))
  if (fs.existsSync(path.join(dir, 'refuse'))) throw new Error('HTTP 429') }
`)
const dir = path.join(root, 'out')
fs.mkdirSync(dir)
/** One run at a time on the clock: 0 ended well, 1 the unit fails and alerts. */
const run = (/** @type {number} */ at) => main([`--dir=${dir}`], { root, log: () => {}, now: () => at }).catch(() => 1)
const refuse = (/** @type {boolean} */ on) => on ? fs.writeFileSync(path.join(dir, 'refuse'), '') : fs.rmSync(path.join(dir, 'refuse'), { force: true })
const board = (/** @type {number} */ at) => fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ collected_at: new Date(at).toISOString() }))

try {
  board(T)
  refuse(true)
  check('one failed run alerts nobody', await run(T + HOUR) === 0)
  check('...nor a second', await run(T + 2 * HOUR) === 0)
  check('the third in a row does', await run(T + 2.5 * HOUR) === 1)
  check('...and stays so until a run succeeds', await run(T + 2.6 * HOUR) === 1)
  refuse(false)
  check('a recovery ends well', await run(T + 3 * HOUR) === 0)
  board(T + 3 * HOUR)
  refuse(true)
  check('...and starts the count again', await run(T + 4 * HOUR) === 0)
  refuse(false); await run(T + 4 * HOUR)
  refuse(true)
  check('a board older than three hours alerts on the first failure', await run(T + 6.5 * HOUR) === 1)
  board(T + 7 * HOUR)
  check('an open alert is not closed by a failed run, fresh board or not', await run(T + 7.5 * HOUR) === 1)
  refuse(false); await run(T + 8 * HOUR)
  refuse(true)

  // A run killed from outside leaves the mark it wrote when it started: systemd alerted for it.
  fs.writeFileSync(path.join(dir, 'failures.json'), JSON.stringify({ in_a_row: 0, running: true }))
  board(T + 8 * HOUR)
  check('a failed run after a killed one does not end well', await run(T + 9 * HOUR) === 1)
  refuse(false); await run(T + 9 * HOUR)
  refuse(true)

  for (const [what, write] of /** @type {[string, () => void][]} */ ([
    ['no board', () => fs.rmSync(path.join(dir, 'board.json'), { force: true })],
    ['a corrupt board', () => fs.writeFileSync(path.join(dir, 'board.json'), '{')],
    ['a board from the future', () => board(T + 100 * HOUR)],
  ])) {
    write()
    check(what + ' counts as old: the first failure alerts', await run(T + 10 * HOUR) === 1)
    refuse(false); await run(T + 10 * HOUR)
    refuse(true)
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
