import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fixture,W,B,NOW,H} from './world-gold-audit5-fixture.mjs';
import {openD1,migrationFiles} from './d1-sqlite.mjs';
import {claimsChain,v1,v2,SEATS,CLONEX,AZUKI,NONE,SOME_RIGHTS} from './gold-claims-chain.mjs';
import {fakeChain,fakeImd,setup as worldSetup,START} from './wallet-harness.mjs';
import {SESSION_COOKIE,sha256} from '../server/auth.ts';
import {LimiterMissing} from '../server/world-api.ts';
import {OwnershipUnavailable} from '../server/ownership.ts';
import {CLAIM_RULES_SHA256,CLONES_MAX,CLONES_PAGE,GOLD_CLAIMS_BUDGET,GOLD_CLAIM_WRITE_BUDGET,GOLD_CLAIMS_PATH,VAULTS_MAX,creditGoldClaim,goldClaimsReady,handleGoldClaims} from '../server/gold-claims.ts';
import {CLONEX_DRIP_IDS,isCloneXDrip} from '../server/clonex-drip.ts';
import {AZUKI_RARE_IDS,AZUKI_SPIRIT_IDS,azukiTier} from '../server/azuki-tiers.ts';
import {readHeldScan} from '../server/held-scan.ts';
import {DELEGATIONS_ANSWER_MAX} from '../server/clone-pods.ts';
import {GOLD_CLAIM_PROGRAMS,goldClaimProgram} from '../src/shared/goldClaims.ts';
import {SEAT_COLLECTION} from '../src/world/market.ts';
import {createWorker} from '../worker/app.ts';

const ORIGIN='https://imdember.com',TOKEN='t'.repeat(43),TOKEN_B='u'.repeat(43),VAULT='0x'+'d'.repeat(40),VAULT2='0x'+'e'.repeat(40),OTHER='0x'+'c'.repeat(40);
const [D1,D2,D3,D4,D5]=CLONEX_DRIP_IDS,PLAIN=Array.from({length:19764},(_,i)=>i+1).filter(id=>!isCloneXDrip(id));
const [S1,S2]=AZUKI_SPIRIT_IDS,[R1,R2]=AZUKI_RARE_IDS,AZ=Array.from({length:10000},(_,i)=>i).filter(id=>azukiTier(id)==='azuki');
const seat=(tokenId,counts=true,reason='offline-24h')=>({tokenId:String(tokenId),agentId:'a'+tokenId,online:counts,lastOnlineAt:NOW,counts,...counts?{}:{reason}});
const count=(f,table)=>f.db.raw.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
const book=(f,wallet=W)=>f.db.raw.prepare('SELECT balance FROM economy_gold_accounts WHERE wallet=?').get(wallet)?.balance??0;
/** The handler over the real migrations. `seats[wallet]`: that wallet's household as server/ownership.ts would give it. */
async function setup(t,{clones={},azukis={},owners={},seats={}}={}){
 const f=await fixture();t.after(f.close);
 const session=async(token,wallet,patch={})=>f.db.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(token),wallet,NOW-1,NOW+3600000,'claim-'+token[0],patch.type??'EOA',patch.method??'ECDSA');
 await session(TOKEN,W);await session(TOKEN_B,B);
 const c=claimsChain({clones,azukis,seats:owners}),state={now:NOW,allow:undefined,config:f.config,recheck:undefined,homeFails:false,homeAsked:[],db:f.db};
 const home=async (wallet,claim)=>{state.homeAsked.push(claim);if(state.homeFails)throw new OwnershipUnavailable();return {address:wallet,seats:seats[wallet]??[],eligible:0,size:null,block:1,checkedAt:state.now,presence:'fresh',...state.recheck?{recheck:state.recheck}:{}};};
 const call=async({method='GET',cookie=TOKEN,origin=ORIGIN,body,type='application/json',path=GOLD_CLAIMS_PATH}={})=>{
  const headers={...cookie?{cookie:SESSION_COOKIE+'='+cookie}:{},...origin?{origin}:{},...body===undefined?{}:{'content-type':type}};
  const r=await handleGoldClaims(new Request(ORIGIN+path,{method,headers,body:body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body)}),{db:state.db,config:state.config,chain:c,home,now:()=>state.now,allow:state.allow,client:'ip:1'});
  return r?{status:r.status,headers:r.headers,body:await r.json()}:null;};
 const claim=(program,options={})=>call({method:'POST',body:{program},...options});
 return {...f,session,chain:c,state,call,claim,seats};
}

