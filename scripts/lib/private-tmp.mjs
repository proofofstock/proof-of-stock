// scripts/lib/private-tmp.mjs: a temp directory for one child process, so what it leaves there can be seen and removed.
//
// os.tmpdir() reads TMPDIR on Linux and macOS, TEMP / TMP on Windows, and Chrome follows TMPDIR for its own scratch;
// all three point at the new directory. Used by scripts/run-tests.mjs (a suite that leaves anything is red) and by
// scripts/mutate-lock.mjs (a mutated run is red by design and often exits before its own cleanup, so the harness
// removes what it left). Inside the parent's temp directory, so a runner's TMPDIR still bounds where it goes.
import fs from 'node:fs'
import path from 'node:path'

export function privateTmp (parent, prefix) {
  const dir = fs.mkdtempSync(path.join(parent, prefix))
  return {
    dir,
    env: { TMPDIR: dir, TMP: dir, TEMP: dir },
    /** Top-level names left in the directory, sorted. */
    leftovers: () => { try { return fs.readdirSync(dir).sort() } catch (_) { return [] } },
    // A browser that is still letting go of its files can make the first removal fail; retried, then left to the
    // host's own age-based cleanup rather than turned into a red run.
    remove: () => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch (_) {} },
  }
}
