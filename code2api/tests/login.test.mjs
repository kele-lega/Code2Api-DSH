import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { credentials, mockHub, setup } from './member-fixture.mjs'
import { transport } from '../lib/providers.js'

const login = { ...credentials, quickStart:true }
const signal = new AbortController().signal
const count = (calls,path) => calls.filter(c=>c.path===path).length
const noSecrets = result => assert.doesNotMatch(JSON.stringify(result),/test-session|hidden-flow|dummy-password|test-member|short-lived-token|dsh\./)
const pools = {
  images:{enabled:true,ratio:0.2,models:['gpt-image-2']},
  stopped:{enabled:false,ratio:0.1},
  other:{enabled:true,ratio:0.4},
  default:{enabled:true,ratio:1},
  member:{enabled:true,ratio:2},
}

test('sign-in selects an authorized chat group and model in a single management action',async()=>{
  const {send,calls}=mockHub({group:'member',pools,access:Object.keys(pools),models:[
    {id:'embedding'},{id:'plain'},{id:'batch',capabilities:{tools:true,streaming:false}},
    {id:'chat-completions',supported_endpoint_types:['openai'],capabilities:{tools:true,streaming:true}},
    {id:'gpt-6.3-astra',supported_endpoint_types:['openai-response'],capabilities:{tools:true,streaming:true}},
  ]})
  const {run,store}=await setup(send)
  const view=await run('login',login)
  assert.equal(view.ready,true)
  assert.deepEqual(view.selected,{provider:view.focus,model:'gpt-6.3-astra',reasoningEffort:'max'})
  assert.equal(view.routes[0].group,'member')
  assert.equal(store.state.preferences[0].model,'gpt-6.3-astra')
  assert.deepEqual(calls.map(c=>c.path),['/api/user/login/encryption-key','/api/status','/api/user/login',
    '/api/hub/self/overview','/api/hub/self/dsh','/v1/models'])
  noSecrets(view)
  await run('summary')
  assert.equal(count(calls,'/api/status'),2,'an explicit refresh must read current site settings')
})

test('automatic setup prefers the explicitly named Codex route over compatibility aliases',async()=>{
  const {send}=mockHub({group:'member',pools,access:Object.keys(pools),models:[
    {id:'newapi-28-codex/gpt-6.3-astra',supported_endpoint_types:['openai-response'],supported_parameters:['tools','reasoning'],capabilities:{tools:true,streaming:true}},
    {id:'auto/gpt-6.3-astra',supported_endpoint_types:['openai-response'],supported_parameters:['tools','reasoning'],capabilities:{tools:true,streaming:true}},
    {id:'codex/gpt-6.3-astra',supported_endpoint_types:['openai-response'],supported_parameters:['tools','reasoning'],capabilities:{tools:true,streaming:true}},
  ]})
  const {run}=await setup(send)
  const view=await run('login',login)
  assert.equal(view.selected.model,'codex/gpt-6.3-astra')
})

test('returning members keep their selection and must confirm a replacement for a removed model',async()=>{
  const options={group:'other',pools,access:['images','stopped','other','default'],models:[{id:'base'},{id:'custom'}]}
  const {send,calls}=mockHub(options)
  const {run}=await setup(send)
  const first=await run('login',login)
  await run('select',{id:first.focus,model:'custom'})
  await run('logout')
  options.group='default'
  const before=calls.length
  const again=await run('login',login)
  assert.equal(again.routes[0].group,'other')
  assert.equal(again.selected.model,'custom')
  assert.equal(calls.length-before,6)
  assert.equal(count(calls,'/api/hub/self/dsh'),2)
  await run('logout')
  options.models=[{id:'available'}]
  const changed=await run('login',login)
  assert.equal(changed.ready,false)
  assert.equal(changed.suggested,'available')
  assert.notEqual(changed.selected.model,'available')
  await run('logout')
  options.access=['images','stopped','default']
  options.group='other'
  const switched=await run('login',login)
  assert.equal(switched.preferredGroup,null)
  assert.equal(switched.routes.length,0)
  assert.ok(!switched.ready)
  assert.equal((await run('connect',{group:'default'})).routes[0].group,'default')
})

