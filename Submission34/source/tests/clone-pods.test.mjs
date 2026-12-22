import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {decodeFunctionData,encodeFunctionResult} from 'viem';
import {fixture,W,B,NOW} from './world-gold-audit5-fixture.mjs';
import {SESSION_COOKIE,sha256} from '../server/auth.ts';
import {reconcileWorldGold} from '../server/world-gold.ts';
import {payEconomyOrderGold} from '../server/economy-ledger.ts';
import {runGoldServiceJobs} from '../server/world-gold-delivery.ts';
import {createClonePodDelivery,handleClonePods,podsHeld,podsOnSale,podsUnlocked,HOLDING_TTL_MS,PODS_PATH,CABIN_PATH} from '../server/clone-pods.ts';
import {CLONE_PODS,CLONE_POD_CONTRACT,clonePodById} from '../src/shared/clonePods.ts';
import {createWorker} from '../worker/app.ts';

const ISSUER='https://imdember.com',TOKEN='t'.repeat(43),TOKEN_B='u'.repeat(43),EXO=clonePodById('exo'),LUX=clonePodById('lux');
const BALANCES=[{type:'function',name:'balanceOfBatch',stateMutability:'view',inputs:[{name:'accounts',type:'address[]'},{name:'ids',type:'uint256[]'}],outputs:[{name:'',type:'uint256[]'}]}];
function chain(balances){const c={reads:0,mode:'ok',balances,key:'k'};c.fetch=async(url,init)=>{c.reads++;const {method,params}=JSON.parse(init.body);
 assert.equal(method,'eth_call');assert.equal(params[0].to,CLONE_POD_CONTRACT);assert.equal(params[1],'latest');
 if(c.mode==='http')return new Response('no',{status:500});if(c.mode==='error')return Response.json({jsonrpc:'2.0',id:1,error:{code:3}});if(c.mode==='empty')return Response.json({jsonrpc:'2.0',id:1,result:'0x'});
 const {args}=decodeFunctionData({abi:BALANCES,data:params[0].data});assert.deepEqual(args[1],[1n,2n]);
 const out=args[0].map((a,i)=>BigInt(c.balances[a.toLowerCase()]?.[i]??0));
 return Response.json({jsonrpc:'2.0',id:1,result:encodeFunctionResult({abi:BALANCES,functionName:'balanceOfBatch',result:c.mode==='short'?out.slice(0,1):out})});};return c;}
async function setup(t,{release=true,balances={}}={}){const f=await fixture();t.after(f.close);
 await f.admin({action:'product',product:'pack',kind:'topup',title:'Fixture funding',gold:'20000',embeo:'7',enabled:true,version:2});await f.topup();
 const session=async(token,wallet,patch={})=>f.db.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(token),wallet,NOW-1,patch.expires??NOW+3600000,'pod-'+token[0],'EOA','ECDSA');
 await session(TOKEN,W);await session(TOKEN_B,B);
 if(release)f.db.raw.prepare("INSERT INTO clonex_pod_release_actions(id,actor,catalogue,created_ms) VALUES('release-1','authorized-deployment','clonex-pods-1',?)").run(NOW);
 const c=chain(balances),cache=new Map(),served=[],state={now:NOW,allow:undefined,ready:true};
 const cabins={get:async key=>{served.push(key);const b=new TextEncoder().encode('glTF:'+key);return {body:new Response(b).body,size:b.length};}};
 const call=async(path,{method='GET',cookie=TOKEN}={})=>{const r=await handleClonePods(new Request(ISSUER+path,{method,headers:cookie?{cookie:SESSION_COOKIE+'='+cookie}:{}}),{db:f.db,cabins,chain:c,cache,now:()=>state.now,ready:state.ready,allow:state.allow,client:'ip:1'});
  if(!r)return null;const text=await r.text();return {status:r.status,headers:r.headers,text,body:/json/.test(r.headers.get('content-type'))?JSON.parse(text):null};};
 const buy=async pod=>{const id=await f.quote(pod.product);await f.pay(id);await reconcileWorldGold(f.db,NOW);await runGoldServiceJobs(f.db,createClonePodDelivery(),()=>NOW);return id;};
 const debits=()=>({...f.db.raw.prepare("SELECT count(*) n,COALESCE(sum(-delta),0) gold FROM economy_gold_journal WHERE kind='service-payment'").get()});
 return {...f,session,chain:c,cache,served,state,call,buy,debits};}

