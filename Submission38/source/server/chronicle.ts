import type {ReadGateway,WaitUntil} from './gateway.ts';
import type {D1Database} from './d1.ts';
import {API_HEADERS} from './world-api.ts';
import {liveWorld,DAY_MS} from './presence.ts';
import type {WorldState} from '../src/world/model.ts';
// World chronicle (owner decision 2026-12-18, after Primordia's "living worlds"; plan: 規劃_World會長大的家與編年史).
// Every home writes its own history from the IMD network's public record (who is online, how many jobs each seat has
// had accepted), and the town keeps one of its own. Nothing here is simulated: each line is something that happened.
// The 15-minute cron calls recordChronicle after the presence record; the public routes only SELECT. No wallet,
// session, GOLD, staking or payment data is read or written, and no wallet-lock file is involved.

/** The IMD agent network. Other agent networks and NFT collections get their own key when they join the map. */
export const IMD_NETWORK='imd';
export const JOB_TIERS=[1,10,100,1000,10000] as const;
export const STREAK_TIERS=[7,30,100,365] as const;
/** Offline this many whole days, then online again: a 'return' line. Also when a home's lights dim (stage stays). */
export const RETURN_GAP_DAYS=30;
export const TOWN_JOB_TIERS=[10_000,100_000,1_000_000,10_000_000,100_000_000] as const;
export const TOWN_HOME_TIERS=[50,100,200,500,1000,2000] as const;
export const ONLINE_RECORD_STEP=50;
export const EVENTS_KEPT=60;
const CHUNK=200;

export type Story={network:string;token_id:string;owner:string|null;owner_since_day:number;first_day:number;lit:number;last_online_day:number|null;
  active_days:number;streak:number;best_streak:number;job_mark:number;updated_at:number};
export type SeatEvent={network:string;token_id:string;kind:'baseline'|'first-light'|'first-job'|'jobs'|'streak'|'return'|'moved-in';value:number;day:number;at:number;ref:string|null};
export type TownEvent={network:string;kind:'start'|'jobs'|'homes'|'online-record';value:number;day:number;at:number};
export type SeatSighting={network:string;id:string;owner:string|null;online:boolean;accepted:number|null};

export const utcDay=(ms:number)=>Math.floor(ms/DAY_MS);
const tierOf=(n:number|null,tiers:readonly number[])=>n===null?0:tiers.reduce((m,t)=>n>=t?t:m,0);

/** One seat, one cron run: the updated story (null when nothing changed) and the milestones it crossed. Pure. */
export function stepSeat(prev:Story|undefined,seat:SeatSighting,day:number,at:number):{story:Story|null;events:SeatEvent[]}{
  const events:SeatEvent[]=[],ev=(kind:SeatEvent['kind'],value:number,ref:string|null=null)=>events.push({network:seat.network,token_id:seat.id,kind,value,day,at,ref});
  const s:Story=prev?{...prev}:{network:seat.network,token_id:seat.id,owner:seat.owner,owner_since_day:day,first_day:day,lit:0,last_online_day:null,active_days:0,streak:0,best_streak:0,job_mark:0,updated_at:at};
  if(!prev){
    // Seen for the first time with work already done: it was alive before the chronicle began.
    if(seat.accepted!==null&&seat.accepted>0){s.lit=1;s.job_mark=tierOf(seat.accepted,JOB_TIERS);ev('baseline',seat.accepted);}
  }else if(seat.owner&&seat.owner!==prev.owner){
    s.owner=seat.owner;s.owner_since_day=day;if(prev.owner)ev('moved-in',day,seat.owner);
  }
  if(prev&&seat.accepted!==null){
    const mark=tierOf(seat.accepted,JOB_TIERS);
    for(const t of JOB_TIERS)if(t>s.job_mark&&t<=mark)ev(t===1?'first-job':'jobs',t);
    if(mark>s.job_mark)s.job_mark=mark;
  }
  if(seat.online&&s.last_online_day!==day){
    if(!s.lit){s.lit=1;ev('first-light',0);}
    const gap=s.last_online_day===null?null:day-s.last_online_day;
    if(gap!==null&&gap>RETURN_GAP_DAYS)ev('return',day,String(gap-1));
    s.streak=gap===1?s.streak+1:1;s.active_days+=1;s.best_streak=Math.max(s.best_streak,s.streak);s.last_online_day=day;
    if((STREAK_TIERS as readonly number[]).includes(s.streak))ev('streak',s.streak);
  }
  const changed=!prev||(['owner','owner_since_day','lit','last_online_day','active_days','streak','best_streak','job_mark'] as const).some(k=>s[k]!==prev[k]);
  if(changed)s.updated_at=at;
  return {story:changed?s:null,events};
}

