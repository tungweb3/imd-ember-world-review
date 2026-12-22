-- CloneX 03 EXOPOD and 04 LUXPOD GOLD unlocks (owner decisions 2026-12-23): 600 and 6,000 GOLD, bought once with a World
-- GOLD order the player signs on imdember.com, kept for good, no refund, like the house looks (0029).
-- The unlock is the wallet's live paid order (server/clone-pods.ts); nothing else is stored.
-- This migration does not enable any product or payment control. A separately invoked deployment action publishes the
-- two products; sales also need the Worker settings CLONEX_PODS and CLONEX_PODS_SALES and the shared service control.
CREATE TABLE clonex_pod_release_actions (
 id TEXT PRIMARY KEY,
 actor TEXT NOT NULL CHECK(actor='authorized-deployment'),
 catalogue TEXT NOT NULL CHECK(catalogue='clonex-pods-1'),
 created_ms INTEGER NOT NULL CHECK(created_ms>0)
);
CREATE TRIGGER clonex_pod_release_enable BEFORE INSERT ON clonex_pod_release_actions BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM clonex_pod_release_actions)
 OR EXISTS(SELECT 1 FROM world_gold_products WHERE product LIKE 'clonex-%')
 THEN RAISE(ABORT,'CLONEX_POD_RELEASE_BASELINE_CHANGED') END;
 INSERT INTO world_gold_products(id,product,version,kind,title,gold,embeo,enabled,created_ms) VALUES
 ('clonex-exopod-v1-v1','clonex-exopod-v1',1,'service','CloneX 飛船・EXOPOD 永久解鎖',600,NULL,1,NEW.created_ms),
 ('clonex-luxpod-v1-v1','clonex-luxpod-v1',1,'service','CloneX 飛船・LUXPOD 永久解鎖',6000,NULL,1,NEW.created_ms);
END;
CREATE TRIGGER clonex_pod_release_no_update BEFORE UPDATE ON clonex_pod_release_actions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RELEASE_ACTION'); END;
CREATE TRIGGER clonex_pod_release_no_delete BEFORE DELETE ON clonex_pod_release_actions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RELEASE_ACTION'); END;
