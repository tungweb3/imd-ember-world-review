# Submission42: what differs from the private repository

Private World source: live commit `01479fb` plus patch 1, together git tree `f4b6408cbd4c25f7546767a9f3a99f2ada2b42bf`. Files are byte-identical to the private blobs except:

| Item | Treatment |
|---|---|
| `server/world-gold.ts`, `tests/world-gold-grants.test.mjs`, `migrations/0024_world_gold_grants.sql`, `tests/world-gold-grants-recovery.test.mjs` | The two grant wallets and the third administrator are written as `0x[REDACTED-…]` (same rule as Submission26 to 41); the manifest marks them `masked` |
| `wrangler.jsonc` | Account comment, `account_id` and `database_id` are redacted (Submission13 rule) |
| `server/economy-config.ts` | Not included: it names one of the redacted wallets. Most tests import it |
| Other World modules the tests import | Not included. **The tests in this package do not run from it alone**; [evidence/](evidence/) has their results in the private worktree |
| Not included | Git history, 3D, media, the rest of World, the Genesis contract and signer, D1 data, secrets |
