import type {D1Database,D1PreparedStatement} from './d1.ts';
import type {EconomyConfig} from './economy-config.ts';
import {API_HEADERS,LimiterMissing} from './world-api.ts';
import {allowedOrigin,sha256,type Session} from './auth.ts';
import {economySessionClock,readEconomySession} from './economy-session.ts';
import {readJsonBody} from './json-body.ts';
import {worldGoldSchemaReady} from './world-gold-schema.ts';
import {MULTICALL3,OwnershipUnavailable,ownersOf,rpc,type ChainAccess,type HomeView} from './ownership.ts';
import {delegationsTo,type Delegation} from './clone-pods.ts';
import {isCloneXDrip} from './clonex-drip.ts';
import {azukiTier} from './azuki-tiers.ts';
import {HELD_SCAN_GAS,HELD_SCAN_PAGE,heldScanData,readHeldScan} from './held-scan.ts';
import {CALL,aggregate3Data,aggregate3Results,type WordCall} from './multicall-words.ts';
import {GOLD_CLAIM_PROGRAMS,goldClaimProgram,type GoldClaimProgram,type GoldClaimView} from '../src/shared/goldClaims.ts';
// GOLD for NFT holders (owner decisions 2026-12-24 and 2026-12-27; src/shared/goldClaims.ts, migrations/0031 and 0034).
// - The wallet is only ever the signed-in session's, and the GOLD goes to that wallet. The browser names a programme,
//   never an address or a token.
// - IMD: the seats the wallet holds that count by the house rule (server/ownership.ts: a registered agent, online now or
//   seen online under this owner within 24 h). A claim reads ownerOf again, so a seat sold a moment ago is not used.
// - CloneX and Azuki: the wallet's own tokens, and those of vaults that delegated to it through delegate.xyz, listed on
//   chain. Each token belongs to one programme only, by fixed lists (server/clonex-drip.ts, server/azuki-tiers.ts).
// - Azuki cannot be listed the way CloneX is (server/held-scan.ts): a wallet that holds some has them looked for, and what
//   is found must be as many as balanceOf says, or nothing is known.
// - Each NFT counts once: world_gold_claim_tokens is keyed by the NFT. A claim is one D1 batch, so an NFT is marked used
//   and its GOLD credited together or not at all, and two claims at once cannot both have it.
// - Fail closed: no answer from the chain is "unavailable", never "holds nothing" and never a credit. Nothing is kept
//   between requests, so there is no old answer to claim from.
// - Only a wallet that signs with its own key (EOA, ECDSA). GOLD cannot be transferred and every route that spends it
//   refuses a contract wallet, so a claim there would use the NFT up for GOLD nobody can spend (audit 664aa0be, finding 1).
//   A Safe's CloneX or Azuki is claimed by an ordinary wallet the Safe delegated to.
// - A request that reads the chain spends the wallet's own share (20 a minute) before one unit of a budget all wallets
//   share. Looking and claiming have separate shares and budgets, the seat index's included (`home`'s second argument, in
//   worker/app.ts), so looking cannot stop a claim (664aa0be and 938cc3d8, finding 5; cb007014, findings 6 and 10).
// Routes (worker/app.ts, only when WORLD_GOLD_CLAIMS is 'enabled'), signed-in wallets only, never cached:
//   GET  /api/world/gold-claims   what this wallet can claim, has already used, and cannot claim yet
//   POST /api/world/gold-claims   same origin, {program: one id of GOLD_CLAIM_PROGRAMS}: credit what can be claimed now
export const GOLD_CLAIMS_PATH='/api/world/gold-claims',GOLD_CLAIMS_BUDGET='chain:gold-claims',GOLD_CLAIM_WRITE_BUDGET='chain:gold-claims-write';
/** Tokens of one collection read for a wallet, and again for its vaults; tokens listed in one eth_call; and vaults that hold any.
 *  On 2026-12-27 the largest holders had 470 CloneX and 189 Azuki. Past a limit the answer says it is not complete; a claim
 *  still credits what it names. The limits keep a whole look inside the Worker's CPU for a request (Swarm 42b22f94, finding 1). */
export const CLONES_MAX=600,CLONES_PAGE=300,VAULTS_MAX=100;
type Hex=`0x${string}`;
/** What the chain says of one programme: usable tokens and who holds each, and the seats that do not count yet.
 *  `unchecked`: a read failed or was refused, so an answer that names nothing to claim is "not checked" (cb007014, findings
 *  6 and 8). A list cut at one of the limits above is not complete, but checking again would not change it. */