test('default group is preferred, then lowest enabled chat multiplier when no preference is available',async()=>{
  for (const [access,expected] of [[['images','other','default'],'default'],[['images','member','other'],'other']]) {
    const {run}=await setup(mockHub({pools,access}).send)
    assert.equal((await run('login',login)).routes[0].group,expected)
  }
})

test('MFA must complete before setup, and the original manual choice survives verification',async()=>{
  for (const automatic of [false,true]) {
    const {send,calls}=mockHub({mfa:true})
    const {run}=await setup(send)
    const start=await run('login',{...credentials,quickStart:automatic})
    noSecrets(start)
    assert.equal(start.pending,true)
    assert.equal(start.account,undefined)
    assert.equal(calls.length,3)
    const result=await run('verify',{code:'123456',quickStart:!automatic})
    noSecrets(result)
    assert.equal(!!result.ready,automatic)
    assert.equal(count(calls,'/api/status'),1)
    assert.equal(count(calls,'/api/hub/self/dsh'),automatic?1:0)
    assert.equal(count(calls,'/v1/models'),automatic?1:0)
  }
})

test('no relay ticket without a verified member, eligible pool and balance',async()=>{
  for (const [params,kind] of [[{verifySite:true},'VERIFY'],[{owner:2},'EXPIRED'],[{quota:0}],
    [{pools,access:['stopped','images']}],[{access:[]}]]) {
    const {send,calls}=mockHub(params)
    const {run}=await setup(send)
    if (kind) await assert.rejects(run('login',login),{kind})
    else {
      const view=await run('login',login)
      assert.ok(view.account)
      assert.ok(!view.ready)
      assert.equal(view.routes.length,0)
    }
    assert.ok(!calls.some(c=>c.path.includes('/token/') || c.path==='/api/hub/self/dsh'))
  }
})

test('a malformed or mismatched relay ticket cannot reach model discovery',async()=>{
  for (const [ticket,kind] of [[{user:2},'TARGET'],[{group:'wrong'},'TARGET'],[{expires:1},'EXPIRED'],[{ticket:'sk-personal'},'FORMAT']]) {
    const {send,calls}=mockHub({ticket})
    const {run}=await setup(send)
    await assert.rejects(run('login',login),{kind})
    assert.equal(count(calls,'/v1/models'),0)
    assert.equal((await run('status')).routes.length,0)
  }
})

test('an old gateway, network failure or revoked session cannot trigger key creation or a relay retry',async()=>{
  for (const [options,kind] of [[{unsupported:true},'GATEWAY'],[{lostPost:true},'NETWORK'],[{signedOut:true},'EXPIRED']]) {
    const {send,calls}=mockHub(options)
    const {run}=await setup(send)
    await assert.rejects(run('login',login),{kind})
    assert.equal(count(calls,'/api/hub/self/dsh'),1)
    assert.ok(!calls.some(c=>c.path.includes('/token/') || c.path.startsWith('/v1/')))
    const state=await run('status')
    assert.equal(!!state.account,!options.signedOut)
    assert.equal(state.routes.length,0)
  }
})

test('a failed catalog can be retried with the saved session and same ticket without another password',async()=>{
  const options={models:[]}
  const {send,calls}=mockHub(options)
  const {run}=await setup(send)
  await assert.rejects(run('login',login),{kind:'EMPTY'})
  const pending=await run('status')
  assert.ok(pending.account)
  assert.ok(!pending.routes.length)
  noSecrets(pending)
  options.models=[{id:'gpt-6.3-astra'}]
  assert.equal((await run('quickStart')).selected.model,'gpt-6.3-astra')
  assert.equal(count(calls,'/api/hub/self/dsh'),1)
  assert.equal(count(calls,'/api/user/login'),1)
})

