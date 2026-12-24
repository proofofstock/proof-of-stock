# Contributing

## New code is typed

Owner rule of 2026-12-16.

- A new file or module is TypeScript, or JavaScript with JSDoc types checked by `tsc --checkJs` (`// @ts-check` on
  its first line), or Rust for CPU-heavy work.
- No new untyped JavaScript.
- Existing files are not rewritten for this. When a file is split or substantially rewritten, the new parts are typed.
- Python analytics stay Python.

The rule is held in CI. There is no build step: JavaScript stays JavaScript, the types live in JSDoc comments, and
`tsc` only reads them. `npm run typecheck` runs both checks on your machine.

- **The type check.** `scripts/typecheck.mjs` finds every TypeScript module and every JavaScript file that carries
  `// @ts-check` on its first line (the second, after a shebang), and runs `tsc --strict` on them: `tsconfig.json`
  for the Node code, `tsconfig.browser.json` for the site's scripts in `apps/stocks-web/`. Nobody keeps that list by
  hand; adding the line is what opts a file in.
- **The ratchet.** `scripts/ts-unchecked.txt` lists the JavaScript modules under `apps/`, `evm/` and `scripts/` that
  had no `// @ts-check` when the ratchet started. Tests and fixtures are out of scope. `scripts/ts-ratchet.mjs` fails
  when:
  - a module that is not on the list has no `// @ts-check`: a new module, or a typed one that lost the line;
  - a module on the list has the line now, or no longer exists: take it off with
    `node scripts/ts-ratchet.mjs --shrink --write` in the same pull request;
  - the list gains a name. It only ever shrinks: never add a module to it to get a pull request through.

  What is out of scope is out by name: a `test` or `fixture` in a file's name or folder, and anything outside `apps/`,
  `evm/` and `scripts/` (`packages/`, `deployment/`). Putting a module there skips the ratchet, and it shows in review:
  a reviewer should ask why.
- **Shrinking the list.** When you edit a module on the money or decision path (payments, the buy check, simulation,
  verdicts, signing), add `// @ts-check` to it in the same pull request and type what you touched. Type it for real:
  JSDoc for what it takes and returns, not a sprinkle of `any` to make the errors go away.

Both run in CI: `scripts/typecheck.test.mjs` in `npm test`, with `POS_TYPES_TEST=required` so a missing TypeScript
install fails instead of skipping, and the list is compared with the one on `main`.
