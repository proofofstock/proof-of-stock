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

// On a Windows PC with a local account, Chrome and Edge started on a fresh profile may try to sign in to Windows with an
// empty password, to learn whether the account has one. Windows counts each try as a wrong password, so a run of browser
// suites locks the owner out of the machine. With these two features off the browser does not ask. Every launch with a
// profile of its own passes this; apps/browser-launch-flags.test.mjs holds that.
export const NO_OS_PASSWORD_PROBE = '--disable-features=AutofillAiWalletPrivatePasses,AutofillAmbientAutofill'

// The flags every test browser starts with.
//
// Hosted runner (--no-sandbox, --disable-dev-shm-usage): no sandbox (no user namespaces in a container) and a
// /tmp-backed shared memory, because /dev/shm is small there and Chrome dies in it. Both are already the safe choice for
// a test browser on loopback.
//
// No crash reporter (--disable-crash-reporter, --disable-breakpad): chrome_crashpad_handler can leave the browser's
// process group and tree both (setsid), so no kill of the browser reaches it, and a test browser has no crash to report
// (outside review of #704).
export const CHROME_FLAGS = ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter', '--disable-breakpad', NO_OS_PASSWORD_PROBE]
