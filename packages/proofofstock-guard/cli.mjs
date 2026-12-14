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
// does not, 2 on a usage error. Every FAIL line ends with its reason code in brackets, one of JOURNAL_FAILURE_CODES
// (index.mjs); verifyJournal returns them too (code: the first, codes: each once).
//
// ⚠ WHAT IT PROVES, AND WHAT IT DOES NOT. A changed, removed, reordered or added line breaks the chain; a start cut off
// or a rotated file removed no longer starts where the head says; a cut end no longer ends there. But whoever can write
// the files can also write the head and recompute the whole chain: an agent running as the same user (threat level L4
// in the README) can rewrite it all and this still says ok. To prove more, copy the head somewhere that agent cannot
// write (another user, another machine) and compare.

import fs from 'node:fs'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { REASON_CODES, JOURNAL_FAILURE_CODES, JOURNAL_CLOCK_STEP_MS, journalHeadOk } from './index.mjs'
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
  if (!Object.hasOwn(r, 'code')) return 'no code'
  if (!(r.code === 'error' || (typeof r.code === 'string' && Object.hasOwn(REASON_CODES, r.code)) || r.code === null)) return `code ${String(JSON.stringify(r.code)).slice(0, 40)} is not one the guard gives`
  if (r.action != null && !ACTIONS.has(r.action)) return 'action is not one the guard gives'
  if (!Number.isInteger(r.seq) || r.seq < 0) return 'seq is not a whole number'
  if (!(r.prev === null || HEX64.test(r.prev))) return 'prev is not null or a sha256'
  return null
}

/**
 * Check a journal: its head, then every kept file, oldest first (<path>.N … <path>.1, then <path>), as one chain.
 * Returns { ok, lines, code, codes }: `lines` are what the command prints, one finding each; `code` is the first
 * failure's reason (null when ok) and `codes` each reason once, in the order found, all from JOURNAL_FAILURE_CODES.
 */
