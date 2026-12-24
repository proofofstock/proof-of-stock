// scripts/text-hygiene.test.mjs: no Cyrillic letter and no em or en dash anywhere in the tracked tree (owner, 12.11):
// code, comments, docs, tests and file names. The two internal docs the public export replaces with stubs are left out.
// To name a look-alike letter in an example, write its code point (U+0410).
//
// The files are the repository's (scripts/lib/repo-files.mjs): in a checkout, the tracked ones and the new ones not
// ignored, so a file is checked before it is committed; in a release built from `git archive`, which has no .git and
// is where the deploy gate runs `npm test`, the tree walked with the rules of .gitignore. Until 12.12 the release
// listed nothing and every rule here passed over zero files in every deploy (outside review, 12.12).
//
// Run: node scripts/text-hygiene.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { repoFiles, gitignoreRule, ignoredBy } from './lib/repo-files.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
process.chdir(ROOT) // every path below is relative to the root, whatever directory the run started in
const INNER = process.argv.includes('--inner') // run by itself from a copy with no .git, at the end

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const { files, source } = repoFiles(ROOT)
check(`the files to read are found (${source}): ${files.length}, among them this test and package.json`, files.length > 100 && files.includes('scripts/text-hygiene.test.mjs') && files.includes('package.json'), files.length)

