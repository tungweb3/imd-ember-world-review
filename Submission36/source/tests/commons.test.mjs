import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,W,B,NOW} from './world-gold-audit5-fixture.mjs';
import {SESSION_COOKIE,sha256,BODY_LIMIT} from '../server/auth.ts';
import {handleCommons,giveBrick,projectStates,bless,homeBlessings,COMMONS_PATH} from '../server/commons.ts';
import {TOWN_PROJECTS,BLESSINGS,BLESS_PER_DAY,taipeiDay} from '../src/shared/commons.ts';

const ISSUER='https://imdember.com',TOKEN='t'.repeat(43),TOKEN_B='u'.repeat(43),P=TOWN_PROJECTS[0],DAY=86400000;
const wallet=n=>'0x'+n.toString(16).padStart(40,'0');
async function setup(t){const f=await fixture();t.after(f.close);
 const session=async(token,w)=>f.db.raw.prepare('INSERT INTO sessions(token_hash,address,chain_id,created_at,expires_at,nonce,wallet_type,verification_method) VALUES(?,?,1,?,?,?,?,?)').run(await sha256(token),w,NOW-1,NOW+5*86400000,'commons-'+w,'EOA','ECDSA');
 await session(TOKEN,W);await session(TOKEN_B,B);
 const call=async(path,{method='GET',cookie=TOKEN,origin=ISSUER,body,now=NOW}={})=>{const r=await handleCommons(new Request(ISSUER+path,{method,headers:{...origin?{origin}:{},...cookie?{cookie:SESSION_COOKIE+'='+cookie}:{},...body!==undefined?{'content-type':'application/json'}:{}},...body!==undefined?{body:JSON.stringify(body)}:{}}),{db:f.db,now:()=>now});return r&&{status:r.status,body:await r.json()};};
 return {...f,call};
}

test('the migration adds three record tables and touches no balance, order or control',()=>{
 const sql=readFileSync(new URL('../migrations/0028_town_commons.sql',import.meta.url),'utf8').replace(/^--.*$/gm,'');
 assert.deepEqual([...sql.matchAll(/CREATE TABLE (\w+)/g)].map(m=>m[1]),['world_project_gifts','world_project_openings','world_home_blessings']);
 assert.doesNotMatch(sql,/gold|embeo|economy_|order|control|INSERT|UPDATE|DELETE|DROP|ALTER|TRIGGER/i);
 const code=readFileSync(new URL('../server/commons.ts',import.meta.url),'utf8').replace(/\/\/.*$/gm,'');
 assert.doesNotMatch(code,/economy|world_gold|GOLD|EMBEO|orders?\b|sessions\b/,'the handler reads no money table and no session table directly');
});

test('a project: one brick per wallet per Taipei day, a real count, and it opens exactly once',async t=>{const f=await setup(t);
 assert.deepEqual((await f.call(COMMONS_PATH,{cookie:null})).body,{projects:[{id:P.id,total:0,goal:P.goal,openedMs:null}]});
 let r=await f.call(COMMONS_PATH+'/gift',{method:'POST',body:{project:P.id}});assert.equal(r.status,200);assert.equal(r.body.given,true);assert.deepEqual(r.body.bricks[P.id],{mine:1,today:true});assert.equal(r.body.projects[0].total,1);
 r=await f.call(COMMONS_PATH+'/gift',{method:'POST',body:{project:P.id}});assert.equal(r.body.given,false,'the same day again');assert.equal(r.body.projects[0].total,1);
 r=await f.call(COMMONS_PATH+'/gift',{method:'POST',cookie:TOKEN_B,body:{project:P.id}});assert.equal(r.body.projects[0].total,2);
 r=await f.call(COMMONS_PATH+'/gift',{method:'POST',body:{project:P.id},now:NOW+DAY});assert.equal(r.body.given,true,'the next day');assert.deepEqual(r.body.bricks[P.id],{mine:2,today:true});
 assert.deepEqual((await f.call(COMMONS_PATH+'/mine',{now:NOW+2*DAY})).body.bricks[P.id],{mine:2,today:false});
 for(let i=1;(await projectStates(f.db))[0].total<P.goal-1;i++)await giveBrick(f.db,P.id,wallet(1000+i),NOW);
 assert.equal((await projectStates(f.db))[0].openedMs,null,'one short of the goal');
 assert.equal(await giveBrick(f.db,P.id,wallet(5),NOW+5),true);assert.equal((await projectStates(f.db))[0].openedMs,NOW+5);
 await giveBrick(f.db,P.id,wallet(6),NOW+99);const s=(await projectStates(f.db))[0];assert.equal(s.openedMs,NOW+5,'the opening is never rewritten');assert.equal(s.total,P.goal+1);
 assert.deepEqual({...f.db.raw.prepare('SELECT count(*) n,max(total) total FROM world_project_openings').get()},{n:1,total:P.goal});
});

