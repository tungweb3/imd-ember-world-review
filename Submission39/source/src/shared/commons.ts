// 社群文明與鄰居祝福 (town commons; migrations/0028, server/commons.ts). Shared by the Worker and the page.
// A project is built by signed-in wallets, one brick a day each. The goal is a count of bricks, nothing else:
// no GOLD, no token, nothing bought. Blessings are four preset lines, never free text.
export type TownProject={id:string;zh:string;en:string;noteZh:string;noteEn:string;goal:number};
export const TOWN_PROJECTS:readonly TownProject[]=[
  {id:'harborlight',zh:'河口燈塔',en:'Harbor lighthouse',noteZh:'在河口蓋一座燈塔，替之後出海的船指路。',noteEn:'A lighthouse at the river mouth, to guide the boats that will one day sail out.',goal:300}];
export const townProject=(id:unknown)=>TOWN_PROJECTS.find(p=>p.id===id)??null;
export type Blessing={kind:1|2|3|4;zh:string;en:string};
export const BLESSINGS:readonly Blessing[]=[
  {kind:1,zh:'願你家的燈一直亮著',en:'May your lamp stay lit'},{kind:2,zh:'這個家佈置得真好',en:'What a lovely home'},
  {kind:3,zh:'謝謝你的守印者',en:'Thank you to your guardians'},{kind:4,zh:'路過，來打聲招呼',en:'Just passing by to say hello'}];
export const blessing=(kind:unknown)=>BLESSINGS.find(b=>b.kind===kind)??null;
/** A wallet may bless this many different homes in one Taipei day. */
export const BLESS_PER_DAY=10;
/** The calendar day in Taipei (UTC+8, no daylight saving), as YYYY-MM-DD. */
export const taipeiDay=(now:number)=>new Date(now+8*3600000).toISOString().slice(0,10);
