// apps/browser-teardown.mjs: a test's browser closes, and its profile goes with it, before the test moves on.
//
// The browser tests used to kill() Chrome, wait 200 ms and remove the profile once. On Linux a kill() ends only the main
// process; its helpers hold the profile a while longer, the one rm fails, and the profile stays in /tmp. Chrome also
// writes scratch of its own to TMPDIR (chrome_url_fetcher_*, .org.chromium.Chromium.*), which nothing removed. On the CI
// host, whose /tmp is a RAM tmpfs shared with production, both piled up (10.12). The buy skill's page test already
// closes its browser this way (packages/buy-skill/buy-stock-token/scripts/page-browser.test.mjs); this is the same for
// the tests under apps/.
import fs from 'node:fs'
import path from 'node:path'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** The environment Chrome starts in: its own scratch goes inside the profile, so it is removed with it. */
export function chromeEnv (profile) {
  const tmp = path.join(profile, 'tmp')
  fs.mkdirSync(tmp, { recursive: true })
  return { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp }
}

/** End the browser (kill, 5 s; SIGKILL, 2 s), then remove the profile, retrying for up to 10 s while a file is held. */
export async function closeBrowser (proc, profile) {
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const exited = new Promise((resolve) => { proc.once('exit', resolve); proc.once('error', resolve) })
    const within = (ms) => Promise.race([exited.then(() => true), sleep(ms).then(() => false)])
    try { proc.kill() } catch (_) {}
    if (!(await within(5000))) { try { proc.kill('SIGKILL') } catch (_) {} await within(2000) }
  }
  if (!profile) return
  for (const t = Date.now(); ; await sleep(200)) {
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }) } catch (_) {}
    if (!fs.existsSync(profile) || Date.now() - t > 10000) return
  }
}
