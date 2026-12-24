# Audit request: the fixes for the six findings of job 938cc3d8

A request for review, not a claim that anything is safe. World source `1f9ce517579203ef831705e2a9b7f6cb6bda8ef1`; the live source is `31852d6`; Submission38 was `0b6ddab`.

**None of these fixes is deployed.** The claims and the Genesis mint book are not deployed either: migrations 0031 and 0032 are not applied in production, `WORLD_GOLD_CLAIMS` is unset and the Genesis registry is empty. The ship lookup (findings 1 to 3) is live in its older form: a joint bound of 250,000 characters and no second round.

| # | Finding (all Low) | Fix |
|---|---|---|
| 1 | A 2,000,000-character delegation answer costs more CPU than a request has | One bound, `DELEGATIONS_ANSWER_MAX=250_000`, for everything that is decoded: the joint answer, or both single answers together. A longer one is not decoded and counts as "no usable answer". The finding proposed about 450,000; we measured 59 ms for the first lookup at that length, over `cpu_ms: 50`, so the bound is lower |
| 2 | An HTTP error or a timeout of the joint call skipped the second round | Every failure of the joint call leads to the second round. The joint call has 5 seconds of its own (`TOGETHER_MS`), so the second round fits the 13-second deadline |
| 3 | The healthy registry waited for the failing one | Once one registry has given a usable-length answer, the other has 1.5 seconds more (`OTHER_MS`), then the answer is marked `partial` |
| 4 | A BLOB claim id passed the rules of migration 0031 through `UNIQUE(reference)` | `id`, `claim_id` and `wallet` must be text (CHECK on `typeof`), and the insert trigger also refuses an existing `reference`. 0031 is edited in place: it was never applied in production |
| 5 | Lookups could use up the seat index budget that claims share | A claim spends `chain:gold-claims-write:home`, a lookup `chain:gold-claims:home`. The claim passes the same budget as the household's `lane`, so an answer a lookup left "refused" within 30 seconds is read again. A claim that could not check and names no usable seat answers 503, not "0 claimed" |
| 6 | The claims' delegation lookup had its own joint bound and no second round | Claims and ships now share one function, `delegationsTo`. With only one registry's answer the view says `complete:false` |

**Two locked wallet files differ from their recorded hashes** (70 are locked): `server/economy-recovery.ts` and `server/world-gold.ts`. Both were reviewed in Submission37 and 38 and are unchanged since. The hashes are not updated, so one test fails on purpose, see [evidence/](evidence/).

## What must hold

1. No SQL statement, whatever the type of its values, credits an NFT twice, changes a programme or removes an entry.
2. A ship opens, and a CloneX is claimed for a delegate, only when the wallet bought or holds it, or has a delegation in force from a vault that holds it now. Half an answer never adds anything that is not in it, and is never shown as "not held" or as complete.
3. Delegations a third party sends to a wallet never stop that wallet's own ships or claims, nor the vaults of the other registry.
4. Looking never stops another wallet's claim, nor the same wallet's.
5. A delegation lookup stays inside the CPU and the time one request has.

## Files to review

- `source/migrations/0031_world_gold_claims.sql`
- `source/server/clone-pods.ts`
- `source/server/gold-claims.ts`
- `source/tests/clone-pods.test.mjs`
- `source/tests/gold-claims-chain.mjs`
- `source/tests/gold-claims.test.mjs`
- `source/worker/app.ts`

Everything else under `source/` is context, unchanged since Submission38.

## Please attack

1. Each of the six fixes: is the finding closed, and did the fix open anything new?
2. Migration 0031: any statement or value type that still credits twice, removes an entry or changes a programme (type affinity, UPSERT, REPLACE through any UNIQUE or CHECK, recursive triggers on or off). This is the second round on this file; please look for a third form, not only the two reported.
3. `delegationsTo`: a late answer after its time is over, both registries slow, an answer of allowed length that does not decode, which answer is dropped when both together pass the bound, the CPU at the bound including the vaults' balances, a joint call and two single ones within one request.
4. The claim's `lane` in `worker/app.ts`: the two reads it may spend, whether it can be used to read the index more often than intended, whether a seat sold meanwhile can still be claimed.

## Known and accepted, please do not report as new

- Someone can fill one registry past 250,000 characters (about 550 v2 delegations). Then the vaults of that registry are "not checked" for that wallet; the other registry's vaults, the wallet's own holdings and GOLD purchases are not affected. A vault can delegate through the other registry, or to another wallet. Submission38 had raised this to about 4,400; finding 1 is why it is back.
- Many signed-in wallets on many networks that keep pressing Claim can still use up the claims' shared budgets (503, nothing is mis-credited).
- An IMD seat in a contract wallet has to be moved to an ordinary wallet to be claimed; there is no delegation for seats.
- A later migration that adds a programme must drop `world_gold_claim_programs_no_insert` and create it again.
- The recovery is an offline maintenance tool with no route and with the bounds listed in Submission38. It is unchanged.
- The other accepted items of Submission38 still apply.

## Not tested

The production D1, CPU time on Cloudflare, a real Safe session, a real wallet with hundreds of delegations.

The tests need private modules and do not run from this package alone (see [REDACTIONS.md](REDACTIONS.md)).

Report severity, reproduction and fix. Not in scope: the Genesis contract and its signer, 3D and artwork, page layout, the CloneX valley page scripts, Celestao report content.
