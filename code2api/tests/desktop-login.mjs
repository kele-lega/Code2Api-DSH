/** Run the real desktop and Host with a synthetic network boundary in a disposable profile. */
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { credentials, mockHub } from './member-fixture.mjs'
import { HUB } from '../lib/domain.js'
import { Vault } from '../lib/vault.js'

export function stageLogin(temp, desktop, offline=false) {
  const root = join(temp,offline?'offline-app':'member-app')
  cpSync(desktop,join(root,'desktop'),{recursive:true})
  mkdirSync(join(root,'public'))
  cpSync(join(desktop,'../public/seal.webp'),join(root,'public/seal.webp'))
  const entry = pathToFileURL(join(desktop,'../desktop.mjs')).href
  // No test endpoint or switch is built into the shipped app.
  writeFileSync(join(root,'desktop.mjs'),`
    import { memberFetch } from ${JSON.stringify(import.meta.url)}
    globalThis.fetch = memberFetch(${offline})
    await import(${JSON.stringify(entry)})
  `)
  return join(root,'desktop')
}

export function memberFetch(offline=false) {
  const levels = ['low','medium','high','xhigh','max','ultra','persistent']
  const { send } = mockHub({group:'a',pools:{
    a:{enabled:true,ratio:1}, b:{enabled:true,ratio:2},
  },models:[
    {id:'newapi-28-codex/gpt-6.3-astra',reasoning_levels:levels,tool_call:true},
    {id:'gpt-6.3-astra',supported_endpoint_types:['openai']},
    {id:'gpt-6.2-astra',reasoning_efforts:['low','high','xhigh'],tool_call:true},
  ]})
  return async (input,init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    assert.equal(url.origin,HUB)
    if (offline && url.pathname === '/api/hub/self/dsh') {
      offline=false
      throw new TypeError('private offline fixture')
    }
    if (url.pathname !== '/v1/responses') return send(url,init)
    const req = new Request(input,init)
    assert.equal(req.headers.has('cookie'),false)
    assert.equal(req.headers.has('x-aihub-fallback'),false)
    const body = await req.json()
    assert.equal(body.model,'gpt-6.3-astra')
    const title=!body.tools?.length
    const switched=!title && JSON.stringify(body.input).includes('C2A-SWITCHED-CHAT')
    assert.match(req.headers.get('authorization'),/^Bearer dsh\.fixture\.YQ\.\d+$/)
    const chatEffort=switched?'high':'max'
    assert.equal(body.reasoning.effort,title?'low':chatEffort)
    assert.equal(body.reasoning.context,'all_turns')
    assert.equal(body.store,false)
    assert.ok(body.include.includes('reasoning.encrypted_content'))
    assert.equal(body.stream,true)
    assert.ok(JSON.stringify(body.input).includes('C2A-FIRST-CHAT'))
    const reply=switched?'C2A-SWITCHED-REPLY':'C2A-FIRST-REPLY'
    const text=title?'Sample title':reply
    const msg={id:switched?'msg_2':'msg_1',type:'message',role:'assistant',phase:'final_answer'}
    const part={type:'output_text',text:'',annotations:[]}
    const response={id:switched?'resp_2':'resp_1',model:body.model,reasoning:body.reasoning}
    const prior={id:'rs_first',type:'reasoning',summary:[],encrypted_content:'fixture-replay'}
    const done={...msg,content:[{...part,text}]}
    const final={...response,status:'completed',usage:{input_tokens:3,output_tokens:1,total_tokens:4},output:[done]}
    if (switched) {
      assert.deepEqual(body.input.find(item=>item.type==='reasoning'),prior)
      assert.equal(body.input.find(item=>item.role==='assistant').phase,'final_answer')
      final.input_transformations=[{type:'reasoning',id:prior.id,action:'removed',reason:'prefix_mismatch'}]
    } else if (!title) final.output.unshift(prior)
    const index=switched || title ? 0 : 1
    const events=[
      {type:'response.created',response:{...response,status:'in_progress',output:[]}},
      ...index===0 ? [] : [
        {type:'response.output_item.added',output_index:0,item:{id:prior.id,type:'reasoning',summary:[]}},
        {type:'response.output_item.done',output_index:0,item:{id:prior.id,type:'reasoning',summary:[]}},
      ],
      {type:'response.output_item.added',output_index:index,item:{...msg,content:[]}},
      {type:'response.content_part.added',output_index:index,content_index:0,part},
      {type:'response.output_text.delta',output_index:index,content_index:0,delta:text},
      {type:'response.output_item.done',output_index:index,item:done},
      {type:'response.completed',response:final},
    ]
    const stream=events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join('')
    return new Response(stream,{headers:{'content-type':'text/event-stream'}})
  }
}

