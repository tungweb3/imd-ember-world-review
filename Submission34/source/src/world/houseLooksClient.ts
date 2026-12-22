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
export async function fetchShownLooks(fetcher:typeof fetch=fetch):Promise<Map<string,HouseLookId>>{
  try{const r=await fetcher(PATH,{headers:{accept:'application/json'}});return r.ok?parseShownLooks(await r.json()):new Map();}catch{return new Map();}
}
export async function fetchMyLooks(fetcher:typeof fetch=fetch):Promise<MyLooks|null>{
  try{const r=await fetcher(MINE,{credentials:'same-origin',headers:{accept:'application/json'}});return r.ok?parseMyLooks(await r.json()):null;}catch{return null;}
}
/** Show an owned look (null: the original). Null when it was refused or could not be reached. */
export async function showMyLook(look:HouseLookId|null,fetcher:typeof fetch=fetch):Promise<MyLooks|null>{
  try{const r=await fetcher(MINE,{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify({look})});return r.ok?parseMyLooks(await r.json()):null;}catch{return null;}
}
