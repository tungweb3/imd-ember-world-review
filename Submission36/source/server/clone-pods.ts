import {decodeFunctionResult,encodeFunctionData} from 'viem';
import type {D1Database} from './d1.ts';
import {API_HEADERS,LimiterMissing} from './world-api.ts';
import {readSession} from './auth.ts';
import {rpc,OwnershipUnavailable,CHAIN_TIMEOUT_MS,type ChainAccess} from './ownership.ts';
import type {WaitUntil} from './gateway.ts';
import {livePaidOrder} from './house-looks.ts';
import type {GoldDeliveryProvider} from './world-gold-delivery.ts';
import {CLONE_PODS,CLONE_POD_CONTRACT,CLONE_POD_PRODUCTS,clonePodById,clonePodByProduct,type ClonePod,type ClonePodId} from '../src/shared/clonePods.ts';
// CloneX 03 EXOPOD and 04 LUXPOD (owner decisions 2026-12-23; src/shared/clonePods.ts).
// - The wallet is only ever the signed-in session's; the browser never names an address or claims a holding.
// - A ship is unlocked by the wallet's live paid GOLD order for it (kept for good), or by a balance of its NFT read now
//   from mainnet: one eth_call of balanceOfBatch. An answer is reused for HOLDING_TTL_MS, a failed read never is.
// - A wallet has one read in flight at a time: requests that arrive meanwhile wait for it. Each read spends the wallet's
//   own share (20 a minute) before one unit of the budget all wallets share, so one wallet cannot use up the budget.
// - Fail closed: no answer from the chain is "not checked" (503 for the cabin), never "holds nothing" and never access.
// - Nothing here writes to the database, or debits or credits GOLD: buying is the GOLD panel's own signed order.
// Routes (worker/app.ts, only when CLONEX_PODS is 'enabled'; the GOLD unlock is sold only with CLONEX_PODS_SALES and the
// cabin bucket bound, see clonePodSales there), GET only, never cached:
//   /api/world/clonex/pods             which ships this session may use, why, and whether the GOLD sale is open
//   /api/world/clonex/cabin/exo|lux    the private cabin model, streamed from the bucket after the same check
export const PODS_PATH='/api/world/clonex/pods',CABIN_PATH='/api/world/clonex/cabin/';
export const HOLDING_TTL_MS=30_000,HOLDING_CACHE_MAX=512;
/** A request waits this long, on its own timer, for a read another request started (the chain call's own bound and a
 *  little). A read older than READING_MAX_AGE_MS is presumed lost with the request that started it: the next reads again. */
export const READING_WAIT_MS=CHAIN_TIMEOUT_MS+2_000,READING_MAX_AGE_MS=CHAIN_TIMEOUT_MS+5_000;
export type Holding=Readonly<Record<ClonePodId,boolean>>;
export type HoldingCache=Map<string,{at:number;held:Holding}>;
/** The part of an R2 bucket binding used here. */
export type CabinStore={get(key:string):Promise<{body:ReadableStream|null;size:number}|null>};
export type ClonePodsDeps={db?:D1Database;cabins?:CabinStore;chain:ChainAccess;cache:HoldingCache;now?:()=>number;ready?:boolean;client?:string;waitUntil?:WaitUntil;
  allow?:(scope:'home'|'code',key:string)=>Promise<boolean>};
const BALANCES=[{type:'function',name:'balanceOfBatch',stateMutability:'view',inputs:[{name:'accounts',type:'address[]'},{name:'ids',type:'uint256[]'}],outputs:[{name:'',type:'uint256[]'}]}] as const;
const PRICE=Object.freeze({exo:CLONE_PODS[0].gold,lux:CLONE_PODS[1].gold});
const reply=(status:number,body:unknown,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...API_HEADERS,'Cache-Control':'private, no-store',...extra}});
const fail=(status:number,error:string,extra:Record<string,string>={})=>reply(status,{error},extra);

