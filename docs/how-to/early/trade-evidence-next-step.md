# Design note: tying an answer to a wallet

**Not built.** This note is about a second step for [the trade evidence tool](trade-evidence.md). The first step ends
with "whose request this was is not proven". Here is how far that could be narrowed, and what would still be open.

## The idea

A signed verdict carries `requestNonce`: 32 bytes the caller chose, inside our signature. Today they are random. They
could instead be a sealed note, made before the request:

1. **The wallet signs a note.** An EIP-712 message under the domain `Proof of Stock wallet note`, version 1, with the
   chain's id, and exactly these fields:

   | field | what it is |
   |---|---|
   | `purpose` | a fixed sentence: "I am asking Proof of Stock about this token. This moves nothing and allows nothing." |
   | `token` | the token's address |
   | `wallet` | the signer's own address |
   | `salt` | 32 fresh random bytes |
   | `madeAt`, `expiresAt` | unix seconds, at most ten minutes apart |

2. **The caller seals it.**
   `requestNonce = keccak256(abi.encode(TAG, chainId, token, wallet, salt, madeAt, expiresAt, keccak256(signature)))`, with
   `TAG = keccak256("Proof of Stock wallet note 1")`. We sign the nonce without knowing what is in it, so no server
   change is needed.
3. **Later the caller shows the note and its signature.** The tool builds the nonce again, compares it with the signed
   one, checks the wallet's signature, and compares the wallet with the one that received the token on the chain.

**The expiry is checked against our answer:** the answer's `issuedAt` has to lie between `madeAt` and `expiresAt`. A note
signed once cannot be sealed into answers for ever after.

**What a match shows:** the wallet's key signed this note, for this token, before we answered. **What it does not show:**
who was at the keyboard, or that anyone read the answer. The top line of the report would become "The request carried a
note signed by this wallet. Who sent the request is not proven." It would not go away.

## Why the wallet has to sign

A note without a signature is only a claim, and a cheap one. Addresses are public, so anyone can seal anyone's.

Worse, it can be done **in advance and in bulk**: ask a thousand times, seal a different wallet each time, wait, and show
the one answer whose wallet happened to trade. Each note is genuine, was sealed before the trade, and proves nothing. A
signature stops this for wallets the asker does not hold. It does not stop somebody who holds many wallets.

A signature shown only later, not sealed inside the nonce, proves consent to the claim and not that it came first.

## How it can be attacked

| attack | what it does | what answers it |
|---|---|---|
| **Sealing many wallets beforehand** and showing the one that traded | a match with a wallet whose owner never asked | the wallet's signature, sealed inside. Nothing, when all the wallets are the asker's own |
| **Showing only the good ones.** Ask many times, keep the answers that suit | the refusals are never seen | nothing in one report. It needs a public count of all the answers a wallet asked for |
| **Using a note again after it was shown.** Anyone can send the same nonce with a new request | later answers look as if they were asked for that wallet | `expiresAt`: an answer issued after it does not count. Inside those minutes a shown note can still be copied, so it is shown only after it has expired |
| **One answer, several trades.** An answer lives up to five minutes | one check stands behind many buys | one answer counts for one buy, the latest answer before it. One report cannot see the other reports, so this needs a record too |
| **Guessing the wallet.** With no salt, or a short one, each known address can be tried against the public nonce | the answer gives away who asked | 32 random bytes, new each time |
| **A loose encoding.** Fields simply joined together can be cut in two ways | one hash, two readings | a fixed tag and fixed-width fields, with the chain and the token inside |
| **The wrong wallet.** The account that pays, the one that receives and the one that sends can be three | the note names one of them | only the receiving wallet counts, read from the chain, never from the note |
| **Our key or our host is taken** | answers with any nonce and any time | not this design's to solve: see [the threat model](../../explanation/threat-model.md#signed-verdicts) |

## What it costs the wallet

- **Showing a note ties the wallet to the request, for us as well.** Until then we see a nonce that means nothing to us.
  Afterwards whoever has a record of that request, and we may be one, can put the wallet beside whatever else the record
  holds, such as when and from where it came. It cannot be taken back.
- **When the same salt links two answers.** The same salt with the same wallet, token and times gives the same nonce, so
  the two answers are visibly one caller's before anything is shown. With another token or other times the nonces
  differ, but once one note is shown its salt can be tried on the rest, and those answers are linked too. One salt, one
  answer.
- The salt is never sent to us. It is not a key, and a key or a password never goes into a nonce.

## Rules it would have to keep

- A nonce with no note shown is "cannot tell". A random nonce and a sealed one look the same, so the tool never guesses.
- **A note that does not match is "cannot tell" as well, never a "no".** A wrong salt, a typing error or a field left out
  fails in the same way as somebody else's wallet. Anyone could otherwise "prove" that a wallet did not ask by showing a
  false salt.
- A signature that does not hold, or a note outside its own times, is "cannot tell" too, with the reason.
- The caller is told all of the section above before a note is shown, not after.
- **A smart account cannot sign as an ordinary one does.** Its contract is asked (ERC-1271), and the answer can change with
  its owners, so it has to be asked as of a block before our answer. That needs archive nodes of two operators, which the
  free ones mostly are not. An account that was not deployed yet at that block has no contract to ask. In both cases the
  result is "cannot tell", so for many smart accounts this step would add nothing.

## Before it is built

It needs a decision on whether wallets should be asked for a signature at all, and an outside review of the encoding and
of the words the wallet shows its owner.
