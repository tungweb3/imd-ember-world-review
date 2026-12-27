import {encodeAbiParameters} from 'viem';
// Which of a contract's NFTs some wallets hold, for a contract whose own list by owner is too slow to use: Azuki's
// tokenOfOwnerByIndex walks the whole collection for every single token (over 16.7 million gas for one).
// This is the creation code of tools/held-scan/HeldScan.sol, sent as the data of an eth_call that names no contract. It is
// never deployed, writes nothing and holds nothing; each page reads ownerOf for 2,500 ids (about 11 million gas).
// solc 0.8.38, optimizer 10,000 runs, evmVersion cancun, no metadata. tests/gold-claims.test.mjs pins its hash.
export const HELD_SCAN_PAGE=2500;
export const HELD_SCAN_CODE='0x608060405234801561000f575f5ffd5b5060405161034f38038061034f83398101604081905261002e916101cf565b5f61003984846102d4565b6100449060016102ed565b6001600160401b0381111561005b5761005b6101ab565b604051908082528060200260200182016040528015610084578160200160208202803683370190505b5090505f845b848111610189576040516331a9108f60e11b8152600481018290525f906001600160a01b03891690636352211e90602401602060405180830381865afa1580156100d6573d5f5f3e3d5ffd5b505050506040513d601f19601f820116820180604052508101906100fa9190610300565b90505f5b85518110156101765785818151811061011957610119610322565b60200260200101516001600160a01b0316826001600160a01b03160361016e57602081901b8317858561014b81610336565b96508151811061015d5761015d610322565b602002602001018181525050610176565b6001016100fe565b50508061018290610336565b905061008a565b506020810260208301f35b6001600160a01b03811681146101a8575f5ffd5b50565b634e487b7160e01b5f52604160045260245ffd5b80516101ca81610194565b919050565b5f5f5f5f608085870312156101e2575f5ffd5b84516101ed81610194565b60208601516040870151606088015192965090945092506001600160401b03811115610217575f5ffd5b8501601f81018713610227575f5ffd5b80516001600160401b03811115610240576102406101ab565b604051600582901b90603f8201601f191681016001600160401b038111828210171561026e5761026e6101ab565b60405291825260208184018101929081018a84111561028b575f5ffd5b6020850194505b838510156102b1576102a3856101bf565b815260209485019401610292565b50969995985093965050505050565b634e487b7160e01b5f52601160045260245ffd5b818103818111156102e7576102e76102c0565b92915050565b808201808211156102e7576102e76102c0565b5f60208284031215610310575f5ffd5b815161031b81610194565b9392505050565b634e487b7160e01b5f52603260045260245ffd5b5f60018201610347576103476102c0565b506001019056fe' as const;
export const HELD_SCAN_ARGS=[{type:'address'},{type:'uint256'},{type:'uint256'},{type:'address[]'}] as const;
/** The call data for one page: ids first..last of `contract`, looked for in `holders`. */
export const heldScanData=(contract:`0x${string}`,first:number,last:number,holders:readonly `0x${string}`[]):`0x${string}`=>
  `${HELD_SCAN_CODE}${encodeAbiParameters(HELD_SCAN_ARGS,[contract,BigInt(first),BigInt(last),holders]).slice(2)}` as `0x${string}`;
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