test('a valid chat proceeds during a slow overview, but never passes a queued logout', {timeout:5000}, async()=>{
  const {send}=mockHub()
  const started=Promise.withResolvers()
  const release=Promise.withResolvers()
  let hold=false
  const {run,manager,store}=await setup(async(url,init)=>{
    if (hold && new URL(url).pathname==='/api/hub/self/overview') {
      started.resolve()
      await release.promise
    }
    return send(url,init)
  })
  await run('login',{...credentials,quickStart:false})
  const {focus}=await run('connect',{group:'a'})
  const channel=store.state.routes[0]
  await run('select',{id:focus,model:channel.models[0].id})
  let sent=0
  const request=transport(channel,signal,manager.authorize.bind(manager),async(_input,init)=>{
    assert.match(init.headers.get('authorization'),/^Bearer dsh\.fixture\.YQ\.\d+$/)
    sent++
    return Response.json({})
  })
  const chat=()=>request(channel.base+'/responses',{method:'POST',body:'{}'})
  hold=true
  const overview=run('summary')
  await started.promise
  const first=chat()
  try {
    await nextTurn()
    assert.equal(sent,1,'inference must start before releasing the metadata read')
    await first
    const logout=run('logout')
    const denied=assert.rejects(chat(),{kind:'EXPIRED'})
    await nextTurn()
    assert.equal(sent,1)
    release.resolve()
    await Promise.all([overview,logout,denied])
    assert.equal(sent,1)
  } finally {
    release.resolve()
    await Promise.allSettled([first,overview])
    await manager.stop()
  }
})

test('only a matching live route can use the cached grant and concurrent cold requests share one refresh',async()=>{
  const {send,calls}=mockHub()
  const {run,manager,store}=await setup(send)
  await run('login',login)
  const route=store.state.routes[0]
  for (const change of [{key:'stale'},{hub:{...route.hub,user:2}},{hub:{...route.hub,token:99}},{hub:{...route.hub,group:'b'}}]) {
    await assert.rejects(manager.authorize({...route,...change},signal),{kind:'EXPIRED'})
  }
  await assert.rejects(manager.authorize(route,AbortSignal.abort()),{kind:'CANCEL'})
  await manager.stop()
  await assert.rejects(manager.authorize(route,signal),{kind:'CANCEL'})
  const fresh=await setup(send,store.state)
  await Promise.all(Array.from({length:4},()=>fresh.manager.authorize(route,signal)))
  assert.equal(count(calls,'/api/user/auth/refresh'),1)
  assert.equal(count(calls,'/api/hub/self/dsh'),2)
  assert.equal(count(calls,'/v1/models'),1)
  await fresh.run('remove',{id:route.id})
  await assert.rejects(fresh.manager.authorize(route,signal),{kind:'EXPIRED'})
})

test('cancelled setup keeps the signed-in account but does not select a late catalog',async()=>{
  const controller=new AbortController()
  const {send}=mockHub()
  const {manager,run}=await setup(async(url,init)=>{
    const response=await send(url,init)
    if (new URL(url).pathname==='/v1/models') controller.abort()
    return response
  })
  await assert.rejects(manager.dispatch({action:'login',...login},controller.signal),{kind:'CANCEL'})
  const state=await run('status')
  assert.ok(state.account)
  assert.equal(state.routes.length,0)
  assert.ok(!state.ready)
})

test('automatic setup never picks a compatibility alias or an unavailable tool route',async()=>{
  const {run}=await setup(mockHub({models:[
    {id:'auto/gpt-6.3-astra'},{id:'newapi-28-codex/gpt-6.3-astra'},
    {id:'codex/gpt-6.3-astra',capabilities:{streaming:false}},
    {id:'chat-only',supported_endpoint_types:['openai']},
  ]}).send)
  const view=await run('login',login)
  assert.equal(view.ready,false)
  assert.ok(view.focus)
  assert.equal(view.routes[0].models.some(m=>m.id==='chat-only'),false)
})

