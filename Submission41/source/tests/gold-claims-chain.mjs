import assert from 'node:assert/strict';
import {decodeAbiParameters,decodeFunctionData,encodeAbiParameters,encodeFunctionResult,multicall3Abi} from 'viem';
import {MULTICALL3} from '../server/ownership.ts';
import {BY_DELEGATE,DELEGATE_V1,DELEGATE_V2,INCOMING} from '../server/clone-pods.ts';
import {HELD_SCAN_CODE,HELD_SCAN_GAS,HELD_SCAN_PAGE} from '../server/held-scan.ts';
import {GOLD_CLAIM_PROGRAMS,goldClaimProgram} from '../src/shared/goldClaims.ts';
// A fake Ethereum for the GOLD claims: who holds each CloneX, each Azuki and each IMD seat, and the delegate.xyz lists. It answers
// Multicall3, and the scan of Azuki that names no contract (server/held-scan.ts), from what the call itself asks.
export const SEATS=GOLD_CLAIM_PROGRAMS[0].contract,CLONEX=GOLD_CLAIM_PROGRAMS[1].contract,AZUKI=goldClaimProgram('azuki').contract;
export const HELD_SCAN_ARGS=[{type:'address'},{type:'uint256'},{type:'uint256'},{type:'address[]'}];
export const NONE='0x'+'0'.repeat(40),FULL='0x'+'0'.repeat(64),SOME_RIGHTS='0x'+'0'.repeat(63)+'1';
export const v2=(to,from,patch={})=>({type_:1,to,from,rights:FULL,contract_:NONE,tokenId:0n,amount:0n,...patch});
export const v1=(delegate,vault,patch={})=>({type_:1,vault,delegate,contract_:NONE,tokenId:0n,...patch});
const ABI=[{type:'function',name:'balanceOf',stateMutability:'view',inputs:[{name:'o',type:'address'}],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'tokenOfOwnerByIndex',stateMutability:'view',inputs:[{name:'o',type:'address'},{name:'i',type:'uint256'}],outputs:[{name:'',type:'uint256'}]},
 {type:'function',name:'ownerOf',stateMutability:'view',inputs:[{name:'id',type:'uint256'}],outputs:[{name:'',type:'address'}]}];
/** `clones`, `azukis` and `seats`: token id → lowercase owner. `scan` breaks the scan of Azuki; `scans` lists its pages. `mode` / `registry` break the token calls / the delegate lookups.
 *  `before(kind)` runs before a call is answered ('tokens' or 'registry'). `asked` lists every call's targets and block. */
export function claimsChain({clones={},azukis={},seats={}}={}){
 const c={key:'k',clones,azukis,seats,scan:'ok',scans:[],v2:{},v1:{},mode:'ok',registry:'ok',before:null,asked:[],block:26_700_000n};
 const listed=(o,book=c.clones)=>Object.entries(book).filter(([,h])=>h===o).map(([id])=>BigInt(id)).sort((a,b)=>a<b?-1:1);
 const word=v=>encodeAbiParameters([{type:'uint256'}],[v]);
 const scan=async(data,block)=>{
  assert.ok(data.startsWith(HELD_SCAN_CODE));const [contract,first,last,holders]=decodeAbiParameters(HELD_SCAN_ARGS,'0x'+data.slice(HELD_SCAN_CODE.length));
  assert.equal(contract.toLowerCase(),AZUKI);assert.notEqual(block,'latest','a scan reads the block the balances were read at');assert.ok(last-first<BigInt(HELD_SCAN_PAGE));assert.ok(holders.every((h,i)=>!i||h.toLowerCase()>holders[i-1].toLowerCase()),'the scan needs its holders in order');
  const page=c.scans.push({first:Number(first),last:Number(last),block,holders:holders.map(h=>h.toLowerCase())});await c.before?.('scan',block);
  if(c.scan==='http')return new Response('no',{status:500});if(c.scan==='error')return Response.json({jsonrpc:'2.0',id:1,error:{code:3}});if(c.scan==='empty')return Response.json({jsonrpc:'2.0',id:1,result:'0x'});
  const words=Object.entries(c.azukis).map(([id,o])=>[Number(id),holders.findIndex(h=>h.toLowerCase()===o)]).filter(([id,i])=>i>=0&&id>=first&&id<=last).sort((a,b)=>a[0]-b[0]).map(([id,i])=>(BigInt(i)<<32n|BigInt(id)).toString(16).padStart(64,'0'));
  if(c.scan==='short')words.pop();if(c.scan==='twice'&&words.length)words.push(words[0]);if(c.scan==='stranger')words.push((BigInt(holders.length)<<32n|last).toString(16).padStart(64,'0'));
  return Response.json({jsonrpc:'2.0',id:1,result:'0x'+words.join('')+(c.scan==='odd'?'ab':'')});
 };
 c.fetch=async(url,init)=>{
  const {method,params:[{to,data,gas},block]}=JSON.parse(init.body);assert.equal(method,'eth_call');if(to===undefined){assert.equal(gas,HELD_SCAN_GAS);return scan(data,block);}assert.equal(to,MULTICALL3);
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
   const book={[CLONEX]:c.clones,[AZUKI]:c.azukis,[SEATS]:c.seats}[target.toLowerCase()];assert.ok(book,'only the three contracts are read');
   const {functionName,args}=decodeFunctionData({abi:ABI,data:callData});
   if(functionName==='ownerOf'){const o=book[String(args[0])];return o?{success:true,returnData:encodeAbiParameters([{type:'address'}],[o])}:{success:false,returnData:'0x'};}
   assert.notEqual(target.toLowerCase(),SEATS,'the seat contract has no list by owner');
   const held=listed(args[0].toLowerCase(),book);
   if(functionName==='balanceOf')return {success:true,returnData:word(BigInt(held.length))};
   assert.equal(target.toLowerCase(),CLONEX,'Azuki is never listed one by one: too much gas');assert.notEqual(block,'latest','a list is read at the block its length was read at');
   const id=held[Number(args[1])];return id===undefined?{success:false,returnData:'0x'}:{success:true,returnData:word(id)};
  });
  if(mode==='short')out=out.slice(0,-1);
  if(mode==='garbled')out=out.map((r,i)=>i||calls[i].target.toLowerCase()===DELEGATE_V1?{success:true,returnData:'0x1234'}:r);
  // One call inside failed, with an answer that would still read as a number or a list.
  if(mode==='refused')out=out.map((r,i)=>i===out.length-1?{success:false,returnData:r.returnData}:r);
  const result=encodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',result:out});
  return Response.json({jsonrpc:'2.0',id:1,result:mode==='long'?result+'0'.repeat(300_000):result});
 };
 return c;
}