test('blessings: preset kinds only, not your own home, once per home per day, ten homes a day',async t=>{const f=await setup(t);
 assert.equal((await f.call(COMMONS_PATH+'/bless',{method:'POST',body:{home:W,kind:1}})).body.error,'OWN_HOME');
 let r=await f.call(COMMONS_PATH+'/bless',{method:'POST',body:{home:B,kind:2}});assert.equal(r.body.result,'ok');assert.deepEqual(r.body.blessedToday,[B]);assert.equal(r.body.blessLeft,BLESS_PER_DAY-1);assert.equal(r.body.blessedHomes,1);
 assert.equal((await f.call(COMMONS_PATH+'/bless',{method:'POST',body:{home:B,kind:3}})).body.result,'DONE');
 assert.deepEqual((await f.call(COMMONS_PATH+'/home?owner='+B,{cookie:null})).body,{owner:B,blessings:[0,1,0,0]});
 assert.deepEqual((await f.call(COMMONS_PATH+'/mine',{cookie:TOKEN_B})).body.received,[0,1,0,0]);
 for(let i=1;i<BLESS_PER_DAY;i++)assert.equal(await bless(f.db,wallet(i),W,1,NOW),'ok');
 assert.equal(await bless(f.db,wallet(99),W,1,NOW),'LIMIT');assert.equal(await bless(f.db,wallet(99),W,1,NOW+DAY),'ok','a new day');
 assert.equal((await f.call(COMMONS_PATH+'/bless',{method:'POST',body:{home:B,kind:4},now:NOW+DAY})).body.result,'ok');assert.deepEqual(await homeBlessings(f.db,B),[0,1,0,1]);
 for(const bad of [{home:B,kind:5},{home:B,kind:'1'},{home:B},{home:'0xABC',kind:1},{home:B.toUpperCase(),kind:1},{home:B,kind:1,text:'hi'}])assert.equal((await f.call(COMMONS_PATH+'/bless',{method:'POST',body:bad})).status,400,JSON.stringify(bad));
 assert.throws(()=>f.db.raw.prepare('INSERT INTO world_home_blessings(home,sender,day,kind,created_ms) VALUES(?,?,?,9,1)').run(B,W,'2027-01-01'),/CHECK/);
 assert.throws(()=>f.db.raw.prepare('INSERT INTO world_home_blessings(home,sender,day,kind,created_ms) VALUES(?,?,?,1,1)').run(W,W,'2027-01-01'),/CHECK/);
});

test('writes need a signed-in wallet from this site; unknown paths, methods and bodies are refused',async t=>{const f=await setup(t);
 assert.equal(await f.call('/api/world/other'),null);
 assert.equal((await f.call(COMMONS_PATH+'/gift',{method:'POST',cookie:null,body:{project:P.id}})).status,401);
 assert.equal((await f.call(COMMONS_PATH+'/gift',{method:'POST',origin:'https://evil.example',body:{project:P.id}})).status,403);
 assert.equal((await f.call(COMMONS_PATH+'/mine',{cookie:null})).status,401);
 assert.equal((await f.call(COMMONS_PATH+'/gift')).status,405);assert.equal((await f.call(COMMONS_PATH,{method:'POST',body:{}})).status,405);
 for(const bad of [{project:'nope'},{},{project:P.id,extra:1}])assert.equal((await f.call(COMMONS_PATH+'/gift',{method:'POST',body:bad})).status,400);
 assert.equal((await f.call(COMMONS_PATH+'/home?owner=xyz',{cookie:null})).status,400);
 assert.equal((await projectStates(f.db))[0].total,0,'nothing was written by any refused call');
 assert.equal(taipeiDay(Date.UTC(2026,11,20,16)),'2026-12-21');assert.equal(BLESSINGS.length,4);
});

