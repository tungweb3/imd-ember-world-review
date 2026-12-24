import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {HOUSE_LOOKS,HOUSE_LOOK_PRODUCTS,HOUSE_STAGES,houseLookById,houseLookByProduct,houseLookModel,houseLookThumb,stageOf} from '../src/shared/houseLooks.ts';
import {HOUSE_SIZES,houseSize} from '../src/world/houseSize.ts';
import {PLAY_FLAGS} from '../src/world/playFlags.ts';

test('five looks, each with its own product and a whole-number GOLD price',()=>{
  assert.equal(HOUSE_LOOKS.length,5);assert.equal(new Set(HOUSE_LOOK_PRODUCTS).size,5);
  for(const l of HOUSE_LOOKS){assert.match(l.gold,/^[1-9]\d*$/);assert.equal(houseLookById(l.id),l);assert.equal(houseLookByProduct(l.product),l);}
  assert.equal(houseLookById('s9'),null);assert.equal(houseLookByProduct(null),null);
});
test('the five stages follow the agent-count rule, never GOLD',()=>{
  assert.deepEqual(HOUSE_STAGES.map(s=>s.size),HOUSE_SIZES);
  for(const [agents,stage] of [[1,1],[2,2],[3,2],[4,3],[6,3],[7,4],[9,4],[10,5],[30,5]])assert.equal(stageOf(houseSize(agents)),stage);
});
test('every look ships a model and a thumbnail for every stage',()=>{
  for(const l of HOUSE_LOOKS)for(const s of HOUSE_SIZES)for(const p of [houseLookModel(l.id,s),houseLookThumb(l.id,s)])assert.ok(existsSync(new URL('../public/'+p,import.meta.url)),p);
});
test('the looks stay behind a play switch',()=>assert.ok(PLAY_FLAGS.includes('houselook')));
test('the 2026-12-23 release shows house looks (owner: 房子付費功能打開); 2026-12-21 had kept them off',async()=>{const {RELEASED_PLAY}=await import('../src/world/playFlags.ts');assert.ok(RELEASED_PLAY.includes('houselook'));assert.ok(RELEASED_PLAY.includes('life'));});

