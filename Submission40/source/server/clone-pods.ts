import {decodeFunctionResult,encodeFunctionData,multicall3Abi} from 'viem';
import type {D1Database} from './d1.ts';
import {API_HEADERS,LimiterMissing} from './world-api.ts';
import {readSession} from './auth.ts';
import {rpc,OwnershipUnavailable,CHAIN_TIMEOUT_MS,MULTICALL3,type ChainAccess} from './ownership.ts';
import type {WaitUntil} from './gateway.ts';
import {livePaidOrder} from './house-looks.ts';
import type {GoldDeliveryProvider} from './world-gold-delivery.ts';
import {CLONE_PODS,CLONE_POD_CONTRACT,CLONE_POD_PRODUCTS,clonePodById,clonePodByProduct,type ClonePod,type ClonePodId} from '../src/shared/clonePods.ts';
// CloneX 03 EXOPOD and 04 LUXPOD (owner decisions 2026-12-23; src/shared/clonePods.ts).
// - The wallet is only ever the signed-in session's; the browser never names an address or claims a holding.
// - A ship is unlocked by the wallet's live paid GOLD order for it (kept for good), or by a balance of its NFT read now
//   from mainnet: one eth_call of balanceOfBatch. An answer is reused for HOLDING_TTL_MS, a failed read never is.
// - Delegated wallets (owner 2026-12-23: 「delegate 錢包的支援也幫我加上去」). When the wallet itself does not hold the ship,
//   the delegate.xyz registries are asked which vaults delegated to it, and those vaults' balances are read (podsDelegated).
//   This is a second read under the same rules, with its own kept answer and its own budget: the wallet's share and the
//   shared budget are counted under keys of their own, so no lookup, failed or not, takes a unit from the reads of what
//   wallets hold themselves. The cabin of a ship the wallet holds itself is served without it. The status route waits
//   for it only when a ship is neither bought nor held, and shows that ship as "not checked" when it has no answer.
// - A wallet has one read in flight at a time: requests that arrive meanwhile wait for it. Each read spends the wallet's
//   own share (20 a minute) before one unit of the budget all wallets share, so one wallet cannot use up the budget.
//   A read settles within READING_DEADLINE_MS, and one that was replaced all the same stops at its next step and
//   keeps nothing (Swarm e9fa8dda finding 5).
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
/** A whole read (the two limiter calls, which have no bound of their own, and the chain call) settles within this, as
 *  "not checked" when it has no answer by then. It is shorter than READING_MAX_AGE_MS, so a read is no longer running
 *  at the age at which the next request presumes it lost (Swarm e9fa8dda finding 5). A lookup of delegations makes its
 *  chain calls inside this one bound: when they need longer together, the lookup is "not checked". */
export const READING_DEADLINE_MS=CHAIN_TIMEOUT_MS+3_000;
/** `partial`: one delegation registry had no usable answer. A ship shown as lent is lent; one that is not is "not checked". */
export type Holding=Readonly<Record<ClonePodId,boolean>>&{readonly partial?:true};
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
/** delegate.xyz on Ethereum mainnet: the v2 DelegateRegistry and the v1 DelegationRegistry (source verified on Sourcify,
 *  read 2026-12-23). v2 does not read v1, so both are asked: that day 163 of the 1,233 holders of the two ships had
 *  delegated their wallet, 75 of them in v1 only. */
export const DELEGATE_V2='0x00000000000000447e69651d841bd8d104bed493',DELEGATE_V1='0x00000000000076a84fef008cdabe6409d2fe638b';
/** The registries' answers are read only up to this many hex characters together (about 550 v2 or 780 v1 delegations to
 *  one wallet; anyone can send a wallet delegations): the Worker has 50 ms of CPU a request (wrangler.jsonc cpu_ms), and
 *  past that the request is killed, not answered "not checked" (Swarm 938cc3d8 finding 1). */