export function verifyJournal (path, { readFile = (p) => fs.readFileSync(p, 'utf8') } = {}) {
  const out = [], warns = [], codes = []
  let bad = 0
  const fail = (code, m) => {
    if (!JOURNAL_FAILURE_CODES.includes(code)) throw new Error('not a journal failure code: ' + code)
    bad++
    if (!codes.includes(code)) codes.push(code)
    if (bad <= 20) out.push(`FAIL ${m} [${code}]`)
  }
  const failed = () => ({ ok: false, lines: bad > 20 ? [...out, `FAIL … and ${bad - 20} more`] : out, code: codes[0], codes })

  let head = null
  try { head = JSON.parse(readFile(`${path}.head`)) } catch (e) {
    if (e && e.code === 'ENOENT') fail('head_missing', `${path}.head is missing: where the chain starts and ends cannot be checked`)
    else fail('head_bad', `${path}.head is not the head the guard writes`)
    return failed()
  }
  if (!journalHeadOk(head)) { fail('head_bad', `${path}.head is not the head the guard writes`); return failed() }

  // The files, oldest first. A rotated file is <path>.1, .2, …; the first one missing ends the list (the guard keeps
  // them in a row), and a start that is then not where the head says is a removed file or a cut start.
  const files = []
  for (let i = 1; i <= MAX_ROTATED; i++) { let t; try { t = readFile(`${path}.${i}`) } catch (_) { break } files.unshift({ name: `${path}.${i}`, text: t }) }
  let current = ''
  try { current = readFile(path) } catch (e) { if (!(e && e.code === 'ENOENT')) { fail('unreadable', `${path} cannot be read (${(e && e.code) || 'error'})`); return failed() } }
  files.push({ name: path, text: current })

  const all = []
  for (const f of files) linesOf(f.text).forEach((text, i) => all.push({ where: `${f.name} line ${i + 1}`, text }))
  // A last line cut mid-write (no newline, not JSON): a stop during the append. Said with its own code, and left out of
  // the chain, so the end is checked against the head as if the write had not begun. The guard sets such a line aside
  // into <path>.torn when it next opens the journal.
  if (linesOf(current).length && !current.endsWith('\n')) {
    let whole = false
    try { JSON.parse(all[all.length - 1].text); whole = true } catch (_) {}
    if (!whole) { const t = all.pop(); fail('torn_end', `${t.where} was cut mid-write (no newline, not JSON): a stop during the append; the guard sets it aside when it next opens the journal`) }
  }
  if (!all.length) {
    if (bad) return failed()
    if (head.seq === -1) return { ok: true, lines: ['ok: no records yet, and the head says none'], code: null, codes: [] }
    // Retention dropped every kept file (keep: 0) and the next line is not written yet: the head says the oldest kept
    // starts right after its last line.
    if (head.oldest.seq === head.seq + 1 && head.oldest.prev === head.last) return { ok: true, lines: [`ok: no records kept; the head says records 0 to ${head.seq} were written and retention dropped them all`, 'note: this shows the files were not changed by anyone who could not also rewrite the head; see Known limits in the README'], code: null, codes: [] }
    fail('empty', `${path} holds no records, but its head says ${head.seq + 1} were written`)
    return failed()
  }

  let lastAt = -Infinity, prevLine = null, prevSeq = null
  for (let k = 0; k < all.length; k++) {
    const { where, text } = all[k]
    let r
    try { r = JSON.parse(text) } catch (_) { fail('bad_line', `${where} is not JSON`); prevLine = text; prevSeq = null; continue }
    const why = shapeProblem(r)
    if (why) { fail('bad_line', `${where}: ${why}`); prevLine = text; prevSeq = null; continue }
    const t = Date.parse(r.at)
    // A clock stepped back a little (an NTP correction) is said, not read as tampering; well before is out of order.
    if (t < lastAt - JOURNAL_CLOCK_STEP_MS) fail('out_of_order', `${where} is dated ${r.at}, before the line above it: out of order`)
    else if (t < lastAt) warns.push(`warning: ${where} is dated ${r.at}, ${Math.ceil((lastAt - t) / 1000)} s before the line above it: the clock stepped back (within ${JOURNAL_CLOCK_STEP_MS / 60000} min, not read as out of order)`)
    lastAt = Math.max(lastAt, t)
    if (k === 0) {
      // The start: where the head says the oldest kept line starts, and at the genesis a line naming none before it.
      if (r.seq !== head.oldest.seq || r.prev !== head.oldest.prev) fail('cut_start', `${where} is record ${r.seq}, but the head says the oldest kept is record ${head.oldest.seq}: lines were removed from the start, or a rotated file is missing`)
      else if (r.seq === 0 && (r.prev !== null || sha(text) !== head.genesis)) fail('cut_start', `${where} is not the genesis record the head names`)
    } else {
      if (prevSeq != null && r.seq !== prevSeq + 1) fail('chain_broken', `${where} is record ${r.seq} after record ${prevSeq}: a line was removed, added or moved here`)
      if (r.prev !== sha(prevLine)) fail('chain_broken', `${where} does not name the line above it (prev): a line was changed, removed or added here`)
    }
    prevLine = text
    prevSeq = r.seq
  }
  const last = all[all.length - 1]
  // A head behind the end (a stop after a line and before its head): the head names an earlier line, with its number,
  // and every line after it chains from it one by one (the loop above checked each link). Accepted, with a note: the
  // guard rolls such a head forward when it next opens the journal. A head naming no line here is a cut end.
  let behind = null
  if (sha(last.text) !== head.last || prevSeq !== head.seq) {
    const at = head.last === null ? -1 : all.findIndex((l) => sha(l.text) === head.last)
    let atSeq = null
    try { atSeq = at >= 0 ? JSON.parse(all[at].text).seq : null } catch (_) {}
    if (at >= 0 && at < all.length - 1 && atSeq === head.seq) behind = { at, later: all.length - 1 - at }
    else fail('end_cut', `the last line (${last.where}) is not the one the head names: the end was cut, or changed`)
  }
  if (bad) return failed()
  const kept = files.filter((f) => linesOf(f.text).length).length
  const dropped = head.oldest.seq > 0 ? `; records before ${head.oldest.seq} were dropped by retention, as the head says` : ''
  // A head the guard rebuilt from the files (its own was lost): the chain is checked, but its ends are the files' own.
  const rebuilt = head.rebuilt ? [`note: ${path}.head was rebuilt from the journal's own files at ${head.rebuilt} (head rebuilt: it could not be read): the chain holds, but where it starts and ends was not held apart from the files`] : []
  const behindNote = behind ? [`note: ${path}.head names record ${head.seq} (${all[behind.at].where}), and the ${behind.later} line${behind.later === 1 ? '' : 's'} after it chain from it one by one (head behind, rebuilt: a stop between a line and its head; the guard moves the head forward when it next opens the journal): where the chain ends was not held apart from the files`] : []
  let torn = []
  try { const n = linesOf(readFile(`${path}.torn`)).length; if (n) torn = [`note: ${n} line${n === 1 ? '' : 's'} cut mid-write ${n === 1 ? 'was' : 'were'} set aside by the guard in ${path}.torn (a stop during an append); the chain goes on from the last whole line`] } catch (_) {}
  const end = behind ? 'to the line the head names and on, line by line, to the last' : 'to where it ends'
  return { ok: true, lines: [`ok: ${all.length} record${all.length === 1 ? '' : 's'} in ${kept} file${kept === 1 ? '' : 's'}, in order, one chain from where the head says it starts ${end}${dropped}`, ...rebuilt, ...behindNote, ...torn, ...warns, 'note: this shows the files were not changed by anyone who could not also rewrite the head; see Known limits in the README'], code: null, codes: [] }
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
