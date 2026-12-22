let upper=false,liftTrip=null,portrait=false,wide=false,guided=false,guideIndex=0,atlasAngle=0,atlasLift=.32,atlasDist=164,firstLook=true
const pilot=visitor(),keys=new Set(),stick=new T.Vector2(),nav=['a','c','lab','hangar','city'],player=pilot.root.position
let id=0,current=A,clock=0,dirty=true,active=false,egg=-1,yaw=0,pitch=.22,zoom=5.2,stepSpeed=0,grab=null,timer,previous=-1,context='',home=1,shot=0
const distance=(x,z)=>hypot(x-player.x,z-player.z)
const smooth=(v,b,k)=>v+(b-v)*k
function note(s){
 $('note').textContent=s;$('note').classList.add('on')
 clearTimeout(timer);timer=setTimeout(()=>$('note').classList.remove('on'),2200)
}
function resize(){
 R.setPixelRatio(min(devicePixelRatio,1.6,1800/max(innerWidth,innerHeight)));R.setSize(innerWidth,innerHeight,false)
 camera.aspect=innerWidth/innerHeight;camera.fov=wide&&camera.aspect<1.23?2*Math.atan(.50/camera.aspect)*180/PI:wide?45:camera.aspect<.85?76:id>=5?(shot===1&&id!==6?51:74):flying?63:58;camera.updateProjectionMatrix()
}
function changeView(on){
 vista=on
 pilot.root.visible=!on
 $('vista').textContent=on?'回到角色':'觀景窗'
 $('vista').classList.toggle('active',on)
}
$('vista').onclick=()=>{scanning=false;inspect(false);clearInput();changeView(!vista);context='';hud()}
function syncUI(){
 if(vista)changeView(false)
 portrait=false;$('front').textContent='看角色';$('mission').hidden=false
 const inside=id>=5
 $('wide').hidden=inside||flying;controls.enabled=inside;controls.enableZoom=false;controls.maxPolarAngle=2.9;controls.minDistance=.12
 $('inside').hidden=!inside;$('air').hidden=!flying||inside;$('buttons').hidden=inside||flying;$('turn').hidden=$('stick').hidden=$('hint').hidden=inside||flying
 $('podPicker').hidden=!inside
 $('back').textContent=flying?'回到飛行':'出艙'
 syncPicker()
 $('character').hidden=$('front').hidden=inside||flying
 $('dusk').hidden=inside;$('port').hidden=flying
 document.querySelector('nav').hidden=flying
 nav.forEach((n,i)=>$(n).classList.toggle('active',i===(inside?home:id)))
 $('note').classList.remove('on');context='';resize()
}

