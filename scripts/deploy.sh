#!/bin/sh
# scripts/deploy.sh: install an uploaded release of the Stock Token Passport on its host, gate it, switch, check.
#
#   sh <incoming>/scripts/deploy.sh <sha> <incoming dir> <expected running sha|none> <archive sha256>   (by scripts/ship.sh)
#   sh <incoming>/scripts/deploy.sh <sha> <incoming dir> <expected running sha|none> <archive sha256> --gate-only
#   sh /opt/stp/current/scripts/deploy.sh --status
#
# ⚠ --gate-only (outside audit of the coordinator, 22.12: a merge pushed to main before its gate failed left main
#   undeployable). It builds the release from the archive exactly as a deploy does and runs the same gate, under the
#   same lock, then stops: nothing switched, no unit restarted, no marker, $BASE/current and $BASE/releases untouched.
#   The tree it gated is kept as $BASE/gated/<full sha>, outside releases/ (which prune and a rollback read), with the
#   full sha, the archive hash and the time it passed; the incoming archive and tree are removed. A later deploy of the
#   same commit whose archive hashes the same takes that tree instead of gating again, if the gate passed less than
#   24 h before; a deploy of anything else, or of an older gate, gates as before. Every deploy that takes the lock empties
#   $BASE/gated, a refused one too: only the newest gate is ever kept, and only until the next deploy. Its log is
#   $BASE/gate-only-<sha7>.log, never the deploy's gate-<sha7>.log.
# ⚠ A GATE RUNS THE COMMIT'S OWN CODE AS ROOT ON PRODUCTION (outside audit, 22.12). Its deploy.sh, its `npm ci` (install
#   scripts included) and its `npm test` run as this script's user on this host, before the commit is on main. "Nothing
#   is switched" holds only for a commit already audited: gate only audited commits.
#
# The host holds no git checkout and no GitHub credential: scripts/ship.sh, run where the repository is, checks that the
# target descends from what runs, makes `git archive <sha>`, uploads it to /opt/stp/incoming/<sha7>, and calls this.
# Every unit (stp-web, stp-peg, stp-impostors, stp-tg-bot) works in /opt/stp/current; the timers pick a new release up
# at their next start, the site is restarted here, and once it is healthy so is every other long-running unit
# (scripts/long-running.sh: Type=simple, no timer, e.g. stp-tg-bot, which otherwise kept a pruned release for 5 days).
#
# ⚠ The running release is re-read right before switching and must still be the one ship.sh checked against: a deploy
#   that landed in between is never replaced.
# ⚠ One deploy at a time: a second one started meanwhile is refused (flock on $BASE/.deploy.lock), not interleaved.
# ⚠ /healthz is 200 only once an issuer registry is loaded. A restart that fails or a release that never gets healthy is
#   rolled back, and the rolled-back release is health-checked too: the script says which state the host is left in.
#   A failed `systemctl restart`, or one after which the unit runs the same process as before, is a failed deploy even
#   when /healthz answers: the old process still answering is not the new release (outside audit, 08.12).
# ⚠ THE TREE IS THE ONE THE SENDER BUILT (outside audit, 08.12). ship.sh hashes `git archive <sha>` where the repository
#   is and passes the hash; the archive (<incoming dir>.tar) is checked against it here and the release is unpacked from
#   that archive, never copied from a directory anyone could have written into meanwhile. The hash is kept in the
#   release as .release-archive-sha256.
# ⚠ The gate runs the test suite with POS_BROWSER_TEST=off: every browser suite says SKIP here, whatever is installed.
#   The browser suites run as required in the public repository's CI (scripts/export-public.sh), which every release
#   passes first. The host has Chrome since 17.12, for the host canary (stp-canary.service) only: a host that has a
#   browser must not change the gate, whose fonts and user differ from CI's and would fail layouts that CI passes.
# ⚠ TWO MARKERS FOR THE HOST CANARY (owner, 17.12: a deploy must not page the owner). $BASE/.deploying exists while a
#   deploy runs (from its first change to its end, however it ends) and $BASE/.last-switch says when `current` last
#   moved, a rollback included. Each holds "<unix seconds> <sha7>", written to a temporary file and renamed, so a reader
#   never sees half of one. scripts/stocks/host-canary.mjs reads them: a failure near a deploy is asked again 90 s later
#   before it alerts. A marker that cannot be written is said and never fails a deploy.
set -eu

