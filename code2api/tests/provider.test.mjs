import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Providers } from '../lib/providers.js'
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
