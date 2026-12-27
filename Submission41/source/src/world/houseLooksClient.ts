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
/** A page after the first that cannot be read is asked again after each of these waits, then the read is given up. */
export const SHOWN_PAGE_RETRY_MS:readonly number[]=Object.freeze([400,1200]);
/** Every wallet's shown look: all the pages, or null. The read is all or nothing (Swarm 6980dc85 finding 2): a list
 *  cut short would draw the wallets of the missing pages with the original house, so when a page cannot be read, the
 *  cursor cannot be followed or the page limit is reached, the answer is null and the caller keeps what it had. Only
 *  closed routes (404 on the first page) mean that nobody shows a look. Never throws.
 *  `fresh` is for the read that follows the player's own change (Swarm e9fa8dda finding 1): the server lets a browser
 *  keep each page for 60 s, and a write to /mine does not drop that copy, so a plain read would hand back the list from
 *  before the change. cache:'reload' goes to the network for every page and replaces the kept copy too. */
export async function fetchShownLooks(fetcher:typeof fetch=fetch,wait:(ms:number)=>Promise<void>=ms=>new Promise(done=>setTimeout(done,ms)),fresh=false):Promise<Map<string,HouseLookId>|null>{
  const out=new Map<string,HouseLookId>();
  // One page: its status, and its body when that is a list (an object whose `looks` is an object).
  const read=async(after:string|null):Promise<{status:number;list?:{looks:object;next?:unknown}}>=>{
    try{
      const r=await fetcher(after?PATH+'?after='+after:PATH,{headers:{accept:'application/json'},cache:fresh?'reload':'default'});if(!r.ok)return {status:r.status};
      const body=await r.json() as {looks?:unknown;next?:unknown}|null,looks=body?.looks;
      return looks&&typeof looks==='object'&&!Array.isArray(looks)?{status:r.status,list:{looks,next:body.next}}:{status:r.status};
    }catch{return {status:0};}
  };
  let after:string|null=null;
  for(let page=0;page<SHOWN_PAGES_MAX;page++){
    let got=await read(after);
    if(after===null&&got.status===404)return out;
    for(let i=0;!got.list&&after!==null&&i<SHOWN_PAGE_RETRY_MS.length;i++){await wait(SHOWN_PAGE_RETRY_MS[i]);got=await read(after);}
    if(!got.list)return null;
    for(const [wallet,look] of parseShownLooks(got.list))out.set(wallet,look);
    const next=got.list.next;
    // A list ends at a next of null. A first page without the field is a whole list too (a server from before paging);
    // a page reached through a cursor always has it, so one without is an answer that cannot be followed (Swarm
    // e9fa8dda finding 3).
    if(next===null||(next===undefined&&after===null))return out;
    // The cursor only moves forward. Any other answer cannot be followed, and what was read is not the whole list.
    if(typeof next!=='string'||!/^0x[0-9a-f]{40}$/.test(next)||(after!==null&&next<=after))return null;
    after=next;
  }
  return null;
}
/** The town's reads of the list, in the order they were started (Swarm e9fa8dda finding 2). A read is applied only when
 *  it is whole and no later read has been started since: a slow read that began before the player's own change can
 *  then never replace the newer list. The function returned starts one read; `fresh` as in fetchShownLooks. */
export function shownLooksReader(apply:(looks:Map<string,HouseLookId>)=>void,read:(fresh:boolean)=>Promise<Map<string,HouseLookId>|null>=fresh=>fetchShownLooks(undefined,undefined,fresh)):(fresh?:boolean)=>Promise<void>{
  let started=0;
  return (fresh=false)=>{const mine=++started;return read(fresh).then(looks=>{if(looks&&mine===started)apply(looks);});};
}
export async function fetchMyLooks(fetcher:typeof fetch=fetch):Promise<MyLooks|null>{
  try{const r=await fetcher(MINE,{credentials:'same-origin',headers:{accept:'application/json'}});return r.ok?parseMyLooks(await r.json()):null;}catch{return null;}
}
/** Show an owned look (null: the original). Null when it was refused or could not be reached. */
export async function showMyLook(look:HouseLookId|null,fetcher:typeof fetch=fetch):Promise<MyLooks|null>{
  try{const r=await fetcher(MINE,{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify({look})});return r.ok?parseMyLooks(await r.json()):null;}catch{return null;}
}
