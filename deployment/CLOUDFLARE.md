# Cloudflare: what the site relies on at the edge

The zone's settings live in Cloudflare's dashboard, not in this repository. The kill switch is the exception: it is
code, in [`cloudflare/killswitch/`](cloudflare/killswitch/) and [KILLSWITCH.md](KILLSWITCH.md). This page says what the
site needs from the edge and how to check it from outside.

**No dashboard setting is needed.** Every response of ours sends its own `Cache-Control`, and the one route the edge
used to change, the badge, is now sent so that it cannot.

## The badge is private

The server sends `/badge.svg` with `Cache-Control: private, max-age=60` for every state with an answer (listed, look-alike,
not listed), and `no-store` when the registry is unavailable or the list behind the answer is stale
(`apps/stocks-web.mjs`, [http-api.md](../docs/reference/http-api.md#route-badge)). nginx passes that header on as it
is (`nginx/nginx-conf.test.mjs` checks no badge location sets, hides or ignores it), and so does the kill switch
Worker; the switch's own 503 is `no-store` (`cloudflare/killswitch/killswitch.test.mjs`).

**Why private.** A badge sits on other people's pages, so a token that is delisted or flagged must lose its green
badge within a minute. On 07.12 every badge reached browsers as `public, max-age=14400`: Cloudflare caches `.svg` by
its extension, and on what it caches the zone's **Browser Cache TTL** (4 hours) rewrites a shorter `max-age` from the
origin. No other header stops that rewrite (`CDN-Cache-Control` and `Cloudflare-CDN-Cache-Control` govern the edge
only), and a Cache Rule that should have kept the origin's time did not take effect (possibly because the kill switch
Worker sits in front). Cloudflare neither caches nor rewrites a `private` response, so the browser gets the server's minute, and
nothing depends on a dashboard setting that is not in this repository.

`private` costs nothing here: the badge answers from memory, so an edge cache saved the origin very little, and a
browser still keeps it for its minute.

**Check.** The canary checks it on every run (`scripts/canary.mjs`, "the badge keeps the cache time the server
sets"), for the known listed token and the known look-alike. By hand:

```sh
curl -sI 'https://proofofstock.com/badge.svg?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c' | grep -i cache-control
# want: private, max-age=60   (never public, never 14400)
```

Neither a Browser Cache TTL change nor a Cache Rule is needed. A Cache Rule already made for `/badge.svg` may stay if
its Edge TTL uses the origin's `Cache-Control` (then a private response is not cached); one that ignores the origin's
header and sets its own TTL would cache the badge again, and must go. The canary would show it: the badge would reach
browsers without `private`.
