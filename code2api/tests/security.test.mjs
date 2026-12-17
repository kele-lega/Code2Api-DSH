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
import { parseModels, profileFor, transport } from '../lib/providers.js'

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
      return Response.json({data:options.models ?? [{id:'catalog-entry'}]})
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

async function setup(send, state=initial(), children) {
  const store = {state,read:async()=>store.state,write:newState=>{store.state=newState}}
  let selected={provider:'deepseek-official',model:'deepseek-flash'}
  const runtime={children,replace:()=>{},current:()=>selected, select:async(provider,model)=>{selected={provider,model}}}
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

test('advertised output limits are distinct from the user request budget',()=>{
  const models=parseModels({data:[
    {id:'one',max_output_tokens:24000},
    {id:'two',top_provider:{max_completion_tokens:34000}},
    {id:'three',limit:{context:130000,output:32000}},
    {id:'four',max_tokens:0},
  ]})
  assert.deepEqual(models.map(m=>m.outputLimit),[24000,34000,32000,undefined])
  assert.equal(models[2].context,130000)
  const result=profileFor({models,options:{seconds:120,retries:0},protocol:'openai-responses'})
  assert.ok(result.models.every(model=>model.maxTokens===undefined))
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

test('default selection survives reauthentication only for the same installation, member, group and available model',async()=>{
  const config={models:[{id:'small'},{id:'large'}]}
  const {send}=mockHub(config)
  const {run,store}=await setup(send)
  async function signIn() {
    await run('login',credentials)
    return await run('connect',{group:'a'})
  }
  const first=await signIn()
  assert.equal(first.resumed,false)
  await run('select',{id:first.focus,model:'large'})
  const selection=await run('logout')
  assert.equal(selection.routes.length,0)
  assert.doesNotMatch(JSON.stringify(store.state),/tester|test-session|test-member|short-lived-token|dummy-password/)
  assert.equal(store.state.preferences.length,1)
  assert.deepEqual(Object.keys(store.state.preferences[0]).sort(),['model','owner'])
  const again=await signIn()
  assert.equal(again.resumed,true)
  assert.notEqual(again.focus,first.focus)
  assert.deepEqual(again.selected,{provider:again.focus,model:'large'})
  await run('logout')
  const another=await setup(send,{...store.state,device:'010101010101'})
  await another.run('login',credentials)
  assert.equal((await another.run('connect',{group:'a'})).resumed,false)
  config.models=[{id:'small'}]
  assert.equal((await signIn()).resumed,false)
  await run('reset')
  assert.equal(store.state.preferences,undefined)
  config.models.push({id:'large'})
  assert.equal((await signIn()).resumed,false)
})

test('model parameters remain isolated across providers and connection changes, and reset restores inherited settings',async()=>{
  const send=async()=>Response.json({data:[{id:'m',context_length:12000},{id:'second',context_length:8000}]})
  const {run,store}=await setup(send)
  const draft={name:'one',base:'https://first.example/v1',protocol:'openai-completions',key:'fixture',options:{temperature:0.4}}
  const {focus:id}=await run('save',{draft})
  await run('save',{draft:{...draft,name:'two',base:'https://second.example/v1',key:'other'}})
  await run('connection',{id,seconds:65,retries:0})
  for (const options of [{context:4096,maxTokens:4096},{maxTokens:14000}]) {
    await assert.rejects(run('options',{id,model:'m',options}),{kind:'LIMIT'})
  }
  assert.equal(store.state.routes[0].overrides,undefined)
  await assert.rejects(run('options',{id,model:'x',options:{}}),{kind:'INPUT'})
  const options={context:65536,maxTokens:1234,image:true,temperature:0,reasoning:['low','high']}
  await run('options',{id,model:'m',options})
  const [one,two]=store.state.routes
  assert.equal(one.id,id)
  const a=profileFor(one)
  assert.equal(a.timeoutMs,65000)
  assert.equal(a.retryPolicy.maxRetries,0)
  assert.equal(a.models[0].contextWindow,65536)
  assert.equal(a.models[0].maxTokens,1234)
  assert.deepEqual(a.models[0].input,['text','image'])
  assert.deepEqual(a.models[0].reasoningEfforts,{low:'low',high:'high'})
  assert.equal(a.models[1].contextWindow,8000)
  assert.equal(profileFor(two).models[0].contextWindow,12000)
  assert.equal(two.overrides,undefined)
  const temperatures=[]
  const sendModel=transport(one,signal,async()=>{},async(req,init)=>{
    const body=await new Request(req,init).json()
    temperatures.push(body.temperature)
    return new Response()
  })
  for (const body of [{model:'m'},{model:'second'},{model:'m',temperature:0.9}]) {
    await sendModel(one.base+'/chat/completions',{method:'POST',body:JSON.stringify(body)})
  }
  assert.deepEqual(temperatures,[0,0.4,0.9])
  await run('inherit',{id,model:'m'})
  assert.equal(profileFor(store.state.routes[0]).models[0].contextWindow,12000)
  assert.equal(store.state.routes[0].options.seconds,65)
})

test('subagent defaults honor revisions, valid catalog entries, disabled providers and native routes',async()=>{
  let revision=5
  let route
  let pool={enabled:false,choices:[]}
  const children={
    read:()=>({revision,route,pool}),
    write:async(next,expected,nextPool)=>{
      if(expected!==revision) throw Error('conflict')
      route=next
      if (nextPool) pool=nextPool
      revision++
    },
  }
  const options={models:[{id:'main'},{id:'agent'}]}
  const {run}=await setup(mockHub(options).send,initial(),children)
  await run('login',credentials)
  const {focus:id}=await run('connect',{group:'a'})
  await run('select',{id,model:'main'})
  const next={provider:id,model:'agent'}
  await assert.rejects(run('child',{next:{...next,model:'other'},revision}),{kind:'INPUT'})
  const status=await run('advanced')
  assert.equal(status.children.revision,5)
  await assert.rejects(run('child',{next,revision,pool:{enabled:true,choices:[]}}),{kind:'CHILD_POOL'})
  await assert.rejects(run('child',{next,revision,pool:{enabled:true,choices:[next,next]}}),{kind:'INPUT'})
  await assert.rejects(run('child',{next,revision:1,pool:{enabled:true,choices:[next]}}),{kind:'CONFLICT'})
  await assert.rejects(run('child',{next,revision,pool:{enabled:true,choices:[{...next,model:'other'}]}}),{kind:'INPUT'})
  const child=await run('child',{next,revision,pool:{enabled:true,choices:[next]}})
  assert.deepEqual(child.children.pool,{enabled:true,choices:[next]})
  assert.deepEqual(child.children.route,next)
  assert.equal(child.selected.model,'main')
  await assert.rejects(run('child',{revision:5}),/conflict/)
  assert.deepEqual(route,next)
  options.models=[{id:'main'}]
  await run('refresh',{id})
  assert.equal(route,undefined)
  assert.deepEqual(pool,{enabled:false,choices:[]})
  const main={provider:id,model:'main'}
  await run('child',{next:main,revision,pool:{enabled:true,choices:[main]}})
  const foreign={provider:'native',model:'untouched'}
  pool.choices.push(foreign)
  await assert.rejects(run('child',{next:main,revision,pool:{enabled:false,choices:[]}}),{kind:'CHILD'})
  await run('logout')
  assert.equal(route,undefined)
  assert.deepEqual(pool,{enabled:true,choices:[foreign]})
  route={provider:'native',model:'unchanged'}
  await run('reset')
  assert.equal(route.provider,'native')
  const without=await setup(mockHub().send)
  await assert.rejects(without.run('child',{revision:0}),{kind:'CHILD'})
})
