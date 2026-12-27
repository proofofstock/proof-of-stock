#!/bin/sh
# scripts/units-drift.sh <release units dir> <installed units dir>: do the units installed on the host match the release's?
#
#   sh scripts/units-drift.sh <release>/deployment/systemd /etc/systemd/system
#
# Why (23.12): ship.sh deploys code and never touches a unit file. stp-web.service on the host had fallen behind the
# release's, so two Environment lines and a StateDirectory never took effect and a feature was off for a day, silently.
# scripts/ship.sh runs this on the host before deploy.sh, for a deploy and for a gate alike: a unit that differs stops
# both, and a gate that stops never prints "gate OK", so nothing is pushed.
#
# Every file of the release's unit directory is compared byte for byte (cmp) with the file of the same name installed.
# A unit that differs, or is not installed, is drift. A unit may be left uninstalled on purpose only when
# NOT-INSTALLED.txt in the release's unit directory names it, one `<unit>: <reason>` per line; a line with no reason is
# refused. An allowlisted unit that IS installed is compared like any other: installed and different is still drift.
# A unit whose file matches but which systemd says needs a daemon-reload (`systemctl show -p NeedDaemonReload`, read
# only) is drift too: "installed but not reloaded". Drop-ins (<unit>.d/*.conf) are not compared; they can override a
# setting of a unit that matches.
#
# A template (`name@.service`) is no unit systemd loads, and `systemctl show` refuses its bare name. Its loaded instances
# are asked instead, by the pattern `name@*.service` (systemctl(1): show takes PATTERNs, matched against the units in
# memory); each instance answers for the template file it was loaded from, and one that needs a reload is drift. With
# no instance loaded nothing runs the old file: the next start reads the one installed.
# An answer that is not yes or no (systemctl failing, or saying something else) is never a pass: it stops the run like
# drift (exit 4, so a --rollback goes on with a WARNING as for any drift). Only stdout is the answer; stderr is kept
# apart and read only to say why a call failed. POS_UNITS_DRIFT_UNKNOWN=warn turns an unknown answer into a WARNING
# that the last line counts, for a transient systemd problem the operator has looked at (ship.sh passes it on).
#
# It reports only. It never copies, installs, enables or reloads a unit: installing one is the operator's step, by hand,
# after reading the diff (deployment/RELEASING.md, "A deploy stopped on unit drift").
# Exit: 0 every unit matches or is allowlisted; 4 drift, or a reload state systemd did not tell; 2 usage or an
# unreadable release.
set -eu
REL=${1:?usage: units-drift.sh <release units dir> <installed units dir>}
ETC=${2:?usage: units-drift.sh <release units dir> <installed units dir>}
ALLOW=$REL/NOT-INSTALLED.txt
[ -d "$REL" ] || { printf '%s\n' "REFUSED: the release has no unit directory $REL"; exit 2; }
# The allowlist: `<unit>: <reason>`, # comments and blank lines skipped. A name with no reason is no allowlisting.
if [ -f "$ALLOW" ]; then
  NOREASON=$(awk '/^[ \t]*(#|$)/ { next } { i = index($0, ":"); r = substr($0, i + 1); gsub(/[ \t]/, "", r); if (i < 2 || r == "") print }' "$ALLOW")
  [ -z "$NOREASON" ] || { printf '%s\n' "REFUSED: NOT-INSTALLED.txt has a line with no reason: $NOREASON"; exit 2; }