/** The town's milestones for this run (INSERT OR IGNORE keeps the first time each was reached). Pure. */
export function townEvents(o:{network?:string;jobs:number|null;homes:number;online:number|null;day:number;at:number}):TownEvent[]{
  const network=o.network??IMD_NETWORK,out:TownEvent[]=[{network,kind:'start',value:0,day:o.day,at:o.at}];
  // Only the highest tier reached: the first run (or a jump past two tiers) writes one line, not a pile of them.
  const jobs=tierOf(o.jobs,TOWN_JOB_TIERS),homes=tierOf(o.homes,TOWN_HOME_TIERS);
  if(jobs)out.push({network,kind:'jobs',value:jobs,day:o.day,at:o.at});
  if(homes)out.push({network,kind:'homes',value:homes,day:o.day,at:o.at});
  if(o.online!==null&&o.online>=ONLINE_RECORD_STEP)out.push({network,kind:'online-record',value:Math.floor(o.online/ONLINE_RECORD_STEP)*ONLINE_RECORD_STEP,day:o.day,at:o.at});
  return out;
}

/** Growth stage 0-6 (plan §4 phase 2): 1 lit, 2 seven days online, 3 100 jobs, 4 a 30-day streak, 5 1,000 jobs,
 *  6 10,000 jobs or 365 days online. Never goes down; a long absence only dims the lights. */
export function stageOf(s:Pick<Story,'lit'|'active_days'|'best_streak'|'job_mark'>):number{
  if(!s.lit)return 0;
  if(s.job_mark>=10000||s.active_days>=365)return 6;
  if(s.job_mark>=1000)return 5;
  if(s.best_streak>=30)return 4;
  if(s.job_mark>=100)return 3;
  if(s.active_days>=7)return 2;
  return 1;
}
export const dimmed=(s:Pick<Story,'lit'|'last_online_day'>,today:number)=>!!s.lit&&(s.last_online_day===null||today-s.last_online_day>RETURN_GAP_DAYS);

const UPSERT_STORIES=`INSERT INTO seat_story(network,token_id,owner,owner_since_day,first_day,lit,last_online_day,active_days,streak,best_streak,job_mark,updated_at)
 SELECT value->>'network',value->>'token_id',value->>'owner',value->>'owner_since_day',value->>'first_day',value->>'lit',value->>'last_online_day',value->>'active_days',
  value->>'streak',value->>'best_streak',value->>'job_mark',value->>'updated_at' FROM json_each(?1) WHERE true
 ON CONFLICT(network,token_id) DO UPDATE SET owner=excluded.owner,owner_since_day=excluded.owner_since_day,lit=excluded.lit,last_online_day=excluded.last_online_day,
  active_days=excluded.active_days,streak=excluded.streak,best_streak=excluded.best_streak,job_mark=excluded.job_mark,updated_at=excluded.updated_at`;
const INSERT_SEAT_EVENTS=`INSERT OR IGNORE INTO seat_chronicle(network,token_id,kind,value,day,at,ref)
 SELECT value->>'network',value->>'token_id',value->>'kind',value->>'value',value->>'day',value->>'at',value->>'ref' FROM json_each(?1)`;
const INSERT_TOWN_EVENTS=`INSERT OR IGNORE INTO town_chronicle(network,kind,value,day,at)
 SELECT value->>'network',value->>'kind',value->>'value',value->>'day',value->>'at' FROM json_each(?1)`;

