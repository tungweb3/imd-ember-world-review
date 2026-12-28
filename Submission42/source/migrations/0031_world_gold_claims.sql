-- GOLD for NFT holders (owner decision 2026-12-24): the holder presses Claim and the GOLD is credited then.
--   imd-agent    an IMD seat whose agent is active          2,000 GOLD a seat
--   clonex-drip  a CloneX whose Type has MURAKAMI DRIP      1,000 GOLD a CloneX
-- Each NFT counts once, whoever holds it later. A wallet may claim for every NFT it holds.
-- Which seats are active, which CloneX have the trait and who holds them is read by the Worker
-- (server/gold-claims.ts). What a claim may be worth, that no NFT counts twice and how many NFTs a programme can ever
-- pay for are fixed here, so a fault in the application cannot move past them.
-- Numbered 0031: 0022 and 0026 belong to branches that are not merged.
-- This migration credits nothing and opens nothing: the routes also need the Worker setting WORLD_GOLD_CLAIMS=enabled.
CREATE TABLE world_gold_claim_programs (
 program TEXT PRIMARY KEY NOT NULL,
 contract TEXT NOT NULL CHECK(contract GLOB '0x*' AND length(contract)=42 AND substr(contract,3) NOT GLOB '*[^0-9a-f]*'),
 gold INTEGER NOT NULL CHECK(typeof(gold)='integer' AND gold>0),
 first_token INTEGER NOT NULL CHECK(typeof(first_token)='integer' AND first_token>=0),
 last_token INTEGER NOT NULL CHECK(typeof(last_token)='integer' AND last_token>=first_token),
 max_tokens INTEGER NOT NULL CHECK(typeof(max_tokens)='integer' AND max_tokens>0)
);
-- At most 2,000 x 2,000 + 3,052 x 1,000 = 7,052,000 GOLD, once.
INSERT INTO world_gold_claim_programs(program,contract,gold,first_token,last_token,max_tokens) VALUES
 ('imd-agent','0x0000ec93127baa929e58e97dd0095a2bfb38ec1d',2000,0,1999,2000),
 ('clonex-drip','0x49cf6f5d44e70224e2e23fdcdd2c053f30ada28b',1000,1,19764,3052);
CREATE TRIGGER world_gold_claim_programs_no_update BEFORE UPDATE ON world_gold_claim_programs BEGIN SELECT RAISE(ABORT,'IMMUTABLE_CLAIM_PROGRAM'); END;
CREATE TRIGGER world_gold_claim_programs_no_delete BEFORE DELETE ON world_gold_claim_programs BEGIN SELECT RAISE(ABORT,'IMMUTABLE_CLAIM_PROGRAM'); END;
-- INSERT OR REPLACE removes the old row without firing a delete trigger (audit 664aa0be, finding 2), so the inserts refuse
-- a key that exists. Created after the two rows above; a migration that adds a programme drops this one and makes it again.
CREATE TRIGGER world_gold_claim_programs_no_insert BEFORE INSERT ON world_gold_claim_programs BEGIN SELECT RAISE(ABORT,'IMMUTABLE_CLAIM_PROGRAM'); END;

-- One row for each NFT that has been used. The key is the NFT itself, not the programme, so a later programme on the
-- same contract cannot pay for it again. holder: who held it then (the vault, when a delegated wallet claimed).
CREATE TABLE world_gold_claim_tokens (
 contract TEXT NOT NULL, token_id INTEGER NOT NULL CHECK(typeof(token_id)='integer'),
 program TEXT NOT NULL, claim_id TEXT NOT NULL CHECK(typeof(claim_id)='text'),
 holder TEXT NOT NULL CHECK(holder GLOB '0x*' AND length(holder)=42 AND substr(holder,3) NOT GLOB '*[^0-9a-f]*'),
 PRIMARY KEY(contract,token_id)
) WITHOUT ROWID;
CREATE INDEX world_gold_claim_tokens_claim ON world_gold_claim_tokens(claim_id);
CREATE INDEX world_gold_claim_tokens_program ON world_gold_claim_tokens(program);

