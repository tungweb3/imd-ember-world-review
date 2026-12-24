import test from 'node:test';
import assert from 'node:assert/strict';
import {openD1,migrationFiles} from './d1-sqlite.mjs';
import {defineEconomyConfig} from '../server/economy-config.ts';
import {ingestEconomyEvents} from '../server/economy-ledger.ts';
import {applyEconomyRecovery,prepareEconomyRecovery,preflightEconomyRecovery} from '../server/economy-recovery.ts';
import {CLONEX_DRIP_IDS} from '../server/clonex-drip.ts';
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