test('the page reads the API defensively and the two town badges follow the real record',async()=>{
 const {parseMine,parseProjects,parseHome,commonsBadges}=await import('../src/world/commonsClient.ts');
 const {BADGES,badgeState}=await import('../src/world/badges.ts');const {PLAY_FLAGS}=await import('../src/world/playFlags.ts');
 assert.ok(PLAY_FLAGS.includes('commons'));
 assert.equal(parseProjects(null),null);assert.equal(parseMine({}),null);assert.equal(parseHome({}),null);
 assert.deepEqual(parseProjects({projects:[{id:'x',total:9},{id:P.id,total:'7',openedMs:-1}]}),[{id:P.id,total:0,goal:P.goal,openedMs:null}]);
 const m=parseMine({projects:[{id:P.id,total:12}],bricks:{[P.id]:{mine:2,today:true}},received:[1,'x',3],blessedToday:[B,'<script>'],blessedHomes:4,blessLeft:6});
 assert.deepEqual(m,{projects:[{id:P.id,total:12,goal:P.goal,openedMs:null}],bricks:{[P.id]:{mine:2,today:true}},received:[1,0,3,0],blessedToday:[B],blessedHomes:4,blessLeft:6});
 const by=id=>BADGES.find(b=>b.id===id),none=new Set();
 assert.equal(commonsBadges(null),null);assert.deepEqual(commonsBadges(m),{joined:true,opened:false});
 assert.equal(badgeState(by('C02'),none),'coming');assert.equal(badgeState(by('C02'),none,null,commonsBadges(m)),'earned');assert.equal(badgeState(by('C03'),none,null,commonsBadges(m)),'open');
 assert.equal(badgeState(by('C03'),none,null,{joined:true,opened:true}),'earned');assert.equal(badgeState(by('C04'),none,null,{joined:true,opened:true}),'coming','C04 follows saved homes, not the town record');
});

// Swarm audit a4b6e34a finding 5 named this route's reader as the same one: the body is read only for a signed-in
// wallet, and more than BODY_LIMIT bytes are refused (server/json-body.ts; the exact bound is in json-body.test.mjs).
test('a write’s body is read only after the session check, and never past the limit',async t=>{const f=await setup(t);
 const counted=(total,chunk=512)=>{let pulled=0;return {pulled:()=>pulled,stream:new ReadableStream({pull(c){if(pulled>=total){c.close();return;}const n=Math.min(chunk,total-pulled);c.enqueue(new Uint8Array(n).fill(32));pulled+=n;}},{highWaterMark:0})};};
 const post=async(body,{cookie=TOKEN,length}={})=>(await handleCommons(new Request(ISSUER+COMMONS_PATH+'/gift',{method:'POST',duplex:'half',body:body.stream,
   headers:{origin:ISSUER,'content-type':'application/json',...cookie?{cookie:SESSION_COOKIE+'='+cookie}:{},...length?{'content-length':String(length)}:{}}}),{db:f.db,now:()=>NOW})).status;
 const MIB=1<<20;
 let body=counted(8*MIB);assert.equal(await post(body,{cookie:null}),401);assert.equal(body.pulled(),0,'no sign-in: nothing is read');
 body=counted(8*MIB);assert.equal(await post(body,{length:8*MIB}),400);assert.equal(body.pulled(),0,'a declared length over the limit is refused unread');
 body=counted(8*MIB);assert.equal(await post(body),400);assert.ok(body.pulled()>BODY_LIMIT&&body.pulled()<=BODY_LIMIT+2048,'the stream is cancelled at the limit: '+body.pulled());
 assert.equal((await f.call(COMMONS_PATH+'/gift',{method:'POST',body:{project:P.id}})).status,200,'an ordinary write still works');
});
