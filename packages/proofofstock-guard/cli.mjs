#!/usr/bin/env node
// @proofofstock/guard's command line: doctor and verify-journal.
//
//   npx @proofofstock/guard verify-journal <path>
//   npx @proofofstock/guard doctor [--policy <file.json>]
//
// It reads a decision journal the guard wrote (createGuard({ journal: { path } })), with the rotated files it keeps
// (<path>.1 the newest of them), and says in plain lines whether it is well formed, in time order and one unbroken
// chain: every line carries its number (`seq`) and the sha256 of the line before it (`prev`), and the head
// (<path>.head) says where the chain ends (the last line's hash and number), where it began (the genesis line's hash)
// and where the oldest line still kept starts, moved only when retention drops a file. Exit 0 when it holds, 1 when it
// does not, 2 on a usage error.
//
// ⚠ WHAT IT PROVES, AND WHAT IT DOES NOT. A changed, removed, reordered or added line breaks the chain; a start cut off
// or a rotated file removed no longer starts where the head says; a cut end no longer ends there. But whoever can write
// the files can also write the head and recompute the whole chain: an agent running as the same user (threat level L4
// in the README) can rewrite it all and this still says ok. To prove more, copy the head somewhere that agent cannot
// write (another user, another machine) and compare.

import fs from 'node:fs'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { REASON_CODES, journalHeadOk } from './index.mjs'
import { doctor } from './doctor.mjs'

const HEX64 = /^[0-9a-f]{64}$/
const KINDS = new Set(['beforeBuy', 'beforeBuyMany'])
const ACTIONS = new Set(['buy_ok', 'do_not_buy', 'ask_human', 'ask_again_later'])
const MAX_ROTATED = 1000
const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex')
const linesOf = (text) => text.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim() !== '')

/** One record's shape: what the guard writes, and nothing it does not. Returns why not, or null. */
function shapeProblem (r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'not a JSON object'
  if (typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at))) return 'no readable time (at)'
  if (!KINDS.has(r.kind)) return 'kind is not beforeBuy or beforeBuyMany'
  if (typeof r.allow !== 'boolean') return 'allow is not true or false'
  if (typeof r.decision !== 'string') return 'no decision'
  if (!(r.code === 'error' || (typeof r.code === 'string' && Object.hasOwn(REASON_CODES, r.code)) || r.code === null)) return `code ${JSON.stringify(r.code).slice(0, 40)} is not one the guard gives`
  if (r.action != null && !ACTIONS.has(r.action)) return 'action is not one the guard gives'
  if (!Number.isInteger(r.seq) || r.seq < 0) return 'seq is not a whole number'
  if (!(r.prev === null || HEX64.test(r.prev))) return 'prev is not null or a sha256'
  return null
}

/**
 * Check a journal: its head, then every kept file, oldest first (<path>.N … <path>.1, then <path>), as one chain.
 * Returns { ok, lines }: `lines` are what the command prints, one finding each.
 */
