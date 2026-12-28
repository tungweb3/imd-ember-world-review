-- GOLD for NFT holders, more programmes (owner decision 2026-12-27; src/shared/goldClaims.ts):
--   clonex        every other CloneX                               500 GOLD a CloneX
--   azuki-spirit  an Azuki whose Type is Spirit                  2,000 GOLD an Azuki
--   azuki-rare    an Azuki with a Special trait or a Golden one  1,000 GOLD an Azuki
--   azuki         every other Azuki                                500 GOLD an Azuki
-- 0031's two programmes, its tables and its rules stay as they are: an NFT counts once whichever programme pays for it,
-- because world_gold_claim_tokens is keyed by the NFT. Which NFT belongs to which programme is fixed in the Worker
-- (server/clonex-drip.ts, server/azuki-tiers.ts); how many each can ever pay for is fixed here.
-- This migration credits nothing and opens nothing: the routes also need the Worker setting WORLD_GOLD_CLAIMS=enabled.
-- 0031 closed the table to new programmes with the trigger world_gold_claim_programs_no_insert. It is taken away for the four
-- rows and put back unchanged. Until then a second trigger lets these four in, once each, and nothing else, so the table is
-- never open, and every statement can be repeated: applied twice, or stopped after any statement and applied again, the
-- file ends in the same state (Swarm 42b22f94, finding 2). It compares every column and the rowid, which is fixed for each of
-- the four: a REPLACE that names another row's rowid removes that row without firing a delete trigger (Swarm 4c844e6c,
-- finding 1), and an insert that names none reads as rowid -1 here (Swarm d66773f1, finding 1). An earlier form of this
-- file, never applied to production, called the second trigger world_gold_claim_programs_0034 (d66773f1, finding 6).
CREATE TRIGGER IF NOT EXISTS world_gold_claim_programs_0034b BEFORE INSERT ON world_gold_claim_programs
 WHEN NOT EXISTS(SELECT 1 FROM (VALUES
 ('clonex','0x49cf6f5d44e70224e2e23fdcdd2c053f30ada28b',500,1,19764,16712,3),
 ('azuki-spirit','0xed5af388653567af2f388e6224dc7c4b3241c544',2000,0,9999,97,4),
 ('azuki-rare','0xed5af388653567af2f388e6224dc7c4b3241c544',1000,0,9999,857,5),
 ('azuki','0xed5af388653567af2f388e6224dc7c4b3241c544',500,0,9999,9046,6)) v
 WHERE v.column1 IS NEW.program AND v.column2 IS NEW.contract AND v.column3 IS NEW.gold AND v.column4 IS NEW.first_token AND v.column5 IS NEW.last_token AND v.column6 IS NEW.max_tokens AND v.column7 IS NEW.rowid)
 OR EXISTS(SELECT 1 FROM world_gold_claim_programs WHERE program=NEW.program OR rowid=NEW.rowid)
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_CLAIM_PROGRAM'); END;
DROP TRIGGER IF EXISTS world_gold_claim_programs_no_insert;
-- With 0031: at most 4,000,000 + 3,052,000 + 8,356,000 + 194,000 + 857,000 + 4,523,000 = 20,982,000 GOLD, once.
INSERT INTO world_gold_claim_programs(rowid,program,contract,gold,first_token,last_token,max_tokens)
 SELECT v.column7,v.column1,v.column2,v.column3,v.column4,v.column5,v.column6 FROM (VALUES
 ('clonex','0x49cf6f5d44e70224e2e23fdcdd2c053f30ada28b',500,1,19764,16712,3),
 ('azuki-spirit','0xed5af388653567af2f388e6224dc7c4b3241c544',2000,0,9999,97,4),
 ('azuki-rare','0xed5af388653567af2f388e6224dc7c4b3241c544',1000,0,9999,857,5),
 ('azuki','0xed5af388653567af2f388e6224dc7c4b3241c544',500,0,9999,9046,6)) v
 WHERE NOT EXISTS(SELECT 1 FROM world_gold_claim_programs p WHERE p.program=v.column1);
CREATE TRIGGER IF NOT EXISTS world_gold_claim_programs_no_insert BEFORE INSERT ON world_gold_claim_programs BEGIN SELECT RAISE(ABORT,'IMMUTABLE_CLAIM_PROGRAM'); END;
DROP TRIGGER IF EXISTS world_gold_claim_programs_0034b;
DROP TRIGGER IF EXISTS world_gold_claim_programs_0034;
