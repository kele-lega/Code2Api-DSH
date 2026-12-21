import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Providers } from '../lib/providers.js'
import { API } from '../lib/domain.js'
import { assemble } from '../../packages/llm/llm-pi-ai/tests/assemble.ts'
import { closeMockServers, mockServer, textEvents, anthropicTextEvents } from '../../packages/llm/llm-pi-ai/tests/mock-server.ts'

const responses=[
  {type:'response.created',response:{id:'resp_1',status:'in_progress',model:'m',output:[]}},
  {type:'response.output_item.added',output_index:0,item:{id:'msg_1',type:'message',role:'assistant',content:[]}},
  {type:'response.content_part.added',output_index:0,content_index:0,part:{type:'output_text',text:'',annotations:[]}},
  {type:'response.output_text.delta',output_index:0,content_index:0,delta:'hello'},
  {type:'response.output_item.done',output_index:0,item:{id:'msg_1',type:'message',role:'assistant',content:[{type:'output_text',text:'hello',annotations:[]}]}},
  {type:'response.completed',response:{id:'resp_1',model:'m',status:'completed',usage:{input_tokens:3,output_tokens:1,total_tokens:4}}},
].map(data=>({event:data.type,data:JSON.stringify(data)}))

for (const [protocol,events,path] of [
  ['openai-completions',textEvents,'/chat/completions'],
  ['openai-responses',responses,'/responses'],
  ['anthropic-messages',anthropicTextEvents,'/v1/messages'],
]) test(protocol+' streams via the real Harness adapter with an isolated credential',async t=>{
  const server=await mockServer([{events}])
  const ctx=new Context()
  await ctx.plugin(LlmRuntime)
  const providers=new Providers(ctx,async()=>{})
  t.after(async()=>{providers.dispose();await ctx.fiber.dispose();await closeMockServers()})
  const channel={id:'c2a-test',name:'local',protocol,base:server.url,key:'sk-fixture',models:[{id:'m'}],options:{seconds:5,retries:0}}
  providers.replace([channel])
  const result=await assemble(ctx,{
    provider:channel.id,model:'m',messages:[createUserMessage({content:[{type:'text',text:'hi'}],source:{kind:'model',provider:'test',model:'m'}})],
    tools:[{name:'inspect',description:'Read test',parameters:{type:'object',properties:{}}}],
  })
  assert.equal(result.message.content[0].text,'hello')
  assert.equal(result.usage.inputTokens,3)
  assert.equal(result.usage.outputTokens,1)
  assert.equal(server.paths[0].split('?')[0],path)
  assert.equal(server.requests[0].tools.length,1)
  if (protocol==='anthropic-messages') assert.equal(server.headers[0]['x-api-key'],'sk-fixture')
  else assert.equal(server.headers[0].authorization,'Bearer sk-fixture')
  providers.replace([])
  assert.equal(server.requests.length,1)
})

for (const action of ['remove','cancel','rotate']) test(action + ' disconnects a waiting SSE request without replay', {timeout:10000}, async t=>{
  const server=await mockServer([{holdOpen:true,events:[textEvents[0]]}])
  const ctx=new Context()
  await ctx.plugin(LlmRuntime)
  const providers=new Providers(ctx,async()=>{})
  t.after(async()=>{providers.dispose();await ctx.fiber.dispose();await closeMockServers()})
  const channel={id:'c2a-abort',name:'local',protocol:'openai-completions',base:server.url,
    key:'sk-fixture',models:[{id:'m'}],options:{seconds:30,retries:0}}
  providers.replace([channel])
  const controller=new AbortController()
  const stream=assemble(ctx,{signal:controller.signal,provider:'c2a-abort',model:'m',messages:[createUserMessage({
    content:[{type:'text',text:'hi'}],source:{kind:'model',provider:'test',model:'m'},
  })]})

  await server.requestReceived
  let closed=false
  void server.responseClosed.then(()=>{closed=true})
  providers.replace([{...channel,options:{seconds:25,retries:1},overrides:[{model:'m',values:{temperature:0.25}}]}])
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(closed,false)
  if (action === 'remove') providers.replace([])
  else if (action === 'rotate') providers.replace([{...channel,key:'new-fixture'}])
  else controller.abort()
  const [result]=await Promise.all([stream,server.responseClosed])
  assert.equal(result.finish.kind,action === 'cancel' ? 'aborted' : 'error')
  assert.equal(server.requests.length,1)
})

