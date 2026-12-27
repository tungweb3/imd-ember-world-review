import {useCallback,useEffect,useRef,useState} from 'react';
import {useWorldText} from './i18n.tsx';
import {claimGold,fetchGoldClaims,type GoldClaimResult,type GoldClaimsRead} from './goldClaimsClient.ts';
import {GOLD_CLAIM_PROGRAMS,type GoldClaimProgram,type GoldClaimProgramId,type GoldClaimView,type GoldClaimWait} from '../shared/goldClaims.ts';

/** NFT 持有者領 GOLD (the top of the wallet drawer, signed-in wallets only). One card for each programme with its own
 *  Claim button; the GOLD arrives when the button is pressed, never by itself. It opens by itself when there is something
 *  to claim and is one line otherwise. Nothing is shown before the server has answered or while the feature is closed. */
type Notice={program:GoldClaimProgramId;result:GoldClaimResult};
const WAITING_SHOWN=6;
/** What a card says of its programme: which NFTs, in both languages, the unit in English, and the line when none is held. */
const CARD:Record<GoldClaimProgramId,{title:[string,string];unit:string;none:[string,string]}>={
  'imd-agent':{title:['IMD active agent','Active IMD agent'],unit:'seat',none:['目前沒有可以領的席位。','No seat can be claimed right now.']},
  'clonex-drip':{title:['CloneX · MURAKAMI DRIP','CloneX · MURAKAMI DRIP'],unit:'CloneX',none:['這個錢包沒有 MURAKAMI DRIP 的 CloneX。','This wallet has no CloneX with MURAKAMI DRIP.']},
  'clonex':{title:['CloneX · 其他','CloneX · all others'],unit:'CloneX',none:['這個錢包沒有其他 CloneX。','This wallet has no other CloneX.']},
  'azuki-spirit':{title:['Azuki · 靈體（Spirit）','Azuki · Spirit'],unit:'Azuki',none:['這個錢包沒有靈體 Azuki。','This wallet has no Spirit Azuki.']},
  'azuki-rare':{title:['Azuki · 有 Special 或金色特徵','Azuki · Special or golden trait'],unit:'Azuki',none:['這個錢包沒有這一級的 Azuki。','This wallet has no Azuki of this kind.']},
  'azuki':{title:['Azuki · 其他','Azuki · all others'],unit:'Azuki',none:['這個錢包沒有其他 Azuki。','This wallet has no other Azuki.']}
};
/** Six programmes: one that names nothing for this wallet, wholly checked, is left out once another has something to say. */
const idle=(v:GoldClaimView)=>v.state==='ok'&&v.complete&&!v.claimable.length&&!v.used.length&&!v.waiting.length;
const n=(v:number)=>v.toLocaleString('en-US');
/** The GOLD that can be claimed now. */
export const claimableGold=(read:GoldClaimsRead|null):number=>read?.kind==='ok'?GOLD_CLAIM_PROGRAMS.reduce((sum,p)=>{const v=read.views[p.id];return sum+(v.state==='ok'?v.claimable.length*p.gold:0);},0):0;
export function GoldClaimsView({read,busy,notice,open,onOpen,onClaim,onCheck}:{read:GoldClaimsRead|null;busy:GoldClaimProgramId|'check'|null;notice:Notice|null;open:boolean;onOpen:(open:boolean)=>void;onClaim:(p:GoldClaimProgramId)=>void;onCheck:()=>void}){
  const {text}=useWorldText();
  if(!read||read.kind==='closed')return null;
  // A contract wallet cannot spend GOLD, so the server refuses it before anything is read (server/gold-claims.ts).
  const contract=read.kind==='failed'&&read.code==='EOA_REQUIRED';
  const total=claimableGold(read),unknown=read.kind==='failed'?!contract:GOLD_CLAIM_PROGRAMS.some(p=>read.views[p.id].state==='unavailable');
  const why=(r:GoldClaimWait)=>r==='not-agent'?text('還沒登記成 IMD agent','not registered as an IMD agent yet'):r==='offline-24h'?text('超過 24 小時沒上線','offline for more than 24 hours'):text('還沒在你名下上線過','not seen online under this wallet yet');
  const problem=(code:string)=>code==='OWNERSHIP_UNAVAILABLE'?text('暫時讀不到鏈上資料，這次沒有領取。請稍後再試。','Chain data could not be read, so nothing was claimed. Try again shortly.')
    :code==='RATE_LIMITED'?text('按得太快了，請等一分鐘再試。','Too many tries. Wait a minute and try again.')
    :code==='AUTH_REQUIRED'||code==='SESSION_EXPIRED'?text('登入已過期，請重新登入錢包。','Your sign-in has expired. Sign in with your wallet again.')
    :code==='EOA_REQUIRED'?text('這是合約錢包（例如 Safe），領到的 GOLD 不能使用，所以不能在這裡領。CloneX 和 Azuki 可以用 delegate.xyz 授權給一般錢包，再用那個錢包登入領取；IMD 席位要由一般錢包持有才能領。','This is a contract wallet (such as a Safe). It could not spend the GOLD, so it cannot claim here. For CloneX and Azuki, delegate to an ordinary wallet through delegate.xyz and sign in with that wallet to claim. IMD seats can only be claimed by an ordinary wallet that holds them.')
    :code==='NO_ANSWER'?text('沒有收到回覆。請按「重新檢查」看結果；同一隻 NFT 不會重複入帳。','No answer arrived. Press Check again to see the result; an NFT is never credited twice.')
    :text('暫時不能領取，請稍後再試。','Claiming is not available right now. Try again later.');
  const card=(p:GoldClaimProgram,view:GoldClaimView)=>{
    const imd=p.id==='imd-agent',about=CARD[p.id],ok=view.state==='ok'?view:null,ready=ok?.claimable.length??0,mine=notice?.program===p.id?notice.result:null;
    const units=(k:number)=>imd?text(`${n(k)} 個席位`,`${n(k)} ${k===1?'seat':'seats'}`):text(`${n(k)} 隻`,`${n(k)} ${about.unit}`);
    return <li key={p.id} className="gold-claim">
      <p className="gold-claim-title"><strong>{text(...about.title)}</strong><span>{imd?text(`每個席位 ${n(p.gold)} GOLD`,`${n(p.gold)} GOLD a seat`):text(`每隻 ${n(p.gold)} GOLD`,`${n(p.gold)} GOLD each`)}</span></p>
      {!ok?<p className="small-note" role="status">{text('暫時讀不到鏈上資料，無法確認你的持有。','Chain data could not be read, so your holdings are not known right now.')}</p>:<>
        {ready>0?<button className="primary" disabled={busy!==null} onClick={()=>onClaim(p.id)}>{busy===p.id?text('領取中…','Claiming…'):text(`領取 ${n(ready*p.gold)} GOLD（${units(ready)}）`,`Claim ${n(ready*p.gold)} GOLD (${units(ready)})`)}</button>
          :<p className="small-note">{ok.used.length?text('可以領的都已經領過了。','Everything you can claim has been claimed.'):text(...about.none)}</p>}
        {ready>0&&ok.used.length>0&&<p className="small-note">{text(`已經領過：${units(ok.used.length)}`,`Already claimed: ${units(ok.used.length)}`)}</p>}
        {ok.waiting.length>0&&<><p className="small-note">{text('還不能領的席位：','Seats that cannot be claimed yet:')}</p><ul className="gold-claim-waiting">{ok.waiting.slice(0,WAITING_SHOWN).map(w=><li key={w.id}>#{w.id} {why(w.reason)}</li>)}{ok.waiting.length>WAITING_SHOWN&&<li>{text(`還有 ${ok.waiting.length-WAITING_SHOWN} 個`,`and ${ok.waiting.length-WAITING_SHOWN} more`)}</li>}</ul></>}
        {!ok.complete&&<p className="small-note">{text('這次沒能查完全部，可能還有沒列出的。可以先領這些，稍後再檢查。','Not everything could be checked, so some may be missing. You can claim these now and check again later.')}</p>}
      </>}
      {mine&&<p className="gold-claim-result" role="status" data-ok={mine.kind==='ok'}>{mine.kind==='failed'?problem(mine.code):mine.tokens>0?text(`已入帳 ${n(mine.gold)} GOLD（${units(mine.tokens)}）`,`${n(mine.gold)} GOLD credited (${units(mine.tokens)})`):text('沒有新的可以領。','There was nothing new to claim.')}</p>}
    </li>;
  };
  const views=read.kind==='ok'?read.views:null,shown=views?GOLD_CLAIM_PROGRAMS.filter(p=>!idle(views[p.id])||notice?.program===p.id):[];
  return <details className="gold-claims" open={open} onToggle={e=>onOpen(e.currentTarget.open)}>
    <summary><h3>{text('NFT 持有者領 GOLD','GOLD for NFT holders')}</h3>{total>0?<span>{text(`可領 ${n(total)} GOLD`,`${n(total)} GOLD ready`)}</span>:unknown&&<span>{text('暫時查不到','Not known right now')}</span>}</summary>
    <p className="small-note">{text('每隻 NFT 只能領一次，換了主人也不能再領。','Each NFT can be claimed once, even after it changes hands.')}</p>
    {read.kind==='failed'?<p className="small-note" role="status">{read.code==='RATE_LIMITED'||read.code==='AUTH_REQUIRED'||read.code==='SESSION_EXPIRED'||contract?problem(read.code):text('暫時查不到，請稍後重新檢查。','This could not be checked. Try again shortly.')}</p>
      :<ul className="gold-claim-list">{(shown.length?shown:GOLD_CLAIM_PROGRAMS).map(p=>card(p,read.views[p.id]))}</ul>}
    {!contract&&<button className="gold-claims-check" disabled={busy!==null} onClick={onCheck}>{busy==='check'?text('檢查中…','Checking…'):text('重新檢查','Check again')}</button>}
  </details>;
}
/** Mount with the signed-in wallet as `key`, so another wallet never sees this one's answer. */
export function GoldClaims(){
  const [read,setRead]=useState<GoldClaimsRead|null>(null),[busy,setBusy]=useState<GoldClaimProgramId|'check'|null>(null),[notice,setNotice]=useState<Notice|null>(null),[open,setOpen]=useState(false),live=useRef(true);
  useEffect(()=>{live.current=true;void fetchGoldClaims().then(r=>{if(!live.current)return;setRead(r);setOpen(claimableGold(r)>0);});return()=>{live.current=false;};},[]);
  const check=useCallback(()=>{setBusy('check');setNotice(null);void fetchGoldClaims().then(r=>{if(!live.current)return;setRead(r);setBusy(null);});},[]);
  const claim=useCallback((program:GoldClaimProgramId)=>{
    setBusy(program);setNotice(null);
    void claimGold(program).then(result=>{
      if(result.kind==='ok'&&result.tokens>0)window.dispatchEvent(new Event('world:gold-changed'));   // the balance display reads again
      if(!live.current)return;
      if(result.kind==='ok')setRead(r=>r?.kind==='ok'?{kind:'ok',views:{...r.views,[program]:result.view}}:r);
      setNotice({program,result});setBusy(null);
    });
  },[]);
  return <GoldClaimsView read={read} busy={busy} notice={notice} open={open} onOpen={setOpen} onClaim={claim} onCheck={check}/>;
}