BASE=${STP_BASE:-/opt/stp}
WEB_UNIT=stp-web.service
HEALTH=http://127.0.0.1:3005/healthz
KEEP=5
wait_healthy () {
  for _ in $(seq 1 "${HEALTH_WAIT_S:-45}"); do curl -fsS -m 3 "$HEALTH" >/dev/null 2>&1 && return 0; sleep 1; done
  return 1
}
running_sha () { [ -f "$BASE/current/.release-sha" ] && cat "$BASE/current/.release-sha" || echo none; }
mark () { { printf '%s %s\n' "$(date +%s)" "${SHORT:-none}" > "$BASE/.$1.tmp" && chmod 0644 "$BASE/.$1.tmp" && mv -f "$BASE/.$1.tmp" "$BASE/.$1"; } 2>/dev/null || echo "note: the $1 marker could not be written"; }
unmark () { rm -f "$BASE/.deploying" "$BASE/.deploying.tmp" 2>/dev/null || true; }

if [ "${1:-}" = "--status" ]; then
  echo "running release : $(readlink -f "$BASE/current" 2>/dev/null || echo none)"
  echo "running commit  : $(running_sha)"
  for u in stp-peg.timer stp-impostors.timer; do printf '%-22s %s\n' "$u" "$(systemctl is-active "$u" 2>/dev/null || true)"; done
  # The site and each long-running unit, with the release its process runs from: one on an older (or deleted) one is STALE.
  sh "$BASE/current/scripts/long-running.sh" status "$BASE/current" "$BASE" || echo "long-running    : COULD NOT BE READ"
  # Host files are invisible in git and in the archive, so the one place they can be seen is here.
  sh "$BASE/current/scripts/host-files.sh" check "$BASE" "$BASE/current" || echo "host files      : COULD NOT BE READ (see the error above)"
  printf 'health          : '; curl -fsS -m 5 "$HEALTH" >/dev/null 2>&1 && echo 200 || echo FAIL
  exit 0
fi

[ $# -le 5 ] || { echo "REFUSED: $# arguments, at most 5"; exit 3; }
FULL=${1:?sha}; SRC=${2:?incoming dir}; EXPECT=${3:?expected running sha or none}; ARCHIVE_SHA=${4:?sha256 of the archive, from ship.sh}
case "${5:-}" in --gate-only) GATE_ONLY=1 ;; '') GATE_ONLY=0 ;; *) echo "REFUSED: unknown option ${5}"; exit 3 ;; esac
case "$FULL" in *[!0-9a-f]*|'') echo "REFUSED: the sha is not hex"; exit 3 ;; esac
[ "${#FULL}" -eq 40 ] || { echo "REFUSED: the sha is not 40 hex digits"; exit 3; }
case "$ARCHIVE_SHA" in *[!0-9a-f]*|'') echo "REFUSED: the archive hash is not 64 hex digits"; exit 3 ;; esac
[ "${#ARCHIVE_SHA}" -eq 64 ] || { echo "REFUSED: the archive hash is not 64 hex digits"; exit 3; }
TAR="$SRC.tar"
exec 9>"$BASE/.deploy.lock"
flock -n 9 || { echo "REFUSED: another deploy is running on this host; re-run when it ends"; exit 3; }
SHORT=$(printf '%s' "$FULL" | cut -c1-7)
GATED="$BASE/gated"
gate_failed () { grep '^FAIL ' "$1" | head -40 || true; tail -30 "$1"; }
# A gated tree is taken only if its gate passed less than 24 h ago (and not in the future): a stamp that cannot be read
# or is not a number is a stale gate.
gate_fresh () {
  t=$(cat "$1/.gated-at" 2>/dev/null) || return 1
  case "$t" in ''|*[!0-9]*) return 1 ;; esac
  age=$(( $(date +%s) - t )); [ "$age" -ge 0 ] && [ "$age" -lt 86400 ]
}
if [ "$GATE_ONLY" = 1 ]; then
  # Under the deploy's lock (taken above): never beside a deploy. Nothing below writes outside $GATED and the gate log.
  [ -f "$TAR" ] || { echo "REFUSED: no archive at $TAR"; exit 3; }
  rm -rf "$GATED"; mkdir -p "$GATED"
  G=$(mktemp -d "$GATED/.build.XXXXXX")
  trap 'rm -rf "$G" "$SRC" "$TAR"' EXIT
  # mktemp -d makes it 0700. Run as root, the gate's web-user.test re-runs itself as nobody, which cannot enter a 0700
  # directory: "Cannot find module" on every gate (host, 23.12). A release directory is 0755, so a deploy's gate passed.
  # Readable and enterable by all, as a release is, and writable by none but this user: the tree is a public release.
  chmod 0755 "$GATED" "$G"
  cp "$TAR" "$G/archive.tar"
  printf '%s  %s\n' "$ARCHIVE_SHA" "$G/archive.tar" | sha256sum -c --status - || { echo "REFUSED: $TAR does not hash to $ARCHIVE_SHA, the archive ship.sh sent; nothing gated"; exit 3; }
  mkdir "$G/tree"; tar -x -C "$G/tree" -f "$G/archive.tar"; rm -f "$G/archive.tar"
  printf '%s\n' "$ARCHIVE_SHA" > "$G/tree/.release-archive-sha256"
  sh "$G/tree/scripts/host-files.sh" copy "$BASE" "$G/tree"
  ( cd "$G/tree" && npm ci --omit=dev --no-audit --no-fund --loglevel=error )
  echo "gate only: npm test in the release of $SHORT (nothing is switched)"
  ( cd "$G/tree" && POS_BROWSER_TEST=off npm test ) > "$BASE/gate-only-$SHORT.log" 2>&1 || { gate_failed "$BASE/gate-only-$SHORT.log"; echo "GATE FAILED $FULL: nothing switched, nothing kept"; exit 1; }
  tail -1 "$BASE/gate-only-$SHORT.log"
  date +%s > "$G/tree/.gated-at"
  printf '%s\n' "$FULL" > "$G/tree/.release-sha"
  mv "$G/tree" "$GATED/$FULL"
  echo "gate OK $FULL"
  exit 0
