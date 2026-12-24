# stp-web as its own user

stp-web faces the internet and holds the payment keys (the x402 settlement key and the facilitator key, by host-only
drop-ins). Until this change it ran as `pos`, like every collector. A process can read the credentials of another unit of
its own user in `/run/credentials`, and can signal or trace it, so a collector taken over could reach the site's keys
and the site could reach the collectors' (the credentials-reach analysis of 08.12, kept outside the repository). The
owner decided on 22.12 that stp-web runs as its own system user before any signer is installed on the host.

The user is `stp-web`, a system user with its own group `stp-web`, no home and no shell. It is in no other group and its
group has no other member. The script that moves a host to it is [`web-user.sh`](./web-user.sh); the tests that pin the
layout are [`web-user.test.mjs`](./web-user.test.mjs).

## Who writes and who reads what

| Path | Written by | Read by | After the change |
|---|---|---|---|
| `/var/lib/stp-analytics`, `stp-agent-test`, `stp-b20`, `stp-signals`, `stp-co-issuers`, `stp-code`, `stp-errors`, `stp-token-cards`, `stp-wallet-scans`, `stp-on-behalf` | stp-web (StateDirectory) | stp-health reads `stp-analytics/limits`, stp-impostors reads `stp-co-issuers`, pos-backup reads `stp-agent-test`, all through `CAP_DAC_READ_SEARCH` | `stp-web:stp-web`, 0700, files 0600 |
| `/var/lib/stp-x402` (host drop-in), `stp-key30-keys` (host drop-in) | stp-web | pos-backup reads `stp-x402` through its capability; the owner's `x402-ref.mjs` and `partner-key.mjs` | `stp-web:stp-web`; the owner runs those tools with `sudo -u stp-web` |
| `/var/lib/stp-partner-keys` | the owner (`partner-key.mjs issue`) | stp-web, read only (its sandbox keeps it read-only) | `stp-web:stp-web`; keys are issued with `sudo -u stp-web` |
| `/var/lib/stp-paid` (payment alert outbox) | stp-web appends, stp-paid-alert (pos) trims | stp-paid-alert | `stp-web:stp-paid`, 2770 (setgid), files 0660 |
| `/var/lib/stp-tg-bot-stats` (the bot's counts-only summary) | stp-tg-bot (pos) | stp-web | `pos:stp-web`, 2750 (setgid), files 0640 |
| `/var/lib/stp-impostor-digest` (the weekly digest's published issues) | the owner (`impostor-digest.mjs --publish`, then copied in) | stp-web, read only (its sandbox keeps it read-only) | `pos:pos`, 0755, files 0644: nothing in it is private |
| `/var/lib/pos`, `stp-anchors`, `stp-asn`, `stp-alerts/alive.json`, `/opt/stp` | the collectors, the anchor, the owner, stp-health, deploy | stp-web | unchanged: world-readable already |
| `/etc/pos/*.env`, `/etc/pos/*.key`, `/etc/credstore` | the owner | systemd, as root, before the sandbox | unchanged: root's, 0600; stp-web cannot read any of them |

**The digest folder is made by the owner, once, on the production host** (deploy does not make it, and stp-web never writes it):
`sudo install -d -o pos -g pos -m 0755 /var/lib/stp-impostor-digest`, before the first issue is published. Each issue is
then published as `pos` with `impostor-digest.mjs --publish YYYY-MM-DD --to /var/lib/stp-impostor-digest`, which
writes its files 0644. Until the folder exists, /impostors/digest is the empty archive.

The two shared directories are the narrowest grants we found:

- **The outbox.** stp-web appends a line per paid pass, and stp-paid-alert renames the file aside and writes back what
  it has not said yet, so both users must write it. The group `stp-paid` holds no user: `SupplementaryGroups=stp-paid`
  gives it to the processes of those two units only, never to the user `pos`, so no other `pos` unit gets it. Each file
  is made 0660 by whichever of the two makes it (`appendShared` in `scripts/stocks/paid-alert.mjs`), whatever its umask.
- **The bot's summary.** The bot writes it as `pos`; the site reads it through its own group, which the setgid
  directory gives the file. The summary is 0640 (`SUMMARY_MODE` in `scripts/stocks/tg-bot-usage.mjs`); the bot's salt and
  hashed chats stay 0600 in `/var/lib/stp-tg-bot`, which the site cannot see.

Neither is a `StateDirectory=` of the unit that writes it any more: at every start systemd gives a state directory back
to that unit's user and group, recursively, with its `StateDirectoryMode`, which would undo the shared group. They are
made by [`tmpfiles.d/stp-web-user.conf`](./tmpfiles.d/stp-web-user.conf), which also puts the mode back at every boot.
There is no ACL: the host has no `acl` package, and groups need none.

Each file in the outbox directory is opened without following a link and checked to be a plain file with one name
(`openPlain` in `paid-alert.mjs`). Both users can write the directory, so a stp-web taken over could otherwise plant
`outbox.jsonl` or its `.trim` as a link to a file of `pos` (the sent record, the heartbeat), and the alert would write
into it. A link, a second name or a directory there is refused, nothing is read or written through it, and the alert
run fails, which stp-alert@ reports. Every open is also non-blocking: a fifo planted there would otherwise hold the open,
and in stp-web that is the event loop, so the site would stop answering. It is refused at once instead.

Every open of the outbox also sets the file back to 0660 when this user owns it (a file of the other user cannot be
changed, and its owner does the same at its own next open). If the mode cannot be set on a file it made or owns, or
fails any other way, nothing is written: `appendPaid` says false and the site logs an `ALERT`, rather than a line in a
file the alert could not read. Every line is written whole: a short write goes on
from where it stopped, and one that writes nothing is an error. Neither the outbox directory nor the summary directory
is made by the code: one made by stp-web or the bot would be 0700 and its own, and the other unit could not read it.
They are made by tmpfiles; when one is missing the line is not written and the journal says so (`ALERT`).

**Hard links.** A file with a second name is one inode: a `pos` process could link a file only `pos` may read (the
bot's salt, a buyers file) into one of the directories `apply` changes, and a chown or chmod there would hand that file
to stp-web. `apply` refuses while any directory it changes holds a file with a second name, a symbolic link or any
other entry that is not a regular file or a directory, and names each: once before it stops anything, and again once
the writers are stopped. `plan` lists them too, `verify` fails on any, and `rollback` skips them and says so. The link
count is the second line, though: the boundary is the owner pair. The walker below gives an owner only to an entry
whose owner pair it was told to change, and sets a mode only where the owner is one it gave, so a file of root or of
any other user, however it came into a directory, is never changed.

**Nothing below `/var/lib` is changed by path.** `find -exec chmod`, `chown -R` and `chmod` check an entry and act on
its path later, and the kernel resolves that path again. A `pos` process still running (only the site, the bot and the
timers are stopped) could swap a directory on it for a link to `/etc` or `/usr/bin` in between, and root would change
what the link names. Every owner and mode under the directories is changed by
[`web-user-walk.py`](./web-user-walk.py) instead (python3, on the host and the CI runner):

- each directory it changes is opened from `/var/lib`, which only root can change;
- every entry below is opened from its directory's open descriptor (`openat`), without following a link, a file
  without blocking, and its own `fstat` decides: a directory on the same filesystem, or a regular file with one name,
  the inode the listing saw. Anything else is a stray: named, never changed;
- the change is `fchown`/`fchmod` on that descriptor, so it reaches that inode whatever happens to the names;
- a mode is set only where the owner is one the walk gave: a file of root or of anyone else is left and named.

`web-user-walk.test.mjs` swaps a directory for a link at the worst moments of the walk (after the listing, between the
lstat and the open, after the open) and checks that the file outside the tree is untouched.

The three units that read past file modes with `CAP_DAC_READ_SEARCH` (stp-health, stp-impostors, pos-backup) are not
stopped by stp-web's owner mode. On the host each unit's credentials are a tmpfs mounted at `/run/credentials/<unit>`
with shared propagation (checked 22.12). So:

- stp-impostors and pos-backup have no credential of their own and hide all of `/run/credentials`;
- stp-health hides `/run/credentials/stp-web.service` by name, because the alert token may become a credential of its
  own (ALERTS.md);
- all three set `MountFlags=private`. `InaccessiblePaths=` is applied once, when the unit starts. If stp-web was down
  then (a deploy, a boot), its credentials mount appears later, and without this it would propagate into the running
  reader uncovered. With it, no mount made after the start reaches them.

`verify` proves this on the host rather than reading the settings back. It runs a probe as `pos` with the capability
(`systemd-run`). Without any hiding, the probe must be able to open stp-web's credential files: that is the control
which shows the probe works. With each reader's settings it must open none: that is each reader's next run. A run of a
reader in flight is looked at inside its own mount namespace (`nsenter -t <MainPID> -m`, names only), and must see
none. The probe opens with `head -c 0` and reads nothing. Every probe, `runuser` and `nsenter` first prints `RAN`: one
that did not run at all (a sandbox that failed to start) is a failure, never taken for "hidden" or "cannot read".
stp-web counts as having credentials by any of `LoadCredential`, `LoadCredentialEncrypted`, `ImportCredential`,
`SetCredential`, `SetCredentialEncrypted`, or by a credentials directory that holds anything; then a missing or empty
directory is a failure, not a skip. (The `runuser` checks are file modes only, without the capability; they are not the
proof.)

The three readers are oneshots on timers, so each run starts with the units installed at that moment, and none is ever
restarted here (that would start a run, a backup included). A run already in flight keeps the namespace it began with,
and one can last an hour or two. So `apply` waits up to 120 s for any reader run before it stops anything, stops the
readers' timers with the rest, and waits again. A run still going after that stops `apply` (exit 3, nothing changed, the
site started again): run it again when that run ends.

## Order

1. Deploy the release that carries this change, as any release. Its code writes the two shared files group-readable
   and is harmless while stp-web still runs as `pos`.
2. Then, on the host, as root, from that release:

```sh
sudo sh /opt/stp/current/deployment/web-user.sh plan      # what it would change; changes nothing
# the change, then its own check: as a unit of its own, so a dropped SSH session cannot cut it short
sudo systemd-run --unit=web-user-apply --wait --collect -p Type=exec sh /opt/stp/current/deployment/web-user.sh apply
journalctl -u web-user-apply -o cat --no-pager            # what it said
sudo sh /opt/stp/current/deployment/web-user.sh verify    # the check alone, again at any time
```

**Run `apply` (and `rollback`) where a lost connection cannot stop it**: under `systemd-run` as above, or in `tmux`.
It stops the live site for its run. Run in a plain SSH session, a dropped connection sends it a hangup; the script then
still starts again what it stopped (its exit trap ignores errors and further signals, and no output it fails to write
can stop it), but the change is left part way, to finish with another `apply`.

**Never copy the six unit files of this change into `/etc/systemd/system` by hand.** stp-web would start as a user that
does not exist yet, and the bot and the payment alert would lose their directories. `apply` installs them, after the
user and the directories, and it is the only way they are installed. That covers a first install (CUTOVER.md step 4:
a unit the host does not have yet is kept as a marker, and nothing that was not running is started), and every later
change to one of them, which is installed by running `apply` again. The runbooks that used to copy them (CUTOVER,
ALERTS, BACKUP, STATS) call `apply` instead, and `web-user.test.mjs` fails on any runbook line that copies one.

`apply` does, in order, and each step again harmlessly on a second run:

1. makes the group `stp-paid` and the user `stp-web` when absent, and refuses if `stp-web` is in any other group;
2. refuses, before it changes anything, a file with a second name or anything that is not a regular file or a
   directory in a directory it changes (above, **Hard links**);
3. keeps the host's copies of the six unit files once, in `/var/backups/stp-web-user/before`. They are copied into a
   scratch directory made anew each time and renamed to `before` only when whole, so a copy cut short is never taken
   for the real one; `rollback` checks that all six (or their markers) are there before it changes anything. It refuses
   if the installed stp-web.service there does not run as `pos`, because then that is not the host as it was before.
   A copy left by an earlier apply that a rollback undid is stale (the host may have had newer units for `pos` since):
   whenever the installed stp-web.service runs as `pos` again, that copy is moved aside (`before.<time>.<pid>`, never
   deleted) and the host's units are kept anew;
4. waits for a reader's run in flight (above), then stops the payment alert's timer and waits up to 120 s for a run in
   flight, then stops the site's socket and service (stp-web's own stop waits up to 150 s for a paid pass being
   settled, its `TimeoutStopSec`), the bot and the readers' timers; then checks the readers and the strays again;
5. gives each directory in the first rows of the table to `stp-web:stp-web`, changing only directories and regular
   files with one name owned by `pos:pos` (the walker, above) and naming any other it finds. The exception is a directory that is a `StateDirectory=` of stp-web:
   at the unit's next start, systemd itself gives everything in it to stp-web, whoever owned it. That is systemd's rule,
   not this script's. Then it sets the two shared directories and their files;
6. installs `stp-web-user.conf` into `/etc/tmpfiles.d` and runs it, installs the six units
   (`stp-web`, `stp-paid-alert`, `stp-tg-bot`, `stp-health`, `stp-impostors`, `pos-backup`), keeps a copy of what it
   installed in `/var/backups/stp-web-user/applied`, and reloads systemd;
7. starts again what was running, whatever happened in between. If any step fails, a trap still starts them and says
   plainly that the host is part way: some directories may already be stp-web's while the old units run as `pos`. The
   way out from there is `apply` again (it resumes: every step is idempotent) or `rollback`. A Ctrl-C, a kill or a
   dropped SSH session counts as a failure like any other (`dash` runs no exit trap on a signal by itself, so the
   script turns each into an exit). One that comes before any change says so: nothing changed;
8. verifies: stp-web's unit and its process are `stp-web`, the unit is active, `/healthz` answers, the bot is active,
   every listed directory is the user's, the two shared ones have their owner, group and mode with plain files only,
   no second name or special file in any directory it changed, `stp-web` reads what it must and none of `/etc/pos`,
   `pos` cannot read stp-web's credentials, the probe above and each reader run in flight, one
   payment alert pass, and no permission error in the journals of the three units since the change.

The site is down for the seconds between stop and start, longer if a paid pass is being settled.

`plan` is meant to run as root. As another user it cannot look into the 0700 directories, so it prints `?` instead of
their counts and says so.

## Rollback

```sh
sudo sh /opt/stp/current/deployment/web-user.sh rollback
```

It stops the same units, gives every listed directory back to `pos:pos` (only directories and one-name regular files
owned by `stp-web`, `stp-paid` or the shared groups, through the walker), sets the two shared directories back to 0700 with their files 0600 and the setgid bit off, removes
its own tmpfiles line, puts back the unit files kept by the first `apply` (removing one the host did not have before),
reloads, starts, and verifies that stp-web runs as `pos` and answers. It deletes no data.

**Rollback puts back the units of before, so it undoes any later change to those six units.** It refuses to run if the
kept stp-web.service does not run as `pos`. If an installed unit differs from what `apply` installed (a later release
installed by a second `apply`, or an edit by hand), it shows the diff and refuses. `rollback --force` goes ahead anyway;
then install that later change again, for the old user. The user `stp-web` and the group `stp-paid` stay, owning nothing; to remove them, check
first that nothing is theirs (`find /var/lib -xdev \( -user stp-web -o -group stp-web -o -group stp-paid \)` prints
nothing), then `userdel stp-web` and `groupdel stp-paid`.

A code rollback past this change (deploying a release older than it) is not enough on its own: an older release writes
the outbox and the summary 0600, so the other unit would lose them. Run `web-user.sh rollback` first, then deploy the
older release.

## Owner tools that change user

- `partner-key.mjs` (issue, thaw, revoke; both key directories): `sudo -u stp-web node scripts/stocks/partner-key.mjs …`
- `x402-ref.mjs` (reads the payment ledger): `sudo -u stp-web node scripts/stocks/x402-ref.mjs <ref>`, or as root.
- `tg-bot-usage.mjs` reads the bot's own state and stays `sudo -u pos`.

## Not done

- **The other units' credentials are not hidden from stp-web by name.** Under its own user it cannot open them (0400,
  another owner), which is the boundary. Naming every timer unit's `/run/credentials/<unit>` in stp-web's
  `InaccessiblePaths=` would lay a mount in the site's long-lived namespace over directories that systemd mounts and
  unmounts every minute (stp-paid-alert), with mount propagation we have not measured; not cheap enough to call safe.
- **The reader units keep `CAP_DAC_READ_SEARCH`.** They read stp-web's directories through it (and the other project's
  token dataset). A read group in its place is the next step of the same analysis, a change of its own.
- **The Stamp signer** (deployment/STAMP-SIGNER.md) still says it is not installable. Once this is on the host, that
  runbook's prerequisite is met; changing it is a separate, reviewed step.
