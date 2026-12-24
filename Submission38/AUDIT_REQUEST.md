# Audit request: the fixes for the six findings of job 664aa0be

A request for review, not a claim that anything is safe. World source `0b6ddab58697467dc5816da4c0e6052839fe6d74`; the live source is `3b8414a`; Submission37 was `f1f09ee`.

**None of these fixes is deployed.** The claims and the Genesis mint book are not deployed either: migrations 0031 and 0032 are not applied in production, `WORLD_GOLD_CLAIMS` is unset and the Genesis registry is empty. The ship lookup of finding 4 is live in its old form.

| # | Finding | Fix |
|---|---|---|
| 1 | Medium. A contract wallet could claim GOLD it can never spend | GET and POST answer 403 `EOA_REQUIRED` for anything but an EOA/ECDSA session, before any chain read; the batch guard asks the same of the stored session. The panel tells a contract wallet what to do instead |
| 2 | Low. `INSERT OR REPLACE` passed the rules of migration 0031 | The insert triggers refuse a token, or an entry id, that exists; the programme table refuses every insert after its seed rows; `goldClaimsReady` requires that trigger. Also `world_gold_claims` is now `WITHOUT ROWID`: a REPLACE naming another entry's rowid would have removed that entry |
| 3 | Low. The recovery compared every page in one statement | The pages are compared by separate statements of at most 40 pages, first in the same batch. A page that differs inserts a receipt with `accepted=0`, which the CHECK of `economy_recoveries` refuses, so the batch rolls back. The row counts stay in the receipt's own statement |
| 4 | Low. Delegations sent to a wallet could keep its delegated ships "not checked" | Answers up to 2,000,000 characters are read (was 250,000). When both registries together have no usable answer, each is asked once by itself; what one lists still counts, and the answer is marked `partial`: a ship not found in it is "not checked", never "not held". The claims keep their own 250,000 bound |
| 5 | Low. Lookups could use up the budget claims share | POST has its own shared key `chain:gold-claims-write`; one GET costs one shared unit, not two |
| 6 | Informational. Removal check A16 | The guard stays; the proposed test is added |

**Two locked wallet files differ from their recorded hashes** (70 are locked): `server/economy-recovery.ts` (changed again here) and `server/world-gold.ts` (one type, reviewed in Submission37, unchanged since). The hashes are not updated, so one test fails on purpose, see [evidence/](evidence/).

## What must hold

1. No contract-wallet session marks an NFT used, whatever changes between the first read and the batch.
2. No SQL statement credits an NFT twice, changes a programme or removes an entry.
3. A recovery is applied only when every snapshotted table is exactly as planned: page by page, every page in some statement, before the batch writes anything. A difference leaves nothing behind.
4. Each statement stays inside D1's bounds: 100 parameters, 100,000 bytes, expression depth 100.
5. A ship opens only for a wallet that bought it, holds it, or has a delegation in force from a vault that holds it now. Half an answer never opens a ship that is not in it, and is never shown as "not held".
6. Looking never stops another wallet's claim.

## Files to review

- `source/migrations/0031_world_gold_claims.sql`
- `source/server/clone-pods.ts`
- `source/server/economy-recovery.ts`
- `source/server/gold-claims.ts`
- `source/src/world/GoldClaims.tsx`
- `source/tests/clone-pods.test.mjs`
- `source/tests/genesis-gold.test.mjs`
- `source/tests/gold-claims-recovery.test.mjs`
- `source/tests/gold-claims-ui.test.mjs`
- `source/tests/gold-claims.test.mjs`

Everything else under `source/` is context.

## Please attack

1. Each of the six fixes: is the finding closed, and did the fix open anything new?
2. The recovery: a change the page statements miss, a statement that passes when it should not (NULL, empty pages, ordering, the receipt table being part of the snapshot), a limit of D1 that a real ledger reaches.
3. `podsDelegated`: the second round of calls, `partial` kept for 30 seconds, one registry failing while the other answers, a replaced read, the cost of a 2,000,000-character answer.
4. The claims: the EOA rule against a session that changes type, REPLACE and UPSERT forms not covered, the new budget.

## Known and accepted, please do not report as new

- The recovery is an offline maintenance tool with no route. It refuses any ledger with an activated mining policy (`MINING_RECOVERY_REVIEW_REQUIRED`), by design, whatever its size. Its other bounds are unchanged: 4 MB for both snapshots together, 512 KB a value, 5,000 events, 64 statements. A ledger past them is refused, not misread.
- Someone can still fill one registry past 2,000,000 characters (about 4,400 v2 delegations). Then only vaults of the other registry are recognised; the wallet's own holdings and GOLD purchases are not affected.
- Many signed-in wallets on many networks that keep pressing Claim can still use up the claims' shared budget (503, nothing is mis-credited).
- An IMD seat in a contract wallet has to be moved to an ordinary wallet to be claimed; there is no delegation for seats.
- A later migration that adds a programme must drop `world_gold_claim_programs_no_insert` and create it again.
- The accepted items of Submission37 still apply, except that a contract wallet can no longer claim.

## Not tested

The production D1, a real Safe session, a real wallet with 560 delegations, the notice for contract wallets in a real browser.

Report severity, reproduction and fix. Not in scope: the Genesis contract and its signer, 3D and artwork, page layout, the CloneX valley page scripts, Celestao report content.
