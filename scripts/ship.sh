#!/bin/sh
# scripts/ship.sh: ship a commit of this repository to the host. Run where the repository is checked out.
#
#   scripts/ship.sh <sha> [--rollback]     STP_HOST, or git config stp.host, is the ssh alias of the host
#   scripts/ship.sh <sha> --gate-only      build and gate on the host, switch nothing; <sha> need not be on origin/main
#   scripts/ship.sh --status
#
# ⚠ GATE FIRST, PUSH SECOND (outside audit of the coordinator, 22.12). A merge is gated before it reaches main:
#     squash locally -> scripts/ship.sh <sha> --gate-only -> push only on "gate OK <sha>" -> scripts/ship.sh <sha>
#   --gate-only is the one way to ship a commit that is not on origin/main, and it says so; it never switches, and it
#   runs the commit's own deploy.sh only if that knows --gate-only (an older one would deploy). The deploy that follows
#   takes the gated tree when its archive hashes the same (scripts/deploy.sh), so the host's full test runs once.
# ⚠ A GATE RUNS THE TARGET COMMIT'S OWN CODE AS ROOT ON PRODUCTION (outside audit, 22.12): its deploy.sh, its `npm ci`
#   (install scripts included) and its `npm test`, on the host, before the commit is on main. "Never switches" holds
#   only for a commit already audited: gate only audited commits.
#
# 1. Reads what runs on the host (/opt/stp/current/.release-sha).
# 2. Refuses a target that is not a descendant of it, unless --rollback: that would remove what lies between.
# 3. Prints every commit the deploy ships.
# 4. Makes `git archive <sha>` here, hashes it, uploads the archive itself and checks the hash on the host before it is
#    unpacked; scripts/deploy.sh checks it again, builds the release from it, gates with the tests and switches
#    (outside audit, 08.12: the tree on the host is proven to be the one built from <sha> here).
# 5. deploy.sh itself is sent from here (`git show <sha>:scripts/deploy.sh`) into a fresh private directory on the host
#    and run from there, never from the incoming directory, which anyone who can write there could change between the
#    check and the run (pre-merge audit, 08.12). The incoming tree is still unpacked, for a deploy.sh of an older commit
#    (a rollback), which builds from it.
# 6. After a deploy that went through, the uploaded archive and its unpacked tree are removed here too: a deploy.sh of
#    an older commit does not know the archive and would leave it behind.
# 7. Before deploy.sh, a deploy and a gate alike, scripts/units-drift.sh compares every unit of the release's
#    deployment/systemd with /etc/systemd/system on the host, and stops on one that differs or is not installed (unless
#    deployment/systemd/NOT-INSTALLED.txt names it), or is installed but not reloaded, or whose reload state systemd
#    does not tell (POS_UNITS_DRIFT_UNKNOWN=warn makes that a warning): no switch, no "gate OK". On --rollback a drift
#    is a WARNING and the rollback goes on. It never installs a unit (23.12).
set -eu
HOST=${STP_HOST:-$(git config --get stp.host || true)}
[ -n "$HOST" ] || { echo "set STP_HOST or: git config stp.host <ssh alias>" >&2; exit 2; }
if [ "${1:-}" = "--status" ]; then exec ssh "$HOST" 'sh /opt/stp/current/scripts/deploy.sh --status'; fi
TARGET=${1:?usage: scripts/ship.sh <sha> [--rollback | --gate-only] | --status}
MODE=${2:-}
[ $# -le 2 ] || { echo "REFUSED: $# arguments, at most 2"; exit 2; }
case "$MODE" in ''|--rollback|--gate-only) ;; *) echo "REFUSED: unknown option $MODE"; exit 2 ;; esac
FULL=$(git rev-parse --verify "$TARGET^{commit}")
SHORT=$(printf '%s' "$FULL" | cut -c1-7)
git fetch -q origin 2>/dev/null || true
if [ "$MODE" = --gate-only ]; then
  git merge-base --is-ancestor "$FULL" origin/main 2>/dev/null || echo "gate only: $SHORT is not on origin/main; it is gated, never switched"
  echo "gate only: the deploy.sh, npm ci and npm test of $SHORT run as root on the host; gate only an audited commit"
  git cat-file -e "$FULL:scripts/deploy.sh" 2>/dev/null && git show "$FULL:scripts/deploy.sh" | grep -q -- '--gate-only) GATE_ONLY=1' || { echo "REFUSED: the deploy.sh of $SHORT has no --gate-only; it would deploy"; exit 2; }
else
  git merge-base --is-ancestor "$FULL" origin/main 2>/dev/null || { echo "REFUSED: $SHORT is not on origin/main"; exit 2; }
