// GOLD for NFT holders (owner decisions 2026-12-24 and 2026-12-27): press Claim, once for each NFT. The amounts, the
// contracts and the token ranges are also fixed in migrations/0031 and 0034 (world_gold_claim_programs), which is what a
// credit is checked against. A CloneX or an Azuki belongs to exactly one programme, the highest it qualifies for
// (server/clonex-drip.ts, server/azuki-tiers.ts).
const CLONEX='0x49cf6f5d44e70224e2e23fdcdd2c053f30ada28b',AZUKI='0xed5af388653567af2f388e6224dc7c4b3241c544';
export const GOLD_CLAIM_PROGRAMS=Object.freeze([
  Object.freeze({id:'imd-agent',contract:'0x0000ec93127baa929e58e97dd0095a2bfb38ec1d',gold:2000,firstToken:0,lastToken:1999,maxTokens:2000}),
  Object.freeze({id:'clonex-drip',contract:CLONEX,gold:1000,firstToken:1,lastToken:19764,maxTokens:3052}),
  Object.freeze({id:'clonex',contract:CLONEX,gold:500,firstToken:1,lastToken:19764,maxTokens:16712}),
  Object.freeze({id:'azuki-spirit',contract:AZUKI,gold:2000,firstToken:0,lastToken:9999,maxTokens:97}),
  Object.freeze({id:'azuki-rare',contract:AZUKI,gold:1000,firstToken:0,lastToken:9999,maxTokens:857}),
  Object.freeze({id:'azuki',contract:AZUKI,gold:500,firstToken:0,lastToken:9999,maxTokens:9046})
] as const);
export type GoldClaimProgram=typeof GOLD_CLAIM_PROGRAMS[number];
export type GoldClaimProgramId=GoldClaimProgram['id'];
export const goldClaimProgram=(id:unknown):GoldClaimProgram|undefined=>GOLD_CLAIM_PROGRAMS.find(p=>p.id===id);
/** Why a seat the wallet holds cannot be claimed yet (server/ownership.ts SeatStatus.reason, the house rule). */
export type GoldClaimWait='not-agent'|'offline-24h'|'not-seen';
/** One programme as this wallet sees it now. `state` 'unavailable': the chain gave no answer, so nothing is known.
 *  `complete` false: the answer is right for the NFTs named, but some may be missing (try again later). */
export type GoldClaimView={state:'ok';complete:boolean;claimable:number[];used:number[];waiting:{id:number;reason:GoldClaimWait}[]}|{state:'unavailable'};
