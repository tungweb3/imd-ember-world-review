import {useState} from 'react';
import {useWorldText} from './i18n.tsx';
import {publicUrl} from './publicUrl.ts';
import type {HouseSize} from './houseSize.ts';
import {HOUSE_LOOKS,HOUSE_STAGES,houseLookThumb,stageOf,type HouseLookId} from '../shared/houseLooks.ts';
import {SIZE_NAMES} from './HomePanels.tsx';

/** 房子外觀 (the owner's home drawer, behind the play switch `houselook`). Top: the house size and that it comes only
 *  from the number of IMD agents held. Middle: the original house and the five paid looks, each drawn at the owner's own
 *  stage. Bottom: buy / use / try. `owned`: the looks this wallet has bought; `using`: the one on the house (null: the
 *  original). `onTry` shows a look on the house for this visitor only. Buying opens with `onBuy`; while it is null the
 *  sale is not open yet and the button says so. */
export function HouseLooks({size,agents,mine,owned,using,trying,onTry,onUse,onBuy,signedIn}:{size:HouseSize;agents:number;mine:boolean;owned:readonly HouseLookId[];using:HouseLookId|null;trying:HouseLookId|null;
  onTry:(id:HouseLookId|null)=>void;onUse:((id:HouseLookId|null)=>void)|null;onBuy:((id:HouseLookId)=>void)|null;signedIn:boolean}){
  const {text,zh}=useWorldText(),stage=stageOf(size),[picked,setPicked]=useState<HouseLookId|'original'>(using??'original'),[strip,setStrip]=useState(false);
  const look=picked==='original'?null:HOUSE_LOOKS.find(l=>l.id===picked)!,has=look?owned.includes(look.id):true;
  const pick=(id:HouseLookId|'original')=>{setPicked(id);setStrip(false);onTry(id==='original'?null:id);};
  return <section className="house-looks" aria-labelledby="house-looks-title">
    <h3 id="house-looks-title">{text('房子外觀','House look')}</h3>
    <div className="house-stage">
      <p><strong>{text(`${mine?'你':'這個錢包'}持有 ${agents} 位 IMD agent → 第 ${stage} 階（${SIZE_NAMES[size][0]}）`,`${mine?'You hold':'This wallet holds'} ${agents} IMD ${agents===1?'agent':'agents'} → stage ${stage} (${SIZE_NAMES[size][1]})`)}</strong></p>
      <ol>{HOUSE_STAGES.map(s=><li key={s.size} aria-current={s.size===size?'true':undefined}><b>{s.stage}</b><span>{zh?s.agentsZh:s.agentsEn}</span></li>)}</ol>
      <p className="small-note">{text('房子大小只看你持有的 IMD agent 數量，不能用 GOLD 買。agent 變多，房子會自動變大。','The house size comes only from how many IMD agents you hold. GOLD cannot buy size. More agents, a bigger house, automatically.')}</p>
    </div>
    <ul className="house-look-cards">
      <li><button aria-pressed={picked==='original'} onClick={()=>pick('original')}><span className="house-look-original" aria-hidden="true">⌂</span><strong>{text('原版','Original')}</strong><small>{text('免費','Free')}{using===null?text(' · 使用中',' · in use'):''}</small></button></li>
      {HOUSE_LOOKS.map(l=><li key={l.id}><button aria-pressed={picked===l.id} onClick={()=>pick(l.id)}><img src={publicUrl(houseLookThumb(l.id,size))} alt="" width="96" height="96" loading="lazy"/>
        <strong>{zh?l.nameZh:l.nameEn}</strong><small>{owned.includes(l.id)?text('已擁有','Owned')+(using===l.id?text(' · 使用中',' · in use'):''):`${Number(l.gold).toLocaleString('en-US')} GOLD`}</small></button></li>)}
    </ul>
    {look&&<div className="house-look-detail">
      <p><strong>{zh?look.nameZh:look.nameEn}</strong> · {zh?look.noteZh:look.noteEn}</p>
      <button className="house-look-more" aria-expanded={strip} onClick={()=>setStrip(!strip)}>{text('看這一款的五個階段','See all five stages of this look')} {strip?'▴':'▾'}</button>
      {strip&&<ol className="house-look-strip">{HOUSE_STAGES.map(s=><li key={s.size} aria-current={s.size===size?'true':undefined}><img src={publicUrl(houseLookThumb(look.id,s.size))} alt="" width="72" height="72" loading="lazy"/><span>{text(`第 ${s.stage} 階`,`Stage ${s.stage}`)}</span><small>{zh?s.agentsZh:s.agentsEn}{text('',' agents')}</small></li>)}</ol>}
    </div>}
    <div className="house-look-actions">
      {trying&&<p className="small-note" role="status">{text('正在試看：只有你看得到，別人看到的還是原本的房子。','Trying it on: only you see this. Everyone else still sees your current house.')}</p>}
      {!look?(using!==null&&onUse?<button className="primary" onClick={()=>onUse(null)}>{text('換回原版','Use the original')}</button>:<p className="small-note">{text('原版是所有人預設的房子，不用花 GOLD。','The original is everyone’s default house. It costs no GOLD.')}</p>)
        :has?(using===look.id?<p className="small-note">{text('這一款正在使用中。','This look is in use.')}</p>:<button className="primary" disabled={!onUse} onClick={()=>onUse?.(look.id)}>{text('換成這一款','Use this look')}</button>)
        :<><button className="primary" disabled={!onBuy} onClick={()=>onBuy?.(look.id)}>{onBuy?text(`用 ${Number(look.gold).toLocaleString('en-US')} GOLD 購買`,`Buy for ${Number(look.gold).toLocaleString('en-US')} GOLD`):text('尚未開放購買','Not on sale yet')}</button>
          <p className="small-note">{onBuy?text('按下後會開啟 GOLD 面板，在「房子外觀」那一項核對訂單並簽名付款。','This opens the GOLD panel: review the order under House look and sign to pay. '):signedIn?'':text('要先連接並登入這個家的錢包才能購買。','Connect and sign in with this home’s wallet to buy. ')}{text('買一次永久擁有，五個階段都包含，之後 agent 變多會自動換成下一階。買的是外觀，不會改變房子大小。售出後不能退費。','Buy once, keep it for good, all five stages included: when you hold more agents the house moves to the next stage by itself. You buy the look, not the size. No refunds.')}</p></>}
    </div>
  </section>;
}
