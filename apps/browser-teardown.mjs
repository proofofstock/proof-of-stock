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

// Chrome puts its singleton socket in TMPDIR, as .org.chromium.Chromium.XXXXXX/SingletonSocket, and a Unix socket
// path is capped at 108 bytes. Under a lock run the profile already sits two private temp dirs deep, and a TMPDIR
// inside it made that path too long: Chrome never wrote DevToolsActivePort and every browser suite on the CI host
// skipped in CI (12.12, the /stats layout locks). Where it would be too long, the scratch goes to a short directory of
// its own under /tmp instead, removed with the profile by closeBrowser.
export const SOCKET_PATH_MAX = 107
const SOCKET_TAIL = '/.org.chromium.Chromium.XXXXXX/SingletonSocket'.length
const shortScratch = new Map() // profile → the short directory made for it

/** The environment Chrome starts in: its own scratch goes inside the profile, so it is removed with it. */
export function chromeEnv (profile, { platform = process.platform, shortRoot = '/tmp' } = {}) {
  let tmp = path.join(profile, 'tmp')
  if (platform !== 'win32' && tmp.length + SOCKET_TAIL > SOCKET_PATH_MAX) {
    tmp = fs.mkdtempSync(path.join(shortRoot, 'pc-'))
    shortScratch.set(profile, tmp)
  } else fs.mkdirSync(tmp, { recursive: true })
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
  const dirs = [profile, ...(shortScratch.has(profile) ? [shortScratch.get(profile)] : [])]
  shortScratch.delete(profile)
  // Helpers can recreate a profile just after the parent exits. Require a quiet interval,
  // rather than returning on the first successful removal.
  let absentSince = null
  for (const t = Date.now(); ; await sleep(200)) {
    if (dirs.some((d) => fs.existsSync(d))) absentSince = null
    for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }) } catch (_) {} }
    if (dirs.every((d) => !fs.existsSync(d))) {
      absentSince ??= Date.now()
      if (Date.now() - absentSince >= 500) return
    } else absentSince = null
    if (Date.now() - t > 10000) return
  }
}