export const DELEGATIONS_ANSWER_MAX=250_000;
/** The call that asks both registries together keeps its own full time (server/ownership.ts CHAIN_TIMEOUT_MS). When it has
 *  not answered after TOGETHER_MS, each registry is asked by itself as well. After the joint call has failed and one
 *  registry has answered, the other is waited for OTHER_MS more. LOOKUP_MS ends the whole lookup, so that the vaults' balances still fit in
 *  READING_DEADLINE_MS (Swarm cb007014 finding 2). */
export const TOGETHER_MS=5_000,OTHER_MS=1_500,LOOKUP_MS=11_000;
export const INCOMING=[{type:'function',name:'getIncomingDelegations',stateMutability:'view',inputs:[{name:'to',type:'address'}],outputs:[{name:'',type:'tuple[]',components:[
  {name:'type_',type:'uint8'},{name:'to',type:'address'},{name:'from',type:'address'},{name:'rights',type:'bytes32'},{name:'contract_',type:'address'},{name:'tokenId',type:'uint256'},{name:'amount',type:'uint256'}]}]}] as const;
export const BY_DELEGATE=[{type:'function',name:'getDelegationsByDelegate',stateMutability:'view',inputs:[{name:'delegate',type:'address'}],outputs:[{name:'',type:'tuple[]',components:[
  {name:'type_',type:'uint8'},{name:'vault',type:'address'},{name:'delegate',type:'address'},{name:'contract_',type:'address'},{name:'tokenId',type:'uint256'}]}]}] as const;
/** DelegationType in both registries: 1 the whole wallet, 2 one contract. One token is 3 in v1 (TOKEN) and, for an
 *  ERC-1155, 5 in v2 (v2's 3 and 4 are ERC-721 and ERC-20, which these ships are not). */
const WHOLE_WALLET=1,ONE_CONTRACT=2,V1_TOKEN=3,V2_ERC1155=5;
/** The rights of a v2 delegation that is not limited to named ones. */
export const FULL_RIGHTS='0x'+'0'.repeat(64);
/** One delegation to the wallet, as either registry lists it. `full` is false for a v2 delegation limited to named rights.
 *  Addresses are lowercase. */
export type Delegation={type:number;vault:string;to:string;contract:string;tokenId:bigint;amount:bigint;full:boolean};
/** The records of a registry's list; undefined when the answer is not such a list. Both lists are one array of records
 *  that are all fixed-size words, so they are cut out of the hex as they stand: viem's decoder also checksums (hashes)
 *  three addresses a record, which was most of a lookup's CPU (Swarm cb007014 finding 7). */
function records(data:string,words:number):((at:number)=>string)[]|undefined{
  if(!/^0x[0-9a-f]{128}/i.test(data)||BigInt(data.slice(0,66))!==32n)return undefined;
  const count=Number(BigInt('0x'+data.slice(66,130)));
  if(!(data.length-130>=count*words*64)||/[^0-9a-f]/i.test(data.slice(2)))return undefined;
  const hex=data.toLowerCase();
  return Array.from({length:count},(_,i)=>(at:number)=>hex.slice(130+(i*words+at)*64,194+(i*words+at)*64));
}
const addressOf=(word:string)=>'0x'+word.slice(24),numberOf=(word:string)=>BigInt('0x'+word);
/** Delegation of the v2 registry: type_, to, from, rights, contract_, tokenId, amount. */
const readV2=(data:string):Delegation[]|undefined=>records(data,7)?.map(w=>({type:Number(numberOf(w(0))),to:addressOf(w(1)),vault:addressOf(w(2)),
  full:'0x'+w(3)===FULL_RIGHTS,contract:addressOf(w(4)),tokenId:numberOf(w(5)),amount:numberOf(w(6))}));
/** DelegationInfo of the v1 registry: type_, vault, delegate, contract_, tokenId. */
const readV1=(data:string):Delegation[]|undefined=>records(data,5)?.map(w=>({type:Number(numberOf(w(0))),vault:addressOf(w(1)),to:addressOf(w(2)),
  contract:addressOf(w(3)),tokenId:numberOf(w(4)),amount:0n,full:true}));
