#!/usr/bin/env bash
# scripts/export-public.sh: the public copy of this repository: the tree at a commit, with the internal notes replaced
# by a one-line stub, as ONE fresh commit with no history. This repository stays private; the public one is rebuilt from
# it on each release.
#
#   scripts/export-public.sh <dest-dir> [<rev>]            build the copy and commit it; rev defaults to HEAD
#   scripts/export-public.sh --check [<tmp-dir>] [<rev>]   dry run: build the tree and run every refusal check, then stop
#                                                          before git init. Without a dir it uses a temp dir and removes it.
#                                                          CI runs this on every push.
#
# It refuses to finish when the exported tree still names a host, a path or a project that is not this one, in a file's
# contents or in a file's name. The list is scripts/public-deny.txt (not exported), read from <rev> itself, so a commit
# is checked against the list it was committed with. It also refuses an internal-looking doc that has no stub.
# On a hit it prints file names only, never the matched text; a name component that matches is printed as <redacted>.
set -euo pipefail
CHECK=0
if [ "${1:-}" = "--check" ]; then
  CHECK=1; shift
  if [ -z "${1:-}" ]; then
    DEST=$(mktemp -d); trap 'rm -rf "$DEST"' EXIT
  else
    # The directory comes first and the revision second, so "--check HEAD" means "work in ./HEAD", and that is how two
    # copies of the whole tree ended up in the repository root and then in a commit (16.11). A first argument that
    # names a commit is a mistake, not a directory: say so instead of making it.
    if [ ! -e "$1" ] && git rev-parse -q --verify "$1^{commit}" >/dev/null 2>&1; then
      echo "refusing: $1 is a revision, and the first argument after --check is the directory to work in." >&2
      echo "          for a check of $1, run: scripts/export-public.sh --check '' $1   (or leave both out for HEAD)" >&2
      exit 2
    fi
    DEST=$1
  fi
else
  DEST=${1:?usage: scripts/export-public.sh <dest-dir> [<rev>] | --check [<tmp-dir>] [<rev>]}
fi
REV=${2:-HEAD}
ROOT=$(git rev-parse --show-toplevel)
git -C "$ROOT" rev-parse -q --verify "$REV^{commit}" >/dev/null || { echo "refusing: $REV is not a commit" >&2; exit 2; }
[ -e "$DEST" ] && [ -n "$(ls -A "$DEST" 2>/dev/null)" ] && { echo "$DEST is not empty" >&2; exit 2; }
mkdir -p "$DEST"

# The deny list, from the exported revision (not the working tree): one extended regex per line, # comments.
DENY=$(git -C "$ROOT" show "$REV:scripts/public-deny.txt" 2>/dev/null | grep -v '^\s*#' | grep -v '^\s*$' | paste -sd'|') || true
[ -n "$DENY" ] || { echo "refusing: $REV has no scripts/public-deny.txt or it is empty; nothing to check against" >&2; exit 1; }

git -C "$ROOT" archive "$REV" | tar -x -C "$DEST"

# The changelog: every fragment of changelog.d/ folded into CHANGELOG.md's [Unreleased] by the exported revision's own
# release script, so the public changelog is current after every deploy, not only after Monday's release (owner,
# 20.12). The fragments themselves leave the public tree once the checks pass (below): their text is in CHANGELOG.md.
# changelog.d/README.md stays: it tells a contributor how to write an entry, and the release test reads it.
FOLD_OK=1
FOLD_OUT=$(cd "$DEST" && node scripts/release.mjs --fold-unreleased 2>&1) || FOLD_OK=0

# Internal notes: design notes and the operator's own access, kept private.
STUB='This page is internal design notes and is not published. The public documentation is in docs/README.md.'
STUBBED='docs/stocks-truth-layer-tz.md docs/stocks-passport-agent.md docs/list-locks-tz.md docs/agent-test-tz.md docs/simulate-buy-tz.md docs/b20-transfers-tz.md docs/domain-move-tz.md'
for f in $STUBBED; do
  [ -e "$DEST/$f" ] && printf '# Internal\n\n%s\n' "$STUB" > "$DEST/$f"
