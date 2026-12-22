# Submission36: what differs from the private repository

Private World source `5c2dda3d2a9271eb9eb0f1002371f11fdb812816`. Files are byte-identical to the private blobs except:

| Item | Treatment |
|---|---|
| `server/world-gold.ts`, `tests/world-gold-grants.test.mjs`, `migrations/0024_world_gold_grants.sql`, `tests/world-gold-grants-recovery.test.mjs` | The two grant wallets and the third administrator are written as `0x[REDACTED-…]` (same rule as Submission26 to 35); the manifest marks them `masked` |
| `wrangler.jsonc` | Account comment, `account_id` and `database_id` are redacted (Submission13 rule). It is left out of the diff; its change is quoted in AUDIT_REQUEST.md |
| Not included | Git history, the two private cabin models, 3D, media, the rest of World (home furniture, regions, companion, page layout, the minimap), the Celestao integration, D1 data, secrets |
