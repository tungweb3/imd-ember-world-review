import {address,num} from './multicall-words.ts';
// Which of a contract's NFTs some wallets hold, for a contract whose own list by owner is too slow to use: Azuki's
// tokenOfOwnerByIndex walks the whole collection for every single token (over 16.7 million gas for one).
// This is the creation code of tools/held-scan/HeldScan.sol, sent as the data of an eth_call that names no contract. It is
// never deployed, writes nothing and holds nothing. Each page reads ownerOf for 2,000 ids. The call names HELD_SCAN_GAS, so it
// does not depend on what a node allows by default (Swarm 42b22f94, finding 3).
// Gas measured on mainnet on 2026-12-27 and 28, page 2,000: one holder 8.1 million; 100 holders, nothing found, 10.0 to 10.4;
// the 100 largest holders, 719 tokens found, 15.1. The longest answer (768 tokens, 24,576 bytes) costs about 5.2 million, 4.9
// of them the 200 a byte paid for returned code, so the most is about 15.6 of 16.8 million (Swarm 4c844e6c, finding 5).
// Measure again when HELD_SCAN_PAGE, VAULTS_MAX (server/gold-claims.ts) or the source changes: no test here can see all gas.
// solc 0.8.38, optimizer 10,000 runs, evmVersion cancun, no metadata: tools/held-scan/build.mjs compares the two.
// tests/held-scan.test.mjs runs this code and pins its hash and the source's.
/** 16,777,216, the most one Ethereum transaction may use (EIP-7825). */
export const HELD_SCAN_PAGE=2000,HELD_SCAN_GAS='0x1000000';
export const HELD_SCAN_CODE='0x608060405234801561000f575f5ffd5b5060405161039b38038061039b83398101604081905261002e9161021b565b5f6100398484610320565b610044906001610339565b6001600160401b0381111561005b5761005b6101f7565b604051908082528060200260200182016040528015610084578160200160208202803683370190505b5090505f845b8481116101d5576040516331a9108f60e11b8152600481018290525f906001600160a01b03891690636352211e90602401602060405180830381865afa1580156100d6573d5f5f3e3d5ffd5b505050506040513d601f19601f820116820180604052508101906100fa919061034c565b85519091505f905b80821015610151575f6001828401901c90505f8160051b60208a0101519050846001600160a01b0316816001600160a01b031610156101465781600101935061014a565b8192505b5050610102565b86518210801561018b5750826001600160a01b03168783815181106101785761017861036e565b60200260200101516001600160a01b0316145b156101c157602082901b841786866101a281610382565b9750815181106101b4576101b461036e565b6020026020010181815250505b505050806101ce90610382565b905061008a565b506020810260208301f35b6001600160a01b03811681146101f4575f5ffd5b50565b634e487b7160e01b5f52604160045260245ffd5b8051610216816101e0565b919050565b5f5f5f5f6080858703121561022e575f5ffd5b8451610239816101e0565b60208601516040870151606088015192965090945092506001600160401b03811115610263575f5ffd5b8501601f81018713610273575f5ffd5b80516001600160401b0381111561028c5761028c6101f7565b604051600582901b90603f8201601f191681016001600160401b03811182821017156102ba576102ba6101f7565b60405291825260208184018101929081018a8411156102d7575f5ffd5b6020850194505b838510156102fd576102ef8561020b565b8152602094850194016102de565b50969995985093965050505050565b634e487b7160e01b5f52601160045260245ffd5b818103818111156103335761033361030c565b92915050565b808201808211156103335761033361030c565b5f6020828403121561035c575f5ffd5b8151610367816101e0565b9392505050565b634e487b7160e01b5f52603260045260245ffd5b5f600182016103935761039361030c565b506001019056fe' as const;
/** The call data for one page: ids first..last of `contract`, looked for in `holders`, which must be in
 *  ascending order without repeats. */
export const heldScanData=(contract:`0x${string}`,first:number,last:number,holders:readonly `0x${string}`[]):`0x${string}`=>
  `${HELD_SCAN_CODE as `0x${string}`}${address(contract)}${num(first)}${num(last)}${num(128)}${num(holders.length)}${holders.map(address).join('')}`;
/** The answer: one word for each token found, place in `holders` << 32 | id. Anything else is null. An empty answer reads
 *  as "none", so the caller compares the number found with balanceOf. */
export function readHeldScan(result:unknown,first:number,last:number,holders:number):{holder:number;id:number}[]|null{
  if(typeof result!=='string'||!/^0x(?:[0-9a-f]{64})*$/i.test(result)||result.length>2+64*(last-first+1))return null;
  const out:{holder:number;id:number}[]=[];let before=first-1;
  for(let i=2;i<result.length;i+=64){
    const word=result.slice(i,i+64),holder=Number.parseInt(word.slice(48,56),16),id=Number.parseInt(word.slice(56),16);
    if(!/^0{48}/.test(word)||holder>=holders||id<=before||id>last)return null;
    before=id;out.push({holder,id});
  }
  return out;
}
