// scripts/runbook-env.test.mjs: no runbook tells anyone to load a host env file with the shell.
//
// 27.11: a restore drill loaded /etc/pos/backup.env with `set -a; . file`. The shell does not read such a file
// literally: a password holding `&`, `?`, `>` or a quote is a syntax error, and bash prints the offending line,
// password included, to the terminal and to anything capturing it. The rule since then is that systemd reads env files
// (`systemd-run -p EnvironmentFile=...`, or the `posrestic` helper in deployment/BACKUP.md), never the shell. The
// outside audit of 06.12 found two commands in BACKUP.md's "after a loss of the host" steps that still did it, in the
// runbook read under the most stress. This test reads every markdown file in the tree.
//
// The files are found by walking the disk (node_modules and dot-directories skipped, as scripts/run-tests.mjs does),
// not by asking git: the deploy gate runs `npm test` in a release built from `git archive`, which has no .git, and a
// suite that needs git there refuses every deploy (outside review, 08.12). The walk starts at the directory above
// this script, so it reads the same tree from a checkout and from a release.
//
// What counts: a command in a fenced code block (any fence of three or more backticks or tildes, also inside a quote),
// or an inline code span in prose, that turns on allexport (`set -a`, `set -ae`, `set -o allexport`), dots or sources a
// file under /etc or any `*.env` file, or expands `$(cat /etc/...)`. A prose line that STARTS with the prohibition
// ("Never ...", also bold or in a list) may name the pattern: that is the warning itself. A "never" anywhere else in
// the line exempts nothing (outside review, 06.12: "if it is missing (never on Debian), fall back to `. /etc/...`").
//
// Run: node scripts/runbook-env.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const INNER = process.argv.includes('--inner') // run by itself from a copy with no .git, below

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const BAD = [
  /\bset\s+-[A-Za-z]*a[A-Za-z]*\b/,
  /\bset\s+-o\s+allexport\b/,
  /(^|[\s;&|(`{'"])\.\s+\/etc\//,
  /(^|[\s;&|(`{'"])\.\s+\S*\.env\b/,
  /\bsource\s+\/etc\//,
  /\bsource\s+\S*\.env\b/,
  /\$\(\s*cat\s+["']?\/etc\//,
  // Security audit, 08.12: the same file read into the environment by other spellings.
  /\bexport\s+["']?\$\(/, // export $(grep -v '^#' x.env | xargs)
  /\benv\s+(?:-\S+\s+)*["']?\$\(/, // env $(xargs < x.env) cmd
  /\beval\s+["']?\$\(\s*(?:cat|grep|sed|awk|xargs|<)\b/, // eval "$(cat x.env)"
  /\bxargs\b[^|;&]*<\s*["']?\S*(?:\.env\b|\/etc\/)/, // xargs < /etc/pos/x.env
  /\bwhile\b[^\n]*\bread\b[^\n]*\bexport\b/, // while read l; do export "$l"; done < x.env, on one line
]
const bad = (s) => BAD.some((re) => re.test(s))
/** A `while read` loop that exports what it reads, over several lines: flagged at its `while` line. */
const LOOP = /\bwhile\b[^\n]*\bread\b(?:(?!\bdone\b)[^\n])*\n(?:(?:(?!\bdone\b)[^\n])*\n){0,6}?(?:(?!\bdone\b)[^\n])*\bexport\b/g
const FENCE = /^\s*(?:>\s*)*(`{3,}|~{3,})/
const PROHIBITION = /^\s*(?:[-*>]\s+|\d+\.\s+)*(?:\*\*|__)?\s*never\b/i

/** Line numbers (1-based) of a markdown text that load an env file with the shell. */
export function offenders (text) {
  const out = []
  let fence = null
  const code = [] // [line number, text] of every line inside a fence, for the loops that span lines
  text.split('\n').forEach((line, i) => {
    const f = FENCE.exec(line)
    if (f) {
      if (fence === null) fence = f[1]
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null
      code.push([i + 1, ''])
      return
    }
    if (fence !== null) { code.push([i + 1, line]); if (bad(line)) out.push(i + 1); return }
    if (PROHIBITION.test(line)) return // the prohibition may name what it forbids
    for (const m of line.matchAll(/`([^`]+)`/g)) if (bad(m[1])) { out.push(i + 1); break }
  })
  return merge(out, loops(code))
}

/** Lines of `while read` loops that export what they read, from [line number, text] pairs. */
function loops (numbered) {
  const joined = numbered.map(([, l]) => l).join('\n')
  const out = []
  for (const m of joined.matchAll(LOOP)) out.push(numbered[joined.slice(0, m.index).split('\n').length - 1][0])
  return out
}
const merge = (a, b) => [...new Set([...a, ...b])].sort((x, y) => x - y)

/** Line numbers of a shell script, a systemd unit or a workflow that load an env file with the shell. Every line is
 *  code but a comment: a comment may name the pattern, as the prohibition in a runbook does. */
export function scriptOffenders (text) {
  const numbered = text.split('\n').map((l, i) => [i + 1, /^\s*[#;]/.test(l) ? '' : l])
  return merge(numbered.filter(([, l]) => bad(l)).map(([n]) => n), loops(numbered))
}
/** A file read as a script: by its extension, or by a shell shebang on a file with none. */
const SCRIPT_EXT = /\.(sh|bash|service|timer|socket|path|mount|target|conf|ya?ml)$/
const isScript = (name, head) => SCRIPT_EXT.test(name) || (!/\.[A-Za-z0-9]+$/.test(name) && /^#!\s*\/(?:usr\/)?(?:bin\/)?(?:env\s+)?(?:ba|da|z)?sh\b/.test(head))

console.log('the rule catches what it should')
const PROBES = [
  ['```sh\n( set -a; . /etc/pos/backup.env; set +a; restic snapshots )\n```', 'set -a and a dot in a code block'],
  ['```sh\nset -a\n```', 'set -a on its own'],
  ['```sh\nset -ae\n```', 'set -a folded into other flags'],
  ['```sh\ncd /etc/pos && . ./backup.env\n```', 'a dot of a relative .env file'],
  ["```sh\nsh -c '. /etc/pos/backup.env; restic snapshots'\n```", 'a dot inside sh -c'],
  ['```sh\nsource /etc/pos/backup.env\n```', 'source in a code block'],
  ['```\n. /etc/pos/x402-cdp.env && node x.mjs\n```', 'a bare dot at the start of a line'],
  ['```sh\nset -o allexport\n```', 'set -o allexport'],
  ['```sh\nexport $(cat /etc/pos/backup.env | xargs)\n```', '$(cat /etc/...)'],
  ['````sh\nsource /etc/pos/backup.env\n````', 'a four-backtick fence'],
  ['> ```sh\n> source /etc/pos/backup.env\n> ```', 'a fence inside a quote'],
  ['Run `set -a; . /etc/pos/backup.env` first.', 'an inline code span in prose'],
  ['If `systemd-run` is missing (never on Debian), fall back to `. /etc/pos/backup.env`.', 'a line that says never somewhere else'],
]
for (const [text, what] of PROBES) check(`caught: ${what}`, offenders(text).length === 1, text)
const CLEAN = [
  ['```sh\nsystemd-run --quiet --wait --pipe --collect -p EnvironmentFile=/etc/pos/backup.env /usr/bin/restic snapshots\n```', 'systemd-run with EnvironmentFile'],
  ['```sh\nposrestic snapshots --tag pos\n```', 'the posrestic helper'],
  ['   **Never load `backup.env` with the shell** (`. /etc/pos/backup.env`, `source`, `set -a`).', 'the prohibition naming the pattern'],
  ['```sh\nls ./etc/x && cat /etc/os-release && set -e && set +a\n```', 'a relative path, a plain cat, set -e and set +a'],
]
for (const [text, what] of CLEAN) check(`passes: ${what}`, offenders(text).length === 0, text)

console.log('...and its other spellings, in a runbook and in a script or unit (security audit, 08.12)')
const MORE = [
  ["```sh\nexport $(grep -v '^#' /opt/x/alert.env | xargs)\n```", 'export $(grep ... | xargs)'],
  ["```sh\nenv $(grep -v '^#' alert.env) node x.mjs\n```", 'env $(grep ... file)'],
  ['```sh\nnode x.mjs $(xargs < /etc/pos/alert.env)\n```', 'xargs < file'],
  ['```sh\neval "$(cat alert.env)"\n```', 'eval "$(cat file)"'],
  ['```sh\nwhile read -r l; do export "$l"; done < /etc/pos/alert.env\n```', 'while read ... export, on one line'],
  ['```sh\nwhile IFS= read -r line; do\n  case "$line" in \\#*) continue ;; esac\n  export "$line"\ndone < /etc/pos/alert.env\n```', 'while read ... export, over lines'],
]
for (const [text, what] of MORE) check(`caught in a runbook: ${what}`, offenders(text).length === 1, text)
for (const [text, what] of MORE) check(`caught in a script: ${what}`, scriptOffenders(text.replace(/^```sh\n|```$/g, '')).length === 1, text)
check('caught in a unit: ExecStart through sh -c with a dot', scriptOffenders("[Service]\nExecStart=/bin/sh -c '. /etc/pos/alert.env; exec node x.mjs'\n").length === 1)
check('passes in a script: a comment naming the pattern, EnvironmentFile, LoadCredential, a plain while read', scriptOffenders('# never: set -a; . /etc/pos/alert.env\nEnvironmentFile=/etc/pos/web.env\nLoadCredential=alert-token:/etc/pos/alert-token\nwhile read -r f; do echo "$f"; done < list.txt\nexport PATH="$HOME/bin:$PATH"\n').length === 0)
check('a shell script with no extension is read by its shebang, a text file is not', isScript('posrestic', '#!/bin/sh\n') && isScript('x', '#!/usr/bin/env bash\n') && !isScript('LICENSE', 'MIT License') && isScript('stp-web.service', '') && isScript('canary.yml', ''))

const markdown = (root) => {
  const out = []
  const walk = (dir) => {
    for (const n of fs.readdirSync(dir)) {
      // .github holds markdown too, so a dot-directory is read. Not ours: .git, node_modules, and any directory below the
      // top that has a .git of its own (another checkout, a worktree). A link is not followed: git listed the link
      // itself, and a looping one would hang the walk (outside review, 08.12).
      if (n === 'node_modules' || n === '.git') continue
      const p = path.join(dir, n)
      const st = fs.lstatSync(p)
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { if (!fs.existsSync(path.join(p, '.git'))) walk(p) }
      else if (n.endsWith('.md')) out.push(path.relative(root, p).split(path.sep).join('/'))
      else if (SCRIPT_EXT.test(n) || !/\.[A-Za-z0-9]+$/.test(n)) {
        let head = ''
        try { const fd = fs.openSync(p, 'r'); const b = Buffer.alloc(64); head = b.subarray(0, fs.readSync(fd, b, 0, 64, 0)).toString('utf8'); fs.closeSync(fd) } catch (_) {}
        if (isScript(n, head)) scripts.push(path.relative(root, p).split(path.sep).join('/'))
      }
    }
  }
  const scripts = []
  walk(root)
  out.scripts = scripts.sort()
  return out.sort()
}

console.log('the runbooks in the tree')
const files = markdown(ROOT)
const hits = [], unread = []
for (const f of files) {
  let text
  try { text = fs.readFileSync(path.join(ROOT, f), 'utf8') } catch (_) { unread.push(f); continue }
  for (const n of offenders(text)) hits.push(`${f}:${n}`)
}
check(`no markdown file loads an env file with the shell (${files.length} files)`, hits.length === 0, hits.join(', '))
check('...every one of them was read, none skipped', unread.length === 0, unread.join(', '))
{
  const sHits = [], sUnread = []
  const scripts = files.scripts || []
  for (const f of scripts) {
    let text
    try { text = fs.readFileSync(path.join(ROOT, f), 'utf8') } catch (_) { sUnread.push(f); continue }
    for (const n of scriptOffenders(text)) sHits.push(`${f}:${n}`)
  }
  check(`no script, unit or workflow loads an env file with the shell (${scripts.length} scripts)`, sHits.length === 0 && sUnread.length === 0, sHits.concat(sUnread).join(', '))
  if (!INNER) check('...and the units and the deploy script are among them', scripts.includes('scripts/deploy.sh') && scripts.some((f) => /^deployment\/systemd\/.+\.service$/.test(f)) && scripts.some((f) => /^\.github\/workflows\/.+\.yml$/.test(f)), scripts.slice(0, 8).join(','))
}
check('...and deployment/BACKUP.md is among them, with its prohibition still in it', files.includes('deployment/BACKUP.md') && /Never load `backup\.env` with the shell/.test(fs.readFileSync(path.join(ROOT, 'deployment/BACKUP.md'), 'utf8')))

// The gate's own conditions: this suite copied into a tree with no .git, as `git archive` builds a release, must still
// run, still read BACKUP.md, and still catch a bad command. node_modules is skipped there: its READMEs are not ours.
if (!INNER) {
  console.log('run from a release: a tree with no .git')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runbook-env-'))
  const put = (rel, text) => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }
  put('scripts/runbook-env.test.mjs', fs.readFileSync(fileURLToPath(import.meta.url), 'utf8'))
  put('deployment/BACKUP.md', fs.readFileSync(path.join(ROOT, 'deployment/BACKUP.md'), 'utf8'))
  put('node_modules/some-dep/README.md', '```sh\nset -a; . /etc/pos/backup.env\n```\n')
  put('.work/trees/other/.git', 'gitdir: elsewhere\n')
  put('.work/trees/other/README.md', '```sh\nset -a; . /etc/pos/backup.env\n```\n')
  const inner = () => spawnSync(process.execPath, [path.join(tmp, 'scripts', 'runbook-env.test.mjs'), '--inner'], { cwd: os.tmpdir(), encoding: 'utf8' })
  const tail = (r) => (r.stdout + r.stderr).trim().split('\n').slice(-3).join(' | ')
  let r = inner()
  check('it passes there, from another working directory, and reads BACKUP.md', !fs.existsSync(path.join(tmp, '.git')) && r.status === 0 && /ok {3}\.\.\.and deployment\/BACKUP\.md is among them/.test(r.stdout), tail(r))
  check('...having read exactly its one markdown file, node_modules and another checkout skipped', /\(1 files\)/.test(r.stdout), (r.stdout.match(/\(\d+ files\)/) || [''])[0])
  put('docs/restore.md', '```sh\nsource /etc/pos/backup.env\n```\n')
  r = inner()
  check('...and a bad command in a file found on disk fails it there', r.status === 1 && /docs\/restore\.md:2/.test(r.stdout), tail(r))
  fs.rmSync(path.join(tmp, 'docs'), { recursive: true })
  put('.github/PULL_REQUEST_TEMPLATE.md', 'x\n```sh\nsource /etc/pos/backup.env\n```\n')
  r = inner()
  check('...and so does one under .github, a directory whose name starts with a dot', r.status === 1 && /\.github\/PULL_REQUEST_TEMPLATE\.md:3/.test(r.stdout), tail(r))
  fs.rmSync(path.join(tmp, '.github'), { recursive: true })
  put('deployment/systemd/stp-x.service', "[Service]\nExecStart=/bin/sh -c 'set -a; . /etc/pos/x.env; exec node x.mjs'\n")
  r = inner()
  check('...and so does a unit that loads one through sh -c', r.status === 1 && /deployment\/systemd\/stp-x\.service:2/.test(r.stdout), tail(r))
  fs.rmSync(path.join(tmp, 'deployment', 'systemd'), { recursive: true })
  put('scripts/ops/restore', '#!/bin/sh\nexport $(grep -v "^#" /etc/pos/backup.env | xargs)\n')
  r = inner()
  check('...and so does a shell script with no extension', r.status === 1 && /scripts\/ops\/restore:2/.test(r.stdout), tail(r))
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
