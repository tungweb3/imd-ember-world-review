import type {D1Database} from './d1.ts';
import {API_HEADERS,LimiterMissing} from './world-api.ts';
import {allowedOrigin,readSession} from './auth.ts';
import {readJsonBody} from './json-body.ts';
import type {GoldDeliveryProvider} from './world-gold-delivery.ts';
import {HOUSE_LOOKS,HOUSE_LOOK_PRODUCTS,houseLookById,houseLookByProduct,type HouseLookId} from '../src/shared/houseLooks.ts';
// 付費房子外觀 (owner decisions 2026-12-20; src/shared/houseLooks.ts). A look is bought once with a World GOLD order the
// player signs in the GOLD panel, like every other paid service; nothing here debits or credits GOLD.
// - Ownership is not stored: it is the wallet's live paid order for the look's product (delivery not failed/refunded).
//   The one-time rule runs inside the shared debit batch (squeek-ownership.ts ONE_TIME list).
// - world_house_looks (migrations/0029) stores only which owned look a wallet shows; no row means the original house.
// - The house size is never read or written here: it comes from the wallet's agent count alone.
// Routes (worker/app.ts, only when WORLD_HOUSE_LOOKS is 'enabled'; selling also needs WORLD_HOUSE_LOOKS_SALES and a page
// build that can show the looks, see houseLookSales there):
//   GET /api/world/house-looks       public: the look each wallet shows, for drawing the town, in pages (?after=)
//   GET /api/world/house-looks/mine  signed-in wallet: what it owns, what it shows, whether the sale is open
//   PUT /api/world/house-looks/mine  signed-in wallet, same origin: {look:"s3"} or {look:null} for the original
export const HOUSE_LOOKS_PATH='/api/world/house-looks',HOUSE_LOOKS_MINE=HOUSE_LOOKS_PATH+'/mine';
/** Wallets in one page of the public list. The list has no upper bound: a reader follows `next` to the end. */
export const HOUSE_LOOKS_SHOWN_MAX=2000;
const PRODUCTS_JSON=JSON.stringify(HOUSE_LOOK_PRODUCTS);
/** A live paid order of `product` for `wallet`; the two names are SQL expressions. */
export const livePaidOrder=(wallet:string,product:string)=>`EXISTS(SELECT 1 FROM economy_orders o JOIN world_gold_links l ON l.order_id=o.id JOIN world_gold_products p ON p.id=l.product_id
 LEFT JOIN world_gold_jobs j ON j.order_id=o.id WHERE o.wallet=${wallet} AND l.kind='service' AND o.currency='GOLD' AND p.product=${product}
 AND o.status='paid' AND COALESCE(j.state,'queued') NOT IN ('failed','refunded'))`;
export type HouseLooksDeps={db?:D1Database;now?:()=>number;ready?:boolean;allow?:(scope:'api'|'home',key:string)=>Promise<boolean>;client?:string};
const reply=(status:number,body:unknown,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...API_HEADERS,'Cache-Control':'no-store',...extra}});
const fail=(status:number,error:string,extra:Record<string,string>={})=>reply(status,{error},extra);

export async function ownedHouseLooks(db:D1Database,wallet:string):Promise<HouseLookId[]>{
  const rows=(await db.prepare(`SELECT value product FROM json_each(?2) WHERE ${livePaidOrder('?1','value')}`).bind(wallet.toLowerCase(),PRODUCTS_JSON).all<{product:string}>()).results;
  return HOUSE_LOOKS.filter(l=>rows.some(r=>r.product===l.product)).map(l=>l.id);
}
/** The look a wallet shows, only while it still owns it. */
export async function shownHouseLook(db:D1Database,wallet:string):Promise<HouseLookId|null>{
  const row=await db.prepare(`SELECT s.product FROM world_house_looks s WHERE s.wallet=?1 AND ${livePaidOrder('s.wallet','s.product')}`).bind(wallet.toLowerCase()).first<{product:string}>();
  return houseLookByProduct(row?.product)?.id??null;
}
/** One page of the wallets' shown looks (still owned): the wallets after `after`, in wallet order. `next` is the value
 *  to pass as `after` for the following page, null on the last one. The order is the wallet, the table's key, which no
 *  write changes: a wallet that shows a look is in exactly one page however many wallets there are and whatever any
 *  other wallet writes while a reader goes through the pages (a time order would let those writes push it out). */
export async function shownHouseLooksPage(db:D1Database,after:string|null,limit=HOUSE_LOOKS_SHOWN_MAX):Promise<{looks:Record<string,HouseLookId>;next:string|null}>{
  const rows=(await db.prepare(`SELECT s.wallet,s.product FROM world_house_looks s WHERE s.wallet>?1 AND ${livePaidOrder('s.wallet','s.product')} ORDER BY s.wallet LIMIT ?2`).bind(after??'',limit+1).all<{wallet:string;product:string}>()).results;
  const page=rows.slice(0,limit),looks:Record<string,HouseLookId>={};for(const r of page){const l=houseLookByProduct(r.product);if(l)looks[r.wallet]=l.id;}
  return {looks,next:rows.length>limit?page[page.length-1].wallet:null};
}
/** Every wallet's shown look (still owned): all the pages. */
export async function shownHouseLooks(db:D1Database):Promise<Record<string,HouseLookId>>{
  const out:Record<string,HouseLookId>={};
  for(let after:string|null=null;;){const page=await shownHouseLooksPage(db,after);Object.assign(out,page.looks);if(!page.next)return out;after=page.next;}
}
/** Show an owned look, or the original (null). False when the wallet does not own the look. One statement, so a refund
 *  between the check and the write cannot leave an unowned look shown. */