test('new chat effort survives reauthentication, requires confirmation when unavailable, and rejects a forged level',async()=>{
  const model='codex/gpt-6.3-astra'
  const options={models:[{id:model,reasoning_levels:['max','high','xhigh']}]}
  const {run}=await setup(mockHub(options).send)
  const first=await run('login',login)
  assert.equal(first.selected.reasoningEffort,'max')
  await assert.rejects(run('select',{id:first.focus,model,reasoningEffort:'minimal'}),{kind:'EFFORT'})
  assert.equal((await run('status')).selected.reasoningEffort,'max')
  await run('select',{id:first.focus,model,reasoningEffort:'xhigh'})
  await run('logout')
  assert.equal((await run('login',login)).selected.reasoningEffort,'xhigh')
  await run('logout')
  options.models[0].reasoning_levels=['high']
  const third=await run('login',login)
  assert.equal(third.ready,false)
  assert.equal(third.suggested,model)
})

test('an old compatibility route gets a review prompt when the Codex route is available',async()=>{
  const alias='newapi-28-codex/gpt-6.3-astra'
  const model='codex/gpt-6.3-astra'
  const {run}=await setup(mockHub({models:[{id:alias,reasoning_levels:['high']},{id:model,reasoning_levels:['max']}]}).send)
  const first=await run('login',login)
  await run('select',{id:first.focus,model:alias})
  await run('logout')
  const again=await run('login',login)
  assert.equal(again.ready,false)
  assert.equal(again.suggested,model)
})

test('sparse member catalog requests max for Astra 6.3 but respects explicit restrictions',async()=>{
  for (const [metadata,expected] of [[{},'max'],[{reasoning_levels:['low','high']},'high'],[{reasoning:false},undefined]]) {
    const {run}=await setup(mockHub({models:[{id:'gpt-6.3-astra',...metadata}]}).send)
    const view=await run('login',login)
    assert.equal(view.ready,expected==='max')
    if(expected==='high'){
      assert.equal(view.review,true)
      const manual=await run('select',{id:view.focus,model:'gpt-6.3-astra'})
      assert.equal(manual.selected.reasoningEffort,'high')
    } else assert.equal(view.selected.reasoningEffort,expected)
  }
})

test('a weaker GPT or unrelated tool model needs confirmation when the preferred GPT is unavailable',async()=>{
  for(const first of [{id:'gpt-6.3-astra',reasoning:false},{id:'gpt-5-mini',reasoning_levels:['low']},{id:'auto/gpt-6.3-astra'}]){
    const {run}=await setup(mockHub({models:[first,{id:'other',tool_call:true}]}).send)
    const view=await run('login',login)
    assert.equal(view.ready,false)
    assert.equal(view.review,true)
    assert.notEqual(view.selected.model,'other')
    assert.ok(view.focus)
  }
})

test('losing the most recent group cannot silently activate an older group or affect another member',async()=>{
  const options={access:['a','b'],pools:{a:{enabled:true,ratio:1},b:{enabled:true,ratio:2}}}
  const {send,calls}=mockHub(options)
  const {run,store}=await setup(send)
  await run('login',login)
  const second=await run('connect',{group:'b'})
  await run('select',{id:second.focus,model:'catalog-entry'})
  await run('logout')
  options.access=['a']
  const before=calls.length
  const unavailable=await run('login',login)
  assert.equal(unavailable.preferredGroup,null)
  assert.equal(unavailable.routes.length,0)
  assert.ok(!calls.slice(before).some(c=>c.path.includes('/token/')))
  await run('logout')
  const another=await setup(mockHub({...options,user:2}).send,store.state)
  assert.equal((await another.run('login',login)).ready,true)
})

test('default login connects only one authorized Astra group and respects the baseline price',async()=>{
  for (const ratio of [0.8,1,2]) {
    const {send,calls}=mockHub({group:'a',pools:{
      a:{enabled:true,ratio:1,models:['unrelated']},
      b:{enabled:true,ratio,models:['gpt-6.3-astra']},
    }})
    const {run}=await setup(send)
    const result=await run('login',credentials)
    assert.equal(count(calls,'/api/hub/self/dsh'),ratio>1?0:1)
    if (ratio>1) {
      assert.equal(result.routes.length,0)
      assert.equal(result.selected.model,undefined)
    } else {
      assert.equal(result.routes[0].group,'b')
      assert.equal(result.selected.model,'gpt-6.3-astra')
      assert.equal(result.selected.reasoningEffort,'max')
    }
  }
})

