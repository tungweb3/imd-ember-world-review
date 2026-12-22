# Submission34: what differs from the private repository

Private World source `b859ce3bf0c0a08b2e6d2d012ad9e7cb51ffa48f`. Files are byte-identical to the private blobs except:

| Item | Treatment |
|---|---|
| `server/world-gold.ts`, `tests/world-gold-grants.test.mjs`, `migrations/0024_world_gold_grants.sql`, `tests/world-gold-grants-recovery.test.mjs` | The two grant wallets and the third administrator are written as `0x[REDACTED-…]` (same rule as Submission26 to 33); the manifest marks them `masked` |
| `wrangler.jsonc` | Account comment, `account_id` and `database_id` are redacted (Submission13 rule). It is left out of the diff |
| Not included | Git history, the two private cabin models, 3D, media, the rest of World (home furniture, regions, companion, page layout), the Celestao integration, D1 data, secrets |
