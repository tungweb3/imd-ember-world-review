import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {decodeFunctionData,encodeFunctionResult,multicall3Abi} from 'viem';
import {fixture,W,B,NOW} from './world-gold-audit5-fixture.mjs';
import {SESSION_COOKIE,sha256} from '../server/auth.ts';
import {reconcileWorldGold} from '../server/world-gold.ts';
import {payEconomyOrderGold} from '../server/economy-ledger.ts';
import {runGoldServiceJobs} from '../server/world-gold-delivery.ts';
import {createClonePodDelivery,handleClonePods,podsHeld,podsDelegated,podsOnSale,podsUnlocked,DELEGATE_V1,DELEGATE_V2,DELEGATIONS_ANSWER_MAX,TOGETHER_MS,OTHER_MS,LOOKUP_MS,FULL_RIGHTS,delegationsTo,LENT_BUDGET,HOLDING_TTL_MS,READING_WAIT_MS,READING_MAX_AGE_MS,READING_DEADLINE_MS,PODS_PATH,CABIN_PATH} from '../server/clone-pods.ts';
import {CHAIN_TIMEOUT_MS,MULTICALL3} from '../server/ownership.ts';
import {CLONE_PODS,CLONE_POD_CONTRACT,clonePodById} from '../src/shared/clonePods.ts';
import {createWorker,clonePodSales} from '../worker/app.ts';

const ISSUER='https://imdember.com',TOKEN='t'.repeat(43),TOKEN_B='u'.repeat(43),EXO=clonePodById('exo'),LUX=clonePodById('lux');
const BALANCES=[{type:'function',name:'balanceOfBatch',stateMutability:'view',inputs:[{name:'accounts',type:'address[]'},{name:'ids',type:'uint256[]'}],outputs:[{name:'',type:'uint256[]'}]}];
// The registries' two lists, as delegate.xyz v2 (getIncomingDelegations) and v1 (getDelegationsByDelegate) return them.
const INCOMING=[{type:'function',name:'getIncomingDelegations',stateMutability:'view',inputs:[{name:'to',type:'address'}],outputs:[{name:'',type:'tuple[]',components:[
 {name:'type_',type:'uint8'},{name:'to',type:'address'},{name:'from',type:'address'},{name:'rights',type:'bytes32'},{name:'contract_',type:'address'},{name:'tokenId',type:'uint256'},{name:'amount',type:'uint256'}]}]}];
const BY_DELEGATE=[{type:'function',name:'getDelegationsByDelegate',stateMutability:'view',inputs:[{name:'delegate',type:'address'}],outputs:[{name:'',type:'tuple[]',components:[
 {name:'type_',type:'uint8'},{name:'vault',type:'address'},{name:'delegate',type:'address'},{name:'contract_',type:'address'},{name:'tokenId',type:'uint256'}]}]}];