test('an unrelated catalog requires explicit selection and denied capabilities cannot be overridden',async()=>{
  const {run}=await setup(mockHub({models:[
    {id:'unrelated',tool_call:true},{id:'gpt-6.3-astra',tool_call:false},
    {id:'codex/gpt-6.3-astra',capabilities:{streaming:false}},{id:'gpt-5-test',reasoning_levels:['high']},
  ]}).send)
  const result=await run('login',credentials)
  const id=result.focus
  assert.equal(result.review,true)
  assert.equal(result.ready,false)
  for (const model of ['gpt-6.3-astra','codex/gpt-6.3-astra']) {
    await assert.rejects(run('select',{id,model}),{kind:'CAPABILITY'})
  }
  const model='gpt-5-test'
  await run('options',{id,model,options:{reasoning:['max','high']}})
  await assert.rejects(run('select',{id,model,reasoningEffort:'max'}),{kind:'EFFORT'})
  assert.equal((await run('select',{id,model})).selected.reasoningEffort,'high')
})

test('member login suspends manual providers through failure, restart, logout or expiration',async()=>{
  for (const scenario of ['empty','credit','expiry','ok']) {
    const {send}=mockHub({empty:{models:[]},credit:{quota:0}}[scenario])
    let child
    const children={read:()=>child,write:async(route,revision,pool)=>{child={route,revision:revision+1,pool}}}
    const {run,manager,runtime,store}=await setup(send,undefined,children)
    const draft={name:'Magpie',base:'http://127.0.0.1:9000/v1',protocol:'openai-responses',key:'local-fixture',model:'gpt-6.3-astra',options:{}}
    const {focus:id}=await run('save',{draft})
    await run('select',{id,model:draft.model})
    const local=store.state.routes[0]
    const route=runtime.current()
    child={route,revision:0,pool:{enabled:true,choices:[route]}}
    await manager.authorize(local,signal)
    const signingIn=run('login',credentials)
    const denied=assert.rejects(manager.authorize(local,signal),{kind:'PAUSED'})
    if (scenario==='empty') await assert.rejects(signingIn,{kind:'EMPTY'})
    else await signingIn
    await denied
    assert.equal(child.route,undefined)
    assert.deepEqual(child.pool,{enabled:false,choices:[]})
    const state=await run('status')
    assert.equal(state.routes.length,scenario==='empty'||scenario==='credit'?0:1)
    assert.ok(runtime.routes.every(r=>r.hub))
    assert.notEqual(state.selected.provider,id)
    assert.doesNotMatch(JSON.stringify(state),/Magpie|127\.0\.0\.1|local-fixture/)
    assert.equal(store.state.routes[0].key,'local-fixture')
    await assert.rejects(run('select',{id,model:draft.model}),{kind:'CONFLICT'})
    await assert.rejects(run('resumeManual'),{kind:'CONFLICT'})
    await assert.rejects(run('save',{draft}),{kind:'PAUSED'})
    await assert.rejects(run('child',{revision:1,next:route}),{kind:'INPUT'})
    const cold=await setup(mockHub({mismatch:scenario==='expiry'}).send,store.state)
    assert.ok(cold.runtime.routes.every(r=>r.hub))
    if (scenario==='expiry') await assert.rejects(cold.run('summary'),{kind:'EXPIRED'})
    else await cold.run('logout')
    assert.deepEqual(cold.runtime.routes,[])
    const next=await setup(send,cold.store.state)
    assert.deepEqual(next.runtime.routes,[])
    await assert.rejects(next.manager.authorize(local,signal),{kind:'PAUSED'})
    assert.equal((await next.run('resumeManual')).routes[0].id,id)
    await next.manager.authorize(local,signal)
  }
})

