/** The two holder-only CloneX ships (tools/clonex-lite). Owner decisions 2026-12-23:
 * - 01 SPACEPOD and 02 LOOTPOD are open to everyone. 03 EXOPOD and 04 LUXPOD need the matching RTFKT NFT, or a one-time
 *   GOLD unlock that is kept for good, no refund, like the house looks.
 * - Hull and cabin are checked separately: mixing both ships needs both. Holding a CloneX unlocks neither.
 * The World server is the only authority on holdings, unlocks and prices. */
export type ClonePodId='exo'|'lux';
export type ClonePod={id:ClonePodId;slot:2|3;tokenId:string;object:string;product:string;version:number;gold:string;name:string};
/** Ethereum mainnet, ERC-1155: #1 is "RTFKT Exo Pod", #2 is "RTFKT Lux Pod" (read on chain 2026-12-22). */
export const CLONE_POD_CONTRACT='0x895554bc4f48fe1c2bf5c198bfa3513da538f86b';
export const CLONE_PODS:readonly ClonePod[]=Object.freeze([
  Object.freeze({id:'exo',slot:2,tokenId:'1',object:'clonex/exopod.glb',product:'clonex-exopod-v1',version:1,gold:'600',name:'EXOPOD'} as const),
  Object.freeze({id:'lux',slot:3,tokenId:'2',object:'clonex/luxpod.glb',product:'clonex-luxpod-v1',version:1,gold:'6000',name:'LUXPOD'} as const)]);
export const CLONE_POD_PRODUCTS:readonly string[]=Object.freeze(CLONE_PODS.map(p=>p.product));
export const clonePodById=(id:unknown)=>typeof id==='string'?CLONE_PODS.find(p=>p.id===id)??null:null;
export const clonePodByProduct=(product:unknown)=>typeof product==='string'?CLONE_PODS.find(p=>p.product===product)??null:null;
