// Starting the browser for apps/demo-browser.test.mjs: one retry, and a loud skip on a CI runner whose Chrome will not
// start (07.12: headless Chrome on a GitHub runner died before it wrote DevToolsActivePort). Outside CI it stays a failure.
//
// `launch` is the real launcher (or a fake in the unit test): it starts the browser and resolves with whatever the test
// needs, or rejects when the browser did not come up. `cleanup` is told about a failed attempt before the next one.
export const SKIP_LINE = 'SKIP: chrome did not start in CI'

export async function launchBrowser ({ launch, env = process.env, log = console.log, cleanup = async () => {}, attempts = 2 }) {
  let lastError = null
  for (let i = 1; i <= attempts; i++) {
    try { return { ok: true, value: await launch(i) } } catch (e) {
      lastError = e
      try { await cleanup(e) } catch (_) { /* a half-started browser may hold files */ }
      if (i < attempts) log(`  retry: the browser did not start (${String(e && e.message || e).slice(0, 160)}), trying once more`)
    }
  }
  // POS_BROWSER_TEST=required (CI, the export run, the canary's workflow) never skips: a browser test or a watchman that
  // skipped says nothing, and reads as green (outside review of #568, 16.12).
  if (env.CI && env.POS_BROWSER_TEST !== 'required') { log(SKIP_LINE + ` (${String(lastError && lastError.message || lastError).slice(0, 160)})`); return { ok: false, skipped: true, error: lastError } }
  return { ok: false, skipped: false, error: lastError }
}

// Flags for a hosted runner: no sandbox (no user namespaces in a container) and a /tmp-backed shared memory, because
// /dev/shm is small there and Chrome dies in it. Both are already the safe choice for a test browser on loopback.
export const CHROME_FLAGS = ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage']