test('a pre-upgrade local proxy stays dormant until an explicit choice, but a freshly added one survives restart',async()=>{
  const {send}=mockHub()
  const {run,store}=await setup(send)
  const draft={name:'Legacy',base:'http://localhost:9876/v1',protocol:'openai-responses',key:'fixture',model:'m',options:{}}
  const {focus}=await run('save',{draft})
  assert.equal((await setup(send,store.state)).runtime.routes[0].id,focus)
  const upgraded=await setup(send,{...store.state,manualPaused:undefined})
  assert.deepEqual(upgraded.runtime.routes,[])
  assert.equal((await upgraded.run('status')).manualPaused,true)
  assert.equal((await upgraded.run('login',credentials)).selected.reasoningEffort,'max')
  assert.equal(upgraded.runtime.routes.length,1)
  assert.equal(upgraded.runtime.routes[0].base,'https://api.kelelega.top/v1')
  assert.notEqual(upgraded.runtime.routes[0].id,focus)
  assert.equal((await upgraded.run('logout')).manualPaused,true)
  await upgraded.run('resumeManual')
  assert.equal((await setup(send,upgraded.store.state)).runtime.routes[0].id,focus)
})

test('sparse Code2Api GPT family tags allow Responses without claiming native support or overriding restrictions',async()=>{
  const names=['gpt-6.2-astra','gpt-6.2-sol','gpt-6-sol','gpt-6-astra','gpt-6.1-terra','gpt-6-luna','gpt-6.1-sol','gpt-6.3-astra']
  const models=names.map(id=>({id,supported_endpoint_types:['openai']}))
  models.push({id:'gpt-6.2-other',supported_endpoint_types:['openai'],native_endpoints:['/v1/chat/completions']})
  models.push({id:'codex/gpt-6.3-astra',reasoning_levels:['max']})
  const {run}=await setup(mockHub({models}).send)
  const result=await run('login',credentials)
  assert.equal(result.selected.model,'gpt-6.3-astra')
  assert.equal(result.selected.reasoningEffort,'max')
  const rows=result.routes[0].models
  assert.deepEqual(rows.map(m=>m.id),[...names,'codex/gpt-6.3-astra'])
  for (const m of rows.slice(0,8)) {
    assert.equal(m.responses,undefined)
    assert.equal(m.reasoning,undefined)
    assert.deepEqual(m.selectable,['low','medium','high','xhigh','max'])
  }
})

test('attaching a group from the composer preserves defaults, including existing preferences for the target group',async()=>{
  const {send,calls}=mockHub({group:'a',pools:{a:{enabled:true,ratio:1},b:{enabled:true,ratio:2}}})
  const {run,store}=await setup(send)
  await run('login',credentials)
  const b=await run('connect',{group:'b'})
  await run('select',{id:b.focus,model:'gpt-6.3-astra',reasoningEffort:'high'})
  await run('select',{id:b.routes[0].id,model:'gpt-6.3-astra',reasoningEffort:'max'})
  await run('logout')
  const current=await run('login',credentials)
  const before=store.state.preferences
  const attached=await run('connect',{group:'b',attachOnly:true})
  assert.deepEqual(attached.selected,current.selected)
  assert.deepEqual(attached.routes.map(row=>row.group),['a','b'])
  assert.deepEqual(store.state.preferences,before)
  assert.equal(count(calls,'/api/hub/self/dsh'),4)
  assert.equal(calls.filter(c=>c.path.includes('/api/token/')).length,0)
  const checks=count(calls,'/v1/models')
  await run('connect',{group:'b',attachOnly:true})
  assert.equal(count(calls,'/v1/models'),checks)
})

test('two installations and two groups never create a personal key or store a relay credential',async()=>{
  const {send,calls}=mockHub({pools:{a:{enabled:true,ratio:1},b:{enabled:true,ratio:1}}})
  for (const device of ['111111111111','222222222222']) {
    const {run,store}=await setup(send,{version:1,device,routes:[],skip:false})
    await run('login',login)
    await run('connect',{group:'b',attachOnly:true})
    assert.equal(store.state.routes.length,2)
    assert.ok(store.state.routes.every(route=>!('key' in route) && !('token' in route.hub)))
    assert.doesNotMatch(JSON.stringify(store.state),/dsh\.|short-lived-token|test-member/)
    await run('logout')
  }
  assert.equal(calls.filter(c=>c.path.includes('/token/')).length,0)
})

