#!/bin/sh
# scripts/host-files.sh: the files that live on the host and not in this repository, carried into a release.
#
#   sh scripts/host-files.sh copy  <base> <release dir>   copy every host file into the release, print each
#   sh scripts/host-files.sh check <base> <release dir>   print one line per host file: in the release, or missing,
#                                                         and whether it is the copy the release pins
#
# <base> is the deployment root (/opt/stp), and the files sit under <base>/host at the path they must have inside a
# release: <base>/host/evm/core/stocks/x402.mjs lands at <release>/evm/core/stocks/x402.mjs.
#
# Why this exists. The paid-pass module is deliberately in neither repository (owner, 15.11: this repository is
# exported to a public one and the money path is not for export). A release is built from `git archive`, so a module
# that is not in git is not in the release: installed by hand on 15.11, it was gone from the running release by the
# next deploy, silently, because a host without it is a working free service and says nothing. A host file is not an
# optional extra, it is part of what runs, and this is what makes a deploy carry it.
#
# Deliberately dumb: no deletion, no rename, no state. It copies files one way, and never writes into <base>/host.
set -eu

MODE=${1:?usage: host-files.sh copy|check <base> <release dir>}
BASE=${2:?base directory (the deployment root, e.g. /opt/stp)}
REL=${3:?release directory}
SRC="$BASE/host"

case "$MODE" in copy|check) ;; *) echo "unknown mode $MODE (copy or check)" >&2; exit 2 ;; esac
[ -d "$REL" ] || { echo "no release directory at $REL" >&2; exit 2; }

# THE PIN (outside audit, 06.12). The module is in no repository, so nothing said WHICH module a release expects: on
# 06.12 the copy in the operator's own checkout was older than the one in production, one `install -D` away from
# replacing it, and a deploy would have carried it in without a word. deployment/host-files.sha256, inside the release
# itself, names the sha256 each host file must have.
#   copy:  a pinned host file whose sha256 differs refuses the deploy, before anything is copied. Changing the module
#          therefore means pinning its new sha256 in a reviewed commit, and installing that copy before shipping it.
#          A pinned file not installed at all is said loudly but not refused: a host rebuilt from nothing must still
#          be able to deploy the free service (deployment/BACKUP.md), and --status names what is missing.
#   copy:  a host file with no pin refuses the deploy, before anything is copied (outside review, 08.12). A host file
#          lands at its path inside the release, over whatever git put there: an unpinned one could replace a reviewed
#          file, or deployment/host-files.sha256 itself. Only a path a reviewed commit pinned is ever written.
#   check: a host file with no pin is said to be NOT PINNED.
# What the pin guards against is a mistake on the host (an old copy, a stray file), not a host in someone else's
# hands: whoever can write /opt/stp/host can write the release and this script as well.
PIN="$REL/deployment/host-files.sha256"
PINS=""
if [ -f "$PIN" ]; then
  PINS=$(grep -v '^[[:space:]]*#' "$PIN" | grep -v '^[[:space:]]*$' || true)
  BAD=$(printf '%s\n' "$PINS" | grep -v '^$' | grep -cvE '^[0-9a-f]{64}  [A-Za-z0-9._/-]+$' || true)
  [ "$BAD" = 0 ] || { echo "REFUSED: $PIN has $BAD line(s) that are not '<sha256>  <path>'" >&2; exit 2; }
