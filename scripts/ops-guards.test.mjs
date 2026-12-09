// scripts/ops-guards.test.mjs: two guards from the 08.12 audit that live outside the app.
//   1. No workflow reads an Actions secret other than the per-run GITHUB_TOKEN. The public repository's workflows run
//      on a public log; a canary or publisher that holds a bot token or a signing key there is one leaked log line or
//      one bad action away from losing it. Alerts go from the host (stp-health reads the canary runs), and the MCP
//      registry is published from the owner's machine (scripts/mcp-registry-publish.sh).
//   2. deploy.sh never switches to a release directory built from another commit with the same 7-character sha.
//
// Run: node scripts/ops-guards.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Every secret a workflow names: secrets.X, secrets['X'], and any ${{ }} that hands over the whole secrets object. */
export function secretsOf (text) {
  const out = []
  for (const m of text.matchAll(/\bsecrets\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_]*)|\[\s*['"]([^'"]+)['"]\s*\])/g)) out.push(m[1] || m[2])
  for (const m of text.matchAll(/\$\{\{([^}]*)\}\}/g)) if (/\bsecrets\b(?!\s*(?:\.|\[))/.test(m[1])) out.push('(all secrets)')
  for (const m of text.matchAll(/^\s*secrets:\s*inherit\b/gm)) out.push('(inherit: ' + m[0].trim() + ')')
  return out
}

console.log('workflows hold no secret but GITHUB_TOKEN')
{
  check('the reader sees each form a secret can be named in', JSON.stringify(secretsOf("a: ${{ secrets.FOO }}\nb: ${{ secrets['BAR'] }}\nc: ${{ toJSON(secrets) }}\n    secrets: inherit\nd: ${{ secrets.GITHUB_TOKEN }}\n# nothing here needs secrets.\n")) === JSON.stringify(['FOO', 'BAR', 'GITHUB_TOKEN', '(all secrets)', '(inherit: secrets: inherit)']))
  const dir = path.join(ROOT, '.github', 'workflows')
  const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))
  check('the workflows are found', files.length >= 3 && files.includes('canary.yml'), files.join(','))
  const bad = files.flatMap((f) => secretsOf(fs.readFileSync(path.join(dir, f), 'utf8')).filter((s) => s !== 'GITHUB_TOKEN').map((s) => f + ': ' + s))
  check('no workflow names a secret other than GITHUB_TOKEN', bad.length === 0, bad.join(', '))
  check('the MCP registry is not published from a workflow', !files.includes('mcp-registry.yml'))
}

console.log('deploy.sh and a short sha shared by two commits')
{
  const sh = spawnSync('sh', ['-c', 'echo ok'], { encoding: 'utf8' })
  if (sh.status !== 0) check('a POSIX sh to run deploy.sh with', false, String(sh.error || sh.stderr))
  else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-deploy-'))
    const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin)
    // The host's flock is util-linux; here a stub that always gets the lock, so only deploy.sh's own checks decide.
    fs.writeFileSync(path.join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    const base = path.join(tmp, 'stp')
    const A = 'abc1234' + '0'.repeat(33), B = 'abc1234' + 'f'.repeat(33)
    const run = (full, built) => {
      fs.rmSync(base, { recursive: true, force: true })
      fs.mkdirSync(path.join(base, 'current'), { recursive: true })
      fs.writeFileSync(path.join(base, 'current', '.release-sha'), A + '\n')
      fs.mkdirSync(path.join(base, 'releases', 'abc1234'), { recursive: true })
      fs.writeFileSync(path.join(base, 'releases', 'abc1234', '.release-sha'), built + '\n')
      fs.mkdirSync(path.join(base, 'incoming'), { recursive: true })
      const sep = process.platform === 'win32' ? ';' : ':'
      return spawnSync('sh', [path.join(ROOT, 'scripts', 'deploy.sh').split(path.sep).join('/'), full, path.join(base, 'incoming').split(path.sep).join('/'), A, 'e'.repeat(64)], { // the archive hash ship.sh passes: these runs never reach the archive
        encoding: 'utf8', env: { ...process.env, STP_BASE: base.split(path.sep).join('/'), PATH: bin + sep + process.env.PATH, HEALTH_WAIT_S: '1' },
      })
    }
    const clash = run(B, A)
    check('a release directory built from another commit with the same short sha is refused (exit 3)', clash.status === 3 && /REFUSED: .*built from abc12340+, not abc1234f+/.test(clash.stdout), clash.status + ' ' + clash.stdout + clash.stderr)
    check('...and nothing is switched: current still names the running commit', fs.readFileSync(path.join(base, 'current', '.release-sha'), 'utf8').trim() === A)
    const same = run(B, B)
    check('the same full sha passes that check (and goes on to the next step)', !/built from/.test(same.stdout) && !/REFUSED/.test(same.stdout), same.status + ' ' + same.stdout)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