/** The wallet's balances of the two ship NFTs, at `latest`. Anything but two whole numbers is OwnershipUnavailable. */
export async function podsHeld(chain:ChainAccess,wallet:string):Promise<Holding>{
  const owner=wallet.toLowerCase() as `0x${string}`;
  const data=encodeFunctionData({abi:BALANCES,functionName:'balanceOfBatch',args:[CLONE_PODS.map(()=>owner),CLONE_PODS.map(p=>BigInt(p.tokenId))]});
  const {result,error}=await rpc(chain,'eth_call',[{to:CLONE_POD_CONTRACT,data},'latest']);
  if(error!==undefined||typeof result!=='string')throw new OwnershipUnavailable();
  let counts:readonly bigint[];
  try{counts=decodeFunctionResult({abi:BALANCES,functionName:'balanceOfBatch',data:result as `0x${string}`});}catch{throw new OwnershipUnavailable();}
  if(counts.length!==CLONE_PODS.length)throw new OwnershipUnavailable();
  return {exo:counts[0]>0n,lux:counts[1]>0n};
}
/** The ships a wallet unlocked with GOLD: its live paid orders (a failed or refunded delivery does not count). */
export async function podsUnlocked(db:D1Database,wallet:string):Promise<Holding>{
  const rows=(await db.prepare(`SELECT value product FROM json_each(?2) WHERE ${livePaidOrder('?1','value')}`).bind(wallet.toLowerCase(),JSON.stringify(CLONE_POD_PRODUCTS)).all<{product:string}>()).results;
  const has=(p:ClonePod)=>rows.some(r=>r.product===p.product);
  return {exo:has(CLONE_PODS[0]),lux:has(CLONE_PODS[1])};
}
/** The sale is open when the delivery provider is registered and both unlocks are published at the catalogue price
 *  with the shared service control on. */
export async function podsOnSale(db:D1Database,ready:boolean):Promise<boolean>{
  if(!ready)return false;
  const r=await db.prepare(`SELECT (SELECT COUNT(*) FROM world_gold_products p JOIN json_each(?1) c ON json_extract(c.value,'$.product')=p.product
   WHERE p.enabled=1 AND p.kind='service' AND CAST(p.gold AS TEXT)=json_extract(c.value,'$.gold') AND p.version=(SELECT MAX(version) FROM world_gold_products WHERE product=p.product)) n,
   (SELECT enabled FROM world_gold_controls WHERE feature='service') service`).bind(JSON.stringify(CLONE_PODS.map(p=>({product:p.product,gold:p.gold})))).first<{n:number;service:number|null}>();
  return Number(r?.n)===CLONE_PODS.length&&r?.service===1;
}
/** Delivery calls nothing outside: a paid unlock cannot be "paid but undelivered". */
export function createClonePodDelivery():GoldDeliveryProvider{
  return {id:'clonex-pods-v1',products:CLONE_POD_PRODUCTS,async deliver(order){
    const pod=clonePodByProduct(order.product);
    if(!pod||order.idempotencyKey!==order.orderId||!/^0x[0-9a-f]{64}$/.test(order.orderId)||!/^0x[0-9a-f]{40}$/.test(order.wallet))throw Error('UNSUPPORTED_SERVICE');
    return {kind:'delivered',result:{status:'ok',explanation:`CloneX ${pod.name} unlocked for this wallet. The unlock follows this paid order; it is not an NFT and cannot be transferred.`,value:true}};
  }};
}
class Busy extends Error{}
/** The chain reads in flight, by wallet; per isolate, like the cache they fill. A read settles with its answer or its
 *  error and never rejects, so one that nobody waits for any more leaves nothing unhandled. */
