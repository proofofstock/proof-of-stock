#!/bin/sh
# deployment/web-user.sh: run stp-web as its own system user, stp-web, instead of pos (deployment/WEB-USER.md), and back.
# Run as root on the host, from the release that carries this change (/opt/stp/current), after that release is deployed.
#
#   sh /opt/stp/current/deployment/web-user.sh plan              say what apply would change; change nothing
#   sh /opt/stp/current/deployment/web-user.sh apply             make the user, give it its directories, install the
#                                                                units, restart what ran, verify. It stops the live
#                                                                site: run it under systemd-run --unit=web-user-apply
#                                                                --wait, or in tmux (deployment/WEB-USER.md)
#   sh /opt/stp/current/deployment/web-user.sh verify            check only; change nothing
#   sh /opt/stp/current/deployment/web-user.sh rollback [--force]  stp-web as pos again, with the unit files kept by apply
#
# ⚠ THE ONE WAY THE SIX UNITS ARE INSTALLED. stp-web, stp-paid-alert, stp-tg-bot, stp-health, stp-impostors and pos-backup
#   go in only through apply, a first install included (deployment/CUTOVER.md step 4): copied by hand, stp-web would
#   start as a user that may not exist, and the bot and the payment alert would lose their directories. A later release
#   that changes one of them is installed by running apply again.
# ⚠ EVERY PATH IS NAMED. Nothing here walks /var/lib: each directory stp-web writes is listed below, and only entries in it
#   owned by pos:pos change owner, so a file of anyone else in it is left as it is, and said. (For those
#   that are a StateDirectory of stp-web, systemd itself gives everything in them to stp-web at its next start, whoever
#   owned it: that is systemd's rule, not this script's.)
# ⚠ THE BOUNDARY IS THE OWNER PAIR. Only entries of the pairs named below are given another owner, and a mode is set
#   only where the owner is one this script gave: a file of root or of anyone else is never changed (web-user-walk.py).
# ⚠ REGULAR FILES WITH ONE NAME, AND DIRECTORIES, ONLY. A file with a second name (a hard link) is one inode: a pos
#   process could link a file only pos may read (the bot's salt, a buyers file) into one of these directories, and a
#   chown or chmod here would hand that file to stp-web. Apply refuses while any directory it changes holds such a file,
#   or anything that is not a regular file or a directory (a link, a fifo), and names them, both before it stops
#   anything and again once the writers are stopped; verify fails on any. Rollback skips them and says so.
# ⚠ NOTHING BELOW /var/lib IS CHANGED BY PATH. find -exec chmod, chown -R and chmod act on a path the kernel resolves
#   again after the check, and a pos process still running can swap a directory on it for a link to /etc or /usr/bin
#   meanwhile (review of #702). Every owner and mode under the directories is changed by web-user-walk.py: each entry
#   opened from its directory's descriptor (openat, O_NOFOLLOW), checked by its own fstat, changed by fchown/fchmod on
#   that descriptor. It needs python3 (on the host, and on the CI runner).
# ⚠ IT NEVER DELETES DATA. It changes owners, groups and modes and installs files of its own (the units, the tmpfiles
#   line). Rollback removes its tmpfiles line and, on a host that had none of a unit before, that unit's file. The user
#   and the group stay after a rollback.
# ⚠ IDEMPOTENT AND RESUMABLE. A second apply changes nothing that the first one did, and an apply cut short (a full disk,
#   a kill) is finished by running apply again, or undone by rollback; the trap says which state it left. The units the
#   host had before the first apply are kept once, in $BACKUP/before; what apply installed, in $BACKUP/applied.
# ⚠ ROLLBACK PUTS BACK THE UNITS OF BEFORE. A change made to one of the six after apply (a later release installed by a
#   second apply, or an edit by hand) is undone by it: rollback shows the difference and refuses until --force.
# ⚠ The site is stopped for the change (socket and service, so no request restarts it as the old user half way), the
#   payment alert's timer (its run in flight waited for, at most 120 s) and the bot: they write the two shared
#   directories. stp-web's own stop waits for a paid pass in flight, at most 150 s (TimeoutStopSec). Each is started
#   again only if it was running, whatever happens in between (a trap).
# The env files in /etc/pos and the credentials stay root's: systemd reads them as root before the sandbox exists, so
# the new user is given none of them, and verify checks that it can read none.
#
# Env (for tests; the defaults are the host's): STP_RELEASE=/opt/stp/current STP_LIB=/var/lib
# STP_SYSTEMD_DIR=/etc/systemd/system STP_TMPFILES_DIR=/etc/tmpfiles.d STP_WEB_USER_BACKUP=/var/backups/stp-web-user
# STP_WEB_USER_NO_SYSTEMD=1 changes files only: no systemctl, no tmpfiles run, no health check (a test without systemd).
# STP_WEB_USER_WEB, STP_WEB_USER_OLD, STP_WEB_USER_PAID: other account names, only with STP_WEB_USER_NO_SYSTEMD=1 (the
# test runs under fakeroot with accounts every system has).
set -eu
umask 022
# A Ctrl-C, a kill or a dropped SSH session is an exit like any other: the EXIT trap (set further on) still starts what
# was stopped and says the state it left. dash runs no EXIT trap on a signal by itself.
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
# A reader of the output gone (apply | tee, and tee killed): SIGPIPE would end sh with no EXIT trap, the site left
# stopped. Ignored, a write to it fails instead, and say lets that pass (review of #702).
trap '' PIPE
HERE=$(cd "$(dirname "$0")" && pwd)