test('the catalogue is the owner’s decision: #1 EXOPOD 600 GOLD, #2 LUXPOD 6,000 GOLD on the RTFKT contract',()=>{
 assert.deepEqual(CLONE_PODS.map(p=>[p.id,p.slot,p.tokenId,p.gold,p.name]),[['exo',2,'1','600','EXOPOD'],['lux',3,'2','6000','LUXPOD']]);
 assert.equal(CLONE_POD_CONTRACT,'0x895554bc4f48fe1c2bf5c198bfa3513da538f86b');
});
test('nothing is on sale before the release action; the migration touches no control or balance',async t=>{
 const closed=await setup(t,{release:false});assert.equal(await podsOnSale(closed.db,true),false);await assert.rejects(()=>closed.quote(EXO.product),/PRODUCT_UNAVAILABLE/);
 const f=await setup(t);assert.equal(await podsOnSale(f.db,true),true);assert.equal(await podsOnSale(f.db,false),false,'no delivery provider: closed');
 assert.deepEqual(f.db.raw.prepare("SELECT product,CAST(gold AS TEXT) gold,kind,enabled FROM world_gold_products WHERE product LIKE 'clonex-%' ORDER BY gold").all().map(r=>[r.product,r.gold,r.kind,r.enabled]),CLONE_PODS.map(p=>[p.product,p.gold,'service',1]));
 assert.throws(()=>f.db.raw.prepare("INSERT INTO clonex_pod_release_actions(id,actor,catalogue,created_ms) VALUES('release-2','authorized-deployment','clonex-pods-1',?)").run(NOW),/CLONEX_POD_RELEASE_BASELINE_CHANGED/);
 assert.throws(()=>f.db.raw.prepare('DELETE FROM clonex_pod_release_actions').run(),/IMMUTABLE_RELEASE_ACTION/);
 assert.doesNotMatch(readFileSync(new URL('../migrations/0030_clonex_pods.sql',import.meta.url),'utf8'),/world_gold_controls|economy_gold_journal|economy_gold_accounts/);
});
test('an NFT opens only its own ship',async t=>{
 for(const [held,open] of [[[0,0],[]],[[1,0],['exo']],[[0,1],['lux']],[[3,2],['exo','lux']]]){
  const f=await setup(t,{balances:{[W]:held}}),r=await f.call(PODS_PATH);
  assert.deepEqual([r.status,r.body.signedIn,r.body.checked,r.body.nft],[200,true,true,{exo:open.includes('exo'),lux:open.includes('lux')}]);assert.deepEqual(r.body.price,{exo:'600',lux:'6000'});
  for(const p of CLONE_PODS){const c=await f.call(CABIN_PATH+p.id);assert.equal(c.status,open.includes(p.id)?200:403,held+p.id);if(c.status===200){assert.equal(c.text,'glTF:'+p.object);assert.equal(c.headers.get('content-type'),'model/gltf-binary');}else assert.equal(c.body.error,'POD_LOCKED');assert.equal(c.headers.get('cache-control'),'private, no-store');}
  assert.deepEqual(f.served,open.map(id=>clonePodById(id).object),'a refused cabin never touches the store');
 }
});
test('signed out, expired, revoked and other wallets get nothing',async t=>{const f=await setup(t,{balances:{[W]:[1,1]}});
 const out=await f.call(PODS_PATH,{cookie:null});assert.deepEqual([out.status,out.body.signedIn,out.body.nft],[200,false,{exo:false,lux:false}]);
 assert.equal((await f.call(CABIN_PATH+'lux',{cookie:null})).body.error,'AUTH_REQUIRED');assert.equal(f.chain.reads,0,'no chain read without a session');
 assert.equal((await f.call(CABIN_PATH+'lux',{cookie:TOKEN_B})).status,403);
 await f.session('x'.repeat(43),W,{expires:NOW-1});assert.equal((await f.call(CABIN_PATH+'lux',{cookie:'x'.repeat(43)})).body.error,'SESSION_EXPIRED');
 f.db.raw.prepare('UPDATE sessions SET revoked_at=? WHERE address=?').run(NOW,W);assert.equal((await f.call(CABIN_PATH+'lux')).status,401);assert.deepEqual(f.served,[]);
});
test('a failed chain read is "not checked", never access and never kept',async t=>{const f=await setup(t,{balances:{[W]:[1,1]}});
 for(const mode of ['http','error','empty','short']){f.chain.mode=mode;await assert.rejects(()=>podsHeld(f.chain,W),/OWNERSHIP_UNAVAILABLE/);
  const r=await f.call(PODS_PATH);assert.deepEqual([r.body.checked,r.body.nft],[false,{exo:false,lux:false}],mode);assert.equal((await f.call(CABIN_PATH+'exo')).status,503,mode);}
 f.state.allow=async scope=>scope!=='code';f.chain.mode='ok';assert.equal((await f.call(CABIN_PATH+'exo')).status,503,'the chain budget refused');
 f.state.allow=undefined;assert.equal((await f.call(CABIN_PATH+'exo')).status,200);assert.deepEqual(f.served,[EXO.object]);
});
test('a sold NFT closes the ship once the 30 s answer has aged',async t=>{const f=await setup(t,{balances:{[W]:[0,1]}});
 assert.equal((await f.call(CABIN_PATH+'lux')).status,200);f.chain.balances={};
 f.state.now=NOW+HOLDING_TTL_MS-1;assert.equal((await f.call(CABIN_PATH+'lux')).status,200);assert.equal(f.chain.reads,1);
 f.state.now=NOW+HOLDING_TTL_MS;assert.equal((await f.call(CABIN_PATH+'lux')).status,403);assert.equal(f.chain.reads,2);
});
test('a GOLD unlock is bought once, kept without the chain, and is per ship and per wallet',async t=>{const f=await setup(t);
 await f.buy(LUX);assert.deepEqual(await podsUnlocked(f.db,W),{exo:false,lux:true});assert.deepEqual(await podsUnlocked(f.db,B),{exo:false,lux:false});assert.deepEqual(f.debits(),{n:1,gold:6000});
 const again=await f.quote(LUX.product);await assert.rejects(async()=>payEconomyOrderGold(f.db,f.config,await f.challenge(again)),/ALREADY_OWNED/);assert.deepEqual(f.debits(),{n:1,gold:6000});
 f.chain.mode='http';assert.equal((await f.call(CABIN_PATH+'lux')).status,200,'the unlock needs no chain read');assert.equal((await f.call(CABIN_PATH+'exo')).status,503);
 f.chain.mode='ok';assert.equal((await f.call(CABIN_PATH+'exo')).status,403);
 await f.buy(EXO);assert.deepEqual(f.debits(),{n:2,gold:6600});assert.equal((await f.call(CABIN_PATH+'exo')).status,200);
 f.state.now=NOW+3000000;const r=await f.call(PODS_PATH);assert.deepEqual(r.body.gold,{exo:true,lux:true});
});
test('a refunded unlock stops counting',async t=>{const f=await setup(t),id=await f.buy(EXO);
 f.db.raw.exec('PRAGMA ignore_check_constraints=ON');for(const {name} of f.db.raw.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='world_gold_jobs'").all())f.db.raw.exec(`DROP TRIGGER "${name}"`);
 f.db.raw.prepare("UPDATE world_gold_jobs SET state='refunded' WHERE order_id=?").run(id);
 assert.deepEqual(await podsUnlocked(f.db,W),{exo:false,lux:false});assert.equal((await f.call(CABIN_PATH+'exo')).status,403);
});
test('only GET, only the two known cabins, and the per-client limit',async t=>{const f=await setup(t,{balances:{[W]:[1,1]}});
 for(const method of ['POST','PUT','DELETE'])assert.equal((await f.call(PODS_PATH,{method})).status,405);
 for(const id of ['','spacepod','../exo','exo/','EXO','lux.glb','%65xo'])assert.notEqual((await f.call(CABIN_PATH+id))?.status??404,200,id);
 assert.equal(await f.call('/api/world/snapshot'),null);f.state.allow=async()=>false;assert.equal((await f.call(PODS_PATH)).status,429);assert.deepEqual(f.served,[]);
});
test('the Worker serves the routes only when CLONEX_PODS is enabled, and sells only with CLONEX_PODS_SALES',async t=>{const f=await setup(t,{balances:{[W]:[1,0]}});
 const pass={limit:async()=>({success:true})},env={DB:f.db,ASSETS:{fetch:async()=>new Response('index')},API_LIMITER:pass,SEAT_LIMITER:pass,AUTH_LIMITER:pass,CHAIN_LIMITER:pass,ECONOMY_LIMITER:pass,ALCHEMY_API_KEY:'k',CLONEX_CABINS:{get:async()=>({body:new Response('m').body,size:1})}};
 const w=createWorker({},f.chain.fetch,()=>NOW),get=(path,extra)=>w.fetch(new Request(ISSUER+path,{headers:{cookie:SESSION_COOKIE+'='+TOKEN,'cf-connecting-ip':'203.0.113.9'}}),{...env,...extra},{waitUntil(){}});
 assert.notEqual((await get(CABIN_PATH+'exo',{})).status,200);
 const on={CLONEX_PODS:'enabled'};assert.equal((await get(CABIN_PATH+'exo',on)).status,200);assert.equal((await get(CABIN_PATH+'lux',on)).status,403);
 assert.equal((await (await get(PODS_PATH,on)).json()).onSale,false);assert.equal((await (await get(PODS_PATH,{...on,CLONEX_PODS_SALES:'enabled'})).json()).onSale,true);
});
test('the private cabins are nowhere in the public files',()=>{assert.ok(!readdirSync(new URL('../public/',import.meta.url),{recursive:true}).some(f=>/(exopod|luxpod|(^|[\\/])(5|9)(\.[0-9a-f]+)?)\.glb$/i.test(String(f))));});
