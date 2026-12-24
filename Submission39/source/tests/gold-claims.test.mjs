import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fixture,W,B,NOW,H} from './world-gold-audit5-fixture.mjs';
import {openD1,migrationFiles} from './d1-sqlite.mjs';
import {claimsChain,v1,v2,SEATS,CLONEX,NONE,SOME_RIGHTS} from './gold-claims-chain.mjs';
import {fakeChain,fakeImd,setup as worldSetup,START} from './wallet-harness.mjs';
import {SESSION_COOKIE,sha256} from '../server/auth.ts';
import {LimiterMissing} from '../server/world-api.ts';
import {OwnershipUnavailable} from '../server/ownership.ts';
import {CLONES_MAX,CLONES_PAGE,GOLD_CLAIMS_BUDGET,GOLD_CLAIM_WRITE_BUDGET,GOLD_CLAIMS_PATH,VAULTS_MAX,creditGoldClaim,goldClaimsReady,handleGoldClaims} from '../server/gold-claims.ts';
import {CLONEX_DRIP_IDS,isCloneXDrip} from '../server/clonex-drip.ts';
import {GOLD_CLAIM_PROGRAMS,goldClaimProgram} from '../src/shared/goldClaims.ts';
import {SEAT_COLLECTION} from '../src/world/market.ts';
import {createWorker} from '../worker/app.ts';

const ORIGIN='https://imdember.com',TOKEN='t'.repeat(43),TOKEN_B='u'.repeat(43),VAULT='0x'+'d'.repeat(40),VAULT2='0x'+'e'.repeat(40),OTHER='0x'+'c'.repeat(40);
const [D1,D2,D3,D4,D5]=CLONEX_DRIP_IDS,PLAIN=Array.from({length:19764},(_,i)=>i+1).filter(id=>!isCloneXDrip(id));
const seat=(tokenId,counts=true,reason='offline-24h')=>({tokenId:String(tokenId),agentId:'a'+tokenId,online:counts,lastOnlineAt:NOW,counts,...counts?{}:{reason}});
const count=(f,table)=>f.db.raw.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
const book=(f,wallet=W)=>f.db.raw.prepare('SELECT balance FROM economy_gold_accounts WHERE wallet=?').get(wallet)?.balance??0;
/** The handler over the real migrations. `seats[wallet]`: that wallet's household as server/ownership.ts would give it. */
async function setup(t,{clones={},owners={},seats={}}={}){
 const f=await fixture();t.after(f.close);
 const session=async(token,wallet,patch={})=>f.db.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(token),wallet,NOW-1,NOW+3600000,'claim-'+token[0],patch.type??'EOA',patch.method??'ECDSA');
 await session(TOKEN,W);await session(TOKEN_B,B);
 const c=claimsChain({clones,seats:owners}),state={now:NOW,allow:undefined,config:f.config,recheck:undefined,homeFails:false,homeAsked:[],db:f.db};
 const home=async (wallet,claim)=>{state.homeAsked.push(claim);if(state.homeFails)throw new OwnershipUnavailable();return {address:wallet,seats:seats[wallet]??[],eligible:0,size:null,block:1,checkedAt:state.now,presence:'fresh',...state.recheck?{recheck:state.recheck}:{}};};
 const call=async({method='GET',cookie=TOKEN,origin=ORIGIN,body,type='application/json',path=GOLD_CLAIMS_PATH}={})=>{
  const headers={...cookie?{cookie:SESSION_COOKIE+'='+cookie}:{},...origin?{origin}:{},...body===undefined?{}:{'content-type':type}};
  const r=await handleGoldClaims(new Request(ORIGIN+path,{method,headers,body:body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body)}),{db:state.db,config:state.config,chain:c,home,now:()=>state.now,allow:state.allow,client:'ip:1'});
  return r?{status:r.status,headers:r.headers,body:await r.json()}:null;};
 const claim=(program,options={})=>call({method:'POST',body:{program},...options});
 return {...f,session,chain:c,state,call,claim,seats};
}

