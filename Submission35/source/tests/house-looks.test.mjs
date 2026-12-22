import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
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
test('the 2026-12-21 release keeps buying house looks off',async()=>{const {RELEASED_PLAY}=await import('../src/world/playFlags.ts');assert.ok(!RELEASED_PLAY.includes('houselook'));assert.ok(RELEASED_PLAY.includes('life'));});

test('Swarm audit a4b6e34a finding 6: the town reads every page of the shown looks, and the cursor only moves forward',async()=>{
 const {fetchShownLooks,SHOWN_PAGES_MAX}=await import('../src/world/houseLooksClient.ts');
 const w=n=>'0x'+String(n).padStart(40,'0'),serve=pages=>{const asked=[],fetcher=async url=>{asked.push(url);const page=pages(new URL(url,'https://imdember.com').searchParams.get('after'));return page instanceof Response?page:Response.json(page);};return {asked,fetcher};};
 let s=serve(after=>({null:{looks:{[w(1)]:'s1',[w(2)]:'s2'},next:w(2)},[w(2)]:{looks:{[w(3)]:'s3'},next:w(3)},[w(3)]:{looks:{[w(4)]:'s4'},next:null}})[after]);
 assert.deepEqual([...await fetchShownLooks(s.fetcher)],[[w(1),'s1'],[w(2),'s2'],[w(3),'s3'],[w(4),'s4']]);
 assert.deepEqual(s.asked,['/api/world/house-looks','/api/world/house-looks?after='+w(2),'/api/world/house-looks?after='+w(3)]);
 // One page with no next (also the answer of a server from before paging): one request.
 s=serve(()=>({looks:{[w(1)]:'s1'}}));assert.deepEqual([...await fetchShownLooks(s.fetcher)],[[w(1),'s1']]);assert.equal(s.asked.length,1);
 // A cursor that stands still or goes back, or is not a wallet, ends the read with what was read.
 for(const next of [w(2),w(1),'x','0X'+'A'.repeat(40),5,{}]){s=serve(after=>after===null?{looks:{[w(1)]:'s1'},next:w(2)}:{looks:{[w(3)]:'s3'},next});
  assert.deepEqual([...await fetchShownLooks(s.fetcher)],[[w(1),'s1'],[w(3),'s3']],String(next));assert.equal(s.asked.length,2);}
 // A page that fails or cannot be read keeps the earlier pages; closed routes (404) give an empty town list.
 s=serve(after=>after===null?{looks:{[w(1)]:'s1'},next:w(2)}:new Response('no',{status:503}));assert.deepEqual([...await fetchShownLooks(s.fetcher)],[[w(1),'s1']]);
 s=serve(after=>after===null?{looks:{[w(1)]:'s1'},next:w(2)}:new Response('not json'));assert.deepEqual([...await fetchShownLooks(s.fetcher)],[[w(1),'s1']]);
 s=serve(()=>new Response('closed',{status:404}));assert.equal((await fetchShownLooks(s.fetcher)).size,0);
 assert.equal((await fetchShownLooks(async()=>{throw Error('offline');})).size,0);
 // A server that never ends is followed for SHOWN_PAGES_MAX pages and no further.
 let n=0;s=serve(()=>{n++;return {looks:{[w(n)]:'s5'},next:w(n)};});assert.equal((await fetchShownLooks(s.fetcher)).size,SHOWN_PAGES_MAX);assert.equal(s.asked.length,SHOWN_PAGES_MAX);
});