type Found={complete:boolean;unchecked?:boolean;tokens:Map<number,string>;waiting:{id:number;reason:'not-agent'|'offline-24h'|'not-seen'}[]};
export type GoldClaimsDeps={db?:D1Database;config:EconomyConfig|null;chain:ChainAccess;home:(wallet:string,claim:boolean)=>Promise<HomeView>;now?:()=>number;client?:string;
  allow?:(scope:'home'|'code',key:string)=>Promise<boolean>};
/** A collection claimed by token: its ids, and the one programme each id belongs to. */
type Collection={contract:Hex;first:number;last:number;scan:boolean;program:(id:number)=>GoldClaimProgram['id']};
const CLONEX:Collection={contract:goldClaimProgram('clonex')!.contract as Hex,first:1,last:19764,scan:false,program:id=>isCloneXDrip(id)?'clonex-drip':'clonex'};
const AZUKI:Collection={contract:goldClaimProgram('azuki')!.contract as Hex,first:0,last:9999,scan:true,program:azukiTier};
const reply=(status:number,body:unknown,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...API_HEADERS,'Cache-Control':'private, no-store',...extra}});
const fail=(status:number,error:string,extra:Record<string,string>={})=>reply(status,{error},extra);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();

/** One Multicall3 eth_call. Anything but one answer for each call is OwnershipUnavailable. */
async function many(chain:ChainAccess,calls:WordCall[],block:string){
  const {result,error}=await rpc(chain,'eth_call',[{to:MULTICALL3,data:aggregate3Data(calls)},block]);
  const out=error===undefined?aggregate3Results(result,calls.length):null;
  if(!out||out.some((r,i)=>!r.success&&!calls[i].allowFailure))throw new OwnershipUnavailable();
  return out;
}
const uint=(data:Hex)=>{if(!/^0x[0-9a-f]{64}$/i.test(data))throw new OwnershipUnavailable();return BigInt(data);};
/** Every token of the collection the holders have, and each of `single` that its named holder still has, all at one block.
 *  VAULTS_MAX and CLONES_MAX count holders that hold some and tokens really held, so what holds nothing takes no place. */
async function tokensHeld(chain:ChainAccess,nft:Collection,holders:string[],single:{holder:string;id:bigint}[]=[]):Promise<{complete:boolean;tokens:Map<number,string>}>{
  const tokens=new Map<number,string>();if(!holders.length&&!single.length)return {complete:true,tokens};
  const at=(data:string,allowFailure=false):WordCall=>({target:nft.contract,allowFailure,data});
  const first=await many(chain,[{target:MULTICALL3,allowFailure:false,data:CALL.blockNumber()},
    ...holders.map(h=>at(CALL.balanceOf(h))),
    ...single.map(s=>at(CALL.ownerOf(s.id),true))],'latest');
  const block='0x'+uint(first[0].returnData).toString(16),some=holders.map((holder,i)=>({holder,count:uint(first[1+i].returnData)})).filter(h=>h.count>0n),held=some.slice(0,VAULTS_MAX);
  let complete=held.length===some.length;
  single.forEach((s,i)=>{const r=first[1+holders.length+i];
    if(!r.success||r.returnData.length!==66||!same('0x'+r.returnData.slice(26),s.holder))return;
    if(tokens.size<CLONES_MAX)tokens.set(Number(s.id),s.holder);else complete=false;});
  if(nft.scan){for(const {id,holder} of await scanned(chain,nft,held,block)){if(tokens.size>=CLONES_MAX){complete=false;break;}tokens.set(id,holder);}return {complete,tokens};}
  const wanted:{holder:string;index:bigint}[]=[];
  for(const {holder,count} of held)for(let index=0n;index<count;index++){if(wanted.length+tokens.size>=CLONES_MAX){complete=false;break;}wanted.push({holder,index});}
  for(let i=0;i<wanted.length;i+=CLONES_PAGE){
    const page=wanted.slice(i,i+CLONES_PAGE);
    const out=await many(chain,page.map(w=>at(CALL.tokenOfOwnerByIndex(w.holder,w.index))),block);
    out.forEach((r,k)=>tokens.set(Number(uint(r.returnData)),page[k].holder));
  }
  return {complete,tokens};
}
/** The tokens of holders whose balances are known, found by asking every id's owner at the same block (server/held-scan.ts).
 *  Each holder must be found with exactly the balance the contract gives, so a page that failed quietly is never "none". */
