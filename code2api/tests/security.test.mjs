import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync, privateDecrypt } from 'node:crypto'
import { Hub, passwordFields } from '../lib/hub.js'
import { request, retryDelay } from '../lib/http.js'
import { Manager } from '../lib/manager.js'
import { HUB, normalize } from '../lib/domain.js'
import { Vault } from '../lib/vault.js'
import { parseModels, transport } from '../lib/providers.js'

const signal = new AbortController().signal
const now = Math.floor(Date.now()/1000)
const initial = () => ({ version:1, device:'aabbcc112233', routes:[], skip:false })
const json = data => Response.json({ success:true, data })
function mockHub(options = {}) {
  const calls = []
  let created = false
  let name
  const session = refresh => Response.json({success:true, data:{
    user:{id:refresh && options.mismatch ? 2 : 1, username:'tester'},
    session:{sid:'test-session',expires_at:now + 500},
    access_token:'short-lived-token', access_expires_at:now + 300,
  }},{headers:{'set-cookie':'hub_new_api_refresh=test-session.' + (refresh?'rotated':'first') + '; Path=/api/user/auth; Secure; HttpOnly'}})
  const send = async (url,init)=>{
    const {pathname} = new URL(url)
    assert.equal(new URL(url).origin,HUB)
    assert.equal(init.redirect,'manual')
    const h = init.headers
    calls.push({path:pathname,cookie:h.get('cookie'),auth:h.get('authorization')})
    if (pathname === '/api/status') return json({quota_per_unit:500000,quota_display_type:'USD',turnstile_check:false})
    if (pathname === '/api/user/login/encryption-key') return json({enabled:false})
    if (pathname === '/api/user/login') return options.mfa ? json({require_verification:true,flow_token:'hidden-flow',expires_at:now+60,
      methods:[{method:'2fa',available:true}]}) : session(false)
    if (pathname === '/api/user/login/verify') {
      assert.deepEqual(JSON.parse(init.body),{flow_token:'hidden-flow',method:'2fa',code:'123456'})
      return session(false)
    }
    if (pathname === '/api/user/auth/refresh') return session(true)
    if (pathname === '/api/user/auth/logout') return json(null)
    if (pathname === '/v1/models') {
      assert.equal(h.get('authorization'),'Bearer sk-test-member')
      assert.equal(h.has('cookie'),false)
      return Response.json({data:[{id:'catalog-entry'}]})
    }
    assert.equal(h.get('authorization'),'Bearer short-lived-token')
    assert.equal(h.has('cookie'),false)
    if (pathname === '/api/hub/self/overview') return json({
      me:{id:1,quota:123456,concurrent:5,access:['a','b']},pools:{a:{enabled:true,ratio:1},b:{enabled:false,ratio:1}},
      usage:{total:{count:9,tokens:11,quota:19}},limited:false,
    })
    if (pathname === '/api/token/search' && !created) return json({items:[]})
    if (pathname === '/api/token/search') return json({items:[{
      user_id:options.badOwner?2:1, name, group:'a', id:17, status:1,expired_time:-1,unlimited_quota:true,remain_quota:0,
    }]})
    if (pathname === '/api/token/') {
      name=JSON.parse(init.body).name
      created=true
      if (options.lostPost) throw new TypeError('disconnected')
      return json(null)
    }
    if (pathname === '/api/token/17/key') return json({key:'test-member'})
    assert.fail('unexpected request')
  }
  return {send,calls}
}

async function setup(send, state=initial()) {
  const store = {state,read:async()=>store.state,write:newState=>{store.state=newState}}
  let selected={provider:'deepseek-official',model:'deepseek-flash'}
  const runtime={replace:()=>{},current:()=>selected, select:async(provider,model)=>{selected={provider,model}}}
  const manager=new Manager(store,runtime,send)
  await manager.start()
  const run=(action,rest={})=>manager.dispatch({action,...rest},signal)
  return {run,store,manager}
}
const credentials={username:'tester',password:'dummy-password'}

