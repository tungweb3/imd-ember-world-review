// 03 EXOPOD and 04 LUXPOD: the World server decides (server/clone-pods.ts). This page only shows its answer, asks again
// before every boarding, cabin change and take-off, and never holds the two private cabins itself.
const podKeys=[null,null,'exo','lux']
const pass11=[true,true,false,false]
let podState=null
const premium=i=>i===2||i===3
function podCaption(i){
 return shipNames[i]+(premium(i)&&!pass11[i]?' 🔒':'')
}
async function checkPods(){
 try{
  const r=await fetch('/api/world/clonex/pods',{credentials:'same-origin',cache:'no-store'})
  if(r.status===404)podState={closed:true}
  else{
   if(!r.ok||!/json/.test(r.headers.get('content-type')||''))throw Error('pods '+r.status)
   podState=await r.json()
  }
 }catch{podState={checked:false}}
 for(const i of [2,3])pass11[i]=!!(podState.nft?.[podKeys[i]]||podState.gold?.[podKeys[i]])
 syncPicker()
 return podState
}
function lockReason(){
 if(!podState||podState.closed)return '　限 NFT 持有者搭乘，驗證功能準備中'
 if(!podState.signedIn&&podState.checked)return '　需要先登入錢包，確認是否持有 NFT'
 if(!podState.checked)return '　目前無法確認持有狀態，請稍後再試'
 return '　需要持有對應 NFT，或用 GOLD 解鎖'
}
function label11(){
 for(let i=0;i<4;i++)hullPick.options[i].text=cabinPick.options[i].text=podCaption(i)
 const required=[...new Set([selected,cabins[selected]])].filter(i=>premium(i)&&!pass11[i])
 const lock=required.length>0,s=podState
 $('podHint').hidden=!lock
 $('podHint').replaceChildren()
 if(!lock)return
 const text=document.createElement('span')
 text.textContent='需持有 '+required.map(i=>shipNames[i]).join(' + ')+' NFT'
 $('podHint').append(text)
 const link=(words)=>{
  const a=document.createElement('a')
  a.href='/?portal=gold&lang='+(document.documentElement.lang==='en'?'en':'zh')
  a.textContent=words
  $('podHint').append(a)
 }
 if(!s||s.closed)return
 if(!s.checked){text.textContent+='　·　目前無法確認，請稍後再試';return} // never offer to pay for a ship the wallet may already hold
 if(!s.signedIn)link('登入錢包')
 else if(s.onSale){
  for(const i of required)link('用 '+Number(s.price[podKeys[i]]).toLocaleString('en-US')+' GOLD 永久解鎖 '+shipNames[i])
  const terms=document.createElement('i')
  terms.textContent='付一次永久使用，不退費'
  $('podHint').append(terms)
 }
}
async function allow11(h,c,version){
 if(version!==navVersion||![h,c].every(i=>Number.isInteger(i)&&i>=0&&i<4))return false
 const needed=[...new Set([h,c])].filter(premium)
 if(!needed.length)return true
 await checkPods()
 if(version!==navVersion)return false
 const missing=needed.find(i=>!pass11[i])
 if(missing===undefined)return true
 note(shipNames[missing]+lockReason())
 return false
}
async function depart11(){
 if(flying||!loaded||!(id===3||id===1&&distance(portX,portZ)<=8||id>=5&&!$('outbound').hidden))return
 const v=++navVersion
 if(!await allow11(selected,cabins[selected],v)||v!==navVersion||flying)return
 if(id>=5)exitCabin()
 startFlight()
}
