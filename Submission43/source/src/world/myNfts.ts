// "My NFTs" in the wallet drawer (owner 2026-12-28): what a wallet holds, one block per collection, and one of them as
// the visitor's own picture. Read-only: the list is the public GET /api/wallet/:address/assets answer, nothing is signed,
// nothing is written to the server. The picture choice stays in this browser.
import {WALLET_COLLECTIONS} from './collections.ts';
import {SEAT_COLLECTION} from './market.ts';

export type OwnedNft={contract:string;tokenId:string;image:string|null;name:string|null};
export type AssetsReply={seats?:{tokenId:string}[];characters?:{items?:OwnedNft[];state?:'ok'|'unavailable'}};
export type NftBlock={id:string;name:{zh:string;en:string};state:'ok'|'unavailable'|'soon';items:OwnedNft[]};
export type NftAvatar={address:string;contract:string;tokenId:string;image:string};

export const NFT_IMAGE_HOST='nft-cdn.alchemy.com',NFT_AVATAR_KEY='ember-world-nft-avatar-v1',NFT_TILES=12;
const ADDRESS=/^0x[0-9a-f]{40}$/,TOKEN=/^\d{1,80}$/;
/** The only image host the page may load NFT pictures from (CSP img-src allows exactly this one). */
export const cdnImage=(u:unknown):string|null=>{try{return typeof u==='string'&&u.startsWith('https://')&&new URL(u).host===NFT_IMAGE_HOST?u:null;}catch{return null;}};
export const walletPath=(address:string|null):string|null=>address&&ADDRESS.test(address.toLowerCase())?'/api/wallet/'+address.toLowerCase()+'/assets':null;
const byToken=(a:OwnedNft,b:OwnedNft)=>{const x=BigInt(a.tokenId),y=BigInt(b.tokenId);return x<y?-1:x>y?1:0;};

/** One block per listed collection, in the listed order, then Pepe as "coming soon" until its collection is listed.
 *  IMD seats the index did not return (or could not: budget spent, no key) still appear from IMD's roster, without a picture. */
export function groupNfts(reply:AssetsReply|null|undefined):NftBlock[]{
  const raw=Array.isArray(reply?.characters?.items)?reply!.characters!.items!:[],state=reply?.characters?.state==='ok'?'ok':'unavailable';
  const items=raw.filter(n=>n&&typeof n.contract==='string'&&typeof n.tokenId==='string'&&TOKEN.test(n.tokenId))
    .map(n=>({contract:n.contract.toLowerCase(),tokenId:BigInt(n.tokenId).toString(),image:cdnImage(n.image),name:typeof n.name==='string'?n.name.slice(0,80):null}));
  const blocks:NftBlock[]=WALLET_COLLECTIONS.map(c=>{
    const contract=c.contract.toLowerCase(),own=items.filter(n=>n.contract===contract),seen=new Set(own.map(n=>n.tokenId));
    if(contract===SEAT_COLLECTION)for(const s of Array.isArray(reply?.seats)?reply!.seats!:[]){
      if(!s||typeof s.tokenId!=='string'||!TOKEN.test(s.tokenId))continue;
      const tokenId=BigInt(s.tokenId).toString();if(!seen.has(tokenId)){seen.add(tokenId);own.push({contract,tokenId,image:null,name:null});}
    }
    return {id:c.id,name:c.name,state,items:own.sort(byToken)};
  });
  if(!blocks.some(b=>b.id==='pepe'))blocks.push({id:'pepe',name:{zh:'Pepe',en:'Pepe'},state:'soon',items:[]});
  return blocks;
}

type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
const store=():Store|null=>{try{return typeof localStorage==='undefined'?null:localStorage;}catch{return null;}};
export function readNftAvatar(from:Store|null=store()):NftAvatar|null{
  try{
    const v=JSON.parse(from?.getItem(NFT_AVATAR_KEY)??'null');
    if(!v||typeof v!=='object'||!ADDRESS.test(v.address)||!ADDRESS.test(v.contract)||typeof v.tokenId!=='string'||!TOKEN.test(v.tokenId))return null;
    const image=cdnImage(v.image);
    return image?{address:v.address,contract:v.contract,tokenId:v.tokenId,image}:null;
  }catch{return null;}
}
export function saveNftAvatar(v:NftAvatar|null,to:Store|null=store()){
  try{if(v)to?.setItem(NFT_AVATAR_KEY,JSON.stringify(v));else to?.removeItem(NFT_AVATAR_KEY);}catch{/* private mode: the choice lasts for this visit */}
}
/** The picture to show for this wallet, if it chose one. */
export const avatarFor=(avatar:NftAvatar|null,address:string|null):NftAvatar|null=>avatar&&address&&avatar.address===address.toLowerCase()?avatar:null;
/** Whether the wallet still holds its chosen picture: null while the list cannot say (unavailable), so a failed read never drops it. */
export function stillHeld(avatar:NftAvatar,blocks:readonly NftBlock[]):boolean|null{
  if(blocks.some(b=>b.items.some(n=>n.contract===avatar.contract&&n.tokenId===avatar.tokenId)))return true;
  return blocks.some(b=>b.state==='unavailable')?null:false;
}
