### Added
- **A watchdog on the other host, and a timer that stops firing is an alert** (owner, 09.12: shout in Telegram as soon
  as something breaks). Every alert ran on the production host, so a host that was down or frozen said nothing.
  - `watchdog-pos` on the second server asks the site from outside every 5 minutes: the home page and
    `/api/status/heartbeat` must answer 200 (two failed runs in a row: "site down"), and the time `stp-health` last
    finished a pass must be under 35 minutes old ("<host> silent N min", the host named on the second server). Once an hour while it lasts, RESOLVED once,
    recorded only once Telegram took it. One file of node built-ins (`scripts/watchdog/watchdog.mjs`).
  - `/api/status/heartbeat` serves that time and its age, nothing else; `stp-health` writes it as the last thing of a
    pass.
  - `stp-health` tells, at once, a `stp-*` or `pos-*` timer that is enabled but not active, or that last fired more than
    twice its own interval ago (`timer:<name>`), the interval read from systemd itself.
