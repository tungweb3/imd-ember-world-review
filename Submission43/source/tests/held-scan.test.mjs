import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {encodeAbiParameters} from 'viem';
import {HELD_SCAN_CODE,HELD_SCAN_GAS,HELD_SCAN_PAGE,heldScanData,readHeldScan} from '../server/held-scan.ts';
import {VAULTS_MAX} from '../server/gold-claims.ts';
import {AZUKI,HELD_SCAN_ARGS} from './gold-claims-chain.mjs';
import {runCreation} from './mini-evm.mjs';
// Swarm 42b22f94 finding 5: the scan's own code is run here, not a JavaScript stand-in.
const who=n=>'0x'+BigInt(n).toString(16).padStart(40,'0'),hash=x=>createHash('sha256').update(x).digest('hex');
/** The scan against a collection given as owner(id); undefined: ownerOf reverts. */
function scan(owner,first,last,holders){
 let asked=0;const r=runCreation(heldScanData(AZUKI,first,last,holders),(to,data)=>{asked++;assert.equal(to,AZUKI);assert.match(data,/^6352211e[0-9a-f]{64}$/);const o=owner(Number.parseInt(data.slice(8),16));return o?{ok:true,out:o.slice(2).padStart(64,'0')}:{ok:false,out:''};});
 return {...r,asked,rows:r.ok?readHeldScan('0x'+r.out,first,last,holders.length):null};
}
test('the code is the compiled source: neither changes without the other',()=>{
 // After a change: node tools/held-scan/build.mjs (it names the compiler and settings), then both hashes.
 assert.equal(hash(readFileSync(new URL('../tools/held-scan/HeldScan.sol',import.meta.url),'utf8').replaceAll('\r\n','\n')),'85085aa22a4a93a0ecc6dab8d04b86d0e2b8c73c5c29869d41660a5dab2d9324');
 assert.equal(hash(HELD_SCAN_CODE),'3efe3c99d10822227e44a2e4df323845604b6174c07ff90f357bc1cc2bbdb4e7');
 assert.equal(Number(HELD_SCAN_GAS),2**24);assert.equal(HELD_SCAN_PAGE,2000);
});
test('a page’s call data is what viem writes',()=>{
 for(const holders of [[],[who(5)],[who(5),AZUKI]])assert.equal(heldScanData(AZUKI,2000,3999,holders),HELD_SCAN_CODE+encodeAbiParameters(HELD_SCAN_ARGS,[AZUKI,2000n,3999n,holders]).slice(2));
});
test('the first and last id of a page, neighbours and strangers',()=>{
 const book={9:who(7),10:who(7),11:who(8),12:who(1),19:who(9),20:who(9)},own=id=>book[id]??who(999);
 const r=scan(own,10,19,[who(7),who(8),who(9)]);assert.deepEqual(r.rows,[{holder:0,id:10},{holder:1,id:11},{holder:2,id:19}]);assert.equal(r.asked,10);
 assert.deepEqual(scan(own,10,19,[who(6),who(10)]).rows,[]);assert.deepEqual(scan(own,10,10,[who(7)]).rows,[{holder:0,id:10}]);assert.deepEqual(scan(own,10,19,[]).rows,[]);
});
test('every number of holders from 1 to 100 finds exactly theirs',()=>{
 for(const n of [1,2,3,4,5,7,8,9,31,32,33,63,64,65,99,100]){
  const holders=Array.from({length:n},(_,i)=>who(1000+i*3)),own=id=>who(999+(id*7)%(n*3+3)),first=300,last=300+n*3+5;
  const want=[];for(let id=first;id<=last;id++){const holder=holders.indexOf(own(id));if(holder>=0)want.push({holder,id});}
  assert.ok(new Set(want.map(w=>w.holder)).size===n,'all of them are met');assert.deepEqual(scan(own,first,last,holders).rows,want,n+' holders');}
});
test('a list out of order or with repeats can miss a token but never names a wrong holder',()=>{
 const own=id=>who(1+id%5);for(const holders of [[who(5),who(1),who(3)],[who(2),who(2),who(4)],[who(4),who(3),who(2),who(1)]])for(const {holder,id} of scan(own,0,40,holders).rows)assert.equal(holders[holder],own(id));
});
test('an ownerOf that reverts, and an answer longer than a contract may be, are no answer',()=>{
 assert.deepEqual([scan(id=>id===15?undefined:who(7),10,19,[who(7)]).ok],[false]);
 const all=n=>scan(()=>who(7),0,n-1,[who(7)]);assert.equal(all(768).rows.length,768);assert.equal(all(769).ok,false);
});
test('Swarm 4c844e6c finding 5: what the longest answer pays for its bytes, with the most measured on mainnet, stays under the gas the call names',()=>{
 // tests/mini-evm.mjs charges nothing. 200 gas a byte of returned code (the yellow paper's G_codedeposit) is the largest part of an
 // answer; the rest was measured (server/held-scan.ts): 100 holders with nothing found, and 0.3 million for keeping 768 tokens.
 const r=scan(()=>who(7),0,767,[who(7)]),bytes=r.out.length/2;assert.equal(bytes,24_576);assert.equal(bytes*200,4_915_200);
 assert.ok(10_400_000+300_000+bytes*200<Number(HELD_SCAN_GAS)*.94,'about 15.6 of 16.8 million');
 // The measured part grows with these two and with the code, which is pinned above. When one changes, measure again.
 assert.deepEqual([HELD_SCAN_PAGE,VAULTS_MAX],[2000,100]);
});
test('100 holders cost about as much as one',()=>{
 const own=()=>who(5),steps=n=>scan(own,0,499,Array.from({length:n},(_,i)=>who(1000+i))).steps;const one=steps(1),many=steps(100);assert.ok(many<one*2.5,one+' and '+many+' steps');
});
