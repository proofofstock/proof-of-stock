// Run every *.test.mjs in the repository (node_modules and dot-directories skipped), or the files named; exit non-zero if
// any fails.
// Dot-directories hold other checkouts (a worktree is a full copy of the repository) and tooling, never our suites.
//
// EVERY SUITE RUNS IN A TEMP DIRECTORY OF ITS OWN, AND MUST LEAVE IT EMPTY. TMPDIR / TMP / TEMP point at a fresh
// directory for each suite (os.tmpdir() reads them), so whatever the suite and the browsers it starts write there is
// seen here. A suite that leaves anything behind is red, by name, with the entries it left: the CI host's /tmp is a
// RAM tmpfs shared with production, and on 10.12 test leftovers (about 20k entries a day, mostly from mutation runs
// that exit before their cleanup) filled it to 2.1 GB and pushed the host into swap. The directory is removed
// afterwards either way, so a leak fails the run without also filling the host.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { privateTmp } from './lib/private-tmp.mjs'

const SKIP = new Set(['node_modules', '.git'])
const tests = []
const walk = (dir) => {
  for (const n of fs.readdirSync(dir)) {
    if (SKIP.has(n) || n.startsWith('.')) continue
    const p = path.join(dir, n)
    if (fs.statSync(p).isDirectory()) walk(p)
    else if (n.endsWith('.test.mjs')) tests.push(path.relative('.', p).split(path.sep).join('/'))
  }
}
// Named suites run instead of all of them (scripts/run-tests.test.mjs runs fixtures this way).
const named = process.argv.slice(2)
if (named.length) tests.push(...named)
else walk('.')
tests.sort()
// No suite found is a broken runner (a moved directory, a renamed suffix), not a pass.
if (!tests.length) { console.log('FAIL no test suites found'); process.exit(1) }
let bad = 0
for (const t of tests) {
  const tmp = privateTmp(os.tmpdir(), 'pos-test-')
  let r, left
  try {
    r = spawnSync(process.execPath, [t], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: { ...process.env, ...tmp.env } })
    left = tmp.leftovers()
  } finally { tmp.remove() }
  const last = (r.stdout.trim().split('\n').pop() || '').trim()
  const leaked = r.status === 0 && left.length > 0
  console.log((r.status === 0 && !leaked ? 'ok   ' : 'FAIL ') + t + '  ' + last)
  if (leaked) {
    bad++
    console.log(`       left ${left.length} entr${left.length === 1 ? 'y' : 'ies'} in its temp directory: ${left.slice(0, 5).join(', ')}${left.length > 5 ? ', …' : ''}` +
      ' (remove them in a finally or an exit handler; a browser test closes its browser and removes its profile)')
    // What the suite said on stderr, where a cleanup that gave up says so (apps/browser-teardown.mjs). Without it a
    // leftover-only failure showed its passing summary and nothing else (26.12).
    const said = r.stderr.trim()
    if (said) console.log(said.slice(-2000).split('\n').map((l) => '       stderr: ' + l).join('\n'))
  } else if (r.status !== 0) { bad++; process.stdout.write(r.stdout.slice(-2000) + r.stderr.slice(-2000)) }
}
console.log(`\n${tests.length - bad}/${tests.length} suites passed`)
process.exit(bad ? 1 : 0)
