// scripts/docs/doc-tables.mjs: the tables of the docs that restate the code, written from the code.
//
// A table copied into a page by hand drifts from the code it describes: the methodology review of 07.12 found the
// refusals listed in the wrong order and one missing, and "one window is quarantined" against three rules. These tables
// are now rendered from `PEG_REFUSAL_DOCS` (evm/core/stocks/peg.mjs) and `KNOWN_BAD` (evm/core/stocks/quarantine.mjs)
// into the pages between a pair of markers, and doc-tables.test.mjs fails when a page differs from what the code says.
//
// Run: node scripts/docs/doc-tables.mjs          (says which pages differ; exit 1 if any)
//      node scripts/docs/doc-tables.mjs --write  (writes them)

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PEG_REFUSALS, PEG_REFUSAL_DOCS } from '../../evm/core/stocks/peg.mjs'
import { KNOWN_BAD } from '../../evm/core/stocks/quarantine.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ')
const utc = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
// A window that ends the millisecond before a minute (FIRST_NIGHT_END - 1) is shown ending at that minute.
const endOf = (ms) => ((ms + 1) % 60_000 === 0 ? ms + 1 : ms)

/** The refusals in the order pegReading decides them, as the methodology lists them. */
export function methodologyRefusals () {
  return [
    '| `premium_refused` | Meaning |',
    '|---|---|',
    ...PEG_REFUSALS.map((code) => `| \`${code}\` | ${cell(PEG_REFUSAL_DOCS[code].meaning)} |`),
  ].join('\n')
}

/** The same refusals with when each applies and what dex_price_usd then is, as the passport reference lists them. */
export function passportRefusals () {
  return [
    '| Value | When | `dex_price_usd` |',
    '|---|---|---|',
    ...PEG_REFUSALS.map((code) => `| \`${code}\` | ${cell(PEG_REFUSAL_DOCS[code].when)} | ${cell(PEG_REFUSAL_DOCS[code].dex_price_usd)} |`),
  ].join('\n')
}

/** Every quarantine rule, its window, what went wrong, which rows and what fixed it. */
export function quarantineTable () {
  const n = KNOWN_BAD.length
  const words = ['No window is', 'One window is', 'Two windows are', 'Three windows are', 'Four windows are', 'Five windows are']
  return [
    `${words[n] || `${n} windows are`} quarantined today:`,
    '',
    '| Window (UTC) | What went wrong | Which rows | Fixed by |',
    '|---|---|---|---|',
    ...KNOWN_BAD.map((q) => `| ${utc(q.from)} to ${utc(endOf(q.to))} | ${cell(q.reason)} | ${cell(q.rows)} | ${cell(q.fixed_by)} |`),
  ].join('\n')
}

/** Each generated block: the page it lives in, its name and its text. */
export const BLOCKS = Object.freeze([
  { file: 'docs/explanation/methodology.md', name: 'peg-refusals', render: methodologyRefusals },
  { file: 'docs/explanation/methodology.md', name: 'quarantine', render: quarantineTable },
  { file: 'docs/reference/passport.md', name: 'peg-refusals', render: passportRefusals },
])

const open = (name) => `<!-- generated from the code by scripts/docs/doc-tables.mjs: ${name}. Edit the code, then run it with --write. -->`
const close = (name) => `<!-- end of generated: ${name} -->`

/** The page with the block between its markers replaced by `text`. Throws when the markers are missing or repeated. */
export function withBlock (page, name, text) {
  const a = open(name), b = close(name)
  const i = page.indexOf(a), j = page.indexOf(b)
  if (i < 0 || j < i || page.indexOf(a, i + 1) >= 0 || page.indexOf(b, j + 1) >= 0) throw new Error(`markers of ${name}: each once, in order`)
  return page.slice(0, i + a.length) + '\n' + text + '\n' + page.slice(j)
}

/** The pages as the code would write them: [{ file, before, after }]. */
export function pages (root = ROOT) {
  const out = new Map()
  for (const b of BLOCKS) {
    const cur = out.get(b.file) || (() => { const s = fs.readFileSync(path.join(root, b.file), 'utf8'); return { file: b.file, before: s, after: s } })()
    cur.after = withBlock(cur.after, b.name, b.render())
    out.set(b.file, cur)
  }
  return [...out.values()]
}

if (isEntryPoint(import.meta.url)) {
  const write = process.argv.includes('--write')
  let differ = 0
  for (const p of pages()) {
    if (p.before === p.after) continue
    differ++
    if (write) { fs.writeFileSync(path.join(ROOT, p.file), p.after); console.log('wrote ' + p.file) } else console.log('differs from the code: ' + p.file)
  }
  if (!write && differ) process.exit(1)
}
