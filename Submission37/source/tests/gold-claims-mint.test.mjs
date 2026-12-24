import test from 'node:test';
import assert from 'node:assert/strict';
import {keccak256,toHex} from 'viem';
import {fixture,NOW,W,account,H} from './world-gold-audit5-fixture.mjs';
import {openD1} from './d1-sqlite.mjs';
import {claimsChain} from './gold-claims-chain.mjs';
import {SESSION_COOKIE,sha256} from '../server/auth.ts';
import {GOLD_CLAIMS_PATH,handleGoldClaims} from '../server/gold-claims.ts';
import {CLONEX_DRIP_IDS} from '../server/clonex-drip.ts';
import {defineEconomyConfig} from '../server/economy-config.ts';
import {ingestEconomyEvents} from '../server/economy-ledger.ts';
import {applyEconomyRecovery,prepareEconomyRecovery} from '../server/economy-recovery.ts';
import {goldConsentDomain,goldConsentMessage,GOLD_CONSENT_TYPES} from '../server/genesis-gold.ts';
import {R5_TOPICS} from '../server/genesis-gold-reader.ts';
import {createGenesisGoldService,maintainGenesisGold} from '../server/genesis-gold-service.ts';
import {createWorker,createGenesisGoldService as workerGenesis,PRODUCTION_GENESIS} from '../worker/app.ts';
import {GenesisGold} from '../worker/index.ts';
// Claims (migrations/0031) and Genesis paid mints share one GOLD balance: what a holder claims is what a mint holds and
// spends (owner 2026-12-23 and 12-24: a mint is 0.01 ETH + 2,000 GOLD; an active IMD agent claims 2,000, a CloneX with
// MURAKAMI DRIP 1,000). Each half has its own tests; these run both on one database with the owner's real amounts.
const ORIGIN='https://imdember.com',TOKEN='t'.repeat(43),CODE='0x6080604052',CONTRACT='0x'+'c'.repeat(40),SAFE='0x'+'5a'.repeat(20);
const DEP={id:'claims-mint-1',environment:'local',chainId:11155111,contract:CONTRACT,codeHash:keccak256(CODE),deployBlock:'100',paymentCurrency:'ETH',ethCost:'10000000000000000',goldCost:'2000',
 signer:'0x'+'5'.repeat(40),domainVersion:'8',recipient:SAFE};