type Reading={at:number;read:Promise<Holding|Error>};
const READINGS=new WeakMap<HoldingCache,Map<string,Reading>>(),LATE=Symbol('late');
async function holding(wallet:string,deps:ClonePodsDeps):Promise<Holding>{
  // The clock is read here, on entry, and never taken from the start of the request (Swarm 6980dc85 finding 1): a
  // request spends its own time in D1 before it gets here, so the request-start times of one wallet's requests are not
  // the order in which they arrive. This clock is, and the read and the kept answer are stamped with it.
  const now=(deps.now??Date.now)(),kept=deps.cache.get(wallet);
  if(kept&&now>=kept.at&&now-kept.at<HOLDING_TTL_MS)return kept.held;
  let readings=READINGS.get(deps.cache);if(!readings)READINGS.set(deps.cache,readings=new Map());
  const map=readings,running=map.get(wallet);
  // A read of this wallet is already in flight: wait for it and take its answer, spending nothing. The read belongs to
  // the request that started it (kept alive by that request's waitUntil), so the wait is bounded on this request's own
  // timer; no answer in that time is "not checked", never a second read.
  if(running&&now>=running.at&&now-running.at<READING_MAX_AGE_MS){
    let timer:ReturnType<typeof setTimeout>|undefined;
    const out=await Promise.race([running.read,new Promise<typeof LATE>(done=>{timer=setTimeout(()=>done(LATE),READING_WAIT_MS);})]);
    clearTimeout(timer);
    if(out===LATE)throw new Busy();
    if(out instanceof Error)throw out;
    return out;
  }
  const read=(async():Promise<Holding|Error>=>{
    try{
      // The wallet's own share first (AUTH_LIMITER under this key: 20 a minute), then one unit of the budget every chain
      // read of this feature shares. A refusal of either is "not checked", as a failed read is; a wallet past its own
      // share takes nothing from the shared budget.
      if(deps.allow&&!(await deps.allow('home','chain:clonex-pods:'+wallet)&&await deps.allow('code','chain:clonex-pods')))return new Busy();
      const held=await podsHeld(deps.chain,wallet);
      deps.cache.delete(wallet);deps.cache.set(wallet,{at:now,held});
      while(deps.cache.size>HOLDING_CACHE_MAX)deps.cache.delete(deps.cache.keys().next().value!);
      return held;
    }catch(e){return e instanceof Error?e:new Error(String(e));}
  })(),entry:Reading={at:now,read};
  map.set(wallet,entry);void read.then(()=>{if(map.get(wallet)===entry)map.delete(wallet);});deps.waitUntil?.(read);
  const out=await read;if(out instanceof Error)throw out;return out;
}
export async function handleClonePods(request:Request,deps:ClonePodsDeps):Promise<Response|null>{
  const path=new URL(request.url).pathname,cabin=path.startsWith(CABIN_PATH);
  if(path!==PODS_PATH&&!cabin)return null;
  const pod=cabin?clonePodById(path.slice(CABIN_PATH.length)):null;
  if(cabin&&!pod)return fail(404,'NOT_FOUND');
  if(request.method!=='GET')return fail(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
  const db=deps.db;
  try{
    if(!db)return fail(503,'PODS_UNAVAILABLE');
    if(deps.allow&&!await deps.allow('home','clonex-pods:'+(deps.client??'unknown')))return fail(429,'RATE_LIMITED',{'Retry-After':'60'});
    const now=(deps.now??Date.now)(),session=await readSession(request,db,now);
    if(typeof session==='string'){
      if(cabin)return fail(401,session==='none'?'AUTH_REQUIRED':session);
      return reply(200,{signedIn:false,checked:true,nft:{exo:false,lux:false},gold:{exo:false,lux:false},price:PRICE,onSale:await podsOnSale(db,deps.ready===true)});
    }
    const wallet=session.address.toLowerCase(),gold=await podsUnlocked(db,wallet);
    if(!cabin){
      let nft:Holding={exo:false,lux:false},checked=true;
      if(!(gold.exo&&gold.lux))try{nft=await holding(wallet,deps);}catch(e){if(!(e instanceof OwnershipUnavailable||e instanceof Busy))throw e;checked=false;}
      return reply(200,{signedIn:true,checked,nft,gold,price:PRICE,onSale:await podsOnSale(db,deps.ready===true)});
    }
    if(!gold[pod!.id]){
      let held:Holding;
      try{held=await holding(wallet,deps);}catch(e){if(e instanceof OwnershipUnavailable||e instanceof Busy)return fail(503,'OWNERSHIP_UNAVAILABLE',{'Retry-After':'30'});throw e;}
      if(!held[pod!.id])return fail(403,'POD_LOCKED');
    }
    const file=await deps.cabins?.get(pod!.object);
    if(!file?.body)return fail(503,'CABIN_UNAVAILABLE');
    return new Response(file.body,{status:200,headers:{...API_HEADERS,'Content-Type':'model/gltf-binary','Content-Length':String(file.size),'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin'}});
  }catch(e){return e instanceof LimiterMissing?fail(503,'LIMITER_UNAVAILABLE'):fail(503,'PODS_UNAVAILABLE');}
}