-- The book: one immutable entry for each press of Claim that credited something. Like the other GOLD books it is part of
-- world_gold_history below and of the balance check in server/economy-recovery.ts. WITHOUT ROWID: a REPLACE that names
-- another entry's rowid would remove that entry. The keys are text only: a BLOB id is not equal to the text id it spells,
-- but gives the same reference (audit 938cc3d8, finding 4).
CREATE TABLE world_gold_claims (
 id TEXT PRIMARY KEY CHECK(typeof(id)='text'), wallet TEXT NOT NULL CHECK(typeof(wallet)='text'),
 delta INTEGER NOT NULL CHECK(typeof(delta)='integer' AND delta>0),
 kind TEXT NOT NULL CHECK(kind='nft-claim'),
 reference TEXT NOT NULL UNIQUE, program TEXT NOT NULL,
 tokens INTEGER NOT NULL CHECK(typeof(tokens)='integer' AND tokens>0),
 created_ms INTEGER NOT NULL CHECK(typeof(created_ms)='integer' AND created_ms>0)
) WITHOUT ROWID;
CREATE INDEX world_gold_claims_wallet ON world_gold_claims(wallet,created_ms DESC,id DESC);
CREATE TRIGGER world_gold_claims_no_update BEFORE UPDATE ON world_gold_claims BEGIN SELECT RAISE(ABORT,'IMMUTABLE_JOURNAL'); END;
CREATE TRIGGER world_gold_claims_no_delete BEFORE DELETE ON world_gold_claims BEGIN SELECT RAISE(ABORT,'IMMUTABLE_JOURNAL'); END;
CREATE TRIGGER world_gold_claim_tokens_no_update BEFORE UPDATE ON world_gold_claim_tokens BEGIN SELECT RAISE(ABORT,'IMMUTABLE_JOURNAL'); END;
CREATE TRIGGER world_gold_claim_tokens_no_delete BEFORE DELETE ON world_gold_claim_tokens BEGIN SELECT RAISE(ABORT,'IMMUTABLE_JOURNAL'); END;
-- The two rules below repeat what the columns' CHECKs say of a value, because PRAGMA ignore_check_constraints switches a
-- CHECK off but not a trigger, and count an address in bytes, because length() stops at a NUL (audit cb007014, findings 4
-- and 5). server/gold-claims.ts opens the routes only on a database that has them in this form.
-- The NFTs of a claim are written first, its entry second. After the entry exists nothing can be added to the claim.
CREATE TRIGGER world_gold_claim_token_authority BEFORE INSERT ON world_gold_claim_tokens BEGIN
 SELECT CASE WHEN typeof(NEW.token_id)<>'integer' OR typeof(NEW.claim_id)<>'text' OR typeof(NEW.holder)<>'text'
  OR NEW.holder NOT GLOB '0x*' OR length(CAST(NEW.holder AS BLOB))<>42 OR substr(NEW.holder,3) GLOB '*[^0-9a-f]*' THEN RAISE(ABORT,'INVALID_CLAIM_TOKEN') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM world_gold_claim_programs p WHERE p.program=NEW.program AND p.contract=NEW.contract
  AND NEW.token_id BETWEEN p.first_token AND p.last_token) THEN RAISE(ABORT,'CLAIM_TOKEN_NOT_ALLOWED') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM world_gold_claims WHERE id=NEW.claim_id) THEN RAISE(ABORT,'CLAIM_CLOSED') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM world_gold_claim_tokens WHERE contract=NEW.contract AND token_id=NEW.token_id) THEN RAISE(ABORT,'CLAIM_TOKEN_USED') END;
END;
CREATE TRIGGER world_gold_claim_authority BEFORE INSERT ON world_gold_claims BEGIN
 SELECT CASE WHEN typeof(NEW.id)<>'text' OR typeof(NEW.wallet)<>'text' OR typeof(NEW.delta)<>'integer' OR typeof(NEW.tokens)<>'integer' OR NEW.tokens<1
  OR NEW.kind IS NOT 'nft-claim' OR typeof(NEW.created_ms)<>'integer' OR NEW.created_ms<1 THEN RAISE(ABORT,'INVALID_CLAIM') END;
 SELECT CASE WHEN NEW.reference IS NOT 'nft-claim:'||NEW.id THEN RAISE(ABORT,'INVALID_REFERENCE') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM world_gold_claims WHERE id=NEW.id OR reference=NEW.reference) THEN RAISE(ABORT,'CLAIM_CLOSED') END;
 SELECT CASE WHEN NEW.wallet NOT GLOB '0x*' OR length(CAST(NEW.wallet AS BLOB))<>42 OR substr(NEW.wallet,3) GLOB '*[^0-9a-f]*' OR NEW.wallet='0x0000000000000000000000000000000000000000' THEN RAISE(ABORT,'INVALID_ADDRESS') END;
 SELECT CASE WHEN NEW.tokens IS NOT (SELECT COUNT(*) FROM world_gold_claim_tokens WHERE claim_id=NEW.id)
  OR EXISTS(SELECT 1 FROM world_gold_claim_tokens WHERE claim_id=NEW.id AND program<>NEW.program) THEN RAISE(ABORT,'CLAIM_TOKENS_MISMATCH') END;
 SELECT CASE WHEN NEW.delta IS NOT NEW.tokens*(SELECT gold FROM world_gold_claim_programs WHERE program=NEW.program) THEN RAISE(ABORT,'CLAIM_AMOUNT_MISMATCH') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM world_gold_claim_tokens WHERE program=NEW.program)>(SELECT max_tokens FROM world_gold_claim_programs WHERE program=NEW.program) THEN RAISE(ABORT,'CLAIM_PROGRAM_LIMIT') END;
 SELECT CASE WHEN COALESCE((SELECT balance FROM economy_gold_accounts WHERE wallet=NEW.wallet),0)>9223372036854775807-NEW.delta THEN RAISE(ABORT,'GOLD_BALANCE_CAPACITY') END;
END;
CREATE TRIGGER world_gold_claim_apply AFTER INSERT ON world_gold_claims BEGIN
 INSERT INTO economy_gold_accounts(wallet,balance) VALUES(NEW.wallet,0) ON CONFLICT(wallet) DO NOTHING;
 UPDATE economy_gold_accounts SET balance=balance+NEW.delta WHERE wallet=NEW.wallet;
END;
-- The view of 0024 with the claims added.
DROP VIEW world_gold_history;
CREATE VIEW world_gold_history AS
 SELECT id,wallet,CAST(delta AS TEXT) delta,kind,reference,created_ms FROM economy_gold_journal
 UNION ALL SELECT e.id,e.wallet,CAST(e.delta AS TEXT),e.kind,e.reference,e.created_ms FROM world_gold_entries e
  WHERE NOT (e.kind='topup' AND EXISTS(SELECT 1 FROM world_gold_fast_credits f WHERE f.order_id=e.order_id AND f.state='settled'))
 UNION ALL SELECT id,wallet,CAST(delta AS TEXT),CASE kind WHEN 'fast-topup' THEN 'topup' ELSE kind END,reference,created_ms FROM world_gold_fast_entries
  WHERE kind<>'fast-settle'
 UNION ALL SELECT id,wallet,CAST(delta AS TEXT),kind,reference,created_ms FROM world_gold_grants
 UNION ALL SELECT id,wallet,CAST(delta AS TEXT),kind,reference,created_ms FROM world_gold_claims;
