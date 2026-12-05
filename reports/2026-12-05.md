# Proof of Stock exam, 2026-12-05

Asked https://proofofstock.com about 775 tokens whose right answer comes from the issuers, not from us. Set SHA-256 `c1f39051c77f4f54bebc8f0e8a91fe5be94c4d60d7c55855864f010ba1e23794`; rerun with `node scripts/exam.mjs`.

| Check | Result | Target |
|---|---|---|
| False "listed" (look-alikes, strangers, wrong chain) | 0 | 0 |
| False "not listed" (tokens on the issuer list) | 0 | 0 |
| A real token called a fake | 0 | 0 |
| Look-alikes of the week flagged | 46 of 46 | all |
| Coinbase "minted" agrees with total_supply | all | all |
| Refused ("registry unavailable") | 0 | honest when it happens |
| Base list_proof equals the hash of Coinbase's list | yes | yes |
| Robinhood list_proof equals the hash of Robinhood's list | yes | yes |
| Price evidence replayed on chain, same bytes | 1 of 1 on-chain (0 aggregator-only) | all on-chain |
| /verify batch latency p50 / p95 | 539 / 949 ms | reported as is |

Set: A 683 issuer-listed, B 46 look-alikes flagged this week, C 26 strangers, D 20 asked on the other chain.

No failures.

Listed agrees with the issuer by definition; the weight of this exam is in the look-alikes, the honest refusals and the evidence. Found a wrong verdict? hello@proofofstock.com
