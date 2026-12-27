// The launch retry and the CI skip of the Demo Agent's browser test, with a fake launcher.
import { launchBrowser, SKIP_LINE, CHROME_FLAGS } from './demo-browser-launch.mjs'
let bad = 0
const check = (name, ok, extra = '') => { console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + extra)); if (!ok) bad++ }
const run = async (failures, env) => {
  let calls = 0, cleaned = 0; const lines = []
  const r = await launchBrowser({ launch: async () => { calls++; if (calls <= failures) throw new Error('ENOENT DevToolsActivePort'); return 'browser' }, env, log: (l) => lines.push(l), cleanup: async () => { cleaned++ } })
  return { r, calls, cleaned, lines }
}
let x = await run(0, {})
check('a browser that starts is used at once', x.r.ok && x.r.value === 'browser' && x.calls === 1)
x = await run(1, {})
check('one failure is retried and then used, outside CI too', x.r.ok && x.calls === 2 && x.cleaned === 1)
x = await run(2, {})
check('two failures outside CI stay a failure, no skip', !x.r.ok && !x.r.skipped && x.calls === 2 && !x.lines.some((l) => l.includes(SKIP_LINE)))
x = await run(2, { CI: 'true' })
check('two failures in CI are a skip with the reason line printed', !x.r.ok && x.r.skipped && x.lines.some((l) => l.startsWith('SKIP: chrome did not start in CI')))
x = await run(1, { CI: 'true' })
check('one failure in CI is retried and does not skip', x.r.ok && !x.lines.some((l) => l.includes('SKIP')))
x = await run(5, { CI: 'true' })
check('it launches exactly twice, never more', x.calls === 2)
x = await run(2, { CI: 'true', POS_BROWSER_TEST: 'required' })
check('two failures in CI with POS_BROWSER_TEST=required are a failure, never a skip', !x.r.ok && !x.r.skipped && !x.lines.some((l) => l.includes(SKIP_LINE)))
check('the runner flags are there', ['--no-sandbox', '--disable-dev-shm-usage', '--headless=new'].every((f) => CHROME_FLAGS.includes(f)))
check('...and no crash reporter, whose handler can leave the browser\'s process group and so outlive every kill of it', ['--disable-crash-reporter', '--disable-breakpad'].every((f) => CHROME_FLAGS.includes(f)), CHROME_FLAGS.join(' '))
console.log(bad ? `\n${bad} failed` : '\nall passed')
process.exit(bad ? 1 : 0)
