# Re-check before you sign

An answer from us is true when it is made. Between that answer and your signature the issuer can take the token off its
list, or the token's proxy can be upgraded to new code. So every verdict says how long it holds and which code it was
about:

| Field | What it is |
|---|---|
| `valid_until` | An ISO time. Do not sign on the answer after it: ask again. The earliest of five minutes after the answer, the moment the issuer list it used stops being fresh (15 minutes after it was read; an hour for a co-issuer's own list) and the moment the code reading stops being fresh (15 minutes). |
| `checked_block` | The block `code_fingerprint` holds at: read there (`basis: "read"`), or carried there because no proxy upgrade event was seen since its slots were read at `slots_read_block` (`basis: "no_upgrade_event"`, below). `null` with no fingerprint. |
| `code_fingerprint` | For a token on an issuer's list: what we read at one block (below). `null` for a token on no list, or when we have no fresh reading. |
| `code_fingerprint_status` | `read`: there is a fresh fingerprint. `unavailable`: there is none for this token (on no list, or the node did not answer). `off`: this server reads no code. |

`code_fingerprint` holds:

| Field | What it is |
|---|---|
| `code_keccak` | keccak256 of the runtime code at the token's address. |
| `proxy` | `null` for a contract that cannot delegate (no `DELEGATECALL` in its code). Otherwise the slot that names its target: `eip1967` ([EIP-1967](https://eips.ethereum.org/EIPS/eip-1967) implementation slot), `eip1967_beacon` (EIP-1967 beacon slot; the target is the beacon's `implementation()`), `eip1822` ([EIP-1822](https://eips.ethereum.org/EIPS/eip-1822) `PROXIABLE` slot) or `oz_legacy` (the slot of OpenZeppelin's proxies before EIP-1967). `unknown`: the code can delegate, but through no slot we follow. |
| `slot` | The storage slot we read the target from, or `null`. |
| `beacon` | For `eip1967_beacon`, the beacon's address; otherwise `null`. |
| `implementation`, `implementation_code_keccak` | The code the proxy runs, and keccak256 of that code. `null` with no proxy or an `unknown` one. |
| `digest` | keccak256 of four 32-byte words: `code_keccak`, `implementation`, `implementation_code_keccak`, `beacon` (zeros where `null`), for a receipt. |
| `basis`, `slots_read_block`, `slots_read_at` | `read` when the slots were read at `block`; `no_upgrade_event` when the fingerprint was carried there. `slots_read_block` and `slots_read_at` say when the slots were really read: never more than six and a half hours ago. |

They are on `/verify` (one address, a batch, and the [receipt](keep-a-receipt.md), inside its hash), `/api/passport`,
the MCP tools `verify_stock_tokens` and `get_stock_passport`, `simulate_buy`'s `verdict`, and `check_before_buy`, whose
`valid_until` is also cut to the quote's own life. A batch carries the earliest `valid_until` of its results at the top.

## No fingerprint

With `code_fingerprint: null` the answer is **not bound to the token's code**: a change to the contract since our check
would not show in it. Nothing else in the answer changes (a missing fingerprint never turns a verdict into a refusal),
but before you sign, either read `eth_getCode` for the token (and its proxy slots) on your own node and decide on that,
or ask again right before signing. `check_before_buy` says the same in `code_fingerprint_note`.

With `proxy: "unknown"` the fingerprint covers the proxy's own code only, not the code it runs: an upgrade behind it
would not show. `check_before_buy` names that too in `code_fingerprint_note`. Ask again right before signing.

## The one call before you sign

Send one JSON-RPC batch to **your own** node, at the block you will sign on (or `latest`):

```bash
TOKEN=0x…            # the token you are buying
SLOT=0x…             # code_fingerprint.slot (leave call 2 out when it is null)
BEACON=0x…           # code_fingerprint.beacon (leave call 3 out when it is null)
IMPL=0x…             # code_fingerprint.implementation (leave call 4 out when it is null)
curl -s "$RPC" -H 'content-type: application/json' -d '[
  {"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":["'$TOKEN'","latest"]},
  {"jsonrpc":"2.0","id":2,"method":"eth_getStorageAt","params":["'$TOKEN'","'$SLOT'","latest"]},
  {"jsonrpc":"2.0","id":3,"method":"eth_call","params":[{"to":"'$BEACON'","data":"0x5c60da1b"},"latest"]},
  {"jsonrpc":"2.0","id":4,"method":"eth_getCode","params":["'$IMPL'","latest"]}
]'
```

Then compare:

1. keccak256 of answer 1 equals `code_fingerprint.code_keccak`.
2. The last 20 bytes of answer 2 equal `code_fingerprint.beacon` for a beacon proxy, otherwise
   `code_fingerprint.implementation`.
3. For a beacon proxy, the last 20 bytes of answer 3 (its `implementation()`) equal `code_fingerprint.implementation`.
4. keccak256 of answer 4 equals `code_fingerprint.implementation_code_keccak`.

Any difference means the contract is not the one we checked: do not sign, ask again. keccak256 here is Ethereum's
(Keccak-256), not SHA3-256.

In Node, with [`@noble/hashes`](https://github.com/paulmillr/noble-hashes):

```js
import { keccak_256 } from '@noble/hashes/sha3.js'
const hex = (s) => Uint8Array.from(Buffer.from(String(s).slice(2), 'hex'))
const k = (code) => '0x' + Buffer.from(keccak_256(hex(code))).toString('hex')
const addr = (word) => '0x' + String(word).slice(-40).toLowerCase()

/**
 * true while the answer still holds. `askedAt` is performance.now() from just before you sent the request. Two clocks,
 * and either may end it: the answer's own life counted from your request (so a slow clock on your side cannot stretch it;
 * a /verify answer may come from a shared cache, up to 60 s old, a check_before_buy answer never does), and the wall
 * clock (which keeps going while the computer sleeps). A time that does not parse ends it, and so does an askedAt that is
 * not from performance.now(). A computer that slept and has a slow clock is not caught: ask again after a wake.
 */
export function inTime (verdict, askedAt) {
  const until = Date.parse(verdict.valid_until)
  const life = until - Date.parse(verdict.generated_at ?? verdict.checked_at)
  const waited = typeof askedAt === 'number' ? performance.now() - askedAt : NaN
  return waited >= 0 && waited < life && Date.now() < until
}

/**
 * true when the chain now runs the code a verdict was about. `verdict` is a /verify answer or a check_before_buy answer.
 * It throws when your node fails or is silent for 10 seconds: not a yes either, so do not sign.
 */
export async function stillTheSame (rpc, token, verdict, askedAt) {
  const fp = verdict.code_fingerprint
  if (!fp || !inTime(verdict, askedAt)) return false // not bound to the code, or too old: ask again
  if (fp.proxy === 'unknown') return false // the code it runs is not covered: ask again right before signing
  const calls = { code: ['eth_getCode', [token, 'latest']] }
  if (fp.slot) calls.slot = ['eth_getStorageAt', [token, fp.slot, 'latest']]
  if (fp.beacon) calls.beacon = ['eth_call', [{ to: fp.beacon, data: '0x5c60da1b' }, 'latest']]
  if (fp.implementation) calls.impl = ['eth_getCode', [fp.implementation, 'latest']]
  const ids = Object.keys(calls)
  const res = await (await fetch(rpc, { method: 'POST', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ids.map((id) => ({ jsonrpc: '2.0', id, method: calls[id][0], params: calls[id][1] }))) })).json()
  const r = Object.fromEntries(res.map((x) => [x.id, x.result]))
  if (k(r.code) !== fp.code_keccak) return false
  if (!fp.slot) return inTime(verdict, askedAt)
  if (addr(r.slot) !== (fp.beacon ?? fp.implementation)) return false
  if (fp.beacon && addr(r.beacon) !== fp.implementation) return false
  return k(r.impl) === fp.implementation_code_keccak && inTime(verdict, askedAt) // your node may have been slow
}
```

## What it does not cover

- **Four slots are followed: EIP-1967 (implementation and beacon), EIP-1822 and OpenZeppelin's legacy slot.** A proxy
  that keeps its target anywhere else (a diamond, a custom slot) is `proxy: "unknown"`, and its fingerprint covers the
  proxy's own code only; an upgrade behind it is not seen by this check.
- **Code hashes are read once per chain and address.** Since EIP-6780 (on Base and on Arbitrum chains such as
  Robinhood Chain), code at an address that has code does not change; what an upgrade changes, a slot or a beacon's
  answer, is watched every refresh (every five minutes). For an EIP-1967 proxy (`eip1967`, `eip1967_beacon`) that is
  through the proxy upgrade events (EIP-1967's `Upgraded`, `BeaconUpgraded` and `AdminChanged`, on the token and on
  its beacon), and its slots are read again at one block when one is emitted; a proxy of any other kind is read again
  every refresh, because its standard emits none of these events (EIP-1822's setter emits `CodeUpdated`). Every slot is
  read again at least every six hours whatever the events say. An EIP-1967 proxy that writes its slot without the event
  (OpenZeppelin's contracts always emit it; a hand-written proxy need not) can go unseen here for up to those six
  hours, with `checked_block` moving on and `basis: "no_upgrade_event"`: the block is the last one we know the reading
  holds at, through the events, and `slots_read_block` the one it was read at. Your own read is what decides: ours only
  names what we checked.
- **A fingerprint is not a verdict.** It never changes `listed`, `impostor` or a decision; a token's code being the
  same says nothing about whether the issuer still lists it. That is what `valid_until` is for.
