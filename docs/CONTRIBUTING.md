# Contributing

## New code is typed

Owner rule of 2026-12-16.

- A new file or module is TypeScript, or JavaScript with JSDoc types checked by `tsc --checkJs` (`// @ts-check` on
  its first line), or Rust for CPU-heavy work.
- No new untyped JavaScript.
- Existing files are not rewritten for this. When a file is split or substantially rewritten, the new parts are typed.
- Python analytics stay Python.

The rule is held in review: a pull request that adds untyped JavaScript is not merged. CI runs the type check
(`POS_TYPES_TEST=required`) on the files that carry `// @ts-check`, so an opted-in file must pass it; CI does not yet
flag a new file that leaves the marker out.
