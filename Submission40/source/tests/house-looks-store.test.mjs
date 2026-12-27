import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,W,B,NOW} from './world-gold-audit5-fixture.mjs';
import {SESSION_COOKIE,sha256} from '../server/auth.ts';
import {reconcileWorldGold} from '../server/world-gold.ts';
import {payEconomyOrderGold,createEconomyGoldChallenge} from '../server/economy-ledger.ts';
import {privateKeyToAccount,generatePrivateKey} from 'viem/accounts';
import {runGoldServiceJobs} from '../server/world-gold-delivery.ts';
import {createHouseLookDelivery,handleHouseLooks,houseLooksOnSale,ownedHouseLooks,shownHouseLooks,shownHouseLooksPage,showHouseLook,HOUSE_LOOKS_PATH,HOUSE_LOOKS_MINE,HOUSE_LOOKS_SHOWN_MAX} from '../server/house-looks.ts';
import {BODY_LIMIT} from '../server/auth.ts';
import {createWorker,houseLookSales} from '../worker/app.ts';
import {RELEASED_PLAY} from '../src/world/playFlags.ts';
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

test('Swarm 6980dc85 finding 3: neither migration can be applied over a product row of its own that is already there',async()=>{
 const {openD1,migrationFiles}=await import('./d1-sqlite.mjs');
 const text=f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'),tables=db=>db.raw.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','trigger') ORDER BY name").all().map(r=>r.name);
 const product=(db,name)=>db.raw.prepare('INSERT INTO world_gold_products(id,product,version,kind,title,gold,embeo,enabled,created_ms) VALUES(?,?,1,?,?,?,?,0,?)').run(name+':1',name,'service','Early',5,'1',NOW);
 for(const {file,before,guard,early,other} of [
   {file:'0029_house_looks.sql',before:29,guard:'house_look_apply_guard',early:['house-look-s3-v1','house-look-zz'],other:'clonex-exopod-v1'},
   {file:'0030_clonex_pods.sql',before:30,guard:'clonex_pod_apply_guard',early:['clonex-exopod-v1','clonex-zz'],other:'early-pack-v1'}]){
  const earlier=migrationFiles().filter(f=>Number(f.slice(0,4))<before);assert.ok(earlier.length>20&&!earlier.includes(file));
  for(const name of early){const db=openD1(earlier),was=tables(db);product(db,name);
   assert.throws(()=>db.raw.exec(text(file)),/CHECK constraint failed/,file+' over '+name);
   assert.deepEqual(tables(db).filter(n=>n!==guard),was,'nothing after the check was created');
   assert.equal(db.raw.prepare('SELECT count(*) n FROM '+guard).get().n,0,'and the check kept nothing');
   // The row cannot be taken away again (products are immutable), which is why it must be found before, not after:
   // a second attempt is refused the same way, and what the first one left does not get in its way.
   assert.throws(()=>db.raw.prepare('DELETE FROM world_gold_products WHERE product=?').run(name),/IMMUTABLE_PRODUCT/);
   assert.throws(()=>db.raw.exec(text(file)),/CHECK constraint failed/);assert.deepEqual(tables(db).filter(n=>n!==guard),was);}
  // A clean database, and a row of another product family, apply as before.
  const db=openD1(earlier);product(db,other);db.raw.exec(text(file));assert.ok(!tables(db).includes(guard));assert.ok(tables(db).length>0);
 }
 // Every migration together still builds the database the tests run on.
 assert.ok(!tables(openD1()).some(n=>/apply_guard/.test(n)));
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
 assert.deepEqual((await f.call(HOUSE_LOOKS_PATH,{cookie:null})).body,{looks:{[W]:'s3'},next:null});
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

// ---- Swarm audit a4b6e34a (2026-12-22) ----
const newest=(f,product)=>({...f.db.raw.prepare('SELECT version,CAST(gold AS TEXT) gold,kind,enabled FROM world_gold_products WHERE product=? ORDER BY version DESC LIMIT 1').get(product)});
const row=(f,product,version,patch={})=>f.db.raw.prepare('INSERT INTO world_gold_products(id,product,version,kind,title,gold,embeo,enabled,created_ms) VALUES(?,?,?,?,?,?,?,?,?)').run(product+':'+version,product,version,patch.kind??'service','x',patch.gold??6000,patch.embeo??null,patch.enabled??1,NOW);
test('finding 3: a look has one price in the database, whoever writes the row; nothing can be written before the release action',async t=>{
 const closed=await setup(t,{release:false});
 // Before the release action: no row at all, not even disabled or at the catalogue price, so the action cannot be blocked.
 await assert.rejects(()=>closed.admin({action:'product',product:S1.product,kind:'service',title:'early',gold:'1',enabled:true,version:1}));
 await assert.rejects(()=>closed.admin({action:'product',product:S1.product,kind:'service',title:'early',gold:'6000',enabled:false,version:1}));
 assert.throws(()=>row(closed,S1.product,1),/HOUSE_LOOK_PRODUCT_FIXED/);
 assert.equal(closed.db.raw.prepare("SELECT count(*) n FROM world_gold_products WHERE product LIKE 'house-look-%'").get().n,0);
 closed.db.raw.prepare("INSERT INTO house_look_release_actions(id,actor,catalogue,created_ms) VALUES('release-1','authorized-deployment','house-looks-1',?)").run(NOW);
 assert.equal(await houseLooksOnSale(closed.db,true),true,'the release action still publishes all five');
 const f=await setup(t);
 // The administrator command cannot reprice a look or turn it into another kind of product.
 await assert.rejects(()=>f.admin({action:'product',product:S3.product,kind:'service',title:'cheap',gold:'1',enabled:true,version:2}));
 await assert.rejects(()=>f.admin({action:'product',product:S3.product,kind:'service',title:'dear',gold:'60000',enabled:true,version:2}));
 await assert.rejects(()=>f.admin({action:'product',product:S3.product,kind:'topup',title:'pack',gold:'6000',embeo:'7',enabled:true,version:2}));
 for(const [product,patch] of [[S3.product,{gold:1}],[S3.product,{gold:5999}],[S3.product,{gold:6000.5}],[S3.product,{gold:60000}],[S3.product,{gold:-6000}],[S3.product,{kind:'topup',embeo:'7'}],[S3.product,{embeo:'7'}],['house-look-s9-v1',{}],['HOUSE-LOOK-S3-V1',{}],['house-look-',{}]])
  assert.throws(()=>row(f,product,2,patch),/HOUSE_LOOK_PRODUCT_FIXED/,product+JSON.stringify(patch));
 assert.deepEqual(newest(f,S3.product),{version:1,gold:'6000',kind:'service',enabled:1});assert.equal(await houseLooksOnSale(f.db,true),true);
 const id=await f.quote(S3.product);assert.equal(String(f.db.raw.prepare('SELECT gold FROM world_gold_links WHERE order_id=?').get(id).gold),'6000','the order is quoted at the catalogue price');
 // Closing and reopening a sale stays possible, at the same price only.
 await f.admin({action:'product',product:S3.product,kind:'service',title:'closed',gold:'6000',enabled:false,version:2});
 assert.equal(await houseLooksOnSale(f.db,true),false);await assert.rejects(()=>f.quote(S3.product),/PRODUCT_UNAVAILABLE/);
 await f.admin({action:'product',product:S3.product,kind:'service',title:'open',gold:'6000',enabled:true,version:3});
 assert.deepEqual(newest(f,S3.product),{version:3,gold:'6000',kind:'service',enabled:1});assert.equal(await houseLooksOnSale(f.db,true),true);
 // Other products are not touched by the rule.
 await f.admin({action:'product',product:'research',kind:'service',title:'Fixture research',gold:'4',enabled:true,version:2});
});

/** A request body that counts the bytes pulled from it. */
function counted(total,{text,chunk=512}={}){const bytes=text?new TextEncoder().encode(text):null,size=bytes?bytes.length:total;let pulled=0;
 return {size,pulled:()=>pulled,stream:new ReadableStream({pull(c){if(pulled>=size){c.close();return;}const n=Math.min(chunk,size-pulled);c.enqueue(bytes?bytes.slice(pulled,pulled+n):new Uint8Array(n).fill(32));pulled+=n;}},{highWaterMark:0})};}
test('finding 5: the body of a look change is read only for a signed-in wallet, and never past the limit in bytes',async t=>{const f=await setup(t);await f.buy(S3);
 const put=async(body,{cookie=TOKEN,length}={})=>{const r=await handleHouseLooks(new Request(ISSUER+HOUSE_LOOKS_MINE,{method:'PUT',duplex:'half',body:body.stream,
   headers:{origin:ISSUER,'content-type':'application/json',...cookie?{cookie:SESSION_COOKIE+'='+cookie}:{},...length?{'content-length':String(length)}:{}}}),{db:f.db,now:()=>NOW,ready:true});return r.status;};
 const MIB=1<<20;
 let body=counted(32*MIB);assert.equal(await put(body,{cookie:null}),401);assert.equal(body.pulled(),0,'no sign-in: nothing is read');
 body=counted(32*MIB);assert.equal(await put(body,{cookie:'x'.repeat(43)}),401);assert.equal(body.pulled(),0,'an unknown session: nothing is read');
 body=counted(32*MIB);assert.equal(await put(body,{length:32*MIB}),400);assert.equal(body.pulled(),0,'a declared length over the limit is refused unread');
 body=counted(32*MIB);assert.equal(await put(body),400);assert.ok(body.pulled()>BODY_LIMIT&&body.pulled()<=BODY_LIMIT+2048,'the stream is cancelled at the limit: '+body.pulled());
 // The limit counts bytes: 2,000 three-byte characters are 6,023 bytes (2,023 UTF-16 units) and are refused, and the
 // duplicate key they carried does not reach the store.
 body=counted(0,{text:'{"look":"'+'\u6f22'.repeat(2000)+'","look":null}'});assert.equal(body.size,6023);assert.equal(await put(body),400);
 assert.equal((await f.call(HOUSE_LOOKS_MINE,{method:'PUT',body:{look:'s3'}})).body.using,'s3');
 body=counted(0,{text:'{"look":"'+'\u6f22'.repeat(2000)+'","look":null}'});assert.equal(await put(body),400);assert.deepEqual(await shownHouseLooks(f.db),{[W]:'s3'},'the shown look is unchanged');
 // Bytes that are not UTF-8, and a body exactly at the limit, follow the same reader.
 const bad=new Uint8Array([123,34,108,111,111,107,34,58,34,255,34,125]),raw={stream:new Response(bad).body};assert.equal(await put(raw),400);
 body=counted(0,{text:'{"look":null}'+' '.repeat(BODY_LIMIT-13)});assert.equal(body.size,BODY_LIMIT);assert.equal(await put(body),200);
 body=counted(0,{text:'{"look":null}'+' '.repeat(BODY_LIMIT-12)});assert.equal(await put(body),400);
});

async function buyer(f){const account=privateKeyToAccount(generatePrivateKey()),wallet=account.address.toLowerCase();await f.topup(wallet);
 return {wallet,buy:async look=>{const id=await f.quote(look.product,wallet),requestId=crypto.randomUUID(),ch=await createEconomyGoldChallenge(f.db,f.config,{wallet,orderId:id,requestId,origin:ISSUER,nowMs:NOW,serviceReady:true});
  await payEconomyOrderGold(f.db,f.config,{wallet,orderId:id,requestId,signature:await account.signMessage({message:ch.message}),origin:ISSUER,nowMs:NOW,serviceReady:true});
  await reconcileWorldGold(f.db,NOW);await runGoldServiceJobs(f.db,createHouseLookDelivery(),()=>NOW);return id;}};}
test('finding 6: the public list comes in pages by wallet; no shown look drops out, whatever other wallets write',async t=>{const f=await setup(t);
 await f.buy(S3);assert.equal(await showHouseLook(f.db,W,'s3',NOW),true);
 const others=[await buyer(f),await buyer(f),await buyer(f)];for(const [i,o] of others.entries()){await o.buy(S1);assert.equal(await showHouseLook(f.db,o.wallet,'s1',NOW+1+i),true);}
 const all=[W,...others.map(o=>o.wallet)].sort(),look=w=>w===W?'s3':'s1',pick=ws=>Object.fromEntries(ws.map(w=>[w,look(w)]));
 assert.deepEqual(await shownHouseLooks(f.db),pick(all));
 // Pages of two: every wallet is in exactly one page, in wallet order, and the last page says so.
 const first=await shownHouseLooksPage(f.db,null,2);assert.deepEqual(first,{looks:pick(all.slice(0,2)),next:all[1]});
 // Between two pages the wallets already read choose again (a newer time): the wallets not read yet are still served.
 assert.equal(await showHouseLook(f.db,all[0],look(all[0]),NOW+500),true);assert.equal(await showHouseLook(f.db,all[1],look(all[1]),NOW+501),true);
 const second=await shownHouseLooksPage(f.db,first.next,2);assert.deepEqual(second,{looks:pick(all.slice(2)),next:null});
 assert.deepEqual(await shownHouseLooksPage(f.db,all[3],2),{looks:{},next:null});
 // A list of exactly one page has no next; one wallet more than a page has.
 assert.equal((await shownHouseLooksPage(f.db,null,4)).next,null);assert.equal((await shownHouseLooksPage(f.db,null,3)).next,all[2]);
 assert.ok(HOUSE_LOOKS_SHOWN_MAX>=1000);
 // The route: the first page, a page after a wallet, and only a well-formed wallet as the cursor.
 assert.deepEqual((await f.call(HOUSE_LOOKS_PATH,{cookie:null})).body,{looks:pick(all),next:null});
 assert.deepEqual((await f.call(HOUSE_LOOKS_PATH+'?after='+all[1],{cookie:null})).body,{looks:pick(all.slice(2)),next:null});
 for(const after of ['','x','0x','0X'+'a'.repeat(40),all[0].toUpperCase(),all[0]+'0',"' OR 1=1 --"])assert.equal((await f.call(HOUSE_LOOKS_PATH+'?after='+encodeURIComponent(after),{cookie:null})).status,400,after);
 // A refunded look leaves the list without disturbing the pages around it.
 f.db.raw.prepare("UPDATE world_gold_jobs SET state='refunded' WHERE wallet=?").run(all[1]);
 assert.deepEqual(await shownHouseLooksPage(f.db,null,2),{looks:pick([all[0],all[2]]),next:all[2]});assert.deepEqual(await shownHouseLooks(f.db),pick([all[0],all[2],all[3]]));
});

test('finding 1: a look is sold only where the page of the same build can show it, and only with the sales setting',async t=>{const f=await setup(t);
 // The rule itself.
 const both={WORLD_HOUSE_LOOKS:'enabled',WORLD_HOUSE_LOOKS_SALES:'enabled'};
 assert.equal(houseLookSales(both,['houselook']),true);assert.equal(houseLookSales(both,['visit','regions']),false,'the page cannot show looks: not sold');
 assert.equal(houseLookSales({WORLD_HOUSE_LOOKS:'enabled'},['houselook']),false,'the routes alone do not open the sale');
 assert.equal(houseLookSales({WORLD_HOUSE_LOOKS_SALES:'enabled'},['houselook']),false);assert.equal(houseLookSales({WORLD_HOUSE_LOOKS:'1',WORLD_HOUSE_LOOKS_SALES:'enabled'},['houselook']),false);
 assert.equal(houseLookSales(both),RELEASED_PLAY.includes('houselook'),'by default it reads the committed release list');
 // The Worker registers the delivery provider from that rule and nothing else, so quote and pay refuse the products
 // (SERVICE_DELIVERY_UNAVAILABLE) and the panel says the sale is closed.
 const app=readFileSync(new URL('../worker/app.ts',import.meta.url),'utf8');
 assert.match(app,/houseLookSales\(env\)\?createHouseLookDelivery\(\):undefined/);assert.equal(app.match(/createHouseLookDelivery\(\)/g).length,1);
 const pass={limit:async()=>({success:true})},env={DB:f.db,ASSETS:{fetch:async()=>new Response('index')},API_LIMITER:pass,SEAT_LIMITER:pass,AUTH_LIMITER:pass,CHAIN_LIMITER:pass,ECONOMY_LIMITER:pass,ALCHEMY_API_KEY:'k'};
 const w=createWorker({},async()=>new Response('no',{status:500}),()=>NOW),mine=async extra=>{const r=await w.fetch(new Request(ISSUER+HOUSE_LOOKS_MINE,{headers:{cookie:SESSION_COOKIE+'='+TOKEN,'cf-connecting-ip':'203.0.113.9'}}),{...env,...extra},{waitUntil(){}});return {status:r.status,onSale:r.status===200?(await r.json()).onSale:undefined};};
 assert.notEqual((await mine({})).status,200,'routes closed without WORLD_HOUSE_LOOKS');
 assert.deepEqual(await mine({WORLD_HOUSE_LOOKS:'enabled'}),{status:200,onSale:false});
 assert.deepEqual(await mine(both),{status:200,onSale:RELEASED_PLAY.includes('houselook')});
 // While the release list had no 'houselook' (2026-12-21 to 12-23), nothing was for sale even with every server setting on.
 if(!RELEASED_PLAY.includes('houselook'))assert.equal((await mine(both)).onSale,false);
});

test('Swarm e9fa8dda finding 4: a row that holds one of the ids the release writes is found like a row of the product family',async()=>{
 const {openD1,migrationFiles}=await import('./d1-sqlite.mjs');
 const text=f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'),tables=db=>db.raw.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','trigger') ORDER BY name").all().map(r=>r.name);
 const row=(db,id,product,{version=1,gold=5,enabled=0}={})=>db.raw.prepare('INSERT INTO world_gold_products(id,product,version,kind,title,gold,embeo,enabled,created_ms) VALUES(?,?,?,?,?,?,NULL,?,?)').run(id,product,version,'service','Row',gold,enabled,NOW);
 const rows=(db,like)=>db.raw.prepare('SELECT count(*) n FROM world_gold_products WHERE product LIKE ?').get(like).n;
 for(const {file,before,guard,taken,fixed,baseline,actions,catalogue,like,count,later} of [
   {file:'0029_house_looks.sql',before:29,guard:'house_look_apply_guard',taken:['house-look-s3-v1-v1','house-look-s1-v1-v1','HOUSE-LOOK-anything'],fixed:/HOUSE_LOOK_PRODUCT_FIXED/,baseline:/HOUSE_LOOK_RELEASE_BASELINE_CHANGED/,
    actions:'house_look_release_actions',catalogue:'house-looks-1',like:'house-look-%',count:5,later:['house-look-s1-v1:2','house-look-s1-v1',6000]},
   {file:'0030_clonex_pods.sql',before:30,guard:'clonex_pod_apply_guard',taken:['clonex-luxpod-v1-v1','clonex-exopod-v1-v1','CLONEX-anything'],fixed:/CLONEX_POD_PRODUCT_FIXED/,baseline:/CLONEX_POD_RELEASE_BASELINE_CHANGED/,
    actions:'clonex_pod_release_actions',catalogue:'clonex-pods-1',like:'clonex-%',count:2,later:['clonex-exopod-v1:2','clonex-exopod-v1',600]}]){
  const earlier=migrationFiles().filter(f=>Number(f.slice(0,4))<before),release=(db,id)=>db.raw.prepare('INSERT INTO '+actions+'(id,actor,catalogue,created_ms) VALUES(?,?,?,?)').run(id,'authorized-deployment',catalogue,NOW);
  // 1. Before the migration: the id alone, under a product name outside the family, stops the apply (the audit's case).
  for(const id of taken){const db=openD1(earlier),was=tables(db);row(db,id,'early-pack-v1');
   assert.throws(()=>db.raw.exec(text(file)),/CHECK constraint failed/,file+' over the id '+id);assert.deepEqual(tables(db).filter(n=>n!==guard),was,'nothing after the check was created');}
  // 2. Between the migration and the release such an id cannot be taken either, and nor after the release.
  const db=openD1(earlier);row(db,'unrelated:1','early-pack-v1');db.raw.exec(text(file));assert.ok(!tables(db).includes(guard));
  for(const id of taken)assert.throws(()=>row(db,id,'early-pack-v2'),fixed,'before the release: '+id);
  row(db,'another:1','early-pack-v3');assert.equal(rows(db,like),0,'a row of another family with an id of its own is still accepted');
  release(db,'r0');assert.equal(rows(db,like),count,'the release publishes its rows');
  for(const id of taken.slice(2))assert.throws(()=>row(db,id,'early-pack-v4'),fixed,'after the release: '+id);
  // The administrator command's own ids (product:version) of a family product still pass, at the fixed price only.
  row(db,later[0],later[1],{version:2,gold:later[2],enabled:1});assert.equal(rows(db,like),count+1);
  assert.throws(()=>row(db,later[1]+':3',later[1],{version:3,gold:later[2]+1}),fixed);
  // 3. The baseline rule names its cause: with the price rule out of the way, a row holding a release id is refused
  //    as a changed baseline, not left to fail on the primary key.
  const bare=openD1(earlier);bare.raw.exec(text(file));bare.raw.exec('DROP TRIGGER '+(before===29?'house_look_products_fixed':'clonex_pod_products_fixed'));row(bare,taken[0],'early-pack-v1');
  assert.throws(()=>release(bare,'r0'),baseline);assert.equal(bare.raw.prepare('SELECT count(*) n FROM '+actions).get().n,0);
 }
});