const STUBBED = new Set(['docs/stocks-truth-layer-tz.md', 'docs/stocks-passport-agent.md'])
const BINARY = /\.(png|ico|jpg|jpeg|gif|webp|woff2?|gz|zip)$/i
const BAD = /[\u0400-\u04FF\u2013\u2014]/ // Cyrillic, en dash, em dash: written as code points so this file passes itself
const hits = []
for (const f of files) {
  if (STUBBED.has(f)) continue
  if (BAD.test(f)) { hits.push(`${f} (file name)`); continue }
  if (BINARY.test(f)) continue
  let text
  try { text = fs.readFileSync(f, 'utf8') } catch (_) { continue }
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) if (BAD.test(lines[i])) { hits.push(`${f}:${i + 1}`); if (hits.length > 40) break }
}
check(`no Cyrillic and no em or en dash in ${files.length} tracked files`, hits.length === 0, hits.slice(0, 20).join(', '))
// Nothing of a run may be committed. On 11.11 a local preview was started with the analytics directory set to a
// Windows path whose backslashes were eaten as escapes, so the counter wrote its hits into a directory of that mangled
// name in the repository root, and "git add -A" swept it into the public export (removed 13.11). A top-level entry is
// deliberate and rare, so the list of them is written out here: anything else is a stray.
const TOP_LEVEL = new Set(['.gitattributes', '.github', '.gitignore', 'apps', 'CHANGELOG.md', 'changelog.d', 'denylist', 'deployment', 'docs', 'evm', 'glama.json', 'LICENSE', 'package.json', 'package-lock.json', 'packages', 'README.md', 'schemas', 'scripts', 'SECURITY.md', 'server.json', 'tests', 'tsconfig.browser.json', 'tsconfig.json'])
const stray = [...new Set(files.map((f) => f.split('/')[0]))].filter((t) => !TOP_LEVEL.has(t))
check('no stray entry in the repository root', stray.length === 0, stray.join(', '))
// A claim or a token that proves something is ours belongs on the host, never here: this repository is exported to a
// public one, and a published ownership claim is a claim anyone can read. The owner asked for this on 13.11 after a
// Glama claim was committed by mistake. Matched by value, so a rename or a new directory does not get around it.
const OWNERSHIP_CLAIM = /glama_claim_[A-Za-z0-9_-]{16,}|_glama-claim\./
const claims = files.filter((f) => !BINARY.test(f) && !/text-hygiene\.test\.mjs$/.test(f)).filter((f) => { try { return OWNERSHIP_CLAIM.test(fs.readFileSync(f, 'utf8')) } catch (_) { return false } })
check('no ownership claim of ours is committed; those live on the host', claims.length === 0, claims.join(', '))
// The public copy says what the service does, not which tools wrote or reviewed its code (owner, 24.11). A review is
// credited as "outside review, <date>"; no co-author line, no tool's own directory, no tool named as a reviewer. The
// product's own mentions stay (the clients an agent connects with, the crawlers robots.txt names): the patterns are
// about credit and tooling, not names in general. The words are assembled here so this file passes itself; the same
// patterns stop the export (scripts/public-deny.txt), which is not exported and is left out below.
{
  const w = (...p) => p.join('')
  const T = [w('co', 'dex'), w('fa', 'ble'), w('zco', 'de')].join('|'), ANY = [w('clau', 'de'), w('co', 'dex'), w('fa', 'ble'), w('zco', 'de'), w('cop', 'ilot'), w('chat', 'gpt')].join('|')
  const TRACES = [
    new RegExp(`\\((${T})('s)?( review)?, \\d{1,2}\\.\\d{1,2}`, 'i'),
    new RegExp(`\\b(${ANY})('s)? (review|audit)`, 'i'),
    new RegExp(`\\b(${w('zco', 'de')}|${w('fa', 'ble')})\\b`, 'i'),
    new RegExp(w('co-auth', 'ored-by'), 'i'),
    new RegExp(`${w('gener', 'ated with')} \\[?${w('clau', 'de')}`, 'i'),
    new RegExp(`(^|[\\s/~])\\.(${w('clau', 'de')}|${w('co', 'dex')}|${w('zco', 'de')})/`, 'i'),
  ]
  const skip = new Set(['scripts/public-deny.txt'])
  const traced = []
  for (const f of files) {
    if (STUBBED.has(f) || skip.has(f) || BINARY.test(f)) continue
    let text
    try { text = fs.readFileSync(f, 'utf8') } catch (_) { continue }
    text.split('\n').forEach((l, i) => { if (TRACES.some((re) => re.test(l))) traced.push(`${f}:${i + 1}`) })
  }
  check('no tool is credited for writing or reviewing the code, and no tool directory is named', traced.length === 0, traced.slice(0, 20).join(', '))
  // The probes: each pattern catches the form it is for, and a product mention passes.
  const caught = (s) => TRACES.some((re) => re.test(s))
  check('...the probes: a dated credit, a named review, a co-author line and a tool directory are caught',
    caught(`(${w('Co', 'dex')}, 16.11)`) && caught(`${w('Fa', 'ble')}'s review (21.11)`) && caught(`${w('Co-Auth', 'ored-By')}: x`) && caught(`ignore .${w('clau', 'de')}/`) && caught(`(${w('zco', 'de')} review, 13.11)`))
  check('...and the product\'s own mentions pass: the clients an agent connects with', !caught('Claude, ChatGPT, Cursor and raw JSON-RPC are covered') && !caught("'codex-mcp-client': 'Codex'") && !caught('(outside review, 16.11)'))
}
// Numbers in prose, and how they are kept true. Two rules, because there are two kinds of number.
//
// A number that MOVES (how many tokens are listed, how many the factory made, how many questions the exam asked)
// is never written into a file: it rots the week after, and nobody rereads a paragraph. It is either rendered from
// the live service or not stated. The version is the same kind: it lives in package.json and the pages read it
// from there, so a version written into prose is always the wrong one sooner or later. On 13.11 the docs still
// announced 0.5.0 in seven files, in the rendered page, the raw markdown and llms-full.txt, while the site ran 0.5.1.
// Three more announced it inside a code span, which is why the line below allows for one: that form slipped through
// the first pass and left the three reference pages, the most read of them, a release behind for another day.
//
// A number that is a DECISION (50 addresses a call, a 24 hour window, 7 days of cases) belongs in the documents,
// because a reader needs it. It is kept true by being checked against the constant it describes, here, below.
const docFiles = files.filter((f) => (f.startsWith('docs/') || f === 'README.md') && f.endsWith('.md') && f !== 'CHANGELOG.md')
const versioned = docFiles.filter((f) => /^`?v\d+\.\d+\.\d+[ `]/m.test(fs.readFileSync(f, 'utf8')))
check('no page writes a version into its own text; the pages read it from package.json', versioned.length === 0, versioned.join(', '))
{
  const read = (f) => { try { return fs.readFileSync(f, 'utf8') } catch (_) { return '' } }
  const constant = (f, name) => { const m = read(f).match(new RegExp(`${name} = (\\d+)`)); return m ? Number(m[1]) : null }
  const facts = [
    ['the batch limit', constant('apps/stocks-mcp-http.mjs', 'MAX_VERIFY_BATCH'), [['docs/reference/tools.md', /up to (\d+) addresses/], ['docs/reference/tools.md', /more than (\d+) addresses/], ['docs/reference/http-api.md', /1 to (\d+) addresses/]]],
    ['the public reading window', constant('evm/core/stocks/passport.mjs', 'PUBLIC_WINDOW_H'), [['docs/reference/tools.md', /`hours` \| number \| no \| 1 to (\d+)/]]],
    ['the case window', constant('apps/stocks-history.mjs', 'BULK_WINDOW_DAYS'), [['docs/reference/tools.md', /first seen in the last (\d+) days/]]],
  ]
  const wrong = []
  for (const [what, value, places] of facts) {
    if (value == null) { wrong.push(`${what}: the constant itself was not found`); continue }
    for (const [file, re] of places) {
      const m = read(file).match(re)
      if (!m) wrong.push(`${what}: ${file} no longer states it where this test looks`)
      else if (Number(m[1]) !== value) wrong.push(`${what}: ${file} says ${m[1]}, the code says ${value}`)
    }
  }
  check('every number the documents promise is the number the code uses', wrong.length === 0, wrong.join('; '))
}

