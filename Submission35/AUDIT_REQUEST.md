# Audit request: fixes for the six findings of job a4b6e34a

A second review before launch, not a claim that anything is safe. World source `86c3434a3d25f51175a15e4935a2d36fc89a2db5`.

Submission34 (`b859ce3`: CloneX ship pass by NFT or GOLD, and GOLD house looks) was judged on 2026-12-22 with **1 medium and 5 low** findings. This submission answers each of them. Please check that each fix closes its finding, and attack the new code.

**Not deployed.** Migrations 0029 and 0030 are not applied to production (its newest is 0028), and `WORLD_HOUSE_LOOKS`, `WORLD_HOUSE_LOOKS_SALES`, `CLONEX_PODS` and `CLONEX_PODS_SALES` are unset, so the house-look and ship routes answer 404 today. **No locked wallet file changed** (70 files, checked by a test and by this build).

One part touches code that is already live: finding 5 named the same body reader in `server/commons.ts` (town projects and blessings, live since December, no GOLD). It is fixed the same way and goes live with this release.

## 1. The six fixes

| # | Finding of a4b6e34a | Fix | Code | Tests |
|---|---|---|---|---|
| 1 | Medium. Looks were sold from the server switch alone while the committed page build cannot show or apply them | The delivery provider for looks is registered only when `WORLD_HOUSE_LOOKS` and the new `WORLD_HOUSE_LOOKS_SALES` are `enabled` **and** `RELEASED_PLAY` of the same commit contains `houselook`. The Worker and the page are built and deployed together from one commit, so a release whose page cannot draw a look cannot sell one: quote and pay answer `SERVICE_DELIVERY_UNAVAILABLE`, `onSale` is false and the panel's button says the sale is not open yet. `RELEASED_PLAY` has no `houselook` at this commit, so nothing is for sale whatever the settings | `worker/app.ts` `houseLookSales` | `house-looks-store` "finding 1" |
| 2 | Low. One shared chain budget, no per-wallet share, concurrent reads not joined | (a) One read in flight per wallet per isolate. Requests that arrive meanwhile wait for it and spend nothing. The read is handed to the starting request's `waitUntil` and settles with its answer or its error, never rejects. A waiter bounds its wait on its own timer (`READING_WAIT_MS`, 12 s) and then answers "not checked"; a read older than `READING_MAX_AGE_MS` (15 s) is presumed lost and replaced. This follows `server/gateway.ts`, live since October. (b) Each read first spends the wallet's own share, `AUTH_LIMITER` under `chain:clonex-pods:<wallet>` (20 a minute), then one unit of the shared `chain:clonex-pods`. A wallet past its share takes nothing from the shared budget. A failed read is still never kept | `server/clone-pods.ts` `holding` | `clone-pods`, four tests "finding 2" |
| 3 | Low. The catalogue price was compared only for `onSale`; the administrator command could publish the seven products at any price, or before the release action | The rule is now in the database. `BEFORE INSERT` triggers on `world_gold_products` abort every row for `house-look-%` and `clonex-%` unless the release action exists, the product is in the catalogue, the kind is `service`, `embeo` is null and the price is the catalogue price (6,000; 600 and 6,000). Each release trigger is split: the baseline check stays `BEFORE INSERT`, the rows are written `AFTER INSERT`, so the rule sees the action. The administrator command can still publish a later version at the same price, to close or reopen a sale. No payment file changed | `migrations/0029`, `migrations/0030` | "finding 3" in both store test files; `evidence/` has a run on a local D1 |
| 4 | Low. The ship unlock was sold while the cabin bucket was unbound | The ship delivery provider is registered only when `CLONEX_PODS`, `CLONEX_PODS_SALES` and the `CLONEX_CABINS` binding are all present. The private bucket now exists and the binding is in `wrangler.jsonc` | `worker/app.ts` `clonePodSales`, `wrangler.jsonc` | `clone-pods` "finding 4" |
| 5 | Low. `PUT /api/world/house-looks/mine` read the whole body, before the session check, and counted UTF-16 units | One bounded reader with the rule of `server/auth.ts` `readJson` (that file is locked, so the function is repeated, not exported from it): a Content-Length over the limit is refused unread, the stream is cancelled at the first chunk past 2,048 bytes, bytes are counted, UTF-8 is strict. Both routes read the body only after `readSession` has returned a session | `server/json-body.ts`, `server/house-looks.ts`, `server/commons.ts` | `house-looks-store` "finding 5"; `commons`, last test |
| 6 | Low. The public look list stopped at the 2,000 newest choices | The list is paged by wallet, the table's key: `GET /api/world/house-looks?after=<wallet>` answers `{looks,next}`, 2,000 wallets a page, with no upper bound. The page follows `next` to the end (forward only, at most 200 pages). Wallet order instead of time order: no write by another wallet can move a wallet out of the pages | `server/house-looks.ts` `shownHouseLooksPage`, `src/world/houseLooksClient.ts` | `house-looks-store` "finding 6"; `house-looks`, last test |

