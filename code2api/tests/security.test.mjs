import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync, privateDecrypt } from 'node:crypto'
import { Hub, passwordFields } from '../lib/hub.js'
import { request, retryDelay } from '../lib/http.js'
import { credentials, mockHub, setup } from './member-fixture.mjs'
import { normalize } from '../lib/domain.js'
import { Vault, open, seal } from '../lib/vault.js'
import { parseModels, profileFor, transport } from '../lib/providers.js'

const signal = new AbortController().signal
const now = Math.floor(Date.now()/1000)
const json = data => Response.json({ success:true, data })

test('MFA flow, session ticket reuse and refresh never expose credentials in management responses',async()=>{
  const {send,calls}=mockHub({mfa:true})
  const {run,store}=await setup(send)
  const start=await run('login',{...credentials,quickStart:false})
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
  assert.equal(calls.filter(c=>c.path==='/api/hub/self/dsh').length,1)
  const resumed=await setup(send,store.state)
  await Promise.all([resumed.run('summary'),resumed.run('summary')])
  assert.equal(calls.filter(c=>c.path.endsWith('refresh')).length,1)
  assert.equal(calls.find(c=>c.path.endsWith('refresh')).cookie,'hub_new_api_refresh=test-session.first')
  assert.equal((await resumed.run('logout')).routes.length,0)
  assert.equal(calls.at(-1).cookie,'hub_new_api_refresh=test-session.rotated')
})

