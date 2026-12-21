/** Exercise the packaged provider, agent retry policy and dispatch without external credentials. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import * as Retry from '@deepseek-ai/dsh-llm-retry'
import { Providers } from '../lib/providers.js'
import * as Safety from '../lib/safety.js'
import { anthropicFrame, anthropicMessageStart, closeMockServers, mockServer, textEvents } from '../../packages/llm/llm-pi-ai/tests/mock-server.ts'

const frame = (delta,reason=null) => JSON.stringify({choices:[{index:0,delta,finish_reason:reason}]})
const refusal = frame({ refusal:'fixture refusal' })
const stop = textEvents.slice(2)
const partial = frame({tool_calls:[{id:'fake-id',index:0,type:'function',function:{name:'fixture',arguments:'{}'}}]})
const responseRefusal = [
  {type:'response.created',response:{id:'r',model:'m',status:'in_progress',output:[]}},
  {type:'response.output_item.added',output_index:0,item:{id:'msg_1',type:'message',role:'assistant',content:[]}},
  {type:'response.content_part.added',output_index:0,content_index:0,part:{type:'refusal',refusal:''}},
  {type:'response.refusal.delta',output_index:0,content_index:0,delta:'fixture refusal'},
  {type:'response.output_item.done',output_index:0,item:{id:'msg_1',type:'message',role:'assistant',content:[{type:'refusal',refusal:'fixture refusal'}]}},
  {type:'response.completed',response:{id:'r',model:'m',status:'completed',usage:{input_tokens:3,output_tokens:1,total_tokens:4}}},
].map(anthropicFrame)
const claudeRefusal = [
  anthropicMessageStart,
  anthropicFrame({type:'message_delta',delta:{stop_reason:'refusal',stop_sequence:null},usage:{output_tokens:1}}),
  anthropicFrame({type:'message_stop'}),
]

async function run(t, protocol, first, {expectRefusal=false, retry, mismatch=false} = {}) {
  const server = await mockServer([first,{events:textEvents}])
  const ctx = new Context()
  const providers = new Providers(ctx,async()=>{})
  t.after(async()=>{ providers.dispose();await ctx.fiber.dispose();await closeMockServers() })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(Retry)
  await ctx.plugin(AgentLoop,{})
  let calls = 0
  ctx.tools.register({
    name:'fixture', description:'Only counts calls', parameters:{type:'object',properties:{}},
    output:{schema:{type:'string'},render:()=>[{type:'text',text:'ok'}]},
    async execute(){calls++;return 'ok'},
  })
  let fallback = 0
  ctx.on('agent/request-error', (input,next)=>{
    if (input.failure.code === 'CONTENT_REFUSED' || input.failure.code === 'INVALID_RESPONSE') { fallback++; return Promise.resolve({kind:'retry'}) }
    return next()
  })
  await ctx.plugin(Safety)
  const model = mismatch ? 'codex/gpt-6.3-astra' : 'm'
  const channel={id:'c2a-test',name:'local',protocol,base:server.url,key:'sk-fixture',models:[{id:model}],options:{seconds:5,retries:2}}
  providers.replace([channel])
  const agent = await ctx.agentLoop.create('isolated-fixture',{provider:channel.id,model})
  const idle = agent.whenIdle()
  agent.followup(createUserMessage({content:[{type:'text',text:'Read the documentation for content_filter.'}],source:{kind:'user'}}))
  await idle
  const events = agent.session.snapshotEvents()
  assert.deepEqual(events.filter(e=>e.type==='llm/retry').map(e=>e.data.failure.code),retry?[retry]:[])
  assert.equal(server.requests.length,retry?2:1)
  assert.equal(fallback,0)
  assert.equal(calls,0)
  assert.equal(events.some(e=>e.type==='tool/call'),false)
  assert.equal(events.some(e=>e.type==='assistant/message'),!expectRefusal && !mismatch)
  if (mismatch) {
    assert.match(JSON.stringify(events.find(e=>e.type==='turn/end').data),/INVALID_RESPONSE/)
    assert.equal(events.filter(e=>e.type==='assistant/attempt').length,1)
  }
  if (expectRefusal) {
    const final = events.find(e=>e.type==='turn/end')
    assert.match(JSON.stringify(final.data),/CONTENT_REFUSED/)
    assert.doesNotMatch(JSON.stringify(events),/private-fixture-detail/)
    assert.equal(events.filter(e=>e.type==='assistant/attempt').length,1)
  }
}

for (const [label,protocol,events] of [
  ['structured refusal','openai-completions',[textEvents[0],refusal,...stop]],
  ['filtered output','openai-completions',[textEvents[0],frame({},'content_filter'),'[DONE]']],
  ['refused partial tool call','openai-completions',[textEvents[0],partial,refusal,frame({},'tool_calls'),'[DONE]']],
  ['refusal before early EOF','openai-completions',[textEvents[0],refusal]],
  ['Responses','openai-responses',responseRefusal],
  ['Messages','anthropic-messages',claudeRefusal],
]) test(label+' stops retries, fallback and tool dispatch',t=>run(t,protocol,{events},{expectRefusal:true}))

for (const [label, first] of [
  ['gateway decision', {status:403, headers:{'x-code2api-policy':'refused'}, body:'private-fixture-detail'}],
  ['identical request cooldown', {status:403, headers:{'x-code2api-policy':'repeated_refusal','retry-after':'60'}, body:'private-fixture-detail'}],
  ['provider safety error despite transient status', {status:503,body:JSON.stringify({error:{code:'content_policy_violation',message:'private-fixture-detail'}})}],
]) test(label+' stops before retry without exposing details',t=>run(t,'openai-completions',first,{expectRefusal:true}))

test('quoted fields and a null refusal are ordinary assistant text',t=>run(t,'openai-completions',{
  events:[textEvents[0],frame({content:'Documentation: {"refusal":"example"}',refusal:null}),...stop],
}))
for (const [reason,first] of [
  ['EMPTY_RESPONSE',{events:[textEvents[0],...stop]}],
  ['RATE_LIMIT',{status:429,body:'{}'}],
  ['SERVER',{status:503,body:JSON.stringify({error:{code:'server_error',message:'refusal'}})}],
]) test(reason+' keeps recovery on the same route',t=>run(t,'openai-completions',first,{retry:reason}))

for (const fault of ['late effort mismatch','missing terminal event']) test(fault+' discards the pending tool call and commits one failed attempt',t=>{
  const response={id:'resp_guard',model:'codex/gpt-6.3-astra',reasoning:{effort:'max'}}
  const item={id:'fc_guard',call_id:'call_guard',type:'function_call',name:'fixture',arguments:'{}'}
  const events=[
    {type:'response.created',response:{...response,status:'in_progress',output:[]}},
    {type:'response.output_item.added',output_index:0,item:{...item,arguments:''}},
    {type:'response.function_call_arguments.delta',output_index:0,item_id:item.id,delta:'{}'},
    {type:'response.output_item.done',output_index:0,item},
    {type:'response.completed',response:{...response,reasoning:{effort:'low'},status:'completed',output:[item]}},
  ].map(anthropicFrame)
  if (fault==='missing terminal event') events.pop()
  return run(t,'openai-responses',{events},{mismatch:true})
})
