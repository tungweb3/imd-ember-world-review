import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeFunctionData,decodeFunctionResult,encodeFunctionData,encodeFunctionResult,multicall3Abi} from 'viem';
import {CALL,aggregate3Data,aggregate3Results} from '../server/multicall-words.ts';
import {MULTICALL3} from '../server/ownership.ts';
const A='0x'+'0a'.repeat(20),B='0xED5AF388653567Af2F388E6224dC7C4b3241C544',view=(name,inputs,output)=>({type:'function',name,stateMutability:'view',inputs:inputs.map(type=>({name:'',type})),outputs:[{name:'',type:output}]});
const ABI=[view('getBlockNumber',[],'uint256'),view('balanceOf',['address'],'uint256'),view('ownerOf',['uint256'],'address'),view('tokenOfOwnerByIndex',['address','uint256'],'uint256')];
const data=(functionName,args)=>encodeFunctionData({abi:ABI,functionName,args}).slice(2);
/** Repeatable numbers below n. */
const random=seed=>n=>{seed=(seed*1103515245+12345)%2147483648;return Math.floor(seed/2147483648*n);};
test('each call is the one viem writes',()=>{
 assert.equal(CALL.blockNumber(),data('getBlockNumber',[]));
 for(const who of [A,B])for(const n of [0n,1n,255n,19764n,2n**256n-1n]){assert.equal(CALL.balanceOf(who),data('balanceOf',[who]));assert.equal(CALL.ownerOf(n),data('ownerOf',[n]));assert.equal(CALL.tokenOfOwnerByIndex(who,n),data('tokenOfOwnerByIndex',[who,n]));}
});
test('a batch is the one viem writes, whatever calls are in it',()=>{
 const r=random(7),make=()=>[()=>CALL.blockNumber(),()=>CALL.balanceOf(B),()=>CALL.ownerOf(BigInt(r(1e6))),()=>CALL.tokenOfOwnerByIndex(A,BigInt(r(1e6))),()=>'ab'.repeat(r(100))][r(5)]();
 for(const n of [0,1,2,33,300]){const calls=Array.from({length:n},()=>({target:[MULTICALL3,A,B][r(3)],allowFailure:r(2)===1,data:make()}));
  const want=encodeFunctionData({abi:multicall3Abi,functionName:'aggregate3',args:[calls.map(c=>({target:c.target,allowFailure:c.allowFailure,callData:'0x'+c.data}))]});
  assert.equal(aggregate3Data(calls),want,n+' calls');assert.equal(decodeFunctionData({abi:multicall3Abi,data:want}).args[0].length,n);}
});
const pack=rows=>encodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',result:rows});
test('an answer is read as viem reads it',()=>{
 const r=random(11);for(const n of [0,1,2,33,300]){
  const rows=Array.from({length:n},()=>({success:r(4)>0,returnData:'0x'+r(256).toString(16).padStart(2,'0').repeat([0,1,31,32,33,64][r(6)])})),result=pack(rows);
  assert.deepEqual(aggregate3Results(result,n),rows);assert.deepEqual(aggregate3Results(result,n),decodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',data:result}).map(x=>({...x})));
  assert.equal(aggregate3Results(result,n+1),null);if(n)assert.equal(aggregate3Results(result,n-1),null);}
});
test('an answer that is cut, garbled or points outside itself is no answer, and never a wrong one',()=>{
 const rows=[1n,2n,3n].map(v=>({success:true,returnData:'0x'+v.toString(16).padStart(64,'0')})),good=pack(rows),read=x=>aggregate3Results(x,3);assert.deepEqual(read(good),rows);
 for(const bad of [undefined,null,5,{},'','0x','x',good.slice(2),good+'0',good.slice(0,-1)+'g'])assert.equal(read(bad),null,String(bad).slice(0,40));
 for(let cut=2;cut<good.length;cut+=2)assert.equal(read(good.slice(0,cut)),null,'cut at '+cut);
 assert.deepEqual(read(good+'00'.repeat(500)),rows,'more after the end changes nothing');
 // Any one word replaced: either refused, or the same as viem's reading of it.
 for(let at=2;at<good.length;at+=64)for(const word of ['f'.repeat(64),'0'.repeat(63)+'2','0'.repeat(48)+'f'.repeat(16),'8'+'0'.repeat(63)]){
  const x=good.slice(0,at)+word+good.slice(at+64),mine=read(x);let theirs=null;try{theirs=decodeFunctionResult({abi:multicall3Abi,functionName:'aggregate3',data:x}).map(r=>({...r}));}catch{/* refused */}
  if(mine)assert.deepEqual(mine,theirs,'word at '+at);}
});