const NONE='0x'+'0'.repeat(40),FULL='0x'+'0'.repeat(64),SOME_RIGHTS='0x'+'0'.repeat(63)+'1',OTHER='0x'+'c'.repeat(40),VAULT='0x'+'d'.repeat(40),VAULT2='0x'+'e'.repeat(40);
/** A v2 and a v1 delegation to `to`, the whole wallet unless a patch says otherwise. */
const v2=(to,from,patch={})=>({type_:1,to,from,rights:FULL,contract_:NONE,tokenId:0n,amount:0n,...patch});
const v1=(delegate,vault,patch={})=>({type_:1,vault,delegate,contract_:NONE,tokenId:0n,...patch});
// reads: balance calls to the ship contract; lookups: registry calls (Multicall3); asked: every balance call's accounts and ids.
// mode fails the balance calls, registry fails the registry calls; v2 and v1 hold each wallet's incoming delegations;
// recorded, when set, is returned as the registries' answer as it stands.
function chain(balances){const c={reads:0,lookups:0,calls:[],asked:[],mode:'ok',registry:'ok',recorded:null,balances,v2:{},v1:{},key:'k'};c.fetch=async(url,init)=>{const {method,params}=JSON.parse(init.body);
 assert.equal(method,'eth_call');assert.equal(params[1],'latest');
 const failed=mode=>mode==='http'?new Response('no',{status:500}):mode==='error'?Response.json({jsonrpc:'2.0',id:1,error:{code:3}}):mode==='empty'?Response.json({jsonrpc:'2.0',id:1,result:'0x'}):null;
 if(params[0].to===MULTICALL3){c.lookups++;const down=failed(c.registry);if(down)return down;
  const [calls]=decodeFunctionData({abi:multicall3Abi,data:params[0].data}).args;
  // Both registries in one call; each by itself only after that call had no usable answer. Neither may fail quietly.
  const which=calls.map(x=>x.target.toLowerCase());assert.ok(calls.every(x=>x.allowFailure===false));c.calls.push(which.map(x=>x===DELEGATE_V2?'v2':x===DELEGATE_V1?'v1':x).join('+'));
  assert.ok(['v2+v1','v2','v1'].includes(c.calls.at(-1)),c.calls.at(-1));
  const [to]=calls.map((x,i)=>decodeFunctionData({abi:which[i]===DELEGATE_V2?INCOMING:BY_DELEGATE,data:x.callData}).args[0].toLowerCase());assert.ok(calls.every(x=>x.callData.toLowerCase().includes(to.slice(2))));
  if(c.recorded)return Response.json({jsonrpc:'2.0',id:1,result:c.recorded});
  const a=encodeFunctionResult({abi:INCOMING,functionName:'getIncomingDelegations',result:c.v2[to]??[]}),b=encodeFunctionResult({abi:BY_DELEGATE,functionName:'getDelegationsByDelegate',result:c.v1[to]??[]});
  if(calls.length===1){const alone=c.registry==='one'?[]:c.registry==='refused'?[{success:false,returnData:'0x'}]:[{success:true,returnData:c.registry==='garbled'?'0x1234':which[0]===DELEGATE_V2?a:b}];
   const result=encodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',result:alone});return Response.json({jsonrpc:'2.0',id:1,result:c.registry==='long'?result+'0'.repeat(DELEGATIONS_ANSWER_MAX):result});}
  const out=c.registry==='one'?[{success:true,returnData:a}]:c.registry==='refused'?[{success:true,returnData:a},{success:false,returnData:'0x'}]:c.registry==='garbled'?[{success:true,returnData:'0x1234'},{success:true,returnData:b}]:[{success:true,returnData:a},{success:true,returnData:b}];
  const result=encodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',result:out});
  return Response.json({jsonrpc:'2.0',id:1,result:c.registry==='long'?result+'0'.repeat(DELEGATIONS_ANSWER_MAX):result});}
 c.reads++;assert.equal(params[0].to,CLONE_POD_CONTRACT);
 const down=failed(c.mode);if(down)return down;
 const {args}=decodeFunctionData({abi:BALANCES,data:params[0].data});c.asked.push(args.map(x=>x.map(v=>typeof v==='string'?v.toLowerCase():v)));
 assert.equal(args[0].length,args[1].length);assert.ok(args[1].every(id=>id===1n||id===2n));
 const out=args[0].map((a,i)=>BigInt(c.balances[a.toLowerCase()]?.[Number(args[1][i])-1]??0));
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
  assert.deepEqual(f.chain.asked[0],[[W,W],[1n,2n]],'the first balance call asks the wallet itself, for both ships');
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
test('finding 2: requests for one wallet that arrive together share one chain read, one lookup of its vaults, and one unit of the budget for each',async t=>{const f=await setup(t,{balances:{[W]:[0,0],[B]:[0,1]}});
 const spent=budget(f),plain=f.chain.fetch;let open;const gate=new Promise(done=>{open=done;});f.chain.fetch=async(...a)=>{await gate;return plain(...a);};
 // 180 requests of the audit's reproduction, while the first read has not answered yet.
 const many=Array.from({length:180},(_,i)=>f.call(i%2?PODS_PATH:CABIN_PATH+'lux'));for(let i=0;i<20;i++)await turn();open();
 const answers=await Promise.all(many);
 assert.ok(answers.every((r,i)=>i%2?r.status===200&&r.body.checked===true&&r.body.nft.lux===false:r.status===403),'every request got the one answer');
 assert.equal(f.chain.reads,1);assert.equal(spent('chain:clonex-pods'),1,'one unit of the shared budget');assert.equal(spent('chain:clonex-pods:'+W),1,'one unit of the wallet’s own share');
 // W holds neither ship, so its read is followed by one lookup of the vaults that delegated to it (2026-12-23). The
 // lookup has a budget of its own: one unit of each there too, for the 180 requests.
 assert.deepEqual([f.chain.lookups,spent(LENT_BUDGET),spent(LENT_BUDGET+':'+W)],[1,1,1]);
 for(let i=0;i<5;i++)await f.call(PODS_PATH);assert.equal(f.chain.reads,1,'and the answer is reused for 30 s');assert.deepEqual([f.chain.lookups,spent(LENT_BUDGET)],[1,1],'the lookup’s too');
 // Another wallet is a read of its own, with its own share.
 assert.equal((await f.call(CABIN_PATH+'lux',{cookie:TOKEN_B})).status,200);assert.equal(f.chain.reads,2);assert.equal(spent('chain:clonex-pods'),2);assert.equal(spent('chain:clonex-pods:'+B),1);
 assert.deepEqual([f.chain.lookups,spent(LENT_BUDGET),spent(LENT_BUDGET+':'+B)],[1,1,0],'B holds the ship it asked for: its vaults are not looked up');
 // A failed read is shared too, is "not checked" for everyone who waited, and is not kept.
 f.state.now=NOW+HOLDING_TTL_MS;f.chain.mode='http';let fail;const wall=new Promise(done=>{fail=done;});f.chain.fetch=async(...a)=>{await wall;return plain(...a);};
 const failing=Array.from({length:12},()=>f.call(CABIN_PATH+'lux',{cookie:TOKEN_B}));for(let i=0;i<20;i++)await turn();fail();
 assert.ok((await Promise.all(failing)).every(r=>r.status===503&&r.body.error==='OWNERSHIP_UNAVAILABLE'));assert.equal(f.chain.reads,3);
 f.chain.mode='ok';f.chain.fetch=plain;assert.equal((await f.call(CABIN_PATH+'lux',{cookie:TOKEN_B})).status,200);assert.equal(f.chain.reads,4);assert.equal(f.chain.lookups,1);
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
 assert.deepEqual([f.chain.lookups,spent(LENT_BUDGET),spent(LENT_BUDGET+':'+W)],[1,1,1],'and one lookup of its vaults for the ship it does not hold, from the lookups’ own budget');
 // The kept answer is found the same way: a request whose own start is older than the answer still uses it.
 present.ms=NOW+500;assert.ok((await Promise.all([0,100,399,400,450].map(ms=>ask(NOW+ms)))).every(b=>b.checked===true&&b.nft.lux===true));
 assert.equal(f.chain.reads,1,'and no second read');assert.equal(spent('chain:clonex-pods'),1);assert.deepEqual([f.chain.lookups,spent(LENT_BUDGET)],[1,1]);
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
  // W holds EXOPOD only. Its read answers, so LUXPOD is looked up: a second read, handed over the same way. A read
  // that fails is the only one.
  assert.equal((await r.json()).checked,mode==='ok');assert.equal(kept.length,mode==='ok'?2:1);for(const p of kept)assert.equal((await p) instanceof Error,mode!=='ok');}
 // The lookup fails on its own: it settles with its error too, and never rejects.
 f.chain.mode='ok';f.chain.registry='http';const kept=[];
 const r=await handleClonePods(new Request(ISSUER+PODS_PATH,{headers:{cookie:SESSION_COOKIE+'='+TOKEN}}),{db:f.db,chain:f.chain,cache:new Map(),now:()=>NOW,ready:true,waitUntil:p=>kept.push(p)});
 assert.deepEqual([(await r.json()).checked,kept.length],[false,2]);assert.deepEqual([(await kept[0]) instanceof Error,(await kept[1]) instanceof Error],[false,true]);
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

// ---- Swarm audit e9fa8dda (2026-12-23) ----
test('Swarm e9fa8dda finding 5: a read that was replaced, or is past its deadline, spends and reads nothing more and keeps nothing',async t=>{const f=await setup(t,{balances:{[W]:[0,1]}});
 assert.ok(READING_DEADLINE_MS>CHAIN_TIMEOUT_MS&&READING_DEADLINE_MS<READING_MAX_AGE_MS,'a read has settled before the age at which it is presumed lost');
 const OWN='chain:clonex-pods:'+W,SHARED='chain:clonex-pods';
 // 1. The audit's reproduction: request A's own limiter call stalls, and the clock passes READING_MAX_AGE_MS.
 const spent=new Map(),count=key=>spent.get(key)??0;let release,stalled=0;
 f.state.allow=(scope,key)=>{spent.set(key,count(key)+1);if(key===OWN&&count(key)===1){stalled++;return new Promise(done=>{release=done;});}return Promise.resolve(true);};
 const a=f.call(PODS_PATH);while(!stalled)await turn();
 assert.deepEqual([f.chain.reads,count(OWN),count(SHARED)],[0,1,0]);
 f.state.now=NOW+READING_MAX_AGE_MS;const b=await f.call(PODS_PATH);
 assert.deepEqual([b.body.checked,b.body.nft],[true,{exo:false,lux:true}]);
 // (The newer read is followed by the lookup for EXOPOD, which W does not hold. It has a budget of its own: nothing
 // more is spent here.)
 assert.deepEqual([f.chain.reads,f.chain.lookups,count(OWN),count(SHARED)],[1,1,2,1]);assert.equal(f.cache.get(W).at,NOW+READING_MAX_AGE_MS);
 // A's limiter answers at last. A was replaced: it takes nothing from the shared budget, does not read the chain, is
 // answered "not checked", and leaves the kept answer and its stamp alone.
 release(true);const late=await a;assert.deepEqual([late.status,late.body.checked,late.body.nft],[200,false,{exo:false,lux:false}]);
 assert.deepEqual([f.chain.reads,f.chain.lookups,count(OWN),count(SHARED)],[1,1,2,1]);assert.equal(f.cache.get(W).at,NOW+READING_MAX_AGE_MS,'the newer stamp stays');
 // So the kept answer lives its 30 s from the newer read: no third read inside them.
 f.state.now=NOW+HOLDING_TTL_MS;assert.equal((await f.call(PODS_PATH)).body.nft.lux,true);assert.equal(f.chain.reads,1);
 f.state.now=NOW+READING_MAX_AGE_MS+HOLDING_TTL_MS-1;await f.call(PODS_PATH);assert.equal(f.chain.reads,1);
 f.state.now=NOW+READING_MAX_AGE_MS+HOLDING_TTL_MS;await f.call(PODS_PATH);assert.equal(f.chain.reads,2);
 // The same when the stalled call is the second one, for the shared budget: that unit was already asked for, but the
 // replaced read goes no further, so the chain is read once, by the newer read.
 const k=await setup(t,{balances:{[W]:[1,0]}}),used=new Map(),n=key=>used.get(key)??0;let letGo,held=0;
 k.state.allow=(scope,key)=>{used.set(key,n(key)+1);if(key===SHARED&&n(key)===1){held++;return new Promise(done=>{letGo=done;});}return Promise.resolve(true);};
 const stuck=k.call(PODS_PATH);while(!held)await turn();assert.deepEqual([k.chain.reads,n(OWN),n(SHARED)],[0,1,1]);
 k.state.now=NOW+READING_MAX_AGE_MS;assert.deepEqual((await k.call(PODS_PATH)).body.nft,{exo:true,lux:false});assert.deepEqual([k.chain.reads,k.chain.lookups,n(OWN),n(SHARED)],[1,1,2,2]);
 letGo(true);assert.equal((await stuck).body.checked,false);assert.deepEqual([k.chain.reads,k.chain.lookups,n(OWN),n(SHARED)],[1,1,2,2],'no chain read by the replaced read');
 assert.equal(k.cache.get(W).at,NOW+READING_MAX_AGE_MS);

 // 2. Replaced while its chain call is still out: it answers its own request, and its late answer is not written
 //    over the newer one.
 const g=await setup(t,{balances:{[W]:[1,0]}}),plain=g.chain.fetch;let open,out=0;
 g.chain.fetch=(...x)=>out++?plain(...x):new Promise(done=>{open=()=>done(plain(...x));});
 const first=g.call(PODS_PATH);while(!out)await turn();
 g.state.now=NOW+READING_MAX_AGE_MS;g.chain.balances={[W]:[1,1]};
 assert.deepEqual((await g.call(PODS_PATH)).body.nft,{exo:true,lux:true});assert.equal(g.cache.get(W).at,NOW+READING_MAX_AGE_MS);
 g.chain.balances={[W]:[1,0]};open();assert.deepEqual((await first).body.nft,{exo:true,lux:false},'the replaced read still answers the request that started it');
 assert.deepEqual([g.cache.get(W).at,g.cache.get(W).held],[NOW+READING_MAX_AGE_MS,{exo:true,lux:true}],'but the kept answer is the newer read\u2019s');

 // 3. The deadline, on the test's timers: a limiter call that never answers.
 const h=await setup(t,{balances:{[W]:[0,1]}});let asked=0,unstick;
 h.state.allow=(scope,key)=>key===OWN&&!asked++?new Promise(done=>{unstick=done;}):Promise.resolve(true);
 t.mock.timers.enable({apis:['setTimeout']});
 try{
  let answer=null;void h.call(CABIN_PATH+'lux').then(r=>{answer=r;});
  for(let i=0;i<500&&!asked;i++)await turn();assert.equal(asked,1);
  t.mock.timers.tick(READING_DEADLINE_MS-1);for(let i=0;i<20;i++)await turn();assert.equal(answer,null,'inside the deadline the request still waits');
  t.mock.timers.tick(1);for(let i=0;i<500&&!answer;i++)await turn();
  assert.deepEqual([answer.status,answer.body.error,answer.headers.get('retry-after')],[503,'OWNERSHIP_UNAVAILABLE','30']);assert.equal(h.chain.reads,0);assert.deepEqual(h.served,[]);
  // The read is over, not merely old: on the same clock the wallet's next request starts its own and is answered.
  assert.equal((await h.call(CABIN_PATH+'lux')).status,200);assert.equal(h.chain.reads,1);
  // The stalled call answers after all: the old read is past its deadline and does not go on to the chain.
  unstick(true);for(let i=0;i<50;i++)await turn();assert.equal(h.chain.reads,1);
 }finally{t.mock.timers.reset();}
});

// ---- Delegated wallets (owner 2026-12-23: 「delegate 錢包的支援也幫我加上去」) ----
test('delegated wallets: a vault that delegated to the signed-in wallet opens the ships that vault holds',async t=>{
 // [what the registries list for W, the vaults' balances, the ships lent, the balance call that is made]
 const POD=CLONE_POD_CONTRACT,cases=[
  ['v2 whole wallet',{v2:[v2(W,VAULT)]},{[VAULT]:[0,1]},['lux'],[[VAULT,VAULT],[1n,2n]]],
  ['v2 the ship contract',{v2:[v2(W,VAULT,{type_:2,contract_:POD})]},{[VAULT]:[2,1]},['exo','lux'],[[VAULT,VAULT],[1n,2n]]],
  ['v2 another contract',{v2:[v2(W,VAULT,{type_:2,contract_:OTHER})]},{[VAULT]:[1,1]},[],null],
  ['v2 one token, #1',{v2:[v2(W,VAULT,{type_:5,contract_:POD,tokenId:1n,amount:1n})]},{[VAULT]:[1,1]},['exo'],[[VAULT],[1n]]],
  ['v2 one token, #2',{v2:[v2(W,VAULT,{type_:5,contract_:POD,tokenId:2n,amount:3n})]},{[VAULT]:[1,1]},['lux'],[[VAULT],[2n]]],
  ['v2 one token, none of it',{v2:[v2(W,VAULT,{type_:5,contract_:POD,tokenId:2n,amount:0n})]},{[VAULT]:[1,1]},[],null],
  ['v2 one token of another contract',{v2:[v2(W,VAULT,{type_:5,contract_:OTHER,tokenId:2n,amount:1n})]},{[VAULT]:[1,1]},[],null],
  ['v2 a token id that is no ship',{v2:[v2(W,VAULT,{type_:5,contract_:POD,tokenId:3n,amount:1n})]},{[VAULT]:[1,1]},[],null],
  ['v2 ERC-721 and ERC-20 kinds',{v2:[v2(W,VAULT,{type_:3,contract_:POD,tokenId:1n}),v2(W,VAULT,{type_:4,contract_:POD,amount:5n})]},{[VAULT]:[1,1]},[],null],
  ['v2 no kind',{v2:[v2(W,VAULT,{type_:0})]},{[VAULT]:[1,1]},[],null],
  ['v2 limited to named rights',{v2:[v2(W,VAULT,{rights:SOME_RIGHTS}),v2(W,VAULT,{type_:2,contract_:POD,rights:SOME_RIGHTS})]},{[VAULT]:[1,1]},[],null],
  ['v2 an entry for another wallet',{v2:[v2(B,VAULT)]},{[VAULT]:[1,1]},[],null],
  ['v1 whole wallet',{v1:[v1(W,VAULT)]},{[VAULT]:[1,0]},['exo'],[[VAULT,VAULT],[1n,2n]]],
  ['v1 the ship contract',{v1:[v1(W,VAULT,{type_:2,contract_:POD})]},{[VAULT]:[0,4]},['lux'],[[VAULT,VAULT],[1n,2n]]],
  ['v1 another contract',{v1:[v1(W,VAULT,{type_:2,contract_:OTHER})]},{[VAULT]:[1,1]},[],null],
  ['v1 one token, #2',{v1:[v1(W,VAULT,{type_:3,contract_:POD,tokenId:2n})]},{[VAULT]:[1,1]},['lux'],[[VAULT],[2n]]],
  ['v1 one token of another contract',{v1:[v1(W,VAULT,{type_:3,contract_:OTHER,tokenId:2n})]},{[VAULT]:[1,1]},[],null],
  ['v1 no kind, and a kind v1 does not have',{v1:[v1(W,VAULT,{type_:0}),v1(W,VAULT,{type_:5,contract_:POD,tokenId:1n})]},{[VAULT]:[1,1]},[],null],
  ['v1 an entry for another wallet',{v1:[v1(B,VAULT)]},{[VAULT]:[1,1]},[],null],
  ['a vault that holds nothing',{v2:[v2(W,VAULT)],v1:[v1(W,VAULT2)]},{},[],[[VAULT,VAULT,VAULT2,VAULT2],[1n,2n,1n,2n]]],
  ['two vaults, one ship each',{v1:[v1(W,VAULT)],v2:[v2(W,VAULT2)]},{[VAULT]:[1,0],[VAULT2]:[0,1]},['exo','lux'],[[VAULT2,VAULT2,VAULT,VAULT],[1n,2n,1n,2n]]],
  ['one vault in both registries is asked once',{v2:[v2(W,VAULT),v2(W,VAULT,{type_:2,contract_:POD})],v1:[v1(W,VAULT),v1(W,VAULT,{type_:3,contract_:POD,tokenId:1n})]},{[VAULT]:[0,1]},['lux'],[[VAULT,VAULT],[1n,2n]]],
  ['the wallet named as its own vault',{v2:[v2(W,W)],v1:[v1(W,W)]},{[W]:[1,1]},[],null],
  ['nothing delegated',{},{[VAULT]:[1,1]},[],null]];
 for(const [name,lists,balances,open,asked] of cases){
  const f=await setup(t,{balances});f.chain.v2[W]=lists.v2??[];f.chain.v1[W]=lists.v1??[];
  const lent={exo:open.includes('exo'),lux:open.includes('lux')};
  assert.deepEqual(await podsDelegated(f.chain,W),lent,name);assert.deepEqual(f.chain.asked,asked?[asked]:[],name+': the vaults asked');
  if(balances[W])continue;   // the routes below are for a wallet that holds neither ship itself
  f.chain.asked.length=0;const r=await f.call(PODS_PATH);assert.deepEqual([r.status,r.body.signedIn,r.body.checked,r.body.nft,r.body.gold],[200,true,true,lent,{exo:false,lux:false}],name);
  for(const p of CLONE_PODS){const c=await f.call(CABIN_PATH+p.id);assert.equal(c.status,open.includes(p.id)?200:403,name+' '+p.id);if(c.status!==200)assert.equal(c.body.error,'POD_LOCKED');}
  assert.deepEqual(f.served,open.map(id=>clonePodById(id).object),name+': a refused cabin never touches the store');
  // Another signed-in wallet gets nothing from W's vaults.
  for(const p of CLONE_PODS)assert.equal((await f.call(CABIN_PATH+p.id,{cookie:TOKEN_B})).status,403,name+' other wallet');
 }
});
test('delegated wallets: the two registries are asked in one call, at the addresses of delegate.xyz on mainnet',async t=>{const f=await setup(t);
 assert.deepEqual([DELEGATE_V2,DELEGATE_V1,MULTICALL3.toLowerCase()],['0x00000000000000447e69651d841bd8d104bed493','0x00000000000076a84fef008cdabe6409d2fe638b','0xca11bde05977b3631167028862be2a173976ca11']);
 assert.deepEqual(await podsDelegated(f.chain,W.toUpperCase().replace('0X','0x')),{exo:false,lux:false});assert.deepEqual([f.chain.lookups,f.chain.reads],[1,0],'no delegation: one call, and no balance is read');
 f.chain.v2[W]=[v2(W,VAULT)];f.chain.balances[VAULT]=[1,1];assert.deepEqual(await podsDelegated(f.chain,W),{exo:true,lux:true});assert.deepEqual([f.chain.lookups,f.chain.reads],[2,1],'with a delegation: one more call for the balances');
});
test('delegated wallets: a ship the wallet holds itself never waits for the registries',async t=>{const f=await setup(t,{balances:{[W]:[1,0],[B]:[1,1],[VAULT]:[0,1]}});f.chain.v2[W]=[v2(W,VAULT)];
 for(const registry of ['http','error','empty','one','refused','garbled','long']){f.chain.registry=registry;f.cache.clear();
  await assert.rejects(()=>podsDelegated(f.chain,W),/OWNERSHIP_UNAVAILABLE/,registry);
  // The ship it holds opens, and the registries are not asked for it.
  f.chain.lookups=0;assert.equal((await f.call(CABIN_PATH+'exo')).status,200,registry);assert.equal(f.chain.lookups,0,registry);
  // The other one is "not checked": never refused as not held, never opened, and the page is told so (it then offers no sale).
  const c=await f.call(CABIN_PATH+'lux');assert.deepEqual([c.status,c.body.error,c.headers.get('retry-after')],[503,'OWNERSHIP_UNAVAILABLE','30'],registry);
  const r=await f.call(PODS_PATH);assert.deepEqual([r.status,r.body.checked,r.body.nft],[200,false,{exo:true,lux:false}],registry);
  // A wallet that holds both is not looked up at all.
  f.chain.lookups=0;const b=await f.call(PODS_PATH,{cookie:TOKEN_B});assert.deepEqual([b.body.checked,b.body.nft,f.chain.lookups],[true,{exo:true,lux:true},0],registry);}
 assert.deepEqual(f.served,Array(7).fill(EXO.object),'only the ship W holds itself was ever served');
 // A failed lookup is not kept: once the registries answer, the next request reads them and the vault's ship opens.
 f.chain.registry='ok';const r=await f.call(PODS_PATH);assert.deepEqual([r.body.checked,r.body.nft],[true,{exo:true,lux:true}]);assert.equal((await f.call(CABIN_PATH+'lux')).status,200);
 // An answer longer than the bound is refused before anything is decoded or any vault asked.
 const g=await setup(t,{balances:{[VAULT]:[1,1]}});g.chain.v2[W]=[v2(W,VAULT)];g.chain.registry='long';
 await assert.rejects(()=>podsDelegated(g.chain,W),/OWNERSHIP_UNAVAILABLE/);assert.deepEqual([g.chain.calls,g.chain.reads],[['v2+v1','v2','v1'],0]);
 // The vaults' balances failing is "not checked" as well.
 g.chain.registry='ok';for(const mode of ['http','error','empty','short']){g.chain.mode=mode;await assert.rejects(()=>podsDelegated(g.chain,W),/OWNERSHIP_UNAVAILABLE/,mode);}
});
// Swarm 664aa0be finding 4: anyone can send a wallet delegations, and only the sender can take them back.
const spam=(n,wrap,patch)=>Array.from({length:n},(_,i)=>wrap(W,OTHER,{type_:2,contract_:'0x'+(i+1).toString(16).padStart(40,'0'),...patch}));
test('delegated wallets: delegations sent to a wallet to fill the registries’ answer do not close the ships its vaults lend',async t=>{
 // The report's case: 560 rights-limited v2 delegations. A vault in v1 still opens its ship; one in v2 is "not checked".
 {const f=await setup(t,{balances:{[VAULT]:[1,0]}});f.chain.v2[W]=spam(560,v2,{rights:SOME_RIGHTS});f.chain.v1[W]=[v1(W,VAULT)];
  assert.deepEqual(await podsDelegated(f.chain,W),{exo:true,lux:false,partial:true});assert.equal((await f.call(CABIN_PATH+'exo')).status,200);
  f.chain.v1[W]=[];f.chain.v2[W].push(v2(W,VAULT));f.state.now=NOW+HOLDING_TTL_MS;assert.equal((await f.call(CABIN_PATH+'exo')).body.error,'OWNERSHIP_UNAVAILABLE');assert.equal((await f.call(PODS_PATH)).body.checked,false);
  // Fewer than the bound: a whole answer.
  f.chain.v2[W]=[...spam(500,v2,{rights:SOME_RIGHTS}),v2(W,VAULT)];f.chain.calls.length=0;assert.deepEqual(await podsDelegated(f.chain,W),{exo:true,lux:false});assert.deepEqual(f.chain.calls,['v2+v1']);}
 // Past the bound of one registry: the other one's vaults still count, and only what they do not lend is "not checked".
 const v2Entry=7*64,v1Entry=5*64;
 for(const [full,other,n] of [['v2','v1',Math.ceil(DELEGATIONS_ANSWER_MAX/v2Entry)],['v1','v2',Math.ceil(DELEGATIONS_ANSWER_MAX/v1Entry)]]){
  const f=await setup(t,{balances:{[VAULT]:[1,0]}});f.chain[full][W]=spam(n,full==='v2'?v2:v1,{});f.chain[other][W]=[(other==='v2'?v2:v1)(W,VAULT)];
  assert.deepEqual(await podsDelegated(f.chain,W),{exo:true,lux:false,partial:true},full);assert.deepEqual([f.chain.calls,f.chain.reads],[['v2+v1','v2','v1'],1],full);
  assert.equal((await f.call(CABIN_PATH+'exo')).status,200,full);
  const c=await f.call(CABIN_PATH+'lux');assert.deepEqual([c.status,c.body.error,c.headers.get('retry-after')],[503,'OWNERSHIP_UNAVAILABLE','30'],full);
  const r=await f.call(PODS_PATH);assert.deepEqual([r.status,r.body.checked,r.body.nft],[200,false,{exo:true,lux:false}],full+': the page is told the other ship was not checked');
  // A vault that sold the ship lends nothing, and nothing is claimed to have been checked.
  f.chain.balances[VAULT]=[0,0];f.state.now=NOW+HOLDING_TTL_MS;assert.equal((await f.call(CABIN_PATH+'exo')).status,503,full);
  // Both ships lent: everything asked is answered.
  f.chain.balances[VAULT]=[1,1];f.state.now=NOW+2*HOLDING_TTL_MS;const both=await f.call(PODS_PATH);assert.deepEqual([both.body.checked,both.body.nft],[true,{exo:true,lux:true}],full);
  assert.deepEqual(f.served,[EXO.object],full);
  // Replaced after the first call, the lookup asks neither registry again.
  f.chain.calls.length=0;await assert.rejects(()=>podsDelegated(f.chain,W,()=>true),/OWNERSHIP_UNAVAILABLE/);assert.deepEqual(f.chain.calls,['v2+v1'],full);}
 // Each short enough by itself but too long together: only the shorter is read, so that both never cost more than one bound.
 const g=await setup(t,{balances:{[VAULT]:[0,1],[VAULT2]:[1,0]}});g.chain.v2[W]=[...spam(400,v2,{}),v2(W,VAULT2)];g.chain.v1[W]=[...spam(400,v1,{}),v1(W,VAULT)];
 assert.deepEqual(await podsDelegated(g.chain,W),{exo:false,lux:true,partial:true});assert.deepEqual(g.chain.calls,['v2+v1','v2','v1']);
 g.chain.v1[W]=[...spam(700,v1,{}),v1(W,VAULT)];assert.deepEqual(await podsDelegated(g.chain,W),{exo:true,lux:false,partial:true});
});
test('Swarm 938cc3d8 finding 1: the longest answer that is decoded costs well under the Worker’s CPU a request',async t=>{
 const cpu=Number(/"cpu_ms"\s*:\s*(\d+)/.exec(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'))[1]);assert.equal(cpu,50);
 // The first decoding in a fresh isolate is several times the later ones: 38 ms was measured at this bound, 59 ms at 450,000.
 assert.ok(DELEGATIONS_ANSWER_MAX<=250_000);
 const f=await setup(t);f.chain.v2[W]=spam(550,v2,{});let best=Infinity,length=0;const plain=f.chain.fetch;let kept;
 f.chain.fetch=async(url,init)=>{kept??=await (await plain(url,init)).text();length=kept.length;return new Response(kept);};
 for(let i=0;i<8;i++){const at=performance.now();assert.deepEqual(await podsDelegated(f.chain,W),{exo:false,lux:false});best=Math.min(best,performance.now()-at);}
 assert.ok(length>DELEGATIONS_ANSWER_MAX*.95&&length<=DELEGATIONS_ANSWER_MAX+100,String(length));assert.ok(best<cpu/2,best+' ms');
});
test('Swarm 938cc3d8 finding 2: whatever way the joint call fails, each registry is asked by itself',async t=>{
 for(const [name,answer] of [['http',()=>new Response('no',{status:503})],['too large',()=>new Response('no',{status:413})],['not json',()=>new Response('<html>')],['network',()=>{throw new TypeError('fetch failed');}],['error',()=>Response.json({jsonrpc:'2.0',id:1,error:{code:-32000}})],['no result',()=>Response.json({jsonrpc:'2.0',id:1})]]){
  const f=await setup(t,{balances:{[VAULT]:[1,0],[VAULT2]:[0,1]}});f.chain.v1[W]=[v1(W,VAULT)];f.chain.v2[W]=[v2(W,VAULT2)];const plain=f.chain.fetch;let first=true;
  f.chain.fetch=async(url,init)=>{if(first){first=false;return answer();}return plain(url,init);};
  assert.deepEqual(await podsDelegated(f.chain,W),{exo:true,lux:true},name);assert.deepEqual([f.chain.calls,f.chain.reads],[['v2','v1'],1],name);}
});
test('Swarm 938cc3d8 findings 2 and 3: a joint call that hangs, then one registry that hangs, still leave time for the other’s vaults',async t=>{
 for(const [hung,other] of [['v2','v1'],['v1','v2']]){
  const f=await setup(t,{balances:{[VAULT]:[1,0]}});f.chain[other][W]=[(other==='v2'?v2:v1)(W,VAULT)];
  const plain=f.chain.fetch,asked=[];f.chain.fetch=(url,init)=>{const {to,data}=JSON.parse(init.body).params[0];if(to!==MULTICALL3)return plain(url,init);
   const which=decodeFunctionData({abi:multicall3Abi,data}).args[0].map(x=>x.target.toLowerCase()===DELEGATE_V2?'v2':'v1').join('+');asked.push(which);return which===other?plain(url,init):new Promise(()=>{});};
  const until=async done=>{for(let i=0;i<500&&!done();i++)await turn();};
  t.mock.timers.enable({apis:['setTimeout']});
  try{
   let answer=null;void f.call(CABIN_PATH+'exo').then(r=>{answer=r;});await until(()=>asked.length);
   t.mock.timers.tick(TOGETHER_MS-1);await until(()=>false);assert.deepEqual(asked,['v2+v1'],'the joint call has its own time');
   t.mock.timers.tick(1);await until(()=>asked.length===3);assert.deepEqual(asked,['v2+v1','v2','v1']);await until(()=>false);
   // The joint call may still bring both lists (cb007014 finding 2), so half an answer waits for the end of the lookup.
   t.mock.timers.tick(LOOKUP_MS-TOGETHER_MS-1);await until(()=>false);assert.equal(answer,null);assert.equal(f.chain.reads,1,'only its own ships were read so far');
   t.mock.timers.tick(1);await until(()=>answer);assert.equal(answer.status,200,hung+' hangs');assert.ok(LOOKUP_MS<=READING_DEADLINE_MS-2_000,'time is left for the balances');
  }finally{t.mock.timers.reset();}
 }
});
/** podsDelegated on a mocked clock: `on(which)` gives each call's delay and answer ('v2+v1','v2','v1','balances'; null: the usual one). */
async function timed(t,f,on,end=20_000){
 const plain=f.chain.fetch,asked=[],TICK=100;let now=0;
 t.mock.timers.enable({apis:['setTimeout']});
 try{
  f.chain.fetch=async(url,init)=>{const {to,data}=JSON.parse(init.body).params[0];
   const which=to!==MULTICALL3?'balances':decodeFunctionData({abi:multicall3Abi,data}).args[0].map(x=>x.target.toLowerCase()===DELEGATE_V2?'v2':'v1').join('+');
   asked.push([which,now]);const [ms,answer]=on(which);if(ms)await new Promise(done=>setTimeout(done,ms));return answer?answer():plain(url,init);};
  let out=null;void podsDelegated(f.chain,W).then(r=>{out={ms:now,r};},e=>{out={ms:now,r:e.message};});
  for(let i=0;i<20;i++)await turn();
  while(!out&&now<end){now+=TICK;t.mock.timers.tick(TICK);for(let i=0;i<20;i++)await turn();}
  return {...out,asked};
 }finally{t.mock.timers.reset();f.chain.fetch=plain;}
}
const REFUSED=()=>Response.json({jsonrpc:'2.0',id:1,error:{code:-32000}}),lists=(...l)=>()=>Response.json({jsonrpc:'2.0',id:1,result:encodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',result:l.map(returnData=>({success:true,returnData}))})});
test('Swarm cb007014 finding 1: an answer that cannot be read as a list is no answer, and does not hurry or hide the other registry',async t=>{
 const setting=async()=>{const f=await setup(t,{balances:{[VAULT]:[1,0]}});f.chain.v1[W]=[v1(W,VAULT)];return f;},good={exo:true,lux:false,partial:true};
 const word=n=>n.toString(16).padStart(64,'0'),whole=encodeFunctionResult({abi:INCOMING,functionName:'getIncomingDelegations',result:[v2(W,VAULT)]});
 for(const bad of [()=>Response.json({jsonrpc:'2.0',id:1,result:'0x'}),lists('0x'),lists('0x1234'),lists('0x'+word(32)+word(3)),lists('0x'+word(64)+word(0)),lists('0x'+word(32)+'f'.repeat(64)),lists(whole.slice(0,-2)),lists(whole.slice(0,-2)+'zz'),lists()]){
  // v2 answers at once with something that is no list; v1 needs 2 s, longer than OTHER_MS.
  const r=await timed(t,await setting(),w=>w==='v2+v1'?[0,REFUSED]:w==='v2'?[0,bad]:w==='v1'?[2_000]:[0]);assert.deepEqual([r.r,r.ms],[good,2_000]);
 }
 // The joint answer has one good list and one that is none: each registry is asked by itself.
 const f=await setting();f.chain.v2[W]=[v2(W,VAULT)];const list=encodeFunctionResult({abi:INCOMING,functionName:'getIncomingDelegations',result:f.chain.v2[W]});
 const r=await timed(t,f,w=>w==='v2+v1'?[0,lists(list,'0x')]:w==='v1'?[0,REFUSED]:[0]);assert.deepEqual([r.r,r.asked.map(x=>x[0])],[good,['v2+v1','v2','v1','balances']]);
});
test('Swarm cb007014 finding 2: a slow chain that answers the joint call within its own time still opens the ship before the deadline',async t=>{
 for(const ms of [4_900,5_100,5_500,6_000,6_400]){
  const f=await setup(t,{balances:{[VAULT]:[1,1]}});f.chain.v2[W]=[v2(W,VAULT)];
  const r=await timed(t,f,()=>[ms]);assert.deepEqual([r.r,r.ms],[{exo:true,lux:true},2*ms],'every call takes '+ms);assert.ok(r.ms<READING_DEADLINE_MS);
 }
 // The joint answer is on its way and has both lists: half of them, from the calls beside it, is not taken instead.
 const f=await setup(t,{balances:{[VAULT]:[1,0],[VAULT2]:[0,1]}});f.chain.v2[W]=[v2(W,VAULT)];f.chain.v1[W]=[v1(W,VAULT2)];
 for(const other of [[60_000],[0,REFUSED]]){const r=await timed(t,f,w=>w==='v2+v1'?[8_000]:w==='v1'?other:[0]);assert.deepEqual([r.r,r.ms],[{exo:true,lux:true},8_000]);}
 // Both single answers are whole before the joint one: they are taken.
 const both=await timed(t,f,w=>w==='v2+v1'?[9_000]:[300]);assert.deepEqual([both.r,both.ms],[{exo:true,lux:true},TOGETHER_MS+600]);
 // Nothing ever answers: the lookup ends by itself, with time left before the deadline.
 const none=await timed(t,f,()=>[60_000]);assert.deepEqual([none.r,none.ms],['OWNERSHIP_UNAVAILABLE',LOOKUP_MS]);assert.ok(LOOKUP_MS<READING_DEADLINE_MS);
});
test('Swarm cb007014 finding 7: the lists are read as viem reads them, without hashing an address for each record',async t=>{
 let seed=7;const rnd=n=>(seed=seed*48271%2147483647)%n,hex=n=>Array.from({length:n},()=>rnd(16).toString(16)).join(''),big=()=>BigInt('0x'+hex(64));
 const f=await setup(t);
 for(const n of [0,1,2,37]){
  const a=Array.from({length:n},()=>({type_:rnd(256),to:rnd(2)?W:'0x'+hex(40),from:'0x'+hex(40),rights:rnd(2)?FULL_RIGHTS:'0x'+hex(64),contract_:'0x'+hex(40),tokenId:big(),amount:big()}));
  const b=Array.from({length:n},()=>({type_:rnd(256),vault:'0x'+hex(40),delegate:'0x'+hex(40),contract_:'0x'+hex(40),tokenId:big()}));
  f.chain.v2[W]=a;f.chain.v1[W]=b;const got=await delegationsTo(f.chain,W);
  assert.deepEqual(got.v2,a.map(d=>({type:d.type_,to:d.to,vault:d.from,full:d.rights===FULL_RIGHTS,contract:d.contract_,tokenId:d.tokenId,amount:d.amount})));
  assert.deepEqual(got.v1,b.map(d=>({type:d.type_,vault:d.vault,to:d.delegate,contract:d.contract_,tokenId:d.tokenId,amount:0n,full:true})));
 }
});
test('Swarm 938cc3d8 finding 3: a registry that fails at once does not hurry the other one',async t=>{
 const f=await setup(t,{balances:{[VAULT]:[1,0]}});f.chain.v1[W]=[v1(W,VAULT)];const plain=f.chain.fetch;let release=null;
 f.chain.fetch=(url,init)=>{const {to,data}=JSON.parse(init.body).params[0];if(to!==MULTICALL3)return plain(url,init);
  const which=decodeFunctionData({abi:multicall3Abi,data}).args[0];return which.length===1&&which[0].target.toLowerCase()===DELEGATE_V1?new Promise(done=>{release=()=>done(plain(url,init));}):new Response('no',{status:503});};
 const until=async done=>{for(let i=0;i<500&&!done();i++)await turn();};t.mock.timers.enable({apis:['setTimeout']});
 try{let answer=null;void podsDelegated(f.chain,W).then(r=>{answer=r;},e=>{answer=e;});await until(()=>release);await until(()=>false);
  t.mock.timers.tick(OTHER_MS*3);await until(()=>false);assert.equal(answer,null,'still waiting for the only one that can answer');
  release();await until(()=>answer);assert.deepEqual(answer,{exo:true,lux:false,partial:true});
 }finally{t.mock.timers.reset();}
});
test('delegated wallets: a wallet that bought or holds every ship it lacks is not looked up; GOLD and vaults add up',async t=>{const f=await setup(t,{balances:{[W]:[0,1],[VAULT]:[1,0]}});
 await f.buy(EXO);assert.deepEqual((await f.call(PODS_PATH)).body,{signedIn:true,checked:true,nft:{exo:false,lux:true},gold:{exo:true,lux:false},price:{exo:'600',lux:'6000'},onSale:true});
 assert.equal(f.chain.lookups,0,'EXOPOD is bought and LUXPOD is held: nothing is left to look up');
 for(const p of CLONE_PODS)assert.equal((await f.call(CABIN_PATH+p.id)).status,200);assert.equal(f.chain.lookups,0);
 // B bought nothing and holds nothing: its vault lends EXOPOD, and LUXPOD stays locked and on sale.
 f.chain.v1[B]=[v1(B,VAULT)];const b=await f.call(PODS_PATH,{cookie:TOKEN_B});
 assert.deepEqual([b.body.checked,b.body.nft,b.body.gold,b.body.onSale],[true,{exo:true,lux:false},{exo:false,lux:false},true]);
 assert.equal((await f.call(CABIN_PATH+'exo',{cookie:TOKEN_B})).status,200);assert.equal((await f.call(CABIN_PATH+'lux',{cookie:TOKEN_B})).body.error,'POD_LOCKED');
 assert.deepEqual(f.debits(),{n:1,gold:600},'a lent ship costs nothing and writes nothing');
});
test('delegated wallets: a revoked delegation, or a ship the vault sold, closes the ship once the 30 s answer has aged',async t=>{const f=await setup(t,{balances:{[VAULT]:[0,1]}});f.chain.v2[W]=[v2(W,VAULT)];
 assert.equal((await f.call(CABIN_PATH+'lux')).status,200);assert.deepEqual([f.chain.reads,f.chain.lookups],[2,1],'W’s own balance, the registries, the vault’s balance');
 f.chain.v2[W]=[];f.state.now=NOW+HOLDING_TTL_MS-1;assert.equal((await f.call(CABIN_PATH+'lux')).status,200);assert.deepEqual([f.chain.reads,f.chain.lookups],[2,1],'both answers are reused inside their 30 s');
 f.state.now=NOW+HOLDING_TTL_MS;assert.equal((await f.call(CABIN_PATH+'lux')).body.error,'POD_LOCKED');assert.deepEqual([f.chain.reads,f.chain.lookups],[3,2]);
 // The delegation is back, and then the vault sells the ship.
 f.chain.v2[W]=[v2(W,VAULT)];f.state.now=NOW+2*HOLDING_TTL_MS;assert.equal((await f.call(CABIN_PATH+'lux')).status,200);
 f.chain.balances[VAULT]=[0,0];f.state.now=NOW+3*HOLDING_TTL_MS;assert.equal((await f.call(CABIN_PATH+'lux')).body.error,'POD_LOCKED');
 assert.deepEqual(f.served,[LUX.object,LUX.object,LUX.object]);
});
test('delegated wallets: the lookup lives by the rules of the first read, on a budget of its own',async t=>{const f=await setup(t,{balances:{[VAULT]:[0,1]}});f.chain.v2[W]=[v2(W,VAULT)];
 const OWN='chain:clonex-pods:'+W,SHARED='chain:clonex-pods',LENT=LENT_BUDGET,LENT_OWN=LENT_BUDGET+':'+W;assert.equal(LENT,'chain:clonex-lent');
 const spent=new Map(),scopes=new Map(),count=key=>spent.get(key)??0,counts=()=>[f.chain.reads,f.chain.lookups,count(OWN),count(SHARED),count(LENT_OWN),count(LENT)];let refuse=key=>key===LENT_OWN;
 f.state.allow=async(scope,key)=>{scopes.set(key,scope);if(refuse(key))return false;spent.set(key,count(key)+1);return true;};
 // The wallet's share of lookups is asked first: refused there, the lookup takes nothing from the shared budget, reads
 // nothing, and the ship is "not checked".
 const refused=await f.call(PODS_PATH);assert.deepEqual([refused.body.checked,refused.body.nft],[false,{exo:false,lux:false}]);assert.equal((await f.call(CABIN_PATH+'lux')).status,503);
 assert.deepEqual(counts(),[1,0,1,1,0,0]);assert.deepEqual(f.served,[]);
 // The shared budget of lookups refusing is the same.
 refuse=key=>key===LENT;assert.equal((await f.call(PODS_PATH)).body.checked,false);assert.deepEqual(counts(),[1,0,1,1,1,0]);
 assert.deepEqual([scopes.get(OWN),scopes.get(SHARED),scopes.get(LENT_OWN),scopes.get(LENT)],['home','code','home','code'],'the same two limiters as the first read, under other keys');
 // With room in both, requests that arrive together share the one lookup.
 refuse=()=>false;const plain=f.chain.fetch;let open;const gate=new Promise(done=>{open=done;});f.chain.fetch=async(...a)=>{await gate;return plain(...a);};
 const many=Array.from({length:60},(_,i)=>f.call(i%2?PODS_PATH:CABIN_PATH+'lux'));for(let i=0;i<20;i++)await turn();open();
 assert.ok((await Promise.all(many)).every((r,i)=>i%2?r.body.checked===true&&r.body.nft.lux===true&&r.body.nft.exo===false:r.status===200),'every request got the one answer');
 assert.deepEqual(counts(),[2,1,1,1,2,1],'one lookup and one balance call for the 60 requests');
 // Replaced or past its deadline between its two calls, a lookup does not go on to read the vaults.
 const g=await setup(t,{balances:{[VAULT]:[1,1]}});g.chain.v1[W]=[v1(W,VAULT)];
 await assert.rejects(()=>podsDelegated(g.chain,W,()=>true),/OWNERSHIP_UNAVAILABLE/);assert.deepEqual([g.chain.lookups,g.chain.reads],[1,0]);
 assert.deepEqual(await podsDelegated(g.chain,W,()=>false),{exo:true,lux:true});
 // The same through the routes: the registry call of the first lookup stays out, the clock passes READING_MAX_AGE_MS,
 // and a second request starts its own lookup. When the first one's registry call answers at last, it asks no vault.
 const h=await setup(t,{balances:{[VAULT]:[0,1]}}),through=h.chain.fetch;h.chain.v2[W]=[v2(W,VAULT)];let answer,out=0;
 h.chain.fetch=(url,init)=>JSON.parse(init.body).params[0].to===MULTICALL3&&!out++?new Promise(done=>{answer=()=>done(through(url,init));}):through(url,init);
 const first=h.call(CABIN_PATH+'lux');while(!out)await turn();assert.deepEqual([h.chain.reads,h.chain.lookups],[1,0],'W’s own balance is read; the registries have not answered');
 h.state.now=NOW+READING_MAX_AGE_MS;assert.equal((await h.call(CABIN_PATH+'lux')).status,200);assert.deepEqual([h.chain.reads,h.chain.lookups],[2,1]);
 answer();assert.deepEqual([(await first).status,h.chain.reads,h.chain.lookups],[503,2,2],'the replaced lookup got its registry answer and stopped there');
 assert.deepEqual(h.chain.asked,[[[W,W],[1n,2n]],[[VAULT,VAULT],[1n,2n]]]);assert.deepEqual(h.served,[LUX.object]);
});
test('delegated wallets: failing lookups never use up the budget of the ship the wallet holds itself',async t=>{const f=await setup(t,{balances:{[W]:[1,0],[B]:[0,1]}});f.chain.registry='http';
 // The limiters as bound in the Worker: 20 a minute for a 'home' key, 180 for a 'code' key (the per-client key is left
 // open here, so that the wallet's own keys are what is measured). The minute never ends in this test.
 const used=new Map(),n=key=>used.get(key)??0;f.state.allow=async(scope,key)=>{if(key.startsWith('clonex-pods:'))return true;if(n(key)>=(scope==='home'?20:180))return false;used.set(key,n(key)+1);return true;};
 const OWN='chain:clonex-pods:'+W,SHARED='chain:clonex-pods',LENT_OWN=LENT_BUDGET+':'+W;
 for(let i=0;i<40;i++){const r=await f.call(PODS_PATH);assert.deepEqual([r.status,r.body.checked,r.body.nft],[200,false,{exo:true,lux:false}],'the ship it holds shows, the other is "not checked"');}
 assert.deepEqual([n(OWN),n(SHARED),n(LENT_OWN),n(LENT_BUDGET),f.chain.reads,f.chain.lookups],[1,1,20,20,1,60],'the lookups stop at their own share (a failed one asks each registry by itself too: three calls); the first read spent one unit');
 // Half a minute on, the kept answer has aged: the wallet's own ship is read again and opens, in the same minute.
 f.state.now=NOW+HOLDING_TTL_MS;assert.equal((await f.call(CABIN_PATH+'exo')).status,200);assert.deepEqual([n(OWN),n(SHARED),f.chain.reads],[2,2,2]);
 // And another holder is served from the shared budget the lookups did not touch.
 assert.equal((await f.call(CABIN_PATH+'lux',{cookie:TOKEN_B})).status,200);assert.deepEqual([n(SHARED),n(LENT_BUDGET)],[3,20]);
});
test('delegated wallets: a lookup whose two calls do not fit the deadline is "not checked", and the wallet’s own ship still opens',async t=>{const f=await setup(t,{balances:{[W]:[1,0],[VAULT]:[0,1]}});f.chain.v2[W]=[v2(W,VAULT)];
 // The registries answer; the vault's balance call never does.
 const plain=f.chain.fetch;let out=0;f.chain.fetch=(url,init)=>{const {to,data}=JSON.parse(init.body).params[0];return to===CLONE_POD_CONTRACT&&decodeFunctionData({abi:BALANCES,data}).args[0][0].toLowerCase()===VAULT?(out++,new Promise(()=>{})):plain(url,init);};
 assert.equal((await f.call(CABIN_PATH+'exo')).status,200,'the ship W holds itself is served without the lookup');assert.equal(f.chain.lookups,0);
 t.mock.timers.enable({apis:['setTimeout']});
 try{
  let answer=null;void f.call(CABIN_PATH+'lux').then(r=>{answer=r;});for(let i=0;i<500&&!out;i++)await turn();assert.equal(out,1);
  t.mock.timers.tick(READING_DEADLINE_MS-1);for(let i=0;i<20;i++)await turn();assert.equal(answer,null,'inside the deadline the request still waits');
  t.mock.timers.tick(1);for(let i=0;i<500&&!answer;i++)await turn();
  assert.deepEqual([answer.status,answer.body.error,answer.headers.get('retry-after')],[503,'OWNERSHIP_UNAVAILABLE','30']);
  assert.equal((await f.call(CABIN_PATH+'exo')).status,200);assert.deepEqual(f.served,[EXO.object,EXO.object]);
 }finally{t.mock.timers.reset();}
});
test('delegated wallets: the registries’ real answers are read as the registries wrote them (recorded on mainnet 2026-12-23)',async t=>{
 // Two answers of Multicall3.aggregate3 to this code's own request, as a public node returned them: a wallet with one
 // v2 delegation and a wallet with one v1 delegation, each of its vault's whole wallet. Public chain data. The vault is
 // the registry's `from` (v2) and `vault` (v1): reading the fields in another order would ask another address.
 const recorded=[
  ['v2','0xfc23a5aa6368a36c1dae264e9123ff42246d233b','0x54e93609eb454a1f152edefdf022480794ce2130','0x00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001c0000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000120000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000001000000000000000000000000fc23a5aa6368a36c1dae264e9123ff42246d233b00000000000000000000000054e93609eb454a1f152edefdf022480794ce2130000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000000'],
  ['v1','0x044da2304817e3b4514e481128ec8bab23044c5b','0x1926d05dbe22ab382bbecb59bd5f5fb7cec73832','0x00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000e0000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000e00000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000010000000000000000000000001926d05dbe22ab382bbecb59bd5f5fb7cec73832000000000000000000000000044da2304817e3b4514e481128ec8bab23044c5b00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000']];
 for(const [registry,wallet,vault,answer] of recorded){const f=await setup(t,{balances:{[vault]:[0,1]}});f.chain.recorded=answer;
  assert.deepEqual(await podsDelegated(f.chain,wallet),{exo:false,lux:true},registry);assert.deepEqual(f.chain.asked,[[[vault,vault],[1n,2n]]],registry+': the vault asked is the one that delegated');
  // The delegation is to that wallet: for any other wallet the same entries are not its own, and lend nothing.
  f.chain.asked.length=0;assert.deepEqual(await podsDelegated(f.chain,W),{exo:false,lux:false},registry);assert.deepEqual(f.chain.asked,[]);
 }
});