/** What the registries list for `wallet` (undefined: no usable answer of that one). Both are asked in one Multicall3 call.
 *  When that fails in whatever way, or has not answered in TOGETHER_MS, each is asked by itself as well, so that
 *  delegations sent to a wallet in one cannot hide its vaults in the other (Swarm 664aa0be finding 4, 938cc3d8 findings
 *  2, 3 and 6). The first whole answer is taken: the joint one, late or not, or both single ones. An answer is usable only
 *  when it can be read as a list (cb007014 finding 1). `gone` is asked before the single calls (holding() below). No
 *  answer from either is OwnershipUnavailable. */
export async function delegationsTo(chain:ChainAccess,wallet:string,gone:()=>boolean=()=>false):Promise<{v2?:Delegation[];v1?:Delegation[]}>{
  const to=wallet.toLowerCase() as `0x${string}`;
  const V2={target:DELEGATE_V2,allowFailure:false,callData:encodeFunctionData({abi:INCOMING,functionName:'getIncomingDelegations',args:[to]})} as const,
    V1={target:DELEGATE_V1,allowFailure:false,callData:encodeFunctionData({abi:BY_DELEGATE,functionName:'getDelegationsByDelegate',args:[to]})} as const;
  /** The lists of one Multicall3 call in the order asked, and its length; null when any of them has no usable answer. */
  const ask=async(...calls:(typeof V2|typeof V1)[]):Promise<{lists:Delegation[][];length:number}|null>=>{
    try{
      const {result,error}=await rpc(chain,'eth_call',[{to:MULTICALL3,data:encodeFunctionData({abi:multicall3Abi,functionName:'aggregate3',args:[calls]})},'latest']);
      if(error!==undefined||typeof result!=='string'||result.length>DELEGATIONS_ANSWER_MAX)return null;
      const out=decodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',data:result as `0x${string}`});
      if(out.length!==calls.length)return null;
      const lists=out.map((r,i)=>r.success?(calls[i]===V2?readV2:readV1)(r.returnData):undefined);
      return lists.every(l=>l!==undefined)?{lists:lists as Delegation[][],length:result.length}:null;
    }catch{return null;}
  };
  return new Promise((resolve,reject)=>{
    const timers:ReturnType<typeof setTimeout>[]=[],alone:({lists:Delegation[][];length:number}|null|undefined)[]=[undefined,undefined];
    let settled=false,apart=false,together=true;
    const finish=(answer?:{v2?:Delegation[];v1?:Delegation[]})=>{
      if(settled)return;settled=true;timers.forEach(clearTimeout);
      if(answer?.v2||answer?.v1)resolve(answer);else reject(new OwnershipUnavailable());
    };
    const single=()=>{
      const [a,b]=alone;
      // Together they stay within the one bound: past it the longer answer is left out.
      if(a&&b&&a.length+b.length>DELEGATIONS_ANSWER_MAX)return a.length>b.length?{v1:b.lists[0]}:{v2:a.lists[0]};
      return {v2:a?.lists[0],v1:b?.lists[0]};
    };
    const askAlone=()=>{
      if(apart||settled)return;apart=true;
      if(gone())return finish();
      [V2,V1].forEach((call,i)=>{void ask(call).then(r=>{alone[i]=r;settle();});});
    };
    // Half an answer is never taken while the joint call may still bring both lists.
    const settle=()=>{
      if(alone[0]&&alone[1]||!together&&alone[0]!==undefined&&alone[1]!==undefined)finish(single());
      else if(!together&&(alone[0]||alone[1]))timers.push(setTimeout(()=>finish(single()),OTHER_MS));
    };
    timers.push(setTimeout(askAlone,TOGETHER_MS),setTimeout(()=>finish(single()),LOOKUP_MS));
    void ask(V2,V1).then(r=>{
      together=false;
      if(r)return finish({v2:r.lists[0],v1:r.lists[1]});
      if(apart)settle();else askAlone();
    });
  });
}
/** The ships that vaults lend this wallet: a vault that delegated to it (its whole wallet, the ship contract, or that one
 *  token) and holds the ship's NFT now. Both registries list only delegations in force. A v2 delegation limited to
 *  named rights does not count. The registries' lists (delegationsTo), then the vaults' balances in one eth_call; `gone`
 *  is asked between them (holding() below). When only one registry had a usable answer, what it lists still counts and
 *  the answer is marked `partial`. No answer from either, or not every balance, is OwnershipUnavailable. */
