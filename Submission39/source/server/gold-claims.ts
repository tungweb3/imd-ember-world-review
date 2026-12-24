import {decodeFunctionResult,encodeFunctionData,multicall3Abi} from 'viem';
import type {D1Database,D1PreparedStatement} from './d1.ts';
import type {EconomyConfig} from './economy-config.ts';
import {API_HEADERS,LimiterMissing} from './world-api.ts';
import {allowedOrigin,type Session} from './auth.ts';
import {economySessionClock,readEconomySession} from './economy-session.ts';
import {readJsonBody} from './json-body.ts';
import {worldGoldSchemaReady} from './world-gold-schema.ts';
import {MULTICALL3,OwnershipUnavailable,ownersOf,rpc,type ChainAccess,type HomeView} from './ownership.ts';
import {BY_DELEGATE,FULL_RIGHTS,INCOMING,delegationsTo} from './clone-pods.ts';
import {isCloneXDrip} from './clonex-drip.ts';
import {GOLD_CLAIM_PROGRAMS,goldClaimProgram,type GoldClaimProgram,type GoldClaimView} from '../src/shared/goldClaims.ts';
// GOLD for NFT holders (owner decision 2026-12-24; src/shared/goldClaims.ts, migrations/0031).
// - The wallet is only ever the signed-in session's, and the GOLD goes to that wallet. The browser names a programme,
//   never an address or a token.
// - IMD: the seats the wallet holds that count by the house rule (server/ownership.ts: a registered agent, online now or
//   seen online under this owner within 24 h). A claim reads ownerOf again, so a seat sold a moment ago is not used.
// - CloneX: the wallet's own tokens, and those of vaults that delegated to it through delegate.xyz, listed on chain and
//   kept when they are on the fixed list of MURAKAMI DRIP tokens (server/clonex-drip.ts).
// - Each NFT counts once: world_gold_claim_tokens is keyed by the NFT. A claim is one D1 batch, so an NFT is marked used
//   and its GOLD credited together or not at all, and two claims at once cannot both have it.
// - Fail closed: no answer from the chain is "unavailable", never "holds nothing" and never a credit. Nothing is kept
//   between requests, so there is no old answer to claim from.
// - Only a wallet that signs with its own key (EOA, ECDSA). GOLD cannot be transferred and every route that spends it
//   refuses a contract wallet, so a claim there would use the NFT up for GOLD nobody can spend (audit 664aa0be, finding 1).
//   A Safe's CloneX is claimed by an ordinary wallet the Safe delegated to.
// - A request that reads the chain spends the wallet's own share (20 a minute) before one unit of a budget all wallets
//   share. Looking and claiming have separate shared budgets, the seat index's included (`home`'s second argument, in
//   worker/app.ts), so looking cannot stop a claim (664aa0be and 938cc3d8, finding 5).
// Routes (worker/app.ts, only when WORLD_GOLD_CLAIMS is 'enabled'), signed-in wallets only, never cached:
//   GET  /api/world/gold-claims   what this wallet can claim, has already used, and cannot claim yet
//   POST /api/world/gold-claims   same origin, {program:"imd-agent"|"clonex-drip"}: credit what can be claimed now
export const GOLD_CLAIMS_PATH='/api/world/gold-claims',GOLD_CLAIMS_BUDGET='chain:gold-claims',GOLD_CLAIM_WRITE_BUDGET='chain:gold-claims-write';
/** CloneX read for one wallet, its vaults included (the largest holder had 470 on 2026-12-24), tokens listed in one
 *  eth_call, and vaults looked at. Past a limit the answer says it is not complete; a claim still credits what it names. */
export const CLONES_MAX=1200,CLONES_PAGE=300,VAULTS_MAX=100;
type Hex=`0x${string}`;
type Call={target:Hex;allowFailure:boolean;callData:Hex};
/** What the chain says of one programme: usable tokens and who holds each, and the seats that do not count yet. */
type Found={complete:boolean;tokens:Map<number,string>;waiting:{id:number;reason:'not-agent'|'offline-24h'|'not-seen'}[]};
export type GoldClaimsDeps={db?:D1Database;config:EconomyConfig|null;chain:ChainAccess;home:(wallet:string,claim:boolean)=>Promise<HomeView>;now?:()=>number;client?:string;
  allow?:(scope:'home'|'code',key:string)=>Promise<boolean>};
