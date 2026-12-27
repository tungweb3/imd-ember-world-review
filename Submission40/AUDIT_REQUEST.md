# Audit request: more GOLD claims for NFT holders

A request for review, not a claim that anything is safe. World source: the live commit `3a3fa61` plus patch 1 (git tree `50badb2970cfc8dbecde6126e95e897b45be6edd`).

**Nothing in patch 1 is deployed.** The claim code of Submission39 with the fixes for audit cb007014 is live but closed: `WORLD_GOLD_CLAIMS` is unset, so the routes answer 404 and no claim was ever credited. Migration 0031 **is** applied in production, so it is not edited any more; the new rules are migration 0034.

## The change

A signed-in ordinary wallet presses Claim and is credited GOLD once for each NFT. GOLD is a site balance: it cannot be transferred or withdrawn.

| Programme | Who | GOLD each | Most NFTs |
|---|---|---|---|
| `imd-agent` (as before) | an active IMD seat | 2,000 | 2,000 |
| `clonex-drip` (as before) | CloneX, Type MURAKAMI DRIP | 1,000 | 3,052 |
| `clonex` | every other CloneX | 500 | 16,712 |
| `azuki-spirit` | Azuki, Type Spirit | 2,000 | 97 |
| `azuki-rare` | Azuki with a Special trait or any trait that starts with "Golden" | 1,000 | 857 |
| `azuki` | every other Azuki | 500 | 9,046 |

At most 20,982,000 GOLD, once. An NFT belongs to one programme, the highest it qualifies for. The lists are fixed in the source.

- **Migration 0034** drops the trigger that closes the programme table, adds four rows and creates the trigger again as it was.
- **`goldClaimsReady`** now also requires the programmes in the database to be exactly those in the code; otherwise the routes answer 503.
- **Azuki holdings.** Azuki's `tokenOfOwnerByIndex` walks the whole collection (over 16.7 million gas for one token), so it cannot be used. `server/held-scan.ts` sends the creation code of `tools/held-scan/HeldScan.sol` as the data of an `eth_call` without `to`: it reads `ownerOf` for 2,500 ids and returns the ones the given holders have. It is never deployed. Four pages, at the block the balances were read at; the number found for each holder must equal `balanceOf`, or the answer is "unavailable".
- **delegate.xyz** works for Azuki as it does for CloneX; the wallet's delegations are read once for a request.
- **The page** shows a card for each programme that concerns the wallet.

No locked wallet file changed: all 70 match their recorded hashes.

## What must hold

1. No NFT is ever credited twice, through any programme, wallet, delegate, sale, race or repeated press.
2. An NFT is credited only at the amount of its own programme, and only to a wallet that holds it now or has a delegation in force from the vault that does.
3. A chain answer that failed, is short, late or malformed is never read as a holding, and never as "holds nothing".
4. Looking never stops a claim. Delegations sent by a third party never stop the wallet's own claim.
5. Migration 0034 leaves the rules of 0031 as strong as they were.

## Files to review

- `source/migrations/0034_gold_claim_programs.sql`
- `source/server/azuki-tiers.ts`
- `source/server/gold-claims.ts`
- `source/server/held-scan.ts`
- `source/src/shared/goldClaims.ts`
- `source/src/world/GoldClaims.tsx`
- `source/tests/gold-claims-chain.mjs`
- `source/tests/gold-claims-ui.test.mjs`
- `source/tests/gold-claims.test.mjs`
- `source/tests/presence.test.mjs`
- `source/tools/held-scan/HeldScan.sol`

Everything else under `source/` is context.

## Please attack

1. `HeldScan.sol` and `held-scan.ts`: does the code match the published creation code (solc 0.8.38, optimizer 10,000 runs, evmVersion cancun, no metadata); any answer that passes `readHeldScan` and the balance check and is wrong; duplicate or zero holders; what differs between providers in an `eth_call` that creates a contract.
2. `collectionFound`, `tokensHeld` and `finder`: a token under the wrong programme or holder, both collections read in one request, an answer shared between programmes.
3. Migration 0034: any way it can be half applied, applied twice, or leave the table open. Any statement that then credits an NFT twice through two programmes that share a contract.
4. One look now reads two collections: the number of calls, time and CPU for one request (`cpu_ms` is 50) for a large holder with many vaults.
5. The limits: a programme's `max_tokens` against the fixed lists in `azuki-tiers.ts` and `clonex-drip.ts`.

Patch 2 (live, the ten fixes for cb007014) was not reviewed after it was written. Findings there are welcome too, but patch 1 comes first.

## Known and accepted, please do not report as new

- A holder, or the vaults of one delegate together, with more than 768 Azuki within one page of 2,500 ids passes the EVM limit for returned code (24,576 bytes). The page then fails and the answer is "unavailable"; nothing is mis-credited.
- A wallet, its vaults included, is read up to 1,200 tokens of a collection; past that the answer says it is not complete.
- A contract wallet cannot claim; its CloneX and Azuki can be claimed by an ordinary wallet it delegated to. IMD seats have no delegation.
- The buyer of an NFT that was already claimed cannot claim it again. The page says so.
- Someone can fill one delegate.xyz registry with delegations to a wallet; the vaults of that registry are then "not checked" for that wallet.
- Many signed-in wallets that keep pressing Claim can use up the claims' shared budget (503, nothing is mis-credited).
- The other accepted items of Submission39 still apply.

## Not tested

The production D1, CPU time on Cloudflare, a claim by a real wallet, the scan with the private provider key (it was run on two public endpoints and on Alchemy's public demo endpoint).

Report severity, reproduction and fix. Not in scope: the Genesis contract and its signer, 3D and artwork, page layout, whether the amounts are a good idea.