export async function stageLegacyCatalog(profile) {
  const vault=new Vault(join(profile,'code2api'))
  const state=await vault.read()
  const route=state.routes.find(r=>r.hub?.group==='a')
  route.models=[{id:'gpt-6.3-astra',responses:false}]
  await vault.write(state)
}

export async function checkCatalogRetry(page) {
  await page.locator('[data-code2api-start]').first().click()
  const dialog=page.locator('#code2api dialog')
  const retry=dialog.locator('[data-do=refresh]')
  await retry.waitFor()
  assert.match(await dialog.textContent(),/Code2Api · a · gpt-6[.]3-astra · max/)
  assert.match(await dialog.textContent(),/无法连接/)
  assert.doesNotMatch(await dialog.textContent(),/private offline fixture/)
  assert.equal(await dialog.locator('select').count(),0)
  if (process.env.C2A_TEST_SCREENSHOTS) await dialog.screenshot({path:join(process.env.C2A_TEST_SCREENSHOTS,'retry-catalog.png')})
  await retry.click()
  await dialog.waitFor({state:'hidden'})
  const quick=page.locator('[data-code2api-quick]').first()
  assert.equal(await quick.locator('[data-c2a-model]').inputValue(),'gpt-6.3-astra')
  assert.equal(await quick.locator('[data-c2a-effort]').inputValue(),'max')
  assert.match(await quick.locator('[data-c2a-group] option:checked').textContent(),/Code2Api · a/)
}

