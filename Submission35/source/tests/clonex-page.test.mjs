import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync,readFileSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {valleyUrl,CLONE_RELEASED} from '../src/world/regions/cloneSites.ts'
const pub=new URL('../public/',import.meta.url),held=readdirSync(new URL('assets/clonex/',pub))
test('the valley ships only its guest files, each under its own content hash and the asset size limit',()=>{
 assert.equal(held.length,25)
 for(const f of held){
  const url=new URL('assets/clonex/'+f,pub),h=createHash('sha256').update(readFileSync(url)).digest('hex').slice(0,10)
  assert.equal(f.split('.').at(-2),h,f);assert.ok(statSync(url).size<25*1024*1024,f)
 }
 assert.ok(!held.some(f=>/^(5|8|9)\./.test(f)),'the holder-only cabins stay out of public/')
})
test('both pages load one external script that exists, and link only to files that ship',()=>{
 for(const [page,lang] of [['clonex/index.html','zh-Hant'],['clonex/en/index.html','en']]){
  const html=readFileSync(new URL(page,pub),'utf8'),scripts=[...html.matchAll(/<script\b[^>]*>/g)].map(m=>m[0])
  assert.match(html,new RegExp(`<html lang="${lang}">`));assert.equal(scripts.length,1)
  const src=scripts[0].match(/src="\/assets\/clonex\/([^"]+)"/)[1];assert.ok(held.includes(src))
  const js=readFileSync(new URL('assets/clonex/'+src,pub),'utf8')
  const used=[...js.matchAll(/\/assets\/clonex\/([\w.-]+)/g)].map(m=>m[1]);assert.equal(new Set(used).size,23)
  for(const f of used)assert.ok(held.includes(f),f)
 }
})
test('the way in keeps language, place and night',()=>{
 const extra=CLONE_RELEASED?'':'&clonex=1'
 assert.equal(valleyUrl('a',true,false),'/clonex/?start=a'+extra)
 assert.equal(valleyUrl('museum',false,true),'/clonex/en/?start=museum&night=1'+extra)
})
test('the valley asks the World server about 03 and 04, and says the terms beside the GOLD unlock',()=>{
 const js=held.filter(f=>/^valley.*\.js$/.test(f)).map(f=>readFileSync(new URL('assets/clonex/'+f,pub),'utf8'));assert.equal(js.length,2)
 for(const s of js){assert.ok(s.includes('/api/world/clonex/pods'));assert.ok(s.includes('/api/world/clonex/cabin/'));}
 assert.ok(js.some(s=>s.includes('付一次永久使用，不退費')));assert.ok(js.some(s=>s.includes('No refund')))
})
