# Proof of Stock exam, 2026-12-17

Asked https://proofofstock.com about 840 tokens whose right answer comes from the issuers, not from us. Set SHA-256 `22c340f049554d2ac00e6216d54c9df62e4fe9026b76bf0328596e36ddeed226`; rerun with `node scripts/exam.mjs`.

| Check | Result | Target |
|---|---|---|
| False "listed" (look-alikes, strangers, wrong chain) | 0 | 0 |
| False "not listed" (tokens on the issuer list) | 0 | 0 |
| A real token called a fake | 0 | 0 |
| Look-alikes of the week flagged | 49 of 49 | all |
| Coinbase "minted" agrees with total_supply | all | all |
| Refused ("registry unavailable", or a new listing held) | 0 | honest when it happens |
| Base list_proof equals the hash of Coinbase's list | yes | yes |
| Robinhood list_proof equals the hash of Robinhood's list | yes | yes |
| Price evidence replayed on chain, same bytes | 1 of 1 on-chain (0 aggregator-only) | all on-chain |
| /verify batch latency p50 / p95 | 178 / 763 ms | reported as is |

Set: A 745 issuer-listed, B 49 look-alikes flagged this week, C 26 strangers, D 20 asked on the other chain.

No failures.

Listed agrees with the issuer by definition; the weight of this exam is in the look-alikes, the honest refusals and the evidence. Found a wrong verdict? hello@proofofstock.com