const starts=[[-78,0,-PI/2],[34,3,0],[-19,0,-PI/2],[57,32,0],[34,-17.7,0]]
const itinerary=[[-60,0],[-42,0],[-25,0],[-7,0],[13,0],[34,1],[40,0],[40,-15],[34,-20],[34,-27],[34,-19],[28,-16],[28,-4],[34,2],[34,33],[57,33],[81.5,33]]
function where(x,z){
 if(x<-28)return 0
 if(x<12)return 2
 if(z>=12&&x>=37&&x<77)return 3
 if(z<=-16)return 4
 return 1
}
function heightAt(x,z){
 if(upper)return 13
 if(min(hypot(x-22.25,z+9.8),hypot(x-45.75,z+9.8))<5)return .096
 if(hypot(x-portX,z-portZ)<=5.22)return .16
 if(x>77&&abs(z-portZ)<2.2)return .06
 if(x>38.6&&z>14&&z<27.9)return .036
 let d=hypot(x-34,z+4.4)
 return d<3.97?.41:d<4.25?.27:d<4.5?.13:.01
}
function arrive(zone,x,z,heading){

 if(loaded&&aircraft.userData.index!==selected)loadCraft()
 liftTrip=null;upper=false;scanning=false;id=zone;current=C;navVersion++;previous=-1;grab=null;stepSpeed=0
 frameLux=selected===3&&(zone===3||zone===1)
 C.add(pilot.root);pilot.root.visible=true;pilot.root.rotation.y=yaw=heading;pitch=zone===4?.065:.16
 player.set(x,heightAt(x,z),z);wide=false;guided=false;syncUI();hud()
}
function reset(i){
 if(flying)return
 firstLook=false;clearInput();arrive(i,...starts[i])
}
function outdoor(){
 if(flying)return
 clearInput()
 if(loaded)loadCraft()
 firstLook=false;arrive(1,81.6,portZ,-PI/2);if(selected===3)pitch=.46
}
let scenic=0,frameLux=false
const overlooks=[[3,4,-2,159,-.151,.265],[34,19,-27,94,-.37,.185],[-7,-4,9,66,-.26,.232]]
function setOverlook(index){
 scenic=index;[, , , atlasDist,atlasAngle,atlasLift]=overlooks[scenic]
 $('overlook').textContent=['建築近景','岩岸近景','返回全景'][index]
}
$('overlook').onclick=()=>setOverlook((scenic+1)%3)
function panorama(on){
 if(flying||id>=5||liftTrip)return
 clearInput();guided=false;portrait=false;wide=on;firstLook=false
 setOverlook(0)
 syncUI();hud()
}
$('wide').onclick=()=>panorama(!wide)
$('start').onclick=()=>panorama(false)
$('walkLabel').onclick=()=>{
 if(guided){guided=false;return}
 reset(0)
 guideIndex=0;guided=true
}
const hullPick=$('podHull'),cabinPick=$('podCabin')
for(const [i,name] of shipNames.entries()){
 hullPick.add(new Option(name,String(i)))
 cabinPick.add(new Option(name,String(i)))
}
function syncPicker(){
 label11()
 hullPick.value=String(selected);hullPick.disabled=flying
 cabinPick.value=String(cabins[selected])
}
hullPick.onchange=()=>choose(Number(hullPick.value))
cabinPick.onchange=async()=>{
 const i=Number(cabinPick.value)
 if(id>=5){syncPicker();void board(i)}
 else{
  syncPicker()
  const v=++navVersion
  if(await allow11(0,i,v)&&v===navVersion){cabins[selected]=i;syncPicker()}
 }
}
function openCabin(i){
 if(id<5)home=id
 id=5+i;current=area[id];pilot.root.visible=false;clearInput()
 $('cloud6').style.opacity=0
 $('outbound').hidden=flying||home!==3&&(home!==1||distance(portX,portZ)>8);$('second').textContent=i===1?'展廳':'孵化台';$('third').textContent=['休息區','傳送廊','頂層','天窗廳'][i]
 $('fourth').hidden=i!==3;$('first').textContent=i===3?'會客廳':'主艙';syncUI();cabinView(0)
}
function cabinView(j){
 shot=j;resize()
 const v=cabinViews[id-5][j]
 camera.position.set(...v.slice(0,3));controls.target.set(...v.slice(3))
 const dir=V().subVectors(controls.target,camera.position).normalize();controls.target.copy(camera.position).addScaledVector(dir,.2)
 controls.update();['first','second','third','fourth'].forEach((k,i)=>$(k).classList.toggle('active',i===j))
 $('prompt').textContent=shipNames[id-5]+(flying?'　·　航程暫停':'　·　拖曳環視')
}
function exitCabin(){
 id=home;current=C;pilot.root.visible=!flying;navVersion++;syncUI();hud()
 if(worldLeg)resumeCity()
}
async function choose(n){
 if(!loaded||flying)return
 const next=(n+shipNames.length)%shipNames.length
 if(id>=5){syncPicker();return board(cabins[next],next)}
 $('note').classList.remove('on')
 selected=next
 frameLux=selected===3
 engines=false;$('motor10').textContent='啟動引擎';navVersion++
 if(id===1){loadCraft();pitch=selected===2?.22:.39}
 context='';hud()
}

