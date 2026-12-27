import test from 'node:test';
import assert from 'node:assert/strict';
import {openD1,migrationFiles} from './d1-sqlite.mjs';
import {defineEconomyConfig} from '../server/economy-config.ts';
import {ingestEconomyEvents} from '../server/economy-ledger.ts';
import {applyEconomyRecovery,prepareEconomyRecovery,preflightEconomyRecovery} from '../server/economy-recovery.ts';
import {CLONEX_DRIP_IDS} from '../server/clonex-drip.ts';
import {AZUKI_RARE_IDS,AZUKI_SPIRIT_IDS,azukiTier} from '../server/azuki-tiers.ts';
import {GOLD_CLAIM_PROGRAMS} from '../src/shared/goldClaims.ts';
import {fixture,NOW,H} from './world-gold-audit5-fixture.mjs';
// The claims are a GOLD book of their own (migrations/0031), so the recovery's balance check must count them
// (as tests/world-gold-grants-recovery.test.mjs does for the administrator grants).
const RECIPIENT='0x'+'c'.repeat(40),args={nowMs:NOW+2*86400000+1};
async function recover(f,files){
 const next=await defineEconomyConfig({...f.config,deploymentBlock:'99'}),db=files?openD1(files):f.db,shadow=openD1(files);
 for(const [target,c,from] of [[db,f.config,'100'],[shadow,next,'99']])await ingestEconomyEvents(target,c,{fromBlock:from,toBlock:'102',toBlockHash:H(102),throughTimestamp:NOW+2*86400000,events:[]});
 return {db,next,shadow};
}
function claim(db,id,ids,wallet=RECIPIENT){
 const p=GOLD_CLAIM_PROGRAMS[1];for(const token of ids)db.raw.prepare('INSERT INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) VALUES(?,?,?,?,?)').run(p.contract,token,p.id,id,wallet);
 db.raw.prepare("INSERT INTO world_gold_claims(id,wallet,delta,kind,reference,program,tokens,created_ms) VALUES(?,?,?,'nft-claim',?,?,?,?)").run(id,wallet,ids.length*p.gold,'nft-claim:'+id,p.id,ids.length,NOW);
}
test('a recovery plan counts claimed GOLD as part of the book and adds nothing',async()=>{
 const f=await fixture();let shadow;try{
  const r=await recover(f);shadow=r.shadow;claim(f.db,'a',CLONEX_DRIP_IDS.slice(0,2));claim(f.db,'b',CLONEX_DRIP_IDS.slice(2,3));
  const plan=await prepareEconomyRecovery(f.db,shadow,f.config,r.next,args);assert.equal(plan.report.totalDelta,'0');assert.deepEqual(plan.report.adjustments,[]);
  assert.equal((await preflightEconomyRecovery(f.db,shadow,f.config,r.next,args)).status,'ready');
  assert.ok(plan.report.capacity.tables.some(t=>t.side==='original'&&t.table==='world_gold_claims'&&t.rows===2));
  await applyEconomyRecovery(f.db,shadow,f.config,r.next,{...args,expectedPlanHash:plan.hash});
  assert.equal((await f.snapshot(RECIPIENT)).book,'3000');assert.equal(f.db.raw.prepare('SELECT COUNT(*) n FROM world_gold_claims').get().n,2);
 }finally{f.close();shadow?.raw.close();}
});
test('a claim made after the plan was reviewed stops the plan',async()=>{
 const f=await fixture();let shadow;try{
  const r=await recover(f);shadow=r.shadow;const plan=await prepareEconomyRecovery(f.db,shadow,f.config,r.next,args);
  claim(f.db,'late',CLONEX_DRIP_IDS.slice(0,1));
  await assert.rejects(applyEconomyRecovery(f.db,shadow,f.config,r.next,{...args,expectedPlanHash:plan.hash}),/RECOVERY_PLAN_CHANGED/);
 }finally{f.close();shadow?.raw.close();}
});
test('every holder claiming once still fits a recovery plan',async()=>{
 // On 2026-12-24 the seats had 785 owners; MURAKAMI DRIP has 3,052 tokens. 3,000 separate presses is past what is expected.
 const f=await fixture();let shadow;try{
  const r=await recover(f);shadow=r.shadow;f.db.raw.exec('BEGIN');CLONEX_DRIP_IDS.slice(0,3000).forEach((id,i)=>claim(f.db,crypto.randomUUID(),[id],'0x'+(i+1).toString(16).padStart(40,'0')));f.db.raw.exec('COMMIT');
  const out=await preflightEconomyRecovery(f.db,shadow,f.config,r.next,args);assert.equal(out.status,'ready',JSON.stringify(out.capacityFailure));
 }finally{f.close();shadow?.raw.close();}
});
// Swarm 664aa0be finding 3: the pages of all tables were compared in one statement, one parameter a page, so 3,456
// claimers were more than its 100 parameters. Every NFT of migrations/0031's two programmes, each claimed by a wallet of
// its own. That is 5,052 entries; what all six programmes together can reach is the last test of this group.
const EVERY=GOLD_CLAIM_PROGRAMS[0].maxTokens+GOLD_CLAIM_PROGRAMS[1].maxTokens,walletOf=i=>'0x'+(i+1).toString(16).padStart(40,'0');
function claimEvery(db){
 const token=db.raw.prepare('INSERT INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) VALUES(?,?,?,?,?)'),entry=db.raw.prepare("INSERT INTO world_gold_claims(id,wallet,delta,kind,reference,program,tokens,created_ms) VALUES(?,?,?,'nft-claim',?,?,1,?)");
 db.raw.exec('BEGIN');for(let i=0;i<EVERY;i++){const n=CLONEX_DRIP_IDS.length,p=GOLD_CLAIM_PROGRAMS[i<n?1:0],id=crypto.randomUUID();token.run(p.contract,i<n?CLONEX_DRIP_IDS[i]:i-n,p.id,id,walletOf(i));entry.run(id,walletOf(i),p.gold,'nft-claim:'+id,p.id,NOW);}db.raw.exec('COMMIT');
}
test('a recovery plan holds and applies with 5,052 entries, every NFT of the first two programmes claimed by a wallet of its own; each statement stays small',async()=>{
 const f=await fixture();let shadow;try{
  assert.equal(EVERY,5052);const r=await recover(f);shadow=r.shadow;claimEvery(f.db);
  const out=await preflightEconomyRecovery(f.db,shadow,f.config,r.next,args);assert.equal(out.status,'ready',JSON.stringify(out.capacityFailure));
  const {guardPages,guardStatements}=out.plan.report.capacity;assert.ok(guardPages>100);assert.equal(guardStatements,Math.ceil(guardPages/40));assert.ok(out.statements<=out.plan.report.limits.statements);
  const plain=f.db.batch,sent=[];f.db.batch=statements=>{sent.push(...statements);return plain(statements);};
  await applyEconomyRecovery(f.db,shadow,f.config,r.next,{...args,expectedPlanHash:out.plan.hash});f.db.batch=plain;
  // D1's own bounds: 100 parameters and 100,000 bytes of SQL a statement.
  for(const s of sent){const bound=(s.sql.match(/\?/g)??[]).length;assert.ok(bound<=100,bound+' parameters');assert.ok(s.sql.length<100000,s.sql.length+' characters');}
  assert.equal((await f.snapshot(walletOf(EVERY-1))).book,'2000');assert.equal(f.db.raw.prepare('SELECT COUNT(*) n FROM economy_recoveries').get().n,1);
 }finally{f.close();shadow?.raw.close();}
});
test('a change to any page after planning stops the whole plan, whichever statement compares it',async()=>{
 const f=await fixture();let shadow;try{
  const r=await recover(f);shadow=r.shadow;claimEvery(f.db);const plan=await prepareEconomyRecovery(f.db,shadow,f.config,r.next,args),plain=f.db.batch;
  const count=()=>['economy_recoveries','economy_config_lineage','economy_gold_adjustments'].map(t=>f.db.raw.prepare('SELECT COUNT(*) n FROM '+t).get().n),before=count();
  // The row count of every table stays as planned here, so only the comparison of the pages can notice.
  const row=f.db.raw.prepare('SELECT config_id,last_block FROM economy_chain_state').get(),first=f.db.raw.prepare("SELECT sql FROM sqlite_master WHERE name='world_gold_claims_no_update'").get().sql;
  const edits=[['UPDATE economy_chain_state SET last_block=last_block+1','UPDATE economy_chain_state SET last_block='+row.last_block],
   ["UPDATE economy_gold_accounts SET balance=balance+1 WHERE wallet='"+walletOf(EVERY-1)+"'","UPDATE economy_gold_accounts SET balance=balance-1 WHERE wallet='"+walletOf(EVERY-1)+"'"],
   ["DROP TRIGGER world_gold_claims_no_update;UPDATE world_gold_claims SET created_ms=created_ms+1 WHERE wallet='"+walletOf(EVERY-1)+"'","UPDATE world_gold_claims SET created_ms=created_ms-1 WHERE wallet='"+walletOf(EVERY-1)+"';"+first]];
  for(const [change,undo] of edits){
   f.db.batch=statements=>{f.db.raw.exec(change);return plain(statements);};
   await assert.rejects(applyEconomyRecovery(f.db,shadow,f.config,r.next,{...args,expectedPlanHash:plan.hash}),/constraint|CHECK/i,change);
   assert.deepEqual(count(),before,'nothing of the batch stays');f.db.raw.exec(undo);
  }
  f.db.batch=plain;await applyEconomyRecovery(f.db,shadow,f.config,r.next,{...args,expectedPlanHash:plan.hash});assert.equal(count()[0],before[0]+1);
 }finally{f.close();shadow?.raw.close();}
});
// Swarm 42b22f94 finding 4, a known limit: since migrations/0034 there can be 31,764 entries,
// and a plan has room for about 20,000. Past that it is refused whole, before anything is written, and RECOVERY_LIMITS
// (server/economy-recovery.ts, a file of the audited wallet set) has to be raised and reviewed first.
test('known limit: past about 20,000 entries, of the 31,764 there can be, a recovery plan is refused and nothing changes',async()=>{
 const f=await fixture();let shadow;try{
  assert.equal(GOLD_CLAIM_PROGRAMS.reduce((n,p)=>n+p.maxTokens,0),31_764);const r=await recover(f);shadow=r.shadow;
  const drip=new Set(CLONEX_DRIP_IDS),ids={'imd-agent':Array.from({length:2000},(_,i)=>i),'clonex-drip':CLONEX_DRIP_IDS,'clonex':Array.from({length:19764},(_,i)=>i+1).filter(id=>!drip.has(id)),
   'azuki-spirit':AZUKI_SPIRIT_IDS,'azuki-rare':AZUKI_RARE_IDS,'azuki':Array.from({length:10000},(_,i)=>i).filter(id=>azukiTier(id)==='azuki')};
  const token=f.db.raw.prepare('INSERT INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) VALUES(?,?,?,?,?)'),entry=f.db.raw.prepare("INSERT INTO world_gold_claims(id,wallet,delta,kind,reference,program,tokens,created_ms) VALUES(?,?,?,'nft-claim',?,?,1,?)");
  // The rule that counts a programme's tokens again for every token is lifted while the book is filled: it only takes time here.
  const rule=f.db.raw.prepare("SELECT sql FROM sqlite_master WHERE name='world_gold_claim_token_authority'").get().sql;let n=0;f.db.raw.exec('BEGIN;DROP TRIGGER world_gold_claim_token_authority');for(const p of GOLD_CLAIM_PROGRAMS)for(const t of ids[p.id].slice(0,8000)){const id=crypto.randomUUID(),w=walletOf(n++);token.run(p.contract,t,p.id,id,w);entry.run(id,w,p.gold,'nft-claim:'+id,p.id,NOW);}f.db.raw.exec(rule+';COMMIT');
  assert.equal(n,22_006);assert.equal(f.db.raw.prepare('SELECT COUNT(*) n FROM world_gold_claims').get().n,n);
  const out=await preflightEconomyRecovery(f.db,shadow,f.config,r.next,args);assert.notEqual(out.status,'ready');assert.equal(out.capacityFailure.metric,'planBytes');
  assert.equal(f.db.raw.prepare('SELECT COUNT(*) n FROM economy_recoveries').get().n,0);
 }finally{f.close();shadow?.raw.close();}
});
test('a recovery plan still refuses a balance no ledger explains',async()=>{
 const f=await fixture();let shadow;try{
  const r=await recover(f);shadow=r.shadow;claim(f.db,'a',CLONEX_DRIP_IDS.slice(0,1));f.db.raw.prepare('UPDATE economy_gold_accounts SET balance=balance+1 WHERE wallet=?').run(RECIPIENT);
  await assert.rejects(prepareEconomyRecovery(f.db,shadow,f.config,r.next,args),/RECOVERY_BALANCE_JOURNAL_MISMATCH/);
 }finally{f.close();shadow?.raw.close();}
});
test('a database before the claims migration still plans a recovery',async()=>{
 const f=await fixture(),files=migrationFiles().filter(n=>Number(n.slice(0,4))<31);let r;try{
  r=await recover(f,files);const plan=await prepareEconomyRecovery(r.db,r.shadow,f.config,r.next,args);assert.equal(plan.report.totalDelta,'0');
 }finally{f.close();r?.db.raw.close();r?.shadow.raw.close();}
});
