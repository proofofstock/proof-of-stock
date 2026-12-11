// scripts/lib/stop-at-expect.mjs: under a mutation lock, end the suite once it has printed the line the lock requires.
//
// scripts/mutate-lock.mjs runs a suite once per mutation and hands it MUTATE_LOCK_EXPECT, the FAIL line it must print.
// Red with that line is the lock's whole verdict; whatever the suite runs after it only spends the lock shard's time.
// In apps/stocks-simulate.test.mjs, the suite with the most mutations, the required line came on average a little
// before the middle of the run (11.12), so the rest of every mutated run was spent for nothing.
//
// Never active outside a mutation run: without MUTATE_LOCK_EXPECT this does nothing, and a plain `npm test` runs every
// check. It only ever ends a run that is already red with the required line, so it cannot turn red into green.
const EXPECT = process.env.MUTATE_LOCK_EXPECT || null
let ending = false

/** Call with every FAIL line the suite prints, after printing it. */
export function stopAtExpect (line) {
  if (!EXPECT || ending || !String(line).includes(EXPECT)) return
  ending = true
  process.exitCode = 1
  // Exit once what is already written has gone out: the lock reads the line from a pipe, and a pipe can be asynchronous.
  // `exit` handlers still run, so a suite's own cleanup on exit still happens.
  process.stdout.write('', () => process.exit(1))
}
