import type {D1Database} from './d1.ts';
import {API_HEADERS,LimiterMissing} from './world-api.ts';
import {allowedOrigin,readSession,BODY_LIMIT} from './auth.ts';
import {TOWN_PROJECTS,BLESSINGS,BLESS_PER_DAY,townProject,blessing,taipeiDay} from '../src/shared/commons.ts';
// 社群文明與鄰居祝福 (migrations/0028; src/shared/commons.ts). Site-only records: this file never reads or writes
// GOLD, EMBEO, orders or any control, and nothing here can be bought.
// Routes (worker/app.ts, only when WORLD_COMMONS is 'enabled'):
//   GET  /api/world/commons               public: each project's real brick count, goal and opening time
//   GET  /api/world/commons/mine          signed-in wallet: today's bricks, projects joined, blessings received and sent today
//   POST /api/world/commons/gift          signed-in wallet, same origin: {project} — one brick per project per Taipei day
//   GET  /api/world/commons/home?owner=0x… public: how many of each blessing a home has received
//   POST /api/world/commons/bless         signed-in wallet, same origin: {home,kind} — one per home per day, 10 homes a day
export const COMMONS_PATH='/api/world/commons';
const PATHS=new Map<string,readonly string[]>([[COMMONS_PATH,['GET']],[COMMONS_PATH+'/mine',['GET']],[COMMONS_PATH+'/gift',['POST']],[COMMONS_PATH+'/home',['GET']],[COMMONS_PATH+'/bless',['POST']]]);
export type CommonsDeps={db?:D1Database;now?:()=>number;allow?:(scope:'api'|'home',key:string)=>Promise<boolean>;client?:string};
const reply=(status:number,body:unknown,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...API_HEADERS,'Cache-Control':'no-store',...extra}});
const fail=(status:number,error:string,extra:Record<string,string>={})=>reply(status,{error},extra);
const WALLET=/^0x[0-9a-f]{40}$/;