const [D1,D2,D3]=CLONEX_DRIP_IDS,DEADLINE=NOW/1000+300;
const pad=v=>'0x'+BigInt(v).toString(16).padStart(64,'0'),word=v=>pad(v).slice(2);
const order=n=>({orderId:H(0xabc0+n),wallet:W,lookKey:H(0x1000+n),choice:1,uriHash:keccak256(toHex('ipfs://looks/x/'+n)),recipient:SAFE,ethCost:DEP.ethCost,goldCost:DEP.goldCost,deadline:String(DEADLINE),signerEpoch:'1'});
/** A finalized chain where the orders in `minted` ([order, token id]) were used in block 150. */
function chainRpc({minted=[],finalTime=NOW/1000}){
 const fin={number:'0xc8',hash:H(0xf1),timestamp:'0x'+finalTime.toString(16)},txOf=o=>H(BigInt(o.orderId)+0x70000n);
 const logs=([o,token])=>[{address:CONTRACT,removed:false,transactionHash:txOf(o),topics:[R5_TOPICS.minted,pad(W),pad(token),o.lookKey],data:'0x'+word(o.choice)+word(1)+word(1)+word(o.ethCost)},
  {address:CONTRACT,removed:false,transactionHash:txOf(o),topics:[R5_TOPICS.consumed,o.orderId,pad(W),pad(token)],data:'0x'+word(o.goldCost)}];
 return async(method,params)=>{switch(method){
  case 'eth_chainId':return '0x'+DEP.chainId.toString(16);
  case 'eth_getBlockByNumber':return ['finalized',fin.number].includes(params[0])?fin:{number:params[0],hash:H(0xb0),timestamp:'0x'+(finalTime-12*(200-Number(params[0]))).toString(16)};
  case 'eth_getCode':return CODE;
  case 'eth_call':{const id='0x'+params[0].data.slice(10),hit=minted.find(([o])=>o.orderId===id);
   return params[0].data.startsWith(keccak256(toHex('paidOrderTokenId(bytes32)')).slice(0,10))?pad(hit?.[1]??0):pad(0);}
  case 'eth_getLogs':{const q=params[0],hit=minted.find(([o])=>o.orderId===q.topics[1]);return hit&&Number(q.fromBlock)<=150&&150<=Number(q.toBlock)?[logs(hit)[1]]:[];}
  case 'eth_getTransactionReceipt':{const hit=minted.find(([o])=>txOf(o)===params[0]);return {transactionHash:params[0],status:'0x1',to:CONTRACT,blockNumber:'0x96',blockHash:H(0xb0),logs:logs(hit)};}
 }throw Error('unexpected '+method);};
}
async function setup(t,{seats=[],clones={}}={}){
 const f=await fixture();t.after(f.close);
 await f.admin({action:'control',feature:'mint',enabled:true,version:f.db.raw.prepare("SELECT version FROM world_gold_controls WHERE feature='mint'").get().version});
 f.db.raw.prepare("INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,'claim-mint','EOA','ECDSA')").run(await sha256(TOKEN),W,NOW-1,NOW+3600000);
 const chain=claimsChain({clones,seats:Object.fromEntries(seats.map(id=>[id,W]))});
 const home=async wallet=>({address:wallet,seats:seats.map(id=>({tokenId:String(id),agentId:'1',online:true,lastOnlineAt:NOW,counts:true})),eligible:0,size:null,block:1,checkedAt:NOW,presence:'fresh'});
 const claim=async program=>{const r=await handleGoldClaims(new Request(ORIGIN+GOLD_CLAIMS_PATH,{method:'POST',headers:{cookie:SESSION_COOKIE+'='+TOKEN,origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({program})}),
  {db:f.db,config:f.config,chain,home,now:()=>NOW});assert.equal(r.status,200);return (await r.json()).claimed;};
 const state={minted:[],finalTime:NOW/1000};
 const env={DB:f.db,GENESIS_RPC_URL:'https://rpc.invalid',ECONOMY_CHAIN_LIMITER:{limit:async()=>({success:true})}};
 const genesis={deployments:[DEP],environment:'local'};
 const fetcher=async(_url,init)=>{const q=JSON.parse(init.body);return new Response(JSON.stringify({jsonrpc:'2.0',id:q.id,result:await chainRpc(state)(q.method,q.params)}));};
 const service=createGenesisGoldService(env,genesis,fetcher,()=>NOW);
 const reserve=async o=>service.reserve({deploymentId:DEP.id,order:o,consentSignature:await account.signTypedData({domain:goldConsentDomain(DEP),types:GOLD_CONSENT_TYPES,primaryType:'GenesisGoldHold',message:goldConsentMessage(DEP,o)})});
 const settle=o=>service.reconcile({deploymentId:DEP.id,orderId:o.orderId});
 const cron=()=>maintainGenesisGold(env,genesis,fetcher,NOW);
 const gold=async()=>{const s=await f.snapshot();return [s.book,s.reserved,s.available];};
 return {...f,claim,state,reserve,settle,cron,gold,env,genesis,fetcher};
}
const refused=(p,code)=>assert.rejects(p,e=>{assert.equal(e.message,code);return true;});

test('one active IMD agent’s claim pays the GOLD of exactly one mint, and only after it was claimed',async t=>{
 const f=await setup(t,{seats:[5]});
 await refused(f.reserve(order(1)),'GOLD_INSUFFICIENT');
 assert.deepEqual(await f.claim('imd-agent'),{tokens:1,gold:2000});
 const held=await f.reserve(order(1));assert.deepEqual([held.state,held.book,held.reserved,held.available],['held','2000','2000','0']);
 await refused(f.reserve(order(2)),'GOLD_INSUFFICIENT');
 assert.deepEqual(await f.claim('imd-agent'),{tokens:0,gold:0},'the seat is used, also while its GOLD is held');
 f.state.minted=[[order(1),7n]];
 assert.deepEqual([(await f.settle(order(1))).state,await f.gold()],['consumed',['0','0','0']]);
 assert.deepEqual((await f.snapshot()).history.map(h=>[h.kind,h.delta]).sort(),[['mint-payment','-2000'],['nft-claim','2000']]);
 assert.deepEqual(await f.claim('imd-agent'),{tokens:0,gold:0},'spending the GOLD does not make the seat claimable again');
 await refused(f.reserve(order(3)),'GOLD_INSUFFICIENT');
});
test('two MURAKAMI DRIP pay for one mint, one does not',async t=>{
 const f=await setup(t,{clones:{[D1]:W}}),g=await setup(t,{clones:{[D1]:W,[D2]:W}});
 assert.deepEqual(await f.claim('clonex-drip'),{tokens:1,gold:1000});await refused(f.reserve(order(1)),'GOLD_INSUFFICIENT');
 assert.deepEqual(await g.claim('clonex-drip'),{tokens:2,gold:2000});assert.equal((await g.reserve(order(1))).state,'held');
});
test('a mint that never happened gives the claimed GOLD back once, and the NFT stays used',async t=>{
 const f=await setup(t,{seats:[5]});await f.claim('imd-agent');await f.reserve(order(1));
 assert.deepEqual([(await f.settle(order(1))).state,await f.gold()],['held',['2000','2000','0']],'not before the deadline is final');
 f.state.finalTime=DEADLINE+1;
 assert.deepEqual([(await f.settle(order(1))).state,await f.gold()],['released',['2000','0','2000']]);
 assert.equal((await f.settle(order(1))).state,'released');assert.deepEqual(await f.gold(),['2000','0','2000']);
 assert.deepEqual(await f.claim('imd-agent'),{tokens:0,gold:0});
 assert.equal((await f.reserve(order(2))).state,'held');
});
test('pressed twice at once: the claim is credited once and its GOLD is held for one of two orders',async t=>{
 const f=await setup(t,{seats:[5]}),claims=await Promise.all([f.claim('imd-agent'),f.claim('imd-agent')]);
 assert.deepEqual(claims.map(c=>c.gold).sort(),[0,2000]);
 const holds=await Promise.allSettled([f.reserve(order(1)),f.reserve(order(2))]);
 assert.deepEqual(holds.map(h=>h.status).sort(),['fulfilled','rejected']);assert.equal(holds.find(h=>h.status==='rejected').reason.message,'GOLD_INSUFFICIENT');
 assert.deepEqual(await f.gold(),['2000','2000','0']);
});
test('held GOLD cannot buy a service, and a claim made during a hold is free to use',async t=>{
 const f=await setup(t,{seats:[5],clones:{[D3]:W}});await f.claim('imd-agent');await f.reserve(order(1));
 const id=await f.quote('research');await assert.rejects(f.pay(id));assert.deepEqual(await f.gold(),['2000','2000','0']);
 await f.claim('clonex-drip');assert.deepEqual(await f.gold(),['3000','2000','1000']);
 await f.pay(id);assert.deepEqual(await f.gold(),['2997','2000','997']);
});
test('the cron settles a claimed mint by itself',async t=>{
 const f=await setup(t,{seats:[5,6]});await f.claim('imd-agent');await f.reserve(order(1));await f.reserve(order(2));
 f.state.minted=[[order(1),7n]];f.state.finalTime=DEADLINE+1;
 assert.deepEqual((await f.cron()).map(o=>o.status).sort(),['consumed','released']);assert.deepEqual(await f.gold(),['2000','0','2000']);
 assert.deepEqual(await f.cron(),[]);
});
test('a recovery plan explains a balance made of claims, a paid mint and an open hold',async t=>{
 const f=await setup(t,{seats:[5,6],clones:{[D1]:W}});await f.claim('imd-agent');await f.claim('clonex-drip');await f.reserve(order(1));await f.reserve(order(2));
 f.state.minted=[[order(1),7n]];assert.equal((await f.settle(order(1))).state,'consumed');assert.deepEqual(await f.gold(),['3000','2000','1000']);
 const next=await defineEconomyConfig({...f.config,deploymentBlock:'99'}),shadow=openD1();t.after(()=>shadow.raw.close());
 for(const [db,c,from] of [[f.db,f.config,'100'],[shadow,next,'99']])await ingestEconomyEvents(db,c,{fromBlock:from,toBlock:'102',toBlockHash:H(102),throughTimestamp:NOW+2*86400000,events:[]});
 const args={nowMs:NOW+2*86400000+1},plan=await prepareEconomyRecovery(f.db,shadow,f.config,next,args);
 assert.equal(plan.report.totalDelta,'0');assert.deepEqual(plan.report.adjustments,[]);
 await applyEconomyRecovery(f.db,shadow,f.config,next,{...args,expectedPlanHash:plan.hash});assert.deepEqual(await f.gold(),['3000','2000','1000']);
});
/** The Worker's own minute run (worker/app.ts scheduled), with what it logged. */
async function minute(f,{env=f.env,genesis=f.genesis,fetcher=f.fetcher}={}){
 const waits=[],said=[],log=console.log;console.log=(...a)=>said.push(a.join(' '));
 try{await createWorker(null,fetcher,()=>NOW,undefined,()=>undefined,{config:async()=>null,genesis}).scheduled({cron:'* * * * *',scheduledTime:NOW},env,{waitUntil:p=>waits.push(p)});await Promise.all(waits);}finally{console.log=log;}
 return said;
}
test('the Worker’s minute run settles a claimed mint; with the registry empty it asks the chain nothing',async t=>{
 const f=await setup(t,{seats:[5]});await f.claim('imd-agent');await f.reserve(order(1));f.state.minted=[[order(1),7n]];
 const none=await minute(f,{genesis:null,fetcher:async()=>{throw Error('the chain was asked');}});
 assert.ok(!none.some(l=>l.startsWith('genesis_gold')),none.join('\n'));assert.deepEqual(await f.gold(),['2000','2000','0']);
 const said=await minute(f);assert.ok(said.some(l=>l.startsWith('genesis_gold')&&l.includes('"consumed"')),said.join('\n'));assert.deepEqual(await f.gold(),['0','0','0']);
});
test('a Genesis fault in the minute run is logged by code and the World’s own GOLD work still runs',async t=>{
 const f=await setup(t,{seats:[5]});await f.claim('imd-agent');await f.reserve(order(1));
 const id=await f.quote('pack');await f.paid(id);f.db.raw.exec('DROP TABLE genesis_gold_cursors');
 const said=await minute(f);assert.ok(said.some(l=>/^genesis_gold .*"(failed|[A-Z_]+)"/.test(l)),said.join('\n'));assert.ok(!said.join().includes('no such table'));
 assert.deepEqual(await f.gold(),['2010','2000','10'],'the paid top-up was credited in the same run');
 const next=await f.quote('pack');await f.paid(next);
 const whole=await minute(f,{genesis:{environment:'local',get deployments(){throw Error('no such table: x');}}});
 assert.ok(whole.some(l=>l==='genesis_gold {"status":"failed","code":"GENESIS_GOLD_FAILED"}'),whole.join('\n'));assert.deepEqual(await f.gold(),['2020','2000','20'],'also when the whole step throws');
});
test('no rate limiter, no chain read: the hold stays; a storage fault crosses the service as a code only',async t=>{
 const f=await setup(t,{seats:[5]});await f.claim('imd-agent');await f.reserve(order(1));f.state.minted=[[order(1),7n]];let asked=0;
 const bare=createGenesisGoldService({...f.env,ECONOMY_CHAIN_LIMITER:undefined},f.genesis,async(...a)=>{asked++;return f.fetcher(...a);},()=>NOW);
 const kept=await bare.reconcile({deploymentId:DEP.id,orderId:order(1).orderId});assert.deepEqual([kept.state,kept.code,asked],['held','MINT_CHAIN_UNAVAILABLE',0]);
 const down={prepare(){throw Error('D1_ERROR: no such column: secret_column at offset 7: SQLITE_ERROR');}};
 await refused(createGenesisGoldService({...f.env,DB:down},f.genesis,f.fetcher,()=>NOW).order({deploymentId:DEP.id,orderId:order(1).orderId}),'GOLD_UNAVAILABLE');
});
test('the deployed entrypoint: each method is its own (the production registry is empty, so a well-formed request finds no deployment)',async t=>{
 const f=await setup(t),gold=new GenesisGold({waitUntil(){}},{DB:f.db}),deploymentId=DEP.id,orderId=order(1).orderId;
 // Each request fits one method's own shape; the others refuse it before they look for a deployment.
 const shapes={order:{deploymentId,orderId},reconcile:{deploymentId,orderId,transactionHash:H(1)},reserve:{deploymentId,order:order(1),consentSignature:'0x'+'1'.repeat(130)}};
 for(const m of Object.keys(shapes))await refused(gold[m](shapes[m]),'MINT_DEPLOYMENT_UNKNOWN');
 for(const [m,other] of [['order','reconcile'],['order','reserve'],['reconcile','reserve'],['reserve','order']])await refused(gold[m](shapes[other]),'INVALID_MINT_AUTH');
});
test('on mainnet the Worker reads through its Alchemy transport, by the allowed methods only, and an error reply keeps the hold',async t=>{
 const f=await setup(t,{seats:[5]});await f.claim('imd-agent');const main={...DEP,id:'claims-mint-main',environment:'production',chainId:1},asked=[];let broken=false;
 const fetcher=async(url,init)=>{const q=JSON.parse(init.body);asked.push([new URL(url).host,q.method]);
  if(broken&&q.method==='eth_getCode')return Response.json({jsonrpc:'2.0',id:q.id,error:{code:-32000,message:'x'}});
  return Response.json({jsonrpc:'2.0',id:q.id,result:q.method==='eth_chainId'?'0x1':await chainRpc(f.state)(q.method,q.params)});};
 const env={...f.env,ALCHEMY_API_KEY:'k',GENESIS_RPC_URL:undefined},svc=workerGenesis(env,{...PRODUCTION_GENESIS,deployments:[main]},fetcher,()=>NOW),o=order(1);
 const consentSignature=await account.signTypedData({domain:goldConsentDomain(main),types:GOLD_CONSENT_TYPES,primaryType:'GenesisGoldHold',message:goldConsentMessage(main,o)});
 assert.equal((await svc.reserve({deploymentId:main.id,order:o,consentSignature})).state,'held');
 f.state.minted=[[o,7n]];broken=true;const kept=await svc.reconcile({deploymentId:main.id,orderId:o.orderId});assert.deepEqual([kept.state,kept.code],['held','MINT_CHAIN_UNAVAILABLE']);
 broken=false;assert.equal((await svc.reconcile({deploymentId:main.id,orderId:o.orderId})).state,'consumed');
 assert.deepEqual([...new Set(asked.map(a=>a[0]))],['eth-mainnet.g.alchemy.com']);
 await assert.rejects(PRODUCTION_GENESIS.mainnet(env,fetcher)('eth_sendRawTransaction',['0x']),/RPC_METHOD_NOT_ALLOWED/);assert.ok(!asked.some(a=>a[1]==='eth_sendRawTransaction'));
});
