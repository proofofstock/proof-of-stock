### Fixed
- **The old-anchors lock expects a check that still exists** (17.12). Since How it works came back, `#how` is a
  section again, not a stub. The lock's "#pay sent to a page that does not exist" mutation still waited for the old
  "#how is a stub" line, so CI's locks job went red even though the mutation was caught. It now expects the check
  that the moved pages exist under `docs/`.
- **Lock shards fit their 30 minutes again** (17.12). The locks had grown to about 160 minutes of work, so six shards
  of about 27 minutes were cut off at the limit. The weights are regenerated from the latest lock job logs, and CI
  (here and in the public copy) runs ten shards of about 16 minutes. A new check holds the plan: the largest shard, by
  the measured weights, must fit the limit with room for a lock taking 1.7 times as long on a busy host.
