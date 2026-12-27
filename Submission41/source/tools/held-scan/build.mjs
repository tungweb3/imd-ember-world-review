// Compiles HeldScan.sol with the settings server/held-scan.ts names and compares the result with HELD_SCAN_CODE there.
//   node tools/held-scan/build.mjs <folder of the npm package solc> [a soljson file of 0.8.38]      (--print writes the code out)
// solc is not a dependency of this project; tests/gold-claims-chain.test.mjs runs the code itself and pins both hashes.
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {HELD_SCAN_CODE} from '../../server/held-scan.ts';
const load=createRequire(import.meta.url),[folder='node_modules/solc',soljson]=process.argv.slice(2).filter(a=>!a.startsWith('--')).map(a=>resolve(a));
const solc=soljson?load(folder+'/wrapper.js')(load(soljson)):load(folder);
if(!solc.version().startsWith('0.8.38+'))throw Error('solc 0.8.38 is needed, not '+solc.version());
const input={language:'Solidity',sources:{'HeldScan.sol':{content:readFileSync(new URL('./HeldScan.sol',import.meta.url),'utf8').replaceAll('\r\n','\n')}},
 settings:{optimizer:{enabled:true,runs:10000},evmVersion:'cancun',metadata:{bytecodeHash:'none',appendCBOR:false},outputSelection:{'*':{'*':['evm.bytecode.object']}}}};
const out=JSON.parse(solc.compile(JSON.stringify(input))),errors=(out.errors??[]).filter(e=>e.severity==='error');
if(errors.length)throw Error(errors.map(e=>e.formattedMessage).join('\n'));
const code='0x'+out.contracts['HeldScan.sol'].HeldScan.evm.bytecode.object;
if(process.argv.includes('--print'))console.log(code);
else if(code===HELD_SCAN_CODE)console.log('HELD_SCAN_CODE is this file, compiled ('+(code.length/2-1)+' bytes)');
else{console.error('HELD_SCAN_CODE is not this file, compiled');process.exitCode=1;}
