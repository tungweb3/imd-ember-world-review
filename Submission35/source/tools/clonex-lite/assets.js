import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
let luxLamps
import {MeshoptDecoder} from 'cx-js-decoder'
const waiting=[]
const podLoader=()=>new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
function getAsset(i){
 if(!waiting[i])waiting[i]=(async()=>{
 let data
 if(i===5||i===9){
  // The holder-only cabins: streamed by the World server after its own check, never from a public file.
  const r=await fetch('/api/world/clonex/cabin/'+(i===5?'exo':'lux'),{credentials:'same-origin',cache:'no-store'})
  if(!r.ok||!/gltf-binary/.test(r.headers.get('content-type')||''))throw Error('Private cabin '+r.status)
  data=await podLoader().parseAsync(await r.arrayBuffer(),'')
 }else data=await podLoader().loadAsync(CX[i===8?'cutlass.glb':i+'.glb'])
 if(i===9){
  const clip=data.animations.find(a=>a.name==='Lamp_Loop')
  if(clip){luxLamps=new T.AnimationMixer(data.scene);luxLamps.clipAction(clip).play()}
 }
 return data.scene
 })().catch(err=>{waiting[i]=null;throw err})
 return waiting[i]
}
async function hulls(){
 await Promise.all([0,1,2,3].map(async i=>{
 const ship=ships[i]
 if(ship.userData.loaded)return
 const model=await getAsset(i===3?8:i),box=new T.Box3(),thrusters=[]
 model.updateMatrixWorld(true)
 model.traverse(o=>{
 if(!o.isMesh)return
 if(/thrust/i.test(o.material.name)){thrusters.push(o);o.visible=false;return}
 box.expandByObject(o)
 if(o.material.isMeshStandardMaterial){o.material.envMap=studio;o.material.envMapIntensity=1.09}
 })
 let ext=box.getSize(V()),scale=(i===3?luxLength:6.23)/max(ext.x,ext.y,ext.z)
 ship.clear();ship.rotation.x=0
 let mount=group(ship);mount.scale.setScalar(scale);mount.rotation.y=i===3?PI:PI/2
 model.position.sub(box.getCenter(V()));mount.add(model)
 ship.userData.rot=[.34,-.09,-.33,PI][i];ship.userData.alt=1.17+(i===3?luxLength:ext.y*scale)/2
 if(i===3){
  ship.rotation.set(0,PI,PI/2,'YXZ')
  fitExhaust(ship,i)
  powerExhaust(ship,0,1,.28)
  thrusters.push(jets.get(ship).group)
 }
 ship.userData.motor={set visible(on){for(const o of thrusters)o.visible=on}}
 ship.userData.loaded=true;dirty=true
 }))

}
const cabinViews=[
 [[-5,2,-3,-10,2,-10],[-9.74,2.75,-7.46,-10.8,2.2,-9.47],[-8,2,-9,-3,1.9,-16]],
 [[-2.2,3.3,-6,-2.1,4,-27],[-2,9,-10,-4,2,-29],[0,-1.5,9,0,-1,27]],
 [[0,-20,-43,0,-20,-59],[.92,10.97,-47.99,.02,10.27,-51.46],[0,27.4,-45,0,27.5,-58]],
 [[0,3.45,-18.7,0,2.6,-32],[-1.25,10.94,-38.95,-3.04,10.26,-42.1],[4.45,11.12,-24.05,-.9,11.87,-36.65],[2.8,3.6,-.9,-1.6,4.96,-12.5]]
]
let navVersion=0
async function board(i=cabins[selected],h=selected){
 const version=++navVersion
 if(!await allow11(h,i,version)||navVersion!==version)return
 if(!area[5+i]){
 note('正在載入 '+shipNames[i]+' 艙內…')
 try{
 const [model]=await Promise.all([getAsset(i===3?9:3+i),i===1?null:ensureEgg()])
 model.traverse(o=>{if(/collision|invisible|placeholder|light_plane|eggholder/i.test(o.name))o.visible=false})
 let s=new T.Scene();s.background=col(0x112032)
 s.add(model,new T.AmbientLight(0xffffff,3.08))
 if(i!==1){
 const specimen=group(s);eggCopy(specimen)
 specimen.scale.setScalar(i===0?1.24:i===3?1.39:1.92)
 specimen.position.set(...(i===0?[-10.8,1.63,-9.47]:i===3?[-3.04,9.53,-42.1]:[.02,9.38,-51.46]))
 specimen.rotation.y=i===0?.47:i===3?.52:.26
 const [x,y,z]=specimen.position.toArray(),d=i===0?.504:i===3?.6:.82
 cyl(s,gun,x,y+.014,z,d,.046,d,72)
 ring(s,amber,x,y+.038,z,d*.91,.007)
 specimen.position.y+=.037
 ao(s,x,y+.039,z,2*d,2*d)
 }
 area[5+i]=s
 }catch(e){
  if(navVersion===version){
   if(worldLeg&&id<5)resumeCity()
   syncPicker();note('艙內載入失敗，請再試一次')
  }
  return
 }
 }
 if(version===navVersion){
  selected=h;frameLux=h===3;engines=false;$('motor10').textContent='啟動引擎'
  if(!flying&&home===1&&id>=5)loadCraft()
  cabins[selected]=i
  openCabin(i)
 }
}