test('concurrent sends keep their own group and renew expiring tickets once without saving them',async()=>{
  const options={pools:{a:{enabled:true,ratio:1},b:{enabled:true,ratio:2}},ticket:{expires:Math.floor(Date.now()/1000)+15}}
  const {send,calls}=mockHub(options)
  const {run,store,manager}=await setup(send)
  await run('login',login)
  options.ticket={}
  await run('connect',{group:'b',attachOnly:true})
  const [a,b]=store.state.routes
  const credentials=await Promise.all([a,b,a,b].map(route=>manager.authorize(route,signal)))
  assert.match(credentials[0],/^dsh\.fixture\.YQ\./)
  assert.match(credentials[1],/^dsh\.fixture\.Yg\./)
  assert.deepEqual(credentials.slice(0,2),credentials.slice(2))
  assert.equal(count(calls,'/api/hub/self/dsh'),3)
  assert.equal(count(calls,'/api/user/auth/refresh'),0)
  assert.doesNotMatch(JSON.stringify(store.state),/dsh\./)
})

test('a 401 evicts only the rejected group ticket without replaying a chat or discarding a newer ticket',async()=>{
  const {send,calls}=mockHub()
  const {run,manager,store}=await setup(send)
  await run('login',login)
  const channel=store.state.routes[0]
  const first=await manager.authorize(channel,signal)
  let sent=0
  const request=transport(channel,signal,manager.authorize.bind(manager),async(_input,init)=>{
    sent++
    assert.equal(init.headers.get('authorization'),'Bearer '+first)
    assert.equal(init.headers.get('user-agent'),'Code2Api-DSH/0.1.8')
    return Response.json({error:{message:'private'}},{status:401})
  },undefined,manager.discardTicket.bind(manager))
  const res=await request(channel.base+'/responses',{method:'POST',body:'{}'})
  assert.equal(res.status,401)
  assert.equal((await res.json()).error.type,'EXPIRED')
  assert.equal(sent,1)
  assert.equal(count(calls,'/api/hub/self/dsh'),1)
  const next=await manager.authorize(channel,signal)
  assert.notEqual(next,first)
  manager.discardTicket(channel,first)
  assert.equal(await manager.authorize(channel,signal),next)
  assert.equal(count(calls,'/api/hub/self/dsh'),2)
  assert.equal(sent,1)
  noSecrets(await run('status'))
  await manager.stop()
})

test('a rejected catalog ticket is discarded before the next explicit setup',async()=>{
  const {send,calls}=mockHub()
  let rejected=false
  const {run,manager}=await setup(async(url,init)=>{
    if (!rejected && new URL(url).pathname==='/v1/models') {
      rejected=true
      return new Response(null,{status:401})
    }
    return send(url,init)
  })
  await assert.rejects(run('login',login),{kind:'EXPIRED'})
  assert.equal((await run('quickStart')).ready,true)
  assert.equal(count(calls,'/api/hub/self/dsh'),2)
  await manager.stop()
})

async function legacyCatalog() {
  const hub=mockHub({pools:{a:{enabled:true,ratio:1},b:{enabled:true,ratio:2}}})
  const {run,manager,store}=await setup(hub.send)
  await run('login',login)
  const {focus:provider}=await run('connect',{group:'b'})
  await manager.stop()
  const model='gpt-6.2-astra'
  const state={...store.state,preferences:undefined,routes:store.state.routes.map(r=>({...r,models:[{id:model,responses:false}]}))}
  const choice={provider,model,reasoningEffort:'high'}
  return {state,choice}
}