export async function checkFirstChat(page) {
  await page.locator('[data-code2api-start]').first().click()
  const dialog = page.locator('#code2api dialog')
  if (process.env.C2A_TEST_SCREENSHOTS) await dialog.screenshot({path:join(process.env.C2A_TEST_SCREENSHOTS,'login.png')})
  await dialog.locator('[name=username]').fill(credentials.username)
  await dialog.locator('[name=password]').fill(credentials.password)
  assert.equal(await dialog.locator('[name=quickStart]').isChecked(),true)
  await dialog.locator('#login button[type=submit]').click()
  await dialog.waitFor({state:'hidden'})
  const quick = page.locator('[data-code2api-quick]').first()
  await quick.waitFor()
  const group = quick.locator('[data-c2a-group]')
  const model = quick.locator('[data-c2a-model]')
  const effort = quick.locator('[data-c2a-effort]')
  const confirm = quick.locator('[data-c2a-confirm]')
  const settled = (id, level) => page.waitForFunction(([id,level]) => {
    const q=document.querySelector('[data-code2api-quick]')
    return q?.querySelector('[data-c2a-model]')?.value === id
      && q.querySelector('[data-c2a-effort]')?.value === level && !q.querySelector('[data-c2a-effort]').disabled
  }, [id,level])
  await settled('gpt-6.3-astra','max')
  if (process.env.C2A_TEST_SCREENSHOTS) {
    const folder = process.env.C2A_TEST_SCREENSHOTS
    const size = await page.evaluate(()=>({width:innerWidth,height:innerHeight}))
    const theme = await page.evaluate(()=>document.body.hasAttribute('data-ds-dark-theme'))
    for (const width of [1260,480]) {
      if (width === 480) {
        await page.locator('[data-sidebar-toggle]').first().click()
        await page.locator('[data-sidebar-scrollport]').waitFor({state:'hidden'})
      }
      await page.setViewportSize({width,height:800})
      await page.evaluate(dark => document.body.toggleAttribute('data-ds-dark-theme',dark),width===480)
      await page.screenshot({path:join(folder,'quick-'+width+'.png')})
      assert.ok(await quick.evaluate(node=>node.scrollWidth<=node.clientWidth))
    }
    await page.evaluate(dark=>document.body.toggleAttribute('data-ds-dark-theme',dark),theme)
    await page.setViewportSize(size)
  }
  assert.equal(await group.locator('option').count(),3)
  assert.deepEqual(await effort.locator('option').evaluateAll(options=>options.map(o=>o.value)),['low','medium','high','xhigh','max'])
  const original = page.locator('#root [data-composer-input=true][contenteditable=true]').first()
  if (process.env.C2A_TEST_SCREENSHOTS) await original.focus()
  assert.equal(await original.evaluate(el=>document.activeElement===el),true)
  await page.keyboard.insertText('C2A-FIRST-CHAT')
  await page.keyboard.press('Enter')
  await page.locator('#root').getByText('C2A-FIRST-REPLY',{exact:false}).first().waitFor()
  await settled('gpt-6.3-astra','max')
  await page.locator('[data-code2api-account]').first().click()
  const proof=dialog.locator('[data-c2a-proof]')
  await proof.waitFor()
  assert.match(await proof.textContent(),/gpt-6\.3-astra · max · 模型和档位回显一致/)
  assert.match(await dialog.textContent(),/新会话 · 按分组策略路由/)
  assert.doesNotMatch(await dialog.textContent(),/仅限主渠道/)
  const history=dialog.locator('[data-c2a-history]')
  assert.match(await history.textContent(),/允许沿用兼容的历史推理/)
  if (process.env.C2A_TEST_SCREENSHOTS) await dialog.screenshot({path:join(process.env.C2A_TEST_SCREENSHOTS,'proof.png')})
  await dialog.locator('[data-do=close]').click()
  await group.selectOption('manage')
  await dialog.locator('#attach').waitFor()
  assert.equal(await dialog.locator('#attach [name=group]').inputValue(),'b')
  const groupA=await group.inputValue()
  await dialog.locator('#attach button[type=submit]').click()
  await dialog.waitFor({state:'hidden'})
  await group.locator('option').filter({hasText:'Code2Api · b'}).first().waitFor({state:'attached'})
  assert.equal(await group.inputValue(),groupA)
  const groupB=await group.locator('option').filter({hasText:'Code2Api · b'}).evaluateAll(rows=>rows.find(o=>!o.textContent.includes('codex')).value)
  await group.selectOption(groupB)
  await confirm.click()
  await page.waitForFunction(id=>document.querySelector('[data-c2a-group]')?.value===id,groupB)
  await group.selectOption(groupA)
  await confirm.click()
  await page.waitForFunction(id=>document.querySelector('[data-c2a-group]')?.value===id,groupA)
  await original.focus()
  await page.keyboard.insertText('C2A-SWITCHED-CHAT')
  await model.selectOption('gpt-6.2-astra')
  await confirm.click()
  await settled('gpt-6.2-astra','xhigh')
  await model.selectOption('gpt-6.3-astra')
  await settled('gpt-6.3-astra','xhigh')
  await effort.selectOption('high')
  await settled('gpt-6.3-astra','high')
  await group.selectOption({index:0})
  await confirm.click()
  await settled('newapi-28-codex/gpt-6.3-astra','high')
  await group.selectOption({index:1})
  await confirm.click()
  await settled('gpt-6.3-astra','high')
  assert.ok((await original.textContent()).includes('C2A-SWITCHED-CHAT'))
  await original.focus()
  const box=page.locator('#root [data-composer-input=true][contenteditable=true]')
  await box.waitFor()
  assert.equal(await box.evaluate(element=>document.activeElement===element),true)
  await page.keyboard.press('Enter')
  await page.locator('#root').getByText('C2A-SWITCHED-REPLY',{exact:false}).first().waitFor()
  assert.equal(await page.locator('#code2api dialog[open]').count(),0)
  await settled('gpt-6.3-astra','high')
  await page.locator('[data-code2api-account]').first().click()
  await history.waitFor()
  assert.match(await history.textContent(),/部分历史推理已被移除/)
  assert.doesNotMatch(await dialog.textContent(),/fixture-replay|rs_first|prefix_mismatch/)
  if (process.env.C2A_TEST_SCREENSHOTS) await dialog.screenshot({path:join(process.env.C2A_TEST_SCREENSHOTS,'history.png')})
  await dialog.locator('[data-do=close]').click()
}
