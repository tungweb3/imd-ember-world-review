import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setup,newAccount,fakeImd} from './wallet-harness.mjs';
import {ALCHEMY_NFTS_URL} from '../server/ownership.ts';
import {CHARACTER_COLLECTIONS,COMMUNITY_COLLECTIONS,WALLET_COLLECTIONS} from '../src/world/collections.ts';
import {SEAT_COLLECTION} from '../src/world/market.ts';
import {NFT_AVATAR_KEY,avatarFor,cdnImage,groupNfts,readNftAvatar,saveNftAvatar,stillHeld,walletPath} from '../src/world/myNfts.ts';

// "My NFTs" in the wallet drawer (owner 2026-12-28): the wallet's NFTs block by block (IMD, CloneX, Azuki, Pepe later),
// and one of them as the visitor's own picture, kept in this browser.
const body=r=>r.clone().json(),owners=(n,map)=>Object.assign(Array(n).fill('0x'+'0'.repeat(40)),map);
const CDN='https://nft-cdn.alchemy.com/eth-mainnet/',clonex=COMMUNITY_COLLECTIONS.find(c=>c.id==='clonex').contract,azuki=COMMUNITY_COLLECTIONS.find(c=>c.id==='azuki').contract;
const memory=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>void m.set(k,String(v)),removeItem:k=>void m.delete(k)};};

test('the listed collections: IMD, CloneX and Azuki on mainnet; the audited panel’s own Pepe list stays empty',()=>{
  assert.deepEqual(CHARACTER_COLLECTIONS,[],'the wallet panel still says coming soon for Pepe characters');
  assert.deepEqual(COMMUNITY_COLLECTIONS.map(c=>c.id),['imd','clonex','azuki']);
  assert.deepEqual(WALLET_COLLECTIONS,[...CHARACTER_COLLECTIONS,...COMMUNITY_COLLECTIONS]);
  for(const c of WALLET_COLLECTIONS){assert.match(c.contract,/^0x[0-9a-f]{40}$/);assert.equal(c.chainId,1);}
  assert.equal(new Set(WALLET_COLLECTIONS.map(c=>c.contract)).size,WALLET_COLLECTIONS.length);
  assert.equal(COMMUNITY_COLLECTIONS[0].contract,SEAT_COLLECTION,'IMD is the seat collection');
  assert.equal(clonex,'0x49cf6f5d44e70224e2e23fdcdd2c053f30ada28b');assert.equal(azuki,'0xed5af388653567af2f388e6224dc7c4b3241c544');
});

test('the deployed Worker lists them; a Worker made without a list (every other test) still reads nothing',()=>{
  const entry=readFileSync(new URL('../worker/index.ts',import.meta.url),'utf8'),app=readFileSync(new URL('../src/world/WorldApp.tsx',import.meta.url),'utf8');
  assert.match(entry,/createWorker\(new ReadGateway\(upstreamFetch\),undefined,undefined,WALLET_COLLECTIONS\)/);
  assert.match(app,/drawer\.kind==='home'&&<MyNfts address=\{address\} own=\{canSign\} avatar=\{nftAvatar\} onAvatar=\{pickNftAvatar\}\/>/,'shown in the wallet drawer');
  const panel=readFileSync(new URL('../src/world/WalletPanel.tsx',import.meta.url),'utf8');
  assert.ok(!panel.includes('WALLET_COLLECTIONS')&&!panel.includes('MyNfts'),'the audited wallet panel is not involved');
});

test('the public assets route with the list: one budgeted index read for the three contracts, grouped by collection',async()=>{
  const a=newAccount(),me=a.address.toLowerCase(),budget=[];let allowed=true;
  const w=setup({collections:WALLET_COLLECTIONS,imd:fakeImd({seats:{361:'1',921:'2'},owners:owners(2000,{361:me,921:me}),online:[361]}),
    env:{CHAIN_LIMITER:{limit:async({key})=>{budget.push(key);return {success:allowed};}}}});
  w.chain.state.characters[me]=[{contract:clonex,tokenId:'5287'},{contract:azuki,tokenId:'40'},{contract:clonex,tokenId:'12'},{contract:SEAT_COLLECTION,tokenId:'361'},{contract:'0x'+'9a'.repeat(20),tokenId:'1'}];
  const get=async(addr=me)=>body(await w.call(new Request('https://imdember.com/api/wallet/'+addr+'/assets')));
  const index=()=>w.chain.state.calls.filter(c=>c.url.startsWith(ALCHEMY_NFTS_URL));
  const v=await get();
  assert.deepEqual(new URL(index()[0].url).searchParams.getAll('contractAddresses[]'),WALLET_COLLECTIONS.map(c=>c.contract),'only the listed contracts are asked for');
  assert.deepEqual(budget,['chain:assets'],'the global budget is spent first');
  assert.deepEqual(v.characters.collections.map(c=>c.id),['imd','clonex','azuki']);
  const blocks=groupNfts(v);
  assert.deepEqual(blocks.map(b=>[b.id,b.state,b.items.map(n=>n.tokenId)]),[['imd','ok',['361','921']],['clonex','ok',['12','5287']],['azuki','ok',['40']],['pepe','soon',[]]],
    'IMD seats the index did not return still come from the roster; tokens in number order; another contract never appears');
  await get();assert.equal(index().length,1,'cached 5 minutes');
  // Budget spent: the seats still answer and each block says it could not be read, never "none".
  allowed=false;const other=newAccount().address.toLowerCase(),u=await get(other),spent=groupNfts(u);
  assert.equal(index().length,1);assert.equal(u.characters.state,'unavailable');
  assert.deepEqual(spent.map(b=>b.state),['unavailable','unavailable','unavailable','soon']);
});

