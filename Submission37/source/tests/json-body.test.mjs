import test from 'node:test';
import assert from 'node:assert/strict';
import {readJsonBody} from '../server/json-body.ts';
import {BODY_LIMIT} from '../server/auth.ts';

/** A request body that counts the bytes pulled from it and says whether it was cancelled. */
function counted(total,chunk,text){const bytes=text?new TextEncoder().encode(text):null,size=bytes?bytes.length:total;let pulled=0,cancelled=false;
 return {pulled:()=>pulled,cancelled:()=>cancelled,stream:new ReadableStream({pull(c){if(pulled>=size){c.close();return;}const n=Math.min(chunk,size-pulled);c.enqueue(bytes?bytes.slice(pulled,pulled+n):new Uint8Array(n).fill(32));pulled+=n;},cancel(){cancelled=true;}},{highWaterMark:0})};}
const request=(body,headers={})=>new Request('https://imdember.com/x',{method:'POST',duplex:'half',body:body.stream,headers:{'content-type':'application/json',...headers}});

test('Swarm 6980dc85 finding 4: a body that states no length is refused at the first chunk past the limit, so what is taken is the limit plus at most that one chunk',async()=>{
 assert.equal(BODY_LIMIT,2048);
 for(const chunk of [1,7,512,2048,4096,65536]){const body=counted(8<<20,chunk);
  assert.equal(await readJsonBody(request(body)),null,'refused: '+chunk);
  assert.ok(body.pulled()>BODY_LIMIT&&body.pulled()<=BODY_LIMIT+chunk,`chunks of ${chunk}: ${body.pulled()} bytes taken`);
  assert.equal(body.cancelled(),true,'and the stream is cancelled, not drained');}
 // The limit itself counts bytes and is exact, whatever the chunks: 2,048 bytes are read, 2,049 are refused.
 for(const chunk of [1,512,4096]){
  let body=counted(0,chunk,'{"a":1}'+' '.repeat(BODY_LIMIT-7));assert.deepEqual(await readJsonBody(request(body)),{a:1});assert.equal(body.pulled(),BODY_LIMIT);
  body=counted(0,chunk,'{"a":1}'+' '.repeat(BODY_LIMIT-6));assert.equal(await readJsonBody(request(body)),null);}
 // A stated length over the limit is refused with nothing read; the reader does not trust a smaller one either.
 let body=counted(8<<20,512);assert.equal(await readJsonBody(request(body,{'content-length':String(8<<20)})),null);assert.equal(body.pulled(),0);
 body=counted(8<<20,512);assert.equal(await readJsonBody(request(body,{'content-length':'10'})),null);assert.ok(body.pulled()<=BODY_LIMIT+512);
 // Nothing of a refused body is parsed: valid JSON that only ends past the limit is still null.
 body=counted(0,512,'{"a":"'+'x'.repeat(BODY_LIMIT)+'"}');assert.equal(await readJsonBody(request(body)),null);
});
