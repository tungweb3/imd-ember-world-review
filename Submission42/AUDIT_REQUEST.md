# Audit request: the fixes for audit 4c844e6c (GOLD claims for NFT holders)

A request for review, not a claim that anything is safe. World source: live commit `01479fb` plus patch 1 (git tree `f4b6408cbd4c25f7546767a9f3a99f2ada2b42bf`). Between `b59d4e0`, the base of Submission41, and `01479fb` no context file of this package changed.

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

1. **Low, migration 0034 stopped after its second statement.** The stand-in insert rule accepts a row only if all six columns equal one of the four rows the file inserts, and refuses a rowid that exists. The test that stops after each of the 0 to 5 statements tries a right name with each value wrong, and a REPLACE over two existing rowids.
2. **Low, rules compared by name.** `goldClaimsReady` hashes the full text of all ten rules of 0031 in name order and compares one pinned SHA-256 (`CLAIM_RULES_SHA256`). Carriage returns are removed first, because a Windows checkout of the migration has them and D1 keeps them. A test weakens each of the ten rules, and works the hash out from the migration.
3. **Low, empty delegations.** Every listed vault is asked its balance before `VAULTS_MAX` (100) counts it; one-token delegations are asked their owner before `CLONES_MAX` counts them. The limit on the registries' answer keeps the two lists under 800 in all.
4. **Low, one-token delegations outside the limit.** They now count towards `CLONES_MAX` (600) in both collections, and past it the answer says it is not complete. The CPU test has a stranger's 620 delegations in it, which makes the registries' answer about as long as it may be; its bounds on text and calls were raised to that request.
5. **Info, gas figures.** The comment has the measurements (at most about 15.6 of 16.8 million), and says when to measure again. `tests/held-scan.test.mjs` works out a ceiling from the largest costs. `build.mjs` names the right test. The scan's source and code did not change.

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

1. Migration 0034: any input the stand-in rule accepts that is not one of the four rows (types, NULL, rowid, OR REPLACE), at any of the stopping points.
2. `goldClaimsReady`: any weaker set of rules that passes the hash; any correct database, by `wrangler d1 migrations apply`, that it refuses.
3. `tokensHeld` and `tokensLent` in `server/gold-claims.ts`: any way a stranger can still hide a vault that holds NFTs without holding NFTs of the collection; any answer that is cut and says it is complete.
4. CPU, calls and text of one request at the limits, now that every listed vault is read.
5. Whether a test here passes for a wrong reason.

## Known and accepted, please do not report as new

- Economy recovery (finding 4 of 42b22f94): a plan has room for about 20,000 claim entries of the 31,764 there can be; past that it is refused whole. `server/economy-recovery.ts` belongs to the locked wallet set.
- More than 100 vaults that each hold some of one collection, or more than 600 tokens of it in them: the rest are not read, and the answer says it is not complete. A stranger can bring this about only with NFTs of their own, which the wallet could then claim for.
- A holder, or the vaults of one delegate together, with more than 768 Azuki within one page of 2,000 ids passes the EVM limit for returned code (24,576 bytes). The page then fails and the answer is "unavailable"; nothing is mis-credited.
- A wallet's own tokens are read up to 600 of a collection; past that the answer says it is not complete.
- No test here can see all the gas of a scan; it is measured by hand when the page, the limits or the source change.
- `build.mjs` needs a compiler that is not a dependency of the project, so it is run by hand after a change; the pinned hashes make a change of either file fail the tests.
- A contract wallet cannot claim; its CloneX and Azuki can be claimed by an ordinary wallet it delegated to. IMD seats have no delegation.
- The buyer of an NFT that was already claimed cannot claim it again. The page says so.
- Someone can fill one delegate.xyz registry with delegations to a wallet; the vaults of that registry are then "not checked" for that wallet.
- Many signed-in wallets that keep pressing Claim can use up the claims' shared budget (503, nothing is mis-credited).
- Whoever can write to the production database can break the rules in it; the comparison is there to notice, not to prevent.
- The other accepted items of Submission39 to 41 still apply.

## Not tested

The production D1 (the migrations were applied to Cloudflare's local D1), CPU time on Cloudflare, a claim by a real wallet, the scan with the private provider key (it was run on public endpoints).

Report severity, reproduction and fix. Not in scope: the Genesis contract and its signer, 3D and artwork, page layout, whether the amounts are a good idea.
