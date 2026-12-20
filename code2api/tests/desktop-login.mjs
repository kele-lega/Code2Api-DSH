/** Run the real desktop and Host with a synthetic network boundary in a disposable profile. */
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { credentials, mockHub } from './member-fixture.mjs'
import { HUB } from '../lib/domain.js'

export function stageLogin(temp, desktop) {
  const root = join(temp,'member-app')
  cpSync(desktop,join(root,'desktop'),{recursive:true})
  mkdirSync(join(root,'public'))
  cpSync(join(desktop,'../public/seal.webp'),join(root,'public/seal.webp'))
  const entry = pathToFileURL(join(desktop,'../desktop.mjs')).href
  // No test endpoint or switch is built into the shipped app.
  writeFileSync(join(root,'desktop.mjs'),`
    import { memberFetch } from ${JSON.stringify(import.meta.url)}
    globalThis.fetch = memberFetch()
    await import(${JSON.stringify(entry)})
  `)
  return join(root,'desktop')
}

export function memberFetch() {
  const { send } = mockHub({models:[{id:'chat-only'},{id:'test-agent',capabilities:{tools:true,streaming:true}}]})
  return async (input,init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    assert.equal(url.origin,HUB)
    if (url.pathname !== '/v1/responses') return send(url,init)
    const req = new Request(input,init)
    assert.equal(req.headers.get('authorization'),'Bearer sk-test-member')
    assert.equal(req.headers.has('cookie'),false)
    const body = await req.json()
    assert.equal(body.model,'test-agent')
    assert.equal(body.stream,true)
    assert.ok(JSON.stringify(body.input).includes('C2A-FIRST-CHAT'))
    const text='C2A-FIRST-REPLY'
    const msg={id:'msg_1',type:'message',role:'assistant'}
    const part={type:'output_text',text:'',annotations:[]}
    const response={id:'resp_1',model:body.model}
    const events=[
      {type:'response.created',response:{...response,status:'in_progress',output:[]}},
      {type:'response.output_item.added',output_index:0,item:{...msg,content:[]}},
      {type:'response.content_part.added',output_index:0,content_index:0,part},
      {type:'response.output_text.delta',output_index:0,content_index:0,delta:text},
      {type:'response.output_item.done',output_index:0,item:{...msg,content:[{...part,text}]}},
      {type:'response.completed',response:{...response,status:'completed',usage:{input_tokens:3,output_tokens:1,total_tokens:4}}},
    ]
    const stream=events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join('')
    return new Response(stream,{headers:{'content-type':'text/event-stream'}})
  }
}

export async function checkFirstChat(page) {
  await page.locator('[data-code2api-start]').first().click()
  const dialog = page.locator('#code2api dialog')
  await dialog.locator('[name=username]').fill(credentials.username)
  await dialog.locator('[name=password]').fill(credentials.password)
  assert.equal(await dialog.locator('[name=quickStart]').isChecked(),true)
  await dialog.locator('#login button[type=submit]').click()
  await dialog.waitFor({state:'hidden'})
  await page.locator('#root [data-model-id=test-agent]').first().waitFor()
  const box=page.locator('#root [data-composer-input=true][contenteditable=true]')
  await box.waitFor()
  assert.equal(await box.evaluate(element=>document.activeElement===element),true)
  await page.keyboard.insertText('C2A-FIRST-CHAT')
  await page.keyboard.press('Enter')
  await page.locator('#root').getByText('C2A-FIRST-REPLY',{exact:false}).first().waitFor()
  assert.equal(await page.locator('#code2api dialog[open]').count(),0)
}
