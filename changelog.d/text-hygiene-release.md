### Fixed
- **The text rules run in the deploy gate again** (outside review, 12.12). The gate runs `npm test` in a release built
  from `git archive`, which has no `.git`; `scripts/text-hygiene.test.mjs` listed its files with `git ls-files`, got
  none, and passed over nothing in every deploy. It now walks the release with the rules of `.gitignore`
  (`scripts/lib/repo-files.mjs`), and in a checkout it also reads new files that are not ignored, so a file is checked
  before it is committed. A copy of the tree with no `.git` is part of the test: it must pass, and a dash planted in it
  must fail it. A release's own `.release-*` files are ignored.