export type ChronicleRun={seats:number;stories:number;events:number;skipped?:'no-swarm'};
/** What the roster and the swarm summary say about each seat. Presence only from a complete /workers roster (the same
 *  rule as server/presence.ts); owners and job counts only from a swarm summary. */
export function sightings(world:WorldState,swarmFresh:boolean):SeatSighting[]{
  return world.agents.filter(a=>/^(0|[1-9]\d{0,77})$/.test(a.tokenId)).map(a=>({network:IMD_NETWORK,id:a.tokenId,
    owner:swarmFresh&&a.owner?a.owner.toLowerCase():null,
    online:world.completeWorkers&&a.presence==='online',
    accepted:swarmFresh&&a.accepted!==null&&Number.isSafeInteger(a.accepted)&&a.accepted>=0?a.accepted:null}));
}

/** The cron step: read every story (one SELECT), step each seat, write what changed in one transaction. */
export async function recordChronicle(gateway:Pick<ReadGateway,'source'>,db:D1Database,now=Date.now(),waitUntil?:WaitUntil):Promise<ChronicleRun>{
  const [swarm,workers]=await Promise.all([gateway.source('swarm',waitUntil),gateway.source('workers',waitUntil)]);
  // Without a swarm summary there are no owners or job counts: a seat first seen then would start with no history.
  if(swarm.state!=='fresh'||!swarm.data)return {seats:0,stories:0,events:0,skipped:'no-swarm'};
  const world=liveWorld(swarm,workers),day=utcDay(now);
  const rows=(await db.prepare('SELECT * FROM seat_story WHERE network=?1').bind(IMD_NETWORK).all<Story>()).results;
  const prev=new Map(rows.map(r=>[String(r.token_id),r]));
  const stories:Story[]=[],events:SeatEvent[]=[];
  let jobs=0,jobsKnown=false,online=0;
  for(const seat of sightings(world,true)){
    if(seat.accepted!==null){jobs+=seat.accepted;jobsKnown=true;}
    if(seat.online)online++;
    const r=stepSeat(prev.get(seat.id),seat,day,now);
    if(r.story){stories.push(r.story);prev.set(seat.id,r.story);}
    events.push(...r.events);
  }
  const homes=new Set([...prev.values()].filter(s=>s.lit&&s.owner).map(s=>s.owner)).size;
  const town=townEvents({network:IMD_NETWORK,jobs:jobsKnown?jobs:null,homes,online:world.completeWorkers?online:null,day,at:now});
  const chunks=<T,>(list:T[])=>Array.from({length:Math.ceil(list.length/CHUNK)},(_,i)=>list.slice(i*CHUNK,(i+1)*CHUNK));
  await db.batch([
    ...chunks(stories).map(c=>db.prepare(UPSERT_STORIES).bind(JSON.stringify(c))),
    ...chunks(events).map(c=>db.prepare(INSERT_SEAT_EVENTS).bind(JSON.stringify(c))),
    db.prepare(INSERT_TOWN_EVENTS).bind(JSON.stringify(town))]);
  return {seats:prev.size,stories:stories.length,events:events.length};
}

// ---- public read routes -------------------------------------------------------------------------------------------
const SEAT=/^\/api\/world\/chronicle\/seat\/(\d{1,9})$/,HOME=/^\/api\/world\/chronicle\/home\/(0x[\da-fA-F]{40})$/,TOWN='/api/world/chronicle/town';
export type ChronicleDeps={db?:D1Database;now?:()=>number;allow?:()=>Promise<boolean>};
const reply=(status:number,value:unknown,cache=false)=>new Response(JSON.stringify(value),{status,headers:{...API_HEADERS,...cache?{'Cache-Control':'public, max-age=300'}:{}}});
type EventRow={token_id?:string;kind:string;value:number;day:number;at:number;ref?:string|null};
const seatSummary=(s:Story,today:number)=>({seat:String(s.token_id),stage:stageOf(s),dim:dimmed(s,today),firstDay:s.first_day,ownerSinceDay:s.owner_since_day,
  activeDays:s.active_days,streak:s.last_online_day!==null&&today-s.last_online_day<=1?s.streak:0,bestStreak:s.best_streak,jobMark:s.job_mark});