export function verifyJournal (path, { readFile = (p) => fs.readFileSync(p, 'utf8') } = {}) {
  const out = []
  let bad = 0
  const fail = (m) => { bad++; if (bad <= 20) out.push('FAIL ' + m) }

  let head = null
  try { head = JSON.parse(readFile(`${path}.head`)) } catch (e) {
    return { ok: false, lines: [e && e.code === 'ENOENT' ? `FAIL ${path}.head is missing: where the chain starts and ends cannot be checked` : `FAIL ${path}.head is not the head the guard writes`] }
  }
  if (!journalHeadOk(head)) return { ok: false, lines: [`FAIL ${path}.head is not the head the guard writes`] }

  // The files, oldest first. A rotated file is <path>.1, .2, …; the first one missing ends the list (the guard keeps
  // them in a row), and a start that is then not where the head says is a removed file or a cut start.
  const files = []
  for (let i = 1; i <= MAX_ROTATED; i++) { let t; try { t = readFile(`${path}.${i}`) } catch (_) { break } files.unshift({ name: `${path}.${i}`, text: t }) }
  let current = ''
  try { current = readFile(path) } catch (e) { if (!(e && e.code === 'ENOENT')) return { ok: false, lines: [`FAIL ${path} cannot be read (${(e && e.code) || 'error'})`] } }
  files.push({ name: path, text: current })

  const all = []
  for (const f of files) linesOf(f.text).forEach((text, i) => all.push({ where: `${f.name} line ${i + 1}`, text }))
  if (!all.length) {
    if (head.seq === -1) return { ok: true, lines: ['ok: no records yet, and the head says none'] }
    return { ok: false, lines: [`FAIL ${path} holds no records, but its head says ${head.seq + 1} were written`] }
  }

  let lastAt = -Infinity, prevLine = null, prevSeq = null
  for (let k = 0; k < all.length; k++) {
    const { where, text } = all[k]
    let r
    try { r = JSON.parse(text) } catch (_) { fail(`${where} is not JSON`); prevLine = text; prevSeq = null; continue }
    const why = shapeProblem(r)
    if (why) { fail(`${where}: ${why}`); prevLine = text; prevSeq = null; continue }
    const t = Date.parse(r.at)
    if (t < lastAt) fail(`${where} is dated ${r.at}, before the line above it: out of order`)
    lastAt = Math.max(lastAt, t)
    if (k === 0) {
      // The start: where the head says the oldest kept line starts, and at the genesis a line naming none before it.
      if (r.seq !== head.oldest.seq || r.prev !== head.oldest.prev) fail(`${where} is record ${r.seq}, but the head says the oldest kept is record ${head.oldest.seq}: lines were removed from the start, or a rotated file is missing`)
      else if (r.seq === 0 && (r.prev !== null || sha(text) !== head.genesis)) fail(`${where} is not the genesis record the head names`)
    } else {
      if (prevSeq != null && r.seq !== prevSeq + 1) fail(`${where} is record ${r.seq} after record ${prevSeq}: a line was removed, added or moved here`)
      if (r.prev !== sha(prevLine)) fail(`${where} does not name the line above it (prev): a line was changed, removed or added here`)
    }
    prevLine = text
    prevSeq = r.seq
  }
  const last = all[all.length - 1]
  if (sha(last.text) !== head.last || prevSeq !== head.seq) fail(`the last line (${last.where}) is not the one the head names: the end was cut, or changed`)
  if (bad) {
    if (bad > 20) out.push(`FAIL … and ${bad - 20} more`)
    return { ok: false, lines: out }
  }
  const kept = files.filter((f) => linesOf(f.text).length).length
  const dropped = head.oldest.seq > 0 ? `; records before ${head.oldest.seq} were dropped by retention, as the head says` : ''
  // A head the guard rebuilt from the files (its own was lost): the chain is checked, but its ends are the files' own.
  const rebuilt = head.rebuilt ? [`note: ${path}.head was rebuilt from the journal's own files at ${head.rebuilt} (head rebuilt: it could not be read): the chain holds, but where it starts and ends was not held apart from the files`] : []
  return { ok: true, lines: [`ok: ${all.length} record${all.length === 1 ? '' : 's'} in ${kept} file${kept === 1 ? '' : 's'}, in order, one chain from where the head says it starts to where it ends${dropped}`, ...rebuilt, 'note: this shows the files were not changed by anyone who could not also rewrite the head; see Known limits in the README'] }
}

const USAGE = 'usage: npx @proofofstock/guard doctor [--policy <file.json>] | verify-journal <path>'

/** The command: returns the exit code, printing through `print`. */
export function main (argv, { print = (l) => console.log(l), doctorImpl = doctor } = {}) {
  const [cmd, file, ...rest] = argv
  if (cmd === 'doctor') return doctorImpl(argv.slice(1)).then((r) => { for (const l of r.lines) print(l); return r.code })
  if (cmd == null || cmd === '--help' || cmd === '-h') { print(USAGE); return 0 }
  if (cmd !== 'verify-journal' || !file || rest.length) { print(USAGE); return 2 }
  const r = verifyJournal(file)
  for (const l of r.lines) print(l)
  return r.ok ? 0 : 1
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2))