const ENUMERABLE=[{type:'function',name:'balanceOf',stateMutability:'view',inputs:[{name:'owner',type:'address'}],outputs:[{name:'',type:'uint256'}]},
  {type:'function',name:'tokenOfOwnerByIndex',stateMutability:'view',inputs:[{name:'owner',type:'address'},{name:'index',type:'uint256'}],outputs:[{name:'',type:'uint256'}]},
  {type:'function',name:'ownerOf',stateMutability:'view',inputs:[{name:'tokenId',type:'uint256'}],outputs:[{name:'',type:'address'}]}] as const;
const BLOCK=[{type:'function',name:'getBlockNumber',stateMutability:'view',inputs:[],outputs:[{name:'blockNumber',type:'uint256'}]}] as const;
const IMD=GOLD_CLAIM_PROGRAMS[0],CLONEX=GOLD_CLAIM_PROGRAMS[1],CLONEX_CONTRACT=CLONEX.contract as Hex;
const reply=(status:number,body:unknown,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...API_HEADERS,'Cache-Control':'private, no-store',...extra}});
const fail=(status:number,error:string,extra:Record<string,string>={})=>reply(status,{error},extra);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();

/** One Multicall3 eth_call. Anything but one answer for each call is OwnershipUnavailable. */
async function many(chain:ChainAccess,calls:Call[],block:string){
  const {result,error}=await rpc(chain,'eth_call',[{to:MULTICALL3,data:encodeFunctionData({abi:multicall3Abi,functionName:'aggregate3',args:[calls]})},block]);
  if(error!==undefined||typeof result!=='string')throw new OwnershipUnavailable();
  let out:readonly {success:boolean;returnData:Hex}[];
  try{out=decodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',data:result as Hex});}catch{throw new OwnershipUnavailable();}
  if(out.length!==calls.length||out.some((r,i)=>!r.success&&!calls[i].allowFailure))throw new OwnershipUnavailable();
  return out;
}
const uint=(data:Hex)=>{if(!/^0x[0-9a-f]{64}$/i.test(data))throw new OwnershipUnavailable();return BigInt(data);};
/** Every CloneX the holders have, and each of `single` that its named holder still has, all at one block. */
async function clonesHeld(chain:ChainAccess,holders:string[],single:{holder:string;id:bigint}[]=[]):Promise<{complete:boolean;tokens:Map<number,string>}>{
  const tokens=new Map<number,string>();if(!holders.length&&!single.length)return {complete:true,tokens};
  const at=(data:Hex,allowFailure=false):Call=>({target:CLONEX_CONTRACT,allowFailure,callData:data});
  const first=await many(chain,[{target:MULTICALL3,allowFailure:false,callData:encodeFunctionData({abi:BLOCK,functionName:'getBlockNumber'})},
    ...holders.map(h=>at(encodeFunctionData({abi:ENUMERABLE,functionName:'balanceOf',args:[h as Hex]}))),
    ...single.map(s=>at(encodeFunctionData({abi:ENUMERABLE,functionName:'ownerOf',args:[s.id]}),true))],'latest');
  const block='0x'+uint(first[0].returnData).toString(16),wanted:{holder:string;index:bigint}[]=[];let complete=true;
  holders.forEach((holder,i)=>{for(let n=uint(first[1+i].returnData),index=0n;index<n;index++){if(wanted.length>=CLONES_MAX){complete=false;break;}wanted.push({holder,index});}});
  single.forEach((s,i)=>{const r=first[1+holders.length+i];
    if(r.success&&r.returnData.length===66&&same('0x'+r.returnData.slice(26),s.holder))tokens.set(Number(s.id),s.holder);});
  for(let i=0;i<wanted.length;i+=CLONES_PAGE){
    const page=wanted.slice(i,i+CLONES_PAGE);
    const out=await many(chain,page.map(w=>at(encodeFunctionData({abi:ENUMERABLE,functionName:'tokenOfOwnerByIndex',args:[w.holder as Hex,w.index]}))),block);
    out.forEach((r,k)=>tokens.set(Number(uint(r.returnData)),page[k].holder));
  }
  return {complete,tokens};
}
/** The CloneX that vaults lend this wallet: a vault that delegated to it (its whole wallet, the CloneX contract, or that
 *  one token) and holds the CloneX now. The registries list only delegations in force; a v2 delegation limited to named
 *  rights does not count. The same rules as the ships' (server/clone-pods.ts podsDelegated). */
async function clonesLent(chain:ChainAccess,wallet:string):Promise<{complete:boolean;tokens:Map<number,string>}>{
  const to=wallet as Hex,vaults=new Set<string>(),single=new Map<string,{holder:string;id:bigint}>();
  // One registry without a usable answer (filled by a third party, say) does not hide the other's vaults (938cc3d8, finding 6).
  const {v2,v1}=await delegationsTo(chain,to);
  const lends=(vault:string,type:number,contract:string,id:bigint)=>{
    const holder=vault.toLowerCase();if(holder===wallet)return;
    // DelegationType in both registries: 1 the whole wallet, 2 one contract, 3 one ERC-721 token.
    if(type===1||type===2&&same(contract,CLONEX_CONTRACT))vaults.add(holder);
    else if(type===3&&same(contract,CLONEX_CONTRACT)&&id>=BigInt(CLONEX.firstToken)&&id<=BigInt(CLONEX.lastToken))single.set(holder+id,{holder,id});
  };
  try{
    if(v2)for(const d of decodeFunctionResult({abi:INCOMING,functionName:'getIncomingDelegations',data:v2}))if(same(d.to,to)&&d.rights===FULL_RIGHTS)lends(d.from,d.type_,d.contract_,d.tokenId);
    if(v1)for(const d of decodeFunctionResult({abi:BY_DELEGATE,functionName:'getDelegationsByDelegate',data:v1}))if(same(d.delegate,to))lends(d.vault,d.type_,d.contract_,d.tokenId);
  }catch{throw new OwnershipUnavailable();}
  const some=[...vaults].slice(0,VAULTS_MAX),ones=[...single.values()].slice(0,CLONES_PAGE),held=await clonesHeld(chain,some,ones);
  return {complete:v2!==undefined&&v1!==undefined&&held.complete&&some.length===vaults.size&&ones.length===single.size,tokens:held.tokens};
}
/** The wallet's own CloneX first. What vaults lend is read apart: anyone can send a wallet delegations, so a lookup that
 *  fails or is too long never stops the wallet's own claim; the answer is then marked not complete. */
async function clonexFound(wallet:string,deps:GoldClaimsDeps):Promise<Found>{
  const [own,lent]=await Promise.all([clonesHeld(deps.chain,[wallet]),clonesLent(deps.chain,wallet).catch(e=>{if(e instanceof OwnershipUnavailable)return null;throw e;})]);
  const tokens=new Map<number,string>();
  for(const [id,holder] of [...lent?.tokens??[],...own.tokens])if(isCloneXDrip(id))tokens.set(id,holder);
  return {complete:own.complete&&lent!==null&&lent.complete,tokens,waiting:[]};
}
/** The wallet's seats that count now. `prove` reads ownerOf again: the household's own proof may be 30 s old. */
async function imdFound(wallet:string,deps:GoldClaimsDeps,prove:boolean):Promise<Found>{
  const view=await deps.home(wallet,prove),ready=view.seats.filter(s=>s.counts).map(s=>s.tokenId),tokens=new Map<number,string>();
  // A claim whose seat index was refused and that names no seat is "not checked", never "nothing to claim".
  if(prove&&!ready.length&&view.recheck==='limited')throw new OwnershipUnavailable();
  const owners=prove&&ready.length?(await ownersOf(deps.chain,ready)).owners:null;
  for(const id of ready)if(!owners||owners.get(id)===wallet)tokens.set(Number(id),wallet);
  return {complete:!view.recheck,tokens,waiting:view.seats.flatMap(s=>s.counts?[]:[{id:Number(s.tokenId),reason:s.reason??'not-seen'}])};
}
async function find(program:GoldClaimProgram,wallet:string,deps:GoldClaimsDeps,prove=false):Promise<Found>{
  return program.id==='imd-agent'?imdFound(wallet,deps,prove):clonexFound(wallet,deps);
}
/** What was found, split by the NFTs already used (read from the database now). */
async function viewOf(db:D1Database,program:GoldClaimProgram,found:Found):Promise<GoldClaimView>{
  const ids=[...found.tokens.keys(),...found.waiting.map(w=>w.id)];
  const rows=ids.length?(await db.prepare('SELECT token_id id FROM world_gold_claim_tokens WHERE contract=?1 AND token_id IN (SELECT value FROM json_each(?2))').bind(program.contract,JSON.stringify(ids)).all<{id:number}>()).results:[];
  const used=new Set(rows.map(r=>r.id)),order=(a:number,b:number)=>a-b;
  return {state:'ok',complete:found.complete,claimable:[...found.tokens.keys()].filter(id=>!used.has(id)).sort(order),used:[...used].sort(order),
    waiting:found.waiting.filter(w=>!used.has(w.id)).sort((a,b)=>a.id-b.id)};
}
/** Tables, rules and view of migrations/0031. A database without them answers 503: nothing is read or credited. */
export async function goldClaimsReady(db:D1Database):Promise<boolean>{
  const names=['world_gold_claims_no_update','world_gold_claims_no_delete','world_gold_claim_tokens_no_update','world_gold_claim_tokens_no_delete','world_gold_claim_programs_no_update','world_gold_claim_programs_no_delete','world_gold_claim_programs_no_insert','world_gold_claim_token_authority','world_gold_claim_authority','world_gold_claim_apply'];
  const row=await db.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE (type='table' AND name IN ('world_gold_claims','world_gold_claim_tokens','world_gold_claim_programs'))
   OR (type='trigger' AND name IN (SELECT value FROM json_each(?1))) OR (type='view' AND name='world_gold_history' AND sql LIKE '%world_gold_claims%')`).bind(JSON.stringify(names)).first<{n:number}>();
  return row?.n===names.length+4&&await worldGoldSchemaReady(db);
}
type Guard={code:string;sql:string;args:unknown[]};
/** Credit the wallet for every NFT in `tokens` that has not been used. One batch: the session and the ledger are checked,
 *  the NFTs are marked used, and one entry is written for exactly those rows; migrations/0031 checks the entry again and
 *  adds it to the balance. NFTs another claim took first are left out. Nothing left: no entry, and the answer is 0. */
export async function creditGoldClaim(db:D1Database,args:{program:GoldClaimProgram;wallet:string;tokens:ReadonlyMap<number,string>;tokenHash:string;config:EconomyConfig;nowMs:number}):Promise<{tokens:number;gold:number}>{
  const {program,wallet,nowMs}=args,id=crypto.randomUUID(),st=(sql:string,...a:unknown[]):D1PreparedStatement=>db.prepare(sql).bind(...a);
  const guards:Guard[]=[
    {code:'AUTH_REQUIRED',sql:'EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND lower(address)=? AND revoked_at IS NULL AND expires_at>? AND wallet_type=\'EOA\' AND verification_method=\'ECDSA\')',args:[args.tokenHash,wallet,nowMs]},
    {code:'ECONOMY_HALTED',sql:'NOT EXISTS(SELECT 1 FROM economy_chain_state WHERE config_id=? AND halted_reason IS NOT NULL)',args:[args.config.id]},
    {code:'ECONOMY_CONFIG_REPLACED',sql:'NOT EXISTS(SELECT 1 FROM economy_config_lineage WHERE ancestor_id=?)',args:[args.config.id]}];
  try{
    const out=await db.batch([
      ...guards.map((g,i)=>st(`INSERT INTO world_gold_write_checks(id,accepted) SELECT ?,CASE WHEN ${g.sql} THEN 1 ELSE 0 END`,id+':'+i,...g.args)),
      st(`INSERT INTO world_gold_claim_tokens(contract,token_id,program,claim_id,holder) SELECT ?1,json_extract(value,'$[0]'),?2,?3,json_extract(value,'$[1]') FROM json_each(?4)
       WHERE NOT EXISTS(SELECT 1 FROM world_gold_claim_tokens t WHERE t.contract=?1 AND t.token_id=json_extract(value,'$[0]'))`,program.contract,program.id,id,JSON.stringify([...args.tokens])),
      st(`INSERT INTO world_gold_claims(id,wallet,delta,kind,reference,program,tokens,created_ms) SELECT ?1,?2,COUNT(*)*p.gold,'nft-claim','nft-claim:'||?1,p.program,COUNT(*),?3
       FROM world_gold_claim_tokens t JOIN world_gold_claim_programs p ON p.program=t.program WHERE t.claim_id=?1 GROUP BY p.program`,id,wallet,nowMs),
      st('DELETE FROM world_gold_write_checks WHERE id LIKE ?',id+':%'),
      st('SELECT tokens,delta gold FROM world_gold_claims WHERE id=?',id)]);
    const row=out.at(-1)!.results[0] as {tokens:number;gold:number}|undefined;
    return {tokens:row?.tokens??0,gold:row?.gold??0};
  }catch(error){
    // Only this batch's own check rows name a reason; any other fault is passed on as it is.
    if(error instanceof Error&&/CHECK constraint failed:\s*accepted\s*=\s*1/i.test(error.message))
      for(const g of guards)if(!(await st(`SELECT CASE WHEN ${g.sql} THEN 1 ELSE 0 END ok`,...g.args).first<{ok:number}>())?.ok)throw Error(g.code);
    throw error;
  }
}
export async function handleGoldClaims(request:Request,deps:GoldClaimsDeps):Promise<Response|null>{
  if(new URL(request.url).pathname!==GOLD_CLAIMS_PATH)return null;
  const write=request.method==='POST',db=deps.db,config=deps.config;
  if(!write&&request.method!=='GET')return fail(405,'METHOD_NOT_ALLOWED',{Allow:'GET, POST'});
  try{
    if(!db||!config)return fail(503,'CLAIMS_UNAVAILABLE');
    if(write&&!allowedOrigin(request))return fail(403,'ORIGIN_NOT_ALLOWED');
    if(deps.allow&&!await deps.allow('home','gold-claims:'+(deps.client??'unknown')))return fail(429,'RATE_LIMITED',{'Retry-After':'60'});
    const clock=economySessionClock(deps.now??Date.now),session:Session|string=await readEconomySession(request,db,clock);
    if(typeof session==='string')return fail(401,session==='none'?'AUTH_REQUIRED':session);
    if(session.walletType!=='EOA'||session.verificationMethod!=='ECDSA')return fail(403,'EOA_REQUIRED');
    const wallet=session.address.toLowerCase();
    const mayRead=async(budget:string)=>!deps.allow||await deps.allow('home',GOLD_CLAIMS_BUDGET+':'+wallet)&&await deps.allow('code',budget);
    if(!write){
      if(!await goldClaimsReady(db))return fail(503,'SCHEMA_INCOMPLETE');
      const may=await mayRead(GOLD_CLAIMS_BUDGET);
      const views=await Promise.all(GOLD_CLAIM_PROGRAMS.map(async(p):Promise<GoldClaimView>=>{
        if(!may)return {state:'unavailable'};
        let found:Found;try{found=await find(p,wallet,deps);}catch(e){if(e instanceof OwnershipUnavailable)return {state:'unavailable'};throw e;}
        return viewOf(db,p,found);
      }));
      return reply(200,{programs:Object.fromEntries(GOLD_CLAIM_PROGRAMS.map((p,i)=>[p.id,views[i]]))});
    }
    // The body is read only for a signed-in wallet (server/json-body.ts bounds it).
    const input=await readJsonBody(request),program=input&&Object.keys(input).length===1?goldClaimProgram(input.program):undefined;
    if(!program)return fail(400,'BAD_REQUEST');
    if(!await goldClaimsReady(db))return fail(503,'SCHEMA_INCOMPLETE');
    if(!await mayRead(GOLD_CLAIM_WRITE_BUDGET))return fail(503,'OWNERSHIP_UNAVAILABLE',{'Retry-After':'30'});
    let found:Found;try{found=await find(program,wallet,deps,true);}catch(e){if(e instanceof OwnershipUnavailable)return fail(503,'OWNERSHIP_UNAVAILABLE',{'Retry-After':'30'});throw e;}
    const claimed=await creditGoldClaim(db,{program,wallet,tokens:found.tokens,tokenHash:session.tokenHash,config,nowMs:clock()});
    return reply(200,{program:program.id,claimed,view:await viewOf(db,program,found)});
  }catch(e){
    if(e instanceof LimiterMissing)return fail(503,'LIMITER_UNAVAILABLE');
    if(e instanceof Error&&e.message==='AUTH_REQUIRED')return fail(401,'AUTH_REQUIRED');
    if(e instanceof Error&&/^ECONOMY_(HALTED|CONFIG_REPLACED)$/.test(e.message))return fail(503,e.message);
    return fail(503,'CLAIMS_UNAVAILABLE');
  }
}