test('MFA flow, device-specific key reconciliation and refresh never expose credentials in management responses',async()=>{
  const {send,calls}=mockHub({mfa:true,lostPost:true})
  const {run,store}=await setup(send)
  const start=await run('login',credentials)
  assert.equal(start.pending,true)
  assert.doesNotMatch(JSON.stringify(start),/hidden-flow|dummy-password/)
  await run('verify',{code:'123456'})
  const stats=await run('summary')
  assert.equal(stats.summary.pools.length,1)
  await assert.rejects(run('connect',{group:'b'}),{kind:'POOL'})
  const result=await run('connect',{group:'a'})
  assert.doesNotMatch(JSON.stringify(result),/short-lived-token|test-member|test-session/)
  assert.equal(result.routes[0].models[0].id,'catalog-entry')
  await run('connect',{group:'a'})
  assert.equal(calls.filter(c=>c.path==='/api/token/').length,1)
  const resumed=await setup(send,store.state)
  await Promise.all([resumed.run('summary'),resumed.run('summary')])
  assert.equal(calls.filter(c=>c.path.endsWith('refresh')).length,1)
  assert.equal(calls.find(c=>c.path.endsWith('refresh')).cookie,'hub_new_api_refresh=test-session.first')
  assert.equal((await resumed.run('logout')).routes.length,0)
  assert.equal(calls.at(-1).cookie,'hub_new_api_refresh=test-session.rotated')
})

test('a mismatched account invalidates the local session and routes',async()=>{
  const {run,store}=await setup(mockHub().send)
  await run('login',credentials)
  await run('connect',{group:'a'})
  const resumed=await setup(mockHub({mismatch:true}).send,store.state)
  await assert.rejects(resumed.run('summary'),{kind:'EXPIRED'})
  assert.equal((await resumed.run('status')).account,undefined)
  assert.equal(resumed.store.state.routes.length,0)
})
test('never requests key material for an unrelated account',async()=>{
  const {calls,send}=mockHub({badOwner:true})
  const {run}=await setup(send)
  await run('login',credentials)
  await assert.rejects(run('connect',{group:'a'}),{kind:'CREATE'})
  assert.ok(!calls.some(c=>c.path.endsWith('/key')))
})
test('RSA-OAEP and long password envelopes match the login protocol',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048})
  const cfg={enabled:true,kid:'kid',public_key:publicKey.export({type:'spki',format:'pem'})}
  const short=passwordFields('口令',cfg)
  assert.equal(privateDecrypt({key:privateKey,oaepHash:'sha256'},Buffer.from(short.password_encrypted,'base64')).toString(),'口令')
  assert.match(passwordFields('a'.repeat(255),cfg).password_encrypted,/^v2\.[^.]+\.[^.]+\.[^.]+$/)
})

