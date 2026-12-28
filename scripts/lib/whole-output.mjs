// @ts-check
// scripts/lib/whole-output.mjs: loaded into a suite before its own code, so what it prints before process.exit() arrives.
//
// WHY. On Linux and macOS a Node process writes to a pipe without waiting: once the pipe is full, the rest is queued in
// the process, and process.exit() throws that queue away. The pipe holds only a few hundred short lines. A suite that
// prints more than that and then exits at once on red loses its last lines whenever its reader is a moment late, and
// the FAIL line is among the last. A mutation lock then said "red, but the line it must print is absent" about a
// mutation it had caught. With the handle set to blocking, a write waits for the reader instead, as it already does on
// Windows.
//
// scripts/lib/run-group.mjs loads it with NODE_OPTIONS into the suite only. It takes itself out of NODE_OPTIONS first,
// so nothing the suite starts gets it: a server a suite starts and does not read must not stand still on a full pipe.
const own = `--import=${import.meta.url}`
const given = process.env.NODE_OPTIONS || ''
// run-group.mjs put it last, after a space. What was there before is given back as it was, to the letter.
if (given === own) delete process.env.NODE_OPTIONS
else if (given.endsWith(' ' + own)) process.env.NODE_OPTIONS = given.slice(0, -own.length - 1)

for (const stream of [process.stdout, process.stderr]) {
  // A file or a worker's stream has no such handle, and needs none.
  const handle = /** @type {{ _handle?: { setBlocking?: (on: boolean) => number } }} */ (/** @type {unknown} */ (stream))._handle
  handle?.setBlocking?.(true)
}
