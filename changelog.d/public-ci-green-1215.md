### Fixed
- **The public copy carries the denylist decisions log** (15.12). The export writes a plain `.gitignore` for the public
  repository, and its `*.jsonl` pattern kept `denylist/decisions.jsonl` out of the public commit, while the tests there
  read it. The public `.gitignore` now keeps it, and a release's archive hash (`/.release-*`) is ignored there as here.
  The export's test makes a real export and checks that every file of the tree is in the public commit.
- **The text hygiene test runs in the public copy.** Its release check planted the paid-pass module as an ignored host
  file, which only this repository's `.gitignore` names; the public copy plants one its own `.gitignore` ignores. Here
  the module must still be ignored.
- **A browser test waits for the browser and starts it again.** The signing-page test read `DevToolsActivePort` after
  10 s and failed with a bare ENOENT on a busy CI runner. It now waits up to 30 s while the browser runs, and starts a
  fresh one up to twice more; a browser that never comes up still fails the run, with the reason.
- **Locks that no longer guarded their rule, re-aimed.** The issuer rule on Robinhood
  Chain and the paid `/mcp` order are pinned by their own refusal codes and a stand-in pass module, so they hold in a
  checkout without the host's module; Dinari's missing pause is checked on the reader's records; the listing-hold,
  code-filter, ticker and node-list locks point at the code paths their tests now take. A random visitor id no longer
  fails the analytics check by chance.
