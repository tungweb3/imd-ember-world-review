/** 付費房子外觀 (paid house looks), sold for World GOLD. Owner decisions 2026-12-20:
 * - The house size (stage 1–5) comes only from how many IMD agents the wallet holds; GOLD never buys size.
 * - A wallet that spends no GOLD keeps the original house (the village's own style).
 * - Five looks, each bought once and kept for good, all five stages included; no refund.
 * - One material per look, chosen by the owner: S1 stone, S2 wood, S3–S5 gold trim.
 * A look changes only what is drawn. The World server is the only price authority. */
import {HOUSE_SIZES,type HouseSize} from '../world/houseSize.ts';
export type HouseLookId='s1'|'s2'|'s3'|'s4'|'s5';
export type HouseLook={id:HouseLookId;product:string;version:number;gold:string;nameZh:string;nameEn:string;noteZh:string;noteEn:string};
export const HOUSE_LOOK_VERSION=1;
/** Owner decision 2026-12-20: 6,000 GOLD for each look. */
export const HOUSE_LOOK_GOLD='6000';
const look=(id:HouseLookId,nameZh:string,nameEn:string,noteZh:string,noteEn:string):HouseLook=>Object.freeze({id,product:`house-look-${id}-v1`,version:HOUSE_LOOK_VERSION,gold:HOUSE_LOOK_GOLD,nameZh,nameEn,noteZh,noteEn});
export const HOUSE_LOOKS:readonly HouseLook[]=Object.freeze([
  look('s1','彎帽小屋','Crooked-hat cottage','彎帽橘瓦、石牆、歪煙囪','Curled orange roof, stone walls, a leaning chimney'),
  look('s2','書房','Book house','攤開的書頁屋頂、綠書脊','An open-book roof and green spines'),
  look('s3','工坊','Workshop','鍋爐、齒輪大門、金邊','A boiler, a gear door and gold trim'),
  look('s4','花園','Garden house','粉紅花瓣、玻璃頂、金邊','Pink petals, a glass dome and gold trim'),
  look('s5','星象','Observatory house','望遠鏡圓頂、星窗、金邊','A telescope dome, star windows and gold trim')]);
export const HOUSE_LOOK_PRODUCTS:readonly string[]=Object.freeze(HOUSE_LOOKS.map(l=>l.product));
export const houseLookById=(id:unknown)=>typeof id==='string'?HOUSE_LOOKS.find(l=>l.id===id)??null:null;
export const houseLookByProduct=(product:unknown)=>typeof product==='string'?HOUSE_LOOKS.find(l=>l.product===product)??null:null;
/** The agent counts of the five stages, in order (houseSize.ts is the rule; this is its wording). */
export const HOUSE_STAGES:readonly {size:HouseSize;stage:number;agentsZh:string;agentsEn:string}[]=Object.freeze([
  {size:'s',stage:1,agentsZh:'1 位',agentsEn:'1'},{size:'ms',stage:2,agentsZh:'2–3 位',agentsEn:'2–3'},{size:'m',stage:3,agentsZh:'4–6 位',agentsEn:'4–6'},
  {size:'l',stage:4,agentsZh:'7–9 位',agentsEn:'7–9'},{size:'xl',stage:5,agentsZh:'10 位以上',agentsEn:'10+'}]);
export const stageOf=(size:HouseSize)=>HOUSE_SIZES.indexOf(size)+1;
/** The shipped model and thumbnail of a look at a size (public/, relative). */
export const houseLookModel=(id:HouseLookId,size:HouseSize)=>`models/paidhouses/house_${id}_${size}.glb`;
export const houseLookThumb=(id:HouseLookId,size:HouseSize)=>`houselooks/${id}_${size}.webp`;
