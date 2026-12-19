# PosGuard drills on Base Sepolia (testnet)

> **TESTNET ONLY.** These drills run against the PosGuard deployed on Base Sepolia (chain 84532) with stand-in tokens. Nothing here is on a mainnet, and nothing here is a product. See [the guard registry](guard-registry.md#posguard-on-base-sepolia-testnet).

Spec A asks for four drills before any mainnet step. Each step below is a transaction (linked) or a set of reads made at one block (linked), so anyone can check it. The page is written from `evm/guard/deployments/base-sepolia-drills.json` by `node evm/guard/ops/drill.mjs page`.

## A stolen halter key

A halter key can halt everything, and nothing more. The guardian revokes it at once; the halt it sent cannot be lifted by anyone and runs out at its own end (at most 6 h). Getting the role back takes the 48 h delay.

Script: `node evm/guard/ops/drill.mjs plan stolen-halter`

Not run yet.

## A stolen beater key

Everything a beater key can do: beat, which keeps the guard looking fresh and so could hide a dead recorder until the guardian revokes it. Everything it cannot: halt, lift a halt, grant or revoke a role, touch identity.

Script: `node evm/guard/ops/drill.mjs plan stolen-beater`

Not run yet.

## A dead recorder

The beats stop. Within 30 min every token reads STALE: the vault refuses deposits, and a holder still redeems. Exits are never gated by a missing beat.

Script: `node evm/guard/ops/drill.mjs plan dead-recorder`

Not run yet.

## A halt lost to a reorg is sent again before the next beat

The recorder intends a halt that is not on chain at the safe head. The beat job refuses to beat (and alerts) until a halter sends it again; then the beats resume. A guard never reads fresh while a halt it should hold is missing.

Script: `node evm/guard/ops/drill.mjs plan reorg-resend`

Not run yet.

