// Every file that starts a browser turns off the features that make Chrome try an empty Windows
// password (see demo-browser-launch.mjs): without that, a run of browser suites locks a Windows account.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NO_OS_PASSWORD_PROBE, CHROME_FLAGS } from './demo-browser-launch.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let bad = 0
const check = (name, ok) => { console.log((ok ? '  ok   ' : '  FAIL ') + name); if (!ok) bad++ }
const files = ['apps', 'scripts', 'packages'].flatMap((top) => fs.readdirSync(path.join(ROOT, top), { recursive: true })
  .map((f) => path.join(top, String(f)).split(path.sep).join('/'))
  .filter((f) => (f.endsWith('.mjs') || f.endsWith('.sh')) && !f.endsWith('.test.mjs') && !f.includes('node_modules/') && f !== 'apps/browser-launch-flags.test.mjs'))
// A launch line: it names a profile of its own, or starts headless. Tests are matched on the profile only, since they
// also quote the flags they assert.
const isLaunch = (l) => l.includes('--user-data-dir=') || (l.includes('--headless=new') && !l.includes('CHROME_FLAGS.includes') && !l.includes('.every('))
const tests = fs.readdirSync(path.join(ROOT, 'apps')).filter((f) => f.endsWith('-browser.test.mjs')).map((f) => 'apps/' + f)
  .concat('packages/buy-skill/buy-stock-token/scripts/page-browser.test.mjs')
  .filter((f) => fs.existsSync(path.join(ROOT, f)))
const launchers = [...files, ...tests].filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').some(isLaunch))

check('the shared runner flags turn the probe off', CHROME_FLAGS.includes(NO_OS_PASSWORD_PROBE))
check('the sweep finds the launchers', launchers.length > 0)
for (const f of launchers) {
  // Per launch line, so a file with one guarded and one bare launch still fails.
  const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').filter(isLaunch)
  check(f, lines.every((l) => l.includes('...CHROME_FLAGS') || l.includes('NO_OS_PASSWORD_PROBE') || l.includes(NO_OS_PASSWORD_PROBE)))
}
console.log(bad ? `\n${bad} failed` : '\nall passed')
process.exit(bad ? 1 : 0)