export async function showHouseLook(db:D1Database,wallet:string,look:HouseLookId|null,now:number):Promise<boolean>{
  const w=wallet.toLowerCase();
  if(look===null){await db.prepare('DELETE FROM world_house_looks WHERE wallet=?1').bind(w).run();return true;}
  const product=houseLookById(look)!.product;
  const r=await db.prepare(`INSERT INTO world_house_looks(wallet,product,updated_ms) SELECT ?1,?2,?3 WHERE ${livePaidOrder('?1','?2')}
   ON CONFLICT(wallet) DO UPDATE SET product=excluded.product,updated_ms=excluded.updated_ms`).bind(w,product,now).run();
  return Number(r.meta?.changes??0)>0;
}
/** The sale is open when the delivery provider is registered and all five looks are published at the catalogue price
 *  with the shared service control on. */
export async function houseLooksOnSale(db:D1Database,ready:boolean):Promise<boolean>{
  if(!ready)return false;
  const r=await db.prepare(`SELECT (SELECT COUNT(*) FROM world_gold_products p JOIN json_each(?1) c ON json_extract(c.value,'$.product')=p.product
   WHERE p.enabled=1 AND p.kind='service' AND CAST(p.gold AS TEXT)=json_extract(c.value,'$.gold') AND p.version=(SELECT MAX(version) FROM world_gold_products WHERE product=p.product)) n,
   (SELECT enabled FROM world_gold_controls WHERE feature='service') service`).bind(JSON.stringify(HOUSE_LOOKS.map(l=>({product:l.product,gold:l.gold})))).first<{n:number;service:number|null}>();
  return Number(r?.n)===HOUSE_LOOKS.length&&r?.service===1;
}
/** Delivery calls nothing outside: a paid look cannot be "paid but undelivered". */
export function createHouseLookDelivery():GoldDeliveryProvider{
  return {id:'house-looks-v1',products:HOUSE_LOOK_PRODUCTS,async deliver(order){
    const look=houseLookByProduct(order.product);
    if(!look||order.idempotencyKey!==order.orderId||!/^0x[0-9a-f]{64}$/.test(order.orderId)||!/^0x[0-9a-f]{40}$/.test(order.wallet))throw Error('UNSUPPORTED_SERVICE');
    return {kind:'delivered',result:{status:'ok',explanation:`House look ${look.id} (${look.nameEn}). Ownership follows this paid order; it changes only how the house is drawn, never its size.`,value:true}};
  }};
}
export async function handleHouseLooks(request:Request,deps:HouseLooksDeps):Promise<Response|null>{
  const url=new URL(request.url),path=url.pathname;
  if(path!==HOUSE_LOOKS_PATH&&path!==HOUSE_LOOKS_MINE)return null;
  const mine=path===HOUSE_LOOKS_MINE,allowed=mine?['GET','PUT']:['GET'];
  if(!allowed.includes(request.method))return fail(405,'METHOD_NOT_ALLOWED',{Allow:allowed.join(', ')});
  const db=deps.db,clock=deps.now??Date.now,permit=async(scope:'api'|'home')=>!deps.allow||await deps.allow(scope,'house-looks:'+(deps.client??'unknown'));
  try{
    if(!db)return fail(503,'HOUSE_LOOKS_UNAVAILABLE');
    if(!mine){
      if(!await permit('api'))return fail(429,'RATE_LIMITED',{'Retry-After':'60'});
      const after=url.searchParams.get('after');if(after!==null&&!/^0x[0-9a-f]{40}$/.test(after))return fail(400,'BAD_REQUEST');
      return reply(200,await shownHouseLooksPage(db,after),{'Cache-Control':'public, max-age=60'});
    }
    if(request.method==='PUT'&&!allowedOrigin(request))return fail(403,'ORIGIN_NOT_ALLOWED');
    if(!await permit(request.method==='PUT'?'home':'api'))return fail(429,'RATE_LIMITED',{'Retry-After':'60'});
    const now=clock(),session=await readSession(request,db,now);
    if(typeof session==='string')return fail(401,session==='none'?'AUTH_REQUIRED':session);
    // The body is read only for a signed-in wallet. More than BODY_LIMIT bytes are refused: unread when the request
    // states its length, else after the chunk that passed the limit (server/json-body.ts).
    const input=request.method==='PUT'?await readJsonBody(request):null;
    if(request.method==='PUT'&&(!input||Object.keys(input).length!==1||!(input.look===null||houseLookById(input.look))))return fail(400,'BAD_REQUEST');
    if(request.method==='PUT'&&!await showHouseLook(db,session.address,input!.look as HouseLookId|null,now))return fail(403,'LOOK_NOT_OWNED');
    const [owned,using,onSale]=await Promise.all([ownedHouseLooks(db,session.address),shownHouseLook(db,session.address),houseLooksOnSale(db,deps.ready===true)]);
    return reply(200,{owned,using,onSale});
  }catch(e){return e instanceof LimiterMissing?fail(503,'LIMITER_UNAVAILABLE'):fail(503,'HOUSE_LOOKS_UNAVAILABLE');}
}
