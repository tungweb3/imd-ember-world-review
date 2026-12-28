import {BODY_LIMIT} from './auth.ts';
/** A JSON object body of at most `limit` bytes with Content-Type application/json, else null. The rule of the sign-in
 *  routes' own reader (server/auth.ts readJson): a larger Content-Length is refused unread, the stream is cancelled at
 *  the first chunk that passes the limit, the limit counts bytes, and the bytes must be valid UTF-8. Callers read the
 *  body only after the session check, so a request without a sign-in is answered without reading any of it.
 *  What is taken from a body that states no length is therefore the limit plus at most the one chunk that passed it
 *  (Swarm 6980dc85 finding 4): the runtime decides the size of a chunk. Nothing of a refused body is parsed or kept. */
export async function readJsonBody(request:Request,limit=BODY_LIMIT):Promise<Record<string,unknown>|null>{
  if(!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type')??''))return null;
  if(Number(request.headers.get('content-length'))>limit||!request.body)return null;
  const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel().catch(()=>{});return null;}chunks.push(value);}
  const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
  try{const v:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;}catch{return null;}
}
