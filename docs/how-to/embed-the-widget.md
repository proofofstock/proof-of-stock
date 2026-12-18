# Embed the widget

Use this when your product shows tokenized stocks (a wallet, a screener, a tracker, a token page) and you want your
readers to see, beside the token, whether it is the issuer's own contract. One script tag puts a small card there:
the verdict, the issuer, the time of the check, the full contract address, and for a ticker how many look-alikes
copied it lately. It is free, needs no key, sets no cookie and builds no profile of your readers.

See it live, with the snippet to copy: [proofofstock.com/widget](https://proofofstock.com/widget).

## The snippet

By ticker, with the look-alike count:

```html
<script src="https://proofofstock.com/widget@1.js"
        integrity="sha384-LXi17ymla09JQZXEII+gSZZ6qAJB7+xD33f6GTi4OFRG1zFu81VeZrs4ORHCgRTy"
        crossorigin="anonymous" referrerpolicy="no-referrer" async></script>
<div data-pos-widget data-chain="base" data-ticker="NVDAc"></div>
```

By contract address, the verdict on that exact contract:

```html
<div data-pos-widget data-chain="base" data-address="0xb20000000000000000000078ee7ce2fe4908108c"></div>
```

The script goes on the page once; each `<div data-pos-widget>` gets its own card.

| Attribute | Required | Values |
|---|---|---|
| `data-chain` | no, `base` by default | `base` or `robinhood` |
| `data-address` | one of the two | the token's contract address, `0x` + 40 hex |
| `data-ticker` | one of the two | a symbol on an issuer's list: `NVDAc` is Coinbase's NVIDIA on Base, while `NVDA` there is Dinari's, whose symbol it is exactly |
| `data-theme` | no, `auto` by default | `auto` (the reader's own setting), `dark` or `light` |

The card fills the width of its container, from 280 px up, and sets its own height. A page that adds cards after it
loaded (a single-page app) asks for them with `document.dispatchEvent(new Event('pos-widget:scan'))`.

## What the card says

| The card says | Colour | When |
|---|---|---|
| `Issuer-listed` · `NVDAc · Coinbase · Base` | green ✓ | the exact contract is on the issuer's own list, read in the last 15 minutes (Dinari's list on Base, read in full once a day: within the day, and checked for a change within the hour) |
| `Imitates NVDAc` | red ✕ | a look-alike: not on the list, and it copies a listed token's symbol or name |
| `Not in the Coinbase registry` | grey • | not on the list (not necessarily fake: another issuer's token is not on it either) |
| `Issuer list not fresh` | amber ? | the list was not read lately: no verdict until it is, never a green from old data |
| `Registry unavailable` | amber ? | the check could not be made just now, or the listing is new and on hold |

Under the verdict: the full checksummed contract address with a copy button (never a shortened one: two different
contracts can share their first and last characters), and the time of the check in UTC. By ticker, the card adds how many
look-alikes of that token were first seen in the last 14 days, with a link to them on proofofstock.com. It never shows a
price, a look-alike's own symbol, its deployer or anyone who bought it. The headline links to the token's passport,
where the verdict comes with its evidence.

Listed says whose contract it is, not that its price is fair or that it is safe to buy.

## Privacy

- The script reads only its own `data-*` attributes. It puts one iframe of ours in each card, at
  `https://proofofstock.com/widget/frame`, with the chain, the address or ticker, and the theme in its URL. Nothing else.
- The frame is asked for with no referrer, so we never learn your page's URL. Add `referrerpolicy="no-referrer"` to the
  script tag, as above, and the script's own request carries none either.
- No cookie is set or read, nothing is stored in the reader's browser, and nothing is loaded from anyone but us. We are
  told nothing about your reader: no wallet, no account, no page.
- What we keep: like any web server, ours sees the IP address each card is asked from. Its access log keeps each
  request's IP address, time and path, never the query (so never which token), for three days, as for every page of
  the site. The error log is the exception: when a request fails at the server itself (a timeout, a dropped
  connection, a restart) or is refused for too many requests or connections at once, nginx writes that request's whole
  line there, query included (so which token), with the reader's IP address, the host it was sent to and, when the
  browser sent one, the Referer (the page it came from), kept the same three days. The frame is asked for with no Referer; the script tag
  sends none only with `referrerpolicy="no-referrer"`. The address is also held in memory for the minute of
  the card's limit. No analytics row is written for a card. Nothing else is kept.
- The frame is sandboxed (scripts and links in a new tab only; never your page's origin, never top navigation): your
  page's CSS and scripts cannot reach the card, and the card cannot reach your page.

## Content-Security-Policy

Under a strict CSP, allow our origin to run the script and to be framed:

```
script-src https://proofofstock.com;
frame-src https://proofofstock.com;
```

No `connect-src`, `style-src` or `img-src` is needed: the script fetches nothing itself and sets its styles through the
CSSOM, and the card is drawn inside the frame. A page that already lists `child-src` instead of `frame-src` adds our
origin there.

## Versions and SRI

- `https://proofofstock.com/widget@1.js` is version 1, and its bytes are frozen: the hash above is pinned in our test
  suite, so no change to the script can ship under that address. A change is a new version at a new address. Pin it
  with `integrity` if your policy asks for SRI.
- `https://proofofstock.com/widget.js` is always the current version. Use it without `integrity`.

Both are the same file today, sent with `Access-Control-Allow-Origin: *` so a browser can check the hash. A version 2
will be a new address, and `widget@1.js` keeps serving version 1's exact bytes.

## What to know

- The card answers for the **address or ticker in its attributes**. Put the token your page is about.
- A card on screen asks again every 5 minutes while the reader can see it, so a page left open overnight never keeps an
  old verdict. An amber card that can clear (a list not fresh, a check not made, a hold) asks every minute, and so does
  nothing else: an ambiguous ticker asks every 5 minutes, a card past the limit waits 5 minutes, then 10, then 20 (and
  stays at 20 until an answer comes), and a wrong embed never asks again. Every wait is spread at random by up to a
  fifth either way, so a page of cards does not ask in the same second. Its answer is kept a minute at most, and only in the reader's
  browser; an amber answer is never kept.
- Each client address may load 240 cards a minute; that is outside the API's own limit, so the widget never spends your
  readers' or your server's free minute. Past it the card is amber and says "Too many checks just now". Readers behind
  one network address (an office, a proxy of yours) share that minute: a page that shows more than a few dozen cards at
  once should write to us for a key. Drawing your own cards from [`GET /api/widget`](../reference/http-api.md#route-widget)
  on your server spends the same minute (one per client address, both routes together), so keep each answer there for
  its minute (`private, max-age=60`) and serve your readers from that.
- To draw your own card instead, the same verdict is JSON at
  [`GET /api/widget`](../reference/http-api.md#route-widget). For an image with no script at all, see
  [Embed a badge](embed-a-badge.md).

Reference: [`GET /api/widget` and `/widget/frame`](../reference/http-api.md#route-widget).