fi
# The name goes in through ENVIRON, not awk -v, which would turn a backslash in it into an escape.
allowed () { [ -f "$ALLOW" ] && UNIT_NAME="$1" awk '/^[ \t]*#/ { next } { i = index($0, ":"); if (i > 1 && substr($0, 1, i - 1) == ENVIRON["UNIT_NAME"]) f = 1 } END { exit !f }' "$ALLOW"; }
# Read-only: `systemctl show`, never a verb that changes anything. UNITS_SYSTEMCTL replaces it in the tests.
SYSTEMCTL=${UNITS_SYSTEMCTL:-systemctl}
reload_state () { $SYSTEMCTL show -p NeedDaemonReload --value "$1"; }
UNKNOWN=${POS_UNITS_DRIFT_UNKNOWN:-}
case $UNKNOWN in ''|warn) ;; *) printf '%s\n' "REFUSED: POS_UNITS_DRIFT_UNKNOWN is warn or unset, not $UNKNOWN"; exit 2 ;; esac
ERRF=$(mktemp)
trap 'rm -f "$ERRF"' EXIT
# Prints `yes`, `no`, or `unknown: <why>` for one installed unit; for a template, `yes` when any loaded instance says so.
# A yes anywhere wins over any other line: a unit that needs a reload is drift whatever else systemctl printed.
reload_answer () {
  case $1 in *@.*) q="${1%%@.*}@*.${1##*@.}"; tpl=1 ;; *) q=$1; tpl=0 ;; esac
  if ! out=$(reload_state "$q" 2>"$ERRF"); then
    printf '%s\n' "unknown: systemctl show $q failed: $(head -n 1 "$ERRF")"; return 0
  fi
  printf '%s\n' "$out" | TPL=$tpl awk '
    /^[ \t]*$/ { next }
    $0 == "yes" { y = 1; n++; next }
    $0 == "no" { n++; next }
    { odd = $0 }
    END {
      if (y) print "yes"
      else if (odd != "") print "unknown: systemctl show said \"" odd "\""
      else if (n || ENVIRON["TPL"] == 1) print "no"
      else print "unknown: systemctl show said nothing"
    }'
}
BAD=0; N=0; SKIP=0; WARN=0
for f in "$REL"/*; do
  [ -f "$f" ] || continue
  n=$(basename "$f")
  [ "$n" = NOT-INSTALLED.txt ] && continue
  N=$((N + 1))
  if [ -e "$ETC/$n" ] || [ -L "$ETC/$n" ]; then
    if ! cmp -s "$f" "$ETC/$n"; then printf '%s\n' "unit drift: $n differs from $ETC/$n"; BAD=1
    else
      # The file matches but systemd still runs the one it read before: part of the 23.12 incident.
      a=$(reload_answer "$n")
      case $a in
        yes) printf '%s\n' "unit drift: $n installed but not reloaded (systemctl daemon-reload)"; BAD=1 ;;
        no) ;;
        *)
          if [ "$UNKNOWN" = warn ]; then
            printf '%s\n' "WARNING: could not tell whether systemd has reloaded $n (${a#unknown: }); check it by hand (POS_UNITS_DRIFT_UNKNOWN=warn)"; WARN=$((WARN + 1))
          else
            printf '%s\n' "unit drift: could not tell whether systemd has reloaded $n (${a#unknown: }); check it by hand, then ship again (POS_UNITS_DRIFT_UNKNOWN=warn only for a transient fault)"; BAD=1
          fi ;;
      esac
    fi
  elif allowed "$n"; then
    SKIP=$((SKIP + 1))
  else
    printf '%s\n' "unit drift: $n not installed in $ETC"; BAD=1
  fi
done
if [ "$BAD" != 0 ]; then
  echo "REFUSED: the units installed on the host differ from the release's. Review each one (diff <release unit> <installed>),"
  echo "  install it by hand with a backup, systemctl daemon-reload, restart what it runs, then ship again"
  echo "  (deployment/RELEASING.md, \"A deploy stopped on unit drift\"). ship.sh never installs a unit."
  exit 4
fi
if [ "$WARN" != 0 ]; then
  echo "units OK: $N in the release, $SKIP not installed by design (NOT-INSTALLED.txt); $WARN whose reload systemd did not answer (WARNING above)"
else
  echo "units OK: $N in the release, $SKIP not installed by design (NOT-INSTALLED.txt)"
fi