const pinned = 'codex/gpt-6.3-astra'
function responseEvents(model, effort, final = {}) {
  return responses.map(frame => {
    const data = JSON.parse(frame.data)
    if (data.response) {
      data.response.model = model
      if (effort) data.response.reasoning = {effort}
      if (data.type === 'response.completed') Object.assign(data.response,final)
    }
    return {event:data.type,data:JSON.stringify(data)}
  })
}

async function reasoningFixture(t, events) {
  const server = await mockServer(events.map(events => ({events})))
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  const providers = new Providers(ctx,async()=>{})
  t.after(async()=>{providers.dispose();await ctx.fiber.dispose();await closeMockServers()})
  const route={id:'c2a-verified',name:'local',protocol:'openai-responses',base:server.url,key:'fixture',
    models:[{id:pinned,reasoning:['max','high','xhigh'],outputLimit:128000,context:272000},{id:'simple'}],
    options:{seconds:10,retries:0}}
  providers.replace([route])
  const ask = options => assemble(ctx,{provider:route.id,model:pinned,
    messages:[createUserMessage({content:[{type:'text',text:'test'}],source:{kind:'user'}})],...options})
  return {ctx,server,ask,route,providers}
}

test('Responses carries the actual per-model default and preserves smaller explicit effort and cap',async t=>{
  const {ctx,server,ask,route}=await reasoningFixture(t,[responseEvents(pinned,'max'),responseEvents(pinned,'high')])
  const info=await ctx.llm.resolveModelInfo(route.id,pinned)
  assert.equal(info.reasoning.defaultEffort,'max')
  assert.equal(info.defaultMaxTokens,undefined)
  assert.equal((await ctx.llm.resolveModelInfo(route.id,'simple')).reasoning,undefined)
  assert.equal((await ask({})).message.content[0].text,'hello')
  assert.equal((await ask({reasoningEffort:'high',maxTokens:2048})).message.content[0].text,'hello')
  assert.ok(server.requests.every(r=>r.reasoning.context===undefined))
  assert.deepEqual(server.requests.map(r=>[r.model,r.reasoning.effort,r.max_output_tokens,r.store,r.include]),
    [[pinned,'max',undefined,false,['reasoning.encrypted_content']],[pinned,'high',2048,false,['reasoning.encrypted_content']]])
})

for (const [label,events] of [
  ['wrong model',responseEvents('other/gpt-6.3-astra','max')],
  ['disabled reasoning',responseEvents(pinned,'disabled')],
  ['missing effort',responseEvents(pinned,undefined)],
  ['missing final model',responseEvents(pinned,'max',{model:null})],
  ['missing final reasoning',responseEvents(pinned,'max',{reasoning:null})],
  ['missing terminal event',responseEvents(pinned,'max').slice(0,-1)],
  ['late downgrade',responseEvents(pinned,'max',{reasoning:{effort:'low'}})],
  ['late route change',responseEvents(pinned,'max',{model:'other'})],
]) test('Responses rejects '+label+' without a retry',async t=>{
  const {ask,server}=await reasoningFixture(t,[events])
  const result=await ask({})
  assert.equal(result.finish.kind,'error')
  assert.equal(result.finish.failure.code,'INVALID_RESPONSE')
  assert.equal(server.requests.length,1)
})

test('a Responses output limit ends the attempt with an actionable error',async t=>{
  const events=responseEvents(pinned,'max')
  const last=JSON.parse(events.pop().data)
  last.type='response.incomplete'
  last.response.status='incomplete'
  last.response.incomplete_details={reason:'max_output_tokens'}
  events.push({event:last.type,data:JSON.stringify(last)})
  const {ask,server}=await reasoningFixture(t,[events])
  const result=await ask({})
  assert.equal(result.finish.kind,'error')
  assert.match(result.finish.failure.message,/输出上限/)
  assert.equal(server.requests.length,1)
})

