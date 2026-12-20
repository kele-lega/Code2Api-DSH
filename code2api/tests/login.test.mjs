import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { credentials, mockHub, setup } from './member-fixture.mjs'
import { transport } from '../lib/providers.js'

const login = { ...credentials, quickStart:true }
const signal = new AbortController().signal
const count = (calls,path) => calls.filter(c=>c.path===path).length
const noSecrets = result => assert.doesNotMatch(JSON.stringify(result),/test-session|hidden-flow|dummy-password|test-member|short-lived-token/)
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
    {id:'interactive',supported_endpoint_types:['openai-response'],capabilities:{tools:true,streaming:true}},
  ]})
  const {run,store}=await setup(send)
  const view=await run('login',login)
  assert.equal(view.ready,true)
  assert.deepEqual(view.selected,{provider:view.focus,model:'interactive'})
  assert.equal(view.routes[0].group,'member')
  assert.equal(store.state.preferences[0].model,'interactive')
  assert.deepEqual(calls.map(c=>c.path),['/api/user/login/encryption-key','/api/status','/api/user/login',
    '/api/hub/self/overview','/api/token/search','/api/token/','/api/token/17/key','/v1/models'])
  noSecrets(view)
  await run('summary')
  assert.equal(count(calls,'/api/status'),2,'an explicit refresh must read current site settings')
})

test('returning members keep their selection, restricted groups and removed models fall back to available choices',async()=>{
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
  assert.equal(calls.length-before,7)
  assert.equal(count(calls,'/api/token/'),1)
  await run('logout')
  options.models=[{id:'available'}]
  const changed=await run('login',login)
  assert.equal(changed.selected.model,'available')
  await run('logout')
  options.access=['images','stopped','default']
  options.group='other'
  assert.equal((await run('login',login)).routes[0].group,'default')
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
    assert.equal(count(calls,'/api/token/'),automatic?1:0)
    assert.equal(count(calls,'/v1/models'),automatic?1:0)
  }
})

test('no automatic key creation without a verified member, eligible pool and balance',async()=>{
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
    assert.ok(!calls.some(c=>c.path.includes('/token/')))
  }
})

test('only an exact, active, owned device token permits key retrieval',async()=>{
  for (const token of [{name:'other'},{user_id:2},{group:'wrong'},{status:2},{expired_time:1},{unlimited_quota:false,remain_quota:0}]) {
    const {send,calls}=mockHub({token})
    const {run}=await setup(send)
    await assert.rejects(run('login',login),{kind:'CREATE'})
    assert.equal(count(calls,'/api/token/17/key'),0)
    assert.equal((await run('status')).routes.length,0)
  }
})

test('legacy and interrupted creation responses reconcile without reissuing the POST',async()=>{
  for (const options of [{legacy:true},{lostPost:true}]) {
    const {send,calls}=mockHub(options)
    const {run}=await setup(send)
    assert.equal((await run('login',login)).ready,true)
    assert.equal(count(calls,'/api/token/'),1)
    assert.equal(count(calls,'/api/token/search'),2)
  }
})

test('a failed catalog can be retried with the saved session and same key without another password',async()=>{
  const options={models:[]}
  const {send,calls}=mockHub(options)
  const {run}=await setup(send)
  await assert.rejects(run('login',login),{kind:'EMPTY'})
  const pending=await run('status')
  assert.ok(pending.account)
  assert.ok(!pending.routes.length)
  noSecrets(pending)
  options.models=[{id:'back'}]
  assert.equal((await run('quickStart')).selected.model,'back')
  assert.equal(count(calls,'/api/token/'),1)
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
  await run('login',credentials)
  const {focus}=await run('connect',{group:'a'})
  const channel=store.state.routes[0]
  await run('select',{id:focus,model:channel.models[0].id})
  let sent=0
  const request=transport(channel,signal,manager.authorize.bind(manager),async(_input,init)=>{
    assert.equal(init.headers.get('authorization'),'Bearer sk-test-member')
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