export async function podsDelegated(chain:ChainAccess,wallet:string,gone:()=>boolean=()=>false):Promise<Holding>{
  const to=wallet.toLowerCase() as `0x${string}`,same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
  const {v2,v1}=await delegationsTo(chain,to,gone);
  const vaults:`0x${string}`[]=[],ids:bigint[]=[],pods:ClonePod[]=[],seen=new Set<string>();
  const lends=(vault:string,covers:(pod:ClonePod)=>boolean)=>{
    for(const pod of CLONE_PODS){
      const v=vault.toLowerCase() as `0x${string}`,key=pod.id+v;
      if(v===to||seen.has(key)||!covers(pod))continue;
      seen.add(key);vaults.push(v);ids.push(BigInt(pod.tokenId));pods.push(pod);
    }
  };
  const partial=v2&&v1?{}:{partial:true} as const;
  for(const d of v2??[])
    if(d.to===to&&d.full)lends(d.vault,pod=>d.type===WHOLE_WALLET||(same(d.contract,CLONE_POD_CONTRACT)&&
      (d.type===ONE_CONTRACT||(d.type===V2_ERC1155&&d.tokenId===BigInt(pod.tokenId)&&d.amount>0n))));
  for(const d of v1??[])
    if(d.to===to)lends(d.vault,pod=>d.type===WHOLE_WALLET||(same(d.contract,CLONE_POD_CONTRACT)&&
      (d.type===ONE_CONTRACT||(d.type===V1_TOKEN&&d.tokenId===BigInt(pod.tokenId)))));
  if(!vaults.length)return {exo:false,lux:false,...partial};
  if(gone())throw new OwnershipUnavailable();
  const {result,error}=await rpc(chain,'eth_call',[{to:CLONE_POD_CONTRACT,data:encodeFunctionData({abi:BALANCES,functionName:'balanceOfBatch',args:[vaults,ids]})},'latest']);
  if(error!==undefined||typeof result!=='string')throw new OwnershipUnavailable();
  let counts:readonly bigint[];
  try{counts=decodeFunctionResult({abi:BALANCES,functionName:'balanceOfBatch',data:result as `0x${string}`});}catch{throw new OwnershipUnavailable();}
  if(counts.length!==vaults.length)throw new OwnershipUnavailable();
  const lent=(pod:ClonePod)=>pods.some((p,i)=>p===pod&&counts[i]>0n);
  return {exo:lent(CLONE_PODS[0]),lux:lent(CLONE_PODS[1]),...partial};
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
/** What the chain says of a wallet: by default the ships it holds, kept in deps.cache and counted under `budget`;
 *  lending() below gives the read, the cache and the budget for what vaults lend it. Each cache has its own reads in
 *  flight. */
type ChainRead=(chain:ChainAccess,wallet:string,gone:()=>boolean)=>Promise<Holding>;
async function holding(wallet:string,deps:ClonePodsDeps,cache:HoldingCache=deps.cache,chainRead:ChainRead=podsHeld,budget='chain:clonex-pods'):Promise<Holding>{
  // The clock is read here, on entry, and never taken from the start of the request (Swarm 6980dc85 finding 1): a
  // request spends its own time in D1 before it gets here, so the request-start times of one wallet's requests are not
  // the order in which they arrive. This clock is, and the read and the kept answer are stamped with it.
  const now=(deps.now??Date.now)(),kept=cache.get(wallet);
  if(kept&&now>=kept.at&&now-kept.at<HOLDING_TTL_MS)return kept.held;
  let readings=READINGS.get(cache);if(!readings)READINGS.set(cache,readings=new Map());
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
  // Swarm e9fa8dda finding 5. `gone` is true once this read is no longer the wallet's current one: it settled at its
  // deadline (and so left the map), or a later request took it for lost and started its own. It is only asked after
  // an await, when `entry` below is set and in the map. A read that is gone spends nothing more, does not call the
  // chain, and does not write the kept answer: the newer read's answer and stamp stay.
  let deadline:ReturnType<typeof setTimeout>|undefined;
  const gone=()=>map.get(wallet)!==entry;
  const work=(async():Promise<Holding|Error>=>{
    try{
      // The wallet's own share first (AUTH_LIMITER under this key: 20 a minute), then one unit of the budget every chain
      // read of this kind shares. A refusal of either is "not checked", as a failed read is; a wallet past its own
      // share takes nothing from the shared budget.
      if(deps.allow){
        if(!await deps.allow('home',budget+':'+wallet)||gone())return new Busy();
        if(!await deps.allow('code',budget)||gone())return new Busy();
      }
      const held=await chainRead(deps.chain,wallet,gone);
      if(gone())return held;
      cache.delete(wallet);cache.set(wallet,{at:now,held});
      while(cache.size>HOLDING_CACHE_MAX)cache.delete(cache.keys().next().value!);
      return held;
    }catch(e){return e instanceof Error?e:new Error(String(e));}
  })();
  const read=Promise.race([work,new Promise<Error>(done=>{
    deadline=setTimeout(()=>done(new Busy()),READING_DEADLINE_MS);
    (deadline as {unref?:()=>void}).unref?.();   // on Node (the tests) the timer does not hold the process open
  })]).finally(()=>clearTimeout(deadline));
  const entry:Reading={at:now,read};
  map.set(wallet,entry);void read.then(()=>{if(map.get(wallet)===entry)map.delete(wallet);});deps.waitUntil?.(read);
  const out=await read;if(out instanceof Error)throw out;return out;
}
/** What vaults lend the wallet (podsDelegated), through holding()'s rules: its own kept answers beside deps.cache (per
 *  isolate, like it), one lookup in flight a wallet, and for each lookup the wallet's share and a unit of the shared
 *  budget, both under LENT_BUDGET and so apart from the reads of what wallets hold themselves. */
export const LENT_BUDGET='chain:clonex-lent';
const LENT=new WeakMap<HoldingCache,HoldingCache>();
function lending(wallet:string,deps:ClonePodsDeps):Promise<Holding>{
  let cache=LENT.get(deps.cache);if(!cache)LENT.set(deps.cache,cache=new Map());
  return holding(wallet,deps,cache,podsDelegated,LENT_BUDGET);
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
      // The wallet's own ships first; vaults are asked only for a ship it neither bought nor holds. If that second read
      // has no answer, the ships it holds still show and the rest is "not checked" (the page then offers no sale).
      if(!(gold.exo&&gold.lux))try{
        nft=await holding(wallet,deps);
        if(!((gold.exo||nft.exo)&&(gold.lux||nft.lux))){const lent=await lending(wallet,deps);nft={exo:nft.exo||lent.exo,lux:nft.lux||lent.lux};
          if(lent.partial&&!((gold.exo||nft.exo)&&(gold.lux||nft.lux)))checked=false;}
      }catch(e){if(!(e instanceof OwnershipUnavailable||e instanceof Busy))throw e;checked=false;}
      return reply(200,{signedIn:true,checked,nft,gold,price:PRICE,onSale:await podsOnSale(db,deps.ready===true)});
    }
    if(!gold[pod!.id]){
      let held:boolean;
      try{
        held=(await holding(wallet,deps))[pod!.id];
        if(!held){const lent=await lending(wallet,deps);held=lent[pod!.id];if(!held&&lent.partial)throw new OwnershipUnavailable();}
      }catch(e){if(e instanceof OwnershipUnavailable||e instanceof Busy)return fail(503,'OWNERSHIP_UNAVAILABLE',{'Retry-After':'30'});throw e;}
      if(!held)return fail(403,'POD_LOCKED');
    }
    const file=await deps.cabins?.get(pod!.object);
    if(!file?.body)return fail(503,'CABIN_UNAVAILABLE');
    return new Response(file.body,{status:200,headers:{...API_HEADERS,'Content-Type':'model/gltf-binary','Content-Length':String(file.size),'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin'}});
  }catch(e){return e instanceof LimiterMissing?fail(503,'LIMITER_UNAVAILABLE'):fail(503,'PODS_UNAVAILABLE');}
}