fi
REL="$BASE/releases/$SHORT"
[ "$(running_sha)" = "$EXPECT" ] || { rm -rf "$GATED"; echo "REFUSED: running is $(running_sha), ship.sh checked against $EXPECT; re-run"; exit 3; }
# A release directory is named by 7 characters of the commit: another commit with the same 7 would find it built and be
# switched to without a gate, as "deployed OK" (security audit, 08.12). The full sha it was built from must be this one.
if [ -f "$REL/.release-sha" ] && [ "$(cat "$REL/.release-sha")" != "$FULL" ]; then
  rm -rf "$GATED"; echo "REFUSED: $REL was built from $(cat "$REL/.release-sha"), not $FULL (the same short sha $SHORT); move it away by hand and re-run"; exit 3
fi
# From here on the deploy changes things: the canary is told, and the marker goes however the script ends.
mark deploying
trap 'unmark' EXIT

# A tree a gate-only run of this very commit passed, from the same archive, less than 24 h ago: taken as it is, the gate
# not run again.
GT="$GATED/$FULL"
if [ ! -f "$REL/.release-sha" ] && [ -f "$GT/.release-sha" ] && [ "$(cat "$GT/.release-sha")" = "$FULL" ] && [ "$(cat "$GT/.release-archive-sha256" 2>/dev/null)" = "$ARCHIVE_SHA" ]; then
  if gate_fresh "$GT"; then
    echo "taking the gated tree of $SHORT (gate OK, same archive $ARCHIVE_SHA)"
    rm -f "$GT/.gated-at"; rm -rf "$REL"; mkdir -p "$BASE/releases"; mv "$GT" "$REL"
  else
    echo "the gated tree of $SHORT is 24 h old or more (or has no time): gating again"
  fi
fi
rm -rf "$GATED"
if [ ! -f "$REL/.release-sha" ]; then
  echo "building $REL"
  # Checked before a byte of it is unpacked; then unpacked here, so the release is exactly the archive that was sent.
  # The archive is first copied into a directory only this user can write (mktemp -d is 0700), and that one copy is both
  # checked and unpacked: the file in the incoming directory could be swapped between a check and a read of it
  # (pre-merge audit, 08.12).
  [ -f "$TAR" ] || { echo "REFUSED: no archive at $TAR"; exit 3; }
  # Removed however the script ends: a set -e abort (a full disk in cp or tar) left it behind (pre-merge audit, 08.12).
  PRIV=""; trap '[ -z "$PRIV" ] || rm -rf "$PRIV"; unmark' EXIT
  PRIV=$(mktemp -d "$BASE/.archive.XXXXXX")
  cp "$TAR" "$PRIV/archive.tar"
  printf '%s  %s\n' "$ARCHIVE_SHA" "$PRIV/archive.tar" | sha256sum -c --status - || { rm -rf "$PRIV"; echo "REFUSED: $TAR does not hash to $ARCHIVE_SHA, the archive ship.sh sent; nothing built"; exit 3; }
  rm -rf "$REL.tmp"; mkdir -p "$BASE/releases" "$REL.tmp"; tar -x -C "$REL.tmp" -f "$PRIV/archive.tar"
  rm -rf "$PRIV"; PRIV=""
  printf '%s\n' "$ARCHIVE_SHA" > "$REL.tmp/.release-archive-sha256"
  # The files that live on this host and in neither repository (the paid-pass module). A release is built from
  # `git archive`, so without this step every deploy builds a tree without them: installed by hand on 15.11, the
  # module was gone from the running release by the next deploy, silently, because a host without it is a working
  # free service. Copied in BEFORE the gate, so the tests run against what will actually run.
  sh "$REL.tmp/scripts/host-files.sh" copy "$BASE" "$REL.tmp"
  ( cd "$REL.tmp" && npm ci --omit=dev --no-audit --no-fund --loglevel=error )
  echo "gate: npm test in the release"
  ( cd "$REL.tmp" && POS_BROWSER_TEST=off npm test ) > "$BASE/gate-$SHORT.log" 2>&1 || { gate_failed "$BASE/gate-$SHORT.log"; echo "GATE FAILED: nothing switched"; exit 1; }
  tail -1 "$BASE/gate-$SHORT.log"
  printf '%s\n' "$FULL" > "$REL.tmp/.release-sha"
  rm -rf "$REL"; mv "$REL.tmp" "$REL"