test('only a tool-enabled request updates the bounded gateway record and replacement clears it',async t=>{
  const {ask,route,providers}=await reasoningFixture(t,[
    responseEvents(pinned,'max'),responseEvents(pinned,'high'),
    responseEvents(pinned,'max',{reasoning:{effort:'low'}}),responseEvents(pinned,'max',{model:'private-wrong-route'}),
  ])
  const tools=[{name:'inspect',description:'Private fixture',parameters:{type:'object',properties:{}}}]
  assert.equal(providers.lastCheck(route.id),undefined)
  await ask({tools})
  const first=providers.lastCheck(route.id)
  assert.deepEqual(first,{time:first.time,model:pinned,level:'max',result:'confirmed'})
  await ask({reasoningEffort:'high'})
  assert.deepEqual(providers.lastCheck(route.id),first)
  assert.equal((await ask({tools})).finish.kind,'error')
  assert.equal(providers.lastCheck(route.id).result,'effort')
  assert.equal((await ask({tools})).finish.kind,'error')
  const blocked=providers.lastCheck(route.id)
  assert.deepEqual(blocked,{time:blocked.time,model:pinned,level:'max',result:'model'})
  providers.replace([{...route,key:'rotated'}])
  assert.equal(providers.lastCheck(route.id),undefined)
})

test('native member selection cannot send to a route with disabled tools or streaming',async t=>{
  const {ask,route,providers,server}=await reasoningFixture(t,[])
  for(const denied of [{tools:false},{streaming:false},{responses:false}]){
    providers.replace([{...route,hub:{user:1,group:'member',token:1},models:[{id:pinned,reasoning:['max'],...denied}]}])
    const result=await ask({})
    assert.equal(result.finish.kind,'error')
    assert.equal(result.finish.failure.code,'INVALID_REQUEST')
  }
  assert.equal(server.requests.length,0)
})

test('member Responses requests compatible earlier reasoning and records only the reported mode or removal',async t=>{
  const ctx=new Context()
  await ctx.plugin(LlmRuntime)
  const providers=new Providers(ctx,async()=>'dsh.fixture.YQ.1')
  t.after(async()=>{providers.dispose();await ctx.fiber.dispose()})
  const known=['gpt-6.3-astra','gpt-6.2-astra','gpt-6-astra','gpt-6-luna','gpt-6.2-sol','gpt-6.1-sol','gpt-6-sol','gpt-6.1-terra']
  const channel={id:'c2a-member',name:'member',base:API,protocol:'openai-responses',hub:{user:1,group:'test'},
    models:[...known,'gpt-6-future'].map(id=>({id,reasoning:['max']})),options:{seconds:10,retries:0}}
  providers.replace([channel])
  const calls=[]
  let final
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    const request=new Request(input,init)
    assert.equal(request.url,API+'/responses')
    const body=await request.json()
    calls.push(body.reasoning)
    const events=responseEvents(body.model,'max',final)
    const stream=events.map(event=>'event: '+event.event+'\ndata: '+event.data+'\n\n').join('')
    return new Response(stream,{headers:{'content-type':'text/event-stream'}})
  })
  const ask=async(model,echo,history)=>{
    final=echo
    const result=await assemble(ctx,{provider:channel.id,model,
      tools:[{name:'inspect',description:'fixture',parameters:{type:'object',properties:{}}}],
      messages:[createUserMessage({content:[{type:'text',text:'fixture'}],source:{kind:'user'}})]})
    assert.equal(result.message.content[0].text,'hello')
    const record=providers.lastCheck(channel.id)
    assert.deepEqual(record,{model,level:'max',time:record.time,result:'confirmed',...history?{history}:{}})
    assert.equal(calls.at(-1).context,known.includes(model)?'all_turns':undefined)
  }
  for(const model of known) await ask(model,{reasoning:{effort:'max',context:'all_turns'}},'all_turns')
  await ask(known[0],{reasoning:{effort:'max',context:'current_turn'}},'current_turn')
  await ask(known[0],{reasoning:{effort:'max',context:'private-value'},input_transformations:[null,{}]},'unknown')
  await ask(known[0],{},'unknown')
  await ask(known[0],{reasoning:{effort:'max',context:'all_turns'},input_transformations:[
    {type:'reasoning',action:'removed',reason:'organization_mismatch',id:'private-id'}]},'removed')
  await ask('gpt-6-future',{},undefined)
  assert.equal(calls.length,known.length+5)
})