async function scanned(chain:ChainAccess,nft:Collection,holders:{holder:string;count:bigint}[],block:string):Promise<{id:number;holder:string}[]>{
  if(!holders.length)return [];
  // The scan looks an owner up by halving the list, so it must be in order (all addresses here are lowercase, of one length).
  const held=[...holders].sort((a,b)=>a.holder<b.holder?-1:1);
  const pages:number[]=[];for(let id=nft.first;id<=nft.last;id+=HELD_SCAN_PAGE)pages.push(id);
  const found=(await Promise.all(pages.map(async from=>{
    const to=Math.min(from+HELD_SCAN_PAGE-1,nft.last),{result,error}=await rpc(chain,'eth_call',[{gas:HELD_SCAN_GAS,data:heldScanData(nft.contract,from,to,held.map(h=>h.holder as Hex))},block]);
    const rows=error===undefined?readHeldScan(result,from,to,held.length):null;if(!rows)throw new OwnershipUnavailable();
    return rows;
  }))).flat();
  const counts=held.map(()=>0n);for(const f of found)counts[f.holder]++;
  if(held.some((h,i)=>counts[i]!==h.count))throw new OwnershipUnavailable();
  return found.map(f=>({id:f.id,holder:held[f.holder].holder}));
}
/** The tokens that vaults lend this wallet: a vault that delegated to it (its whole wallet, the collection's contract, or
 *  that one token) and holds the token now. The registries list only delegations in force; a v2 delegation limited to named
 *  rights does not count. The same rules as the ships' (server/clone-pods.ts podsDelegated). */
async function tokensLent(chain:ChainAccess,nft:Collection,wallet:string,lists:Lists):Promise<{complete:boolean;unchecked:boolean;tokens:Map<number,string>}>{
  const vaults=new Set<string>(),single=new Map<string,{holder:string;id:bigint}>();
  // One registry without a usable answer (filled by a third party, say) does not hide the other's vaults (938cc3d8, finding 6).
  const {v2,v1}=await lists();
  const lends=(vault:string,type:number,contract:string,id:bigint)=>{
    const holder=vault.toLowerCase();if(holder===wallet)return;
    // DelegationType in both registries: 1 the whole wallet, 2 one contract, 3 one ERC-721 token.
    if(type===1||type===2&&same(contract,nft.contract))vaults.add(holder);
    else if(type===3&&same(contract,nft.contract)&&id>=BigInt(nft.first)&&id<=BigInt(nft.last))single.set(holder+id,{holder,id});
  };
  // In turn from the two registries: delegations sent in one must not push the other's vaults past the limits (cb007014,
  // finding 9). Every address listed is asked what it holds before a limit counts it, or 50 empty ones in each registry would
  // hide every later vault (4c844e6c, finding 3). DELEGATIONS_ANSWER_MAX bounds the two lists to fewer than 800 in all.
  const both=[v2??[],v1??[]] as Delegation[][];
  for(let i=0;i<Math.max(both[0].length,both[1].length);i++)for(const list of both){
    const d=list[i];if(d&&d.to===wallet&&d.full)lends(d.vault,d.type,d.contract,d.tokenId);}
  const held=await tokensHeld(chain,nft,[...vaults],[...single.values()]),unchecked=!v2||!v1;
  return {unchecked,complete:!unchecked&&held.complete,tokens:held.tokens};
}
/** The delegate.xyz lists of one wallet, read once for a request however many collections ask. */
type Lists=()=>ReturnType<typeof delegationsTo>;
/** The wallet's own tokens first. What vaults lend is read apart: anyone can send a wallet delegations, so a lookup that
 *  fails or is too long never stops the wallet's own claim; the answer is then marked not complete. Ids the programmes do
 *  not know are left out: migrations/0031 would refuse the whole claim for one of them. */
