-- CloneX 03 EXOPOD and 04 LUXPOD GOLD unlocks (owner decisions 2026-12-23): 600 and 6,000 GOLD, bought once with a World
-- GOLD order the player signs on imdember.com, kept for good, no refund, like the house looks (0029).
-- The unlock is the wallet's live paid order (server/clone-pods.ts); nothing else is stored.
-- This migration does not enable any product or payment control. A separately invoked deployment action publishes the
-- two products; sales also need the Worker settings CLONEX_PODS and CLONEX_PODS_SALES, the private cabin bucket bound
-- (CLONEX_CABINS), and the shared service control.
-- Swarm 6980dc85 finding 3: this file is not to be applied over a clonex product row that is already there. The rules
-- below would never have let such a row in, it can be neither changed nor replaced afterwards, and it would stop the
-- release for good. The count goes into a table that takes only 0, so the migration fails here and nothing after
-- this point is run.
-- Swarm e9fa8dda finding 4: the release also writes fixed ids (clonex-exopod-v1-v1, clonex-luxpod-v1-v1), and id is the
-- primary key, so a row that holds such an id under any other product name would stop the release just the same. The
-- count, the baseline rule and the price rule below therefore look at the id as well as at the product name.
CREATE TABLE IF NOT EXISTS clonex_pod_apply_guard (found INTEGER NOT NULL CHECK(found=0));
INSERT INTO clonex_pod_apply_guard(found) SELECT COUNT(*) FROM world_gold_products WHERE product LIKE 'clonex-%' OR id LIKE 'clonex-%';
DROP TABLE clonex_pod_apply_guard;
CREATE TABLE clonex_pod_release_actions (
 id TEXT PRIMARY KEY,
 actor TEXT NOT NULL CHECK(actor='authorized-deployment'),
 catalogue TEXT NOT NULL CHECK(catalogue='clonex-pods-1'),
 created_ms INTEGER NOT NULL CHECK(created_ms>0)
);
CREATE TRIGGER clonex_pod_release_baseline BEFORE INSERT ON clonex_pod_release_actions BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM clonex_pod_release_actions)
 OR EXISTS(SELECT 1 FROM world_gold_products WHERE product LIKE 'clonex-%' OR id LIKE 'clonex-%')
 THEN RAISE(ABORT,'CLONEX_POD_RELEASE_BASELINE_CHANGED') END;
END;
-- The price is fixed in the database, not only in code: no row for a ship unlock can be written before the release
-- action, for a ship outside the catalogue, as anything but a service, or at any price but 600 GOLD (EXOPOD) and
-- 6,000 GOLD (LUXPOD). This also binds the World GOLD administrator command, which may still publish a later version
-- (to close or reopen the sale) but only at this price. An order is quoted from the newest row, so none carries another.
CREATE TRIGGER clonex_pod_products_fixed BEFORE INSERT ON world_gold_products WHEN NEW.product LIKE 'clonex-%' OR NEW.id LIKE 'clonex-%' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM clonex_pod_release_actions)
 OR NEW.kind IS NOT 'service' OR NEW.embeo IS NOT NULL
 OR CAST(NEW.gold AS TEXT) IS NOT CASE NEW.product WHEN 'clonex-exopod-v1' THEN '600' WHEN 'clonex-luxpod-v1' THEN '6000' ELSE '' END
 THEN RAISE(ABORT,'CLONEX_POD_PRODUCT_FIXED') END;
END;
-- After the row of the action exists, so the rule above lets these two rows in. If one is refused, the action is undone.
CREATE TRIGGER clonex_pod_release_enable AFTER INSERT ON clonex_pod_release_actions BEGIN
 INSERT INTO world_gold_products(id,product,version,kind,title,gold,embeo,enabled,created_ms) VALUES
 ('clonex-exopod-v1-v1','clonex-exopod-v1',1,'service','CloneX 飛船・EXOPOD 永久解鎖',600,NULL,1,NEW.created_ms),
 ('clonex-luxpod-v1-v1','clonex-luxpod-v1',1,'service','CloneX 飛船・LUXPOD 永久解鎖',6000,NULL,1,NEW.created_ms);
END;
CREATE TRIGGER clonex_pod_release_no_update BEFORE UPDATE ON clonex_pod_release_actions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RELEASE_ACTION'); END;
CREATE TRIGGER clonex_pod_release_no_delete BEFORE DELETE ON clonex_pod_release_actions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RELEASE_ACTION'); END;
