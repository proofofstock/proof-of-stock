import assert from 'node:assert/strict'
import { main } from './cli.mjs'

for (const code of [0, 1, 2]) {
  const printed = [], calls = []
  const actual = await main(['doctor', '--policy', 'policy.json'], {
    print: (l) => printed.push(l),
    doctorImpl: async (args) => { calls.push(args); return { code, lines: ['doctor result'] } },
  })
  assert.equal(actual, code, 'doctor exit code reaches the caller')
  assert.deepEqual(calls, [['--policy', 'policy.json']], 'doctor receives only its own arguments')
  assert.deepEqual(printed, ['doctor result'], 'doctor output reaches the caller')
}
const printed = []
assert.equal(main(['--help'], { print: (l) => printed.push(l) }), 0)
assert.match(printed.join('\n'), /doctor.*verify-journal/, 'help names both commands')
assert.equal(main(['other'], { print: () => {} }), 2)
assert.equal(main(['verify-journal'], { print: () => {} }), 2)
console.log('CLI dispatch passed: doctor and verify-journal remain available')
