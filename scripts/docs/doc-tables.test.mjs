// scripts/docs/doc-tables.test.mjs: the docs' tables of refusals and quarantine windows are what the code says.
//
// Run: node scripts/docs/doc-tables.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pages, withBlock, methodologyRefusals, passportRefusals, quarantineTable, BLOCKS } from './doc-tables.mjs'
import { PEG_REFUSALS, PEG_REFUSAL_DOCS } from '../../evm/core/stocks/peg.mjs'
import { KNOWN_BAD } from '../../evm/core/stocks/quarantine.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}

console.log('the docs say what the code says (methodology review, 07.12)')
{
  const differ = pages().filter((p) => p.before !== p.after).map((p) => p.file)
  check('every generated table in the docs is what the code renders (run node scripts/docs/doc-tables.mjs --write)', differ.length === 0, differ.join(', '))
  check('the methodology and the passport reference each carry their blocks', BLOCKS.length === 3 && new Set(BLOCKS.map((b) => b.file)).size === 2)
  // A page whose table was edited by hand, or left behind by the code, is found.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-doc-tables-'))
  for (const f of new Set(BLOCKS.map((x) => x.file))) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.copyFileSync(f, path.join(tmp, f)) }
  const m = path.join(tmp, 'docs/explanation/methodology.md')
  fs.writeFileSync(m, fs.readFileSync(m, 'utf8').replace('| `no_pairs` | no pool lists the token |', '| `no_pairs` | no pool lists it |'))
  const stale = pages(tmp).filter((p) => p.before !== p.after).map((p) => p.file)
  check('a stale table in a page is found', JSON.stringify(stale) === JSON.stringify(['docs/explanation/methodology.md']), JSON.stringify(stale))
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('every refusal is described, in the order it is decided')
{
  const keys = Object.keys(PEG_REFUSAL_DOCS)
  check('PEG_REFUSAL_DOCS describes exactly the refusals', keys.length === PEG_REFUSALS.length && PEG_REFUSALS.every((c) => keys.includes(c)), JSON.stringify(keys))
  check('each with a meaning, a when and what dex_price_usd is', PEG_REFUSALS.every((c) => ['meaning', 'when', 'dex_price_usd'].every((f) => typeof PEG_REFUSAL_DOCS[c][f] === 'string' && PEG_REFUSAL_DOCS[c][f].length > 0)))
  // The tables list the refusals in PEG_REFUSALS order and call it the order they are decided in: that holds only while
  // pegReading returns them in that order (outside review, 07.12). Read from the source, every refusal once.
  const src = fs.readFileSync('evm/core/stocks/peg.mjs', 'utf8')
  const body = src.slice(src.indexOf('export function pegReading'))
  const decided = [...body.matchAll(/return out\('([a-z_]+)'\)/g)].map((m) => m[1])
  check('pegReading decides the refusals in PEG_REFUSALS order, each once', JSON.stringify(decided) === JSON.stringify([...PEG_REFUSALS]), JSON.stringify(decided))
  const rows = (t) => t.split('\n').slice(2).map((l) => l.match(/^\| `([a-z_]+)`/)?.[1])
  check('the methodology lists them in the order pegReading decides them', JSON.stringify(rows(methodologyRefusals())) === JSON.stringify([...PEG_REFUSALS]))
  check('...and so does the passport reference', JSON.stringify(rows(passportRefusals())) === JSON.stringify([...PEG_REFUSALS]))
  check('implausible_vs_reference is among them', rows(methodologyRefusals()).includes('implausible_vs_reference'))
}

console.log('every quarantine rule is in the table')
{
  const t = quarantineTable()
  check('each rule says which rows and what fixed it', KNOWN_BAD.every((q) => typeof q.rows === 'string' && q.rows.length > 0 && typeof q.fixed_by === 'string' && q.fixed_by.length > 0))
  check('one table row per rule', t.split('\n').filter((l) => /^\| \d{4}-/.test(l)).length === KNOWN_BAD.length)
  check('the count in words is the number of rules', KNOWN_BAD.length !== 3 || t.startsWith('Three windows are quarantined today:'), t.split('\n')[0])
}

console.log('the markers')
{
  const page = 'a\n<!-- generated from the code by scripts/docs/doc-tables.mjs: x. Edit the code, then run it with --write. -->\nold\n<!-- end of generated: x -->\nb'
  check('a block is replaced between its markers, the rest kept', withBlock(page, 'x', 'new') === page.replace('old', 'new'))
  let threw = false
  try { withBlock('no markers', 'x', 'new') } catch (_) { threw = true }
  check('a page without the markers is an error, not a silent pass', threw)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