export type ProjectState={id:string;total:number;goal:number;openedMs:number|null};
export async function projectStates(db:D1Database):Promise<ProjectState[]>{
  const counts=await db.prepare('SELECT project,count(*) n FROM world_project_gifts GROUP BY project').all<{project:string;n:number}>();
  const opened=await db.prepare('SELECT project,opened_ms FROM world_project_openings').all<{project:string;opened_ms:number}>();
  return TOWN_PROJECTS.map(p=>({id:p.id,total:Number(counts.results.find(r=>r.project===p.id)?.n??0),goal:p.goal,openedMs:opened.results.find(r=>r.project===p.id)?.opened_ms??null}));
}
/** One brick today. false: already given today. The opening row is written at most once, when the goal is first met. */
export async function giveBrick(db:D1Database,project:string,wallet:string,now:number):Promise<boolean>{
  const p=townProject(project);if(!p)return false;
  const r=await db.prepare('INSERT OR IGNORE INTO world_project_gifts(project,wallet,day,created_ms) VALUES(?,?,?,?)').bind(p.id,wallet,taipeiDay(now),now).run();
  if(!r.meta.changes)return false;
  await db.prepare('INSERT OR IGNORE INTO world_project_openings(project,total,opened_ms) SELECT ?1,n,?3 FROM (SELECT count(*) n FROM world_project_gifts WHERE project=?1) WHERE n>=?2').bind(p.id,p.goal,now).run();
  return true;
}
export async function homeBlessings(db:D1Database,home:string):Promise<number[]>{
  const rows=await db.prepare('SELECT kind,count(*) n FROM world_home_blessings WHERE home=? GROUP BY kind').bind(home).all<{kind:number;n:number}>();
  return BLESSINGS.map(b=>Number(rows.results.find(r=>r.kind===b.kind)?.n??0));
}
/** 'ok', or why not: SELF (own home), DONE (already blessed this home today), LIMIT (10 homes today). */
export async function bless(db:D1Database,home:string,sender:string,kind:number,now:number):Promise<'ok'|'SELF'|'DONE'|'LIMIT'>{
  if(home===sender)return 'SELF';const day=taipeiDay(now);
  const r=await db.prepare('INSERT OR IGNORE INTO world_home_blessings(home,sender,day,kind,created_ms) SELECT ?1,?2,?3,?4,?5 WHERE (SELECT count(*) FROM world_home_blessings WHERE sender=?2 AND day=?3)<?6')
    .bind(home,sender,day,kind,now,BLESS_PER_DAY).run();
  if(r.meta.changes)return 'ok';
  return await db.prepare('SELECT 1 x FROM world_home_blessings WHERE home=? AND sender=? AND day=?').bind(home,sender,day).first()?'DONE':'LIMIT';
}
async function mine(db:D1Database,wallet:string,now:number){
  const day=taipeiDay(now);
  const gifts=await db.prepare('SELECT project,count(*) n,max(day=?2) today FROM world_project_gifts WHERE wallet=?1 GROUP BY project').bind(wallet,day).all<{project:string;n:number;today:number}>();
  const sent=await db.prepare('SELECT home FROM world_home_blessings WHERE sender=? AND day=?').bind(wallet,day).all<{home:string}>();
  const homes=await db.prepare('SELECT count(DISTINCT home) n FROM world_home_blessings WHERE sender=?').bind(wallet).first<{n:number}>();
  return {projects:await projectStates(db),bricks:Object.fromEntries(TOWN_PROJECTS.map(p=>{const g=gifts.results.find(r=>r.project===p.id);return [p.id,{mine:Number(g?.n??0),today:Number(g?.today??0)===1}];})),
    received:await homeBlessings(db,wallet),blessedToday:sent.results.map(r=>r.home),blessedHomes:Number(homes?.n??0),blessLeft:Math.max(0,BLESS_PER_DAY-sent.results.length)};
}
async function body(request:Request):Promise<Record<string,unknown>|null>{
  if(!/^application\/json\b/i.test(request.headers.get('content-type')??''))return null;
  const text=await request.text();if(text.length>BODY_LIMIT)return null;
  try{const v:unknown=JSON.parse(text);return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;}catch{return null;}
}
export async function handleCommons(request:Request,deps:CommonsDeps):Promise<Response|null>{
  const url=new URL(request.url),path=url.pathname,allowed=PATHS.get(path);if(!allowed)return null;
  if(!allowed.includes(request.method))return fail(405,'METHOD_NOT_ALLOWED',{Allow:allowed.join(', ')});
  const db=deps.db,clock=deps.now??Date.now,write=request.method==='POST',permit=async(scope:'api'|'home')=>!deps.allow||await deps.allow(scope,'commons:'+(deps.client??'unknown'));
  try{
    if(!db)return fail(503,'COMMONS_UNAVAILABLE');
    if(write&&!allowedOrigin(request))return fail(403,'ORIGIN_NOT_ALLOWED');
    if(!await permit(write?'home':'api'))return fail(429,'RATE_LIMITED',{'Retry-After':'60'});
    if(path===COMMONS_PATH)return reply(200,{projects:await projectStates(db)},{'Cache-Control':'public, max-age=60'});
    if(path===COMMONS_PATH+'/home'){const owner=url.searchParams.get('owner')??'';if(!WALLET.test(owner))return fail(400,'BAD_REQUEST');return reply(200,{owner,blessings:await homeBlessings(db,owner)},{'Cache-Control':'public, max-age=60'});}
    const input=write?await body(request):null;
    if(path===COMMONS_PATH+'/gift'&&(!input||Object.keys(input).length!==1||!townProject(input.project)))return fail(400,'BAD_REQUEST');
    if(path===COMMONS_PATH+'/bless'&&(!input||Object.keys(input).length!==2||typeof input.home!=='string'||!WALLET.test(input.home)||!blessing(input.kind)))return fail(400,'BAD_REQUEST');
    const now=clock(),session=await readSession(request,db,now);
    if(typeof session==='string')return fail(401,session==='none'?'AUTH_REQUIRED':session);
    if(path===COMMONS_PATH+'/gift'){const given=await giveBrick(db,input!.project as string,session.address,now);return reply(200,{given,...await mine(db,session.address,now)});}
    if(path===COMMONS_PATH+'/bless'){const result=await bless(db,input!.home as string,session.address,input!.kind as number,now);if(result==='SELF')return fail(400,'OWN_HOME');return reply(200,{result,...await mine(db,session.address,now)});}
    return reply(200,await mine(db,session.address,now));
  }catch(e){return e instanceof LimiterMissing?fail(503,'LIMITER_UNAVAILABLE'):fail(503,'COMMONS_UNAVAILABLE');}
}