test('the programmes are the owner’s decision, and the database holds the same ones',()=>{
 assert.deepEqual(GOLD_CLAIM_PROGRAMS.map(p=>[p.id,p.gold]),[['imd-agent',2000],['clonex-drip',1000],['clonex',500],['azuki-spirit',2000],['azuki-rare',1000],['azuki',500]]);
 assert.equal(GOLD_CLAIM_PROGRAMS[0].contract,SEAT_COLLECTION);assert.equal(GOLD_CLAIM_PROGRAMS[1].contract,'0x49cF6f5d44E70224e2E23fDcdd2C053F30aDA28B'.toLowerCase());
 assert.ok(GOLD_CLAIM_PROGRAMS.slice(3).every(p=>p.contract==='0xED5AF388653567Af2F388E6224dC7C4b3241C544'.toLowerCase()));assert.equal(goldClaimProgram('clonex').contract,CLONEX);
 const db=openD1(),rows=db.raw.prepare('SELECT program id,contract,gold,first_token firstToken,last_token lastToken,max_tokens maxTokens FROM world_gold_claim_programs ').all().map(r=>({...r}));db.raw.close();
 const byId=list=>[...list].sort((a,b)=>a.id<b.id?-1:1);assert.deepEqual(byId(rows),byId(GOLD_CLAIM_PROGRAMS.map(p=>({...p}))));
 assert.equal(rows.reduce((n,r)=>n+r.gold*r.maxTokens,0),20_982_000);
 assert.equal(rows.filter(r=>r.contract===CLONEX).reduce((n,r)=>n+r.maxTokens,0),19764);assert.equal(rows.filter(r=>r.contract===AZUKI).reduce((n,r)=>n+r.maxTokens,0),10000,'every NFT of a collection has exactly one place');
 assert.equal(goldClaimProgram('imd-agent').id,'imd-agent');assert.equal(goldClaimProgram('x'),undefined);
});
test('the MURAKAMI DRIP list is the checked one',()=>{
 assert.equal(CLONEX_DRIP_IDS.length,3052);assert.equal(new Set(CLONEX_DRIP_IDS).size,3052);
 assert.ok(CLONEX_DRIP_IDS.every((id,i)=>Number.isSafeInteger(id)&&id>=1&&id<=19764&&(i===0||id>CLONEX_DRIP_IDS[i-1])),'in order, in range');
 assert.equal(createHash('sha256').update(CLONEX_DRIP_IDS.join(',')).digest('hex'),'e8db05711536c45c1d3025189b4a11e8d0c11d5bc584989f8151591f5d86d6a0');
 // Read on Arweave by hand: tokens 1 and 2 have the trait; 418, 9653, 12902 and 19764 do not.
 for(const id of [1,2])assert.ok(isCloneXDrip(id));for(const id of [0,418,9653,12902,19764,19765])assert.ok(!isCloneXDrip(id));
});
test('the Azuki lists are the checked ones, and each Azuki has one tier',()=>{
 const hash=l=>createHash('sha256').update(l.join(',')).digest('hex');
 assert.deepEqual([AZUKI_SPIRIT_IDS.length,AZUKI_RARE_IDS.length,AZ.length],[97,857,9046]);assert.deepEqual([97,857,9046],['azuki-spirit','azuki-rare','azuki'].map(id=>goldClaimProgram(id).maxTokens));
 for(const l of [AZUKI_SPIRIT_IDS,AZUKI_RARE_IDS])assert.ok(l.every((id,i)=>Number.isSafeInteger(id)&&id>=0&&id<=9999&&(i===0||id>l[i-1])),'in order, in range');
 assert.ok(AZUKI_RARE_IDS.every(id=>!AZUKI_SPIRIT_IDS.includes(id)),'a Spirit is only a Spirit');
 assert.equal(hash(AZUKI_SPIRIT_IDS),'d83f1f2500535766994025bfa3704380c716b9dfa25d2304bff1d939675d7934');assert.equal(hash(AZUKI_RARE_IDS),'22ddde495979a08ad62b89f204fb413306c5dd3dcd09b2f4dcf8f539246fb067');
});
test('only a whole, ordered answer of the scan is read',()=>{
 const w=(i,id)=>(BigInt(i)<<32n|BigInt(id)).toString(16).padStart(64,'0'),read=(...x)=>readHeldScan('0x'+x.join(''),10,19,2);
 assert.deepEqual(read(),[]);assert.deepEqual(read(w(1,10),w(0,19)),[{holder:1,id:10},{holder:0,id:19}]);
 for(const bad of [[w(0,9)],[w(0,20)],[w(2,10)],[w(0,12),w(0,12)],[w(0,12),w(0,11)],['f'+w(0,12).slice(1)],[w(0,12),'ab']])assert.equal(read(...bad),null,JSON.stringify(bad));
 for(const bad of [undefined,null,'',5,'0x'+w(0,10).repeat(11)])assert.equal(readHeldScan(bad,10,19,2),null);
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
test('CloneX: 1,000 GOLD for each MURAKAMI DRIP, 500 by a claim of their own for the others, and never twice after a sale',async t=>{
 const f=await setup(t,{clones:{[D1]:W,[D2]:W,[PLAIN[0]]:W,[D3]:B}});
 assert.deepEqual((await f.call()).body.programs['clonex-drip'],{state:'ok',complete:true,claimable:[D1,D2],used:[],waiting:[]});
 assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:2,gold:2000});assert.equal(book(f),2000);
 f.chain.clones[D1]=B;
 const after=await f.claim('clonex-drip',{cookie:TOKEN_B});
 assert.deepEqual(after.body.claimed,{tokens:1,gold:1000});assert.deepEqual(after.body.view.used,[D1,D3]);assert.equal(book(f,B),1000);
 assert.deepEqual(f.db.raw.prepare('SELECT token_id id,holder FROM world_gold_claim_tokens ORDER BY token_id').all().map(r=>[r.id,r.holder]),[[D1,W],[D2,W],[D3,B]]);
});
test('every NFT is paid by one programme only, at the amount of its own',async t=>{
 const f=await setup(t,{clones:{[D1]:W,[PLAIN[0]]:W,[PLAIN[1]]:W},azukis:{[S1]:W,[R1]:W,[R2]:W,[AZ[0]]:W,[AZ[1]]:W,[AZ[2]]:W,[S2]:B}});
 const v=(await f.call()).body.programs;assert.deepEqual(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,x.claimable])),{'imd-agent':[],'clonex-drip':[D1],'clonex':[PLAIN[0],PLAIN[1]],'azuki-spirit':[S1],'azuki-rare':[R1,R2],'azuki':[AZ[0],AZ[1],AZ[2]]});assert.equal(book(f),0);
 let sum=0;for(const [program,tokens,gold] of [['clonex',2,1000],['azuki-spirit',1,2000],['azuki-rare',2,2000],['azuki',3,1500],['clonex-drip',1,1000]]){assert.deepEqual((await f.claim(program)).body.claimed,{tokens,gold},program);sum+=gold;assert.equal(book(f),sum);assert.deepEqual((await f.claim(program)).body.claimed,{tokens:0,gold:0},program+' again');}
 // Even if the application named an NFT under another programme, the database has it as used, in either order.
 const hash=await sha256(TOKEN),pay=(program,id)=>creditGoldClaim(f.db,{program:goldClaimProgram(program),wallet:W,tokens:new Map([[id,W]]),tokenHash:hash,config:f.config,nowMs:NOW});
 for(const [p,id] of [['clonex',D1],['clonex-drip',PLAIN[0]],['azuki',S1],['azuki-spirit',R1],['azuki-rare',AZ[0]]])assert.deepEqual(await pay(p,id),{tokens:0,gold:0},p);assert.equal(book(f),sum);
 f.chain.azukis[S1]=B;const sold=(await f.claim('azuki-spirit',{cookie:TOKEN_B})).body;assert.deepEqual([sold.claimed,sold.view.used],[{tokens:1,gold:2000},[S1,S2].sort((a,b)=>a-b)],'sold after a claim: used');
});
test('an id the programmes do not know is left out and does not stop the others',async t=>{
 const f=await setup(t,{clones:{[PLAIN[0]]:W,19765:W}});assert.deepEqual((await f.call()).body.programs.clonex.claimable,[PLAIN[0]]);assert.deepEqual((await f.claim('clonex')).body.claimed,{tokens:1,gold:500});
});
test('Azuki is looked for in pages at the block of the balances, and only for wallets that hold some',async t=>{
 const f=await setup(t,{azukis:{0:W,1999:W,2000:VAULT,9999:W,[AZ[5]]:OTHER}});f.chain.v2={[W]:[v2(W,VAULT),v2(W,VAULT2)]};
 const all=v=>['azuki-spirit','azuki-rare','azuki'].flatMap(p=>v[p].claimable).sort((a,b)=>a-b);assert.deepEqual(all((await f.call()).body.programs),[0,1999,2000,9999]);
 const mine=f.chain.scans.filter(s=>s.holders.includes(W)),theirs=f.chain.scans.filter(s=>!s.holders.includes(W));
 for(const s of [mine,theirs])assert.deepEqual(s.map(p=>[p.first,p.last]).sort((a,b)=>a[0]-b[0]),[[0,1999],[2000,3999],[4000,5999],[6000,7999],[8000,9999]]);
 assert.ok(f.chain.scans.every(s=>BigInt(s.block)===f.chain.block));assert.ok(theirs.every(s=>s.holders.length===1&&s.holders[0]===VAULT),'an empty vault is not looked for');
 const none=await setup(t,{clones:{[D1]:W}});await none.call();assert.equal(none.chain.scans.length,0,'no Azuki, no scan');
 const registry=none.chain.asked.filter(a=>a.registry).length,one=await setup(t,{clones:{[D1]:W}});await one.claim('clonex');assert.equal(registry,one.chain.asked.filter(a=>a.registry).length,'the delegate lists are read once for both collections');
});
test('an Azuki scan that fails, or finds more or fewer than the balance, is "unavailable" and credits nothing',async t=>{
 for(const scan of ['http','error','empty','short','twice','stranger','odd']){
  const f=await setup(t,{clones:{[D1]:W},azukis:{[AZ[0]]:W,[AZ[1]]:W}});f.chain.scan=scan;const v=(await f.call()).body.programs;
  assert.deepEqual(['azuki-spirit','azuki-rare','azuki','clonex-drip'].map(p=>v[p].state),['unavailable','unavailable','unavailable','ok'],scan);
  const r=await f.claim('azuki');assert.deepEqual([r.status,r.body.error,book(f),count(f,'world_gold_claim_tokens')],[503,'OWNERSHIP_UNAVAILABLE',0,0],scan);
  f.chain.scan='ok';assert.deepEqual((await f.claim('azuki')).body.claimed,{tokens:2,gold:1000},scan);
 }
 // A vault's scan that fails does not stop the wallet's own claim: the answer is only marked not complete.
 const f=await setup(t,{azukis:{[AZ[0]]:W,[AZ[1]]:VAULT}});f.chain.v2={[W]:[v2(W,VAULT)]};const real=f.chain.fetch;f.chain.fetch=async(u,i)=>i.body.includes(VAULT.slice(2))&&!JSON.parse(i.body).params[0].to?new Response('no',{status:500}):real(u,i);
 const r=await f.claim('azuki');assert.deepEqual([r.body.claimed,r.body.view.complete],[{tokens:1,gold:500},false]);
});
test('a vault’s Azuki: the whole wallet, the Azuki contract or one token, and not a delegation made for CloneX',async t=>{
 const f=await setup(t,{clones:{[PLAIN[0]]:VAULT},azukis:{[AZ[0]]:W,[AZ[1]]:VAULT,[AZ[2]]:VAULT}});
 for(const [name,list,azuki,clonex] of [['whole',[v2(W,VAULT)],[AZ[0],AZ[1],AZ[2]],[PLAIN[0]]],['Azuki',[v2(W,VAULT,{type_:2,contract_:AZUKI})],[AZ[0],AZ[1],AZ[2]],[]],['CloneX',[v2(W,VAULT,{type_:2,contract_:CLONEX})],[AZ[0]],[PLAIN[0]]],['one',[v2(W,VAULT,{type_:3,contract_:AZUKI,tokenId:BigInt(AZ[2])})],[AZ[0],AZ[2]],[]],['one, out of range',[v2(W,VAULT,{type_:3,contract_:AZUKI,tokenId:10000n})],[AZ[0]],[]]]){
  f.chain.v2={[W]:list};const v=(await f.call()).body.programs;assert.deepEqual([v.azuki.claimable,v.clonex.claimable],[azuki,clonex],name);}
});
test('a database without migrations/0034, or with one programme changed, is not served',async t=>{
 const before=openD1(migrationFiles().filter(n=>Number(n.slice(0,4))<34));t.after(()=>before.raw.close());assert.equal(await goldClaimsReady(before),false);
 const old=before.raw.prepare("SELECT sql FROM sqlite_master WHERE name='world_gold_claim_programs_no_insert'").get().sql,f=await setup(t),raw=f.db.raw;
 assert.equal(raw.prepare("SELECT sql FROM sqlite_master WHERE name='world_gold_claim_programs_no_insert'").get().sql,old,'the rule 0034 lifts is put back as it was');
 const lifted=(name,change)=>{const sql=raw.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(name).sql;raw.exec('DROP TRIGGER '+name);raw.exec(change);raw.exec(sql);};
 const update=raw.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='world_gold_claim_programs' AND sql LIKE '%BEFORE UPDATE%'").get().name;
 lifted(update,"UPDATE world_gold_claim_programs SET gold=501 WHERE program='azuki'");assert.equal(await goldClaimsReady(f.db),false);
 lifted(update,"UPDATE world_gold_claim_programs SET gold=500 WHERE program='azuki'");assert.equal(await goldClaimsReady(f.db),true);
 lifted('world_gold_claim_programs_no_insert',`INSERT INTO world_gold_claim_programs VALUES('extra','${OTHER}',1,0,1,1)`);assert.equal(await goldClaimsReady(f.db),false,'a programme the code does not know');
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
 for(const registry of ['http','error','empty','short','refused','long']){
  const f=await setup(t,{clones:{[D1]:W,[D2]:VAULT}});f.chain.v2={[W]:[v2(W,VAULT)]};f.chain.registry=registry;
  const r=await f.claim('clonex-drip');assert.deepEqual([r.status,r.body.claimed,r.body.view.complete],[200,{tokens:1,gold:1000},false],registry);
  f.chain.registry='ok';assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:1,gold:1000},registry+': the rest later');
 }
 // Only v1's list cannot be read: v2's vault is found when each registry is asked by itself (cb007014 finding 1).
 const f=await setup(t,{clones:{[D1]:W,[D2]:VAULT}});f.chain.v2={[W]:[v2(W,VAULT)]};f.chain.registry='garbled';
 const r=await f.claim('clonex-drip');assert.deepEqual([r.status,r.body.claimed,r.body.view.complete],[200,{tokens:2,gold:2000},false]);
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
 f.chain.clones=fill(CLONES_PAGE+7,W);
 const whole=(await f.call()).body.programs['clonex-drip'];assert.deepEqual([whole.complete,whole.claimable.length],[true,CLONES_PAGE+7]);
 const pages=f.chain.asked.filter(a=>!a.registry&&a.block!=='latest');assert.deepEqual(pages.map(p=>p.targets.length),[CLONES_PAGE,7]);assert.ok(pages.every(p=>BigInt(p.block)===f.chain.block));
 f.chain.clones=fill(CLONES_MAX,W);assert.equal((await f.call()).body.programs['clonex-drip'].complete,true);
 f.chain.clones=fill(CLONES_MAX+1,W);const cut=(await f.claim('clonex-drip')).body;assert.deepEqual([cut.view.complete,cut.claimed.tokens],[false,CLONES_MAX]);
 const many=Array.from({length:VAULTS_MAX+1},(_,i)=>'0x'+(i+1).toString(16).padStart(40,'0'));f.chain.clones=Object.fromEntries(many.map((v,i)=>[CLONEX_DRIP_IDS[i],v]));f.chain.v2={[W]:many.map(v=>v2(W,v))};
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
 const broken=await setup(t,{clones:{[D1]:W}});broken.db.raw.exec("CREATE TRIGGER fault BEFORE UPDATE ON economy_gold_accounts BEGIN SELECT RAISE(ABORT,'disk'); END");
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
 assert.equal((await f.claim('clonex-drip')).status,200);assert.deepEqual(asked,['home gold-claims-write:ip:1','home '+GOLD_CLAIM_WRITE_BUDGET+':'+W,'code '+GOLD_CLAIM_WRITE_BUDGET]);
 asked.length=0;assert.equal((await f.call()).status,200);assert.deepEqual(asked,['home gold-claims:ip:1','home '+GOLD_CLAIMS_BUDGET+':'+W,'code '+GOLD_CLAIMS_BUDGET],'one unit for a look at every programme');
 const reads=f.chain.asked.length;
 refuse='gold-claims-write:ip:1';assert.equal((await f.claim('clonex-drip')).status,429);refuse='gold-claims:ip:1';assert.equal((await f.call()).status,429);
 const closed=Object.fromEntries(GOLD_CLAIM_PROGRAMS.map(p=>[p.id,{state:'unavailable'}]));
 refuse=GOLD_CLAIM_WRITE_BUDGET+':'+W;assert.equal((await f.claim('clonex-drip')).status,503);refuse=GOLD_CLAIMS_BUDGET+':'+W;assert.deepEqual((await f.call()).body.programs,closed);
 refuse=GOLD_CLAIM_WRITE_BUDGET;assert.deepEqual([(await f.claim('clonex-drip')).status,(await f.claim('clonex-drip')).body.error],[503,'OWNERSHIP_UNAVAILABLE']);
 refuse=GOLD_CLAIMS_BUDGET;assert.deepEqual((await f.call()).body.programs,closed);
 refuse=GOLD_CLAIM_WRITE_BUDGET+':'+W;asked.length=0;await f.claim('clonex-drip');assert.ok(!asked.some(k=>k.startsWith('code ')),'a wallet past its own share takes nothing from the shared budget');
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
 f.state.allow=async(scope,key)=>{const k=scope+' '+key,n=(spent.get(k)??0)+1;spent.set(k,n);return /^gold-claims(-write)?:ip:1$/.test(key)||n<=(scope==='code'?180:20);};
 for(let i=0;i<12;i++){const token=String.fromCharCode(65+i).repeat(43),wallet='0x'+(i+16).toString(16).repeat(20);await f.session(token,wallet);for(let k=0;k<20;k++)assert.equal((await f.call({cookie:token})).status,200);}
 assert.equal((await f.call()).body.programs['clonex-drip'].state,'unavailable','the budget for looking is spent');
 assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:1,gold:1000});
});
test('Swarm 42b22f94 finding 2: migrations/0034 applied twice, or stopped anywhere and applied again, never leaves the programmes open',async t=>{
 const sql=readFileSync(new URL('../migrations/0034_gold_claim_programs.sql',import.meta.url),'utf8'),steps=sql.replace(/^--.*$/gm,'').split(/;\s*\n(?!BEGIN)/).map(s=>s.trim()).filter(Boolean);assert.equal(steps.length,6);
 const closed=(raw,at)=>{for(const q of ["INSERT INTO world_gold_claim_programs VALUES('azuki-x','"+AZUKI+"',1000000,0,9999,10000)","INSERT OR REPLACE INTO world_gold_claim_programs VALUES('imd-agent','"+SEATS+"',9,0,1999,2000)","INSERT OR REPLACE INTO world_gold_claim_programs VALUES('clonex-drip','"+CLONEX+"',9,1,19764,3052)",
  "UPDATE world_gold_claim_programs SET gold=9","DELETE FROM world_gold_claim_programs",
  // Swarm 4c844e6c finding 1: a right name with one wrong value, and a right row put over another programme's rowid.
  "INSERT INTO world_gold_claim_programs VALUES('azuki','"+AZUKI+"',1000000000,0,9999,1000000)","INSERT INTO world_gold_claim_programs VALUES('azuki','"+CLONEX+"',500,0,9999,9046)","INSERT INTO world_gold_claim_programs VALUES('azuki','"+AZUKI+"',501,0,9999,9046)","INSERT INTO world_gold_claim_programs VALUES('azuki','"+AZUKI+"',500,1,9999,9046)","INSERT INTO world_gold_claim_programs VALUES('azuki','"+AZUKI+"',500,0,9998,9046)","INSERT INTO world_gold_claim_programs VALUES('azuki','"+AZUKI+"',500,0,9999,9047)",
  ...[1,2].map(id=>"INSERT OR REPLACE INTO world_gold_claim_programs(rowid,program,contract,gold,first_token,last_token,max_tokens) VALUES("+id+",'clonex','"+CLONEX+"',500,1,19764,16712)"),...raw.prepare("SELECT 1 FROM world_gold_claim_programs WHERE program='azuki'").get()?["INSERT OR REPLACE INTO world_gold_claim_programs VALUES('azuki','"+AZUKI+"',50000,0,9999,9046)"]:[]])assert.throws(()=>raw.exec(q),/IMMUTABLE_CLAIM_PROGRAM/,at+': '+q);};
 for(let stop=0;stop<=steps.length;stop++){
  const db=openD1(migrationFiles().filter(n=>Number(n.slice(0,4))<34));t.after(()=>db.raw.close());
  for(const s of steps.slice(0,stop))db.raw.exec(s+';');closed(db.raw,'stopped after '+stop);
  // Swarm d66773f1 finding 1: a right row is refused too, unless it names its own rowid.
  for(const p of GOLD_CLAIM_PROGRAMS.slice(2))for(const id of [null,-1,0,1,2,3,4,5,6,7]){const own=GOLD_CLAIM_PROGRAMS.indexOf(p)+1,open=stop===2&&id===own;
   for(const verb of ['INSERT','INSERT OR REPLACE']){const put=()=>db.raw.prepare(verb+' INTO world_gold_claim_programs(rowid,program,contract,gold,first_token,last_token,max_tokens) VALUES(?,?,?,?,?,?,?)').run(id,p.id,p.contract,p.gold,p.firstToken,p.lastToken,p.maxTokens);
    if(open){db.raw.exec('SAVEPOINT s');put();db.raw.exec('ROLLBACK TO s;RELEASE s');}else assert.throws(put,/IMMUTABLE_CLAIM_PROGRAM/,[stop,verb,p.id,id].join(' '));}}
  for(let again=0;again<3;again++){db.raw.exec(sql);assert.equal(await goldClaimsReady(db),true);closed(db.raw,'stopped after '+stop+', applied again');}
  assert.deepEqual(db.raw.prepare('SELECT rowid id,program FROM world_gold_claim_programs ORDER BY rowid').all().map(r=>[r.id,r.program]),GOLD_CLAIM_PROGRAMS.map((p,i)=>[i+1,p.id]));
  assert.deepEqual(db.raw.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='world_gold_claim_programs' ORDER BY name").all().map(r=>r.name),['delete','insert','update'].map(x=>'world_gold_claim_programs_no_'+x));
 }
});
test('Swarm d66773f1 finding 6: the rule of 0034 is in force where an earlier form of the file was stopped half way',async t=>{
 const sql=readFileSync(new URL('../migrations/0034_gold_claim_programs.sql',import.meta.url),'utf8'),steps=sql.replace(/^--.*$/gm,'').split(/;\s*\n(?!BEGIN)/).map(s=>s.trim()).filter(Boolean);
 for(let stop=2;stop<=steps.length;stop++){
  const db=openD1(migrationFiles().filter(n=>Number(n.slice(0,4))<34));t.after(()=>db.raw.close());
  // Submission41's first two statements: this rule compared the name only.
  db.raw.exec("CREATE TRIGGER IF NOT EXISTS world_gold_claim_programs_0034 BEFORE INSERT ON world_gold_claim_programs WHEN NEW.program NOT IN ('clonex','azuki-spirit','azuki-rare','azuki') OR EXISTS(SELECT 1 FROM world_gold_claim_programs WHERE program=NEW.program) BEGIN SELECT RAISE(ABORT,'IMMUTABLE_CLAIM_PROGRAM'); END; DROP TRIGGER IF EXISTS world_gold_claim_programs_no_insert;");
  for(const s of steps.slice(0,stop))db.raw.exec(s+';');
  for(const q of ["INSERT INTO world_gold_claim_programs VALUES('azuki','"+AZUKI+"',1000000000,0,9999,1000000)","INSERT OR REPLACE INTO world_gold_claim_programs(rowid,program,contract,gold,first_token,last_token,max_tokens) VALUES(1,'clonex','"+CLONEX+"',500,1,19764,16712)"])assert.throws(()=>db.raw.exec(q),/IMMUTABLE_CLAIM_PROGRAM/,stop+': '+q);
  db.raw.exec(sql);assert.equal(await goldClaimsReady(db),true);assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'world_gold_claim_programs_0034%'").get().n,0);
 }
});
test('Swarm 42b22f94 and 4c844e6c finding 2: any of the ten rules made again with less in it keeps the routes closed',async t=>{
 const f=await setup(t),raw=f.db.raw,rules=raw.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND tbl_name IN ('world_gold_claims','world_gold_claim_tokens','world_gold_claim_programs') ORDER BY name").all();assert.equal(rules.length,10);
 const made=raw.prepare("SELECT type,name,tbl_name t,sql FROM sqlite_master WHERE tbl_name IN ('world_gold_claims','world_gold_claim_tokens','world_gold_claim_programs') AND sql IS NOT NULL ORDER BY type,name").all();assert.equal(made.length,16);
 assert.equal(createHash('sha256').update(JSON.stringify(made.map(o=>[o.type,o.name,o.t,o.sql.replaceAll('\r\n','\n')]))).digest('hex'),CLAIM_RULES_SHA256);
 const put=async(name,sql)=>{raw.exec('DROP TRIGGER '+name);raw.exec(sql);return goldClaimsReady(f.db);};
 for(const {name,sql} of rules){
  const last=sql.lastIndexOf('SELECT CASE'),weaker=[sql.replace(' BEGIN',' WHEN 1=0 BEGIN'),...last>0?[sql.slice(0,last)+'END']:[]];
  for(const weak of weaker){assert.notEqual(weak,sql);assert.equal(await put(name,weak),false,name);}
  assert.equal(await put(name,sql),true,name);
  // The migration's line ends differ between checkouts; that alone is not another rule.
  for(const same of [sql.replaceAll('\r\n','\n'),sql.replaceAll('\r\n','\n').replaceAll('\n','\r\n')])assert.equal(await put(name,same),true,name);}
});
test('Swarm d66773f1 finding 2: a carriage return anywhere but a line end is another rule',async t=>{
 const f=await setup(t),raw=f.db.raw,sql=raw.prepare("SELECT sql FROM sqlite_master WHERE name='world_gold_claim_authority'").get().sql,put=async s=>{raw.exec('DROP TRIGGER world_gold_claim_authority');raw.exec(s);return goldClaimsReady(f.db);};
 raw.exec('CREATE TABLE world_gold_claim(program TEXT,max_tokens INTEGER)');raw.exec('CREATE TABLE world_gold_claim_program(program TEXT,gold INTEGER,max_tokens INTEGER)');
 for(const [from,to] of [['(SELECT max_tokens FROM world_gold_claim_programs','(SELECT max_tokens FROM world_gold_claim\r_programs'],['(SELECT gold FROM world_gold_claim_programs','(SELECT gold FROM world_gold_claim_program\rs'],["'0x"+'0'.repeat(40)+"'","'0x"+'0'.repeat(20)+'\r'+'0'.repeat(20)+"'"]]){
  const weak=sql.replace(from,to);assert.notEqual(weak,sql);assert.equal(await put(weak),false,JSON.stringify(to));assert.equal(await put(sql),true);}
});
test('Swarm d66773f1 finding 3: a claim table made again with less in it, or one object too many on it, keeps the routes closed',async t=>{
 const names=['world_gold_claims','world_gold_claim_tokens','world_gold_claim_programs'];
 const again=async(name,change)=>{const f=await setup(t),raw=f.db.raw,on=raw.prepare("SELECT type,sql FROM sqlite_master WHERE tbl_name=? AND sql IS NOT NULL ORDER BY type='trigger'").all(name),table=on.find(o=>o.type==='table').sql,made=change(table);
  const rows=raw.prepare('SELECT * FROM '+name).all();raw.exec('DROP TABLE '+name);raw.exec(made);for(const r of rows)raw.prepare('INSERT INTO '+name+' VALUES('+Object.keys(r).map(()=>'?').join()+')').run(...Object.values(r));
  for(const o of on)if(o.type!=='table')raw.exec(o.sql);return [made!==table,await goldClaimsReady(f.db)];};
 for(const name of names){
  assert.deepEqual(await again(name,s=>s),[false,true],name+' made again as it was');
  for(const less of [s=>s.replace(' WITHOUT ROWID',''),s=>s.replace(/,\s*PRIMARY KEY\(contract,token_id\)\s*\) WITHOUT ROWID/,')').replace(/ PRIMARY KEY( NOT NULL)?/,'').replace(' WITHOUT ROWID',''),s=>s.replace(/ CHECK\(typeof\(\w+\)='\w+'( AND \w+>=?\w+)?\)/,''),s=>s.replace(' UNIQUE','')]){
   const [changed,ready]=await again(name,less);if(changed)assert.equal(ready,false,name+' '+less);}
 }
 const f=await setup(t),raw=f.db.raw;
 for(const name of names)for(const table of [name,name.toUpperCase(),'"'+name+'"'])for(const [make,drop] of [['CREATE TRIGGER extra AFTER INSERT ON '+table+' BEGIN UPDATE economy_gold_accounts SET balance=balance+1; END','DROP TRIGGER extra'],['CREATE INDEX extra ON '+table+'(program)','DROP INDEX extra']]){
  raw.exec(make);assert.equal(await goldClaimsReady(f.db),false,make);raw.exec(drop);assert.equal(await goldClaimsReady(f.db),true,drop);}
});
// Swarm 42b22f94 finding 1. The chain's answers are kept from one look and given again, so the fake chain's own work is not
// counted; what is measured is the whole request, on this computer's processor and not Cloudflare's.
test('Swarm 42b22f94 finding 1: a look and a claim at the code’s own limits cost well under the Worker’s CPU a request',async t=>{
 const cpu=Number(/"cpu_ms"\s*:\s*(\d+)/.exec(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'))[1]);assert.equal(cpu,50);
 const vaults=Array.from({length:VAULTS_MAX},(_,i)=>'0x'+(i+4097).toString(16).padStart(40,'0')),clones={},azukis={};
 for(let i=0;i<CLONES_MAX;i++){clones[1+i*7]=W;azukis[i*4]=W;}
 vaults.forEach((v,k)=>{const each=CLONES_MAX/VAULTS_MAX;for(let j=0;j<each;j++){clones[10000+k*each+j]=v;azukis[5001+(k*each+j)*4]=v;}});
 const f=await setup(t,{clones,azukis}),plain=f.chain.fetch,kept=new Map();f.chain.v2={[W]:vaults.map(v=>v2(W,v))};
 // A stranger's delegations from addresses that hold nothing, as many as the registries' answer may have (4c844e6c, finding 4).
 const strangers=620;f.chain.v1={[W]:Array.from({length:strangers},(_,i)=>v1(W,'0xabc'+String(i).padStart(37,'0')))};
 f.chain.fetch=async(url,init)=>{let a=kept.get(init.body);if(a===undefined)kept.set(init.body,a=await (await plain(url,init)).text());return new Response(a);};
 const first=(await f.call()).body.programs,sent=[...kept.keys()].reduce((n,x)=>n+x.length,0),got=[...kept.values()].reduce((n,x)=>n+x.length,0);
 // How much is written and read decides the cost, and it does not depend on how busy this computer is.
 assert.ok(sent<1_350_000&&got<1_250_000,sent+' sent, '+got+' read');assert.ok(f.chain.asked.filter(a=>!a.registry).reduce((n,a)=>n+a.targets.length,0)<=2*CLONES_MAX+2*(VAULTS_MAX+strangers+3));
 const listed=Math.max(...[...kept.values()].map(x=>x.length).filter(n=>n<=DELEGATIONS_ANSWER_MAX+100));assert.ok(listed>DELEGATIONS_ANSWER_MAX*.97,'the registries’ answer is about as long as one may be: '+listed);assert.ok(first.clonex.complete&&first.azuki.complete);assert.deepEqual([first.clonex.claimable.length+first['clonex-drip'].claimable.length,first.azuki.claimable.length+first['azuki-rare'].claimable.length+first['azuki-spirit'].claimable.length],[2*CLONES_MAX,2*CLONES_MAX]);
 const cost=async run=>{let best=Infinity;for(let i=0;i<4;i++){const at=process.cpuUsage();for(let k=0;k<16;k++)await run();const used=process.cpuUsage(at);best=Math.min(best,(used.user+used.system)/16000);}return best;};
 // Sixteen at a time, because Windows counts CPU time in steps of 15.6 ms. Less what a wallet that holds nothing costs here: the session, the database (another machine on Cloudflare) and this test's own work.
 const none=await cost(()=>f.call({cookie:TOKEN_B})),look=await cost(()=>f.call())-none,claim=await cost(()=>f.claim('clonex'))-none;
 t.diagnostic('more than an empty wallet: a look '+look.toFixed(1)+' ms, a claim '+claim.toFixed(1)+' ms');assert.ok(look<cpu&&claim<cpu,look+' and '+claim+' ms');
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
 for(const [patch,why] of [[{contract:SEATS},/CLAIM_TOKEN_NOT_ALLOWED/],[{program:'x'},/CLAIM_TOKEN_NOT_ALLOWED/],[{token_id:0},/CLAIM_TOKEN_NOT_ALLOWED/],[{token_id:19765},/CLAIM_TOKEN_NOT_ALLOWED/],[{program:'imd-agent',contract:SEATS,token_id:2000},/CLAIM_TOKEN_NOT_ALLOWED/],[{holder:'0xZ'},/INVALID_CLAIM_TOKEN/]])assert.throws(()=>token('a',patch),why,JSON.stringify(patch));
 assert.throws(()=>entry('a'),/CLAIM_TOKENS_MISMATCH/,'no NFT, no GOLD');
 token('a');
 for(const [patch,why] of [[{delta:2000},/CLAIM_AMOUNT_MISMATCH/],[{tokens:2,delta:2000},/CLAIM_TOKENS_MISMATCH/],[{program:'imd-agent',delta:2000},/CLAIM_TOKENS_MISMATCH/],[{program:'x'},/CLAIM_TOKENS_MISMATCH/],[{reference:'r'},/INVALID_REFERENCE/],[{wallet:NONE},/INVALID_ADDRESS/],[{wallet:W.toUpperCase()},/INVALID_ADDRESS/],[{kind:'admin-grant'},/INVALID_CLAIM/]])assert.throws(()=>entry('a',patch),why,JSON.stringify(patch));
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
  assert.throws(()=>token(verb,blob('A'),D2),/INVALID_CLAIM_TOKEN/,verb);assert.throws(()=>entry(verb,blob('A')),/INVALID_CLAIM/,verb);}
 token('INSERT','B',D2);assert.throws(()=>entry('INSERT','B','nft-claim:B',blob(W)),/INVALID_CLAIM/);assert.throws(()=>entry('INSERT OR REPLACE',blob('B'),'nft-claim:B'),/INVALID_CLAIM/);
 // Without the type rule in the trigger the taken reference still refuses it.
 const rule=raw.prepare("SELECT sql FROM sqlite_master WHERE name='world_gold_claim_authority'").get().sql,less=rule.replace(/ SELECT CASE WHEN typeof[\s\S]*?'INVALID_CLAIM'\) END;\r?\n/,'');assert.ok(less.length<rule.length);
 raw.exec('DROP TRIGGER world_gold_claim_authority');raw.exec(less);for(const verb of ['INSERT','INSERT OR REPLACE'])assert.throws(()=>entry(verb,blob('A')),/CLAIM_CLOSED/,verb);
 // The two columns' own checks, without the triggers.
 raw.exec('DROP TRIGGER world_gold_claim_authority');for(const verb of ['INSERT','INSERT OR REPLACE'])assert.throws(()=>entry(verb,blob('A')),/CHECK/,verb);
 assert.deepEqual([book(f),count(f,'world_gold_claims'),raw.prepare('SELECT typeof(id) t FROM world_gold_claims').get().t],[1000,1,'text']);
});
test('Swarm cb007014 findings 4 and 5: what a value may be is a rule of the triggers, and an address is counted in bytes',async t=>{
 const f=await setup(t),raw=f.db.raw;
 const token=(id,n,holder=W)=>raw.prepare("INSERT INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) VALUES(?,?,'imd-agent',?,?)").run(SEATS,n,id,holder);
 const entry=(id,patch={})=>{const r={wallet:W,delta:2000,kind:'nft-claim',tokens:1,ms:NOW,...patch};raw.prepare("INSERT INTO world_gold_claims(id,wallet,delta,kind,reference,program,tokens,created_ms) VALUES(?,?,?,?,'nft-claim:'||?,'imd-agent',?,?)").run(id,r.wallet,r.delta,r.kind,typeof id==='string'?id:'c2',r.tokens,r.ms);};
 token('c1',5);entry('c1');assert.equal(book(f),2000);
 for(const checks of ['OFF','ON']){                                 // ignore_check_constraints
  raw.exec('PRAGMA ignore_check_constraints='+checks);
  for(const n of [5.5,5.25,'x',null,new Uint8Array([5])])assert.throws(()=>token('c2',n),/INVALID_CLAIM_TOKEN/,checks+n);
  for(const holder of [W+'\0junk',W+'\0',new TextEncoder().encode(W),null,'0xZ',W.toUpperCase()])assert.throws(()=>token('c2',6,holder),/INVALID_CLAIM_TOKEN/,checks+holder);
  assert.throws(()=>token(new TextEncoder().encode('c2'),6),/INVALID_CLAIM_TOKEN/);
  for(const patch of [{delta:0,tokens:0},{delta:-2000,tokens:-1},{tokens:null},{delta:2000.5},{kind:'admin-grant'},{kind:null},{ms:0},{ms:1.5},{wallet:new TextEncoder().encode(W)},{wallet:null}])assert.throws(()=>entry('z',patch),/INVALID_CLAIM/,checks+JSON.stringify(patch));
  token('n'+checks,checks==='ON'?7:8);for(const wallet of [W+'\0junk',W+'\0'])assert.throws(()=>entry('n'+checks,{wallet}),/INVALID_ADDRESS/);
 }
 raw.exec('PRAGMA ignore_check_constraints=OFF');
 assert.deepEqual([book(f),count(f,'world_gold_claims'),raw.prepare('SELECT COUNT(*) n FROM economy_gold_accounts WHERE length(CAST(wallet AS BLOB))<>42').get().n],[2000,1,0]);
});
test('Swarm cb007014 finding 3: a database with an earlier form of the two rules is not served',async t=>{
 const f=await setup(t,{clones:{[D1]:W}}),raw=f.db.raw;
 for(const name of ['world_gold_claim_token_authority','world_gold_claim_authority']){
  const sql=raw.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(name).sql,old=sql.replace(/length\(CAST\((NEW\.\w+) AS BLOB\)\)/g,'length($1)');assert.notEqual(old,sql);
  raw.exec('DROP TRIGGER '+name);raw.exec(old);assert.equal(await goldClaimsReady(f.db),false,name);assert.deepEqual([(await f.claim('clonex-drip')).status,(await f.call()).body.error],[503,'SCHEMA_INCOMPLETE']);
  raw.exec('DROP TRIGGER '+name);raw.exec(sql);assert.equal(await goldClaimsReady(f.db),true);
 }
 assert.equal((await f.claim('clonex-drip')).status,200);
});
test('Swarm cb007014 findings 6 and 8: nothing credited and something not checked is "try again", never "0 claimed"',async t=>{
 const again=r=>assert.deepEqual([r.status,r.body.error,r.headers.get('retry-after')],[503,'OWNERSHIP_UNAVAILABLE','30']);
 // Every CloneX of this delegate is in a vault, and the registries cannot be read, or one of them cannot.
 const f=await setup(t,{clones:{[D1]:VAULT}});f.chain.v1={[W]:[v1(W,VAULT)]};
 for(const registry of ['http','error','long','garbled']){f.chain.registry=registry;again(await f.claim('clonex-drip'));assert.equal((await f.call()).body.programs['clonex-drip'].complete,false,registry);}
 f.chain.registry='ok';assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:1,gold:1000});
 f.chain.registry='http';again(await f.claim('clonex-drip'));f.chain.registry='ok';assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:0,gold:0},'all checked: nothing is left');
 // A list cut at a limit is not complete, but checking again changes nothing: that stays an answer.
 const many=Array.from({length:VAULTS_MAX+1},(_,i)=>'0x'+(i+1).toString(16).padStart(40,'0'));f.chain.v1={};f.chain.v2={[W]:many.map(v=>v2(W,v))};f.chain.clones=Object.fromEntries(many.map((v,i)=>[CLONEX_DRIP_IDS[i+1],v]));
 assert.equal((await f.claim('clonex-drip')).body.claimed.tokens,VAULTS_MAX);const cut=await f.claim('clonex-drip');assert.deepEqual([cut.status,cut.body.claimed.tokens,cut.body.view.complete],[200,0,false]);
 // Seats: one used already, the index refused. Then a household cut at its own cap ('partial').
 const s=await setup(t,{owners:{5:W},seats:{[W]:[seat(5)]}});assert.equal((await s.claim('imd-agent')).body.claimed.tokens,1);
 s.state.recheck='limited';again(await s.claim('imd-agent'));s.state.recheck='partial';assert.equal((await s.claim('imd-agent')).status,200);
});
test('Swarm cb007014 finding 9: empty delegations sent in one registry do not push the other’s vaults out of the list',async t=>{
 const empty=(n,make)=>Array.from({length:n},(_,i)=>make(W,'0xabc'+String(i).padStart(37,'0')));
 for(const [full,other,make,vault] of [['v2','v1',v2,v1],['v1','v2',v1,v2]]){
  const f=await setup(t,{clones:{[D1]:VAULT,[D2]:VAULT2}});f.chain[full]={[W]:empty(VAULTS_MAX*3,make)};f.chain[other]={[W]:[vault(W,VAULT),vault(W,VAULT2)]};
  const look=(await f.call()).body.programs['clonex-drip'];assert.deepEqual([look.complete,look.claimable],[true,[D1,D2]],full);
 }
});
test('Swarm 4c844e6c finding 3: addresses that hold nothing take no vault’s place, in both registries at once and as single tokens',async t=>{
 const empty=(n,from,make,patch)=>Array.from({length:n},(_,i)=>make(W,'0x'+from+String(i).padStart(37,'0'),patch?.(i)));
 for(const n of [49,50,150]){
  const f=await setup(t,{clones:{[D1]:VAULT,[D2]:VAULT},azukis:{[AZ[0]]:VAULT,[AZ[1]]:VAULT}});f.chain.v2={[W]:[...empty(n,'abc',v2),v2(W,VAULT)]};f.chain.v1={[W]:[...empty(n,'def',v1),v1(W,VAULT)]};
  const look=(await f.call()).body.programs;assert.deepEqual([look['clonex-drip'].complete,look['clonex-drip'].claimable,look.azuki.complete,look.azuki.claimable],[true,[D1,D2],true,[AZ[0],AZ[1]]],String(n));
  assert.ok(f.chain.scans.every(s=>s.holders.length===1),'the scan is given only who holds some');
  assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:2,gold:2000});assert.deepEqual((await f.claim('azuki')).body.claimed,{tokens:2,gold:1000});
 }
 // The same with one-token delegations of tokens their senders do not hold, before a true one: more of them than the limit
 // has places, or a list cut at the limit would pass too (Swarm d66773f1, finding 7).
 const strangers=620;assert.ok(strangers>CLONES_MAX);
 for(const [book,contract,ids,mine,id] of [['clones',CLONEX,PLAIN,D1,'clonex-drip'],['azukis',AZUKI,AZ.slice(1),AZ[0],'azuki']])for(const both of [false,true]){
  const f=await setup(t,{[book]:{[mine]:VAULT}}),one=i=>({type_:3,contract_:contract,tokenId:BigInt(i)}),half=strangers/2;
  f.chain.v2={[W]:both?empty(half,'abc',v2,i=>one(ids[i])):[]};f.chain.v1={[W]:[...both?empty(half,'def',v1,i=>one(ids[half+i])):empty(strangers,'def',v1,i=>one(ids[i])),v1(W,VAULT,one(mine))]};
  const look=(await f.call()).body.programs[id];assert.deepEqual([look.complete,look.claimable],[true,[mine]],id+' '+both);
 }
});
test('Swarm 4c844e6c finding 4: single tokens and whole vaults share one limit, in both collections',async t=>{
 const vaults=Array.from({length:VAULTS_MAX},(_,i)=>'0x'+(i+4097).toString(16).padStart(40,'0')),each=CLONES_MAX/VAULTS_MAX,singles=300,lone=i=>'0xabc'+String(i).padStart(37,'0');
 for(const [book,contract,first,ids] of [['clones',CLONEX,1,['clonex','clonex-drip']],['azukis',AZUKI,0,['azuki','azuki-rare','azuki-spirit']]]){
  const f=await setup(t),count=async()=>{const p=(await f.call()).body.programs;return [ids.reduce((n,id)=>n+p[id].claimable.length,0),p[ids[0]].complete];};
  f.chain[book]={};vaults.forEach((v,k)=>{for(let j=0;j<each;j++)f.chain[book][first+k*each+j]=v;});for(let i=0;i<singles;i++)f.chain[book][5000+i]=lone(i);
  f.chain.v2={[W]:vaults.map(v=>v2(W,v))};assert.deepEqual(await count(),[CLONES_MAX,true],book);
  f.chain.v1={[W]:Array.from({length:singles},(_,i)=>v1(W,lone(i),{type_:3,contract_:contract,tokenId:BigInt(5000+i)}))};assert.deepEqual(await count(),[CLONES_MAX,false],book+' with single tokens');
  f.chain.v2={[W]:vaults.slice(0,(CLONES_MAX-singles)/each).map(v=>v2(W,v))};assert.deepEqual(await count(),[CLONES_MAX,true],book+' at the limit');
  // More single tokens than the limit, with no vault.
  f.chain.v2={};f.chain[book]={};for(let i=0;i<=CLONES_MAX;i++)f.chain[book][5000+i]=lone(i);const all=n=>({[W]:Array.from({length:n},(_,i)=>v1(W,lone(i),{type_:3,contract_:contract,tokenId:BigInt(5000+i)}))});
  f.chain.v1=all(CLONES_MAX);assert.deepEqual(await count(),[CLONES_MAX,true]);f.chain.v1=all(CLONES_MAX+1);assert.deepEqual(await count(),[CLONES_MAX,false]);
 }
});
test('Swarm d66773f1 finding 4: a token lent by its vault and alone takes one place, in both collections',async t=>{
 for(const [book,contract,ids] of [['clones',CLONEX,['clonex','clonex-drip']],['azukis',AZUKI,['azuki','azuki-rare','azuki-spirit']]]){
  const f=await setup(t),look=async(held,alone,other=0)=>{f.chain[book]={};for(let i=0;i<held;i++)f.chain[book][1000+i]=VAULT;for(let i=0;i<other;i++)f.chain[book][5000+i]=VAULT2;
   const one=(v,i)=>v1(W,v,{type_:3,contract_:contract,tokenId:BigInt(i)});f.chain.v2={[W]:[v2(W,VAULT)]};f.chain.v1={[W]:[...Array.from({length:other},(_,i)=>one(VAULT2,5000+i)),...Array.from({length:alone},(_,i)=>one(VAULT,1000+i))]};
   const p=(await f.call()).body.programs;return [ids.reduce((n,id)=>n+p[id].claimable.length,0),p[ids[0]].complete];};
  for(const [held,alone] of [[301,301],[CLONES_MAX,1],[CLONES_MAX,CLONES_MAX]])assert.deepEqual(await look(held,alone),[held,true],book+' '+held+' '+alone);
  // Another address's token is a place of its own, and past the limit the answer still says so.
  assert.deepEqual(await look(CLONES_MAX-1,300,1),[CLONES_MAX,true],book);assert.deepEqual(await look(CLONES_MAX,300,1),[CLONES_MAX,false],book);assert.deepEqual(await look(CLONES_MAX+1,1),[CLONES_MAX,false],book);
 }
});
test('Swarm cb007014 finding 10: a wallet that used up its looks can still claim',async t=>{
 const f=await setup(t,{clones:{[D1]:W}}),spent=new Map();f.state.allow=async(scope,key)=>{const n=(spent.get(key)??0)+1;spent.set(key,n);return n<=(scope==='home'?20:180);};
 for(let i=0;i<25;i++)await f.call();assert.equal((await f.call()).status,429);assert.deepEqual((await f.claim('clonex-drip')).body.claimed,{tokens:1,gold:1000});
 for(let i=0;i<25;i++)await f.claim('clonex-drip');assert.equal((await f.claim('clonex-drip')).status,429,'claims have a share of their own, not none');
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
 assert.deepEqual(seen.programs,{'imd-agent':{state:'ok',complete:true,claimable:[7],used:[],waiting:[{id:8,reason:'not-seen'}]},'clonex-drip':{state:'ok',complete:true,claimable:[D1],used:[],waiting:[]},...Object.fromEntries(['clonex','azuki-spirit','azuki-rare','azuki'].map(id=>[id,{state:'ok',complete:true,claimable:[],used:[],waiting:[]}]))});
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
test('Swarm cb007014 finding 6: a claim reads the index again for a wallet that already has a seat that counts',async t=>{
 for(const looked of [true,false]){
  const f=await fixture();t.after(f.close);const chain=claimsChain({clones:{},seats:{5:W,9:W}}),owners=Array(2000).fill(null);owners[5]=W;let indexed=0;const asked=[];
  const w=worldSetup({imd:fakeImd({seats:{5:'505',9:'909'},owners,online:[5,9]}),chain:fakeChain({owners:{}})});
  const fetcher=async(url,init)=>String(url).includes('/getNFTsForOwner')?(indexed++,Response.json({ownedNfts:['5','9'].map(tokenId=>({contract:{address:SEAT_COLLECTION},tokenId})),totalCount:2,pageKey:null})):chain.fetch(url,init);
  const worker=createWorker(w.gateway,fetcher,()=>START,undefined,()=>undefined,{config:async()=>f.config});
  const env={...w.env,DB:f.db,WORLD_GOLD_CLAIMS:'enabled',CHAIN_LIMITER:{limit:async({key})=>{asked.push(key.replace(/^chain:/,''));return {success:!key.endsWith('gold-claims:home')};}}};
  f.db.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(TOKEN),W,START-1,START+3600000,'worker','EOA','ECDSA');
  f.db.raw.prepare("INSERT INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) VALUES(?,5,'imd-agent','old',?)").run(SEAT_COLLECTION,W);
  f.db.raw.prepare("INSERT INTO world_gold_claims(id,wallet,delta,kind,reference,program,tokens,created_ms) VALUES('old',?,2000,'nft-claim','nft-claim:old','imd-agent',1,1)").run(W);
  const call=async(method='GET',body)=>(await worker.fetch(new Request(ORIGIN+GOLD_CLAIMS_PATH,{method,headers:{cookie:SESSION_COOKIE+'='+TOKEN,origin:ORIGIN,...body?{'content-type':'application/json'}:{}},body:body&&JSON.stringify(body)}),env,{waitUntil(){}})).json();
  if(looked){const seen=(await call()).programs['imd-agent'];assert.deepEqual([seen.complete,seen.claimable,seen.used,indexed],[false,[],[5],0]);}
  assert.deepEqual((await call('POST',{program:'imd-agent'})).claimed,{tokens:1,gold:2000},'the seat only the index names');
  assert.deepEqual([indexed,asked.filter(k=>k==='gold-claims-write:home').length,book(f)],[1,1,4000],'one index read, one unit');
 }
});
