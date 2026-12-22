-- 付費房子外觀 (paid house looks; owner decisions 2026-12-20). Five looks, bought once with a World GOLD order the
-- player signs on imdember.com, kept for good, no refund. A look changes only how the house is drawn: the size comes
-- from the wallet's agent count alone and is not stored here.
-- Ownership is the wallet's live paid order (server/house-looks.ts); this table only remembers which owned look a
-- wallet shows. No row: the original house.
-- This migration does not enable any product or payment control.
CREATE TABLE world_house_looks (
 wallet TEXT PRIMARY KEY NOT NULL CHECK(wallet GLOB '0x[0-9a-f]*' AND length(wallet)=42),
 product TEXT NOT NULL CHECK(product IN ('house-look-s1-v1','house-look-s2-v1','house-look-s3-v1','house-look-s4-v1','house-look-s5-v1')),
 updated_ms INTEGER NOT NULL CHECK(updated_ms>0)
);

-- A separately invoked deployment action publishes the five looks (6,000 GOLD each). It is not a wallet-admin
-- signature or a ledger entry, and it does not change any GOLD control: sales also need the Worker setting
-- WORLD_HOUSE_LOOKS=enabled and the shared service control.
CREATE TABLE house_look_release_actions (
 id TEXT PRIMARY KEY,
 actor TEXT NOT NULL CHECK(actor='authorized-deployment'),
 catalogue TEXT NOT NULL CHECK(catalogue='house-looks-1'),
 created_ms INTEGER NOT NULL CHECK(created_ms>0)
);
CREATE TRIGGER house_look_release_enable BEFORE INSERT ON house_look_release_actions BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM house_look_release_actions)
 OR EXISTS(SELECT 1 FROM world_gold_products WHERE product LIKE 'house-look-%')
 THEN RAISE(ABORT,'HOUSE_LOOK_RELEASE_BASELINE_CHANGED') END;
 INSERT INTO world_gold_products(id,product,version,kind,title,gold,embeo,enabled,created_ms) VALUES
 ('house-look-s1-v1-v1','house-look-s1-v1',1,'service','房子外觀・彎帽小屋',6000,NULL,1,NEW.created_ms),
 ('house-look-s2-v1-v1','house-look-s2-v1',1,'service','房子外觀・書房',6000,NULL,1,NEW.created_ms),
 ('house-look-s3-v1-v1','house-look-s3-v1',1,'service','房子外觀・工坊',6000,NULL,1,NEW.created_ms),
 ('house-look-s4-v1-v1','house-look-s4-v1',1,'service','房子外觀・花園',6000,NULL,1,NEW.created_ms),
 ('house-look-s5-v1-v1','house-look-s5-v1',1,'service','房子外觀・星象',6000,NULL,1,NEW.created_ms);
END;
CREATE TRIGGER house_look_release_no_update BEFORE UPDATE ON house_look_release_actions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RELEASE_ACTION'); END;
CREATE TRIGGER house_look_release_no_delete BEFORE DELETE ON house_look_release_actions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RELEASE_ACTION'); END;
