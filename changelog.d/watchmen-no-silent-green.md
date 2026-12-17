### Fixed
- **Watchmen that cannot go silently green** (outside review of the browser canary). Each of these could have read as a
  pass while the site was broken:
  - The page checks measure only the page itself, once it has come up with what it is for. An error page, a blank
    page or the page before no longer passes. On a phone's width, the page is held to the device's width, because the
    browser widens its layout to fit a page that is too wide.
  - The Demo Agent's simulated buy passes only on the cards that show success: a quote inside the limit, the swap
    simulated, and no stop. "The simulated buy could not be made" now fails.
  - The terminal's typed lookup is read from its own answer, not from the whole page, where the passport before it
    still says Issuer-listed.
  - Only the refusal of Cloudflare's beacon script is known noise. A line that names Base's RPC or any other host is
    never noise.
  - The program canary asks for the page the way a browser does, accepting HTML. Cloudflare injects its beacon only
    into such a response, so the check had been blind to it.
  - The host canary counts every check a group owes: a group that answers with nothing, or with less, has failed.
  - The demo's CSP browser test, when its browser is skipped in CI, counts the checks that did run and fails on any of
    them, instead of printing 0/0.
- **The host canary runs as its own user** (`stp-canary`), not as `pos`, because Chrome runs there with
  `--no-sandbox`. It has no home, and its state directory is open to read so stp-health can read the state.
- **Alert text that a page or GitHub controls is made safe before Telegram**: plain ASCII, no markup, capped, and a
  host that is not ours or a named service has its dots written `(.)` so Telegram does not make it a link.
- **The test of the deploy gate's `POS_BROWSER_TEST=off` can go red.** Each browser suite must say that `off` is why it
  skipped. With a browser that will not start, each suite must fail, never skip, both with neither setting and in CI
  under `required`. Suites are found by any way of driving a browser, never fewer than the nine known.
- **The /impostors layout test's own-fonts check looks for each face.** It requires Onest and Martian Mono to be
  declared by the page and loaded. `document.fonts.check()` alone is true for a family that has no face at all.
