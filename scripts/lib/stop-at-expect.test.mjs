// scripts/lib/stop-at-expect.test.mjs: a suite under a mutation lock ends at the line the lock requires, and only then.
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const helper = pathToFileURL(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'stop-at-expect.mjs')).href
// A suite with a red check, then more work, then its own end. The exit handler stands for a suite's cleanup on exit.
const SUITE = `import { stopAtExpect } from ${JSON.stringify(helper)}
process.on('exit', () => console.log('cleanup ran'))
const fail = (l) => { console.log(l); stopAtExpect(l) }
fail('  FAIL an early check')
fail('  FAIL the required check: detail')
await new Promise((r) => setTimeout(r, 50))
console.log('the rest of the suite ran')
process.exit(1)`
const run = (expect) => spawnSync(process.execPath, ['--input-type=module', '-e', SUITE], { encoding: 'utf8', env: { ...process.env, MUTATE_LOCK_EXPECT: expect } })

{
  const r = run('FAIL the required check')
  check('under a lock, the run ends once the required line is printed', !/the rest of the suite ran/.test(r.stdout), r.stdout)
  check('...red, with the required line in its output', r.status === 1 && /FAIL the required check: detail/.test(r.stdout), `${r.status} ${r.stdout}`)
  check('...and the suite\'s exit handlers still run', /cleanup ran/.test(r.stdout), r.stdout)
}
{
  const r = run('FAIL a line this suite never prints')
  check('a FAIL line that is not the required one does not end the run', /the rest of the suite ran/.test(r.stdout), r.stdout)
}
{
  const r = run('')
  check('outside a lock nothing ends the run early', /the rest of the suite ran/.test(r.stdout), r.stdout)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