done
rm -f "$DEST/scripts/public-deny.txt"
# Company logos for /scan (apps/stocks-logos.mjs): the marks belong to their owners and stay in the private repository
# (coordinator, 20.12). The public site runs without the folder, every card in its plain look.
rm -rf "$DEST/apps/stocks-web/logos"
# Newer look-alike detection rules and data collectors (owner, 30.12): the private folders of apps/ and scripts/ stay
# in the private repository. The names of their modules are read first, to refuse an exported file that still names one
# (check 6). Public code loads them through scripts/lib/optional-private.mjs, which names no path. A lock whose target
# or runner is in them leaves with them.
PRIVATE_MODULES=$(cd "$DEST" && for d in apps scripts; do if [ -d "$d/private" ]; then (cd "$d" && find private -type f ! -name '*.md' ! -name '*.test.mjs'); fi; done)
rm -rf "$DEST/apps/private" "$DEST/scripts/private"
if [ -d "$DEST/tests/locks" ]; then
  (cd "$DEST" && node -e '
    const fs = require("node:fs")
    for (const f of fs.readdirSync("tests/locks").filter((n) => n.endsWith(".mutations.json"))) {
      let j; try { j = JSON.parse(fs.readFileSync("tests/locks/" + f, "utf8")) } catch { continue }
      if ([j.target, ...[].concat(j.runner || [])].some((p) => /^(apps|scripts)\/private\//.test(String(p)))) fs.rmSync("tests/locks/" + f)
    }') || { echo "refusing: the locks of the private folders could not be left out" >&2; exit 1; }
fi
# The lock on the private workflow's closing run (a closed PR cancels its branch's run on our own runner): the public
# workflow written below has no closing run, so the lock's lines are not there to find (22.12: they turned the public
# lock shards red). run-locks.test checks the closing run only where the workflow is self-hosted.
rm -f "$DEST/tests/locks/ci-closing-run.mutations.json"
# This lock guards the cutting of that table, which only the private tree can show: in the public copy there is nothing
# left to cut, so its mutation stays green and the public CI is red (30.12).
rm -f "$DEST/tests/locks/export-lock-weights.mutations.json"
# The weight table names every lock of the private tree. A row for a lock that is not exported turns run-locks.test, and
# with it three lock shards, red in the public CI (27.12), so the table keeps only the locks that are there.
if [ -f "$DEST/scripts/lock-weights.json" ]; then
  (cd "$DEST" && node -e '
    const fs = require("node:fs"); const f = "scripts/lock-weights.json"; const t = JSON.parse(fs.readFileSync(f, "utf8"))
    t.lock_s = Object.fromEntries(Object.entries(t.lock_s || {}).filter(([k]) => fs.existsSync("tests/locks/" + k)))
    fs.writeFileSync(f, JSON.stringify(t, null, 1) + "\n")') || { echo "refusing: scripts/lock-weights.json could not be cut to the exported locks" >&2; exit 1; }
fi
# An article that waits for code it describes (apps/stocks-articles-gate.mjs) is not published by the site until that
# code is in, and must not be published here either: the exported tree's own gate says which wait, read in that tree.
# A gate that cannot run stops the export rather than letting every article through.
if [ -f "$DEST/apps/stocks-articles-gate.mjs" ]; then
  CLOSED=$(cd "$DEST" && node apps/stocks-articles-gate.mjs --closed apps/articles) || { echo "refusing: the articles gate did not run in the exported tree" >&2; exit 1; }
  for f in $CLOSED; do
    case "$f" in apps/articles/*.md) rm -f "$DEST/$f" ;; *) echo "refusing: the articles gate named $f, outside apps/articles" >&2; exit 1 ;; esac
  done
fi

# CI: the private repository runs on our own runner. A public repository must not: anyone's pull request would run
# its code on our machine. The public copy runs on GitHub's hosted runners, read-only token, no secrets. There each
# job gets its own machine, so the tests and all twenty-eight lock shards run side by side, as many at once as GitHub gives.
mkdir -p "$DEST/.github/workflows"
cat > "$DEST/.github/workflows/ci.yml" <<'YML'
name: CI
on:
  push:
    # candidate/**: the copy sent to be tested before a release (scripts/public-candidate.mjs).
    branches: [main, 'candidate/**']
  pull_request:
permissions:
  contents: read
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
      - run: npm ci --no-audit --no-fund
      # GitHub's Ubuntu image carries Google Chrome, so the Demo Agent's browser test runs here too, never skips.
      # npm ci installs typescript, so the type check of every file with // @ts-check runs here too.
      - run: npm test
        env:
          POS_BROWSER_TEST: required
          POS_TYPES_TEST: required
  locks:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    strategy:
      fail-fast: false
      matrix:
        shard: ['1/28', '2/28', '3/28', '4/28', '5/28', '6/28', '7/28', '8/28', '9/28', '10/28', '11/28', '12/28', '13/28', '14/28', '15/28', '16/28', '17/28', '18/28', '19/28', '20/28', '21/28', '22/28', '23/28', '24/28', '25/28', '26/28', '27/28', '28/28']
    name: locks ${{ matrix.shard }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
      - run: npm ci --no-audit --no-fund
      - run: npm run locks -- --shard ${{ matrix.shard }}
        # The buy skill's page lock drives a real browser: a runner without one must fail it, not let it pass as a skip.
        env:
          POS_BROWSER_TEST: required
YML

# Dependabot: in the public copy only. Its pull requests there run on GitHub's hosted runners with no secrets; in the
# private repository they would run a new package version's install scripts on our own runner. An update it proposes
# is taken into the private repository and comes back with the next export. One pull request per ecosystem: CodeQL's
# init and analyze only work at the same version, and one at a time they each failed (25.11).
cat > "$DEST/.github/dependabot.yml" <<'YML'
version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
    open-pull-requests-limit: 2
    groups:
      actions:
        patterns: ['*']
  - package-ecosystem: npm
    directory: /
    schedule:
      interval: weekly
    open-pull-requests-limit: 2
    groups:
      npm:
        patterns: ['*']
YML

# .gitignore: the private one explains, file by file, what is kept off the repository and why: where the keys live on
# the host, which module is the money path, where a claim of ownership is stored. That is a map of what is worth
# taking, and a public reader needs none of it (owner, 24.11). The public copy gets the plain patterns that keep a
# contributor's own secrets, data and build output out of a pull request, and nothing about our host.
# It must keep every file the tree carries: the denylist decisions log is a .jsonl that is public by design, and a
# pattern that dropped it made `git add -A` leave it out of the public commit while the tests there read it.
# A release's archive hash (/.release-*) is written next to the tree by the deploy and is no file of the repository.
cat > "$DEST/.gitignore" <<'IGN'
node_modules/
coverage/
dist/
build/
.env
.env.*
*.env
!*.env.example
*.pem
*.key
*.p12
*.pfx
id_rsa*
id_ed25519*
.npmrc
data/
*.jsonl
!tests/**/*.jsonl
!denylist/decisions.jsonl
*.sqlite
*.sqlite3
*.db
*.ots
*.log
*.tmp
.idea/
.vscode/
.DS_Store
Thumbs.db
.mutation-run-in-progress
/.release-*
IGN

# ---- refusal checks: every one runs, then a single verdict. Output is file names only. ----
fail=0
refuse() { echo "refusing: $*" >&2; fail=1; }
# A path whose name components hit the deny list is printed with those components replaced, so a name never leaks.
show() {
  local out='' c parts
  IFS=/ read -ra parts <<<"$1"
  for c in "${parts[@]}"; do
    if printf '%s\n' "$c" | grep -qiE "$DENY"; then c='<redacted>'; fi
    out=${out:+$out/}$c
  done
  echo "  $out" >&2
}
FILES=$(cd "$DEST" && find . -mindepth 1 -not -path './.git' -not -path './.git/*' | sed 's|^\./||' | LC_ALL=C sort)

# 0. The changelog folded. A fragment the release cannot read stops the export as it would stop Monday's release.
#    Only the part of the release script's message before its first colon is printed (the fragment's name, redacted like
#    any name): the rest may quote a line of the file, and a refusal never prints file contents.
if [ "$FOLD_OK" != 1 ]; then
  refuse "CHANGELOG.md could not be folded (fix the fragment as changelog.d/README.md says), at:"
  show "$(printf '%s\n' "$FOLD_OUT" | head -1 | sed -E 's/^refused: //; s/:.*$//' | cut -c1-120)"
fi

# 1. No workflow may run on a self-hosted runner.
if grep -rqi 'self-hosted' "$DEST/.github"; then refuse "a workflow still names a self-hosted runner"; fi

# 1b. The public .gitignore is the plain one: no comment, nothing about the host or the money path.
if grep -qE '^#|/etc/|x402|glama|claim' "$DEST/.gitignore"; then refuse ".gitignore is not the plain public one"; fi

# 2. Every stubbed doc that is exported holds the stub and nothing else.
for f in $STUBBED; do
  if [ -e "$DEST/$f" ] && [ "$(cat "$DEST/$f")" != "$(printf '# Internal\n\n%s' "$STUB")" ]; then refuse "$f is not the stub"; fi
done

# 3. A new internal-looking doc (design notes, agent notes, hand-overs) must be added to STUBBED, not exported as is.
# Matched by the whole name, in any folder and as text or a page too: a hand-over or triage note is internal whatever its
# suffix (outside audit, 08.12). `-agent` stays a docs-root suffix: public pages such as how-to/test-your-agent.md use it.
INTERNAL=$(printf '%s\n' "$FILES" | grep -iE '^docs/[^/]*-agent\.md$|(^|/)[^/]*-(tz|notes|internal)\.(md|txt|html)$|(^|/)[^/]*(handover|handoff|hand-over|triage)[^/]*$|(^|/)(CLAUDE|AGENTS?|HANDOFF)[^/]*\.md$' || true)
# A changelog fragment is public by purpose (it becomes the release notes) and its content is scanned below like any
# file, so one whose name merely starts with agent-/claude-/handoff- is not an instruction file (15.12: the export
# refused changelog.d/agent-test-store-room.md). Everything else keeps the case-insensitive name rule.
# The name alone is not enough (outside review of #547, 15.12): an instruction file named agent-*.md in changelog.d/
# would pass. So the file must also have the shape of a fragment (changelog.d/README.md): its first line a
# "### <section>" heading, at least one "- " entry, and every other line a section heading, an entry or indented under
# one. The exempt names are lower case and keep their hyphen: changelog.d/AGENTS.md and changelog.d/agents.md are refused.
is_fragment() {
  [ -f "$DEST/$1" ] || return 1
  awk 'BEGIN { ok = 1; first = ""; entry = 0 }
    /^[[:space:]]*$/ { next }
    { if (first == "") first = $0 }
    /^### (Added|Changed|Deprecated|Removed|Fixed|Security)[[:space:]]*$/ { next }
    /^- / { entry = 1; next }
    /^  / { next }
    { ok = 0 }
    END { exit !(ok && entry && first ~ /^### /) }' "$DEST/$1"
}
KEEP=''
while IFS= read -r f; do
  [ -n "$f" ] || continue
  if printf '%s\n' "$f" | grep -qE '^changelog\.d/(agents?|claude|handoff)-[^/]*\.md$' && is_fragment "$f"; then continue; fi
  KEEP+="$f"$'\n'
done <<<"$INTERNAL"
INTERNAL=$KEEP
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case " $STUBBED " in *" $f "*) ;; *) refuse "an internal-looking doc is exported without a stub (add it to STUBBED):"; show "$f" ;; esac
done <<<"$INTERNAL"

# 4. No file NAME hits the deny list.
rc=0; NAMEHITS=$(printf '%s\n' "$FILES" | grep -iE "$DENY") || rc=$?
case $rc in
  0) refuse "a file name in the public tree names something private:"; while IFS= read -r f; do show "$f"; done <<<"$NAMEHITS" ;;
  1) ;;
  *) refuse "the file-name scan did not finish (grep exit $rc)" ;;
esac

# 5. No file CONTENT hits the deny list. A scan that could not finish (grep exit 2: an unreadable file is not a clean
#    one) is a refusal too.
rc=0; HITS=$(grep -rliE "$DENY" "$DEST" --exclude-dir=.git) || rc=$?
case $rc in
  0) refuse "the public tree still names something private, in:"; while IFS= read -r f; do show "${f#"$DEST"/}"; done <<<"$HITS" ;;
  1) ;;
  *) refuse "the deny-list scan did not finish (grep exit $rc)" ;;
