#!/bin/sh
# scripts/long-running.sh: the stp units that keep a process running from /opt/stp/current, besides the site.
#
#   sh scripts/long-running.sh list    <release dir>               the units, one per line
#   sh scripts/long-running.sh restart <release dir>               restart each (called by deploy.sh once the site is healthy)
#   sh scripts/long-running.sh status  <release dir> <base dir>    each unit's state and the release its process runs from
#
# A timer's service starts a new process each time, so it picks a new release up by itself. A Type=simple service with
# no timer does not: it keeps the release it was started from, and once that release is pruned it runs from a deleted
# directory. stp-tg-bot did exactly that for five days (found and restarted by hand, 08.12). The list is read from the
# release's own deployment/systemd, so a new long-running unit is restarted by the next deploy with no edit here.
#
# ⚠ A unit not installed or not enabled on this host is skipped with a line, never a failure: not every host runs every
#   unit (the bot needs a token file to be installed at all).
# ⚠ A unit that fails to start is reported loudly and this exits 5, but nothing is rolled back: the site is healthy on
#   the new release, and a bot that does not start is a bot problem, not a reason to take the site back.
set -u
CMD=${1:?list|restart|status}; REL=${2:?release dir}
WEB=stp-web.service

list () {
  for f in "$REL"/deployment/systemd/*.service; do
    [ -f "$f" ] || continue
    u=$(basename "$f")
    case "$u" in *@*) continue ;; "$WEB") continue ;; esac
    [ -f "$REL/deployment/systemd/${u%.service}.timer" ] && continue
    grep -q '^Type=simple' "$f" || continue
    grep -q '^WorkingDirectory=/opt/stp/current' "$f" || continue
    echo "$u"
  done
}

case "$CMD" in
  list) list ;;
  restart)
    bad=0
    for u in $(list); do
      if ! systemctl cat "$u" >/dev/null 2>&1; then echo "skipped $u: not installed on this host"; continue; fi
      en=$(systemctl is-enabled "$u" 2>/dev/null || true)
      if [ "$en" != enabled ]; then echo "skipped $u: ${en:-not enabled} on this host"; continue; fi
      if ! systemctl restart "$u"; then
        echo "!!! $u FAILED TO RESTART: it is not running the new release. The site stays deployed; look at journalctl -u $u"; bad=1; continue
      fi
      # A process that dies on start is active for a moment, then failed or back to activating under Restart=: judge it
      # after a short settle, not at once.
      sleep "${UNIT_SETTLE_S:-5}"
      st=$(systemctl is-active "$u" 2>/dev/null || true)
      if [ "$st" = active ]; then echo "restarted $u"; else
        echo "!!! $u DID NOT START (state: ${st:-unknown}). The site stays deployed; look at journalctl -u $u"; bad=1
      fi
    done
    [ "$bad" = 0 ] || exit 5 ;;
  status)
    BASE=${3:?base dir}
    cur=$(readlink -f "$BASE/current" 2>/dev/null || echo none)
    for u in "$WEB" $(list); do
      st=$(systemctl is-active "$u" 2>/dev/null || true)
      pid=$(systemctl show -p MainPID --value "$u" 2>/dev/null || echo 0)
      rel=none
      if [ -n "$pid" ] && [ "$pid" != 0 ]; then rel=$(readlink "/proc/$pid/cwd" 2>/dev/null || echo unreadable); fi
      mark=
      if [ "$rel" != none ] && [ "$rel" != unreadable ] && [ "$rel" != "$cur" ]; then mark='  STALE: not the current release, restart it'; fi
      printf '%-22s %-9s %s%s\n' "$u" "${st:-unknown}" "$rel" "$mark"
    done ;;
  *) echo "usage: long-running.sh list|restart|status <release dir> [base dir]" >&2; exit 2 ;;
esac
