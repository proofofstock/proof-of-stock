### Added
- **An alert when the rate limit refuses a partner, runs a partner close to its limit, or refuses the free minute at a
  steady rate** (owner, 09.12). Until now a partner refused with a 429 was seen by nobody until it complained.
  - The site counts refusals at the limiter, per partner key (by its id and the owner's name for it, never the key),
    for the free minute as a whole (with the distinct callers refused each UTC day, hashed with a salt drawn for that
    day and kept in memory only) and per paid pass, and writes the counts every minute to a small file on the host.
    Memory is bounded: 26 hourly buckets, 200 partners and 500 passes an hour, 100 000 distinct callers a day.
  - `stp-health` tells, through the usual alert path: `limit:partner:<name>-<id>` for any refusal of a partner key in
    the last hour, `limit:partner-near:<name>-<id>` for a key at 80% of its units a minute in 5 or more minutes of an
    hour, `limit:free` past 1000 free-minute refusals an hour, and `limit:state` when the counts stop being written.
    Each text gives the name, the count, the hour and the step to take; none carries an address or a key.
  - The daily message gains a line per partner key (calls, peak units a minute, refusals) and one for the free minute
    (refusals, distinct callers refused) for the day before.
  - `GET /api/status/limits`: refusals this UTC hour as totals per class (partner, free, pass), with no partner named.
