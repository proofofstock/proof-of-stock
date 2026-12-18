// The root glama.json names the maintainers Glama lets manage the server listing of the public repository. It is not
// a claim: the claim that proves /mcp is ours stays on the host (deployment/PUBLISHING.md) and never enters git.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

let failed = 0
const check = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++ }

const text = fs.readFileSync(new URL('../glama.json', import.meta.url), 'utf8')
let j = null
try { j = JSON.parse(text) } catch {}
check('glama.json parses', j !== null)
check('it points at Glama\'s server schema', j?.$schema === 'https://glama.ai/mcp/schemas/server.json')
check('it names the maintainers and nothing else', j && Object.keys(j).sort().join(',') === '$schema,maintainers')
check('the maintainers are GitHub logins', Array.isArray(j?.maintainers) && j.maintainers.length > 0 && j.maintainers.every((m) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(m)))
check('it holds no claim', !/glama_claim_/i.test(text))

const ign = fs.readFileSync(new URL('../.gitignore', import.meta.url), 'utf8')
// The public export carries a plain .gitignore that names nothing of ours (scripts/export-public.sh refuses one that
// says "glama" or "claim") and has no scripts/public-deny.txt. There the ignore rules are not ours to check; what the
// tree tracks still is, below.
const isExport = !fs.existsSync(new URL('./public-deny.txt', import.meta.url))
if (isExport) console.log('skip the ignore-rule checks: the public export has a plain .gitignore')
if (!isExport) check('every other glama*.json and claim file is still kept out of git', /^glama\*\.json$/m.test(ign) && /^glama_claim\*$/m.test(ign) && /^\*\.claim$/m.test(ign))
if (!isExport) check('only the root glama.json is let through', (ign.match(/^!.*glama.*$/gm) || []).map((l) => l.trim()).join() === '!/glama.json')

// Asked of git itself, so line order and any wider negation count, not only the lines this file names.
const root = new URL('..', import.meta.url)
// The host gates a release unpacked from an archive, with no .git: there only the file checks above can run. CI and
// every checkout have git, and run the rest.
const inGit = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' }).stdout?.trim() === 'true'
if (!inGit) console.log('skip the git checks: not a git checkout (a release on the host)')
// CI always runs in a checkout: there a git that cannot answer is a failure, never a skip.
if (process.env.CI) check('CI runs the git checks', inGit)
const ignored = (p) => {
  const r = spawnSync('git', ['check-ignore', '-q', '--no-index', p], { cwd: root })
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed on ${p}: ${r.stderr}`)
  return r.status === 0
}
if (inGit) check('git tracks the root glama.json', !ignored('glama.json'))
if (inGit && !isExport) for (const p of ['glama_claim.json', 'glama-claim.json', 'glama_claim_x', 'glama-verify.json', 'glama_mcp_claim.json',
  'public/glama.json', 'apps/glama.json', 'deployment/glama.json', 'x.claim', 'apps/x.claim']) {
  check(`git ignores ${p}`, ignored(p))
}

// Ignore rules do not touch a file once it is committed, so the repository's own list is read too.
const tracked = inGit && spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
if (tracked && tracked.status === 0) {
  const names = tracked.stdout.split('\0').filter(Boolean)
  const stray = names.filter((n) => n !== 'glama.json' && (/(^|\/)glama[^/]*\.json$/i.test(n) || /(^|\/)glama[_-]claim/i.test(n) || /\.claim$/.test(n)))
  check('git holds no glama*.json but the root one, and no claim file', stray.length === 0)
}

if (failed) { console.error(`${failed} check(s) failed`); process.exit(1) }
