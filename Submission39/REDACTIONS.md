# Submission39: what differs from the private repository

Private World source `1f9ce517579203ef831705e2a9b7f6cb6bda8ef1`. Files are byte-identical to the private blobs except:

| Item | Treatment |
|---|---|
| `server/world-gold.ts`, `tests/world-gold-grants.test.mjs`, `migrations/0024_world_gold_grants.sql`, `tests/world-gold-grants-recovery.test.mjs` | The two grant wallets and the third administrator are written as `0x[REDACTED-…]` (same rule as Submission26 to 38); the manifest marks them `masked` |
| `wrangler.jsonc` | Account comment, `account_id` and `database_id` are redacted (Submission13 rule). It did not change since Submission38 |
| Town scenery | Not included. The live source was merged in since Submission38: 3D scenery of the town (`src/world/` scene files, `public/`, `tools/` and their tests). It changed none of the files in this package |
| `server/economy-config.ts` | Not included: it names one of the redacted wallets. It holds the chain id, the token, staking and treasury addresses and the hash of that record. Most tests import it |
| Other World modules the tests import | Not included, for example `src/world/miningRules.ts` and `src/world/i18n.tsx`. **The tests in this package do not run from it alone**; [evidence/](evidence/) has their results in the private worktree |
| Not included | Git history, the private cabin models, 3D, media, the rest of World, the Celestao integration, the Genesis contract and signer, D1 data, secrets |
