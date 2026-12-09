### Changed
- **A PR writes its changelog entry as its own file, `changelog.d/<slug>.md`** (owner, 09.12). When every PR wrote into
  `[Unreleased]`, almost every PR conflicted with the one merged before it. The Monday release
  (`node scripts/release.mjs`) now collects `[Unreleased]` and every fragment into the version's section, by section and
  then by file name, and deletes the fragments in the same commit; a fragment the release could not read fails its own
  PR. `stale:release` counts the fragments too. The convention is in `changelog.d/README.md` and
  `deployment/RELEASING.md`.