fi
sha_of () { sha256sum < "$1" | cut -d' ' -f1; } # from stdin: sha256sum escapes a name that holds a backslash
# A pinned file the host does not have: the release may still hold a copy of its own at that path, and that copy is
# what runs. It is held to the pin as a host copy is (outside review, 08.12): the deploy refuses one that differs, and
# --status says so.
release_copy () { # <want> <path>
  [ -f "$REL/$2" ] || return 0
  if [ "$(sha_of "$REL/$2")" = "$1" ]; then echo "host file       : $2 (the release's own copy) pinned sha256 matches"
  elif [ "$MODE" = copy ]; then echo "REFUSED: $REL/$2 is not the copy this release pins, and the host has none to put over it" >&2; return 2
  else echo "host file       : $2 (the release's own copy) DIFFERS FROM ITS PIN"; fi
}
# A pinned file not on the host: said by both modes, the deploy log and --status, because a host rebuilt from nothing
# that runs without the paid-pass module is a working free service that says nothing (outside review, 06.12).
unpinned_missing () {
  [ -n "$PINS" ] || return 0
  printf '%s\n' "$PINS" | while read -r want f; do
    case "$f" in ../*|*/../*|/*) echo "REFUSED: a pinned path leaves the host directory: $f" >&2; exit 2 ;; esac
    if [ ! -f "$SRC/$f" ]; then
      printf 'host file       : %s PINNED BUT NOT INSTALLED in %s (the release runs without it)\n' "$f" "$SRC"
      release_copy "$want" "$f" || exit 2
    fi
  done
}
if [ ! -d "$SRC" ]; then
  [ "$MODE" = check ] && echo "host files      : none installed ($SRC does not exist)"
  unpinned_missing
  exit 0
fi
[ "$MODE" = check ] && unpinned_missing

# The list is taken first, and a failure to take it stops everything. Inside a pipeline it would be swallowed: the
# `while` at the end succeeds, and an unreadable host directory would look like a host with no host files, which is
# the silence this whole script exists to end (outside review, 16.11).
# Listed from inside the directory, so a name is relative without a pattern built out of the path itself: that path
# can hold characters a regular expression reads (a Windows checkout of this repository runs these tests).
LIST=$( cd "$SRC" && find . -type f ) || { echo "REFUSED: cannot list $SRC" >&2; exit 2; }
# A newline in a name splits the list into pieces that each look like an ordinary file. Counting the names twice,
# once by line and once by NUL, is how that is seen at all; it is refused, never guessed at.
BY_LINE=$(printf '%s\n' "$LIST" | grep -c . || true)
BY_NUL=$( cd "$SRC" && find . -type f -print0 | tr -cd '\0' | wc -c | tr -d ' ' ) || BY_NUL=-1
[ "$BY_LINE" = "$BY_NUL" ] || { echo "REFUSED: a host file name holds a newline ($BY_LINE lines, $BY_NUL files)" >&2; exit 2; }

# The release directory as the file system sees it, to compare against where a copy would actually land: a directory
# inside the release that is a symlink out of it would otherwise carry a host file outside the release.
REL_REAL=$( cd "$REL" && pwd -P )

# The name goes to awk through the environment: `awk -v` reads backslash escapes in its value, so a host file named
# x402\.mjs would be answered with the pin of x402.mjs (outside review, 08.12).
pin_of () { PIN_NAME="$1" awk '$2 == ENVIRON["PIN_NAME"] { print $1; exit }' <<EOF
$PINS
EOF
}
# Names first, in both modes: a name with a space cannot be pinned at all (the pin file splits on blanks), so it is
# refused for its name, not reported as a file with no pin (outside review, 08.12).
printf '%s\n' "$LIST" | sed 's|^\./||' | while IFS= read -r f; do
  case "$f" in
    *' '*|*'	'*) echo "REFUSED: host file name holds a space or a tab: $f" >&2; exit 2 ;;
    ../*|*/../*|/*) echo "REFUSED: host file name leaves its directory: $f" >&2; exit 2 ;;
  esac
done
if [ "$MODE" = copy ]; then
  NOPIN=$(printf '%s\n' "$LIST" | sed 's|^\./||' | while IFS= read -r f; do
    if [ -n "$f" ] && [ -z "$(pin_of "$f")" ]; then printf '%s ' "$f"; fi
  done)
  [ -z "$NOPIN" ] || { echo "REFUSED: host file(s) with no pin in deployment/host-files.sha256: $NOPIN(pin each one in a reviewed commit, or take it out of $SRC)" >&2; exit 2; }
fi
if [ "$MODE" = copy ] && [ -n "$PINS" ]; then
  printf '%s\n' "$PINS" | while read -r want f; do
    case "$f" in ../*|*/../*|/*) echo "REFUSED: a pinned path leaves the host directory: $f" >&2; exit 2 ;; esac
    if [ ! -f "$SRC/$f" ]; then echo "host file       : $f PINNED BUT NOT INSTALLED in $SRC (the release runs without it)"; release_copy "$want" "$f" || exit 2; continue; fi
    have=$(sha_of "$SRC/$f") || { echo "REFUSED: cannot read $SRC/$f" >&2; exit 2; }
    [ "$have" = "$want" ] || { echo "REFUSED: $SRC/$f is not the copy this release pins (sha256 $have on the host, $want in deployment/host-files.sha256). Install the copy named by the reviewed change that pinned it, never a copy from a checkout; or pin a new one in a reviewed commit." >&2; exit 2; }
  done
fi

printf '%s\n' "$LIST" | sed 's|^\./||' | while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$MODE" in
    copy)
      d=$(dirname "$f")
      mkdir -p "$REL/$d"
      here=$( cd "$REL/$d" && pwd -P ) || { echo "REFUSED: cannot enter $REL/$d" >&2; exit 2; }
      case "$here" in
        "$REL_REAL"|"$REL_REAL"/*) ;;
        *) echo "REFUSED: $f would land outside the release, at $here" >&2; exit 2 ;;
      esac
      cp -a "$SRC/$f" "$REL/$f"
      # The copy is checked again, in the release: that is the file that will run, whatever happened to the host
      # copy between the check above and this line.
      want=$(pin_of "$f")
      if [ -z "$want" ]; then echo "REFUSED: $f has no pin in deployment/host-files.sha256" >&2; exit 2
      elif [ "$(sha_of "$REL/$f")" = "$want" ]; then echo "host file: $f (pinned sha256 matches)"
      else echo "REFUSED: $f in the release is not the pinned copy (it changed while it was copied)" >&2; exit 2; fi
      ;;
    check)
      want=$(pin_of "$f")
      if [ -f "$REL/$f" ]; then
        if [ -z "$want" ]; then note='NOT PINNED (a deploy refuses it)'
        elif [ "$(sha_of "$REL/$f")" = "$want" ]; then note='pinned sha256 matches'
        else note='DIFFERS FROM ITS PIN'; fi
        printf 'host file       : %s (in the release) %s\n' "$f" "$note"
      else printf 'host file       : %s MISSING FROM THE RELEASE\n' "$f"; fi
      ;;
  esac
done
