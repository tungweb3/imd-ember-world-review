import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {claimGold,claimWallet,fetchGoldClaims,parseClaimView} from '../src/world/goldClaimsClient.ts';
registerHooks({load(url,context,next){if(!url.startsWith('file:')||!url.endsWith('.tsx'))return next(url,context);const file=fileURLToPath(url);return {format:'module',shortCircuit:true,source:ts.transpileModule(readFileSync(file,'utf8'),{fileName:file,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText};}});
globalThis.location=new URL('https://imdember.com/?lang=zh');globalThis.localStorage={getItem:()=>null,setItem(){}};
const {GoldClaimsView,claimableGold}=await import('../src/world/GoldClaims.tsx'),{LanguageProvider}=await import('../src/world/i18n.tsx');
const ok=(patch={})=>({state:'ok',complete:true,claimable:[],used:[],waiting:[],...patch}),views=(imd=ok(),drip=ok(),rest={})=>({kind:'ok',views:{'imd-agent':imd,'clonex-drip':drip,'clonex':ok(),'azuki-spirit':ok(),'azuki-rare':ok(),'azuki':ok(),...rest}});
const html=(read,patch={},lang='zh')=>{globalThis.location=new URL('https://imdember.com/?lang='+lang);return renderToStaticMarkup(h(LanguageProvider,null,h(GoldClaimsView,{read,busy:null,notice:null,open:true,onOpen(){},onClaim(){},onCheck(){},...patch})));};

test('each programme has its own button, and it names the GOLD the press will credit',()=>{
 const page=html(views(ok({claimable:[3,9],used:[12],waiting:[{id:40,reason:'offline-24h'},{id:41,reason:'not-agent'},{id:42,reason:'not-seen'}]}),ok({claimable:[1]})));
 assert.match(page,/領取 4,000 GOLD（2 個席位）/);assert.match(page,/領取 1,000 GOLD（1 隻）/);assert.match(page,/已經領過：1 個席位/);
 assert.match(page,/#40 超過 24 小時沒上線/);assert.match(page,/#41 還沒登記成 IMD agent/);assert.match(page,/#42 還沒在你名下上線過/);
 assert.match(page,/每隻 NFT 只能領一次，換了主人也不能再領/);assert.equal(page.match(/class="primary"/g).length,2);
});
test('six programmes: each names its NFTs and its amount, and one with nothing for this wallet is left out',()=>{
 const rest={'clonex':ok({claimable:[418,9653]}),'azuki-spirit':ok({claimable:[7]}),'azuki-rare':ok({claimable:[8]}),'azuki':ok({claimable:[1,2,3]})},read=views(ok(),ok(),rest),zh=html(read),en=html(read,{},'en');
 for(const want of [/CloneX · 其他/,/領取 1,000 GOLD（2 隻）/,/Azuki · 靈體（Spirit）/,/每隻 2,000 GOLD/,/領取 2,000 GOLD（1 隻）/,/Azuki · 有 Special 或金色特徵/,/Azuki · 其他/,/每隻 500 GOLD/,/領取 1,500 GOLD（3 隻）/])assert.match(zh,want);
 assert.equal(zh.match(/class="gold-claim"/g).length,4);assert.doesNotMatch(zh,/IMD active agent|MURAKAMI/);assert.equal(claimableGold(read),5500);
 assert.match(en,/Azuki · Special or golden trait/);assert.match(en,/Claim 1,500 GOLD \(3 Azuki\)/);assert.match(en,/Claim 1,000 GOLD \(2 CloneX\)/);assert.doesNotMatch(en,/[\u4e00-\u9fff]/);
 for(const kept of [{state:'unavailable'},ok({complete:false}),ok({used:[9]}),ok({waiting:[{id:1,reason:'not-seen'}]})])assert.match(html(views(kept,ok(),rest)),/IMD active agent/,'unknown, unfinished, used or waiting is never left out');
 const none=html(views());assert.equal(none.match(/class="gold-claim"/g).length,6,'a wallet with nothing sees every programme');assert.match(none,/這個錢包沒有靈體 Azuki/);
});
test('English says the same',()=>{
 const page=html(views(ok({claimable:[3],waiting:[{id:40,reason:'offline-24h'}]}),ok({claimable:[1,2]})),{},'en');
 assert.match(page,/GOLD for NFT holders/);assert.match(page,/Claim 2,000 GOLD \(1 seat\)/);assert.match(page,/Claim 2,000 GOLD \(2 CloneX\)/);assert.match(page,/#40 offline for more than 24 hours/);assert.doesNotMatch(page,/[\u4e00-\u9fff]/);
});
test('nothing to claim shows a reason and no button; a closed feature shows nothing at all',()=>{
 const none=html(views(ok(),ok({used:[5]})));assert.doesNotMatch(none,/class="primary"/);assert.match(none,/可以領的都已經領過了/);assert.match(html(views()),/目前沒有可以領的席位/);
 assert.match(html(views()),/這個錢包沒有 MURAKAMI DRIP 的 CloneX/);assert.equal(html({kind:'closed'}),'');assert.equal(html(null),'','nothing before the answer either: a closed feature must not flash');
});
test('the one-line summary says how much can be claimed, or that it is not known',()=>{
 const head=read=>html(read,{open:false}).match(/<summary>.*?<\/summary>/)[0];
 assert.match(head(views(ok({claimable:[1,2]}),ok({claimable:[1]}))),/可領 5,000 GOLD/);assert.equal(claimableGold(views(ok({claimable:[1,2]}),ok({claimable:[1]}))),5000);
 assert.match(head(views(ok({claimable:[1]}),{state:'unavailable'})),/可領 2,000 GOLD/);assert.doesNotMatch(head(views()),/<span>/);
 for(const read of [views({state:'unavailable'}),{kind:'failed',code:'UNKNOWN'}]){assert.match(head(read),/暫時查不到/);assert.equal(claimableGold(read),0);}
 assert.equal(claimableGold(null),0);
});
test('an unknown holding is never shown as an empty one, and an incomplete one says so',()=>{
 const page=html(views({state:'unavailable'},ok({claimable:[1],complete:false})));assert.match(page,/無法確認你的持有/);assert.doesNotMatch(page,/沒有可以領的席位/);assert.match(page,/可能還有沒列出的/);
 assert.match(html({kind:'failed',code:'UNKNOWN'}),/暫時查不到/);assert.match(html({kind:'failed',code:'AUTH_REQUIRED'}),/登入已過期/);
});
test('a contract wallet is told why and what to do, with nothing to press',()=>{
 const zh=html({kind:'failed',code:'EOA_REQUIRED'}),en=html({kind:'failed',code:'EOA_REQUIRED'},{},'en');
 assert.match(zh,/合約錢包（例如 Safe）/);assert.match(zh,/delegate\.xyz/);assert.match(zh,/IMD 席位要由一般錢包持有/);assert.doesNotMatch(zh,/<button|暫時查不到/);
 assert.match(en,/contract wallet/);assert.doesNotMatch(en,/<button|[\u4e00-\u9fff]/);
});
test('the result of a press is stated, and buttons rest while one is running',()=>{
 const notice=result=>html(views(ok({used:[3]})),{notice:{program:'imd-agent',result}});
 assert.match(notice({kind:'ok',program:'imd-agent',tokens:1,gold:2000,view:ok()}),/已入帳 2,000 GOLD（1 個席位）/);assert.match(notice({kind:'ok',program:'imd-agent',tokens:0,gold:0,view:ok()}),/沒有新的可以領/);
 assert.match(notice({kind:'failed',code:'OWNERSHIP_UNAVAILABLE'}),/這次沒有領取/);assert.match(notice({kind:'failed',code:'NO_ANSWER'}),/不會重複入帳/);
 const busy=html(views(ok({claimable:[3]}),ok({claimable:[1]})),{busy:'imd-agent'});assert.match(busy,/領取中…/);assert.equal(busy.match(/disabled=""/g).length,3);
});
test('the client reads only whole answers and names only a programme',async()=>{
 const view=ok({claimable:[1],waiting:[{id:2,reason:'not-seen'}]}),json=(b,status=200)=>async()=>Response.json(b,{status});
 assert.deepEqual(parseClaimView(view),view);assert.deepEqual(parseClaimView({state:'unavailable'}),{state:'unavailable'});
 for(const bad of [null,{},{...view,claimable:['1']},{...view,claimable:[-1]},{...view,complete:1},{...view,waiting:[{id:2,reason:'x'}]},{...view,state:'x'}])assert.equal(parseClaimView(bad),null,JSON.stringify(bad));
 assert.deepEqual(await fetchGoldClaims(json({programs:views(view).views})),views(view));
 assert.deepEqual(await fetchGoldClaims(json({error:'NOT_FOUND'},404)),{kind:'closed'});assert.deepEqual(await fetchGoldClaims(json({programs:{'imd-agent':view}})),{kind:'failed',code:'UNKNOWN'});
 assert.deepEqual(await fetchGoldClaims(json({error:'AUTH_REQUIRED'},401)),{kind:'failed',code:'AUTH_REQUIRED'});assert.deepEqual(await fetchGoldClaims(async()=>{throw Error('x');}),{kind:'failed',code:'NO_ANSWER'});
 let sent;const good={program:'imd-agent',claimed:{tokens:1,gold:2000},view};
 assert.deepEqual(await claimGold('imd-agent',async(url,init)=>{sent={url,init};return Response.json(good);}),{kind:'ok',program:'imd-agent',tokens:1,gold:2000,view});
 assert.deepEqual([sent.url,sent.init.method,sent.init.body],['/api/world/gold-claims','POST','{"program":"imd-agent"}']);
 for(const bad of [{...good,program:'clonex-drip'},{...good,claimed:{tokens:1}},{...good,view:{}}])assert.deepEqual(await claimGold('imd-agent',json(bad)),{kind:'failed',code:'NO_ANSWER'});
 assert.deepEqual(await claimGold('imd-agent',async()=>new Response('no',{status:502})),{kind:'failed',code:'UNKNOWN'});
});
test('every signed-in wallet can claim, with a seat or without one; another connected wallet or an ended session cannot',()=>{
 const a='0x'+'a'.repeat(40),b='0x'+'b'.repeat(40),session={address:a,expiresAt:100};
 assert.equal(claimWallet({session,account:a},99),a);assert.equal(claimWallet({session,account:null},99),a);
 for(const s of [{session,account:b},{session:null,account:a}])assert.equal(claimWallet(s,99),null);assert.equal(claimWallet({session,account:a},100),null);
 const app=readFileSync(new URL('../src/world/WorldApp.tsx',import.meta.url),'utf8');
 assert.ok(app.includes('const claimant=claimWallet(authState,Date.now());'));assert.ok(app.includes("{drawer.kind==='home'&&claimant&&<GoldClaims key={claimant}/>}"));
});