test('the vault seals endpoint and credential together, rejects modification and stale writers', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'c2a-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let key
  const entry={getPassword:async()=>key,setPassword:async k=>{key=k}}
  const vault=new Vault(dir,entry)
  const state=await vault.read()
  const other=new Vault(dir,entry)
  await other.read()
  await vault.write({...state,session:{sid:'abc',refresh:'secret-token',user:1,username:'tester',expires:now+500}})
  await assert.rejects(other.write(state),{kind:'CONFLICT'})
  const file=join(dir,'channels.v1')
  const bytes=readFileSync(file)
  assert.equal(bytes.includes('secret-token'),false)
  bytes[30]^=1
  writeFileSync(file,bytes)
  await assert.rejects(new Vault(dir,entry).read(),{kind:'VAULT'})
  key=null
  await assert.rejects(new Vault(dir,entry).read(),{kind:'VAULT'})
  assert.equal(key,null)
})
test('endpoint changes require fresh credentials, preserve old session destinations and reject redirects',async()=>{
  const seen=[]
  const {run}=await setup(async (url,init)=>{
    seen.push([url,init.headers.get('authorization')])
    return Response.json({data:[{id:'m'}]})
  })
  const draft={base:'https://one.example/v1/',name:'one',protocol:'openai-completions',key:'one-secret',options:{}}
  const {focus:id}=await run('save',{draft})
  const changed={...draft,id,key:undefined,base:'https://two.example/v1'}
  await assert.rejects(run('probe',{draft:changed}),{kind:'KEY'})
  const result=await run('save',{draft:{...changed,key:'two-secret'}})
  assert.equal(result.routes.length,2)
  assert.deepEqual(seen,[['https://one.example/v1/models','Bearer one-secret'],['https://two.example/v1/models','Bearer two-secret']])
  assert.equal((await run('select',{id,model:'m'})).selected.provider,id)
  assert.equal((await run('reset')).routes.length,0)
  for (const base of ['http://example.com','https://key@host/','https://host?token=s','file:///tmp/x']) {
    assert.throws(()=>normalize({...draft,base}),{kind:'INPUT'})
  }
  let hits=0
  await assert.rejects(request(async (_,init)=>{
    hits++
    assert.equal(init.redirect,'manual')
    return Response.redirect('https://other.example')
  },'https://one.example',{},signal),{kind:'TARGET'})
  assert.equal(hits,1)
})
test('transport pins exact path, strips foreign headers and sanitizes upstream errors',async()=>{
  const r={base:'https://one.example/v1',protocol:'openai-responses',key:'member-secret',options:{}}
  let hits=0
  const fn=transport(r,signal,async()=>{},async (req,init)=>{
    hits++
    assert.equal(init.headers.get('authorization'),'Bearer member-secret')
    assert.equal(init.headers.has('cookie'),false)
    assert.equal(init.headers.has('x-api-key'),false)
    return new Response('member-secret',{status:429,headers:{'retry-after':'15','x-api-key':'member-secret'}})
  })
  for(const path of ['https://two.example/v1/responses',r.base+'/chat/completions']){
    await assert.rejects(fn(path,{method:'POST'}),{kind:'TARGET'})
  }
  const res=await fn(r.base+'/responses',{method:'POST',headers:{cookie:'private','x-api-key':'other'}})
  assert.equal(hits,1)
  assert.equal(res.headers.get('retry-after'),'15')
  assert.equal(res.headers.has('x-api-key'),false)
  assert.doesNotMatch(await res.text(),/member-secret/)
})
test('metadata handles 429, retry deadlines, cancellation and invalid payloads',async()=>{
  let n=0
  const {data}=await request(async()=> ++n===1 ? new Response('',{status:429,headers:{'retry-after':'0'}}) : json(1),'https://test',{},signal)
  assert.equal(data.data,1)
  assert.equal(retryDelay('7',0),7000)
  await assert.rejects(request(async()=>new Response('',{status:429,headers:{'retry-after':'120'}}),'https://test',{},signal),{kind:'RATE'})
  await assert.rejects(request(async()=>{throw new TypeError()},'https://test',{},AbortSignal.abort()),{kind:'CANCEL'})
  await assert.rejects(request(async()=>new Response('<html>'),'https://test',{},signal),{kind:'FORMAT'})
  await assert.rejects(new Hub(async()=>new Response('denied',{status:401})).login('test','test',signal),{kind:'AUTH'})
})
test('capabilities honor only advertised values and filter embedding endpoints',()=>{
  const models=parseModels({data:[{id:'a',context_length:700000,architecture:{input_modalities:['text','image']},supported_parameters:['tools']},
    {id:'b',supported_endpoint_types:['embeddings']},{id:'vision-by-name'}]})
  assert.equal(models.length,2)
  assert.equal(models[0].context,700000)
  assert.equal(models[0].tools,true)
  assert.equal(models[0].image,true)
  assert.equal(models[1].image,undefined)
})

test('simultaneous first launch creates a single device and a single OS key', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'c2a-first-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let value
  let count=0
  const entry={getPassword:async()=>value,setPassword:async key=>{count++;value=key}}
  const states=await Promise.all([new Vault(dir,entry).read(),new Vault(dir,entry).read()])
  assert.equal(count,1)
  assert.deepEqual(states[0],states[1])
})

test('model discovery accepts boolean or structured capabilities and ignores unsupported metadata',()=>{
  const [m]=parseModels({data:[{id:'m',context_length:0,max_input_tokens:100000,capabilities:{
    image_input:{supported:true},tools:{supported:false},streaming:'unknown',
  }}]})
  assert.equal(m.image,true)
  assert.equal(m.context,100000)
  assert.equal(m.tools,false)
  assert.equal(m.streaming,undefined)
})