test('pictures come only from the image host the page allows; anything else is a blank tile',()=>{
  assert.equal(cdnImage(CDN+'abc'),CDN+'abc');
  for(const bad of ['http://nft-cdn.alchemy.com/x','https://nft-cdn.alchemy.com.evil.example/x','https://ipfs.io/ipfs/x','data:image/png;base64,AA','javascript:alert(1)',null,7,{}])assert.equal(cdnImage(bad),null);
  const [imd,cx]=groupNfts({seats:[{tokenId:'7'},{tokenId:'0007'},{tokenId:'x'}],characters:{state:'ok',items:[
    {contract:clonex.toUpperCase().replace('0X','0x'),tokenId:'0010',image:CDN+'ten',name:'n'.repeat(200)},{contract:clonex,tokenId:'9',image:'https://evil.example/9.png',name:null},
    {contract:clonex,tokenId:'-1',image:CDN+'bad',name:null},null]}});
  assert.deepEqual(imd.items,[{contract:SEAT_COLLECTION,tokenId:'7',image:null,name:null}],'one seat, once');
  assert.deepEqual(cx.items.map(n=>[n.tokenId,n.image,n.name?.length??null]),[['9',null,null],['10',CDN+'ten',80]]);
  assert.deepEqual(groupNfts(null).map(b=>[b.id,b.state,b.items.length]),[['imd','unavailable',0],['clonex','unavailable',0],['azuki','unavailable',0],['pepe','soon',0]]);
});

test('the wallet path is built only from a well-formed address',()=>{
  const a='0x'+'Ab'.repeat(20);
  assert.equal(walletPath(a),'/api/wallet/'+a.toLowerCase()+'/assets');
  for(const bad of [null,'','0x123','0x'+'g'.repeat(40),a+'/../x',a+'?x=1','vitalik.eth'])assert.equal(walletPath(bad),null);
});

test('the chosen picture: kept in this browser, shown only for the wallet that chose it, dropped once the wallet no longer holds it',()=>{
  const me='0x'+'1a'.repeat(20),store=memory(),pick={address:me,contract:clonex,tokenId:'5287',image:CDN+'p'};
  assert.equal(readNftAvatar(store),null);
  saveNftAvatar(pick,store);assert.deepEqual(readNftAvatar(store),pick);
  assert.deepEqual(avatarFor(pick,me.toUpperCase().replace('0X','0x')),pick);assert.equal(avatarFor(pick,'0x'+'2b'.repeat(20)),null);assert.equal(avatarFor(pick,null),null);assert.equal(avatarFor(null,me),null);
  // A stored value someone edited by hand is not trusted: another image host, a bad address or token is no picture.
  for(const bad of [{...pick,image:'https://evil.example/p.png'},{...pick,address:'0x12'},{...pick,contract:'nope'},{...pick,tokenId:'1e3'},'[]','{']){
    store.setItem(NFT_AVATAR_KEY,typeof bad==='string'?bad:JSON.stringify(bad));assert.equal(readNftAvatar(store),null);}
  saveNftAvatar(null,store);assert.equal(store.getItem(NFT_AVATAR_KEY),null);
  assert.equal(readNftAvatar(null),null);assert.doesNotThrow(()=>saveNftAvatar(pick,{getItem(){throw new Error();},setItem(){throw new Error();},removeItem(){throw new Error();}}));
  const held=groupNfts({seats:[],characters:{state:'ok',items:[{contract:clonex,tokenId:'5287',image:CDN+'p',name:null}]}});
  const sold=groupNfts({seats:[],characters:{state:'ok',items:[]}}),unknown=groupNfts({seats:[],characters:{state:'unavailable',items:[]}});
  assert.equal(stillHeld(pick,held),true);assert.equal(stillHeld(pick,sold),false);assert.equal(stillHeld(pick,unknown),null,'a list that could not be read never drops the picture');
});
