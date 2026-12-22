import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {decodeFunctionData,encodeFunctionResult} from 'viem';
import {fixture,W,B,NOW} from './world-gold-audit5-fixture.mjs';
import {SESSION_COOKIE,sha256} from '../server/auth.ts';
import {reconcileWorldGold} from '../server/world-gold.ts';
import {payEconomyOrderGold} from '../server/economy-ledger.ts';
import {runGoldServiceJobs} from '../server/world-gold-delivery.ts';
import {createClonePodDelivery,handleClonePods,podsHeld,podsOnSale,podsUnlocked,HOLDING_TTL_MS,READING_WAIT_MS,READING_MAX_AGE_MS,PODS_PATH,CABIN_PATH} from '../server/clone-pods.ts';
import {CHAIN_TIMEOUT_MS} from '../server/ownership.ts';
import {CLONE_PODS,CLONE_POD_CONTRACT,clonePodById} from '../src/shared/clonePods.ts';
import {createWorker,clonePodSales} from '../worker/app.ts';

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

// ---- Swarm audit a4b6e34a (2026-12-22) ----
const turn=()=>new Promise(done=>setImmediate(done));
/** Counts what each limiter key is asked for; `refuse` names the keys that are over their limit. */
function budget(f,refuse=()=>false){const spent=new Map();f.state.allow=async(scope,key)=>{if(refuse(key))return false;spent.set(key,(spent.get(key)??0)+1);return true;};return key=>spent.get(key)??0;}
test('finding 2: requests for one wallet that arrive together share one chain read and one unit of the budget',async t=>{const f=await setup(t,{balances:{[W]:[0,0],[B]:[0,1]}});
 const spent=budget(f),plain=f.chain.fetch;let open;const gate=new Promise(done=>{open=done;});f.chain.fetch=async(...a)=>{await gate;return plain(...a);};
 // 180 requests of the audit's reproduction, while the first read has not answered yet.
 const many=Array.from({length:180},(_,i)=>f.call(i%2?PODS_PATH:CABIN_PATH+'lux'));for(let i=0;i<20;i++)await turn();open();
 const answers=await Promise.all(many);
 assert.ok(answers.every((r,i)=>i%2?r.status===200&&r.body.checked===true&&r.body.nft.lux===false:r.status===403),'every request got the one answer');
 assert.equal(f.chain.reads,1);assert.equal(spent('chain:clonex-pods'),1,'one unit of the shared budget');assert.equal(spent('chain:clonex-pods:'+W),1,'one unit of the wallet’s own share');
 for(let i=0;i<5;i++)await f.call(PODS_PATH);assert.equal(f.chain.reads,1,'and the answer is reused for 30 s');
 // Another wallet is a read of its own, with its own share.
 assert.equal((await f.call(CABIN_PATH+'lux',{cookie:TOKEN_B})).status,200);assert.equal(f.chain.reads,2);assert.equal(spent('chain:clonex-pods'),2);assert.equal(spent('chain:clonex-pods:'+B),1);
 // A failed read is shared too, is "not checked" for everyone who waited, and is not kept.
 f.state.now=NOW+HOLDING_TTL_MS;f.chain.mode='http';let fail;const wall=new Promise(done=>{fail=done;});f.chain.fetch=async(...a)=>{await wall;return plain(...a);};
 const failing=Array.from({length:12},()=>f.call(CABIN_PATH+'lux',{cookie:TOKEN_B}));for(let i=0;i<20;i++)await turn();fail();
 assert.ok((await Promise.all(failing)).every(r=>r.status===503&&r.body.error==='OWNERSHIP_UNAVAILABLE'));assert.equal(f.chain.reads,3);
 f.chain.mode='ok';f.chain.fetch=plain;assert.equal((await f.call(CABIN_PATH+'lux',{cookie:TOKEN_B})).status,200);assert.equal(f.chain.reads,4);
});
test('finding 2: a wallet past its own share is "not checked" and takes nothing from the budget the holders share',async t=>{const f=await setup(t,{balances:{[W]:[0,0],[B]:[0,1]}});
 const spent=budget(f,key=>key==='chain:clonex-pods:'+W);
 for(let i=0;i<30;i++){const r=await f.call(PODS_PATH);assert.deepEqual([r.status,r.body.checked,r.body.nft],[200,false,{exo:false,lux:false}]);}
 assert.equal((await f.call(CABIN_PATH+'lux')).body.error,'OWNERSHIP_UNAVAILABLE');
 assert.equal(f.chain.reads,0);assert.equal(spent('chain:clonex-pods'),0,'the shared budget was not touched');
 assert.equal((await f.call(CABIN_PATH+'lux',{cookie:TOKEN_B})).status,200,'the holder is served');assert.equal(spent('chain:clonex-pods'),1);
 // The shared budget refused: the wallet's own share was asked first, and the answer is still "not checked".
 const g=await setup(t,{balances:{[W]:[1,1]}}),order=[];g.state.allow=async(scope,key)=>{order.push(scope+' '+key);return key!=='chain:clonex-pods';};
 assert.equal((await g.call(CABIN_PATH+'exo')).status,503);assert.deepEqual(order,['home clonex-pods:ip:1','home chain:clonex-pods:'+W,'code chain:clonex-pods']);assert.equal(g.chain.reads,0);
});
test('finding 2: a read lost with its request holds a waiter only for its own bound, and is replaced once it has aged',async t=>{const f=await setup(t,{balances:{[W]:[1,0]}});
 assert.ok(READING_WAIT_MS>CHAIN_TIMEOUT_MS&&READING_MAX_AGE_MS>READING_WAIT_MS&&READING_MAX_AGE_MS<HOLDING_TTL_MS,'a live read is never taken for a lost one');
 const plain=f.chain.fetch;let started=0;f.chain.fetch=()=>{started++;return new Promise(()=>{});};   // never answers: its request is gone
 void f.call(CABIN_PATH+'exo');while(!started)await turn();
 // The clock is the test's from here; `armed` says when the waiter has set its own timer.
 t.mock.timers.enable({apis:['setTimeout']});const mocked=globalThis.setTimeout;let armed=0,answer=null;
 globalThis.setTimeout=(run,ms,...rest)=>{if(ms===READING_WAIT_MS)armed++;return mocked(run,ms,...rest);};
 try{
  void f.call(CABIN_PATH+'exo').then(r=>{answer=r;});
  for(let i=0;i<500&&!armed;i++)await turn();assert.equal(armed,1,'the waiter set one timer of READING_WAIT_MS');
  t.mock.timers.tick(READING_WAIT_MS-1);for(let i=0;i<20;i++)await turn();assert.equal(answer,null,'still waiting inside the bound');
  t.mock.timers.tick(1);for(let i=0;i<500&&!answer;i++)await turn();
 }finally{globalThis.setTimeout=mocked;t.mock.timers.reset();}
 assert.deepEqual([answer.status,answer.body.error,answer.headers.get('retry-after')],[503,'OWNERSHIP_UNAVAILABLE','30']);assert.equal(started,1,'the waiter did not read again');
 assert.deepEqual(f.served,[],'and "not checked" opened nothing');
 // Once the lost read has aged, the next request starts a new one.
 f.chain.fetch=plain;f.state.now=NOW+READING_MAX_AGE_MS;assert.equal((await f.call(CABIN_PATH+'exo')).status,200);assert.equal(f.chain.reads,1);
});
test('Swarm 6980dc85 finding 1: requests that reach the chain check out of the order they started in still share one read and one kept answer',async t=>{const f=await setup(t,{balances:{[W]:[0,1]}});
 const spent=budget(f),plain=f.chain.fetch;let open;const gate=new Promise(done=>{open=done;});f.chain.fetch=async(...a)=>{await gate;return plain(...a);};
 // A request reads the clock when it starts, then spends its own time in the database before it reaches the chain
 // check. `began` is that first reading; every later reading of the clock is the present, which only moves forward.
 const present={ms:NOW+400};
 const ask=began=>{let first=true;return handleClonePods(new Request(ISSUER+PODS_PATH,{headers:{cookie:SESSION_COOKIE+'='+TOKEN}}),
   {db:f.db,chain:f.chain,cache:f.cache,ready:true,allow:f.state.allow,client:'ip:1',now:()=>{if(first){first=false;return began;}return present.ms;}}).then(r=>r.json());};
 // The newest request is the first to reach the check; requests that started up to 400 ms before it arrive after it.
 const many=[400,0,250,100,300,50,0,400].map(ms=>ask(NOW+ms));for(let i=0;i<20;i++)await turn();open();
 assert.ok((await Promise.all(many)).every(b=>b.signedIn===true&&b.checked===true&&b.nft.lux===true&&b.nft.exo===false),'every request got the one answer');
 assert.equal(f.chain.reads,1,'one chain read');assert.equal(spent('chain:clonex-pods'),1,'one unit of the shared budget');assert.equal(spent('chain:clonex-pods:'+W),1,'one unit of the wallet’s own share');
 // The kept answer is found the same way: a request whose own start is older than the answer still uses it.
 present.ms=NOW+500;assert.ok((await Promise.all([0,100,399,400,450].map(ms=>ask(NOW+ms)))).every(b=>b.checked===true&&b.nft.lux===true));
 assert.equal(f.chain.reads,1,'and no second read');assert.equal(spent('chain:clonex-pods'),1);
 // It still ages, on the clock of the check: 30 s after that read began, the next request reads again.
 present.ms=NOW+400+HOLDING_TTL_MS-1;await ask(present.ms);assert.equal(f.chain.reads,1);
 present.ms=NOW+400+HOLDING_TTL_MS;assert.equal((await ask(present.ms)).nft.lux,true);assert.equal(f.chain.reads,2);
 // A lost read is replaced by the age it has when a request reaches the check, whatever that request's own start was.
 let started=0;f.chain.fetch=()=>{started++;return new Promise(()=>{});};present.ms=NOW+400+3*HOLDING_TTL_MS;void ask(present.ms);while(!started)await turn();
 f.chain.fetch=plain;const began=present.ms;present.ms+=READING_MAX_AGE_MS;
 assert.equal((await ask(began)).checked,true,'started before the lost read had aged, reached the check after');assert.equal(f.chain.reads,3);
});
test('finding 2: the read is handed to the request’s waitUntil and never rejects',async t=>{const f=await setup(t,{balances:{[W]:[1,0]}});
 for(const mode of ['ok','http']){f.chain.mode=mode;const kept=[];
  const r=await handleClonePods(new Request(ISSUER+PODS_PATH,{headers:{cookie:SESSION_COOKIE+'='+TOKEN}}),{db:f.db,chain:f.chain,cache:new Map(),now:()=>NOW,ready:true,waitUntil:p=>kept.push(p)});
  assert.equal((await r.json()).checked,mode==='ok');assert.equal(kept.length,1);const settled=await kept[0];assert.equal(settled instanceof Error,mode!=='ok');}
 assert.match(readFileSync(new URL('../worker/app.ts',import.meta.url),'utf8'),/handleClonePods\(request,\{[^}]*cache:podHoldings,now,waitUntil,/);
});
const row=(f,product,version,patch={})=>f.db.raw.prepare('INSERT INTO world_gold_products(id,product,version,kind,title,gold,embeo,enabled,created_ms) VALUES(?,?,?,?,?,?,?,?,?)').run(product+':'+version,product,version,patch.kind??'service','x',patch.gold,patch.embeo??null,patch.enabled??1,NOW);
const newest=(f,product)=>({...f.db.raw.prepare('SELECT version,CAST(gold AS TEXT) gold,kind,enabled FROM world_gold_products WHERE product=? ORDER BY version DESC LIMIT 1').get(product)});
test('finding 3: a ship unlock has one price in the database, whoever writes the row; nothing can be written before the release action',async t=>{
 const closed=await setup(t,{release:false});
 await assert.rejects(()=>closed.admin({action:'product',product:LUX.product,kind:'service',title:'early',gold:'1',enabled:true,version:1}));
 await assert.rejects(()=>closed.admin({action:'product',product:EXO.product,kind:'service',title:'early',gold:'600',enabled:false,version:1}));
 assert.throws(()=>row(closed,EXO.product,1,{gold:600}),/CLONEX_POD_PRODUCT_FIXED/);
 assert.equal(closed.db.raw.prepare("SELECT count(*) n FROM world_gold_products WHERE product LIKE 'clonex-%'").get().n,0);
 closed.db.raw.prepare("INSERT INTO clonex_pod_release_actions(id,actor,catalogue,created_ms) VALUES('release-1','authorized-deployment','clonex-pods-1',?)").run(NOW);
 assert.equal(await podsOnSale(closed.db,true),true,'the release action still publishes both');
 const f=await setup(t);
 // The audit's case: the administrator command republishes LUXPOD at 1 GOLD.
 await assert.rejects(()=>f.admin({action:'product',product:LUX.product,kind:'service',title:'x',gold:'1',enabled:true,version:2}));
 await assert.rejects(()=>f.admin({action:'product',product:LUX.product,kind:'service',title:'x',gold:'600',enabled:true,version:2}),undefined,'the other ship’s price is not this ship’s');
 await assert.rejects(()=>f.admin({action:'product',product:EXO.product,kind:'topup',title:'x',gold:'600',embeo:'7',enabled:true,version:2}));
 for(const [product,patch] of [[LUX.product,{gold:1}],[LUX.product,{gold:600}],[LUX.product,{gold:60000}],[EXO.product,{gold:6000}],[EXO.product,{gold:599}],[EXO.product,{gold:600,kind:'topup',embeo:'7'}],[EXO.product,{gold:600,embeo:'7'}],['clonex-spacepod-v1',{gold:600}],['CLONEX-EXOPOD-V1',{gold:600}],['clonex-',{gold:600}]])
  assert.throws(()=>row(f,product,2,patch),/CLONEX_POD_PRODUCT_FIXED/,product+JSON.stringify(patch));
 assert.deepEqual([newest(f,EXO.product),newest(f,LUX.product)],[{version:1,gold:'600',kind:'service',enabled:1},{version:1,gold:'6000',kind:'service',enabled:1}]);assert.equal(await podsOnSale(f.db,true),true);
 for(const p of CLONE_PODS){const id=await f.quote(p.product);assert.equal(String(f.db.raw.prepare('SELECT gold FROM world_gold_links WHERE order_id=?').get(id).gold),p.gold,'quoted at the catalogue price');}
 // Closing and reopening the sale stays possible, at the same price only.
 await f.admin({action:'product',product:LUX.product,kind:'service',title:'closed',gold:'6000',enabled:false,version:2});
 assert.equal(await podsOnSale(f.db,true),false);await assert.rejects(()=>f.quote(LUX.product),/PRODUCT_UNAVAILABLE/);
 await f.admin({action:'product',product:LUX.product,kind:'service',title:'open',gold:'6000',enabled:true,version:3});assert.equal(await podsOnSale(f.db,true),true);
 await f.admin({action:'product',product:'research',kind:'service',title:'Fixture research',gold:'4',enabled:true,version:2});
});
test('finding 4: the unlock is sold only while the private cabin bucket is bound',async t=>{const f=await setup(t);
 const on={CLONEX_PODS:'enabled',CLONEX_PODS_SALES:'enabled'},bucket={get:async()=>({body:new Response('m').body,size:1})};
 assert.equal(clonePodSales({...on,CLONEX_CABINS:bucket}),true);assert.equal(clonePodSales(on),false,'no bucket: not sold');
 assert.equal(clonePodSales({CLONEX_PODS:'enabled',CLONEX_CABINS:bucket}),false);assert.equal(clonePodSales({CLONEX_PODS_SALES:'enabled',CLONEX_CABINS:bucket}),false);
 // The Worker registers the delivery provider from that rule and nothing else, so quote and pay refuse the products
 // (SERVICE_DELIVERY_UNAVAILABLE) and the page says the sale is closed.
 const app=readFileSync(new URL('../worker/app.ts',import.meta.url),'utf8');
 assert.match(app,/clonePodSales\(env\)\?createClonePodDelivery\(\):undefined/);assert.equal(app.match(/createClonePodDelivery\(\)/g).length,1);
 const pass={limit:async()=>({success:true})},env={DB:f.db,ASSETS:{fetch:async()=>new Response('index')},API_LIMITER:pass,SEAT_LIMITER:pass,AUTH_LIMITER:pass,CHAIN_LIMITER:pass,ECONOMY_LIMITER:pass,ALCHEMY_API_KEY:'k'};
 const w=createWorker({},f.chain.fetch,()=>NOW),get=(path,extra)=>w.fetch(new Request(ISSUER+path,{headers:{cookie:SESSION_COOKIE+'='+TOKEN,'cf-connecting-ip':'203.0.113.9'}}),{...env,...extra},{waitUntil(){}});
 assert.equal((await (await get(PODS_PATH,on)).json()).onSale,false,'both settings on, bucket not bound');
 assert.equal((await (await get(PODS_PATH,{...on,CLONEX_CABINS:bucket})).json()).onSale,true);
 assert.equal((await (await get(PODS_PATH,{CLONEX_PODS:'enabled',CLONEX_CABINS:bucket})).json()).onSale,false);
});
