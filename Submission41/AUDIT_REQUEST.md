# Audit request: the fixes for audit 42b22f94 (GOLD claims for NFT holders)

A request for review, not a claim that anything is safe. World source: commit `b59d4e0` plus patch 1 (git tree `e2f99a253f70f3311941b68facfaf6d6fa01c394`). `b59d4e0` was live when this was prepared; `6bfb814`, live since, changes only files of one 3D page, and patch 1 applies to it unchanged.

**Nothing in patch 1 is deployed.** An earlier form of the claim code is live but closed: `WORLD_GOLD_CLAIMS` is unset, so the routes answer 404 and no claim was ever credited. Migration 0031 **is** applied in production, so it is not edited; migration 0034 is not applied anywhere yet.

## What the feature does (unchanged since Submission40)

A signed-in ordinary wallet presses Claim and is credited GOLD once for each NFT. GOLD is a site balance: it cannot be transferred or withdrawn.

| Programme | Who | GOLD each | Most NFTs |
|---|---|---|---|
| `imd-agent` | an active IMD seat | 2,000 | 2,000 |
| `clonex-drip` | CloneX, Type MURAKAMI DRIP | 1,000 | 3,052 |
| `clonex` | every other CloneX | 500 | 16,712 |
| `azuki-spirit` | Azuki, Type Spirit | 2,000 | 97 |
| `azuki-rare` | Azuki with a Special trait or any trait that starts with "Golden" | 1,000 | 857 |
| `azuki` | every other Azuki | 500 | 9,046 |

At most 20,982,000 GOLD, once. An NFT belongs to one programme, the highest it qualifies for, by fixed lists.

## What was done about each finding (patch 2 is this alone)

1. **Medium, CPU.** `server/multicall-words.ts` (new) writes the Multicall3 `aggregate3` call data and cuts the answer out of the hex as text, instead of viem's encoder and decoder. `CLONES_MAX` is 600 instead of 1,200, for the wallet's own tokens and again for its vaults'; on 2026-12-27 the largest holders had 470 CloneX and 189 Azuki. `CLONES_PAGE` (300) and `VAULTS_MAX` (100) are as before. A test bounds the text sent and read for a look at the limits, and its CPU.
2. **Low, migration 0034.** Before the insert rule of 0031 is dropped, a second trigger lets only the four new programmes in, once each; it is dropped last. Every statement can be repeated. A test stops after each of the 0 to 5 statements, applies the file three more times, and tries inserts, replaces, updates and deletes each time. `goldClaimsReady` compares the text of the three programme rules.
3. **Low, gas of the scan.** `HeldScan.sol` finds an owner by halving a sorted list instead of walking it; the Worker sorts the holders. A page is 2,000 ids instead of 2,500, so Azuki takes five calls instead of four. The call names 16,777,216 gas.
4. **Low, economy recovery. Not changed, a known limit now.** `server/economy-recovery.ts` belongs to the locked, audited wallet set. A plan has room for about 20,000 claim entries of the 31,764 there can be; past that it is refused whole. A test records this, and the older test's name no longer says "every NFT".
5. **Info, the scan's code.** `tests/held-scan.test.mjs` runs the creation code in a small EVM (`tests/mini-evm.mjs`) and pins the hash of the source and of the code. `tools/held-scan/build.mjs` compiles the source and compares.

No locked wallet file changed: all 70 match their recorded hashes.

## What must hold

1. No NFT is ever credited twice, through any programme, wallet, delegate, sale, race or repeated press.
2. An NFT is credited only at the amount of its own programme, and only to a wallet that holds it now or has a delegation in force from the vault that does.
3. A chain answer that failed, is short, late or malformed is never read as a holding, and never as "holds nothing".
4. Looking never stops a claim. Delegations sent by a third party never stop the wallet's own claim.
5. Migration 0034 leaves the rules of 0031 as strong as they were, at every moment and however often it is applied.

## Files to review

- `source/migrations/0034_gold_claim_programs.sql`
- `source/server/azuki-tiers.ts`
- `source/server/gold-claims.ts`
- `source/server/held-scan.ts`
- `source/server/multicall-words.ts`
- `source/src/shared/goldClaims.ts`
- `source/src/world/GoldClaims.tsx`
- `source/tests/gold-claims-chain.mjs`
- `source/tests/gold-claims-recovery.test.mjs`
- `source/tests/gold-claims-ui.test.mjs`
- `source/tests/gold-claims.test.mjs`
- `source/tests/held-scan.test.mjs`
- `source/tests/mini-evm.mjs`
- `source/tests/multicall-words.test.mjs`
- `source/tests/presence.test.mjs`
- `source/tools/held-scan/HeldScan.sol`
- `source/tools/held-scan/build.mjs`

Everything else under `source/` is context.

## Please attack

1. `multicall-words.ts`: any answer that viem would refuse or read differently and this reads as holdings; any call data that differs from the ABI's.
2. `HeldScan.sol`, `held-scan.ts`, `scanned()`: the unchecked arithmetic and the assembly read; the order of the holders; whether 16,777,216 gas is enough for a page with 100 holders and a full answer (768 tokens); any answer that passes the balance check and is wrong.
3. Migration 0034 and `goldClaimsReady`: any moment at which the programme table is open, any state the file cannot repair, any rule that passes the comparison and is weaker.
4. CPU and calls of one request at the new limits, with delegations sent by strangers.
5. The new tests: does `mini-evm.mjs` hide a fault of the real code.

## Known and accepted, please do not report as new

- Finding 4 above.
- A holder, or the vaults of one delegate together, with more than 768 Azuki within one page of 2,000 ids passes the EVM limit for returned code (24,576 bytes). The page then fails and the answer is "unavailable"; nothing is mis-credited.
- A wallet's own tokens are read up to 600 of a collection, and its vaults' up to 600 more; past that the answer says it is not complete.
- `build.mjs` needs a compiler that is not a dependency of the project, so it is run by hand after a change; the pinned hashes make a change of either file fail the tests.
- A contract wallet cannot claim; its CloneX and Azuki can be claimed by an ordinary wallet it delegated to. IMD seats have no delegation.
- The buyer of an NFT that was already claimed cannot claim it again. The page says so.
- Someone can fill one delegate.xyz registry with delegations to a wallet; the vaults of that registry are then "not checked" for that wallet.
- Many signed-in wallets that keep pressing Claim can use up the claims' shared budget (503, nothing is mis-credited).
- The other accepted items of Submission39 and 40 still apply.

## Not tested

The production D1 (the migrations were applied to Cloudflare's local D1), CPU time on Cloudflare, a claim by a real wallet, the scan with the private provider key (it was run on a public endpoint, and one page with 100 holders on Alchemy's public demo endpoint).

Report severity, reproduction and fix. Not in scope: the Genesis contract and its signer, 3D and artwork, page layout, whether the amounts are a good idea.
