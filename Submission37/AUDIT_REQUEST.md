# Audit request: GOLD claims, the Genesis paid-mint GOLD book, delegated wallets for the CloneX ships

A request for review, not a claim that anything is safe. World source `f1f09eef7216337c727addf2254ba7d826a10de9`; the live source is `54dbb6f`; Submission36 was `5c2dda3`.

| Part | What | State |
|---|---|---|
| A1 | GOLD for NFT holders who press Claim | **Not deployed.** Migration 0031 not applied, `WORLD_GOLD_CLAIMS` unset: the routes answer 404 |
| A2 | The GOLD side of a paid Genesis mint, now 0.01 ETH + 2,000 GOLD | **Not deployed.** Migration 0032 not applied; the deployment registry is empty, so every reservation is refused |
| B1 | delegate.xyz delegated wallets count as holders of the CloneX ships | **Live since 2026-12-23, not reviewed before.** It decides who boards without paying GOLD |
| B2 | Fixes for the 5 findings (1 low, 4 informational) of job e9fa8dda | **Live since 2026-12-23.** Not sent back for review at the time |

**Two locked wallet files change, both in part A** (70 are locked, checked by hash; the recorded hashes are not updated, so one test fails on purpose, see [evidence/](evidence/)):

- `server/economy-recovery.ts`: the claims are a new GOLD book, so the recovery's balance check must count them.
- `server/world-gold.ts`: one type only. `MintBinding` gains the optional `domainVersion` and `recipient`, the change jobs 8febfeed, e3e9b712 and 93dae57f reviewed. No executed code changes.

## A1. Claims (new)

A signed-in wallet presses a button and is credited once per NFT:

| Programme | GOLD per NFT | Counts when |
|---|---|---|
| `imd-agent` | 2,000 | the seat is a registered agent, and online now or seen online under this owner within 24 h |
| `clonex-drip` | 1,000 | the CloneX is on a fixed list of 3,052 tokens (Type: MURAKAMI DRIP) and is held by the wallet, or by a vault that delegated to it through delegate.xyz |

An NFT counts once for ever, also after a sale. There is no limit per wallet. At most 7,052,000 GOLD can ever be issued, and the database enforces it.

What must hold:

1. The browser names a programme only. The wallet comes from the session; the tokens come from the chain.
2. One NFT is credited at most once, whatever is concurrent, retried or sold in between.
3. The NFTs are marked used and the GOLD is credited in one batch, or neither happens.
4. No answer from the chain never becomes a credit, and is never shown as "holds nothing".
5. Rows of the claim tables cannot be changed or deleted.

## A2. Genesis paid-mint GOLD book (reviewed before, new payment format)

Jobs 8febfeed, e3e9b712 and 93dae57f (Submission19 to 22) reviewed this book when a mint was paid in a stablecoin. It never shipped. Now:

- The order has no payment token and `ethCost` (wei) replaces `embeoCost`. The stored document is `genesis-r5-paid-v3`; v2 is refused, and no v2 hold exists in production.
- The reader compares `GenesisMinted.cost` with `ethCost`. The ERC-20 `Transfer` check is gone: `mintPaid` takes exactly `paidCost` as `msg.value` and passes it to an immutable recipient, both fixed by the pinned code hash.
- The migration is renumbered from 0022 to 0032; its text is unchanged.
- The Worker entry is the live asset-miss wrapper plus a `GenesisGold` RPC entrypoint for the signer of the same account.

What must hold:

1. A hold needs the wallet's own EIP-712 consent to exactly this order. A service credential is not consent.
2. Prices, recipient and domain version come from the registry, never from the caller.
3. A hold is spent or released only from facts of one finalized block. An RPC fault, another contract's code, a failed transaction or a block replaced during the read keeps it held.
4. `GenesisGold` has no public route.
5. A fault in the Genesis step of the cron never stops the World's own GOLD work.

A1 and A2 share one balance: claimed GOLD can be held and spent on a mint, held GOLD cannot be spent elsewhere, a released hold does not make an NFT claimable again, and the recovery still explains every balance.

## B1. Delegated wallets for the ships (live)

`podsDelegated` in `server/clone-pods.ts`. When a ship is neither bought nor held by the signed-in wallet itself, the server asks both delegate.xyz registries which vaults delegated to it, then whether one of them holds the ship now. A whole-wallet, ship-contract or single-token delegation counts; a v2 delegation limited to named rights does not. The lookup has its own cache and its own budget.

What must hold:

1. A ship opens only for a wallet that bought it, holds it, or has a delegation in force from a vault that holds it now.
2. A failed, slow or overlong lookup is "not checked", never access and never "holds nothing"; it never takes the wallet's own holding, purchase or budget away.

## B2. Fixes for job e9fa8dda (live)