test('Swarm audit a4b6e34a finding 6: the town reads every page of the shown looks, and the cursor only moves forward',async()=>{
 const {fetchShownLooks}=await import('../src/world/houseLooksClient.ts'),none=async()=>{};
 const w=n=>'0x'+String(n).padStart(40,'0'),serve=pages=>{const asked=[],fetcher=async url=>{asked.push(url);const page=pages(new URL(url,'https://imdember.com').searchParams.get('after'));return page instanceof Response?page:Response.json(page);};return {asked,fetcher};};
 let s=serve(after=>({null:{looks:{[w(1)]:'s1',[w(2)]:'s2'},next:w(2)},[w(2)]:{looks:{[w(3)]:'s3'},next:w(3)},[w(3)]:{looks:{[w(4)]:'s4'},next:null}})[after]);
 assert.deepEqual([...await fetchShownLooks(s.fetcher)],[[w(1),'s1'],[w(2),'s2'],[w(3),'s3'],[w(4),'s4']]);
 assert.deepEqual(s.asked,['/api/world/house-looks','/api/world/house-looks?after='+w(2),'/api/world/house-looks?after='+w(3)]);
 // One page with no next (also the answer of a server from before paging): one request.
 s=serve(()=>({looks:{[w(1)]:'s1'}}));assert.deepEqual([...await fetchShownLooks(s.fetcher)],[[w(1),'s1']]);assert.equal(s.asked.length,1);
 // A cursor that stands still or goes back, or is not a wallet, cannot be followed: the read stops there. So does a
 // page reached through a cursor that has no next at all (undefined: the key is not sent; Swarm e9fa8dda finding 3).
 for(const next of [w(2),w(1),'x','0X'+'A'.repeat(40),5,{},undefined]){s=serve(after=>after===null?{looks:{[w(1)]:'s1'},next:w(2)}:{looks:{[w(3)]:'s3'},next});
  assert.equal(await fetchShownLooks(s.fetcher,none),null,String(next));assert.equal(s.asked.length,2);}
 // Closed routes (404 on the first page) are an empty town list: nobody shows a look.
 s=serve(()=>new Response('closed',{status:404}));assert.equal((await fetchShownLooks(s.fetcher,none)).size,0);assert.equal(s.asked.length,1);
});
test('Swarm 6980dc85 finding 2: the shown looks are read whole or not at all, and the town keeps the list it had',async()=>{
 const {fetchShownLooks,SHOWN_PAGES_MAX,SHOWN_PAGE_RETRY_MS}=await import('../src/world/houseLooksClient.ts');
 const w=n=>'0x'+String(n).padStart(40,'0'),first={looks:{[w(1)]:'s1'},next:w(2)},last={looks:{[w(3)]:'s3'},next:null};
 const run=async answers=>{const asked=[],waits=[];let i=0;const got=await fetchShownLooks(async url=>{asked.push(url);const a=answers[Math.min(i++,answers.length-1)];if(a instanceof Error)throw a;return a instanceof Response?a.clone():Response.json(a);},async ms=>{waits.push(ms);});return {got,asked,waits};};
 assert.ok(SHOWN_PAGE_RETRY_MS.length>=1&&SHOWN_PAGE_RETRY_MS.length<=3&&SHOWN_PAGE_RETRY_MS.every(ms=>ms>0&&ms<=5000),'a small, fixed number of short waits');
 // A later page that fails for good: no list at all, never the first pages alone (the audit's case).
 for(const bad of [new Response('no',{status:503}),new Response('no',{status:404}),new Response('not json'),Response.json(null),Response.json({next:w(9)}),Response.json({looks:[]}),Response.json({looks:'s1'}),Error('offline')]){
  const r=await run([first,bad]);assert.equal(r.got,null);assert.equal(r.asked.length,2+SHOWN_PAGE_RETRY_MS.length,'the failed page was asked again, a fixed number of times');
  assert.deepEqual(r.waits,[...SHOWN_PAGE_RETRY_MS]);assert.ok(r.asked.slice(1).every(u=>u==='/api/world/house-looks?after='+w(2)),'the same page, never an earlier one');}
 // A later page that fails once or twice and then answers: the whole list.
 for(let fails=1;fails<=SHOWN_PAGE_RETRY_MS.length;fails++){const r=await run([first,...Array(fails).fill(new Response('no',{status:503})),last]);
  assert.deepEqual([...r.got],[[w(1),'s1'],[w(3),'s3']]);assert.equal(r.asked.length,2+fails);assert.deepEqual(r.waits,SHOWN_PAGE_RETRY_MS.slice(0,fails));}
 // The first page is not asked twice: a first page that cannot be read is null at once, and only its 404 is "nobody".
 for(const bad of [new Response('no',{status:503}),new Response('not json'),Response.json({}),Error('offline')]){const r=await run([bad]);assert.equal(r.got,null);assert.equal(r.asked.length,1);assert.deepEqual(r.waits,[]);}
 // A server that never ends is followed for SHOWN_PAGES_MAX pages and no further, and that is not a whole list either.
 let n=0,asked=0;assert.equal(await fetchShownLooks(async()=>{asked++;n++;return Response.json({looks:{[w(n)]:'s5'},next:w(n)});},async()=>{}),null);assert.equal(asked,SHOWN_PAGES_MAX);
 // An empty whole list is a list: the last owner went back to the original house.
 assert.equal((await run([{looks:{}}])).got.size,0);assert.equal((await run([{looks:{},next:null}])).got.size,0);
 // The town replaces its list only with a whole one.
 // (Since Swarm e9fa8dda the town reads through shownLooksReader, which keeps this rule; its own test is below.)
 const app=readFileSync(new URL('../src/world/WorldApp.tsx',import.meta.url),'utf8'),{shownLooksReader}=await import('../src/world/houseLooksClient.ts');
 assert.match(app,/shownLooksReader\(setShownLooks\)/);assert.doesNotMatch(app,/fetchShownLooks\(/,'the town has no read of its own beside it');
 const kept=[],reader=shownLooksReader(l=>kept.push(l),async()=>null);await reader();await reader(true);assert.deepEqual(kept,[],'a read that is not whole changes nothing');
});

// ---- Swarm audit e9fa8dda (2026-12-23) ----
test('Swarm e9fa8dda finding 1: the read after the player\u2019s own change goes to the network on every page',async()=>{
 const {fetchShownLooks,shownLooksReader,SHOWN_PAGE_RETRY_MS}=await import('../src/world/houseLooksClient.ts');
 const w=n=>'0x'+String(n).padStart(40,'0');
 const run=async fresh=>{const modes=[];let i=0;const pages=[{looks:{[w(1)]:'s1'},next:w(1)},new Response('no',{status:503}),{looks:{[w(2)]:'s2'},next:null}];
  const got=await fetchShownLooks(async(url,init)=>{modes.push(init.cache);const p=pages[i++];return p instanceof Response?p:Response.json(p);},async()=>{},fresh);return {got,modes};};
 // The town's ordinary read may be answered from the browser's 60-second copy, as before.
 let r=await run(undefined);assert.equal(r.got.size,2);assert.deepEqual(r.modes,['default','default','default']);
 r=await run(false);assert.deepEqual(r.modes,['default','default','default']);
 // The read after a change never is: every page, and a page asked again, is fetched and replaces the kept copy.
 r=await run(true);assert.equal(r.got.size,2);assert.deepEqual(r.modes,['reload','reload','reload']);assert.ok(SHOWN_PAGE_RETRY_MS.length>=1);
 // The town's reader passes the flag on to the real read, and useLook asks for it after the server took the change.
 const real=globalThis.fetch,seen=[];globalThis.fetch=async(url,init)=>{seen.push([url,init.cache]);return Response.json({looks:{[w(5)]:'s5'},next:null});};
 try{const kept=[],reader=shownLooksReader(l=>kept.push([...l]));await reader();await reader(true);
  assert.deepEqual(seen,[['/api/world/house-looks','default'],['/api/world/house-looks','reload']]);assert.deepEqual(kept,[[[w(5),'s5']],[[w(5),'s5']]]);
 }finally{globalThis.fetch=real;}
 const app=readFileSync(new URL('../src/world/WorldApp.tsx',import.meta.url),'utf8');
 assert.match(app,/showMyLook\(id\)\.then\(v=>\{if\(!v\)return;setMyLooks\(v\);setTryLook\(null\);reloadLooks\(true\);\}\)/);
 assert.match(app,/useEffect\(\(\)=>\{reloadLooks\(\);\},\[reloadLooks\]\)/,'the read on load stays an ordinary one');
});
test('Swarm e9fa8dda finding 2: the town keeps the list of the read started last, whichever read ends last',async()=>{
 const {shownLooksReader}=await import('../src/world/houseLooksClient.ts');
 const w=n=>'0x'+String(n).padStart(40,'0'),list=look=>new Map([[w(1),look]]);
 let shown=null;const open=[],asked=[],reader=shownLooksReader(l=>{shown=l.get(w(1));},fresh=>{asked.push(fresh);return new Promise(done=>open.push(done));});
 // The audit's case: the read on load is still out when the player's change is answered and a second read starts.
 const first=reader(),second=reader(true);assert.deepEqual(asked,[false,true]);
 open[1](list('s2'));await second;assert.equal(shown,'s2');
 open[0](list('s1'));await first;assert.equal(shown,'s2','the older read ended last and changed nothing');
 // In order, each read is applied.
 let p=reader();open[2](list('s3'));await p;assert.equal(shown,'s3');
 // A newer read that fails leaves the list as it was, and does not let an older answer in after it.
 const older=reader(),newer=reader();open[4](null);await newer;assert.equal(shown,'s3');open[3](list('s4'));await older;assert.equal(shown,'s3');
 p=reader();open[5](list('s5'));await p;assert.equal(shown,'s5','and the next read works as usual');
});