test('the programmes are the owner’s decision, and the database holds the same ones',()=>{
 assert.deepEqual(GOLD_CLAIM_PROGRAMS.map(p=>[p.id,p.gold]),[['imd-agent',2000],['clonex-drip',1000]]);
 assert.equal(GOLD_CLAIM_PROGRAMS[0].contract,SEAT_COLLECTION);assert.equal(GOLD_CLAIM_PROGRAMS[1].contract,'0x49cF6f5d44E70224e2E23fDcdd2C053F30aDA28B'.toLowerCase());
 const db=openD1(),rows=db.raw.prepare('SELECT program id,contract,gold,first_token firstToken,last_token lastToken,max_tokens maxTokens FROM world_gold_claim_programs ORDER BY gold DESC').all().map(r=>({...r}));db.raw.close();
 assert.deepEqual(rows,GOLD_CLAIM_PROGRAMS.map(p=>({...p})));
 assert.equal(rows.reduce((n,r)=>n+r.gold*r.maxTokens,0),7_052_000);
 assert.equal(goldClaimProgram('imd-agent').id,'imd-agent');assert.equal(goldClaimProgram('x'),undefined);
});
test('the MURAKAMI DRIP list is the checked one',()=>{
 assert.equal(CLONEX_DRIP_IDS.length,3052);assert.equal(new Set(CLONEX_DRIP_IDS).size,3052);
 assert.ok(CLONEX_DRIP_IDS.every((id,i)=>Number.isSafeInteger(id)&&id>=1&&id<=19764&&(i===0||id>CLONEX_DRIP_IDS[i-1])),'in order, in range');
 assert.equal(createHash('sha256').update(CLONEX_DRIP_IDS.join(',')).digest('hex'),'e8db05711536c45c1d3025189b4a11e8d0c11d5bc584989f8151591f5d86d6a0');
 // Read on Arweave by hand: tokens 1 and 2 have the trait; 418, 9653, 12902 and 19764 do not.
 for(const id of [1,2])assert.ok(isCloneXDrip(id));for(const id of [0,418,9653,12902,19764,19765])assert.ok(!isCloneXDrip(id));
});
test('only a signed-in wallet is answered, and only this site may claim',async t=>{
 const f=await setup(t,{clones:{[D1]:W}});
 assert.equal(await f.call({path:'/api/world/gold-claims/x'}),null);
 assert.equal((await f.call({method:'PUT'})).status,405);
 assert.deepEqual([(await f.call({cookie:null})).status,(await f.call({cookie:null})).body.error],[401,'AUTH_REQUIRED']);
 assert.equal((await f.claim('clonex-drip',{cookie:null})).status,401);
 for(const origin of [null,'https://evil.example','http://localhost:5173'])assert.deepEqual([(await f.claim('clonex-drip',{origin})).status,(await f.claim('clonex-drip',{origin})).body.error],[403,'ORIGIN_NOT_ALLOWED']);
 for(const body of [{},{program:'x'},{program:'clonex-drip',wallet:B},{program:['clonex-drip']},'[]','{'])assert.equal((await f.call({method:'POST',body})).status,400,JSON.stringify(body));
 assert.equal((await f.call({method:'POST',body:{program:'clonex-drip'},type:'text/plain'})).status,400);
 assert.equal(count(f,'world_gold_claims'),0);assert.equal(f.chain.asked.length,0,'nothing was read on chain for any of these');
 const ok=await f.call();assert.equal(ok.status,200);assert.match(ok.headers.get('cache-control'),/no-store/);
});
test('active IMD seats: 2,000 GOLD each, once, credited only when claimed',async t=>{
 const f=await setup(t,{owners:{0:W,5:W,9:W,12:W},seats:{[W]:[seat(0),seat(5),seat(9,false),seat(12,false,'not-agent')]}});
 const before=(await f.call()).body.programs['imd-agent'];
 assert.deepEqual(before,{state:'ok',complete:true,claimable:[0,5],used:[],waiting:[{id:9,reason:'offline-24h'},{id:12,reason:'not-agent'}]});
 assert.equal(book(f),0,'looking credits nothing');
 const r=await f.claim('imd-agent');assert.equal(r.status,200);
 assert.deepEqual(r.body,{program:'imd-agent',claimed:{tokens:2,gold:4000},view:{state:'ok',complete:true,claimable:[],used:[0,5],waiting:before.waiting}});
 assert.equal(book(f),4000);
 const snap=await f.snapshot();assert.equal(snap.available,'4000');assert.deepEqual(snap.history.map(h=>[h.kind,h.delta]),[['nft-claim','4000']]);
 assert.deepEqual((await f.claim('imd-agent')).body.claimed,{tokens:0,gold:0});assert.equal(book(f),4000);assert.equal(count(f,'world_gold_claims'),1);
 f.seats[W][2]=seat(9);
 assert.deepEqual((await f.claim('imd-agent')).body.claimed,{tokens:1,gold:2000},'a seat that becomes active later can be claimed then');assert.equal(book(f),6000);
 assert.equal(count(f,'world_gold_write_checks'),0);
});
test('a claim reads ownerOf again: a seat sold since the household was proved is not used',async t=>{
 const f=await setup(t,{owners:{5:B,6:W},seats:{[W]:[seat(5),seat(6)],[B]:[seat(5)]}});
 assert.deepEqual((await f.claim('imd-agent')).body.claimed,{tokens:1,gold:2000});
 assert.deepEqual((await f.claim('imd-agent',{cookie:TOKEN_B})).body.claimed,{tokens:1,gold:2000},'its new owner still can');
 assert.deepEqual([book(f),book(f,B)],[2000,2000]);
});
test('CloneX: 1,000 GOLD for each MURAKAMI DRIP, nothing for the others, and never twice after a sale',async t=>{
 const f=await setup(t,{clones:{[D1]:W,[D2]:W,[PLAIN[0]]:W,[D3]:B}});
 assert.deepEqual((await f.call()).body.programs['clonex-drip'],{state:'ok',complete:true,claimable:[D1,D2],used:[],waiting:[]});
 assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:2,gold:2000});assert.equal(book(f),2000);
 f.chain.clones[D1]=B;
 const after=await f.claim('clonex-drip',{cookie:TOKEN_B});
 assert.deepEqual(after.body.claimed,{tokens:1,gold:1000});assert.deepEqual(after.body.view.used,[D1,D3]);assert.equal(book(f,B),1000);
 assert.deepEqual(f.db.raw.prepare('SELECT token_id id,holder FROM world_gold_claim_tokens ORDER BY token_id').all().map(r=>[r.id,r.holder]),[[D1,W],[D2,W],[D3,B]]);
});
test('a vault’s CloneX can be claimed by the wallet it delegated to',async t=>{
 const f=await setup(t,{clones:{[D1]:W,[D2]:VAULT,[D3]:VAULT,[D4]:VAULT2}}),mine=async()=>(await f.call()).body.programs['clonex-drip'];
 const cases=[
  ['v2, the whole wallet',{v2:[v2(W,VAULT)]},[D1,D2,D3]],['v1, the whole wallet',{v1:[v1(W,VAULT)]},[D1,D2,D3]],
  ['both registries, two vaults',{v2:[v2(W,VAULT)],v1:[v1(W,VAULT2),v1(W,VAULT)]},[D1,D2,D3,D4]],
  ['the CloneX contract',{v2:[v2(W,VAULT,{type_:2,contract_:CLONEX})]},[D1,D2,D3]],['another contract',{v2:[v2(W,VAULT,{type_:2,contract_:SEATS})],v1:[v1(W,VAULT,{type_:2,contract_:SEATS})]},[D1]],
  ['one token',{v2:[v2(W,VAULT,{type_:3,contract_:CLONEX,tokenId:BigInt(D3)})]},[D1,D3]],['one token, v1',{v1:[v1(W,VAULT,{type_:3,contract_:CLONEX,tokenId:BigInt(D2)})]},[D1,D2]],
  ['one token the vault does not hold',{v2:[v2(W,VAULT,{type_:3,contract_:CLONEX,tokenId:BigInt(D4)})]},[D1]],['a token of another contract',{v2:[v2(W,VAULT,{type_:3,contract_:SEATS,tokenId:BigInt(D3)})]},[D1]],
  ['a token number out of range',{v2:[v2(W,VAULT,{type_:3,contract_:CLONEX,tokenId:2n**200n})]},[D1]],
  ['an ERC-20 or ERC-1155 delegation',{v2:[v2(W,VAULT,{type_:4,contract_:CLONEX}),v2(W,VAULT,{type_:5,contract_:CLONEX,tokenId:BigInt(D3),amount:1n})]},[D1]],
  ['limited to named rights',{v2:[v2(W,VAULT,{rights:SOME_RIGHTS})]},[D1]],['made to someone else',{v2:[v2(OTHER,VAULT)],v1:[v1(OTHER,VAULT)]},[D1]],['from the wallet to itself',{v2:[v2(W,W)]},[D1]]];
 for(const [name,lists,want] of cases){f.chain.v2={[W]:lists.v2??[]};f.chain.v1={[W]:lists.v1??[]};const v=await mine();assert.deepEqual([v.complete,v.claimable],[true,[...want].sort((a,b)=>a-b)],name);}
 f.chain.v2={[W]:[v2(W,VAULT)],[B]:[v2(B,VAULT)]};f.chain.v1={};
 assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:3,gold:3000});
 assert.deepEqual((await f.claim('clonex-drip',{cookie:TOKEN_B})).body.claimed,{tokens:0,gold:0},'a second delegate of the same vault finds them used');
 assert.equal(f.db.raw.prepare('SELECT holder FROM world_gold_claim_tokens WHERE token_id=?').get(D2).holder,VAULT,'the vault is on record');assert.deepEqual([book(f),book(f,VAULT)],[3000,0]);
});
test('a delegate lookup that fails or is too long never stops the wallet’s own claim',async t=>{
 for(const registry of ['http','error','empty','short','garbled','refused','long']){
  const f=await setup(t,{clones:{[D1]:W,[D2]:VAULT}});f.chain.v2={[W]:[v2(W,VAULT)]};f.chain.registry=registry;
  const r=await f.claim('clonex-drip');assert.deepEqual([r.status,r.body.claimed,r.body.view.complete],[200,{tokens:1,gold:1000},false],registry);
  f.chain.registry='ok';assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:1,gold:1000},registry+': the rest later');
 }
});
test('Swarm 938cc3d8 finding 6: delegations sent to a delegate in one registry do not hide the vaults of the other',async t=>{
 const junk=(n,make)=>Array.from({length:n},(_,i)=>make(W,OTHER,{type_:2,contract_:'0x'+(i+1).toString(16).padStart(40,'0')}));
 for(const [full,other,make,vault] of [['v2','v1',v2,v1],['v1','v2',v1,v2]]){
  const f=await setup(t,{clones:{[D1]:W,[D2]:VAULT}});f.chain[full]={[W]:junk(800,make)};f.chain[other]={[W]:[vault(W,VAULT)]};
  const look=(await f.call()).body.programs['clonex-drip'];assert.deepEqual([look.complete,look.claimable],[false,[D1,D2]],full);
  assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:2,gold:2000},full);
 }
});
test('large holders are read in pages at one block; past the limits the answer says it is not complete',async t=>{
 const f=await setup(t),fill=(n,owner)=>Object.fromEntries(CLONEX_DRIP_IDS.slice(0,n).map(id=>[id,owner]));
 f.chain.clones=fill(CLONES_PAGE*2+7,W);
 const whole=(await f.call()).body.programs['clonex-drip'];assert.deepEqual([whole.complete,whole.claimable.length],[true,CLONES_PAGE*2+7]);
 const pages=f.chain.asked.filter(a=>!a.registry&&a.block!=='latest');assert.deepEqual(pages.map(p=>p.targets.length),[CLONES_PAGE,CLONES_PAGE,7]);assert.ok(pages.every(p=>BigInt(p.block)===f.chain.block));
 f.chain.clones=fill(CLONES_MAX,W);assert.equal((await f.call()).body.programs['clonex-drip'].complete,true);
 f.chain.clones=fill(CLONES_MAX+1,W);const cut=(await f.claim('clonex-drip')).body;assert.deepEqual([cut.view.complete,cut.claimed.tokens],[false,CLONES_MAX]);
 const many=Array.from({length:VAULTS_MAX+1},(_,i)=>'0x'+(i+1).toString(16).padStart(40,'0'));f.chain.clones={[D5]:many[0]};f.chain.v2={[W]:many.map(v=>v2(W,v))};
 assert.equal((await f.call()).body.programs['clonex-drip'].complete,false);f.chain.v2[W].pop();assert.equal((await f.call()).body.programs['clonex-drip'].complete,true);
});
test('no answer from the chain is "unavailable": nothing is credited, and one programme does not stop the other',async t=>{
 const f=await setup(t,{clones:{[D1]:W},owners:{5:W},seats:{[W]:[seat(5)]}});
 for(const mode of ['http','error','empty','short','garbled']){f.chain.mode=mode;
  const v=(await f.call()).body.programs;assert.deepEqual([v['clonex-drip'].state,v['imd-agent'].state],['unavailable','ok'],mode);
  for(const p of ['clonex-drip',...mode==='garbled'?[]:['imd-agent']]){const r=await f.claim(p);assert.deepEqual([r.status,r.body.error,r.headers.get('retry-after')],[503,'OWNERSHIP_UNAVAILABLE','30'],mode+' '+p);}
 }
 f.chain.mode='ok';f.state.homeFails=true;
 const v=(await f.call()).body.programs;assert.deepEqual([v['clonex-drip'].state,v['imd-agent'].state],['ok','unavailable']);assert.equal((await f.claim('imd-agent')).status,503);
 assert.deepEqual([count(f,'world_gold_claims'),count(f,'world_gold_claim_tokens'),book(f)],[0,0,0]);
 f.state.homeFails=false;f.state.recheck='limited';assert.deepEqual([(await f.call()).body.programs['imd-agent'].complete,(await f.claim('imd-agent')).body.claimed.tokens],[false,1],'a limited household still claims the seats it names');
 // A limited household that names no usable seat was not checked: the claim says so instead of "nothing to claim".
 for(const none of [[],[seat(5,false)]]){f.seats[W]=none;const r=await f.claim('imd-agent');assert.deepEqual([r.status,r.body.error,r.headers.get('retry-after')],[503,'OWNERSHIP_UNAVAILABLE','30']);assert.equal((await f.call()).body.programs['imd-agent'].complete,false);}
 f.state.recheck=undefined;assert.deepEqual((await f.claim('imd-agent')).body.claimed,{tokens:0,gold:0});
 f.state.homeAsked.length=0;await f.call();await f.claim('imd-agent');assert.deepEqual(f.state.homeAsked,[false,true],'the household is told a claim from a look');
});
test('a call that failed inside a batch is not read as a number',async t=>{
 const f=await setup(t,{clones:{[D1]:W,[D2]:W}});f.chain.mode='refused';
 assert.equal((await f.call()).body.programs['clonex-drip'].state,'unavailable');const r=await f.claim('clonex-drip');assert.deepEqual([r.status,r.body.error,book(f)],[503,'OWNERSHIP_UNAVAILABLE',0]);
});
test('presses at the same moment credit each NFT once',async t=>{
 const f=await setup(t,{clones:{[D1]:W,[D2]:VAULT}});f.chain.v2={[W]:[v2(W,VAULT)],[B]:[v2(B,VAULT)]};
 const out=await Promise.all([f.claim('clonex-drip'),f.claim('clonex-drip'),f.claim('clonex-drip',{cookie:TOKEN_B}),f.claim('clonex-drip')]);
 assert.ok(out.every(r=>r.status===200));assert.equal(out.reduce((n,r)=>n+r.body.claimed.tokens,0),2);assert.equal(book(f)+book(f,B),2000);assert.equal(count(f,'world_gold_claim_tokens'),2);
});
test('the session and the ledger are checked again inside the write',async t=>{
 const revoked=await setup(t,{clones:{[D1]:W}});revoked.chain.before=()=>{revoked.db.raw.prepare('UPDATE sessions SET revoked_at=? WHERE address=?').run(NOW,W);};
 const r=await revoked.claim('clonex-drip');assert.deepEqual([r.status,r.body.error],[401,'AUTH_REQUIRED']);
 const expired=await setup(t,{clones:{[D1]:W}});expired.chain.before=()=>{expired.state.now=NOW+3600000;};assert.equal((await expired.claim('clonex-drip')).status,401);
 const halted=await setup(t,{clones:{[D1]:W}});halted.db.raw.prepare("INSERT INTO economy_chain_state(config_id,last_block,last_hash,through_ms,halted_reason) VALUES(?,1,?,1,'reorg') ON CONFLICT(config_id) DO UPDATE SET halted_reason='reorg'").run(halted.config.id,H(1));
 const h=await halted.claim('clonex-drip');assert.deepEqual([h.status,h.body.error],[503,'ECONOMY_HALTED']);
 for(const f of [revoked,expired,halted])assert.deepEqual([count(f,'world_gold_claims'),count(f,'world_gold_claim_tokens'),count(f,'world_gold_write_checks'),book(f)],[0,0,0,0]);
 const replaced=await setup(t,{clones:{[D1]:W}});replaced.db.raw.exec('PRAGMA foreign_keys=OFF');replaced.db.raw.prepare("INSERT INTO economy_config_lineage(ancestor_id,config_id,recovery_id) VALUES(?,'next','r')").run(replaced.config.id);
 assert.equal((await replaced.claim('clonex-drip')).body.error,'ECONOMY_CONFIG_REPLACED');assert.equal(book(replaced),0);
 const broken=await setup(t,{clones:{[D1]:W}});broken.db.raw.exec("CREATE TRIGGER fault BEFORE INSERT ON world_gold_claims BEGIN SELECT RAISE(ABORT,'disk'); END");
 assert.equal((await broken.claim('clonex-drip')).body.error,'CLAIMS_UNAVAILABLE');assert.equal(count(broken,'world_gold_claim_tokens'),0,'the NFT is not used up when its GOLD could not be written');
});
test('a contract wallet is refused before anything is read or used up, and an ordinary wallet it delegated to can claim',async t=>{
 const f=await setup(t,{clones:{[D1]:VAULT,[D2]:VAULT2,[D3]:OTHER}});
 await f.session('v'.repeat(43),VAULT,{type:'CONTRACT',method:'ERC1271'});await f.session('w'.repeat(43),VAULT2,{method:'other'});
 await f.session('x'.repeat(43),OTHER,{type:'CONTRACT'});await f.session('y'.repeat(43),OTHER,{method:'ERC1271'});
 for(const cookie of ['v','x','y'].map(c=>c.repeat(43)))for(const r of [await f.claim('clonex-drip',{cookie}),await f.claim('imd-agent',{cookie}),await f.call({cookie})])assert.deepEqual([r.status,r.body.error],[403,'EOA_REQUIRED'],cookie[0]);
 assert.equal((await f.claim('clonex-drip',{cookie:'w'.repeat(43)})).status,401);
 assert.deepEqual([f.chain.asked.length,count(f,'world_gold_claim_tokens'),book(f,VAULT)],[0,0,0]);
 // The write checks it again by itself, whatever the route let through.
 const pay=token=>sha256(token).then(tokenHash=>creditGoldClaim(f.db,{program:goldClaimProgram('clonex-drip'),wallet:token[0]==='v'?VAULT:OTHER,tokens:new Map([[D1,VAULT]]),tokenHash,config:f.config,nowMs:NOW}));
 for(const c of ['v','x','y'])await assert.rejects(pay(c.repeat(43)),/AUTH_REQUIRED/,c);assert.equal(count(f,'world_gold_claim_tokens'),0);
 f.chain.v2={[W]:[v2(W,VAULT)]};assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:1,gold:1000});assert.equal(book(f),1000);
});
test('reads are limited: the client, then the wallet’s own share, then the budget all wallets share',async t=>{
 const f=await setup(t,{clones:{[D1]:W}}),asked=[];let refuse=null;f.state.allow=async(scope,key)=>{asked.push(scope+' '+key);return key!==refuse;};
 assert.equal((await f.claim('clonex-drip')).status,200);assert.deepEqual(asked,['home gold-claims:ip:1','home '+GOLD_CLAIMS_BUDGET+':'+W,'code '+GOLD_CLAIM_WRITE_BUDGET]);
 asked.length=0;assert.equal((await f.call()).status,200);assert.deepEqual(asked,['home gold-claims:ip:1','home '+GOLD_CLAIMS_BUDGET+':'+W,'code '+GOLD_CLAIMS_BUDGET],'one unit for a look at both programmes');
 const reads=f.chain.asked.length;
 refuse='gold-claims:ip:1';assert.equal((await f.claim('clonex-drip')).status,429);
 const closed={'imd-agent':{state:'unavailable'},'clonex-drip':{state:'unavailable'}};
 refuse=GOLD_CLAIMS_BUDGET+':'+W;assert.equal((await f.claim('clonex-drip')).status,503);assert.deepEqual((await f.call()).body.programs,closed);
 refuse=GOLD_CLAIM_WRITE_BUDGET;assert.deepEqual([(await f.claim('clonex-drip')).status,(await f.claim('clonex-drip')).body.error],[503,'OWNERSHIP_UNAVAILABLE']);
 refuse=GOLD_CLAIMS_BUDGET;assert.deepEqual((await f.call()).body.programs,closed);
 refuse=GOLD_CLAIMS_BUDGET+':'+W;asked.length=0;await f.claim('clonex-drip');assert.ok(!asked.some(k=>k.startsWith('code ')),'a wallet past its own share takes nothing from the shared budget');
 assert.equal(f.chain.asked.length,reads,'no chain read past a limit');assert.equal(book(f),1000);
 f.state.allow=async()=>{throw new LimiterMissing('AUTH_LIMITER');};assert.deepEqual([(await f.claim('clonex-drip')).status,(await f.claim('clonex-drip')).body.error],[503,'LIMITER_UNAVAILABLE']);
});
test('with any one rule of the migration missing the routes stay closed',async t=>{
 const f=await setup(t),raw=f.db.raw,rules=raw.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND tbl_name LIKE 'world_gold_claim%'").all();
 assert.equal(rules.length,10);
 for(const r of rules){raw.exec('DROP TRIGGER '+r.name);assert.equal(await goldClaimsReady(f.db),false,r.name);raw.exec(r.sql);assert.equal(await goldClaimsReady(f.db),true);}
});
test('wallets that only look cannot stop another wallet’s claim',async t=>{
 const f=await setup(t,{clones:{[D1]:W}}),spent=new Map();
 f.state.allow=async(scope,key)=>{const k=scope+' '+key,n=(spent.get(k)??0)+1;spent.set(k,n);return key==='gold-claims:ip:1'||n<=(scope==='code'?180:20);};
 for(let i=0;i<12;i++){const token=String.fromCharCode(65+i).repeat(43),wallet='0x'+(i+16).toString(16).repeat(20);await f.session(token,wallet);for(let k=0;k<20;k++)assert.equal((await f.call({cookie:token})).status,200);}
 assert.equal((await f.call()).body.programs['clonex-drip'].state,'unavailable','the budget for looking is spent');
 assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:1,gold:1000});
});
test('without the migration, a reviewed ledger or a database the routes stay closed',async t=>{
 const f=await setup(t,{clones:{[D1]:W}});assert.equal(await goldClaimsReady(f.db),true);
 f.state.config=null;assert.equal((await f.claim('clonex-drip')).status,503);f.state.config=f.config;f.state.db=undefined;assert.equal((await f.call()).status,503);
 const old=openD1(migrationFiles().filter(n=>Number(n.slice(0,4))<31));t.after(()=>old.raw.close());assert.equal(await goldClaimsReady(old),false);
 old.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(TOKEN),W,NOW-1,NOW+3600000,'old','EOA','ECDSA');
 f.state.db=old;for(const r of [await f.call(),await f.claim('clonex-drip')])assert.deepEqual([r.status,r.body.error],[503,'SCHEMA_INCOMPLETE']);
 f.state.db=f.db;f.db.raw.exec('DROP TRIGGER world_gold_claim_authority');assert.equal((await f.claim('clonex-drip')).body.error,'SCHEMA_INCOMPLETE');assert.equal(book(f),0);
});
test('the database itself refuses a wrong amount, a second use, a foreign token and any change afterwards',async t=>{
 const f=await setup(t),raw=f.db.raw,token=(id,patch={})=>{const r={contract:CLONEX,token_id:D1,program:'clonex-drip',claim_id:id,holder:W,...patch};raw.prepare('INSERT INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) VALUES(?,?,?,?,?)').run(r.contract,r.token_id,r.program,r.claim_id,r.holder);};
 const entry=(id,patch={})=>{const r={id,wallet:W,delta:1000,kind:'nft-claim',reference:'nft-claim:'+id,program:'clonex-drip',tokens:1,...patch};raw.prepare('INSERT INTO world_gold_claims(id,wallet,delta,kind,reference,program,tokens,created_ms) VALUES(?,?,?,?,?,?,?,?)').run(r.id,r.wallet,r.delta,r.kind,r.reference,r.program,r.tokens,NOW);};
 for(const [patch,why] of [[{contract:SEATS},/CLAIM_TOKEN_NOT_ALLOWED/],[{program:'x'},/CLAIM_TOKEN_NOT_ALLOWED/],[{token_id:0},/CLAIM_TOKEN_NOT_ALLOWED/],[{token_id:19765},/CLAIM_TOKEN_NOT_ALLOWED/],[{program:'imd-agent',contract:SEATS,token_id:2000},/CLAIM_TOKEN_NOT_ALLOWED/],[{holder:'0xZ'},/CHECK/]])assert.throws(()=>token('a',patch),why,JSON.stringify(patch));
 assert.throws(()=>entry('a'),/CLAIM_TOKENS_MISMATCH/,'no NFT, no GOLD');
 token('a');
 for(const [patch,why] of [[{delta:2000},/CLAIM_AMOUNT_MISMATCH/],[{tokens:2,delta:2000},/CLAIM_TOKENS_MISMATCH/],[{program:'imd-agent',delta:2000},/CLAIM_TOKENS_MISMATCH/],[{program:'x'},/CLAIM_TOKENS_MISMATCH/],[{reference:'r'},/INVALID_REFERENCE/],[{wallet:NONE},/INVALID_ADDRESS/],[{wallet:W.toUpperCase()},/INVALID_ADDRESS/],[{kind:'admin-grant'},/CHECK/]])assert.throws(()=>entry('a',patch),why,JSON.stringify(patch));
 assert.equal(book(f),0);entry('a');assert.equal(book(f),1000);
 assert.throws(()=>token('b'),/CLAIM_TOKEN_USED/,'the same NFT');assert.throws(()=>token('a',{token_id:D2}),/CLAIM_CLOSED/,'nothing joins a finished claim');
 for(const table of ['world_gold_claims','world_gold_claim_tokens'])for(const sql of [`DELETE FROM ${table}`,`UPDATE ${table} SET program='x'`])assert.throws(()=>raw.exec(sql),/IMMUTABLE_JOURNAL/);
 for(const sql of ['DELETE FROM world_gold_claim_programs','UPDATE world_gold_claim_programs SET gold=9'])assert.throws(()=>raw.exec(sql),/IMMUTABLE_CLAIM_PROGRAM/);
});
test('no form of REPLACE passes the database rules, and a balance is never reset by one',async t=>{
 const f=await setup(t,{clones:{[D1]:W}}),raw=f.db.raw;assert.equal((await f.claim('clonex-drip')).status,200);
 const token=(verb,id,tokenId)=>raw.prepare(verb+" INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) VALUES(?,?,'clonex-drip',?,?)").run(CLONEX,tokenId,id,W);
 const entry=(verb,id,extra=['',''])=>raw.exec(`${verb} INTO world_gold_claims(${extra[0]}id,wallet,delta,kind,reference,program,tokens,created_ms) VALUES(${extra[1]}'${id}','${W}',1000,'nft-claim','nft-claim:${id}','clonex-drip',1,${NOW})`);
 const first=raw.prepare('SELECT id FROM world_gold_claims').get().id;
 for(const verb of ['INSERT OR REPLACE','REPLACE','INSERT OR IGNORE'])assert.throws(()=>token(verb,'r',D1),/CLAIM_TOKEN_USED/,verb);
 for(const verb of ['INSERT OR REPLACE','REPLACE','INSERT OR IGNORE'])assert.throws(()=>entry(verb,first),/CLAIM_CLOSED/,verb);
 token('INSERT OR REPLACE','n',D2);assert.throws(()=>entry('INSERT OR REPLACE','n',['rowid,','1,']),/no column named rowid/,'an entry cannot be named by its rowid');
 entry('INSERT OR REPLACE','n');assert.equal(book(f),2000,'a new entry adds to the balance');assert.deepEqual([count(f,'world_gold_claims'),count(f,'world_gold_claim_tokens')],[2,2]);
 for(const verb of ['INSERT','INSERT OR REPLACE','REPLACE'])for(const program of ['clonex-drip','new'])assert.throws(()=>raw.exec(`${verb} INTO world_gold_claim_programs VALUES('${program}','${CLONEX}',1000000,1,19764,19764)`),/IMMUTABLE_CLAIM_PROGRAM/,verb+program);
 for(const table of ['world_gold_claims','world_gold_claim_tokens','world_gold_claim_programs'])assert.throws(()=>raw.exec(`UPDATE OR REPLACE ${table} SET program='x'`),/IMMUTABLE/);
});
test('Swarm 938cc3d8 finding 4: a claim’s keys are text; no other type can pass for an existing entry',async t=>{
 const f=await setup(t),raw=f.db.raw,blob=s=>new TextEncoder().encode(s);
 const token=(verb,id,n)=>raw.prepare(verb+" INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) VALUES(?,?,'clonex-drip',?,?)").run(CLONEX,n,id,W);
 const entry=(verb,id,reference='nft-claim:A',wallet=W)=>raw.prepare(verb+" INTO world_gold_claims(id,wallet,delta,kind,reference,program,tokens,created_ms) VALUES(?,?,1000,'nft-claim',?,'clonex-drip',1,?)").run(id,wallet,reference,NOW);
 token('INSERT','A',D1);entry('INSERT','A');assert.equal(book(f),1000);
 for(const verb of ['INSERT','INSERT OR REPLACE','REPLACE']){
  assert.throws(()=>token(verb,blob('A'),D2),/CHECK/,verb);assert.throws(()=>entry(verb,blob('A')),/CLAIM_CLOSED/,verb+': the reference is taken');}
 token('INSERT','B',D2);assert.throws(()=>entry('INSERT','B','nft-claim:B',blob(W)),/CHECK|INVALID/);assert.throws(()=>entry('INSERT OR REPLACE',blob('B'),'nft-claim:B'),/CLAIM_TOKENS_MISMATCH|CHECK/);
 // The two columns' own checks, without the triggers.
 raw.exec('DROP TRIGGER world_gold_claim_authority');for(const verb of ['INSERT','INSERT OR REPLACE'])assert.throws(()=>entry(verb,blob('A')),/CHECK/,verb);
 assert.deepEqual([book(f),count(f,'world_gold_claims'),raw.prepare('SELECT typeof(id) t FROM world_gold_claims').get().t],[1000,1,'text']);
});
test('a programme can never pay for more NFTs than its number, even if the application named wrong ones',async t=>{
 const f=await setup(t),p=goldClaimProgram('clonex-drip'),pay=ids=>creditGoldClaim(f.db,{program:p,wallet:W,tokens:new Map(ids.map(id=>[id,W])),tokenHash:hash,config:f.config,nowMs:NOW}),hash=await sha256(TOKEN);
 const all=Array.from({length:3053},(_,i)=>i+1);
 await assert.rejects(pay(all),/CLAIM_PROGRAM_LIMIT/);assert.equal(book(f),0);
 assert.deepEqual(await pay(all.slice(0,3052)),{tokens:3052,gold:3_052_000});await assert.rejects(pay([3053]),/CLAIM_PROGRAM_LIMIT/);assert.equal(book(f),3_052_000);
});
test('claimed GOLD pays for a service like any other',async t=>{
 const f=await setup(t,{clones:{[D1]:W}});await f.claim('clonex-drip');await f.service();const s=await f.snapshot();
 assert.equal(s.book,'997');assert.deepEqual(s.history.map(h=>h.kind).sort(),['nft-claim','service-payment']);
});
test('the Worker opens the routes only with WORLD_GOLD_CLAIMS, and uses the house rule for seats',async t=>{
 // The whole chain of the real Worker: sign-in session, IMD roster, recorded presence, ownerOf, D1.
 const f=await fixture();t.after(f.close);const now=START,chain=claimsChain({clones:{[D1]:W},seats:{7:W,8:W}}),imd=fakeImd({seats:{7:'707',8:'808'},owners:Object.assign(Array(2000).fill(null),{7:W,8:W}),online:[7]});
 const w=worldSetup({imd,chain:fakeChain({owners:{}})}),fetcher=async(url,init)=>String(url).includes('/getNFTsForOwner')?Response.json({ownedNfts:[],totalCount:0,pageKey:null}):chain.fetch(url,init);
 const worker=createWorker(w.gateway,fetcher,()=>now,undefined,()=>undefined,{config:async()=>f.config});
 f.db.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(TOKEN),W,now-1,now+3600000,'worker','EOA','ECDSA');
 const call=async(env,method='GET',body)=>worker.fetch(new Request(ORIGIN+GOLD_CLAIMS_PATH,{method,headers:{cookie:SESSION_COOKIE+'='+TOKEN,origin:ORIGIN,...body?{'content-type':'application/json'}:{}},body:body&&JSON.stringify(body)}),{...w.env,DB:f.db,...env},{waitUntil(){}});
 for(const value of [undefined,'','1','true'])assert.equal((await call({WORLD_GOLD_CLAIMS:value})).status,404,String(value));
 const on={WORLD_GOLD_CLAIMS:'enabled'},seen=await (await call(on)).json();
 assert.deepEqual(seen.programs,{'imd-agent':{state:'ok',complete:true,claimable:[7],used:[],waiting:[{id:8,reason:'not-seen'}]},'clonex-drip':{state:'ok',complete:true,claimable:[D1],used:[],waiting:[]}});
 assert.deepEqual((await (await call(on,'POST',{program:'imd-agent'})).json()).claimed,{tokens:1,gold:2000});assert.deepEqual((await (await call(on,'POST',{program:'clonex-drip'})).json()).claimed,{tokens:1,gold:1000});assert.equal(book(f),3000);
 f.db.raw.prepare('INSERT INTO seat_presence(token_id,owner,last_online_at,updated_at) VALUES(8,?,?,?)').run(W,now-86400000,now);
 assert.deepEqual((await (await call(on,'POST',{program:'imd-agent'})).json()).claimed,{tokens:1,gold:2000},'seen online under this owner within 24 h');
 assert.doesNotMatch(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'),/WORLD_GOLD_CLAIMS/,'the setting is not turned on in the repository');
});
test('Swarm 938cc3d8 finding 5: lookers who use up the seat index budget cannot stop a claim of a seat only the index names',async t=>{
 const f=await fixture();t.after(f.close);const now=START,chain=claimsChain({clones:{},seats:{7:W}}),imd=fakeImd({seats:{7:'707'},owners:Array(2000).fill(null),online:[7]});
 const w=worldSetup({imd,chain:fakeChain({owners:{}})});let indexed=0;
 const fetcher=async(url,init)=>String(url).includes('/getNFTsForOwner')?(indexed++,Response.json({ownedNfts:String(url).toLowerCase().includes(W.slice(2))?[{contract:{address:SEAT_COLLECTION},tokenId:'7'}]:[],totalCount:1,pageKey:null})):chain.fetch(url,init);
 const worker=createWorker(w.gateway,fetcher,()=>now,undefined,()=>undefined,{config:async()=>f.config}),spent=new Map();let looked=false;
 const env={...w.env,DB:f.db,WORLD_GOLD_CLAIMS:'enabled',CHAIN_LIMITER:{limit:async({key})=>{spent.set(key,(spent.get(key)??0)+1);return {success:key!=='chain:gold-claims:home'&&key!=='gold-claims:home'};}}};
 f.db.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(TOKEN),W,now-1,now+3600000,'worker','EOA','ECDSA');
 const call=async(method='GET',body)=>worker.fetch(new Request(ORIGIN+GOLD_CLAIMS_PATH,{method,headers:{cookie:SESSION_COOKIE+'='+TOKEN,origin:ORIGIN,...body?{'content-type':'application/json'}:{}},body:body&&JSON.stringify(body)}),env,{waitUntil(){}});
 const seen=(await (await call()).json()).programs['imd-agent'];looked=true;
 assert.deepEqual([looked,seen.complete,seen.claimable,indexed],[true,false,[],0],'the look was refused, and says it is not complete');
 const r=await (await call('POST',{program:'imd-agent'})).json();
 assert.deepEqual(r.claimed,{tokens:1,gold:2000},'the claim reads the index at once, on a budget of its own');assert.equal(book(f),2000);assert.equal(indexed,1);
 assert.deepEqual([...spent.keys()].map(k=>k.replace(/^chain:/,'')),['gold-claims:home','gold-claims-write:home']);
});