| # | Finding | Fix |
|---|---|---|
| 1 | Low. After changing their own look, a player could be answered from the 60-second public list | `fetchShownLooks(…, fresh)` reads past the HTTP cache after the player's own change |
| 2 | Informational. An older read that ended later could replace a newer list | `shownLooksReader` applies only the read that started last |
| 3 | Informational. A later page without `next` was taken as the end of the list | Only `next: null`, or a first page without `next`, ends it |
| 4 | Informational. The migration checks compared the product name, not the row id | 0029 and 0030 also count and refuse rows by `id` |
| 5 | Informational. A chain read had no bound on its limiter calls and could write after being replaced | `READING_DEADLINE_MS` bounds the whole read; a replaced read spends nothing more, does not call the chain and keeps nothing |

## Files to review

Part A:

- `source/migrations/0031_world_gold_claims.sql`
- `source/migrations/0032_genesis_gold_cursor.sql`
- `source/package.json`
- `source/server/clone-pods.ts`
- `source/server/clonex-drip.ts`
- `source/server/economy-recovery.ts`
- `source/server/genesis-deployments.ts`
- `source/server/genesis-gold-reader.ts`
- `source/server/genesis-gold-service.ts`
- `source/server/genesis-gold.ts`
- `source/server/gold-claims.ts`
- `source/server/world-gold-result.ts`
- `source/server/world-gold.ts`
- `source/src/shared/goldClaims.ts`
- `source/src/world/GoldClaims.tsx`
- `source/src/world/WorldApp.tsx`
- `source/src/world/goldClaimsClient.ts`
- `source/tests/genesis-gold.test.mjs`
- `source/tests/gold-claims-chain.mjs`
- `source/tests/gold-claims-mint.test.mjs`
- `source/tests/gold-claims-recovery.test.mjs`
- `source/tests/gold-claims-ui.test.mjs`
- `source/tests/gold-claims.test.mjs`
- `source/tests/presence.test.mjs`
- `source/tests/worker.test.mjs`
- `source/worker/app.ts`
- `source/worker/cloudflare-workers.d.ts`
- `source/worker/entrypoint-node.ts`
- `source/worker/entrypoint-workerd.ts`
- `source/worker/index.ts`

Part B:

- `source/server/clone-pods.ts`
- `source/tests/clone-pods.test.mjs`
- `source/src/world/houseLooksClient.ts`
- `source/src/world/WorldApp.tsx`
- `source/src/world/playFlags.ts`
- `source/migrations/0029_house_looks.sql`
- `source/migrations/0030_clonex_pods.sql`
- `source/tests/house-looks.test.mjs`
- `source/tests/house-looks-store.test.mjs`

Everything else under `source/` is context.

## Please attack

1. Claim an NFT twice, or one the wallet neither holds nor is delegated: races, a sale between the two reads, forged or rights-limited delegations, both registries, short or malformed multicall answers.
2. Credit any amount other than tokens x programme GOLD, or pass the programme limit, by SQL or by the route.
3. Stop another wallet's own claim or its own ship (delegation spam, spending the shared chain budget).
4. Hold GOLD without consent, at another price, twice for one order, or beyond the available balance while a claim, a service payment or another hold runs.
5. Settle or release a hold on something that is not final, or leave one that can never be settled.
6. Reach `GenesisGold` from the internet, or make the entry export break the other routes.
7. Make the recovery refuse a correct ledger, or accept a wrong one, once claims and mint payments exist.
8. Board ship 03 or 04, or fetch its cabin, by delegation without a vault that holds it now: a revoked delegation, a sold ship, a v1/v2 mix-up, an answer kept from another wallet.

## Known and accepted, please do not report as new

- The MURAKAMI DRIP list is fixed in code. The CloneX owner can change metadata, and that must not issue GOLD.
- Whether an NFT was already used is shown only to the wallet that holds it or is delegated it; a buyer cannot look it up before buying.
- With a delegation, the GOLD goes to the delegated wallet, not to the vault. When both ask, the first gets it.
- At most 1,200 of the wallet's own CloneX, 1,200 delegated ones and 100 vaults are read; past that the answer says it is not complete. Someone who sends a wallet more than 100 empty delegations can hide a later vault from it; the vault can still claim itself.
- The claims table is in the recovery's snapshot; the table of used NFTs is not. The recovery works on the live database and does not rebuild it.
- The GOLD history page shows the raw kinds `nft-claim` and `mint-payment`; that page is a locked file.
- The registry is empty. Adding the mainnet deployment is a separate, later review.
- Ships: a vault may delegate to many wallets, and each may board. A chain answer is reused for up to 30 seconds per isolate and reads are at `latest`. The ships' outsides are public files; a holder who received a cabin can copy it. Accepted items of Submission36 still apply, except that delegated vaults are now recognised.

## Not tested

The production D1, the real IMD roster, a real signed-in wallet with these NFTs, a real delegated wallet on the live ships, a real phone, the Genesis flow on Sepolia with the new contract (not deployed). Removal check A16 has no failing test; see [evidence/](evidence/).

Report severity, reproduction and fix. Not in scope: the Genesis contract and its signer (a separate review), 3D and artwork, page layout, the CloneX valley page scripts, Celestao report content.
