import {useEffect,useId,useState} from 'react';
import {useWorldText} from './i18n.tsx';
import {NFT_TILES,avatarFor,groupNfts,stillHeld,walletPath,type NftAvatar,type NftBlock} from './myNfts.ts';

type Read={address:string;state:'loading'|'ok'|'failed';blocks:NftBlock[]};
/** The wallet's NFTs, one block per collection (owner 2026-12-28), under the wallet panel. `own` is true when the
 *  connected wallet is the one shown: only then can a picture be chosen. */
export function MyNfts({address,own,avatar,onAvatar}:{address:string|null;own:boolean;avatar:NftAvatar|null;onAvatar:(v:NftAvatar|null)=>void}){
  const {text}=useWorldText(),titleId=useId(),path=walletPath(address),wallet=path?address!.toLowerCase():null;
  const [read,setRead]=useState<Read|null>(null),[open,setOpen]=useState<ReadonlySet<string>>(new Set());
  useEffect(()=>{
    if(!path||!wallet){setRead(null);return;}
    let live=true;setRead({address:wallet,state:'loading',blocks:[]});
    fetch(path).then(async r=>{if(!r.ok)throw new Error();const v=await r.json();if(live)setRead({address:wallet,state:'ok',blocks:groupNfts(v)});})
      .catch(()=>{if(live)setRead({address:wallet,state:'failed',blocks:[]});});
    return()=>{live=false;};
  },[path,wallet]);
  const mine=avatarFor(avatar,wallet);
  // Sold or moved since it was chosen: the picture goes back to the default. An unreadable list never drops it.
  useEffect(()=>{if(mine&&read?.state==='ok'&&read.address===mine.address&&stillHeld(mine,read.blocks)===false)onAvatar(null);},[mine,read,onAvatar]);
  return <section className="my-nfts" aria-labelledby={titleId}>
    <header className="my-nfts-head"><h3 id={titleId}>{text('我的 NFT','My NFTs')}</h3>
      {mine&&<span className="my-nfts-face"><img src={mine.image} alt="" referrerPolicy="no-referrer"/>{text('目前大頭照','Your picture')}<button type="button" className="secondary" onClick={()=>onAvatar(null)}>{text('取消','Remove')}</button></span>}</header>
    {!wallet?<p className="small-note">{text('連接錢包後，這裡會依社群列出你持有的 NFT。','Connect a wallet to see the NFTs you hold here, by community.')}</p>:
     !read||read.state==='loading'?<p className="small-note" role="status">{text('正在讀取 NFT…','Reading NFTs…')}</p>:
     read.state==='failed'?<p className="small-note" role="status">{text('暫時無法讀取 NFT，請稍後再試。','NFTs can’t be read right now. Try again later.')}</p>:
     <>{read.blocks.map(b=>{
       const all=open.has(b.id),shown=all?b.items:b.items.slice(0,NFT_TILES);
       return <section key={b.id} className="nft-block" data-collection={b.id}>
         <h4>{text(b.name.zh,b.name.en)}{b.items.length>0&&<small>{b.items.length}</small>}</h4>
         {b.state==='soon'?<p className="coming-soon">{text('即將推出','Coming soon')}</p>:
          !b.items.length?<p className="small-note">{b.state==='unavailable'?text('暫時無法讀取，請稍後再試。','Can’t be read right now. Try again later.'):text('這個錢包目前沒有。','None in this wallet.')}</p>:
          <><ul className="nft-grid">{shown.map(n=>{
            const picked=!!mine&&mine.contract===n.contract&&mine.tokenId===n.tokenId,label=n.name??'#'+n.tokenId;
            return <li key={n.tokenId}><button type="button" className="nft-tile" aria-pressed={picked} disabled={!own||!n.image} title={label}
              aria-label={label+(own&&n.image?' · '+(picked?text('取消大頭照','remove as your picture'):text('設成大頭照','use as your picture')):'')}
              onClick={()=>onAvatar(picked||!n.image||!wallet?null:{address:wallet,contract:n.contract,tokenId:n.tokenId,image:n.image})}>
              {n.image?<img src={n.image} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<span className="nft-blank" aria-hidden="true">◆</span>}
              <small>#{n.tokenId}</small>{picked&&<b>{text('大頭照','Picture')}</b>}</button></li>;})}</ul>
            {b.items.length>NFT_TILES&&<button type="button" className="secondary nft-more" aria-expanded={all} onClick={()=>setOpen(s=>{const next=new Set(s);if(all)next.delete(b.id);else next.add(b.id);return next;})}>{all?text('收起','Show fewer'):text('顯示全部 '+b.items.length+' 個','Show all '+b.items.length)}</button>}</>}
       </section>;})}
      <p className="small-note">{own?text('點一張圖就能設成大頭照，只記在這個瀏覽器。','Tap a picture to make it yours. It stays in this browser.'):text('連接這個錢包後，才能把其中一張設成大頭照。','Connect this wallet to use one of them as your picture.')}</p></>}
  </section>;
}