async function collectionFound(nft:Collection,wallet:string,chain:ChainAccess,lists:Lists):Promise<Found>{
  const [own,lent]=await Promise.all([tokensHeld(chain,nft,[wallet]),tokensLent(chain,nft,wallet,lists).catch(e=>{if(e instanceof OwnershipUnavailable)return null;throw e;})]);
  const tokens=new Map<number,string>();
  for(const [id,holder] of [...lent?.tokens??[],...own.tokens])if(id>=nft.first&&id<=nft.last)tokens.set(id,holder);
  return {complete:own.complete&&lent!==null&&lent.complete,unchecked:lent===null||lent.unchecked,tokens,waiting:[]};
}
/** The wallet's seats that count now. `prove` reads ownerOf again: the household's own proof may be 30 s old. */
async function imdFound(wallet:string,deps:GoldClaimsDeps,prove:boolean):Promise<Found>{
  const view=await deps.home(wallet,prove),ready=view.seats.filter(s=>s.counts).map(s=>s.tokenId),tokens=new Map<number,string>();
  const owners=prove&&ready.length?(await ownersOf(deps.chain,ready)).owners:null;
  for(const id of ready)if(!owners||owners.get(id)===wallet)tokens.set(Number(id),wallet);
  return {complete:!view.recheck,unchecked:view.recheck==='limited',tokens,waiting:view.seats.flatMap(s=>s.counts?[]:[{id:Number(s.tokenId),reason:s.reason??'not-seen'}])};
}
/** Looks for one programme's NFTs; a collection that several programmes share is read once for the request. */
function finder(wallet:string,deps:GoldClaimsDeps,prove=false):(program:GoldClaimProgram)=>Promise<Found>{
  let asked:ReturnType<Lists>|undefined;const lists:Lists=()=>asked??=delegationsTo(deps.chain,wallet),read=new Map<Collection,Promise<Found>>();
  return async program=>{
    if(program.id==='imd-agent')return imdFound(wallet,deps,prove);
    const nft=program.contract===AZUKI.contract?AZUKI:CLONEX;let all=read.get(nft);if(!all)read.set(nft,all=collectionFound(nft,wallet,deps.chain,lists));
    const found=await all;return {...found,tokens:new Map([...found.tokens].filter(([id])=>nft.program(id)===program.id))};
  };
}
/** What was found, split by the NFTs already used (read from the database now). */
async function viewOf(db:D1Database,program:GoldClaimProgram,found:Found):Promise<GoldClaimView>{
  const ids=[...found.tokens.keys(),...found.waiting.map(w=>w.id)];
  const rows=ids.length?(await db.prepare('SELECT token_id id FROM world_gold_claim_tokens WHERE contract=?1 AND token_id IN (SELECT value FROM json_each(?2))').bind(program.contract,JSON.stringify(ids)).all<{id:number}>()).results:[];
  const used=new Set(rows.map(r=>r.id)),order=(a:number,b:number)=>a-b;
  return {state:'ok',complete:found.complete,claimable:[...found.tokens.keys()].filter(id=>!used.has(id)).sort(order),used:[...used].sort(order),
    waiting:found.waiting.filter(w=>!used.has(w.id)).sort((a,b)=>a.id-b.id)};
}
/** SHA-256 of the full text of the ten rules of migrations/0031, in the order of their names, each followed by a line feed and
 *  without carriage returns (a Windows checkout adds them). tests/gold-claims.test.mjs works it out from the migration. */
export const CLAIM_RULES_SHA256='ad63b164f31b01549b7348de9e2c509f073b5b98748cc5375ef653cbfca3bdca';
/** Tables, rules and view of migrations/0031, and exactly the programmes of src/shared/goldClaims.ts (0031 and 0034). A
 *  database without them answers 503: nothing is read or credited. */