REL=${STP_RELEASE:-/opt/stp/current}
LIB=${STP_LIB:-/var/lib}
UNITDIR=${STP_SYSTEMD_DIR:-/etc/systemd/system}
TMPDIR_CONF=${STP_TMPFILES_DIR:-/etc/tmpfiles.d}
BACKUP=${STP_WEB_USER_BACKUP:-/var/backups/stp-web-user}
NO_SYSTEMD=${STP_WEB_USER_NO_SYSTEMD:-0}
HEALTH=http://127.0.0.1:3005/healthz

WEB=stp-web
PAID_GROUP=stp-paid
OLD=pos
if [ "$NO_SYSTEMD" = 1 ]; then WEB=${STP_WEB_USER_WEB:-$WEB}; OLD=${STP_WEB_USER_OLD:-$OLD}; PAID_GROUP=${STP_WEB_USER_PAID:-$PAID_GROUP}; fi
# What stp-web writes and no other unit writes: its StateDirectory= and ReadWritePaths= (deployment/systemd/
# stp-web.service), the payment ledger of the host drop-in (stp-x402, deployment/PUBLISHING.md), and the owner's partner
# keys, which it reads and its sandbox keeps read-only. Given to stp-web:stp-web.
# Read by another unit too, which reads past file modes with CAP_DAC_READ_SEARCH and needs nothing here: stp-co-issuers
# (stp-impostors), stp-analytics/limits (stp-health), stp-agent-test and stp-x402 (pos-backup).
OWNED="stp-analytics stp-agent-test stp-b20 stp-signals stp-co-issuers stp-code stp-errors stp-token-cards stp-wallet-scans stp-on-behalf stp-x402 stp-key30-keys stp-partner-keys"
# Shared with a unit that runs as pos, by group (deployment/tmpfiles.d/stp-web-user.conf):
#   stp-paid           stp-web:stp-paid  2770, files 0660   stp-web appends, stp-paid-alert (group stp-paid) trims
#   stp-tg-bot-stats   pos:stp-web       2750, files 0640   stp-tg-bot writes, stp-web reads through its group
# Read by stp-web and left as they are, world-readable already: pos (the data root), stp-anchors, stp-asn,
# stp-alerts/alive.json, and the release under /opt/stp (root).
UNITS="stp-web.service stp-paid-alert.service stp-tg-bot.service stp-health.service stp-impostors.service pos-backup.service"
# The units that read past file modes (CAP_DAC_READ_SEARCH), and what each hides of /run/credentials. With
# MountFlags=private a credentials mount made after the unit started never reaches it (verify proves both).
READERS="stp-health.service:/run/credentials/stp-web.service stp-impostors.service:/run/credentials pos-backup.service:/run/credentials"
TMPFILES=stp-web-user.conf
# Every directory apply and rollback change, under $LIB.
TREES="$OWNED stp-paid stp-tg-bot-stats"
# Stopped for the change and started again if they were running: the site (its socket first), the alert's timer, the
# bot, and the readers' timers (so no reader run begins with the units of before while the change is made).
STOP="stp-paid-alert.timer stp-web.socket stp-web.service stp-tg-bot.service stp-health.timer stp-impostors.timer pos-backup.timer"

MODE=${1:-}
FORCE=0
case "$MODE" in
  plan|apply|verify) [ $# -le 1 ] || { echo "usage: $0 plan|apply|verify|rollback [--force]" >&2; exit 2; } ;;
  rollback) [ "${2:-}" = --force ] && FORCE=1; [ $# -le 1 ] || [ "$FORCE" = 1 ] || { echo "usage: $0 rollback [--force]" >&2; exit 2; } ;;
  *) echo "usage: $0 plan|apply|verify|rollback [--force]" >&2; exit 2 ;;
esac

# Output never stops the script: a terminal gone (an SSH session dropped) makes printf fail, and under set -e that would
# end apply half way, or end the exit trap before it starts the site again (review of #702).
say () { printf '%s\n' "$*" 2>/dev/null || true; }
die () { code=$1; shift; printf 'REFUSED: %s\n' "$*" >&2 2>/dev/null || true; exit "$code"; }
bad=0
fail () { printf 'FAIL %s\n' "$*" 2>/dev/null || true; bad=1; }
ok () { printf 'ok   %s\n' "$*" 2>/dev/null || true; }
# systemctl, or with STP_WEB_USER_NO_SYSTEMD=1 nothing: each call is then written to STP_WEB_USER_SYSTEMCTL_LOG when set,
# and every unit counts as running, so a test sees what would be stopped and started again.
sysd () {
  if [ "$NO_SYSTEMD" = 1 ]; then
    [ -z "${STP_WEB_USER_SYSTEMCTL_LOG:-}" ] || printf 'systemctl %s\n' "$*" >> "$STP_WEB_USER_SYSTEMCTL_LOG"
    return 0
  fi
  systemctl "$@"
}
state () { if [ "$NO_SYSTEMD" = 1 ]; then echo inactive; else systemctl show -p ActiveState --value "$1"; fi; }
owner () { stat -c '%U:%G %a' "$1"; }
# Every change of owner or mode under $LIB goes through the walker, never by path (the header). It prints STRAY and LEFT
# lines; a refusal (a TOP it cannot trust) is an exit 2, which stops apply and rollback (set -e).
walk () { python3 -I "$HERE/web-user-walk.py" "$@"; }
# What in a directory is not a directory or a regular file with one name: a hard link, a symbolic link, a fifo, a socket,
# a device, another filesystem. One STRAY line each; the directory itself counts too (a link in place of it).
strays () { walk "$1" --list || echo "STRAY $1 (the walk refused it: above)"; }
ROOT=0; [ "$(id -u)" = 0 ] && ROOT=1