// A secret, a key or a dataset that somebody added past .gitignore, by name. .gitignore stops what nobody has added
// yet and `git add -f` walks past it, so this is the net that actually holds: it reads what is TRACKED and fails the
// build. The repository is exported to a public one, so a file here is a file in the open.
const LOOKS_LIKE = [
  [/\.(pem|key|p12|pfx|jks|keystore|ppk)$/i, 'a key or a certificate'],
  [/(^|\/)(\.env($|\..*)|[^/]*\.env)$/i, 'an environment file'],
  [/(^|\/)(\.npmrc|\.netrc|\.pgpass|rclone\.conf)$/i, 'a credential file'],
  [/(^|\/)id_(rsa|ed25519|ecdsa)/i, 'an ssh private key'],
  [/(^|\/)(secrets?|credentials)\./i, 'something named as a secret'],
  [/glama[^/]*\.json$|\.claim$/i, 'an ownership claim of ours'],
  [/\.(sqlite3?|db|parquet)$/i, 'a database or a dataset'],
  [/\.jsonl$/i, 'dataset rows'],
  [/\.ots$/i, 'an anchor proof downloaded from the site'],
]
// denylist/decisions.jsonl is the maintainers' hand-written, public decisions log (11.12), changed by pull request: not run output.
// The root glama.json names the maintainers only (owner, 17.12); scripts/glama-json.test.mjs keeps any claim out of it.
const ALLOWED = [/^tests\/.*\.jsonl$/, /^denylist\/decisions\.jsonl$/, /\.env\.example$/, /^glama\.json$/]
const smell = []
for (const f of files) {
  if (ALLOWED.some((a) => a.test(f))) continue
  const hit = LOOKS_LIKE.find(([re]) => re.test(f))
  if (hit) smell.push(`${f} (${hit[1]})`)
}
check('nothing tracked looks like a secret, a credential or a dataset', smell.length === 0, smell.join(', '))
// A run's own output, wherever it lands: the counter's hit files and the recorder's readings and run rows.
const RUN_OUTPUT = /(^|\/)(hits|stock-peg|stock-peg-runs)-\d{4}-\d{2}-\d{2}\.jsonl$/
const output = files.filter((f) => RUN_OUTPUT.test(f))
check('no file a run wrote is tracked', output.length === 0, output.join(', '))
check('the rule itself catches what it should', BAD.test(String.fromCharCode(0x410)) && BAD.test('a ' + String.fromCharCode(0x2014) + ' b') && BAD.test('1' + String.fromCharCode(0x2013) + '2') && !BAD.test('plain - ascii: text'))

