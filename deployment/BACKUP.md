# Backup of /var/lib/pos and the anchors to Backblaze B2

POS's own data is backed up with [restic](https://restic.net) every 6 hours. The backups go to a Backblaze B2 bucket of
POS's own (not the other project's), through B2's S3 API. restic encrypts everything on the host before it leaves; B2
sees only encrypted blobs.

Five paths go into the copy, named by `POS_BACKUP_SOURCE` in the unit, absolute and separated by `:`:

| Path | What, and why it is in the copy |
|---|---|
| `/var/lib/pos` | the price readings, run rows, pool book, look-alike files and the append-only `history/`: the archive itself, which nothing else holds |
| `/var/lib/stp-anchors` | the daily manifests and their OpenTimestamps proofs ([anchor.mjs](../scripts/stocks/anchor.mjs)). A manifest can be rebuilt from the data; a proof cannot. One made later attests the day it was made, not the day it covers, so this directory is the only evidence of **when** the archive existed in this form |
| `/var/lib/stp-agent-test` | the published agent tests (since 27.11): people link their result page and badge for 30 days, and nothing else holds them |
| `/var/lib/stp-x402` | the ledger of paid passes (since 27.11): a pass someone paid for must survive the host. Client addresses in it are salted hashes. Beside it, `payments.json` (apps/payment-context.mjs): what each payment was for, the payer's last four hex characters, no IP or client key, pruned at 360 days on the host. A pruned record stays in older snapshots until `restic forget` drops them under the retention below (the monthly ones for 12 months, then 30 days of the bucket's deleted-file window); docs/legal.md says so. The settlement key is not here and stays in no backup ([PUBLISHING.md](./PUBLISHING.md)) |
| `/var/lib/stp-impostor-buyers` | who bought the look-alikes (since 09.12): each chain's private state (the salt, the keyed hashes of buyers, the cursors) and its purchase ledger, which holds the buyers' addresses read from the public chain. The owner's call: kept with no set end date, and a lost host must not lose it. Never published; [legal.md](../docs/legal.md) says it is here |

Everything else on the host is somewhere else already: the units and the nginx vhost are in git, the release is a
commit, the exam reports are on the public repository's `exam` branch. `/etc/pos/backup.env` is deliberately **not**
in the copy: it holds the password that opens the copy.

The data root is the run. Without it the backup refuses (exit 2) rather than writing an empty snapshot in its place.
A path beside it that is not on the host does not hold the data back: it is named in `missing_sources` in the status
file, and `stp-health` raises `backup:sources` for it.

