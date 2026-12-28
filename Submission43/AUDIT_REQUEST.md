# Audit request: fixes for audit d66773f1 (GOLD claims), and the wallet holdings list

A request for review, not a claim that anything is safe. World source: live commit `7133189` plus patch 1 (git tree `dd2d7719951a1936ca638b87e0752423366b3b82`).

# Part A: GOLD claims for NFT holders (not deployed)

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

## What was done about each finding of d66773f1 (patch 2 is this alone)

1. **Low, migration 0034 stopped after its second statement, then a row with rowid -1.** The four rows the file inserts now have fixed rowids 3 to 6, and the stand-in rule compares the rowid too.
2. **Low, every carriage return was removed before the rules were compared.** Only CR LF is read as LF now. A rule with a lone CR inside a name or an address no longer passes; a database made from a Windows checkout still does.
3. **Low, only the ten rules were compared.** `goldClaimsReady` now hashes the three claim tables, their three indexes and every trigger on them, in name order, and compares one pinned SHA-256 (`CLAIM_RULES_SHA256`, new value). An extra rule, a changed table, or a table name in another case answers "not ready" (503).
4. **Info, a CloneX that a vault delegated whole and also singly took two places.** Tokens are counted once.
5. **Info, claimed NFTs still take places among the 100 vaults and 600 tokens.** Behaviour kept; the comment says so. Listed under "Known and accepted".
6. **Info, a database stopped half-way through the earlier form of 0034 kept the old stand-in rule.** The stand-in rule has a new name, and both names are dropped at the end.
7. **Info, a test used 400 false delegations, under the limit of 600.** It uses 620 now, in both collections.

No locked wallet file changed: all 70 match their recorded hashes.

## What must hold

1. No NFT is ever credited twice, through any programme, wallet, delegate, sale, race or repeated press.
2. An NFT is credited only at the amount of its own programme, and only to a wallet that holds it now or has a delegation in force from the vault that does.
3. A chain answer that failed, is short, late or malformed is never read as a holding, and never as "holds nothing".
4. Looking never stops a claim. Delegations sent by a third party never stop the wallet's own claim.
5. Migration 0034 leaves the rules of 0031 as strong as they were, at every moment and however often it is applied.
6. With the tables, indexes or triggers of the claims in any state other than the one the migrations make, claims stay closed.

## Files to review (part A)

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

## Please attack (part A)

1. Migration 0034: any input the stand-in rule accepts that is not one of the four rows (types, NULL, rowid, OR REPLACE), at any stopping point, and from the half-applied earlier forms.
2. `goldClaimsReady`: any weaker database that passes the hash (other objects that change what an insert does: views, triggers on other tables, generated columns, `sqlite_sequence`, attached names); any correct database, by `wrangler d1 migrations apply`, that it refuses.
3. `tokensHeld` and `tokensLent` in `server/gold-claims.ts`: counting once, at the limits, in both collections; any answer that is cut and says it is complete.
4. CPU, calls and text of one request at the limits (`cpu_ms` is 50), with the larger comparison in `goldClaimsReady`.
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
- Finding 5 of d66773f1: NFTs that were already claimed still count towards the 100 vaults and 600 tokens that are read. The behaviour was kept; only the comment changed. Those vaults can claim for themselves.
- A database that stopped half-way through the Submission41 or Submission42 form of migration 0034 does not exist: 0034 was never applied anywhere.
- The other accepted items of Submission39 to 42 still apply.


# Part B: what a wallet holds, on the public wallet route (live)

`GET /api/wallet/<address>/assets` needs no session. `server/auth.ts` (locked, unchanged) routes it, `Ownership.assets()` in `server/ownership.ts` (unchanged) answers it. Until `7133189` the deployed Worker was built with an empty collection list, and this route made no request with the provider key at all (`tests/ownership.test.mjs`, "100 distinct addresses").

`worker/index.ts` now passes `WALLET_COLLECTIONS` (the IMD seat contract, CloneX, Azuki; `src/world/collections.ts`) to `createWorker`. So an anonymous request for any address can now cause keyed reads of the provider's NFT index (`getNFTsForOwner`, up to 5 pages of 100), under the code that was already there for it: the `chain:assets` key of `CHAIN_LIMITER` (20 a minute for each Cloudflare location, refused when the binding is missing), a 5-minute cache for each address, 60 seconds before a failed read is asked again, `Cache-Control: public, max-age=300`. Pictures are only `https://nft-cdn.alchemy.com` URLs, checked on the server and again in the page; the CSP did not change.

The page (`src/world/MyNfts.tsx`, `src/world/myNfts.ts`) shows the answer in blocks, one for each collection, in the wallet drawer under the locked wallet panel. A connected wallet can pick one of its NFTs as its picture: this is one `localStorage` entry in that browser, sent nowhere, and it gives no right to anything. Nothing here signs, pays, or credits GOLD, and no claim or holder check reads this route.

## Files to review (part B)

- `source/src/world/MyNfts.tsx`
- `source/src/world/collections.ts`
- `source/src/world/myNfts.ts`
- `source/tests/my-nfts.test.mjs`
- `source/worker/index.ts`

Context for it: `source/server/ownership.ts`, `source/server/auth.ts`, `source/worker/app.ts`, `source/tests/ownership.test.mjs`, `source/tests/wallet-harness.mjs`, and the six added lines of `source/src/world/WorldApp.tsx` in patch 3.

## Please attack (part B)

1. Cost and denial: can anonymous requests use more keyed reads than the `chain:assets` budget, or use that budget up so that something that matters (sign-in, a holder check, a claim) is refused? Which other callers share the budget?
2. The cache for each address: growth without bound, or one caller's failure hiding another's answer.
3. Anything in the answer or the page that lets provider data (names, image URLs, token ids) reach the DOM as markup, or load from another host.
4. The stored picture: any value of the `localStorage` entry that makes the page load a URL outside `nft-cdn.alchemy.com`, or show a picture for a wallet other than the one it was chosen for.
5. Whether the provider key, or anything derived from it, can appear in an answer or an error of this route.

## Known and accepted (part B)

- The list is public by design: anyone can ask what any address holds, as on a block explorer.
- NFTs held through a delegate.xyz vault are not listed here.
- The picture is not checked on a server and is shown only to the browser that chose it.
- The provider's index can be late or wrong; the list is for display only.

## Not tested

The production D1 (the migrations were applied to Cloudflare's local D1), CPU time on Cloudflare, a claim by a real wallet, the scan with the private provider key (it was run on public endpoints). Part B: a wallet that really holds NFTs of these collections on the live site, and the provider's real answer (the tests and the browser check used made-up answers; the live route was asked once for an address that holds none and answered with the three collections and no items).

Report severity, reproduction and fix. Not in scope: the Genesis contract and its signer, 3D and artwork, page layout, whether the amounts are a good idea.