[ "$MODE" = plan ] || [ "$ROOT" = 1 ] || die 2 "run as root"
command -v python3 >/dev/null 2>&1 && [ -f "$HERE/web-user-walk.py" ] || die 2 "needs python3 and $HERE/web-user-walk.py (the walker that changes owners by descriptor)"
# This release must be the one that carries the change: its units name the new user, and its code writes the shared
# files group-readable and through no link (an older release would write them 0600 and the other unit would lose them).
if [ "$MODE" = apply ]; then
  grep -qx "User=stp-web" "$REL/deployment/systemd/stp-web.service" || die 2 "$REL/deployment/systemd/stp-web.service does not run as stp-web: deploy the release with this change first"
  grep -q 'export function openPlain' "$REL/scripts/stocks/paid-alert.mjs" && grep -q 'SUMMARY_MODE' "$REL/scripts/stocks/tg-bot-usage.mjs" || die 2 "$REL is older than this change (no shared file modes): deploy it first"
  for u in $UNITS; do [ -f "$REL/deployment/systemd/$u" ] || die 2 "no $u in $REL"; done
  [ -f "$REL/deployment/tmpfiles.d/$TMPFILES" ] || die 2 "no deployment/tmpfiles.d/$TMPFILES in $REL"
fi

# ---------------------------------------------------------------------------------------------------------- plan
if [ "$MODE" = plan ]; then
  [ "$ROOT" = 1 ] || say "(not root: the directories are 0700, so what is in them cannot be counted here; run as root for the counts)"
  count () { if [ "$ROOT" = 1 ]; then find "$1" -user "$OLD" -group "$OLD" | wc -l | tr -d ' '; else echo '?'; fi; }
  say "user and groups (made by apply when absent):"
  say "  user $WEB (system, own group $WEB, no home, no shell): $(id "$WEB" 2>/dev/null || echo absent)"
  say "  group $PAID_GROUP (system, no member): $(getent group "$PAID_GROUP" || echo absent)"
  say "directories given to $WEB:$WEB (entries owned by $OLD:$OLD only):"
  for d in $OWNED; do
    if [ -e "$LIB/$d" ]; then say "  $LIB/$d  now $(owner "$LIB/$d"), $(count "$LIB/$d") entries of $OLD:$OLD"
    else say "  $LIB/$d  absent: nothing to do (systemd makes a StateDirectory for $WEB at start)"; fi
  done
  say "shared directories:"
  say "  $LIB/stp-paid          -> $WEB:$PAID_GROUP 2770, files 0660   now $( [ -e "$LIB/stp-paid" ] && owner "$LIB/stp-paid" || echo absent)"
  say "  $LIB/stp-tg-bot-stats  -> $OLD:$WEB 2750, files 0640   now $( [ -e "$LIB/stp-tg-bot-stats" ] && owner "$LIB/stp-tg-bot-stats" || echo absent)"
  if [ "$ROOT" = 1 ]; then
    st=$(for d in $TREES; do strays "$LIB/$d" | head -5 | sed 's/^/    /'; done)
    if [ -n "$st" ]; then say "REFUSED by apply until looked at (a second name or not a regular file):"; say "$st"; else say "no hard link, symbolic link or special file in the directories apply changes"; fi
  fi
  say "unchanged, read by $WEB as they are: $LIB/pos $LIB/stp-anchors $LIB/stp-asn $LIB/stp-alerts /opt/stp"
  say "units installed from $REL/deployment/systemd into $UNITDIR (the host's copies kept once in $BACKUP/before):"
  for u in $UNITS; do
    if [ ! -f "$UNITDIR/$u" ]; then say "  $u  not installed: a first install"
    elif cmp -s "$UNITDIR/$u" "$REL/deployment/systemd/$u"; then say "  $u  same as the release"
    else say "  $u  differs from the release"; fi
  done
  say "tmpfiles: $REL/deployment/tmpfiles.d/$TMPFILES -> $TMPDIR_CONF/$TMPFILES"
  say "stopped for the change and started again if running: $STOP"
  say "rollback: sh $0 rollback  (units from $BACKUP/before, owners back to $OLD:$OLD, the tmpfiles line removed)"
  exit 0
fi