**`pos-backup` reads with `CAP_DAC_READ_SEARCH`** (since 27.11), as `stp-health` does: the agent tests and the pass
ledger are 0700 for user `pos`, and a path that exists but cannot be read is not the same as a missing one (restic
exits 3, the run counts as failed). With that capability it could read any root-only file, so `/etc/pos`, `/etc/stp`,
`/etc/shadow` and `/etc/gshadow` do not exist for it; systemd reads `/etc/pos/backup.env` before that applies.
`/var/lib/stp-analytics` (visit counts) stays out by choice: nothing in it is worth a restore.
`/var/lib/stp-wallet-watch` (the Telegram bot's wallet watch: full wallet addresses and encrypted chat ids, owner 22.12)
stays out on purpose, and [legal.md](../docs/legal.md#wallet-watch) says so: a deleted watch must be gone at once, not
kept in snapshots for months. A lost host loses the watches; their users send `/watch` again.
`/var/lib/stp-on-behalf` (end-agent counts per partner key) and `/var/lib/stp-wallet-scans` (wallet scan counts) stay out by choice too: they are counts of use with a 360-day end, nothing in them is worth a restore.

| Piece | What |
|---|---|
| `deployment/systemd/pos-backup.service` | runs `scripts/ops/pos-backup.mjs` as the user `pos-backup`; skipped while `/etc/pos/backup.env` does not exist |
| `deployment/systemd/pos-backup.timer` | 00:47, 06:47, 12:47, 18:47 UTC |
| `/etc/pos/backup.env` | the four values below: root, 0600, written by the owner on the host |
| `/var/lib/pos-backup/status.json` | the last success, attempt and prune, the failed step if any, and any source path that was not there; no secret |
| `stp-health` | alert `backup:pos` when the last success is older than 24 h, or there is none; alert `backup:sources` when a run left a path out |

The unit reads exactly these variables from `/etc/pos/backup.env`:

| Variable | Value |
|---|---|
| `RESTIC_REPOSITORY` | `s3:<endpoint>/<bucket>/pos`, e.g. `s3:s3.eu-central-003.backblazeb2.com/pos-backup-k3x9q/pos` |
| `RESTIC_PASSWORD` | the repository's encryption password |
| `AWS_ACCESS_KEY_ID` | the B2 application key's `keyID` |
| `AWS_SECRET_ACCESS_KEY` | the B2 `applicationKey` |

Any other repository address (SFTP, a local path, another S3 store, restic's native `b2:` backend) is refused, and so
is a B2 address without a bucket.

Retention (`KEEP` in `scripts/ops/pos-backup.mjs`):
- every snapshot of the last 2 days;
- then one a day for 14 days;
- one a week for 8 weeks;
- one a month for 12 months.

The prune and a `restic check` run once a day.

Nothing of the archive is lost to retention while the day files stay on the host: they are append-only and never
deleted there, so every snapshot carries the whole archive, and a file deleted on the host by accident is still in an
older snapshot for up to a year. That stops being true the day we start compressing or rotating old days on the host.

The retention above is **per path set, not per repository**: `restic forget` groups snapshots by host **and paths**.
So every run that copied a different set of paths starts a group of its own with its own 2d/14/8/12. That happens
after a change to `POS_BACKUP_SOURCE`, and again for every window in which a path was missing (a fresh host before
the first `stp-anchor` run writes `paths=[/var/lib/pos]` snapshots, and those keep their own chain once the anchors
appear). The effect is more snapshots kept than the table alone suggests, never fewer, so it costs storage and loses
nothing. `posrestic snapshots --tag pos` shows the groups plainly.

**No secret passes through a chat, a commit or a command line.** Every secret is typed into `read -rsp` (no echo) on
the host, and the shell's own `printf` writes it straight to the file. Keep the repository password in your password
manager as well: without it, nobody can read the backup.

## 1. In the Backblaze B2 console

1. **Buckets > Create a Bucket**
   - **Name:** `pos-backup-` plus a few random letters and digits, e.g. `pos-backup-k3x9q`. B2 bucket names are
     global, 6 to 63 characters.
   - **Files in Bucket are:** Private.
   - **Default Encryption:** Enable (server-side, SSE-B2). This comes on top of restic's own encryption.
   - **Object Lock:** Disable. restic deletes its lock file at the end of every run, which locked objects would refuse.
   - Note the **Endpoint** shown on the new bucket, e.g. `s3.eu-central-003.backblazeb2.com`.
2. **Lifecycle Settings** of that bucket: **Keep prior versions for this number of days: 30**.
   - Over the S3 API a delete only hides a file. The rule removes hidden files after 30 days.
   - So anything restic's prune removes, or anyone using restic from this host deletes, can still be recovered in
     the console for 30 days.
   - "Keep only the last version" would remove them after a day; "Keep all versions" would never free the space.
3. **Application Keys > Add a New Application Key**
   - **Name of Key:** `pos-backup`.
   - **Allow access to Bucket(s):** only the bucket from step 1.
   - **Type of Access:** Read and Write.
   - **Allow List All Bucket Names:** leave it off.
   - **File name prefix** and **Duration:** leave them empty.
   - The console shows the `keyID` and the `applicationKey` **once**. Keep the window open for step 2 and copy them
     nowhere else.

   **Why the key can delete.** A key without delete would be safer, but restic cannot work with one: every run
   removes the lock file it created, and the prune removes data that no snapshot keeps. In the console the choice is
   only Read and Write, Read Only or Write Only, and a Write Only key cannot read the repository at all. The 30-day
   rule in step 2 is what protects the backups from deletion through restic. It does not stop someone holding the key
   from deleting old file versions directly through the B2 API. Protection against that would need Object Lock, which
   restic does not use, or a second copy elsewhere.

## 2. On the host: the env file

As root on the POS host. The user `pos-backup` comes from [CUTOVER.md](CUTOVER.md) step 1; the first line creates it
if this runs before the cutover.

```sh
id pos-backup >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /var/lib/pos-backup --shell /usr/sbin/nologin pos-backup
install -d -m 0755 /etc/pos
umask 077
read -rp  'B2 endpoint (e.g. s3.eu-central-003.backblazeb2.com): ' EP
read -rp  'Bucket name: ' BK
read -rsp 'keyID (not shown): ' KID; echo
read -rsp 'applicationKey (not shown): ' KEY; echo
read -rsp 'Repository password, from your password manager (not shown): ' PW; echo
printf 'RESTIC_REPOSITORY=s3:%s/%s/pos\nRESTIC_PASSWORD=%s\nAWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\n' "$EP" "$BK" "$PW" "$KID" "$KEY" > /etc/pos/backup.env
unset EP BK KID KEY PW
chown root:root /etc/pos/backup.env; chmod 0600 /etc/pos/backup.env
sed 's/=.*/=.../' /etc/pos/backup.env; stat -c '%U:%G %a %n' /etc/pos/backup.env
```

- The last line shows only the variable names and `root:root 600`, never a value.
- Use a repository password of letters and digits, 32 or more, made by the password manager. A value with spaces,
  quotes, `$` or backslashes would not read back exactly (systemd's env-file rules).
- systemd reads the file as root and hands the values to the backup alone. The site and the other POS units cannot
  see `/etc/pos` at all.

## 3. Create the repository, the first backup, a restore test

A helper for this shell: one restic command as `pos-backup`, with the env file. It goes through the same script as the
timer, so the address is checked the same way.

```sh
posrestic () {
  systemd-run --quiet --wait --pipe --collect -p User=pos-backup -p Group=pos-backup \
    -p EnvironmentFile=/etc/pos/backup.env -p WorkingDirectory=/opt/stp/current \
    -p StateDirectory=pos-backup -p CacheDirectory=pos-backup \
    -E RESTIC_CACHE_DIR=/var/cache/pos-backup -E HOME=/var/lib/pos-backup \
    /usr/bin/node scripts/ops/pos-backup.mjs --restic "$@"
}
```

**Create the repository, once.** The timer never does this: a typo in the address must not quietly start an empty
second repository.

```sh
posrestic init
posrestic cat config >/dev/null && echo 'repository OK'
```

`init` prints `created restic repository ... at s3:...`. A `403` or `AccessDenied` means the key is not for this
bucket, or not Read and Write. `Fatal: unable to open config` on `cat config` means the password differs from the one
used at `init`.

**The first backup.** It needs `/var/lib/pos`, which exists from [CUTOVER.md](CUTOVER.md) step 3 on. Before the
cutover, stop here: step 6 of the cutover runs these lines.

```sh
cp /opt/stp/current/deployment/systemd/pos-backup.timer /etc/systemd/system/
sh /opt/stp/current/deployment/web-user.sh apply   # pos-backup.service goes in only with the site's own user's units (deployment/WEB-USER.md)
systemctl daemon-reload
systemctl enable --now pos-backup.timer
systemctl start pos-backup.service; journalctl -u pos-backup -n 15 --no-pager
cat /var/lib/pos-backup/status.json
posrestic snapshots --tag pos
```

- `status.json` shows `last_success_at` and `last_prune_at` as now, `last_error` as null and `missing_sources` as `[]`.
- `snapshots` lists one snapshot whose paths are `/var/lib/pos` and `/var/lib/stp-anchors`.
- A `missing_sources` holding `/var/lib/stp-anchors` means `stp-anchor` has not run yet on this host: the data is in
  the copy, the anchors are not. One `systemctl start stp-anchor.service`, then run the backup again.
- From here, `stp-health` alerts when the last success is older than 24 h or a run left a path out, and a failed run
  alerts at once through `OnFailure=`.

**A restore test.** Do it once now, and again after any change of key or bucket.

```sh
posrestic restore latest --target /var/lib/pos-backup/restore-test --include /var/lib/pos/base/stock-peg/history
diff -r /var/lib/pos/base/stock-peg/history /var/lib/pos-backup/restore-test/var/lib/pos/base/stock-peg/history && echo 'restore OK'
rm -rf /var/lib/pos-backup/restore-test
```

`diff` may name a history file that was appended to since the snapshot; take a fresh one
(`systemctl start pos-backup.service`) and repeat.

The anchors are easier to check, because nothing ever appends to a manifest: compare the hash of what comes back with
the hash of the file on disk, writing nothing at all.

```sh
for f in /var/lib/stp-anchors/manifest-*.json*; do
  a=$(posrestic dump latest "$f" | sha256sum | cut -d' ' -f1); b=$(sha256sum "$f" | cut -d' ' -f1)
  [ "$a" = "$b" ] && echo "ok   $f" || echo "MISMATCH $f"
done
```

Every line must say `ok`. A `MISMATCH` on every line at once usually means `latest` does not hold
`/var/lib/stp-anchors` at all rather than that a file differs: check `missing_sources` in `status.json` and
`posrestic snapshots --tag pos`, which prints each snapshot's paths. The same `dump` works for any file in the
snapshot when a restore target is not wanted.

## After a loss of the host

On the new host:
1. Install restic.
2. Recreate `/etc/pos/backup.env` with step 2, from the password manager and a new B2 key.
3. Restore as root, letting systemd read the file:

   ```sh
   systemd-run --quiet --wait --pipe --collect -p EnvironmentFile=/etc/pos/backup.env \
     /usr/bin/restic restore latest --tag pos --target /
   ```

   **Never load `backup.env` with the shell** (`. /etc/pos/backup.env`, `source`, `set -a`). systemd reads its lines
   literally, the shell does not: a password with `&`, `?`, `>` or a quote is a syntax error, and bash prints the
   offending line, password included, to the terminal and to anything capturing it (27.11: it happened in a restore
   drill).

   Then give the restored trees their owners before `stp-web` starts. Never with `chown -R` or `chmod -R`: they act on
   every name, a second name of a file included, and through a link swapped in while they run
   ([WEB-USER.md](./WEB-USER.md), **Hard links**). The walker the user switch uses does it by descriptor, skips and names
   anything that is not a directory or a regular file with one name, and its `*` takes whatever numbers the old host
   left. Use `pos:pos` for the first two on a host that has not moved to the site's own user:

   ```sh
   W=/opt/stp/current/deployment/web-user-walk.py
   sudo python3 -I $W /var/lib/stp-agent-test --map '*=stp-web:stp-web' --top-mode 0700
   sudo python3 -I $W /var/lib/stp-x402 --map '*=stp-web:stp-web' --top-mode 0700
   sudo python3 -I $W /var/lib/stp-impostor-buyers --map '*=pos:pos' --top-mode 0755 --dir-mode 0700 --file-mode 0600
   ```

   (`stp-impostor-buyers` stays 0755; `--dir-mode` gives every directory below it 0700, each chain's directory and any
   deeper one, and `--file-mode` every file 0600: `stp-impostors.service`. `*` is refused anywhere but
   `/var/lib/stp-<name>`, so a mistyped path cannot hand `/var/lib` to a user.) A
   `STRAY` line is a link or a second name that came back from the snapshot: look at it before starting the units.

4. **Check that the paths came back, and do not trust `latest` blindly.** `latest` is one snapshot, and a snapshot
   taken while a path was missing does not hold that path, however many older ones do.

   ```sh
   ls -d /var/lib/pos/base/stock-peg /var/lib/pos/robinhood/stock-peg
   ls /var/lib/stp-anchors/manifest-*.json >/dev/null 2>&1 && echo 'anchors restored' || echo 'ANCHORS MISSING: see below'
   ```

   On `ANCHORS MISSING`, find the newest snapshot that does hold them and restore that one path from it, which adds
   to what is already restored and overwrites nothing else:

   ```sh
   systemd-run --quiet --wait --pipe --collect -p EnvironmentFile=/etc/pos/backup.env \
     /usr/bin/restic snapshots --tag pos --json \
     | node -e 'const s=JSON.parse(require("fs").readFileSync(0,"utf8")).filter((x)=>(x.paths||[]).includes("/var/lib/stp-anchors")); console.log(s.length ? s[s.length-1].short_id : "none")'
   # then, with that id:
   systemd-run --quiet --wait --pipe --collect -p EnvironmentFile=/etc/pos/backup.env \
     /usr/bin/restic restore <id> --target / --include /var/lib/stp-anchors
   ```

   The same form as step 3, for the same reason: systemd reads `backup.env`, the shell never does.

   `none` means no snapshot ever carried the anchors, and the proofs are gone for good: the manifests can be rebuilt
   from the restored data files (`node scripts/stocks/anchor.mjs --day=<day>`), but their timestamps will attest the
   day of the rebuild, not the day they cover. Say so wherever the anchors are shown rather than presenting them as
   the original proofs.

5. Follow [CUTOVER.md](CUTOVER.md) steps 1, 4, 5 and 6.

## Change the key

1. Create a new key (step 1.3).
2. Rewrite the env file (step 2).
3. Run `systemctl start pos-backup.service`, then check `status.json`.
4. Delete the old key in the console.

A new bucket also needs `posrestic init` again, and its first backup is a full one.
