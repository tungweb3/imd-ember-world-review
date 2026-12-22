# Audit request: fixes for the four findings of job 6980dc85

A third review before launch, not a claim that anything is safe. World source `5c2dda3d2a9271eb9eb0f1002371f11fdb812816`.

Submission35 (`86c3434`) was judged on 2026-12-22 with **2 low and 2 informational** findings. All four were checked against the code and are true. This submission answers each of them and changes nothing else: the diff from `86c3434` to `5c2dda3` is 13 files. Please check that each fix closes its finding, and attack the new code.

**Not deployed.** Migrations 0029 and 0030 are still not applied to production (its newest is 0028), and `WORLD_HOUSE_LOOKS`, `WORLD_HOUSE_LOOKS_SALES`, `CLONEX_PODS` and `CLONEX_PODS_SALES` are unset, so the house-look and ship routes answer 404 today. **No locked wallet file changed** (70 files, checked by hash). `wrangler.jsonc` did not change.

## 1. The four fixes

| # | Finding of 6980dc85 | Fix | Code | Tests |
|---|---|---|---|---|
| 1 | Low. `holding()` compared and stamped with the clock the handler read at the start of the request, before its database reads. A request of the same wallet that started earlier and arrived later failed `now>=running.at` (or `now>=kept.at`), started a second chain read and spent both budgets again | `holding()` no longer takes the handler's time. It reads `deps.now` once, on entry, and uses that one reading for the kept-answer check, the in-flight check, the age of a lost read (`READING_MAX_AGE_MS`) and the stamps of the new read and of the kept answer. The handler's own reading is still what the session check uses | `server/clone-pods.ts` `holding` and its two calls | `tests/clone-pods.test.mjs` "Swarm 6980dc85 finding 1": eight requests of one wallet whose start times run backwards against their arrival share one read and one unit of each budget; requests that started before the kept answer use it; the answer still ages 30 s after its read began; a lost read is replaced by the age it has on arrival |
| 2 | Low. `fetchShownLooks` returned the pages it had when a later page failed, and the town replaced its whole list with that, so wallets of the missing pages were drawn with the original house | The read is all or nothing. It answers a `Map` only when every page was read to a `next` of null, and `null` when a page cannot be read, when the cursor cannot be followed, or at the 200-page limit. A page after the first that cannot be read is asked again after 400 ms and after 1,200 ms, then given up. Only a 404 on the first page (routes closed) is an empty list. The town replaces its list only with a whole one: `fetchShownLooks().then(read=>{if(read)setShownLooks(read);})` | `src/world/houseLooksClient.ts` `fetchShownLooks`, `SHOWN_PAGE_RETRY_MS`; `src/world/WorldApp.tsx` `reloadLooks` | `tests/house-looks.test.mjs` "Swarm 6980dc85 finding 2", and the finding-6 test of the earlier audit, updated |
| 3 | Informational. A `house-look-%` or `clonex-%` product row written before the migrations are applied passes no check, cannot be changed afterwards, and blocks the release action for good | Both migrations now count such rows first and fail if there is one: the count is inserted into a table whose only column is `CHECK(found=0)`, and the table is dropped again. On D1 the failed migration is rolled back whole and is not recorded (`evidence/`). The files were never applied to production, so changing them is not a change of applied history | `migrations/0029_house_looks.sql`, `migrations/0030_clonex_pods.sql`, the first three statements of each | `tests/house-looks-store.test.mjs` "Swarm 6980dc85 finding 3" |
| 4 | Informational. The comments said the body is never read past `BODY_LIMIT`; with no Content-Length the reader takes the limit plus the chunk that crossed it | The behaviour is unchanged and now stated as it is: in `server/json-body.ts` and at its two callers. A new test pins the bound for chunks of 1 to 65,536 bytes: what is taken is more than the limit and at most the limit plus one chunk, the stream is cancelled, and the limit itself is exact in bytes (2,048 read, 2,049 refused) | `server/json-body.ts`, comments in `server/house-looks.ts` and `server/commons.ts` | `tests/json-body.test.mjs` (new) |

