// The gallery loads its own visible row. Only the walking avatar is needed in the glacier.
let eggTask, fleetTask
let retryEggAt=0, retryFleetAt=0
function ensureEgg(){
 if(!eggTask)eggTask=populate().catch(error=>{
  retryEggAt=performance.now()+8000
  eggTask=undefined
  throw error
 })
 return eggTask
}
function loadNearby(){
 if(museumOpen||id>=5)return
 const now=performance.now()
 if(!eggTask && now>=retryEggAt && (wide||distance(34,-4.4)<21)){
  ensureEgg().catch(()=>note('孵化蛋載入失敗，稍後重試'))
 }
 if(loaded||fleetTask||now<retryFleetAt)return
 if(!wide&&id!==3&&distance(hx,hz)>23&&distance(portX,portZ)>16)return
 fleetTask=hulls().then(()=>{
  loadCraft()
  loaded=true
  checkPods()
  $('hangar').dataset.loaded='true'
  R.shadowMap.needsUpdate=true
  context=''
 }).catch(()=>{
  fleetTask=undefined
  retryFleetAt=performance.now()+8000
  note('飛船載入失敗，稍後重試')
 })
}
