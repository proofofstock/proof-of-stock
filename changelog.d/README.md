# changelog.d: one file per PR

A PR does not edit `CHANGELOG.md`. It adds its entry as a file here, and the Monday release
(`node scripts/release.mjs`, [deployment/RELEASING.md](../deployment/RELEASING.md)) collects every file into the new
version's section of `CHANGELOG.md` and deletes them in the same release commit. Two PRs never touch the same file, so
they never conflict on the changelog.

**The file:** `changelog.d/<slug>.md`, the slug short and the PR's own (`impostor-outage-unknown.md`,
`simulate-buy-split-route.md`). Only `.md` files count; this README is never collected.

**What goes in it:** the same text an entry in `[Unreleased]` had, under its section heading:

```md
### Fixed
- **What changed, in one bold line** (who asked or which audit, 09.12). What it means for whoever reads the answer,
  continued on lines indented by two spaces.
  - a sub-point, indented the same way
```

- The headings are `### Added`, `### Changed`, `### Deprecated`, `### Removed`, `### Fixed`, `### Security`. Nothing
  else, and no `##` heading: the release writes the version heading itself.
- Every entry starts with `- ` under a heading; its further lines are indented. One file may hold several sections and
  several entries.
- The release prints the sections in the order above; within one, the entries of `[Unreleased]` first, then each file's
  by file name.
- No number that came out of a run, as anywhere in git.
- **A guard release states its known limits:** the fragment of a PR that gives `@proofofstock/guard` a new version
  carries `- **Known limits, guard x.y.z:** …`, under any heading (`### Security` reads best), saying what this version
  does not protect against, or "none new". `node scripts/release.mjs --guard-bump` and `--guard` refuse without it.

`scripts/release.test.mjs` reads every file here and fails the PR whose fragment the release could not collect.

**Between releases:** the public copy of this repository carries no fragments. Each export after a deploy merges them
into `CHANGELOG.md`'s `[Unreleased]` by the rules above (`node scripts/release.mjs --fold-unreleased`), so the public
changelog is current, and Monday's release prints the same entries under the new version. A pull request to the public
copy adds its entry as a file here as usual; it reaches `CHANGELOG.md` once the change is taken in and exported again,
since each export rebuilds the public tree. Folding twice adds nothing: an entry `[Unreleased]`
already holds word for word is not added again, so a fold run by hand cannot make the release print it twice.