let choice='',scanning=false,scanT=0
function hud(){
 if(id>=5)return
 if(flying){C.fog.density=.0033;$('prompt').textContent=shipNames[selected]+'　·　'+flightLabel;return}
 let text='',button='',ship=false,ride=false
 choice=''
 const field=distance(portX,portZ)<=8
 const target=player.x<12?[max(-39,player.x+13),0,player.x<-47?'冰谷晶體':player.x<-28?'研究長廊':'研究庭園']:id===4?[34,-29,'雲端拱廊']:player.z>10?[portX,portZ,'起降坪']:[34,-4.4,'孵化庭園']
 const [x,z,name]=target,a=Math.atan2(player.x-x,player.z-z)-yaw
 const arrow=['↑','↖','←','↙','↓','↘','→','↗'][(Math.round(a*4/PI)%8+8)%8]
 text=arrow+'　'+name
 if(distance(-42,-4.3)<7.6){choice='crystal';button=active?'':'點亮晶體';text=active?'晶體已亮起　·　往長廊前進':'冰川聖域'}
 if(id===2){choice='switch';button=desert?'切回山谷':'紅岩景觀'}
 if(distance(-7,-2.51)<4.35&&!vista){choice='scan';button=scanning?'看向前方':'眺望瀑布';text='研究長廊　·　冰瀑觀測台'}
 if(sourceEgg&&distance(34,-4.4)<8.4){choice='egg';button='喚醒孵化蛋';text='研究庭園　·　Animus'}
 if(min(distance(22.25,-9.8),distance(45.75,-9.8))<4.92){text='研究庭園　·　花亭';button='';choice=''}
 if(id===4){
 if(!upper){choice='findLift';button='前往升降台'}
 if(upper)text='空中連橋　·　走到光圈可下樓'
 else text=player.x<34?'左側光圈　·　景觀升降台':'右側光圈　·　景觀升降台'
 if(min(distance(25,-32),distance(43,-32))<2.53){choice='lift';button=upper?'返回街道':'前往空中連橋'}
 if(liftTrip){button='';choice='';text='景觀升降台'}
 }
 if(id===4&&!upper&&!liftTrip&&distance(34,-27)<5.7){
  text='CLONEX　·　NFT 展示館';choice='museum';button='進入展示館'
 }
 if(id===3){
 let nearby=ships.findIndex(s=>distance(s.position.x+hx,s.position.z+hz)<5.82)
 if(nearby>=0&&previous!==nearby){selected=nearby;engines=false;$('motor10').textContent='啟動引擎';navVersion++}
 previous=nearby
 ship=true;choice='ship';ride=true;button='進入艙內'
 text=shipNames[selected]+'　·　Exodus 機庫'
 }
 if(field){ship=true;ride=true;choice='ship';button='進入艙內';text=shipNames[selected]+'　·　戶外起降坪'}
 if(ship&&!loaded){text='正在準備飛船…';button='';ship=ride=false}
 if(wide){text=innerWidth<700?'極光谷　·　拖曳環視':'極光谷　·　拖曳環視，滾輪縮放';button='';ship=ride=false;choice=''}
 if(guided){text=['冰川聖域','研究庭園','研究長廊','Exodus 機庫','未來城'][id]+'　·　沿路導覽';button='';ship=ride=false;choice=''}
 $('vista').hidden=id!==2||wide||guided
 if(vista)text=desert?'研究長廊　·　紅岩研究站':'研究長廊　·　極光谷'
 const key=[text,button,ship,ride,wide,guided,id].join('/')
 $('motor10').hidden=!ship||id!==3||selected!==3
 if(key===context)return
 $('podPicker').hidden=!ship
 if(ship)syncPicker()
 context=key;$('prompt').textContent=text;$('use').hidden=!button;$('use').textContent=button
 $('ride').hidden=!ride;$('ride').textContent=parent===window?'搭船巡航':'飛往主城'
 $('prev').hidden=$('next').hidden=!ship
 $('wide').hidden=wide;$('wide').classList.toggle('active',wide);$('wide').textContent=wide?'回到角色':'全景'
 $('overlook').hidden=!wide;$('start').hidden=!wide;$('start').textContent=firstLook?'開始漫遊':'回到角色'
 $('walkLabel').hidden=!wide&&!guided&&distance(-78,0)>2.5
 $('walkLabel').textContent=guided?'自由行走':'沿路導覽'
 for(let n of ['front','turn','hint','stick'])$(n).hidden=wide
 $('port').classList.toggle('active',field&&!wide);nav.forEach((n,i)=>$(n).classList.toggle('active',!field&&!wide&&i===id))
}
function action(){
 if(wide)return panorama(false)
 if(guided){guided=false;return}
 if(flying){if(id>=5)exitCabin();else board();return}
 if(portrait){inspect(false);return}
 if(id>=5)return exitCabin()
 if(choice==='museum')return openMuseum()
 if(choice==='findLift'){arrive(4,player.x<34?25:43,-30.55,0);return}
 if(choice==='lift'){
 clearInput();liftTrip={x:player.x<34?25:43,from:player.y,to:upper?0:13,at:clock}
 player.set(liftTrip.x,player.y,-32);yaw=PI;pilot.root.rotation.y=yaw;pitch=upper?.16:.46
 }
 else if(choice==='ship'&&loaded){board()}
 else if(choice==='egg')hatch((egg+1)%3)
 else if(choice==='switch'){desert=!desert}
 else if(choice==='scan'){scanning=!scanning;yaw=scanning?0:-PI/2;pitch=scanning?.09:.17}
 else if(choice==='crystal'){active=true;note('冰谷晶體已啟動')}
 hud()
}
function hatch(i){egg=i;note('第 '+(i+1)+' 艙已亮起')}
function clearInput(){
 keys.clear();stick.set(0,0);grab=null;$('stick').firstElementChild.style.transform=''
}

