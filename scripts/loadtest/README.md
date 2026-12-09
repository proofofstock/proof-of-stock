# scripts/loadtest: how many agents one stp-web process can serve

A capacity run of `apps/stocks-web.mjs` on a local copy, under the service's own limits, against fakes of every
outside service. It never touches the host and never calls a third party.

**Results do not go in this repository**, nor in commits or pull requests: a run writes its numbers to `--out`,
outside the checkout, and the report about them stays local.

## The pieces

| File | What it does |
|---|---|
| `synthetic.mjs` | Made-up issuer lists (the shapes of `tests/fixtures/issuers`) and made-up readings in the recorder's format, 72 h at 15-minute steps. |
| `fake-upstreams.mjs` | One local port for the issuers' lists, the Base and Robinhood Chain nodes and KyberSwap, each answer delayed around a median per kind (log-normal). The chain and the aggregator are `apps/simulate/fake-world.mjs`, with quotes in proportion to the size, so every size gets the whole path (quote, sell-back, dry run) and not an early `no_fit_quote`. `GET /__stats` counts the calls per kind. |
| `app-under-test.mjs` | The site as the service builds it, with every outside call (and the global `fetch`) sent to the fakes. Writes RSS, RssAnon, heap, CPU and event-loop delay once a second to `--stats`. |
| `load.mjs` | An open-loop generator: a fixed rate per stage, latency timed from when each request was due. One connection per request, as nginx opens them (no upstream keepalive). Mixes `a` to `e` are listed at the top of the file. |

## The limits, as on the host

`deployment/systemd/stp-web.service` sets `CPUQuota=50%` and `MemoryMax=384M`. On Linux (or WSL2 with systemd), the
same cgroup limits apply to a transient scope:

```
systemd-run --user --scope -p CPUQuota=50% -p MemoryMax=384M -p MemorySwapMax=0 \
  node scripts/loadtest/app-under-test.mjs --port 3105 --fake http://127.0.0.1:4900 --dir /tmp/pos-lt --stats /tmp/pos-lt/app-stats.jsonl
```

Check the quota holds before trusting a run: a 4-second busy loop under it should show about 2 s of user time.
The fakes and the generator run outside the scope, so they take none of its CPU.

## The free minute

Not lifted. Each request carries `X-Real-IP` (trusted from loopback, as from nginx) from a pool of made-up addresses
sized so each stays under 45 of its 60 units a minute: the limiter runs as it would for that many separate agents. Any
429 in a result means the pool was too small, not that the site was slow.

## A run

```
node scripts/loadtest/fake-upstreams.mjs --port 4900 --rpc-ms 150 --kyber-ms 300 --issuer-ms 500 &
# the app under the limits above, then:
node scripts/loadtest/load.mjs --mix e --rates 10,20,40,80 --stage-s 30 --out /somewhere/outside/e.json \
  --stats /tmp/pos-lt/app-stats.jsonl --fake http://127.0.0.1:4900
```

Restart the app between mixes so one mix's memory does not carry into the next. `--sizes N` makes simulate draw from
N sizes instead of a new one each call, to see the quote cache at work; `--aggregator-per-s` on the app raises the
aggregator cap to see the process's own ceiling behind it.

## What this does not cover

- The B20 transfer checks and the list locks are off in the app under test: both need recorder files the fakes do not
  model. The list locks' verdict is computed once per registry read and cached, so a request costs the same.
- TLS and nginx are not in the path; on the host nginx terminates TLS on the same machine, outside the service's quota.
- The local CPU is not the host's; a result is per core of this machine.
