/** Playability switches (2026-12-20). Every new feature starts off.
 *  The owner turns one on for a release with the build variable VITE_WORLD_PLAY=visit,chronicle;
 *  on a local dev server ?play=visit,chronicle (or ?play=all) tries them without a rebuild. */
export const PLAY_FLAGS=['visit','chronicle','today','badges','folk','houselook','life','commons','furnish','regions'] as const;
export type PlayFlag=typeof PLAY_FLAGS[number];
/** On in every production build (owner, 2026-12-21: 「先上線，但是買房子的功能先關起來」). scripts/deploy.mjs refuses VITE_*
 *  variables, so a release is this committed list; VITE_WORLD_PLAY still adds to it on local builds. houselook added 2026-12-23 (owner: 「房子付費功能打開」): the page shows the looks, and selling still needs the two Worker settings (worker/app.ts houseLookSales). regions (M11 islands, look only; doors not open) added 2026-12-21: 「目前沒有什麼人用，所以可以先不管順序了」. */
export const RELEASED_PLAY:readonly PlayFlag[]=['visit','chronicle','today','badges','folk','houselook','life','commons','furnish','regions'];

export function parsePlay(raw:string|null|undefined):Set<PlayFlag>{
  const out=new Set<PlayFlag>();
  for(const w of (raw??'').split(',').map(s=>s.trim().toLowerCase())){
    if(w==='all')PLAY_FLAGS.forEach(f=>out.add(f));
    else if((PLAY_FLAGS as readonly string[]).includes(w))out.add(w as PlayFlag);
  }
  return out;
}

let on:Set<PlayFlag>|null=null;
export function playOn(f:PlayFlag):boolean{
  if(!on){
    // Outside a Vite build (the node tests) there is no import.meta.env: everything stays off.
    const env=(import.meta as {env?:{VITE_WORLD_PLAY?:string;DEV?:boolean}}).env??{};
    on=parsePlay(env.VITE_WORLD_PLAY);
    if(env.DEV!==undefined)RELEASED_PLAY.forEach(x=>on!.add(x));   // a Vite build (not the node tests)
    if(env.DEV&&typeof location!=='undefined')parsePlay(new URLSearchParams(location.search).get('play')).forEach(x=>on!.add(x));
  }
  return on.has(f);
}
