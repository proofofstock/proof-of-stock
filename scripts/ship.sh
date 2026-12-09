#!/bin/sh
# scripts/ship.sh: ship a commit of this repository to the host. Run where the repository is checked out.
#
#   scripts/ship.sh <sha> [--rollback]     STP_HOST, or git config stp.host, is the ssh alias of the host
#   scripts/ship.sh --status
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
set -eu
HOST=${STP_HOST:-$(git config --get stp.host || true)}
[ -n "$HOST" ] || { echo "set STP_HOST or: git config stp.host <ssh alias>" >&2; exit 2; }
if [ "${1:-}" = "--status" ]; then exec ssh "$HOST" 'sh /opt/stp/current/scripts/deploy.sh --status'; fi
TARGET=${1:?usage: scripts/ship.sh <sha> [--rollback] | --status}
FULL=$(git rev-parse --verify "$TARGET^{commit}")
SHORT=$(printf '%s' "$FULL" | cut -c1-7)
git fetch -q origin 2>/dev/null || true
git merge-base --is-ancestor "$FULL" origin/main 2>/dev/null || { echo "REFUSED: $SHORT is not on origin/main"; exit 2; }
RUNNING=$(ssh "$HOST" 'cat /opt/stp/current/.release-sha 2>/dev/null || echo none')
if [ "$RUNNING" != none ] && [ "$RUNNING" != "$FULL" ]; then
  git cat-file -e "$RUNNING^{commit}" 2>/dev/null || { echo "REFUSED: the running $RUNNING is not in this checkout; fetch first"; exit 2; }
  if ! git merge-base --is-ancestor "$RUNNING" "$FULL"; then
    echo "REFUSED: $SHORT is not a descendant of the running one; it would remove:"; git log --oneline "$FULL..$RUNNING" | sed 's/^/  /'
    [ "${2:-}" = "--rollback" ] || exit 2
  fi
  echo "ships:"; git log --oneline "$RUNNING..$FULL" | sed 's/^/  /'
fi
IN=/opt/stp/incoming/$SHORT
TAR=$(mktemp); trap 'rm -f "$TAR"' EXIT
git archive --format=tar "$FULL" > "$TAR"
HASH=$( { sha256sum "$TAR" 2>/dev/null || shasum -a 256 "$TAR"; } | cut -d' ' -f1)
printf '%s' "$HASH" | grep -qE '^[0-9a-f]{64}$' || { echo "REFUSED: could not hash the archive here"; exit 2; }
echo "archive sha256: $HASH"
# The deploy script of the commit must exist here: `git show` failing would hand the host an empty script, which runs,
# does nothing and exits 0 (pre-merge audit, 08.12). Checked again on the host, for an empty file that arrives anyway.
git cat-file -e "$FULL:scripts/deploy.sh" 2>/dev/null || { echo "REFUSED: $SHORT has no scripts/deploy.sh"; exit 2; }
ssh "$HOST" "rm -rf $IN $IN.tar && mkdir -p /opt/stp/incoming && cat > $IN.tar" < "$TAR"
git show "$FULL:scripts/deploy.sh" | ssh "$HOST" "set -e; D=\$(mktemp -d); trap 'rm -rf \"\$D\"' EXIT; cat > \$D/deploy.sh; [ -s \$D/deploy.sh ] || { echo 'REFUSED: no deploy.sh arrived from the shipping checkout'; exit 3; }; printf '%s  %s\n' $HASH $IN.tar | sha256sum -c --status - || { echo 'REFUSED: the archive on the host does not hash to the one sent'; exit 3; }; mkdir -p $IN && tar -x -C $IN -f $IN.tar && sh \$D/deploy.sh $FULL $IN $RUNNING $HASH </dev/null"
ssh "$HOST" "rm -rf $IN $IN.tar"