// In a checkout, a new file is read before it is committed (12.12: a run before `git add` passed over the new files),
// and an ignored one is not: a scratch repository with one of each.
if (!INNER) {
  const g = fs.mkdtempSync(path.join(os.tmpdir(), 'text-hygiene-git-'))
  try {
    const git = (...a) => spawnSync('git', ['-C', g, ...a], { encoding: 'utf8' })
    if (git('init', '-q').status === 0) {
      fs.writeFileSync(path.join(g, '.gitignore'), 'secret.env\n')
      fs.writeFileSync(path.join(g, 'tracked.md'), 'x\n')
      git('add', '.gitignore', 'tracked.md')
      fs.writeFileSync(path.join(g, 'new.md'), 'x\n')
      fs.writeFileSync(path.join(g, 'secret.env'), 'x\n')
      const seen = repoFiles(g)
      check('a checkout lists the tracked files and the new ones, never the ignored', seen.source === 'git' && seen.files.includes('tracked.md') && seen.files.includes('new.md') && !seen.files.includes('secret.env'), JSON.stringify(seen))
    } else console.log('  skip git is not installed here: the scratch repository is checked where it is')
  } finally { fs.rmSync(g, { recursive: true, force: true }) }
}

// The gate's own conditions: the repository copied into a tree with no .git, as `git archive` builds a release, with
// what the host adds to it (node_modules, the paid-pass module, the archive's hash), must pass, and a dash planted in
// one of its files must fail it (outside review, 12.12).
if (!INNER) {
  console.log('run from a release: a tree with no .git')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'text-hygiene-'))
  const put = (rel, text) => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }
  try {
    for (const f of files) if (fs.existsSync(f)) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.copyFileSync(f, path.join(tmp, f)) }
    const dash = String.fromCharCode(0x2013)
    put('node_modules/some-dep/README.md', `a ${dash} b\n`)
    // The host's own file is the paid-pass module, which this repository's .gitignore leaves out. The public copy's plain
    // .gitignore does not name it (no money path there), so there the host file planted is one that copy does ignore.
    const ignRules = fs.readFileSync('.gitignore', 'utf8').split('\n').map(gitignoreRule).filter(Boolean)
    const hostFile = ignoredBy(ignRules, 'evm/core/stocks/x402.mjs') ? 'evm/core/stocks/x402.mjs' : '.env'
    put(hostFile, `// a host file, ignored ${dash} not ours to check here\n`)
    // Only the public copy, which has no deny list (the export removes it), may do without that rule.
    check('the paid-pass module is ignored here, unless this is the public copy', hostFile !== '.env' || !fs.existsSync('scripts/public-deny.txt'), hostFile)
    put('.release-archive-sha256', '0'.repeat(64) + '\n')
    put('.work/trees/other/.git', 'gitdir: elsewhere\n')
    put('.work/trees/other/notes.md', `another checkout ${dash} not this one\n`)
    const inner = () => spawnSync(process.execPath, [path.join(tmp, 'scripts', 'text-hygiene.test.mjs'), '--inner'], { cwd: os.tmpdir(), encoding: 'utf8' })
    const tail = (r) => (r.stdout + r.stderr).trim().split('\n').filter((l) => /FAIL|passed/.test(l)).slice(-4).join(' | ')
    let r = inner()
    check('it passes there, from another working directory, having walked the tree', !fs.existsSync(path.join(tmp, '.git')) && r.status === 0 && /ok {3}the files to read are found \(walk\)/.test(r.stdout), tail(r))
    check('...the same files as here: node_modules, an ignored host file and another checkout left out', (r.stdout.match(/found \(walk\): (\d+),/) || [])[1] === String(files.filter((f) => fs.existsSync(f)).length), (r.stdout.match(/found \(walk\): \d+/) || [''])[0] + ' vs ' + files.length)
    put('docs/planted.md', `a dash ${dash} planted\n`)
    r = inner()
    check('...and a dash planted in a file of the tree fails it there, by name', r.status === 1 && /docs\/planted\.md:1/.test(r.stdout), tail(r))
    fs.rmSync(path.join(tmp, 'docs', 'planted.md'))
    fs.rmSync(path.join(tmp, 'package.json'))
    fs.rmSync(path.join(tmp, '.gitignore'))
    for (const e of fs.readdirSync(tmp)) if (e !== 'scripts') fs.rmSync(path.join(tmp, e), { recursive: true, force: true })
    r = inner()
    check('...and a tree with almost nothing in it is a failure, never a pass over nothing', r.status !== 0, tail(r))
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'text-hygiene-empty-'))
    let threw = false
    try { repoFiles(empty) } catch (_) { threw = true } finally { fs.rmSync(empty, { recursive: true, force: true }) }
    check('...and a folder with no files at all is an error, not an empty list', threw)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
