# Submission43: fixes for the seven findings of audit d66773f1, and the wallet holdings list (World 7133189)

Read [AUDIT_REQUEST.md](AUDIT_REQUEST.md) first. There are two parts:

- **Part A, not deployed:** the GOLD claims for NFT holders, with the fixes for audit d66773f1. Live commit `7133189` plus patch 1.
- **Part B, live since 2026-12-28:** the public wallet route now lists what a wallet holds in three collections. It is in `7133189` itself; patch 3 shows it.

- [source/](source/): 22 files to review, 108 context files.
- [patches/](patches/): `1_` is the whole claim change against the live source. `2_` is only what changed since Submission42 in the claim files. `3_` is part B, against the commit that was live before it.
- [SOURCE_MANIFEST.json](SOURCE_MANIFEST.json): role, change, SHA-256 and private blob id of every file.
- [evidence/](evidence/): test results, reproductions, measurements.
- [REDACTIONS.md](REDACTIONS.md): what differs from the private repository.
