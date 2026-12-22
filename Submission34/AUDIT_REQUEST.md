# Audit request: CloneX ship pass, and GOLD purchase of ships and house looks

A request for review before launch, not a claim that anything is safe. World source `b859ce3bf0c0a08b2e6d2d012ad9e7cb51ffa48f`. **Not deployed**: migrations 0029 and 0030 are not applied to production, and `WORLD_HOUSE_LOOKS`, `CLONEX_PODS` and `CLONEX_PODS_SALES` are unset, so every route below answers 404 today.

## 1. The four features

| Feature | Rule | Code |
|---|---|---|
| A. NFT holder check | The signed-in World session's wallet, never an address from the browser. One mainnet `eth_call` of `balanceOfBatch` on `0x895554bc4f48fe1c2bf5c198bfa3513da538f86b`: #1 opens EXOPOD, #2 opens LUXPOD. Holding a CloneX opens neither | `podsHeld`, `holding` |
| B. Use of EXOPOD and LUXPOD | The NFT, or the wallet's live paid GOLD order for that ship. Each ship is separate; a mixed hull and cabin needs both. The two cabin models are in a private bucket and are streamed only after the check | `handleClonePods` |
| C. Ship unlock for GOLD | 600 GOLD (EXOPOD), 6,000 GOLD (LUXPOD). Paid once, kept for good, no refund | `migrations/0030`, `createClonePodDelivery` |
| D. House looks for GOLD | Five looks, 6,000 GOLD each. Paid once, kept for good, no refund. Changes only how the house is drawn | `server/house-looks.ts`, `migrations/0029` |

C and D add no payment code. They use the audited path: a World GOLD order, the player's signature in the GOLD panel, `payEconomyOrderGold`, the delivery job. **No locked wallet file changed** (70 files, checked by a test). The changes to shared payment behaviour are the longer one-time list in `server/squeek-ownership.ts`, the longer result list in `server/world-gold-result.ts` and two more providers in `worker/app.ts`.

## 2. Files to review

- `source/src/shared/clonePods.ts`
- `source/server/clone-pods.ts`
- `source/migrations/0030_clonex_pods.sql`
- `source/tests/clone-pods.test.mjs`
- `source/tools/clonex-lite/visitor.js`
- `source/tools/clonex-lite/assets.js`
- `source/tools/clonex-lite/nearby.js`
- `source/tools/clonex-lite/roam.js`
- `source/tests/clonex-page.test.mjs`
- `source/src/shared/houseLooks.ts`
- `source/server/house-looks.ts`
- `source/migrations/0029_house_looks.sql`
- `source/src/world/HouseLooks.tsx`
- `source/src/world/houseLooksClient.ts`
- `source/src/world/playFlags.ts`
- `source/tests/house-looks-store.test.mjs`
- `source/server/squeek-ownership.ts`
- `source/server/world-gold-result.ts`
- `source/worker/app.ts`

`server/staking-ledger.ts`, `server/chronicle.ts`, `server/commons.ts`, `src/shared/commons.ts` are live since December, read-only or free (no GOLD), and are here because `worker/app.ts` imports them. The diff also carries unrelated live changes in `src/world/WorldApp.tsx` and in tests.

## 3. Please attack

1. Reach a private cabin, or be shown as unlocked, without the NFT or a live paid order: another wallet's session, an expired or revoked session, path tricks, an RPC answer that is malformed, short, an error or for another call, the 30-second cache.
2. Be charged twice for one ship or one look, be charged and get nothing, or keep a ship or look after a refund.
3. Buy at a price other than the catalogue's, before the release action, with a switch off, or by reusing the release trigger.
4. Show a look the wallet does not own, or write `world_house_looks` from another site.
5. Make the new one-time list or result list change the outcome of any existing product (topups, research, Celestao, 鼠道修仙, AI Market).
6. Use the routes to exhaust the chain budget or the wallet sign-in budget. Reads share `API_LIMITER` under `chain:clonex-pods` and `AUTH_LIMITER` under `clonex-pods:<ip>`.

## 4. Known and accepted, please do not report as new

- The ships' **outsides are public files**, and choosing a ship or taking off is decided in the browser after it asks the server. A modified browser can fly the public hull. Only the two cabins are protected by the server.
- A holder who already received a cabin model can copy it; the server cannot recall it.
- A chain answer is reused for up to 30 seconds per Worker isolate, so a sold NFT can work that much longer. Reads are at `latest`, not `finalized`: nothing of value is transferred.
- NFTs held through a delegation or a vault contract are not recognised; the holding wallet must sign in.
- The GOLD panel is a locked file and lists every published service. A wallet that holds the NFT can still buy the unlock there. The panel shows the title and price but not the words "no refund"; the ship page and the house panel show them before the player gets there.
- A paid unlock follows the wallet and cannot be moved to another wallet.
- When the chain cannot be read, a holder without a GOLD unlock is refused (503) and the page does not offer to sell the unlock.
- The bucket binding `CLONEX_CABINS` is not in `wrangler.jsonc` yet, because the bucket does not exist. Without it a permitted request answers 503.

## 5. Not tested

A real holder's wallet, a real GOLD purchase of these products in production, the real bucket, a real phone.

Report severity, reproduction and fix. Not in scope: 3D and rendering, artwork, page layout, Celestao report content, Genesis.
