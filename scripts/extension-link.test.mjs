import {test} from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const manifest=JSON.parse(read('browser-extension/manifest.json'))
const client=read('frontend/src/extensionLink.js')
const worker=read('browser-extension/background.js')
const id=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32)
  .replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)))
const auth={isLoggedIn:true,username:'demo'}
function setup(storage={}) {
  let listener,issued=0,paired=0,mode=200
  const external={addListener(fn){listener=fn}}
  const sender={url:'http://127.0.0.1:5173/planner',frameId:0,tab:{id:1}}
  const bg=vm.createContext({DEFAULTS:{apiBase:'http://localhost:8080'},chrome:{runtime:{onMessageExternal:external},storage:{local:{
    get:async()=>storage,set:async obj=>Object.assign(storage,obj)
  }}},URL,AbortSignal,fetch:async url=>{
    if(url.endsWith('/pair')) {
      paired++
      return {ok:true,json:async()=>({success:true,data:{token:'device_mock'}})}
    }
    return {ok:mode===200,status:mode,json:async()=>({data:{username:'demo'}})}
  }})
  vm.runInContext(worker.slice(worker.indexOf('let linking ='),worker.indexOf('function waitSelectionTabComplete'))+
    worker.slice(worker.indexOf('async function getConfig()'),worker.indexOf('async function ensureToken')),bg)
  const window={};window.top=window
  const app=vm.createContext({ref:value=>({value}),setTimeout,clearTimeout,window,navigator:{},
    location:{origin:'http://127.0.0.1:5173'},chrome:{runtime:{sendMessage(target,msg,reply){
      assert.equal(target,id)
      listener(msg,sender,result=>{assert.deepEqual(Object.keys(result),['state']);reply(result)})
    }}},http:{post:async()=>{issued++;return {code:'a'.repeat(22)}}}})
  vm.runInContext(client.replace(/^import .*$/gm,'').replaceAll('export ','')+'\nglobalThis.state=linkState',app)
  return {storage,run:(renew=false)=>app.connectExtension(auth,renew),counts:()=>[issued,paired],
    state:()=>app.state.value,mode:v=>mode=v,listener}
}
test('fixed extension identity, no manual code entry, one grant across concurrent calls and updates',async()=>{
 assert.equal(client.includes(id),true)
 assert.doesNotMatch(read('browser-extension/options.html'),/id="(code|apiBase|loginBtn|password)"/)
 const first=setup()
 await Promise.all([first.run(),first.run()])
 assert.deepEqual(first.counts(),[1,1])
 assert.equal(first.state(),'connected')
 const updated=setup(first.storage)
 await updated.run()
 assert.equal(updated.state(),'connected')
 assert.deepEqual(updated.counts(),[0,0])
})
test('outage and revoked devices never trigger silent replacement',async()=>{
 const h=setup({deviceKey:'device_mock',apiBase:'http://127.0.0.1:8080'})
 h.mode(503);await h.run();assert.equal(h.state(),'offline')
 h.mode(401);await h.run();assert.equal(h.state(),'blocked')
 assert.deepEqual(h.counts(),[0,0])
 await h.run(true);assert.deepEqual(h.counts(),[1,1])
})
test('unrelated sites and embedded frames cannot initiate connection',()=>{
 const h=setup()
 for(const [url,frameId] of [['https://example.org/',0],['http://127.0.0.1:5173/',2]]){
   assert.equal(h.listener({type:'RGT_DEVICE_CONNECT'},{url,frameId,tab:{}},()=>{}),false)
 }
 assert.deepEqual(h.counts(),[0,0])
})
