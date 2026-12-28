// Character NFT collections shown under "My wallet" (shared by the client panel and the Worker's assets route).
// Empty until the owner deploys the Pepe character collection: the panel then shows 「即將推出 / Coming soon」. Adding
// it is one entry here (Ethereum mainnet only; `contract` lowercase). Seats are not listed here: they are
// SEAT_COLLECTION in market.ts.
export type CharacterCollection={id:string;name:{zh:string;en:string};chainId:1;contract:string};
export const CHARACTER_COLLECTIONS:readonly CharacterCollection[]=[];
// Collections listed block by block under "My NFTs" in the wallet drawer (owner 2026-12-28: IMD, CloneX, Azuki, and Pepe
// once it exists). They are kept apart from CHARACTER_COLLECTIONS so that the audited wallet panel's own Pepe character
// list still reads 「即將推出 / Coming soon」 until the Pepe collection is deployed. IMD's seat contract is listed so the
// index returns its pictures; the seats themselves still come from IMD's roster. Ethereum mainnet, `contract` lowercase.
export const COMMUNITY_COLLECTIONS:readonly CharacterCollection[]=[
  {id:'imd',name:{zh:'IMD',en:'IMD'},chainId:1,contract:'0x0000ec93127baa929e58e97dd0095a2bfb38ec1d'},
  {id:'clonex',name:{zh:'CloneX',en:'CloneX'},chainId:1,contract:'0x49cf6f5d44e70224e2e23fdcdd2c053f30ada28b'},
  {id:'azuki',name:{zh:'Azuki',en:'Azuki'},chainId:1,contract:'0xed5af388653567af2f388e6224dc7c4b3241c544'}];
/** What the deployed Worker asks the NFT index for (worker/index.ts), and what "My NFTs" groups by. */
export const WALLET_COLLECTIONS:readonly CharacterCollection[]=[...CHARACTER_COLLECTIONS,...COMMUNITY_COLLECTIONS];