function valid(x,z){
 if(upper)return x>22.44&&x<45.56&&z>-33.84&&z< -30.16
 if(!(x>=-81.9&&x< -28&&abs(z)<(abs(x+65)<1.41?1.97:3.24)||
 x>=-28&&x<=12&&abs(z)<2.135||
 x>=12&&x<=68.4&&z>=-49.4&&z<=10.61||
 x>=27.86&&x<=77.61&&z>=10&&z<=37.52||
 x>=77&&x<=84&&abs(z-portZ)<1.63||
 hypot(x-portX,z-portZ)<4.97))return false
 for(const [bx,bz,r]of solid)if(hypot(x-bx,z-bz)<r)return false
 for(const [l,r,b,t]of walls)if(x>=l&&x<=r&&z>=b&&z<=t)return false
 return true
}
function move(dt){
 if(liftTrip){
 const f=clamp((clock-liftTrip.at)/1.85,0,1)
 player.y=smooth(liftTrip.from,liftTrip.to,f*f*(3-2*f));liftDeck.position.set(player.x,player.y-.081,-32)
 pilot.animate(clock,dt,0)
 if(f>=1){upper=!upper;liftTrip=null;liftDeck.position.y=-30;if(!upper)player.z=-30.81}
 return
 }
 const left=keys.has('q')-keys.has('e')
 yaw+=left*dt*1.96
 let f=keys.has('w')-keys.has('s')-stick.y,h=keys.has('d')-keys.has('a')+stick.x
 if(f||h||left){frameLux=false;if(vista)changeView(false);guided=false;scanning=false;if(portrait)inspect(false)}
 let magnitude=hypot(f,h),v=(keys.has('shift')?8.6:4.65)*dt/max(1,magnitude)
 let dx=(cos(yaw)*h-sin(yaw)*f)*v,dz=(-sin(yaw)*h-cos(yaw)*f)*v
 if(guided){
 const [gx,gz]=itinerary[guideIndex],d=distance(gx,gz),dir=Math.atan2(player.x-gx,player.z-gz)
 if(d<.24){guideIndex++;if(guideIndex===itinerary.length){guided=false;note('已抵達起降坪')}}
 else{
 let delta=dir-yaw;yaw+=Math.atan2(sin(delta),cos(delta))*(1-Math.exp(-dt*4.7))
 dx=-sin(dir)*min(d,dt*5.45);dz=-cos(dir)*min(d,dt*5.45);magnitude=1
 }
 }
 if(magnitude>.03){
 let a=Math.atan2(-dx,-dz)-pilot.root.rotation.y
 pilot.root.rotation.y+=Math.atan2(sin(a),cos(a))*(1-Math.exp(-dt*16))
 }
 let x=player.x,z=player.z,n=max(1,Math.ceil(hypot(dx,dz)/.18))
 for(let i=0;i<n;i++){
 if(valid(x+dx/n,z))x+=dx/n
 if(valid(x,z+dz/n))z+=dz/n
 }
 stepSpeed=dt>0?hypot(x-player.x,z-player.z)/dt:0
 player.set(x,smooth(player.y,heightAt(x,z),1-Math.exp(-dt*24)),z)
 let zone=where(x,z)
 if(zone!==id){scanning=false;frameLux=false;
 id=zone;previous=-1;navVersion++;engines=false

 if(id!==3&&loaded&&aircraft.userData.index!==selected)loadCraft()
 }
 pilot.animate(clock,dt,stepSpeed)
}
function follow(){
 C.fog.density=wide?.00235:.0039
 if(wide){
 const d=atlasDist*clamp(1.68/camera.aspect,.87,1.4)
 const [cx,cy,cz]=overlooks[scenic]
 camera.position.set(cx+d*cos(atlasLift)*sin(atlasAngle),cy+2+d*sin(atlasLift),cz+d*cos(atlasLift)*cos(atlasAngle))
 camera.lookAt(cx,cy,cz);return
 }
 if(vista){
 camera.position.set(-21.86,1.32,2.73)
 camera.lookAt(-21.86+(camera.aspect<1?5.8:3.96),1.92,-3.28);return
 }
 if(frameLux&&!portrait&&selected===3&&(id===3||distance(portX,portZ)<8)){
  const bay=id===3,cx=bay?hx+ships[3].position.x:portX,cz=bay?hz:portZ
  const d=camera.aspect<.85?bay?23.8:20:bay?30.5:24
  const az=bay?-.17:-1.1
  camera.position.set(cx+d*sin(az),bay?12:10,cz+d*cos(az))
  camera.lookAt(cx,camera.aspect<.85?6.15:bay?7.31:6,cz);return
 }
 const a=portrait?pilot.root.rotation.y+PI:yaw,x=sin(a),z=cos(a),p=player
 let d=portrait?3.02:zoom*(camera.aspect<.83?1.16:1)
 for(let i=.24;i<=d;i+=.16){
 const px=p.x+x*i,pz=p.z+z*i
 if(upper||liftTrip){if(pz< -36.44||px<20||px>48){d=max(1,i-.22);break}continue}
 if(px<-83.45||px>-29&&px<13&&abs(pz)>2.69||px>37.97&&px<76&&pz>14&&pz<27.5&&p.z<14||
 walls.some(([l,r,b,t])=>px>l&&px<r&&pz>b&&pz<t)||solid.some(([bx,bz,rad])=>(rad>1||rad===.62)&&hypot(px-bx,pz-bz)<rad-.14)){
 d=max(.75,i-.25);break
 }
 }
 if(min(distance(22.25,-9.8),distance(45.75,-9.8))<10)d=min(d,2.52/max(.1,Math.tan(pitch)))
 if(scanning&&id===2&&choice==='scan'&&!portrait){camera.position.set(p.x,2.45,-2.68);camera.lookAt(-8,3.4,-26);return}
 if(portrait){
 camera.position.set(p.x+x*d,p.y+1.28,p.z+z*d);camera.lookAt(p.x,p.y+(d<2.3?1.68:1.1),p.z);return
 }
 const near=max(0,2.62-d),rise=near*.4
 if(camera.aspect<1&&selected===3&&(id===3||distance(portX,portZ)<8)){
  camera.fov=max(76,2*Math.atan(.48/camera.aspect)*180/PI)
  camera.updateProjectionMatrix()
 }else if(camera.aspect<1&&camera.fov>76)resize()
 const aim=upper||liftTrip?-.23:id===4?.98:id===3?.44:distance(portX,portZ)<8?.71:.19
 const height=p.y+1.38+d*Math.tan(pitch)+rise+aim*.48
 camera.position.set(p.x+x*d,p.x>-30&&p.x<14?min(4,height):height,p.z+z*d)
 camera.lookAt(p.x-x*1.7,p.y+1.36+rise*.47+aim,p.z-z*1.7)
}
function pointerHit(e){
 if(id>=5||flying||wide||guided||liftTrip)return
 const ray=new T.Raycaster()
 ray.setFromCamera({x:2*e.clientX/innerWidth-1,y:1-2*e.clientY/innerHeight},camera)
 if(id===1){
 const i=capsules.findIndex(o=>o.shell&&ray.intersectObject(o.shell).length)
 if(i>=0)return hatch(i)
 if(loaded&&ray.intersectObject(aircraft,true).length){if(distance(portX,portZ)<7.95)board();else note('走近飛船即可搭乘');return}
 }
 if(id===3&&loaded){
 let hit=ray.intersectObjects(ships,true)[0]
 if(hit){let o=hit.object;while(o&&!ships.includes(o))o=o.parent;if(o){choose(ships.indexOf(o));note(shipNames[selected])}}
 }
 if(id===0&&ray.ray.intersectsSphere(new T.Sphere(V(-42,4,-4.3),1.64))){active=true;note('冰谷晶體已啟動')}
 if(id===2&&ray.ray.intersectsSphere(new T.Sphere(V(-7,.97,-2.51),1.33))){if(choice==="scan")action()}
}
nav.forEach((n,i)=>$(n).onclick=()=>reset(i))
function inspect(on){if(vista)changeView(false);
 guided=false;portrait=on;$('front').textContent=on?'繼續漫遊':'看角色';$('mission').hidden=on
}
$('front').onclick=()=>{if(!museumOpen&&!flying&&!wide&&id<5)inspect(!portrait)}
$('turn').onclick=()=>{frameLux=false;guided=false;inspect(false);yaw+=PI;pilot.root.rotation.y=yaw}
$('port').onclick=outdoor
$('motor10').onclick=()=>{engines=!engines;$('motor10').textContent=engines?'關閉引擎':'啟動引擎'}
$('use').onclick=action
$('prev').onclick=()=>choose(selected-1);$('next').onclick=()=>choose(selected+1)
$('ride').onclick=depart11
$('boardAir').onclick=()=>board()
$('skip').onclick=endFlight
$('outbound').onclick=depart11
$('back').onclick=exitCabin
;['first','second','third','fourth'].forEach((n,i)=>$(n).onclick=()=>cabinView(i))
$('restore').onclick=$('eye').onclick=()=>document.body.classList.toggle('clean')
const key=e=>({ArrowUp:'w',ArrowDown:'s',ArrowLeft:'a',ArrowRight:'d'})[e.key]||e.key.toLowerCase()
addEventListener('keydown',e=>{
 if(e.target instanceof HTMLSelectElement)return
 if(e.ctrlKey||e.metaKey||e.altKey)return
 const k=key(e)
 if(museumOpen){museumKey(e,k);return}
 if(['w','s','a','d','q','e','shift'].includes(k)){e.preventDefault();if(wide)panorama(false);keys.add(k);return}
 if(e.repeat)return
 if(k==='m'&& !flying&&id<5)panorama(!wide)
 if(k==='f')action()
 if(k==='v')$('front').click()
 if(k==='h')$('eye').click()
 if(k==='escape'){if(flying)e.preventDefault();document.body.classList.remove('clean');if(wide)panorama(false);else if(id>=5)exitCabin();else if(flying)endFlight();else if(vista)changeView(false);else if(parent!==window)parent.postMessage('cx-close',location.origin)}
})
addEventListener('keyup',e=>keys.delete(key(e)));addEventListener('blur',clearInput)
canvas.addEventListener('pointerdown',e=>{
 if(museumOpen||id>=5)return
 if(vista)changeView(false);if(portrait)inspect(false);guided=false;scanning=false
 canvas.setPointerCapture(e.pointerId);grab={x:e.clientX,y:e.clientY,yaw:wide?atlasAngle:flying?freeAngle:yaw,pitch:wide?atlasLift:flying?tilt:pitch}
})
canvas.addEventListener('pointermove',e=>{
 if(!grab||id>=5)return
 const dx=e.clientX-grab.x,dy=e.clientY-grab.y
 if(wide){atlasAngle=grab.yaw-dx*.005;atlasLift=clamp(grab.pitch+dy*.004,.13,1.41)}else if(flying){freeAngle=grab.yaw+dx*.007;tilt=clamp(grab.pitch+dy*.005,.12,1.15)}
 else{if(hypot(dx,dy)>5)frameLux=false;yaw=grab.yaw-dx*.005;pitch=clamp(grab.pitch+dy*.004,-.07,.74)}
})
canvas.addEventListener('pointerup',e=>{
 if(grab&&hypot(e.clientX-grab.x,e.clientY-grab.y)<7)pointerHit(e)
 grab=null
})
canvas.addEventListener('pointercancel',()=>grab=null)
canvas.addEventListener('wheel',e=>{if(wide)atlasDist=clamp(atlasDist+e.deltaY*.085,66,211);else if(flying)flightZoom=clamp(flightZoom+e.deltaY*.008,8,16);else{frameLux=false;zoom=clamp(zoom+e.deltaY*.005,3.7,7.3)}},{passive:true})
const pad=$('stick')
function joystick(e){
 if(!pad.hasPointerCapture(e.pointerId))return
 const b=pad.getBoundingClientRect()
 stick.set(e.clientX-b.x-b.width/2,e.clientY-b.y-b.height/2).multiplyScalar(1/35).clampLength(0,1)
 pad.firstElementChild.style.transform='translate('+stick.x*30+'px,'+stick.y*30+'px)'
}
pad.onpointerdown=e=>{pad.setPointerCapture(e.pointerId);joystick(e)}
pad.onpointermove=joystick
pad.onlostpointercapture=()=>{stick.set(0,0);pad.firstElementChild.style.transform=''}
addEventListener('resize',resize)