# -------------------------------------------------------------------------------------------------------- verify
# Whether one process of user $OLD with the readers' capability can open a file of stp-web's credentials, in a sandbox
# with the mount settings given: prints RAN once it runs at all (a sandbox that failed to start prints nothing, and
# nothing is not a pass), then READABLE for each it opens (a name, never the content: head -c 0 reads nothing).
probe () {
  systemd-run --quiet --wait --pipe --collect -p User="$OLD" -p Group="$OLD" -p NoNewPrivileges=yes \
    -p AmbientCapabilities=CAP_DAC_READ_SEARCH -p CapabilityBoundingSet=CAP_DAC_READ_SEARCH "$@" \
    /bin/sh -c 'echo RAN; for f in /run/credentials/stp-web.service/*; do head -c 0 "$f" 2>/dev/null && echo READABLE; done; true' 2>/dev/null || true
}
# Whether USER can TEST (-r, -x) PATH by file modes: YES, NO, or ERR when runuser itself did not run (never taken for NO).
can () {
  out=$(runuser -u "$1" -- /bin/sh -c 'echo RAN; if test "$1" "$2"; then echo YES; fi' sh "$2" "$3" 2>/dev/null || true)
  case "$out" in *RAN*) case "$out" in *YES*) echo YES ;; *) echo NO ;; esac ;; *) echo ERR ;; esac
}
verify () {
  want_user=$1; running=$2
  if [ "$NO_SYSTEMD" != 1 ]; then
    u=$(systemctl show -p User --value stp-web.service)
    [ "$u" = "$want_user" ] && ok "stp-web.service runs as $u" || fail "stp-web.service User is '$u', not $want_user"
    if [ "$running" = 1 ]; then
      systemctl is-active --quiet stp-web.service && ok "stp-web.service active" || fail "stp-web.service not active"
      pid=$(systemctl show -p MainPID --value stp-web.service)
      if [ -n "$pid" ] && [ "$pid" != 0 ]; then
        pu=$(ps -o user= -p "$pid" | tr -d ' ')
        [ "$pu" = "$want_user" ] && ok "its process $pid is $pu" || fail "its process $pid is '$pu', not $want_user"
      fi
      h=0; for _ in $(seq 1 45); do curl -fsS -m 3 "$HEALTH" >/dev/null 2>&1 && { h=1; break; }; sleep 1; done
      [ "$h" = 1 ] && ok "the site answers $HEALTH" || fail "the site does not answer $HEALTH"
    else
      say "note: stp-web was not running before, so it was not started: its process, health and credentials are checked by verify once it runs"
    fi
    if systemctl is-enabled --quiet stp-tg-bot.service 2>/dev/null; then
      systemctl is-active --quiet stp-tg-bot.service && ok "stp-tg-bot.service active" || fail "stp-tg-bot.service not active"
    fi
  fi
  for d in $TREES; do
    left=$(strays "$LIB/$d" | head -3 | tr '\n' ' ')
    [ -z "$left" ] || fail "$LIB/$d holds a second name or something not a regular file (left as it was, look at it): $left"
  done
  if [ "$want_user" = "$WEB" ]; then
    for d in $OWNED; do
      [ -e "$LIB/$d" ] || continue
      left=$(find "$LIB/$d" ! -user "$WEB" | head -3 | tr '\n' ' ')
      [ -z "$left" ] && ok "$LIB/$d is $WEB's" || fail "$LIB/$d holds entries not owned by $WEB: $left"
    done
    [ "$(stat -c '%U:%G %a' "$LIB/stp-paid" 2>/dev/null)" = "$WEB:$PAID_GROUP 2770" ] && ok "$LIB/stp-paid is $WEB:$PAID_GROUP 2770" || fail "$LIB/stp-paid is $(owner "$LIB/stp-paid" 2>/dev/null || echo absent), not $WEB:$PAID_GROUP 2770"
    left=$(find "$LIB/stp-paid" -mindepth 1 \( ! -type f -o ! -group "$PAID_GROUP" -o ! -perm 0660 \) 2>/dev/null | head -3 | tr '\n' ' ')
    [ -z "$left" ] && ok "every entry in $LIB/stp-paid is a file of the group, exactly 0660" || fail "not a plain file of the group, or not exactly 0660, in $LIB/stp-paid: $left"
    [ "$(stat -c '%U:%G %a' "$LIB/stp-tg-bot-stats" 2>/dev/null)" = "$OLD:$WEB 2750" ] && ok "$LIB/stp-tg-bot-stats is $OLD:$WEB 2750" || fail "$LIB/stp-tg-bot-stats is $(owner "$LIB/stp-tg-bot-stats" 2>/dev/null || echo absent), not $OLD:$WEB 2750"
    left=$(find "$LIB/stp-tg-bot-stats" -mindepth 1 \( ! -type f -o ! -group "$WEB" -o ! -perm 0640 \) 2>/dev/null | head -3 | tr '\n' ' ')
    [ -z "$left" ] && ok "every entry in $LIB/stp-tg-bot-stats is a file $WEB's group reads, exactly 0640" || fail "not a plain file of $WEB's group, exactly 0640, in $LIB/stp-tg-bot-stats: $left"
    [ "$(id -nG "$WEB")" = "$WEB" ] && ok "$WEB is in no other group" || fail "$WEB is in other groups: $(id -nG "$WEB")"
    m=$(getent group "$PAID_GROUP" | cut -d: -f4); [ -z "$m" ] && ok "$PAID_GROUP has no member user" || fail "$PAID_GROUP has member users: $m"
    m=$(getent group "$WEB" | cut -d: -f4); [ -z "$m" ] && ok "$WEB's group has no member user" || fail "$WEB's group has member users: $m"
    if [ "$NO_SYSTEMD" != 1 ]; then
      # What it must read, as the user (outside the sandbox: file modes only, no capability; the readers' capability is
      # checked below, in their own mount namespace).
      for f in "$REL/apps/stocks-web.mjs" "$LIB/stp-alerts/alive.json" "$LIB/stp-tg-bot-stats/usage-summary.json" "$LIB/stp-asn/ip2asn-combined.tsv.gz" "$LIB/stp-partner-keys/partner-keys.json"; do
        [ -e "$f" ] || continue
        case $(can "$WEB" -r "$f") in YES) ok "$WEB reads $f" ;; NO) fail "$WEB cannot read $f" ;; *) fail "runuser as $WEB did not run: $f not checked" ;; esac
      done
      if [ -d "$LIB/pos" ]; then
        case $(can "$WEB" -x "$LIB/pos") in YES) ok "$WEB enters $LIB/pos" ;; NO) fail "$WEB cannot enter $LIB/pos" ;; *) fail "runuser as $WEB did not run: $LIB/pos not checked" ;; esac
      fi
      # What it must not: the owner's env files and keys (root's). Names only, never content.
      for f in /etc/pos/web.env /etc/pos/x402.key /etc/pos/x402-cdp.env /etc/pos/rpc.env; do
        [ -e "$f" ] || continue
        case $(can "$WEB" -r "$f") in NO) ok "$WEB cannot read $f" ;; YES) fail "$WEB can read $f" ;; *) fail "runuser as $WEB did not run: $f not checked" ;; esac
      done
      # The wallet watch's store (stp-tg-bot.service, owner 22.12: full wallet addresses, sealed chat ids): the bot's user
      # alone, 0700, which the site neither enters by file modes nor sees in its sandbox (InaccessiblePaths, checked below).
      if [ -e "$LIB/stp-wallet-watch" ]; then
        [ "$(owner "$LIB/stp-wallet-watch")" = "$OLD:$OLD 700" ] && ok "$LIB/stp-wallet-watch is $OLD:$OLD 700" || fail "$LIB/stp-wallet-watch is $(owner "$LIB/stp-wallet-watch"), not $OLD:$OLD 700"
        case $(can "$WEB" -x "$LIB/stp-wallet-watch") in NO) ok "$WEB cannot enter $LIB/stp-wallet-watch" ;; YES) fail "$WEB can enter $LIB/stp-wallet-watch" ;; *) fail "runuser as $WEB did not run: $LIB/stp-wallet-watch not checked" ;; esac
      fi
      systemctl show -p InaccessiblePaths --value stp-web.service | tr ' ' '\n' | sed 's/^-//' | grep -qx "$LIB/stp-wallet-watch" && ok "stp-web hides $LIB/stp-wallet-watch" || fail "stp-web does not hide $LIB/stp-wallet-watch"
      # The site's credentials. Never skipped because the directory is not there: a unit with a credential that runs
      # must have it, and a missing one is a failure, not a pass.
      # Configured (any of the five settings), or there: a systemd that does not show a setting, or a credential set
      # another way, still counts when the directory holds anything.
      creds=$(systemctl show -p LoadCredential -p ImportCredential -p LoadCredentialEncrypted -p SetCredential -p SetCredentialEncrypted --value stp-web.service 2>/dev/null | tr -d ' \n' || true)
      [ -n "$creds" ] || [ -z "$(ls -A /run/credentials/stp-web.service 2>/dev/null)" ] || creds=present
      for r in $READERS; do
        unit=${r%%:*}; hide=${r#*:}
        mf=$(systemctl show -p MountFlags --value "$unit")
        case "$mf" in private|262144) ok "$unit takes no mount made after it starts (MountFlags=$mf)" ;; *) fail "$unit MountFlags is '$mf', not private" ;; esac
        systemctl show -p InaccessiblePaths --value "$unit" | tr ' ' '\n' | sed 's/^-//' | grep -qx "$hide" && ok "$unit hides $hide" || fail "$unit does not hide $hide"
      done
      if [ -z "$creds" ]; then
        ok "stp-web is given no credential: there is none to hide"
      elif [ "$running" != 1 ]; then
        say "note: stp-web was not running, so its credentials are not there to probe: run verify once it runs"
      elif [ ! -d /run/credentials/stp-web.service ] || [ -z "$(ls -A /run/credentials/stp-web.service 2>/dev/null)" ]; then
        fail "stp-web runs with a credential, but /run/credentials/stp-web.service is missing or empty"
      else
        for f in /run/credentials/stp-web.service/*; do
          case $(can "$OLD" -r "$f") in NO) ok "$OLD cannot read $f" ;; YES) fail "$OLD can read $f" ;; *) fail "runuser as $OLD did not run: $f not checked" ;; esac
        done
        # The probe must be able to see what it looks for, or its silence proves nothing: without the hiding, the
        # capability opens the files (a positive control); with each reader's own settings, nothing opens.
        case $(probe) in *READABLE*) ok "the probe sees stp-web's credentials with the capability and no hiding (control)" ;;
          *RAN*) fail "the probe ran but could not open stp-web's credentials even unhidden: it proves nothing" ;;
          *) fail "the probe did not run (systemd-run as $OLD failed): it proves nothing" ;; esac
        for r in $READERS; do
          unit=${r%%:*}; hide=${r#*:}
          # Its next run: a process with its settings, made the way systemd makes it.
          case $(probe -p MountFlags=private -p InaccessiblePaths="-$hide") in
            *READABLE*) fail "$unit's settings leave stp-web's credentials readable" ;;
            *RAN*) ok "$unit's settings hide stp-web's credentials from its capability" ;;
            *) fail "the probe with $unit's settings did not run (systemd-run failed): it proves nothing" ;; esac
          # A run of it in flight: looked at inside its own mount namespace (names only, as root: an inaccessible
          # mount lists nothing even to root).
          pid=$(systemctl show -p MainPID --value "$unit")
          if [ -n "$pid" ] && [ "$pid" != 0 ]; then
            seen=$(nsenter -t "$pid" -m -- /bin/sh -c 'echo RAN; ls -A /run/credentials/stp-web.service 2>/dev/null' 2>/dev/null || true)
            case "$seen" in
              RAN) ok "$unit's run in flight ($pid) sees none of stp-web's credentials" ;;
              RAN*) fail "$unit's run in flight ($pid) sees stp-web's credentials: it began before the units changed; when it ends (systemctl status $unit), verify again" ;;
              *) fail "nsenter into $unit's run in flight ($pid) did not run: not checked; verify again when it ends" ;; esac
          fi
        done
      fi
    fi
  fi
  if [ "$NO_SYSTEMD" != 1 ] && [ -n "${SINCE:-}" ]; then
    # One pass of the payment alert now, so a permission it lacks shows here and not at the next payment.
    if systemctl cat stp-paid-alert.service >/dev/null 2>&1; then
      systemctl start stp-paid-alert.service >/dev/null 2>&1 && ok "stp-paid-alert ran" || fail "stp-paid-alert failed: journalctl -u stp-paid-alert"
    fi
    e=$(journalctl -q --no-pager --since "@$SINCE" -u stp-web.service -u stp-tg-bot.service -u stp-paid-alert.service 2>/dev/null | grep -iE 'EACCES|EPERM|ELOOP|ENOTREG|permission denied|read-only file system|could not be written' | head -5 || true)
    [ -z "$e" ] && ok "no permission error in the journal since the change" || fail "permission errors in the journal: $e"
  fi
}

if [ "$MODE" = verify ]; then
  want=$WEB; running=1
  if [ "$NO_SYSTEMD" != 1 ]; then
    want=$(systemctl show -p User --value stp-web.service)
    systemctl is-active --quiet stp-web.service || running=0
  fi
  [ "$want" = "$WEB" ] || [ "$want" = "$OLD" ] || die 2 "stp-web.service runs as '$want', neither $WEB nor $OLD"
  verify "$want" "$running"
  [ "$bad" = 0 ] && say "verified: stp-web as $want" || { say "NOT VERIFIED"; exit 1; }
  exit 0
fi

# ------------------------------------------------------------------------------------- stop, and start on any exit
WAS=""
DONE=0
CHANGED=0
stop_all () {
  for u in $STOP; do
    if sysd is-active --quiet "$u"; then WAS="$WAS $u"; fi
  done
  say "stopping:${WAS:- nothing was running}"
  # Every timer of the list first: the alert's (it renames the outbox aside while it runs) and the three readers' (a
  # run started now would begin with the units of before). Then the alert's run in flight is waited for.
  for u in $STOP; do
    case "$u" in *.timer) sysd stop "$u" 2>/dev/null || true ;; esac
  done
  n=0; while [ "$(state stp-paid-alert.service)" = activating ] && [ "$n" -lt 120 ]; do sleep 1; n=$((n + 1)); done
  sysd stop stp-web.socket stp-web.service 2>/dev/null || true
  sysd stop stp-tg-bot.service 2>/dev/null || true
}
# Never stops part way: each unit is started on its own, a failure said and the rest still started.
start_all () {
  [ -n "$WAS" ] || return 0
  say "starting again:$WAS"
  for u in $WAS; do
    sysd start "$u" 2>/dev/null || say "START FAILED: $u (systemctl status $u)"
  done
  WAS=""
}
# On any exit before the end: what was running starts again, and the state it is left in is said plainly. A run cut
# short leaves some directories with stp-web and the old units in place (or the reverse); both commands finish from there.
on_exit () {
  rc=$?
  # Whatever happens from here, the start is attempted: no errexit, no second signal, no SIGPIPE from a reader gone.
  set +e
  trap '' INT TERM HUP PIPE
  start_all
  if [ "$DONE" != 1 ] && [ "$CHANGED" != 1 ]; then
    say "STOPPED before any change ($MODE, exit $rc): nothing was changed, and what ran is started again."
  elif [ "$DONE" != 1 ]; then
    say "NOT FINISHED ($MODE stopped part way, exit $rc). The host is between the two users: some directories may be"
    say "  $WEB's while the units still run as $OLD, or the reverse. Finish it: sh $0 apply (it resumes), or undo it: sh $0 rollback"
  fi
}

# A reader's run in flight keeps the mount namespace of the units it began with. Waited for up to 120 s each; one still
# running after that (a run can last an hour or two) is named and the result is 1: the caller stops there.
wait_readers () {
  [ "$NO_SYSTEMD" = 1 ] && return 0
  late=""
  for r in $READERS; do
    unit=${r%%:*}
    case "$(state "$unit")" in activating|active|deactivating) ;; *) continue ;; esac
    say "waiting up to 120 s for the run of $unit in flight"
    n=0; while case "$(state "$unit")" in activating|active|deactivating) true ;; *) false ;; esac && [ "$n" -lt 120 ]; do sleep 1; n=$((n + 1)); done
    case "$(state "$unit")" in activating|active|deactivating) late="$late $unit" ;; esac
  done
  [ -z "$late" ] || { say "still running:$late"; return 1; }
}
install_units () {
  for u in $UNITS; do install -m 0644 "$1/$u" "$UNITDIR/$u"; done
}

SINCE=$(date +%s)

# --------------------------------------------------------------------------------------------------------- apply
if [ "$MODE" = apply ]; then
  # 1. The user and the group. No home, no shell, no other group; stp-paid has no member: the two units take it by
  #    SupplementaryGroups=, never a user.
  getent group "$PAID_GROUP" >/dev/null || { groupadd --system "$PAID_GROUP"; say "made group $PAID_GROUP"; }
  id -u "$WEB" >/dev/null 2>&1 || { useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$WEB"; say "made user $WEB"; }
  [ "$(id -nG "$WEB")" = "$WEB" ] || die 3 "$WEB is in other groups ($(id -nG "$WEB")): look before going on"
  # Before anything changes: no second name and nothing but directories and regular files where it changes owners.
  st=$(for d in $TREES; do strays "$LIB/$d" | head -5; done)
  [ -z "$st" ] || die 3 "a file with a second name (a hard link) or something not a regular file in a directory apply changes; a chown or chmod would reach the other name too. Look at each, remove it or move it out, and run apply again:
$st"

  # 2. The host's unit files, kept once: a second apply must not overwrite the copy rollback needs with its own. A unit
  #    the host does not have yet (a first install) is kept as a marker, and rollback removes the file apply put there.
  # A copy kept by an apply that a rollback undid is stale: the host may have had other units since (a later release
  # for the old user). Whenever the installed stp-web.service is still the old user's (or absent), the host is "before"
  # again, so that copy is moved aside, never deleted, and the host's units are kept anew. An apply cut short before it
  # installed stp-web.service takes the same copy again; one cut short after keeps it.
  if [ -d "$BACKUP/before" ] && { [ ! -f "$UNITDIR/stp-web.service" ] || grep -qx "User=$OLD" "$UNITDIR/stp-web.service"; }; then
    aside="$BACKUP/before.$(date -u +%Y%m%dT%H%M%SZ).$$"
    [ ! -e "$aside" ] || die 3 "$aside is there already: look before going on"
    mv "$BACKUP/before" "$aside"
    say "moved the copy of an earlier apply aside, to $aside: the host runs stp-web as $OLD again"
  fi
  if [ ! -d "$BACKUP/before" ]; then
    # Filled anew each time: a copy cut short by a kill is never taken for whole. Only the rename makes it "before".
    rm -rf -- "$BACKUP/before.tmp"
    install -d -m 0700 "$BACKUP/before.tmp"
    for u in $UNITS; do
      if [ -f "$UNITDIR/$u" ]; then cp -p "$UNITDIR/$u" "$BACKUP/before.tmp/$u"; else : > "$BACKUP/before.tmp/$u.absent"; fi
    done
    # stp-web's kept copy is the one of the old user, or this is not the host as it was before.
    [ ! -f "$BACKUP/before.tmp/stp-web.service" ] || grep -qx "User=$OLD" "$BACKUP/before.tmp/stp-web.service" || die 3 "the installed stp-web.service does not run as $OLD: it is not the host before this change; look before going on"
    mv "$BACKUP/before.tmp" "$BACKUP/before"
    say "kept the host's unit files in $BACKUP/before"
  fi

  # A reader's run in flight began with the units of before; the change waits for it, before anything stops.
  wait_readers || die 3 "a reader's run is in flight (above); it keeps the mount namespace it began with. Run apply again when it ends (systemctl status it)"

  trap on_exit EXIT
  stop_all
  # Again with the writers stopped (the readers' timers too): a run that began meanwhile, a link made meanwhile.
  wait_readers || die 3 "a reader's run began while the units were being stopped (above); run apply again when it ends"
  st=$(for d in $TREES; do strays "$LIB/$d" | head -5; done)
  [ -z "$st" ] || die 3 "made while apply was stopping the units: a file with a second name or something not a regular file in a directory apply changes. Look at each, and run apply again:
$st"

  # 3. The directories stp-web writes: entries of pos:pos only, through the walker (by descriptor, never by path).
  CHANGED=1
  for d in $OWNED; do
    out=$(walk "$LIB/$d" --map "$OLD:$OLD=$WEB:$WEB")
    [ -z "$out" ] || say "note, left as they are in $LIB/$d:
$out"
  done
  # 4. The shared ones: owner, group and mode of the directory and of each file in it. /var/lib is root's, so the two
  #    directories themselves are made by path; nothing below them is.
  [ -e "$LIB/stp-paid" ] || [ -L "$LIB/stp-paid" ] || install -d -m 2770 -o "$WEB" -g "$PAID_GROUP" "$LIB/stp-paid"
  out=$(walk "$LIB/stp-paid" --map "$OLD:$OLD=$WEB:$PAID_GROUP" --map "$WEB:$WEB=$WEB:$PAID_GROUP" --top-mode 2770 --file-mode 0660)
  [ -z "$out" ] || say "note, left as they are in $LIB/stp-paid:
$out"
  [ -e "$LIB/stp-tg-bot-stats" ] || [ -L "$LIB/stp-tg-bot-stats" ] || install -d -m 2750 -o "$OLD" -g "$WEB" "$LIB/stp-tg-bot-stats"
  out=$(walk "$LIB/stp-tg-bot-stats" --map "$OLD:$OLD=$OLD:$WEB" --top-mode 2750 --file-mode 0640)
  [ -z "$out" ] || say "note, left as they are in $LIB/stp-tg-bot-stats:
$out"

  # 5. The tmpfiles line, so a reboot keeps the two shared directories as they are now, and the units. What was
  #    installed is kept too, so rollback can tell a later change to one of them.
  install -m 0644 "$REL/deployment/tmpfiles.d/$TMPFILES" "$TMPDIR_CONF/$TMPFILES"
  [ "$NO_SYSTEMD" = 1 ] || systemd-tmpfiles --create "$TMPDIR_CONF/$TMPFILES"
  install_units "$REL/deployment/systemd"
  install -d -m 0700 "$BACKUP/applied"
  for u in $UNITS; do install -m 0644 "$REL/deployment/systemd/$u" "$BACKUP/applied/$u"; done
  sysd daemon-reload
  # The readers are oneshots on timers, never restarted here (a restart starts a run, a backup included): no run was in
  # flight once their timers were stopped, so each next run starts with the units installed now.

  running=0; case " $WAS " in *" stp-web.service "*) running=1 ;; esac
  start_all
  DONE=1
  trap - EXIT
  verify "$WEB" "$running"
  if [ "$bad" = 0 ]; then say "done: stp-web runs as $WEB"; exit 0; fi
  say "NOT VERIFIED. Look at the lines above; to go back: sh $0 rollback"
  exit 1
fi

# ------------------------------------------------------------------------------------------------------ rollback
if [ "$MODE" = rollback ]; then
  for u in $UNITS; do
    [ -f "$BACKUP/before/$u" ] || [ -f "$BACKUP/before/$u.absent" ] || die 2 "no $BACKUP/before/$u: the host's unit files from before apply are not there; install the units of the release before this change by hand"
  done
  [ ! -f "$BACKUP/before/stp-web.service" ] || grep -qx "User=$OLD" "$BACKUP/before/stp-web.service" || die 3 "the kept $BACKUP/before/stp-web.service does not run as $OLD: it is not the copy of before; look before going on"
  # A change made to one of the six after apply is undone by putting back the copies of before: said, with the
  # difference, and done only with --force.
  later=0
  for u in $UNITS; do
    [ -f "$BACKUP/applied/$u" ] && [ -f "$UNITDIR/$u" ] || continue
    if ! cmp -s "$BACKUP/applied/$u" "$UNITDIR/$u"; then
      later=1
      say "WARNING: $UNITDIR/$u changed after apply; rollback puts back the copy of before, and that change goes with it:"
      diff -u "$BACKUP/applied/$u" "$UNITDIR/$u" || true
    fi
  done
  [ "$later" = 0 ] || [ "$FORCE" = 1 ] || die 3 "units changed after apply (above): run rollback --force to put back the copies of before anyway, then install the later change again for the old user"
  trap on_exit EXIT
  stop_all
  # Through the walker, as apply: directories and regular files with one name, by descriptor; anything else is left as
  # it is, and said. The two shared directories go back to 0700 (setgid off: a mode set whole), their files to 0600.
  CHANGED=1
  for d in $OWNED; do
    out=$(walk "$LIB/$d" --map "$WEB:$WEB=$OLD:$OLD")
    [ -z "$out" ] || say "note, left as they are in $LIB/$d:
$out"
  done
  out=$(walk "$LIB/stp-paid" --map "$WEB:$PAID_GROUP=$OLD:$OLD" --map "$OLD:$PAID_GROUP=$OLD:$OLD" --map "$WEB:$WEB=$OLD:$OLD" --top-mode 0700 --file-mode 0600)
  [ -z "$out" ] || say "note, left as they are in $LIB/stp-paid:
$out"
  out=$(walk "$LIB/stp-tg-bot-stats" --map "$OLD:$WEB=$OLD:$OLD" --top-mode 0700 --file-mode 0600)
  [ -z "$out" ] || say "note, left as they are in $LIB/stp-tg-bot-stats:
$out"
  # Its own files only; the directories it made stay, with their data.
  rm -f "$TMPDIR_CONF/$TMPFILES"
  for u in $UNITS; do
    if [ -f "$BACKUP/before/$u" ]; then install -m 0644 "$BACKUP/before/$u" "$UNITDIR/$u"
    else rm -f "$UNITDIR/$u"; fi
  done
  sysd daemon-reload
  running=0; case " $WAS " in *" stp-web.service "*) running=1 ;; esac
  start_all
  DONE=1
  trap - EXIT
  verify "$OLD" "$running"
  if [ "$bad" = 0 ]; then
    say "rolled back: stp-web runs as $OLD. The user $WEB and the group $PAID_GROUP stay; they own nothing now."
    exit 0
  fi
  say "ROLLBACK NOT VERIFIED: look at the lines above"
  exit 1
fi