test('a legacy member catalog refreshes just the saved group once, preserving its model, effort and subagents',async()=>{
  const {state,choice}=await legacyCatalog()
  const child={provider:choice.provider,model:choice.model}
  const children={read:()=>({route:child,revision:0,pool:{enabled:true,choices:[child]}}),write:async()=>assert.fail('unexpected reset')}
  const {send,calls}=mockHub({models:[{id:'gpt-6.3-astra'},{id:choice.model,supported_endpoint_types:['openai']}]})
  const {run,manager,store}=await setup(send,state,children,choice)
  const view=await run('status')
  assert.deepEqual(view.selected,choice)
  assert.deepEqual(calls.map(c=>c.path),['/api/user/auth/refresh','/api/hub/self/dsh','/v1/models'])
  assert.match(calls[2].auth,/^Bearer dsh[.]fixture[.]Yg[.]/)
  assert.equal(store.state.routes[0].models[0].responses,false)
  assert.equal(view.unavailable,undefined)
  noSecrets(view)
  await manager.stop()
  const fresh=await setup(send,store.state,children,choice)
  assert.deepEqual((await fresh.run('status')).selected,choice)
  assert.equal(calls.length,3)
  await fresh.manager.stop()
})

test('a failed legacy catalog check keeps the saved group for retry without exposing or using other routes',async()=>{
  const {state,choice}=await legacyCatalog()
  for (const code of ['DENIED','NETWORK','GATEWAY']) {
    const {send,calls}=mockHub({models:[{id:choice.model}]})
    let retry=false
    const app=await setup(async(url,init)=>{
      if (!retry && new URL(url).pathname==='/api/hub/self/dsh') {
        assert.equal(JSON.parse(init.body).group,'b')
        if (code==='NETWORK') throw new Error('private upstream message')
        return new Response(null,{status:code==='DENIED'?403:404})
      }
      return send(url,init)
    },state,undefined,choice)
    const view=await app.run('status')
    assert.equal(view.unavailable.id,choice.provider)
    assert.equal(view.unavailable.code,code)
    assert.deepEqual(view.selected,{})
    assert.deepEqual(app.runtime.current(),choice)
    assert.deepEqual(app.runtime.routes,[])
    assert.deepEqual(calls.map(c=>c.path),['/api/user/auth/refresh'])
    assert.doesNotMatch(JSON.stringify(view),/private upstream message/)
    noSecrets(view)
    await assert.rejects(app.run('select',{id:choice.provider,model:choice.model}),{kind:'INPUT'})
    retry=true
    const next=await app.run('refresh',{id:choice.provider})
    assert.deepEqual(next.selected,choice)
    assert.equal(next.unavailable,undefined)
    await app.manager.stop()
  }
})

test('an updated catalog cannot replace a missing model, denied capability or removed effort',async()=>{
  const {state,choice}=await legacyCatalog()
  for (const row of [{id:'other'},{id:choice.model,native_endpoints:['/v1/chat/completions']},
    {id:choice.model,reasoning_levels:['low']},{id:choice.model,tool_call:false}]) {
    const {send,calls}=mockHub({models:[{id:'gpt-6.3-astra'},row]})
    const app=await setup(send,state,undefined,choice)
    const view=await app.run('status')
    assert.deepEqual(view.selected,{})
    assert.equal(view.unavailable.id,choice.provider)
    assert.equal(view.unavailable.model,choice.model)
    assert.equal(view.unavailable.reasoningEffort,'high')
    assert.equal(app.runtime.current(),choice)
    assert.equal(app.runtime.routes[0].models.some(m=>m.id===choice.model),!!row.reasoning_levels)
    assert.equal(count(calls,'/v1/models'),1)
    assert.equal(count(calls,'/v1/responses'),0)
    await app.manager.stop()
  }
})

test('an expired legacy login remembers its original group and requires review if access was revoked',async()=>{
  const {state,choice}=await legacyCatalog()
  const {send,calls}=mockHub({access:['a']})
  state.session.expires=1
  const app=await setup(send,state,undefined,choice)
  const expired=await app.run('status')
  assert.equal(expired.account,undefined)
  assert.equal(expired.unavailable,undefined)
  assert.equal(calls.length,0)
  const again=await app.run('login',login)
  assert.equal(again.preferredGroup,null)
  assert.deepEqual(again.selected,{})
  assert.equal(count(calls,'/api/hub/self/dsh'),0)
  assert.equal(count(calls,'/v1/models'),0)
  await app.manager.stop()
})
