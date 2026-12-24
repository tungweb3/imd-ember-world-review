import type {AuthState} from './auth.ts';
import {GOLD_CLAIM_PROGRAMS,type GoldClaimProgramId,type GoldClaimView,type GoldClaimWait} from '../shared/goldClaims.ts';
// GOLD for NFT holders: the page's side of /api/world/gold-claims (server/gold-claims.ts). Nothing here throws, and
// nothing here decides what can be claimed: the page shows the server's answer and names only a programme.
const PATH='/api/world/gold-claims',WAITS:readonly GoldClaimWait[]=['not-agent','offline-24h','not-seen'];
export type GoldClaimViews=Record<GoldClaimProgramId,GoldClaimView>;
/** 'closed': the feature is not open (404), so the page shows nothing. */
export type GoldClaimsRead={kind:'ok';views:GoldClaimViews}|{kind:'closed'}|{kind:'failed';code:string};
export type GoldClaimResult={kind:'ok';program:GoldClaimProgramId;tokens:number;gold:number;view:GoldClaimView}|{kind:'failed';code:string};
/** The wallet that can claim: the session's, while it lasts and while the connected wallet (if any) is the same one. Not
 *  auth.ts ownerAddress, which needs an active seat: most CloneX holders have none. */
export const claimWallet=({session,account}:Pick<AuthState,'session'|'account'>,now:number):string|null=>session&&session.expiresAt>now&&(!account||account===session.address)?session.address:null;
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&(v as number)>=0;
const ids=(v:unknown):number[]|null=>Array.isArray(v)&&v.every(count)?v as number[]:null;
export function parseClaimView(v:unknown):GoldClaimView|null{
  const b=v as {state?:unknown;complete?:unknown;claimable?:unknown;used?:unknown;waiting?:unknown}|null;
  if(b?.state==='unavailable')return {state:'unavailable'};
  const claimable=ids(b?.claimable),used=ids(b?.used);
  if(b?.state!=='ok'||typeof b.complete!=='boolean'||!claimable||!used||!Array.isArray(b.waiting))return null;
  const waiting=b.waiting.flatMap(w=>count(w?.id)&&WAITS.includes(w?.reason)?[{id:w.id as number,reason:w.reason as GoldClaimWait}]:[]);
  return waiting.length===b.waiting.length?{state:'ok',complete:b.complete,claimable,used,waiting}:null;
}
const codeOf=async(r:Response)=>{try{const b=await r.json() as {error?:unknown}|null;return typeof b?.error==='string'?b.error:'UNKNOWN';}catch{return 'UNKNOWN';}};
export async function fetchGoldClaims(fetcher:typeof fetch=fetch):Promise<GoldClaimsRead>{
  try{
    const r=await fetcher(PATH,{credentials:'same-origin',cache:'no-store',headers:{accept:'application/json'}});
    if(r.status===404)return {kind:'closed'};
    if(!r.ok)return {kind:'failed',code:await codeOf(r)};
    const body=await r.json() as {programs?:Record<string,unknown>}|null,views={} as GoldClaimViews;
    for(const p of GOLD_CLAIM_PROGRAMS){const v=parseClaimView(body?.programs?.[p.id]);if(!v)return {kind:'failed',code:'UNKNOWN'};views[p.id]=v;}
    return {kind:'ok',views};
  }catch{return {kind:'failed',code:'NO_ANSWER'};}
}
/** One press of Claim. 'NO_ANSWER' may still have been credited: pressing again cannot credit an NFT twice. */
export async function claimGold(program:GoldClaimProgramId,fetcher:typeof fetch=fetch):Promise<GoldClaimResult>{
  try{
    const r=await fetcher(PATH,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify({program})});
    if(!r.ok)return {kind:'failed',code:await codeOf(r)};
    const b=await r.json() as {program?:unknown;claimed?:{tokens?:unknown;gold?:unknown};view?:unknown}|null,view=parseClaimView(b?.view);
    if(b?.program!==program||!view||!count(b.claimed?.tokens)||!count(b.claimed?.gold))return {kind:'failed',code:'NO_ANSWER'};
    return {kind:'ok',program,tokens:b.claimed.tokens,gold:b.claimed.gold,view};
  }catch{return {kind:'failed',code:'NO_ANSWER'};}
}