fi

[ "$(running_sha)" = "$EXPECT" ] || { echo "REFUSED: the running release changed during the gate; re-run"; exit 3; }
# Again, and not only when the release is built: a release already on disk is reused as it is, so a host file
# installed after it was built would never reach it and the deploy would look like it had done its job (outside
# review, 16.11). Copying a file that is already there costs nothing.
sh "$REL/scripts/host-files.sh" copy "$BASE" "$REL"
PREV=$(readlink -f "$BASE/current" 2>/dev/null || true)
ln -sfn "$REL" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"
mark last-switch
main_pid () { systemctl show -p MainPID --value "$WEB_UNIT" 2>/dev/null || echo 0; }
if systemctl cat "$WEB_UNIT" >/dev/null 2>&1; then
  # A failed restart must not end the script under set -e with the new release switched in: it falls to the rollback,
  # and so does a restart after which the unit still runs the process it ran before.
  PID_BEFORE=$(main_pid)
  RESTARTED=1
  systemctl restart "$WEB_UNIT" || { echo "RESTART FAILED: $WEB_UNIT did not restart"; RESTARTED=0; }
  PID_AFTER=$(main_pid)
  if [ "$RESTARTED" = 1 ] && { [ -z "$PID_AFTER" ] || [ "$PID_AFTER" = 0 ] || [ "$PID_AFTER" = "$PID_BEFORE" ]; }; then echo "RESTART FAILED: $WEB_UNIT runs no new process (MainPID $PID_BEFORE -> $PID_AFTER)"; RESTARTED=0; fi
  # The site reads both issuer registries before it listens, which takes seconds and depends on the issuers: wait for
  # it up to HEALTH_WAIT_S, polling, rather than judging it once after a fixed pause (10.11: a 3 s pause failed a healthy
  # release that listened after 6 s, and the release was rolled back).
  if [ "$RESTARTED" != 1 ] || ! wait_healthy; then
    echo "$([ "$RESTARTED" = 1 ] && echo 'HEALTH FAILED' || echo 'RESTART FAILED') after switch: restoring $PREV"
    if [ -n "$PREV" ] && ln -sfn "$PREV" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"; then
      mark last-switch
      systemctl restart "$WEB_UNIT" || echo "restart of the restored release failed"
      if wait_healthy; then echo "ROLLED BACK: $(running_sha) is healthy"; else echo "ROLLED BACK BUT UNHEALTHY: $(running_sha) does not answer /healthz; look at journalctl -u $WEB_UNIT"; exit 4; fi
    else
      echo "ROLLBACK FAILED: no previous release to restore"; exit 4
    fi
    exit 1
  fi
fi
# Only here, with the site healthy on the new release: the other long-running units (the bot) move to it too. One that
# does not start is loud and makes the deploy exit 5, but it never rolls the site back.
LR=0
sh "$BASE/current/scripts/long-running.sh" restart "$BASE/current" || LR=$?
rm -rf "$SRC" "$TAR"
echo "deployed OK: $SHORT  ($(readlink -f "$BASE/current"))"
ls -1dt "$BASE"/releases/*/ 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r d; do
  [ "$(readlink -f "$d")" = "$(readlink -f "$BASE/current")" ] || { rm -rf "$d"; echo "pruned $(basename "$d")"; }
done
if [ "$LR" != 0 ]; then echo "DEPLOYED, BUT A LONG-RUNNING UNIT DID NOT RESTART (see the !!! line above); the site is on $SHORT"; exit 5; fi