fi
RUNNING=$(ssh "$HOST" 'cat /opt/stp/current/.release-sha 2>/dev/null || echo none')
if [ "$MODE" != --gate-only ] && [ "$RUNNING" != none ] && [ "$RUNNING" != "$FULL" ]; then
  git cat-file -e "$RUNNING^{commit}" 2>/dev/null || { echo "REFUSED: the running $RUNNING is not in this checkout; fetch first"; exit 2; }
  if ! git merge-base --is-ancestor "$RUNNING" "$FULL"; then
    echo "REFUSED: $SHORT is not a descendant of the running one; it would remove:"; git log --oneline "$FULL..$RUNNING" | sed 's/^/  /'
    [ "$MODE" = "--rollback" ] || exit 2
  fi
  echo "ships:"; git log --oneline "$RUNNING..$FULL" | sed 's/^/  /'
fi
IN=/opt/stp/incoming/$SHORT
# A gate has its own incoming name: a gate of the commit a deploy is shipping must not replace that deploy's upload.
GATE=""; [ "$MODE" = --gate-only ] && { IN=/opt/stp/incoming/$SHORT.gate; GATE=--gate-only; }
TAR=$(mktemp); trap 'rm -f "$TAR"' EXIT
git archive --format=tar "$FULL" > "$TAR"
HASH=$( { sha256sum "$TAR" 2>/dev/null || shasum -a 256 "$TAR"; } | cut -d' ' -f1)
printf '%s' "$HASH" | grep -qE '^[0-9a-f]{64}$' || { echo "REFUSED: could not hash the archive here"; exit 2; }
echo "archive sha256: $HASH"
# The deploy script of the commit must exist here: `git show` failing would hand the host an empty script, which runs,
# does nothing and exits 0 (pre-merge audit, 08.12). Checked again on the host, for an empty file that arrives anyway.
git cat-file -e "$FULL:scripts/deploy.sh" 2>/dev/null || { echo "REFUSED: $SHORT has no scripts/deploy.sh"; exit 2; }
ssh "$HOST" "rm -rf $IN $IN.tar && mkdir -p /opt/stp/incoming && cat > $IN.tar" < "$TAR"
# Unit drift stops a deploy and a gate alike, before deploy.sh, so before the switch and before "gate OK" (23.12: the
# installed stp-web.service had fallen behind the release's and a feature was off for a day). The release's units come
# out of the archive just checked, into a fresh private directory; units-drift.sh is this checkout's own, sent like
# deploy.sh. It reports only: ship.sh never copies a unit.
DRIFT=$(dirname "$0")/units-drift.sh
[ -s "$DRIFT" ] || { echo "REFUSED: no $DRIFT here to compare the host's units with"; exit 2; }
# A reload state systemd does not tell stops like drift; POS_UNITS_DRIFT_UNKNOWN=warn here makes it a WARNING on the host
# for a transient fault (deployment/RELEASING.md). Only `warn` or nothing is passed on, never another word.
UNKNOWN=${POS_UNITS_DRIFT_UNKNOWN:-}
case "$UNKNOWN" in ''|warn) ;; *) echo "REFUSED: POS_UNITS_DRIFT_UNKNOWN is warn or unset, not $UNKNOWN"; exit 2 ;; esac
ssh "$HOST" "set -e; D=\$(mktemp -d); trap 'rm -rf \"\$D\"' EXIT; cat > \$D/units-drift.sh; POS_UNITS_DRIFT_UNKNOWN=$UNKNOWN; export POS_UNITS_DRIFT_UNKNOWN; [ -s \$D/units-drift.sh ] || { echo 'REFUSED: no units-drift.sh arrived from the shipping checkout'; exit 3; }; printf '%s  %s\n' $HASH $IN.tar | sha256sum -c --status - || { echo 'REFUSED: the archive on the host does not hash to the one sent; no unit compared'; exit 3; }; tar -x -C \$D -f $IN.tar deployment/systemd && sh \$D/units-drift.sh \$D/deployment/systemd /etc/systemd/system </dev/null" < "$DRIFT" || {
  RC=$?
  # A rollback is an emergency, and every commit older than the host's units would drift: on --rollback a drift (exit 4,
  # never a hash or upload failure) is a warning, the units named above, and the rollback goes on (outside review, 23.12).
  if [ "$MODE" = --rollback ] && [ "$RC" = 4 ]; then
    echo "WARNING: rolling back to $SHORT with the unit drift above; reinstall those units by hand after the rollback"
  else
    echo "STOPPED before deploy.sh: $SHORT is neither gated nor switched (see above)"
    ssh "$HOST" "rm -rf $IN $IN.tar" || true; exit "$RC"
  fi
}
git show "$FULL:scripts/deploy.sh" | ssh "$HOST" "set -e; D=\$(mktemp -d); trap 'rm -rf \"\$D\"' EXIT; cat > \$D/deploy.sh; [ -s \$D/deploy.sh ] || { echo 'REFUSED: no deploy.sh arrived from the shipping checkout'; exit 3; }; printf '%s  %s\n' $HASH $IN.tar | sha256sum -c --status - || { echo 'REFUSED: the archive on the host does not hash to the one sent'; exit 3; }; mkdir -p $IN && tar -x -C $IN -f $IN.tar && sh \$D/deploy.sh $FULL $IN $RUNNING $HASH $GATE </dev/null"
ssh "$HOST" "rm -rf $IN $IN.tar"
