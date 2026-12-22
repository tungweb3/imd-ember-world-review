import {houseLookById,type HouseLookId} from '../shared/houseLooks.ts';
// The paid house looks' API (server/house-looks.ts). Reads never throw: when the routes are closed (404) or the
// network fails, the town simply shows every original house and the panel says the sale is not open.
export type ShownLooks=ReadonlyMap<string,HouseLookId>;
export type MyLooks={owned:HouseLookId[];using:HouseLookId|null;onSale:boolean};
const PATH='/api/world/house-looks',MINE=PATH+'/mine';
const ids=(v:unknown):HouseLookId[]=>Array.isArray(v)?v.flatMap(x=>houseLookById(x)?[houseLookById(x)!.id]:[]):[];
export function parseShownLooks(body:unknown):Map<string,HouseLookId>{
  const out=new Map<string,HouseLookId>(),looks=(body as {looks?:unknown}|null)?.looks;
  if(looks&&typeof looks==='object'&&!Array.isArray(looks))for(const [wallet,id] of Object.entries(looks)){const l=houseLookById(id);if(l&&/^0x[0-9a-f]{40}$/.test(wallet))out.set(wallet,l.id);}
  return out;
}
export function parseMyLooks(body:unknown):MyLooks|null{
  const b=body as {owned?:unknown;using?:unknown;onSale?:unknown}|null;if(!b||typeof b!=='object'||!Array.isArray(b.owned))return null;
  const owned=ids(b.owned),using=houseLookById(b.using)?.id??null;
  return {owned,using:using&&owned.includes(using)?using:null,onSale:b.onSale===true};
}
/** The list comes in pages (server/house-looks.ts shownHouseLooksPage); this many are followed at most. */
export const SHOWN_PAGES_MAX=200;
/** Every wallet's shown look: all the pages. A page that fails ends the read with what the earlier pages gave. */
export async function fetchShownLooks(fetcher:typeof fetch=fetch):Promise<Map<string,HouseLookId>>{
  const out=new Map<string,HouseLookId>();
  try{
    for(let after:string|null=null,page=0;page<SHOWN_PAGES_MAX;page++){
      const r=await fetcher(after?PATH+'?after='+after:PATH,{headers:{accept:'application/json'}});if(!r.ok)break;
      const body:unknown=await r.json(),next=(body as {next?:unknown}|null)?.next;
      for(const [wallet,look] of parseShownLooks(body))out.set(wallet,look);
      // The cursor only moves forward: anything else from the server ends the read instead of looping.
      if(typeof next!=='string'||!/^0x[0-9a-f]{40}$/.test(next)||(after!==null&&next<=after))break;
      after=next;
    }
  }catch{/* reads never throw: the town shows what was read */}
  return out;
}
export async function fetchMyLooks(fetcher:typeof fetch=fetch):Promise<MyLooks|null>{
  try{const r=await fetcher(MINE,{credentials:'same-origin',headers:{accept:'application/json'}});return r.ok?parseMyLooks(await r.json()):null;}catch{return null;}
}
/** Show an owned look (null: the original). Null when it was refused or could not be reached. */
export async function showMyLook(look:HouseLookId|null,fetcher:typeof fetch=fetch):Promise<MyLooks|null>{
  try{const r=await fetcher(MINE,{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify({look})});return r.ok?parseMyLooks(await r.json()):null;}catch{return null;}
}
