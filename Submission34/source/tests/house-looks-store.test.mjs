import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,W,B,NOW} from './world-gold-audit5-fixture.mjs';
import {SESSION_COOKIE,sha256} from '../server/auth.ts';
import {reconcileWorldGold} from '../server/world-gold.ts';
import {payEconomyOrderGold} from '../server/economy-ledger.ts';
import {runGoldServiceJobs} from '../server/world-gold-delivery.ts';
import {createHouseLookDelivery,handleHouseLooks,houseLooksOnSale,ownedHouseLooks,shownHouseLooks,HOUSE_LOOKS_PATH,HOUSE_LOOKS_MINE} from '../server/house-looks.ts';
import {HOUSE_LOOKS,houseLookById} from '../src/shared/houseLooks.ts';

const ISSUER='https://imdember.com',TOKEN='t'.repeat(43),TOKEN_B='u'.repeat(43),S3=houseLookById('s3'),S1=houseLookById('s1');
async function setup(t,{release=true}={}){const f=await fixture();t.after(f.close);
 await f.admin({action:'product',product:'pack',kind:'topup',title:'Fixture funding',gold:'20000',embeo:'7',enabled:true,version:2});await f.topup();
 const session=async(token,wallet)=>f.db.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(token),wallet,NOW-1,NOW+3600000,'look-'+wallet,'EOA','ECDSA');
 await session(TOKEN,W);await session(TOKEN_B,B);
 if(release)f.db.raw.prepare("INSERT INTO house_look_release_actions(id,actor,catalogue,created_ms) VALUES('release-1','authorized-deployment','house-looks-1',?)").run(NOW);
 const call=async(path,{method='GET',cookie=TOKEN,origin=ISSUER,body}={})=>{const r=await handleHouseLooks(new Request(ISSUER+path,{method,headers:{...origin?{origin}:{},...cookie?{cookie:SESSION_COOKIE+'='+cookie}:{},...body!==undefined?{'content-type':'application/json'}:{}},...body!==undefined?{body:JSON.stringify(body)}:{}}),{db:f.db,now:()=>NOW,ready:true});return {status:r.status,body:await r.json()};};
 const buy=async look=>{const id=await f.quote(look.product);await f.pay(id);await reconcileWorldGold(f.db,NOW);await runGoldServiceJobs(f.db,createHouseLookDelivery(),()=>NOW);return id;};
 const debits=()=>({...f.db.raw.prepare("SELECT count(*) n,COALESCE(sum(-delta),0) gold FROM economy_gold_journal WHERE kind='service-payment'").get()});
 return {...f,call,buy,debits};
}

test('the migration publishes five looks at the catalogue price and nothing before the release action',async t=>{
 const closed=await setup(t,{release:false});
 assert.equal(await houseLooksOnSale(closed.db,true),false);
 await assert.rejects(()=>closed.quote(S3.product),/PRODUCT_UNAVAILABLE/);
 const f=await setup(t);
 assert.equal(await houseLooksOnSale(f.db,true),true);assert.equal(await houseLooksOnSale(f.db,false),false,'no delivery provider: closed');
 const rows=f.db.raw.prepare("SELECT product,CAST(gold AS TEXT) gold,kind,enabled FROM world_gold_products WHERE product LIKE 'house-look-%' ORDER BY product").all();
 assert.deepEqual(rows.map(r=>[r.product,r.gold,r.kind,r.enabled]),HOUSE_LOOKS.map(l=>[l.product,l.gold,'service',1]));
 assert.throws(()=>f.db.raw.prepare("INSERT INTO house_look_release_actions(id,actor,catalogue,created_ms) VALUES('release-2','authorized-deployment','house-looks-1',?)").run(NOW),/HOUSE_LOOK_RELEASE_BASELINE_CHANGED/);
 const sql=readFileSync(new URL('../migrations/0029_house_looks.sql',import.meta.url),'utf8');
 assert.doesNotMatch(sql,/world_gold_controls|economy_gold_journal|economy_gold_accounts/,'the migration touches no control or balance');
});

test('a look is bought once: 6,000 GOLD is debited once and the second order is refused before any debit',async t=>{const f=await setup(t);
 assert.deepEqual(await ownedHouseLooks(f.db,W),[]);
 await f.buy(S3);
 assert.deepEqual(await ownedHouseLooks(f.db,W),['s3']);assert.deepEqual(f.debits(),{n:1,gold:6000});
 const again=await f.quote(S3.product);
 await assert.rejects(async()=>payEconomyOrderGold(f.db,f.config,await f.challenge(again)),/ALREADY_OWNED/);
 assert.deepEqual(f.debits(),{n:1,gold:6000});
 await f.buy(S1);assert.deepEqual(await ownedHouseLooks(f.db,W),['s1','s3'],'another look is its own purchase');
 assert.deepEqual(await ownedHouseLooks(f.db,B),[],'ownership is per wallet');
});

test('only an owned look can be shown; the original is always available; others see the choice',async t=>{const f=await setup(t);
 let r=await f.call(HOUSE_LOOKS_MINE);assert.deepEqual(r,{status:200,body:{owned:[],using:null,onSale:true}});
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'PUT',body:{look:'s3'}})).body.error,'LOOK_NOT_OWNED');
 await f.buy(S3);
 r=await f.call(HOUSE_LOOKS_MINE,{method:'PUT',body:{look:'s3'}});assert.deepEqual(r,{status:200,body:{owned:['s3'],using:'s3',onSale:true}});
 assert.deepEqual((await f.call(HOUSE_LOOKS_PATH,{cookie:null})).body,{looks:{[W]:'s3'}});
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'PUT',body:{look:'s1'}})).status,403,'a look that was not bought');
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'PUT',cookie:TOKEN_B,body:{look:'s3'}})).status,403,'another wallet cannot use it');
 assert.deepEqual(await shownHouseLooks(f.db),{[W]:'s3'});
 r=await f.call(HOUSE_LOOKS_MINE,{method:'PUT',body:{look:null}});assert.deepEqual(r.body,{owned:['s3'],using:null,onSale:true});
 assert.deepEqual(await shownHouseLooks(f.db),{});
});

test('writes need the site origin, a session and a well-formed body; no size is ever stored',async t=>{const f=await setup(t);await f.buy(S3);
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'PUT',origin:'https://evil.example',body:{look:'s3'}})).status,403);
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'PUT',origin:null,body:{look:'s3'}})).status,403);
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'PUT',cookie:null,body:{look:'s3'}})).status,401);
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{cookie:null})).status,401);
 for(const body of [{look:'s9'},{look:'s3',size:'xl'},{},{look:5}])assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'PUT',body})).status,400,JSON.stringify(body));
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'POST',body:{look:'s3'}})).status,405);
 assert.equal(await handleHouseLooks(new Request(ISSUER+'/api/world/snapshot'),{db:f.db}),null);
 assert.deepEqual(f.db.raw.prepare("SELECT name FROM pragma_table_info('world_house_looks') ORDER BY cid").all().map(c=>c.name),['wallet','product','updated_ms']);
});

test('a refunded or failed delivery no longer counts as owned, and its look stops being shown',async t=>{const f=await setup(t);
 const id=await f.buy(S3);await f.call(HOUSE_LOOKS_MINE,{method:'PUT',body:{look:'s3'}});
 f.db.raw.prepare("UPDATE world_gold_jobs SET state='refunded' WHERE order_id=?").run(id);
 assert.deepEqual(await ownedHouseLooks(f.db,W),[]);assert.deepEqual(await shownHouseLooks(f.db),{});
 assert.equal((await f.call(HOUSE_LOOKS_MINE)).body.using,null);
});
