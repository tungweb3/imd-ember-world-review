// Multicall3 aggregate3 put together and read as hex text, for the GOLD claims (server/gold-claims.ts). A holder's list can
// need 2,400 calls in one request, and viem's general encoder and decoder alone took more than the Worker's CPU for a
// request then (Swarm 42b22f94, finding 1). Every argument here is one word, so nothing needs a general encoder.
// tests/multicall-words.test.mjs compares both directions with viem, byte for byte.
type Hex=`0x${string}`;
/** One call: `data` is the call data as hex without 0x. */
export type WordCall={target:string;allowFailure:boolean;data:string};
/** A whole number, not negative, as one word. */
export const num=(n:number|bigint)=>n.toString(16).padStart(64,'0');
const ZERO=num(0),ONE=num(1),THREE_WORDS=num(96);
/** A 20-byte address (0x and 40 hex digits) as one word. */
export const address=(a:string)=>a.slice(2).toLowerCase().padStart(64,'0');
export const CALL={
  blockNumber:()=>'42cbb15c',
  balanceOf:(owner:string)=>'70a08231'+address(owner),
  ownerOf:(id:bigint)=>'6352211e'+num(id),
  tokenOfOwnerByIndex:(owner:string,index:bigint)=>'2f745c59'+address(owner)+num(index),
};
/** aggregate3((address target,bool allowFailure,bytes callData)[]). The pieces are joined once: a text made of many small
 *  sums is only put together when it is sent, which cost more than all the rest. */
export function aggregate3Data(calls:readonly WordCall[]):Hex{
  const places:string[]=[],tuples:string[]=[],heads=new Map<string,string>();let at=calls.length*32;
  for(const c of calls){
    const bytes=c.data.length/2,padded=Math.ceil(bytes/32)*32,kind=c.target+c.allowFailure+bytes;
    // Everything before the call data is the same for calls of one kind to one contract.
    let head=heads.get(kind);if(head===undefined)heads.set(kind,head=[address(c.target),c.allowFailure?ONE:ZERO,THREE_WORDS,num(bytes)].join(''));
    places.push(num(at));at+=128+padded;
    tuples.push(head,c.data,'0'.repeat(padded*2-c.data.length));
  }
  return ['0x82ad56cb',num(32),num(calls.length),...places,...tuples].join('') as Hex;
}
/** The (bool success,bytes returnData)[] of an answer; null when it is not exactly `count` whole results. */
export function aggregate3Results(result:unknown,count:number):{success:boolean;returnData:Hex}[]|null{
  if(typeof result!=='string'||!result.startsWith('0x')||result.length%2||/[^0-9a-f]/i.test(result.slice(2)))return null;
  const size=result.length/2-1;
  // A number at a byte offset. NaN when it is outside the answer or absurdly large, so every comparison below fails.
  const read=(at:number)=>{if(!(at+32<=size))return Number.NaN;const v=Number('0x'+result.slice(2+at*2,66+at*2));return v<2**48?v:Number.NaN;};
  if(read(0)!==32||read(32)!==count)return null;
  const out:{success:boolean;returnData:Hex}[]=[];
  for(let i=0;i<count;i++){
    const tuple=64+read(64+i*32),success=read(tuple),bytes=tuple+read(tuple+32),length=read(bytes),end=bytes+32+length;
    if(!((success===0||success===1)&&end<=size))return null;
    out.push({success:success===1,returnData:`0x${result.slice(66+bytes*2,2+end*2)}`});
  }
  return out;
}
