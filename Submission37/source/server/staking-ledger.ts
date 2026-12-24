import {economyAddress,ECONOMY_DAY_MS,ECONOMY_RULE,ECONOMY_SHARE_TOKENS,type EconomyConfig} from './economy-config.ts';
import {miningRate} from '../src/world/miningRules.ts';
import {API_HEADERS} from './world-api.ts';
import type {D1Database} from './d1.ts';
// Staking transparency (owner decision 2026-12-06, after Qubit Cats' Registry): a public page of the staking rules and
// live totals, and a "sealed miner" badge for a wallet that has never withdrawn since it first staked. Read only: this
// file only SELECTs the finalized economy ledger the indexer already wrote. It never writes, never reads a session,
// never touches GOLD balances, orders, checkouts or the staking/payment contracts, and changes no wallet-lock file.
// Everything it shows is already public on Ethereum; the page lists totals, never a list of wallets.

const REGISTRY='/api/world/staking-ledger';
const BADGE=/^\/api\/world\/staking-badge\/(0x[\da-fA-F]{40})$/;
export const STAKING_LEDGER_DAYS=14;
export type StakingLedgerDeps={db?:D1Database;config:()=>Promise<EconomyConfig|null>;now?:()=>number;allow?:()=>Promise<boolean>};
export type StakingBadge={tier:'small'|'medium'|'large';sealed:boolean;sinceMs:number;days:number};

const reply=(status:number,value:unknown,cache=false)=>new Response(JSON.stringify(value),{status,headers:{...API_HEADERS,...cache?{'Cache-Control':'public, max-age=60'}:{}}});
const num=(v:unknown)=>{const n=Number(v??0);return Number.isSafeInteger(n)&&n>=0?n:0;};

/** Null when the path is not a staking-ledger route. */
export async function handleStakingLedger(request:Request,deps:StakingLedgerDeps):Promise<Response|null>{
  const path=new URL(request.url).pathname,badge=BADGE.exec(path);
  if(path!==REGISTRY&&!badge)return null;
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response(JSON.stringify({error:'METHOD_NOT_ALLOWED'}),{status:405,headers:{...API_HEADERS,Allow:'GET, HEAD'}});
  try{
    if(deps.allow&&await deps.allow()===false)return reply(429,{error:'RATE_LIMITED'});
    const config=await deps.config().catch(()=>null);
    if(!deps.db||!config)return reply(200,badge?{badge:null}:{enabled:false},true);
    const now=(deps.now??Date.now)();
    return badge?reply(200,{badge:await stakingBadge(deps.db,config,badge[1],now)},true):reply(200,await stakingLedger(deps.db,config,now),true);
  }catch{return reply(503,{error:'UNAVAILABLE'});}
}

/** The wallet's miner as the finalized ledger sees it; sealed = nothing withdrawn from any of its positions, ever. */
export async function stakingBadge(db:D1Database,config:EconomyConfig,address:string,now:number):Promise<StakingBadge|null>{
  const wallet=economyAddress(address);
  const r=await db.prepare('SELECT MIN(deposited_ms) since,SUM(remaining_shares) shares,SUM(initial_shares-remaining_shares) taken FROM economy_positions WHERE config_id=?1 AND wallet=?2')
    .bind(config.id,wallet).first<{since:number|null;shares:number|null;taken:number|null}>();
  const shares=num(r?.shares);if(!r||r.since===null||shares===0)return null;
  const tier=miningRate(BigInt(shares)).tier;if(tier==='none')return null;
  const since=num(r.since);
  return {tier,sealed:num(r.taken)===0,sinceMs:since,days:Math.max(0,Math.floor((now-since)/ECONOMY_DAY_MS))};
}

export async function stakingLedger(db:D1Database,config:EconomyConfig,now:number){
  const id=config.id;
  // One D1 batch: totals, tiers and GOLD come from the same snapshot of the ledger.
  const [totals,miners,gold,days,chain]=await db.batch([
    db.prepare('SELECT COALESCE(SUM(remaining_shares),0) shares,COALESCE(SUM(initial_shares),0) ever,COUNT(*) positions FROM economy_positions WHERE config_id=?1').bind(id),
    db.prepare(`SELECT COALESCE(SUM(s>=1 AND s<10),0) small,COALESCE(SUM(s>=10 AND s<100),0) medium,COALESCE(SUM(s>=100),0) large,COALESCE(SUM(taken=0),0) sealed
      FROM (SELECT SUM(remaining_shares) s,SUM(initial_shares-remaining_shares) taken FROM economy_positions WHERE config_id=?1 GROUP BY wallet HAVING s>0)`).bind(id),
    // References are "<configId>:<day>:<wallet>". A range, not LIKE: D1 refuses a LIKE pattern as long as the 64-character
    // config id ("LIKE or GLOB pattern too complex"); ';' is the character right after ':'.
    db.prepare("SELECT COALESCE(SUM(delta),0) gold FROM economy_gold_journal WHERE kind='utc-reward' AND reference>=?1 AND reference<?2").bind(id+':',id+';'),
    db.prepare(`SELECT day_ms day,SUM(CAST(credit_gold AS INTEGER)) gold,COUNT(*) miners FROM economy_mining_accruals WHERE config_id=?1 AND day_ms>=?2
      GROUP BY day_ms ORDER BY day_ms DESC LIMIT ${STAKING_LEDGER_DAYS}`).bind(id,Math.floor(now/ECONOMY_DAY_MS)*ECONOMY_DAY_MS-STAKING_LEDGER_DAYS*ECONOMY_DAY_MS),
    db.prepare('SELECT last_block block,through_ms through,halted_reason IS NOT NULL halted FROM economy_chain_state WHERE config_id=?1').bind(id),
  ]);
  const t=totals.results[0] as Record<string,unknown>|undefined,m=miners.results[0] as Record<string,unknown>|undefined,c=chain.results[0] as Record<string,unknown>|undefined;
  const shares=num(t?.shares);
  return {enabled:true,
    rules:{chainId:config.chainId,token:config.token,stakingContract:config.stakingContract,paymentContract:config.paymentContract,treasury:config.treasury,
      deploymentBlock:config.deploymentBlock,shareTokens:ECONOMY_SHARE_TOKENS,rule:ECONOMY_RULE,goldTransferable:false,
      tiers:[{tier:'small',shares:1,bonusPercent:0},{tier:'medium',shares:10,bonusPercent:10},{tier:'large',shares:100,bonusPercent:20}],
      miningFromMs:config.mining?.effectiveDayMs??null},
    live:{stakedShares:shares,stakedTokens:String(BigInt(shares)*BigInt(ECONOMY_SHARE_TOKENS)),positions:num(t?.positions),everShares:num(t?.ever),
      miners:{small:num(m?.small),medium:num(m?.medium),large:num(m?.large)},sealed:num(m?.sealed),goldIssued:num((gold.results[0] as Record<string,unknown>|undefined)?.gold),
      days:(days.results as Record<string,unknown>[]).map(d=>({dayMs:num(d.day),gold:num(d.gold),miners:num(d.miners)})),
      ledger:c?{block:num(c.block),throughMs:num(c.through),halted:!!c.halted}:null},
    atMs:now};
}