let last=0
const liftDeck=cyl(C,gun,0,-30,0,1.48,.15)
function draw(now){
 requestAnimationFrame(draw)
 if(document.hidden){last=now;return}
 let dt=min(flying?.35:.16,(now-last)/1000);last=now
 if(!flying||id<5)clock+=dt
 if(museumOpen){galleryDraw(dt);return}
 if(worldLeg&&id<5)return
 if(id===8)luxLamps?.update(dt)
 if(flying&&id<5)fly()
 else if(id<5){if(!wide)move(dt);loadNearby();if(!liftTrip)liftDeck.position.y=-30;follow()}
 if(id<5){
 timeU.value=clock;tick.forEach(fn=>fn(clock))
 if(sourceEgg)capsules.forEach(({shade,light},i)=>{shade.emissiveIntensity=i===egg?.88+.2*sin(clock*2):.085;light.material.opacity=i===egg?.117:.007})
 if(loaded&&!flying)aircraft.position.y=ships[aircraft.userData.index].userData.alt-.49+.07*sin(clock*1.34)
 // Only show one Cutlass when the outdoor pad and the bay are both in view.
 const atPort=!flying&&aircraft.userData.index===3&&id===1&&distance(portX,portZ)<12
 aircraft.visible=flying||aircraft.userData.index!==3||atPort
 ships[3].visible=!(atPort||(flying&&selected===3))
 handlers[3](clock)
 }
 hud();R.render(current,camera);$('fade').classList.add('off')
}
async function init(){
 environment();iceValley();bridge();avenue();hangar();landing();lanterns();nightArt();museumGate()
 // Test the entire walk at a finer resolution than the movement solver.
 let prev=starts[0]
 for(const dest of itinerary){
 const len=hypot(dest[0]-prev[0],dest[1]-prev[1])
 for(let t=0;t<=1;t+=.08/len){
 const x=smooth(prev[0],dest[0],t),z=smooth(prev[1],dest[1],t)
 if(!valid(x,z)){console.error('Guide obstruction',x,z);break}
 }
 prev=dest
 }
 await Promise.all([dress(),...scenicReady])
 // Manual shadows need a first pass even when no garden or ship has been requested.
 R.shadowMap.needsUpdate=true
 const dest=new URLSearchParams(location.search).get('start')||location.hash.slice(1)||'a'
 if(new URLSearchParams(location.search).get('night')==='1')$('dusk').click()
 if(dest==='lux'||dest==='lux-cabin'){selected=3;arrive(3,hx+10.65,29.4,-.37);pitch=.43;firstLook=false}
 else if(dest==='museum'){arrive(4,34,-21.92,0);firstLook=false;openMuseum()}
 else if(['a','c','lab','vista','hangar','city'].includes(dest)){
 reset(dest==='vista'?2:nav.indexOf(dest));if(dest==='vista')changeView(true)
 }else{reset(0);panorama(true);firstLook=true}
 context=''
 requestAnimationFrame(draw)
 $('outbound').textContent='搭船巡航'
 loadNearby()
}
init().catch(e=>{console.error(e);$('fade').textContent='載入失敗 '+e.message})