test('a mismatched account invalidates the local session and routes',async()=>{
  const {run,store}=await setup(mockHub().send)
  await run('login',{...credentials,quickStart:false})
  await run('connect',{group:'a'})
  const resumed=await setup(mockHub({mismatch:true}).send,store.state)
  await assert.rejects(resumed.run('summary'),{kind:'EXPIRED'})
  assert.equal((await resumed.run('status')).account,undefined)
  assert.equal(resumed.store.state.routes.length,0)
})
test('never forwards a client ticket for an unrelated account',async()=>{
  const {calls,send}=mockHub({badOwner:true})
  const {run}=await setup(send)
  await run('login',{...credentials,quickStart:false})
  await assert.rejects(run('connect',{group:'a'}),{kind:'TARGET'})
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
test('gateway policy replies preserve a safe explanation without echoing headers or upstream details',async()=>{
  const r={base:'https://one.example/v1',protocol:'openai-completions',key:'fixture',options:{}}
  for(const [value,expected] of [['refused','CONTENT_REFUSED'],['repeated_refusal','REPEATED_REFUSAL'],['unknown','DENIED']]){
    const fn=transport(r,signal,async()=>{},async()=>new Response('private detail',{
      status:403,headers:{'x-code2api-policy':value,'retry-after':'55'},
    }))
    const res=await fn(r.base+'/chat/completions',{method:'POST'})
    assert.equal(res.status,403)
    const data=await res.json()
    assert.equal(data.error.type,expected)
    assert.doesNotMatch(data.error.message,/private detail/)
    assert.equal(res.headers.get('retry-after'),'55')
  }
})
test('only bounded typed API errors report a refusal to the current attempt',async()=>{
  const r={base:'https://one.example/v1',protocol:'openai-responses',key:'fixture',options:{}}
  const typed=JSON.stringify({error:{type:'content_filter',message:'private detail'}})
  for (const [body,status,expected] of [
    [typed,503,'CONTENT_REFUSED'],
    [' '.repeat(65537)+typed,503,'SERVER'],
    ['{"error":{"code":"refusal"',503,'SERVER'],
    [JSON.stringify({error:{message:'refusal content_filter'}}),429,'RATE'],
    [JSON.stringify({error:{type:'permission_error'}}),403,'DENIED'],
  ]) {
    const reported=[]
    const fn=transport(r,signal,async()=>{},async()=>new Response(body,{
      status,headers:{'content-type':'application/json; charset=utf-8'},
    }),message=>reported.push(message))
    const res=await fn(r.base+'/responses',{method:'POST'})
    assert.equal(res.status,expected==='CONTENT_REFUSED'?403:status)
    const data=await res.json()
    assert.equal(data.error.type,expected)
    assert.deepEqual(reported,expected==='CONTENT_REFUSED'?[data.error.message]:[])
    assert.doesNotMatch(data.error.message,/private detail/)
  }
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
    await run('login',{...credentials,quickStart:false})
    return await run('connect',{group:'a'})
  }
  const first=await signIn()
  assert.equal(first.resumed,false)
  await run('select',{id:first.focus,model:'large'})
  const selection=await run('logout')
  assert.equal(selection.routes.length,0)
  assert.doesNotMatch(JSON.stringify(store.state),/tester|test-session|test-member|short-lived-token|dummy-password/)
  assert.equal(store.state.preferences.length,1)
  assert.deepEqual(Object.keys(store.state.preferences[0]).sort(),['account','model','owner'])
  const again=await signIn()
  assert.equal(again.resumed,true)
  assert.notEqual(again.focus,first.focus)
  assert.deepEqual(again.selected,{provider:again.focus,model:'large'})
  await run('logout')
  const another=await setup(send,{...store.state,device:'010101010101'})
  await another.run('login',{...credentials,quickStart:false})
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
  const {run}=await setup(mockHub(options).send,undefined,children)
  await run('login',{...credentials,quickStart:false})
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

test('catalog distinguishes concrete levels and protocol support from generic reasoning flags',()=>{
  const models=parseModels({data:[
    {id:'primary',native_endpoints:['/v1/responses'],reasoning_levels:['high','max','ultra','persistent','high'],modalities:{input:['text','image']}},
    {id:'second',supported_reasoning_levels:[{effort:'xhigh'},'low']},
    {id:'third',reasoning:true,supported_parameters:['reasoning']},
    {id:'chat',native_endpoints:['/v1/chat/completions']},
    {id:'disabled',reasoning:false,reasoning_efforts:['max']},
  ]},'openai-responses')
  assert.deepEqual(models.map(m=>m.reasoning),[['high','max'],['low','xhigh'],undefined,[]])
  assert.equal(models[0].image,true)
  assert.equal(models[1].responses,undefined)
})

test('a generic OpenAI tag does not grant Responses to third-party or non-GPT routes',()=>{
  const catalog=id=>({data:[{id,supported_endpoint_types:['openai']}]})
  assert.throws(()=>parseModels(catalog('gpt-6.3-astra'),'openai-responses'),{kind:'FORMAT'})
  assert.throws(()=>parseModels(catalog('other'),'openai-responses',true),{kind:'FORMAT'})
})

test('sparse member metadata uses exact deployment defaults and honors explicit catalog limits',()=>{
  const route={hub:{group:'a',user:1,token:1},protocol:'openai-responses',options:{seconds:30,retries:0},models:[
    {id:'gpt-6.3-astra'},{id:'gpt-6.2-sol'},{id:'gpt-6.1-sol',context:8192,image:false,reasoning:['low']},
    {id:'gpt-6.9-astra'},
  ]}
  const [astra,sol,limited,unknown]=profileFor(route).models
  assert.equal(astra.contextWindow,272000)
  assert.deepEqual(astra.input,['text','image'])
  assert.equal(sol.contextWindow,500000)
  assert.equal(limited.contextWindow,8192)
  assert.deepEqual(limited.input,['text'])
  assert.deepEqual(limited.reasoningEfforts,{low:'low'})
  assert.equal(unknown.contextWindow,undefined)
  assert.deepEqual(unknown.input,['text'])
  assert.equal(unknown.reasoningEfforts,undefined)
  assert.equal(profileFor({...route,hub:undefined}).models[0].contextWindow,undefined)
})

test('member and manual requests leave routing to the server and never carry a fallback hop marker',async()=>{
  const base='https://api.kelelega.top/v1'
  const route={base,protocol:'openai-responses',options:{},hub:{user:1,group:'a'}}
  const url=base+'/responses'
  for(const member of [true,false]){
    const request=transport(member?route:{...route,hub:undefined,key:'fixture'},signal,async()=>member?'dsh.fixture.YQ.1':undefined,async(_input,init)=>{
      assert.equal(init.headers.has('x-aihub-fallback'),false)
      return Response.json({error:{code:'model_not_found',message:'sensitive routing details'}},{status:503})
    },()=>assert.fail('a missing route is not a refusal'))
    const response=await request(url,{method:'POST',headers:{'x-aihub-fallback':'foreign'}})
    const data=await response.json()
    assert.equal(response.status,member?404:503)
    assert.equal(data.error.type,member?'NO_ROUTE':'SERVER')
    if(member) assert.match(data.error.message,/没有可用渠道/)
    assert.doesNotMatch(data.error.message,/sensitive|未切换备用|仅限主渠道/)
  }
})

test('opening a sealed legacy profile discards only the old member key and preserves the route and manual providers',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'c2a-member-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let raw
  const entry={getPassword:async()=>raw,setPassword:async value=>{raw=value}}
  const empty=await new Vault(dir,entry).read()
  const path=join(dir,'channels.v1')
  const key=Buffer.from(raw,'base64')
  const manual={id:'c2a-'+'b'.repeat(24),base:'https://other.example/v1',name:'manual',protocol:'openai-responses',key:'sk-manual',models:[{id:'chat'}],options:{seconds:30,retries:0}}
  const member={...manual,id:'c2a-'+'a'.repeat(24),name:'DSH',key:'sk-old-device',base:'https://api.kelelega.top/v1',hub:{user:1,token:81,group:'pro'}}
  const profile={...empty,session:{sid:'sid',refresh:'refresh',user:1,username:'tester',expires:now+800},routes:[manual,member]}
  writeFileSync(path,seal(key,JSON.stringify(profile)))
  const migrated=await new Vault(dir,entry).read()
  assert.deepEqual(migrated.routes[0],manual)
  assert.equal(migrated.routes[1].id,member.id)
  assert.deepEqual(migrated.routes[1].hub,{user:1,group:'pro'})
  const bytes=readFileSync(path)
  assert.doesNotMatch(open(key,bytes),/sk-old-device|"token":81/)
  assert.deepEqual(await new Vault(dir,entry).read(),migrated)
  assert.deepEqual(readFileSync(path),bytes)
  writeFileSync(path,seal(key,JSON.stringify({...profile,session:{...profile.session,user:2}})))
  await assert.rejects(new Vault(dir,entry).read(),{kind:'VAULT'})
})

test('client credentials cannot be sent to another host, an extra query, a manual provider or the legacy key path',async()=>{
  const {run,store,manager}=await setup(mockHub().send)
  await run('login',credentials)
  const route=store.state.routes[0]
  let sent=0
  const send=async()=>{sent++;return Response.json({})}
  for(const [candidate,query] of [[{...route,base:'https://other.example/v1'},''],[route,'?key=other'],[{...route,key:'sk-device'},'']]){
    const request=transport(candidate,signal,manager.authorize.bind(manager),send)
    await assert.rejects(request(candidate.base+'/responses'+query,{method:'POST'}),error=>['EXPIRED','TARGET'].includes(error.kind))
  }
  const manual={...route,base:'https://other.example/v1',key:'manual',hub:undefined}
  const request=transport(manual,signal,async()=>'dsh.fixture.test.1',send)
  await assert.rejects(request(manual.base+'/responses',{method:'POST'}),{kind:'TARGET'})
  assert.equal(sent,0)
})

test('a rejected gateway override is actionable and never a content refusal or a fallback',async()=>{
  const base='https://api.kelelega.top/v1'
  const route={base,protocol:'openai-responses',options:{},hub:{user:1,group:'a'}}
  const request=transport(route,signal,async()=>'dsh.fixture.YQ.1',async()=>Response.json({
    error:{code:'dsh_route_mismatch',message:'sensitive routing details'},
  },{status:422}),()=>assert.fail('a rejected route is not a refusal'))
  const response=await request(base+'/responses',{method:'POST',body:'{}'})
  assert.equal(response.status,422)
  const data=await response.json()
  assert.equal(data.error.type,'BLOCKED_ROUTE')
  assert.match(data.error.message,/分组、模型或推理档位/)
  assert.doesNotMatch(data.error.message,/sensitive/)
})