export async function goldClaimsReady(db:D1Database):Promise<boolean>{
  const names=['world_gold_claims_no_update','world_gold_claims_no_delete','world_gold_claim_tokens_no_update','world_gold_claim_tokens_no_delete','world_gold_claim_programs_no_update','world_gold_claim_programs_no_delete','world_gold_claim_programs_no_insert','world_gold_claim_token_authority','world_gold_claim_authority','world_gold_claim_apply'];
  const row=await db.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE (type='table' AND name IN ('world_gold_claims','world_gold_claim_tokens','world_gold_claim_programs'))
   OR (type='trigger' AND name IN (SELECT value FROM json_each(?1))) OR (type='view' AND name='world_gold_history' AND sql LIKE '%world_gold_claims%')`).bind(JSON.stringify(names)).first<{n:number}>();
  if(row?.n!==names.length+4)return false;
  // All ten rules word for word, the table each is on included: one made again with less in it, or an earlier form of the
  // migration, is not enough (cb007014, finding 3; 42b22f94, finding 2; 4c844e6c, finding 2).
  const rules=(await db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name IN (SELECT value FROM json_each(?1)) ORDER BY name").bind(JSON.stringify(names)).all<{sql:string}>()).results;
  if(await sha256(rules.map(r=>r.sql.replaceAll('\r','')+'\n').join(''))!==CLAIM_RULES_SHA256)return false;
  const same=await db.prepare(`SELECT (SELECT COUNT(*) FROM world_gold_claim_programs) held,(SELECT COUNT(*) FROM json_each(?1) j JOIN world_gold_claim_programs p ON p.program=json_extract(j.value,'$.id')
    AND p.contract=json_extract(j.value,'$.contract') AND p.gold=json_extract(j.value,'$.gold') AND p.first_token=json_extract(j.value,'$.firstToken') AND p.last_token=json_extract(j.value,'$.lastToken') AND p.max_tokens=json_extract(j.value,'$.maxTokens')) known`)
    .bind(JSON.stringify(GOLD_CLAIM_PROGRAMS)).first<{held:number;known:number}>();
  return same?.held===GOLD_CLAIM_PROGRAMS.length&&same.known===GOLD_CLAIM_PROGRAMS.length&&await worldGoldSchemaReady(db);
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
    if(deps.allow&&!await deps.allow('home',(write?'gold-claims-write:':'gold-claims:')+(deps.client??'unknown')))return fail(429,'RATE_LIMITED',{'Retry-After':'60'});
    const clock=economySessionClock(deps.now??Date.now),session:Session|string=await readEconomySession(request,db,clock);
    if(typeof session==='string')return fail(401,session==='none'?'AUTH_REQUIRED':session);
    if(session.walletType!=='EOA'||session.verificationMethod!=='ECDSA')return fail(403,'EOA_REQUIRED');
    const wallet=session.address.toLowerCase();
    const mayRead=async(budget:string)=>!deps.allow||await deps.allow('home',budget+':'+wallet)&&await deps.allow('code',budget);
    if(!write){
      if(!await goldClaimsReady(db))return fail(503,'SCHEMA_INCOMPLETE');
      const may=await mayRead(GOLD_CLAIMS_BUDGET),find=finder(wallet,deps);
      const views=await Promise.all(GOLD_CLAIM_PROGRAMS.map(async(p):Promise<GoldClaimView>=>{
        if(!may)return {state:'unavailable'};
        let found:Found;try{found=await find(p);}catch(e){if(e instanceof OwnershipUnavailable)return {state:'unavailable'};throw e;}
        return viewOf(db,p,found);
      }));
      return reply(200,{programs:Object.fromEntries(GOLD_CLAIM_PROGRAMS.map((p,i)=>[p.id,views[i]]))});
    }
    // The body is read only for a signed-in wallet (server/json-body.ts bounds it).
    const input=await readJsonBody(request),program=input&&Object.keys(input).length===1?goldClaimProgram(input.program):undefined;
    if(!program)return fail(400,'BAD_REQUEST');
    if(!await goldClaimsReady(db))return fail(503,'SCHEMA_INCOMPLETE');
    if(!await mayRead(GOLD_CLAIM_WRITE_BUDGET))return fail(503,'OWNERSHIP_UNAVAILABLE',{'Retry-After':'30'});
    let found:Found;try{found=await finder(wallet,deps,true)(program);}catch(e){if(e instanceof OwnershipUnavailable)return fail(503,'OWNERSHIP_UNAVAILABLE',{'Retry-After':'30'});throw e;}
    const claimed=await creditGoldClaim(db,{program,wallet,tokens:found.tokens,tokenHash:session.tokenHash,config,nowMs:clock()});
    // Nothing credited and something not checked: "try again", never "0 claimed" (cb007014, findings 6 and 8).
    if(!claimed.tokens&&found.unchecked)return fail(503,'OWNERSHIP_UNAVAILABLE',{'Retry-After':'30'});
    return reply(200,{program:program.id,claimed,view:await viewOf(db,program,found)});
  }catch(e){
    if(e instanceof LimiterMissing)return fail(503,'LIMITER_UNAVAILABLE');
    if(e instanceof Error&&e.message==='AUTH_REQUIRED')return fail(401,'AUTH_REQUIRED');
    if(e instanceof Error&&/^ECONOMY_(HALTED|CONFIG_REPLACED)$/.test(e.message))return fail(503,e.message);
    return fail(503,'CLAIMS_UNAVAILABLE');
  }
}
