# Submission37: what differs from the private repository

Private World source `f1f09eef7216337c727addf2254ba7d826a10de9`. Files are byte-identical to the private blobs except:

| Item | Treatment |
|---|---|
| `server/world-gold.ts`, `tests/world-gold-grants.test.mjs`, `migrations/0024_world_gold_grants.sql`, `tests/world-gold-grants-recovery.test.mjs` | The two grant wallets and the third administrator are written as `0x[REDACTED-…]` (same rule as Submission26 to 36); the manifest marks them `masked` |
| `wrangler.jsonc` | Account comment, `account_id` and `database_id` are redacted (Submission13 rule). It did not change since Submission36 |
| Left out of parts A and B | `src/world/world.css` (styles; part A adds the claim panel's rules) and the CloneX valley page scripts `tools/clonex-lite/*` with `tests/clonex-page.test.mjs`, which changed a lot since Submission36 (flight, races, scenery). The page only shows what the server's answer allows; the cabin models are served by `server/clone-pods.ts` |
| `server/economy-config.ts` | Not included: it names one of the redacted wallets. It holds the chain id, the token, staking and treasury addresses and the hash of that record |
| Not included | Git history, the two private cabin models, 3D, media, the rest of World, the Celestao integration, the Genesis contract and signer, D1 data, secrets |
