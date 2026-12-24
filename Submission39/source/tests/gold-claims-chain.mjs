import assert from 'node:assert/strict';
import {decodeFunctionData,encodeAbiParameters,encodeFunctionResult,multicall3Abi} from 'viem';
import {MULTICALL3} from '../server/ownership.ts';
import {BY_DELEGATE,DELEGATE_V1,DELEGATE_V2,INCOMING} from '../server/clone-pods.ts';
import {GOLD_CLAIM_PROGRAMS} from '../src/shared/goldClaims.ts';
// A fake Ethereum for the GOLD claims: who holds each CloneX and each IMD seat, and the delegate.xyz lists. It answers
// Multicall3 only (the one contract server/gold-claims.ts calls), from what the call itself asks.
export const SEATS=GOLD_CLAIM_PROGRAMS[0].contract,CLONEX=GOLD_CLAIM_PROGRAMS[1].contract;
export const NONE='0x'+'0'.repeat(40),FULL='0x'+'0'.repeat(64),SOME_RIGHTS='0x'+'0'.repeat(63)+'1';
export const v2=(to,from,patch={})=>({type_:1,to,from,rights:FULL,contract_:NONE,tokenId:0n,amount:0n,...patch});
export const v1=(delegate,vault,patch={})=>({type_:1,vault,delegate,contract_:NONE,tokenId:0n,...patch});
const ABI=[{type:'function',name:'balanceOf',stateMutability:'view',inputs:[{name:'o',type:'address'}],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'tokenOfOwnerByIndex',stateMutability:'view',inputs:[{name:'o',type:'address'},{name:'i',type:'uint256'}],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'ownerOf',stateMutability:'view',inputs:[{name:'id',type:'uint256'}],outputs:[{name:'',type:'address'}]}];
/** `clones` and `seats`: token id → lowercase owner. `mode` / `registry` break the token calls / the delegate lookups.
 *  `before(kind)` runs before a call is answered ('tokens' or 'registry'). `asked` lists every call's targets and block. */
export function claimsChain({clones={},seats={}}={}){
 const c={key:'k',clones,seats,v2:{},v1:{},mode:'ok',registry:'ok',before:null,asked:[],block:26_700_000n};
 const listed=o=>Object.entries(c.clones).filter(([,h])=>h===o).map(([id])=>BigInt(id)).sort((a,b)=>a<b?-1:1);
 const word=v=>encodeAbiParameters([{type:'uint256'}],[v]);
 c.fetch=async(url,init)=>{
  const {method,params:[{to,data},block]}=JSON.parse(init.body);assert.equal(method,'eth_call');assert.equal(to,MULTICALL3);
  const [calls]=decodeFunctionData({abi:multicall3Abi,data}).args,registry=[DELEGATE_V2,DELEGATE_V1].includes(calls[0].target.toLowerCase());
  c.asked.push({registry,block,targets:calls.map(x=>x.target.toLowerCase())});await c.before?.(registry?'registry':'tokens',block);
  const mode=registry?c.registry:c.mode;
  if(mode==='http')return new Response('no',{status:500});
  if(mode==='error')return Response.json({jsonrpc:'2.0',id:1,error:{code:3}});
  if(mode==='empty')return Response.json({jsonrpc:'2.0',id:1,result:'0x'});
  let out=calls.map(({target,callData})=>{
   if(target===MULTICALL3)return {success:true,returnData:word(c.block)};
   if(registry){
    const two=target.toLowerCase()===DELEGATE_V2;if(!two)assert.equal(target.toLowerCase(),DELEGATE_V1);
    const abi=two?INCOMING:BY_DELEGATE,{functionName,args}=decodeFunctionData({abi,data:callData});
    return {success:true,returnData:encodeFunctionResult({abi,functionName,result:(two?c.v2:c.v1)[args[0].toLowerCase()]??[]})};
   }
   const book={[CLONEX]:c.clones,[SEATS]:c.seats}[target.toLowerCase()];assert.ok(book,'only the two contracts are read');
   const {functionName,args}=decodeFunctionData({abi:ABI,data:callData});
   if(functionName==='ownerOf'){const o=book[String(args[0])];return o?{success:true,returnData:encodeAbiParameters([{type:'address'}],[o])}:{success:false,returnData:'0x'};}
   assert.equal(target.toLowerCase(),CLONEX,'the seat contract has no list by owner');
   const held=listed(args[0].toLowerCase());
   if(functionName==='balanceOf')return {success:true,returnData:word(BigInt(held.length))};
   assert.notEqual(block,'latest','a list is read at the block its length was read at');
   const id=held[Number(args[1])];return id===undefined?{success:false,returnData:'0x'}:{success:true,returnData:word(id)};
  });
  if(mode==='short')out=out.slice(0,-1);
  if(mode==='garbled')out=out.map((r,i)=>i?{success:true,returnData:'0x1234'}:r);
  // One call inside failed, with an answer that would still read as a number or a list.
  if(mode==='refused')out=out.map((r,i)=>i===out.length-1?{success:false,returnData:r.returnData}:r);
  const result=encodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',result:out});
  return Response.json({jsonrpc:'2.0',id:1,result:mode==='long'?result+'0'.repeat(300_000):result});
 };
 return c;
}
