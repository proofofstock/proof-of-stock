// scripts/workflows-free.test.mjs: the private repository's workflows cannot use a billed machine (B244).
// Run: node scripts/workflows-free.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { billedJobs, PUBLIC_ONLY } from './lib/workflows-free.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const wf = (...job) => ['on:', '  push:', 'jobs:', '  x:', ...job.map((l) => '    ' + l), '    steps:', '      - run: true', ''].join('\n')
const ok = (text) => billedJobs(text).length === 0

console.log('planted workflows')
check('a job on our own runner passes', ok(wf('runs-on: [self-hosted, Linux, X64, stp]')))
check('a hosted job held to the public repository passes', ok(wf('if: ' + PUBLIC_ONLY, 'runs-on: ubuntu-latest')))
check('...also with a further condition joined by &&', ok(wf('if: ' + PUBLIC_ONLY + " && github.ref == 'refs/heads/main'", 'runs-on: ubuntu-latest')))
check('a hosted job is refused', !ok(wf('runs-on: ubuntu-latest')))
check('a condition that || can get around is refused', !ok(wf('if: ' + PUBLIC_ONLY + " || github.event_name == 'push'", 'runs-on: ubuntu-latest')))
check('...nor after a further && clause', !ok(wf('if: ' + PUBLIC_ONLY + ' && github.ref == "x" || always()', 'runs-on: ubuntu-latest')))
check('a condition naming another repository is refused', !ok(wf("if: github.repository != 'proofofstock/proof-of-stock'", 'runs-on: ubuntu-latest')))
check('a condition continued on the next line is refused', !ok(wf('if: ' + PUBLIC_ONLY, '  || true', 'runs-on: ubuntu-latest')))
check('...also past a comment line', !ok(wf('if: ' + PUBLIC_ONLY, '# note', '  || true', 'runs-on: ubuntu-latest')))
check('a runner label continued on the next line is refused', !ok(wf('if: ' + PUBLIC_ONLY, 'runs-on: ubuntu-latest', '  -8-cores')))
for (const label of ['ubuntu-latest-8-cores', 'macos-15-xlarge', '[ubuntu-latest, gpu]']) {
  check('a larger runner held to the public repository is refused: ' + label, !ok(wf('if: ' + PUBLIC_ONLY, 'runs-on: ' + label)))
}
check('the public copy: a standard runner needs no condition', billedJobs(wf('runs-on: ubuntu-latest'), { exported: true }).length === 0)
check('the public copy: a larger runner is refused', billedJobs(wf('runs-on: ubuntu-latest-8-cores'), { exported: true }).length > 0)
check('a second jobs block is refused', !ok(wf('runs-on: [self-hosted]') + 'jobs:\n  y:\n    runs-on: ubuntu-latest\n'))
check('text beside an expression is refused', !ok(wf('if: ' + PUBLIC_ONLY + ' && ${{ false }}', 'runs-on: ubuntu-latest')))
check('a # that would cut a condition short is refused', !ok(wf('if: ' + PUBLIC_ONLY + " && contains('a #b', 'c') || true", 'runs-on: ubuntu-latest')))
check('a second runs-on after ours is refused', !ok(wf('runs-on: [self-hosted]', 'runs-on: ubuntu-latest')))
check('a label that only starts like ours is refused', !ok(wf('runs-on: [self-hosted-like]')) && !ok(wf('runs-on: [self-hosted')))
check('a line at the margin does not hide a later job', !ok(wf('name: "a', 'runs-on: [self-hosted]') + 'b"\n  y:\n    runs-on: ubuntu-latest\n'))
check('a value left open over lines is refused', !ok(wf('name: "a', 'runs-on: [self-hosted]')))
check('a runner picked by an expression is refused', !ok(wf('runs-on: ${{ matrix.os }}')))
check('a label that only contains the word is refused', !ok(wf('runs-on: not-self-hosted-ubuntu')))
check('a called workflow with no condition is refused', !ok(wf('uses: a/b/.github/workflows/c.yml@main')))
check('a second runs-on does not hide the first', !ok(wf('runs-on: ubuntu-latest', 'runs-on: [self-hosted]')))
check('a job written on one line is refused', !ok('jobs:\n  x: { runs-on: ubuntu-latest }\n'))
check('a merge key is refused', !ok(wf('<<: *hosted', 'runs-on: [self-hosted]')))
check('a billed job after a clean one is refused', !ok(wf('runs-on: [self-hosted]') + '  y:\n    runs-on: ubuntu-latest\n'))
check('a file without a jobs block is refused', !ok('on: push\njobs: {}\n'))

console.log('this tree')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// The public copy has no deny list (the export removes it): its own workflows are held to the standard labels.
const exported = !fs.existsSync(path.join(ROOT, 'scripts/public-deny.txt'))
{
  const dir = path.join(ROOT, '.github/workflows')
  const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))
  check('there are workflows to read', files.length > 0)
  for (const f of files) {
    const problems = billedJobs(fs.readFileSync(path.join(dir, f), 'utf8'), { exported })
    check(f + ': no job can be billed', problems.length === 0, problems.join('; '))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
