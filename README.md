# Proof of Stock exam, 2026-12-29

Asked https://proofofstock.com about 891 tokens whose right answer comes from the issuers, not from us. Set SHA-256 `cbb1c88ccdbea09acd7951e8b2a24f5afaa623b8bea2150fd9927a11c623fe3f`; rerun with `node scripts/exam.mjs`.

| Check | Result | Target |
|---|---|---|
| False "listed" (look-alikes, strangers, wrong chain) | 0 | 0 |
| False "not listed" (tokens on the issuer list) | 0 | 0 |
| A real token called a fake | 0 | 0 |
| Look-alikes of the week flagged | 60 of 60 | all |
| Coinbase "minted" agrees with total_supply | all | all |
| Refused ("registry unavailable", or a new listing held) | 0 | honest when it happens |
| Base list_proof equals the hash of Coinbase's list | yes | yes |
| Robinhood list_proof equals the hash of Robinhood's list | yes | yes |
| Price evidence replayed on chain, same bytes | 1 of 1 on-chain (0 aggregator-only) | all on-chain |
| /verify batch latency p50 / p95 | 199 / 1029 ms | reported as is |

Set: A 785 issuer-listed, B 60 look-alikes flagged this week, C 26 strangers, D 20 asked on the other chain.

No failures.

Listed agrees with the issuer by definition; the weight of this exam is in the look-alikes, the honest refusals and the evidence. Found a wrong verdict? hello@proofofstock.com