const event=(e:EventRow)=>({...(e.token_id!==undefined?{seat:String(e.token_id)}:{}),kind:e.kind,value:Number(e.value),day:Number(e.day),at:Number(e.at),...(e.ref?{ref:e.ref}:{})});

/** Null when the path is not a chronicle route. Read only. */
export async function handleChronicle(request:Request,deps:ChronicleDeps):Promise<Response|null>{
  const path=new URL(request.url).pathname,seat=SEAT.exec(path),home=HOME.exec(path);
  if(!seat&&!home&&path!==TOWN)return null;
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response(JSON.stringify({error:'METHOD_NOT_ALLOWED'}),{status:405,headers:{...API_HEADERS,Allow:'GET, HEAD'}});
  try{
    if(deps.allow&&await deps.allow()===false)return reply(429,{error:'RATE_LIMITED'});
    const today=utcDay((deps.now??Date.now)());
    if(!deps.db)return reply(200,{enabled:false,today},true);
    const db=deps.db;
    if(seat){
      const s=await db.prepare('SELECT * FROM seat_story WHERE network=?1 AND token_id=?2').bind(IMD_NETWORK,seat[1]).first<Story>();
      if(!s)return reply(200,{enabled:true,today,seat:null,events:[]},true);
      const ev=(await db.prepare('SELECT kind,value,day,at,ref FROM seat_chronicle WHERE network=?1 AND token_id=?2 ORDER BY at DESC,kind LIMIT ?3').bind(IMD_NETWORK,seat[1],EVENTS_KEPT).all<EventRow>()).results;
      return reply(200,{enabled:true,today,seat:seatSummary(s,today),events:ev.map(event)},true);
    }
    if(home){
      const owner=home[1].toLowerCase();
      const seats=(await db.prepare('SELECT * FROM seat_story WHERE owner=?1 AND network=?2 ORDER BY length(token_id),token_id').bind(owner,IMD_NETWORK).all<Story>()).results;
      // Only what happened while this owner held each seat (a seat's earlier homes keep their own lines).
      const ev=seats.length?(await db.prepare(`SELECT c.token_id,c.kind,c.value,c.day,c.at,c.ref FROM seat_chronicle c JOIN seat_story s ON s.network=c.network AND s.token_id=c.token_id
        WHERE s.owner=?1 AND s.network=?2 AND c.day>=s.owner_since_day ORDER BY c.at DESC,c.token_id,c.kind LIMIT ?3`).bind(owner,IMD_NETWORK,EVENTS_KEPT).all<EventRow>()).results:[];
      const summaries=seats.map(s=>seatSummary(s,today));
      return reply(200,{enabled:true,today,home:seats.length?{stage:Math.max(0,...summaries.map(s=>s.stage)),dim:summaries.every(s=>s.dim||s.stage===0),
        sinceDay:Math.min(...seats.map(s=>s.owner_since_day)),seats:summaries}:null,events:ev.map(event)},true);
    }
    const ev=(await db.prepare('SELECT kind,value,day,at FROM town_chronicle WHERE network=?1 ORDER BY at DESC,kind LIMIT ?2').bind(IMD_NETWORK,EVENTS_KEPT).all<EventRow>()).results;
    const t=await db.prepare('SELECT COUNT(*) seats,SUM(lit) lit,SUM(CASE WHEN last_online_day=?1 THEN 1 ELSE 0 END) today,COUNT(DISTINCT CASE WHEN lit=1 THEN owner END) homes FROM seat_story WHERE network=?2').bind(today,IMD_NETWORK).first<{seats:number;lit:number|null;today:number|null;homes:number}>();
    const lit=await db.prepare("SELECT COUNT(*) n FROM seat_chronicle WHERE network=?2 AND kind='first-light' AND day=?1").bind(today,IMD_NETWORK).first<{n:number}>();
    return reply(200,{enabled:true,today,town:{seats:Number(t?.seats??0),lit:Number(t?.lit??0),onlineToday:Number(t?.today??0),homes:Number(t?.homes??0),newLightsToday:Number(lit?.n??0)},events:ev.map(event)},true);
  }catch{return reply(503,{error:'UNAVAILABLE'});}
}