## 2. Files to review

- `source/server/clone-pods.ts`
- `source/src/world/houseLooksClient.ts`
- `source/src/world/WorldApp.tsx`
- `source/migrations/0029_house_looks.sql`
- `source/migrations/0030_clonex_pods.sql`
- `source/server/json-body.ts`
- `source/server/house-looks.ts`
- `source/server/commons.ts`
- `source/tests/clone-pods.test.mjs`
- `source/tests/house-looks.test.mjs`
- `source/tests/house-looks-store.test.mjs`
- `source/tests/json-body.test.mjs`
- `source/tests/commons.test.mjs`

Everything else under `source/` is unchanged context of Submission35.

## 3. Please attack

1. In `holding`: still more than one chain read or budget unit for one wallet while its read is in flight or its answer is younger than 30 s, by any order of arrival; an answer kept longer than 30 s after its read began; a lost read that is never replaced, or a live one that is replaced; anything that now depends on `deps.now` being called twice in one request.
2. In `fetchShownLooks`: an answer that is a `Map` but not the whole list; a server answer that makes the client loop or ask more than 200 pages plus two repeats of a page; a way for one bad page to empty the town's list; a state in which the town never shows looks again after one failed read.
3. In the two migrations: a product row of either family that the count misses and the release rule then trips over; a way the check blocks a clean database; something the three new statements leave behind on D1.
4. In `readJsonBody`: more than the limit plus one chunk taken, anything of a refused body parsed or kept, or a body the tests call refused that is accepted.

## 4. Known and accepted, please do not report as new

Carried over from Submission35 and before: the ships' outsides are public files and the page decides after asking the server; a holder who received a cabin can copy it; a chain answer is reused for up to 30 seconds per isolate and reads are at `latest`; delegated and vault-held NFTs are not recognised; a paid unlock follows the wallet; when the chain cannot be read a holder without a GOLD unlock is refused (503); the wallet's own share is 20 reads a minute and reads are joined per isolate, not across isolates; the price of the seven products can only change by a new migration; `houselook` is not in `RELEASED_PLAY`.

New with these fixes:

- Finding 1. The two guards `now>=kept.at` and `now>=running.at` are kept on purpose instead of an absolute difference: if the isolate's own clock steps backwards, a request reads the chain again rather than trust an answer stamped in its future. That costs one read and one unit, inside the wallet's own share. The kept answer is stamped with the time its read began, not ended, so it is reused for less than 30 s, never more.
- Finding 2. The first page is not asked twice. A first read that fails leaves the town with the list it had; on a fresh page that is no list, so every house is drawn as the original until the next read. The town reads on load and after the player changes their own look, as before; there is no timer. In the worst case a read is 200 pages with two repeats each, against a public answer that is cached for 60 seconds.
- Finding 3. `LIKE` is ASCII case-insensitive, as it is in the triggers and the release rule of the same files. On a runner that does not roll a failed script back (node:sqlite in the tests), the empty check table stays; `CREATE TABLE IF NOT EXISTS` keeps the next attempt working and it is refused the same way.
- Finding 4. The reader keeps the rule of `server/auth.ts` `readJson` (a locked file, so the function is repeated, not exported from it): one rule for every write route. A BYOB reader of limit+1 bytes was considered and not used: the exposure is one runtime-sized chunk that is never parsed or kept, on a request that already passed the session check.

## 5. Not tested

A real holder's wallet, a real GOLD purchase of these products in production, a real phone. `Date.now` between two awaits of one request in production workerd (Node tests with an injected clock only). The two migrations on the remote database (local D1 only). The town's behaviour with more than 2,000 shown looks in production (unit tests with a mocked server only).

Report severity, reproduction and fix. Not in scope: 3D and rendering, artwork, page layout, the minimap, the CloneX valley page scripts, Celestao report content, Genesis.