The change of `wrangler.jsonc` (the file is redacted, so it is not in the diff):

```diff
+  // CloneX 03 and 04 (server/clone-pods.ts): the two cabin models, in a private bucket of the IMD account (created
+  // 2026-12-23; no r2.dev address and no custom domain). Only this Worker reads it, and only after the holder check.
+  // The GOLD unlock is sold only while this binding is present (worker/app.ts clonePodSales).
+  "r2_buckets": [
+    { "binding": "CLONEX_CABINS", "bucket_name": "clonex-cabins" }
+  ],
```

## 2. Files to review

- `source/worker/app.ts`
- `source/wrangler.jsonc`
- `source/server/house-looks.ts`
- `source/server/clone-pods.ts`
- `source/server/json-body.ts`
- `source/server/commons.ts`
- `source/migrations/0029_house_looks.sql`
- `source/migrations/0030_clonex_pods.sql`
- `source/src/world/houseLooksClient.ts`
- `source/tests/house-looks-store.test.mjs`
- `source/tests/clone-pods.test.mjs`
- `source/tests/house-looks.test.mjs`
- `source/tests/commons.test.mjs`

Added as context: `src/world/playFlags.ts`, `server/gateway.ts`, `migrations/0014_world_gold_integration.sql`, `tests/d1-sqlite.mjs`. Everything else under `source/` is unchanged context of Submission34. The diff also carries one unrelated live change that came with a merge: the minimap in `src/world/WorldApp.tsx`.

## 3. Please attack

1. Sell or buy a house look in a deployment whose page cannot show it. Find another place that registers `createHouseLookDelivery`, or that answers `onSale:true`, without `houseLookSales`.
2. In the new `holding`: more than one chain read or budget unit for one wallet while its read is in flight; the answer of one wallet's read given to another wallet; a waiter that never answers, or that is treated as holding without a read; a refusal or an error that is kept; one or a few signed-in wallets that can still starve the shared budget; anything that goes wrong because the awaited promise belongs to another request.
3. Write a `world_gold_products` row for one of the seven products at another price, as another kind, or before its release action, by the administrator command or any other path in the code; block a release action for good; break an existing product with the new triggers.
4. Pay for a ship unlock in a deployment where the cabin cannot be served.
5. Make either route read more than 2,048 bytes of a body, or any byte before the session check. Find a body that the new reader accepts and the old one refused, and that changes an outcome.
6. A wallet with a live paid look that is missing from the pages; a client that loops; anything reachable through `after`.

## 4. Known and accepted, please do not report as new

Carried over from Submission34:

- The ships' **outsides are public files**, and choosing a ship or taking off is decided in the browser after it asks the server. Only the two cabins are protected by the server.
- A holder who already received a cabin model can copy it.
- A chain answer is reused for up to 30 seconds per Worker isolate. Reads are at `latest`, not `finalized`.
- NFTs held through a delegation or a vault contract are not recognised.
- The GOLD panel is a locked file and lists every published service. It shows the title and price but not the words "no refund"; the ship page and the house panel show them first.
- A paid unlock follows the wallet and cannot be moved.
- When the chain cannot be read, a holder without a GOLD unlock is refused (503) and the page does not offer to sell the unlock.

New with these fixes:

- The wallet's own share is 20 reads a minute, the smallest rate among the configured limiters, and reads are joined per isolate, not across isolates. One wallet therefore costs at most 20 units a minute at a location (about two per isolate with the 30-second answer), and it takes nine or more signed-in wallets, each kept at its full share, to spend the shared 180. Signing in is still free.
- The bucket is bound, but an object could later be removed from it: the cabin then answers 503 while the sale stays open. Both objects were uploaded and compared by SHA-256 on 2026-12-23 (`evidence/`).
- The price of the seven products can no longer be changed by the administrator command; a new price needs a new migration. A refused command is answered by the route's common error handler, not with a named error: that handler is in a locked file.
- The pages are read one after another. A wallet that starts to show a look while a reader is between pages may appear only on the next read. The public answer is cached for 60 seconds, as before.
- `houselook` is not in `RELEASED_PLAY`: house looks stay closed after this release. The release that opens them adds it and sets `WORLD_HOUSE_LOOKS_SALES`.
- With no sign-in and a malformed body, the two write routes now answer 401 where they answered 400.

## 5. Not tested

A real holder's wallet, a real GOLD purchase of these products in production, a real phone. The limiter bindings and the wait for another request's read in production workerd (Node tests only; the same pattern is live in `server/gateway.ts`). Reading the real bucket through the Worker (the binding is not deployed).

Report severity, reproduction and fix. Not in scope: 3D and rendering, artwork, page layout, the minimap, Celestao report content, Genesis.