esac

# 6. No exported file names a module of the private folders: an import of it, or a command that runs it, fails in the
#    public copy.
if [ -n "$PRIVATE_MODULES" ]; then
  rc=0; HITS=$(grep -rlF -e "$PRIVATE_MODULES" "$DEST" --exclude-dir=.git) || rc=$?
  case $rc in
    0) refuse "the public tree names a module that is not exported (load it with scripts/lib/optional-private.mjs), in:"; while IFS= read -r f; do show "${f#"$DEST"/}"; done <<<"$HITS" ;;
    1) ;;
    *) refuse "the private-module scan did not finish (grep exit $rc)" ;;
  esac
fi

[ "$fail" = 0 ] || { echo "nothing exported" >&2; exit 1; }

# The folded fragments leave the public tree: the .md files at the top of changelog.d/ but README.md, the same set the
# release collects (fragmentFiles in scripts/release.mjs). Their text is in CHANGELOG.md now; kept, every entry would be
# published twice. Removed after the checks, which saw them (a smaller tree can hold no new hit).
find "$DEST/changelog.d" -maxdepth 1 -type f -name '*.md' ! -name 'README.md' -delete 2>/dev/null || true

if [ "$CHECK" = 1 ]; then
  echo "check passed: $(git -C "$ROOT" rev-parse --short "$REV") exports cleanly ($(cd "$DEST" && find . -mindepth 1 -not -path './.git' -not -path './.git/*' | grep -c .) paths); nothing committed"
  exit 0
fi

cd "$DEST"
git init -q -b main
git add -A
git -c user.name='Proof of Stock' -c user.email='hello@proofofstock.com' commit -q -m "Proof of Stock $(node -p "require('./package.json').version")"
echo "exported $(git -C "$ROOT" rev-parse --short "$REV") to $DEST as one commit: $(git rev-parse --short HEAD), $(git ls-files | wc -l) files"
