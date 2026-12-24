# Submission38: what differs from the private repository

Private World source `0b6ddab58697467dc5816da4c0e6052839fe6d74`. Files are byte-identical to the private blobs except:

| Item | Treatment |
|---|---|
| `server/world-gold.ts`, `tests/world-gold-grants.test.mjs`, `migrations/0024_world_gold_grants.sql`, `tests/world-gold-grants-recovery.test.mjs` | The two grant wallets and the third administrator are written as `0x[REDACTED-…]` (same rule as Submission26 to 37); the manifest marks them `masked` |
| `wrangler.jsonc` | Account comment, `account_id` and `database_id` are redacted (Submission13 rule). It did not change since Submission37 |
| CloneX valley page scripts, their built files and tests | Not included: page layout and 3D. They are the only other change between Submission37 and this source |
| `server/economy-config.ts` | Not included: it names one of the redacted wallets. It holds the chain id, the token, staking and treasury addresses and the hash of that record. The recovery tests import it, so they do not run from this package alone |
| Not included | Git history, the private cabin models, 3D, media, the rest of World, the Celestao integration, the Genesis contract and signer, D1 data, secrets |
