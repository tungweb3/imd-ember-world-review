-- 付費房子外觀 (paid house looks; owner decisions 2026-12-20). Five looks, bought once with a World GOLD order the
-- player signs on imdember.com, kept for good, no refund. A look changes only how the house is drawn: the size comes
-- from the wallet's agent count alone and is not stored here.
-- Ownership is the wallet's live paid order (server/house-looks.ts); this table only remembers which owned look a
-- wallet shows. No row: the original house.
-- This migration does not enable any product or payment control.
-- Swarm 6980dc85 finding 3: this file is not to be applied over a house-look product row that is already there. The rules
-- below would never have let such a row in, it can be neither changed nor replaced afterwards, and it would stop the
-- release for good. The count goes into a table that takes only 0, so the migration fails here and nothing after
-- this point is run.
-- Swarm e9fa8dda finding 4: the release also writes fixed ids (house-look-s1-v1-v1 ...), and id is the primary key, so a
-- row that holds such an id under any other product name would stop the release just the same. The count, the
-- baseline rule and the price rule below therefore look at the id as well as at the product name.
CREATE TABLE IF NOT EXISTS house_look_apply_guard (found INTEGER NOT NULL CHECK(found=0));
INSERT INTO house_look_apply_guard(found) SELECT COUNT(*) FROM world_gold_products WHERE product LIKE 'house-look-%' OR id LIKE 'house-look-%';
DROP TABLE house_look_apply_guard;
CREATE TABLE world_house_looks (
 wallet TEXT PRIMARY KEY NOT NULL CHECK(wallet GLOB '0x[0-9a-f]*' AND length(wallet)=42),
 product TEXT NOT NULL CHECK(product IN ('house-look-s1-v1','house-look-s2-v1','house-look-s3-v1','house-look-s4-v1','house-look-s5-v1')),
 updated_ms INTEGER NOT NULL CHECK(updated_ms>0)
);

-- A separately invoked deployment action publishes the five looks (6,000 GOLD each). It is not a wallet-admin
-- signature or a ledger entry, and it does not change any GOLD control: sales also need the Worker settings
-- WORLD_HOUSE_LOOKS=enabled and WORLD_HOUSE_LOOKS_SALES=enabled, a page build that shows the looks, and the shared
-- service control.
CREATE TABLE house_look_release_actions (
 id TEXT PRIMARY KEY,
 actor TEXT NOT NULL CHECK(actor='authorized-deployment'),
 catalogue TEXT NOT NULL CHECK(catalogue='house-looks-1'),
 created_ms INTEGER NOT NULL CHECK(created_ms>0)
);
CREATE TRIGGER house_look_release_baseline BEFORE INSERT ON house_look_release_actions BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM house_look_release_actions)
 OR EXISTS(SELECT 1 FROM world_gold_products WHERE product LIKE 'house-look-%' OR id LIKE 'house-look-%')
 THEN RAISE(ABORT,'HOUSE_LOOK_RELEASE_BASELINE_CHANGED') END;
END;
-- The price is fixed in the database, not only in code: no row for a house look can be written before the release
-- action, for a look outside the catalogue, as anything but a service, or at any price but 6,000 GOLD. This also
-- binds the World GOLD administrator command, which may still publish a later version of a look (to close or reopen
-- its sale) but only at this price. An order is quoted from the newest row, so no order can carry another price.
CREATE TRIGGER house_look_products_fixed BEFORE INSERT ON world_gold_products WHEN NEW.product LIKE 'house-look-%' OR NEW.id LIKE 'house-look-%' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM house_look_release_actions)
 OR NEW.product NOT IN ('house-look-s1-v1','house-look-s2-v1','house-look-s3-v1','house-look-s4-v1','house-look-s5-v1')
 OR NEW.kind IS NOT 'service' OR NEW.embeo IS NOT NULL OR CAST(NEW.gold AS TEXT) IS NOT '6000'
 THEN RAISE(ABORT,'HOUSE_LOOK_PRODUCT_FIXED') END;
END;
-- After the row of the action exists, so the rule above lets these five rows in. If one is refused, the action is undone.
CREATE TRIGGER house_look_release_enable AFTER INSERT ON house_look_release_actions BEGIN
 INSERT INTO world_gold_products(id,product,version,kind,title,gold,embeo,enabled,created_ms) VALUES
 ('house-look-s1-v1-v1','house-look-s1-v1',1,'service','房子外觀・彎帽小屋',6000,NULL,1,NEW.created_ms),
 ('house-look-s2-v1-v1','house-look-s2-v1',1,'service','房子外觀・書房',6000,NULL,1,NEW.created_ms),
 ('house-look-s3-v1-v1','house-look-s3-v1',1,'service','房子外觀・工坊',6000,NULL,1,NEW.created_ms),
 ('house-look-s4-v1-v1','house-look-s4-v1',1,'service','房子外觀・花園',6000,NULL,1,NEW.created_ms),
 ('house-look-s5-v1-v1','house-look-s5-v1',1,'service','房子外觀・星象',6000,NULL,1,NEW.created_ms);
END;
CREATE TRIGGER house_look_release_no_update BEFORE UPDATE ON house_look_release_actions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RELEASE_ACTION'); END;
CREATE TRIGGER house_look_release_no_delete BEFORE DELETE ON house_look_release_actions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RELEASE_ACTION'); END;
