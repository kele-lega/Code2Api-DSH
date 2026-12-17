/** Run only against the disposable home created here. The HTTP fixture receives no real credentials. */
import { chromium } from 'playwright'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { AsyncEntry } from '@napi-rs/keyring'

const temp = mkdtempSync(join(tmpdir(),'c2a-desktop-'))
const home = join(temp,'profile')
const work = join(home,'Code2Api Projects')
const initial = join(work,'deepseek-harness','default-workspace')
mkdirSync(initial,{recursive:true})
writeFileSync(join(initial,'sample.txt'),'C2A-TOOL-RESULT')
const fixture = 'fixture-only-secret'
const seen = []
const hasRead = request => request.tools?.some(tool => tool.function?.name === 'read')
const hasResult = request => request.messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes('C2A-TOOL-RESULT'))
let invoked = false
let childRequested = false
function toolStream(res,id,name,args) {
  const tool={index:0,id,type:'function',function:{name,arguments:JSON.stringify(args)}}
  const delta={role:'assistant',tool_calls:[tool]}
  res.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:null}]})+'\n\n')
  return res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":8,"completion_tokens":4}}\n\ndata: [DONE]\n\n')
}
const server = createServer(async (req,res)=>{
  const body = []
  for await (const block of req) body.push(block)
  if (req.headers.authorization !== 'Bearer '+fixture) return res.writeHead(401).end()
  if (req.url === '/v1/models') {
    res.setHeader('content-type','application/json')
    return res.end(JSON.stringify({data:[{id:'local-text',context_length:160000,max_output_tokens:16000,supported_parameters:['tools']},{id:'local-child',context_length:32000}]}))
  }
  if (req.url !== '/v1/chat/completions') return res.writeHead(404).end()
  const request = JSON.parse(Buffer.concat(body))
  seen.push(request)
  res.writeHead(200,{'content-type':'text/event-stream'})
  if (hasRead(request) && !invoked) {
    invoked = true
    return toolStream(res,'call_1','read',{file_path:'sample.txt'})
  }
  if (request.model === 'local-text' && hasResult(request) && !childRequested) {
    childRequested = true
    return toolStream(res,'call_2','subagent',{description:'Test independent model',prompt:'Report FIXTURE-CHILD only.'})
  }
  // Success requires the actual independent child result to reach the main model.
  let content = 'File summary'
  if (request.model === 'local-child') content = 'C2A-CHILD-RESPONSE'
  else if (hasResult(request) && JSON.stringify(request.messages).includes('C2A-CHILD-RESPONSE')) content = 'C2A-SMOKE-OK'
  res.write('data: '+JSON.stringify({choices:[{index:0,delta:{role:'assistant',content},finish_reason:null}]})+'\n\n')
  res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":3}}\n\ndata: [DONE]\n\n')
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port+'/v1'
const installed = process.argv.includes('--installed')
const slow = process.argv.includes('--emulated')
const wait = slow ? 120000 : 35000
const executable = installed ? resolve(process.argv[process.argv.indexOf('--installed') + 1])
  : process.env.CODE2API_TEST_ELECTRON ?? createRequire(import.meta.url)('electron')
const desktop = join(import.meta.dirname, '../desktop')
let child, done, browser, page
let phase = 'Desktop startup'

async function start() {
  const args = ['--remote-debugging-port=0','--remote-debugging-address=127.0.0.1']
  if (!installed) args.push(desktop)
  child = spawn(executable,args,{
    cwd:work, windowsHide:true, stdio:['ignore','pipe','pipe'],
    env:{...process.env,CODE2API_HOME:home,CODE2API_PORT:'0',CODE2API_DEV_NODE:process.execPath,
      DSH_TELEMETRY_DISABLED:'1',npm_config_offline:'true'},
  })
  done = once(child,'exit')
  const address = await new Promise((ok,bad)=>{
    const timer=setTimeout(()=>bad(Error('Desktop startup timeout')),wait)
    let output=''
    for (const pipe of [child.stdout, child.stderr]) pipe.on('data',bytes=>{
      output=(output+String(bytes)).slice(-2000)
      const url=output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f\d-]+)/)?.[1]
      if(url){clearTimeout(timer);ok(url)}
    })
    const ended = () => { clearTimeout(timer); bad(Error('Desktop exited')) }
    done.then(ended,ended)
  })
  browser = await chromium.connectOverCDP(address,{timeout:wait})
  const context = browser.contexts()[0]
  page = context.pages()[0] ?? await context.waitForEvent('page',{timeout:wait})
  page.setDefaultTimeout(wait)
  await page.locator('[data-code2api-account]').first().waitFor()
  const state=await page.evaluate(()=>[location.search,!!window.dshDesktop,typeof window.require,document.cookie])
  assert.deepEqual(state,['',true,'undefined',''])
  assert.equal(context.pages().length,1)
}

async function stop() {
  if (!child) return
  const timeout = setTimeout(()=>child?.kill('SIGKILL'),15000)
  try {
    if (page && !page.isClosed()) await page.close().catch(()=>{})
    else if (child.exitCode === null) child.kill('SIGTERM')
    const [code] = await done
    await browser?.close()
    assert.equal(code,0,'Desktop must shut down cleanly')
  } finally {
    clearTimeout(timeout)
    child = page = browser = undefined
  }
}

try {
  await start()
  phase = 'unauthenticated request'
  const endpoint = new URL('/code2api/manage',page.url())
  const req = {method:'POST',body:'{"action":"status"}',headers:{'content-type':'application/json','x-code2api':'1',origin:endpoint.origin}}
  assert.equal((await fetch(endpoint,req)).status,401)
  phase = 'login panel'
  const click = selector=>page.locator('#code2api '+selector).click()
  const account=page.locator('[data-code2api-account]').first()
  const composer=page.locator('#root [data-composer-input=true]')
  await composer.waitFor()
  await account.waitFor()
  assert.equal(await page.locator('#code2api dialog[open]').count(),0)
  assert.doesNotMatch(await page.locator('#root').innerText(),/预览版说明|登录 DeepSeek|DeepSeek 账号登录/)
  const startAction = page.locator('[data-code2api-start][data-empty=true]').first()
  await startAction.waitFor()
  await page.locator('[data-composer-input=true][contenteditable=false]').waitFor()
  assert.equal(await page.getByText('请选择模型',{exact:true}).first().isVisible(),false)
  await account.click()
  await page.locator('#code2api input[name=username]').waitFor()
  phase = 'management request without explicit opt-in'
  const forbidden = await page.evaluate(async()=>(await fetch('/code2api/manage',{
    method:'POST',headers:{'content-type':'application/json'},body:'{"action":"status"}',
  })).status)
  assert.equal(forbidden,403)
  phase = 'provider discovery'
  await click('[data-do=new]')
  const field = key=>page.locator('#code2api [name='+key+']')
  await field('preset').selectOption('Custom')
  await field('name').fill('Local test')
  await field('base').fill(base)
  await field('key').fill(fixture)
  await click('[data-do=probe]')
  await page.locator('#code2api #probe-result').filter({hasText:'已连接'}).waitFor()
  await click('#save button[type=submit]')
  await field('model').waitFor()
  await page.locator('#code2api #select [name=model]').waitFor()
  assert.equal(await field('model').inputValue(),'local-text')
  phase = 'model selection'
  const original = await composer.elementHandle()
  await click('#select button[type=submit]')
  await page.locator('#code2api dialog').waitFor({state:'hidden'})
  assert.ok(await original.evaluate(node => node.isConnected))
  const box=page.locator('#root [data-composer-input=true]')
  await box.waitFor()
  await page.locator('#root').getByText('local-text',{exact:true}).first().waitFor()
  phase = 'advanced settings in the active chat'
  const openModelMenu = async model => {
    await page.locator('#root [data-model-id="'+model+'"]').first().click()
    await page.locator('[data-code2api-advanced]').first().waitFor()
  }
  await openModelMenu('local-text')
  await page.locator('[data-code2api-advanced]').click()
  assert.equal(await field('advancedModel').inputValue(),'local-text')
  const save = async form => {
    await click('#'+form+' button[type=submit]')
    await page.locator('#code2api #alert.success').waitFor()
  }
  const budget = page.locator('#code2api #budget')
  assert.match(await budget.innerText(),/最大输出 16,000/)
  await field('context').fill('32000')
  await field('maxTokens').fill('24000')
  assert.match(await budget.innerText(),/超出服务声明/)
  await field('maxTokens').fill('32000')
  assert.match(await budget.innerText(),/小于上下文/)
  await click('#options button[type=submit]')
  await page.locator('#code2api #alert').filter({hasText:'小于上下文'}).waitFor()
  await field('maxTokens').fill('2500')
  assert.equal(await page.locator('#code2api #alert').textContent(),'')
  assert.match(await budget.innerText(),/29,500/)
  await field('temperature').fill('0.32')
  await field('effort-low').check()
  await field('effort-high').check()
  await save('options')
  await click('[data-do=networkTab]')
  await field('seconds').fill('35')
  await field('retries').fill('0')
  await save('connection')
  await click('[data-do=childTab]')
  await field('childRoute').selectOption({label:'Local test / local-child'})
  await page.locator('#code2api .pool summary').click()
  await field('poolEnabled').check()
  await click('#child button[type=submit]')
  await page.locator('#code2api #alert').filter({hasText:'至少一个'}).waitFor()
  await field('pool-1').check()
  assert.equal(await page.locator('#code2api #alert').textContent(),'')
  await save('child')
  await click('[data-do=close]')
  await page.locator('[data-composer-input=true][contenteditable=true]').waitFor()
  phase = 'agent tool call and streaming'
  await box.click()
  await page.keyboard.insertText('Read sample.txt and reply with its summary')
  await page.keyboard.press('Enter')
  await page.locator('#root').getByText('C2A-SMOKE-OK',{exact:false}).first().waitFor()
  const call=seen.findIndex(hasRead)
  assert.ok(call >= 0)
  assert.equal(seen[call].model,'local-text')
  assert.ok(seen[call].stream)
  assert.ok(seen.slice(call+1).some(hasResult))
  assert.equal(seen[call].temperature,0.32)
  assert.equal(seen[call].max_completion_tokens ?? seen[call].max_tokens,2500)
  const delegated = seen.find(r=>r.model === 'local-child' && JSON.stringify(r.messages).includes('FIXTURE-CHILD'))
  assert.ok(delegated)
  assert.notEqual(delegated.temperature,0.32)
  phase = 'session-only model switch'
  await openModelMenu('local-text')
  await page.getByText('模型',{exact:true}).last().click()
  await page.getByText('local-child',{exact:true}).last().click()
  await openModelMenu('local-child')
  await page.locator('[data-code2api-advanced]').click()
  assert.equal(await field('advancedModel').inputValue(),'local-child')
  assert.equal(await field('temperature').inputValue(),'')
  await click('[data-do=close]')
  await page.getByRole('button',{name:'新建会话',exact:true}).first().click()
  await page.locator('#root [data-model-id=local-text]').first().waitFor()
  phase = 'encrypted storage'
  const privateFile = join(home,'code2api','channels.v1')
  const nativeFile = join(home,'code2api','native.v1')
  assert.ok(existsSync(privateFile))
  assert.ok(!existsSync(join(home,'.credentials.yaml')))
  if (existsSync(nativeFile)) assert.doesNotMatch(readFileSync(nativeFile,'utf8'), /browser-session|token:|secret:/)
  for (const path of [privateFile,nativeFile,join(home,'profiles/web/cordis.patch.yml')]) {
    if(existsSync(path)) assert.ok(!readFileSync(path).includes(fixture))
  }
  phase = 'restart'
  await stop()
  await start()
  await page.locator('#root').getByText('local-text',{exact:true}).first().waitFor()
  assert.equal(await page.locator('#code2api dialog[open]').count(),0)
  await openModelMenu('local-text')
  await page.locator('[data-code2api-advanced]').click()
  assert.equal(await field('context').inputValue(),'32000')
  assert.equal(await field('effort-low').isChecked(),true)
  await click('[data-do=childTab]')
  assert.equal(await field('childRoute').locator('option:checked').textContent(),'Local test / local-child')
  assert.equal(await field('poolEnabled').isChecked(),true)
  assert.equal(await field('pool-0').isChecked(),false)
  assert.equal(await field('pool-1').isChecked(),true)
  await click('[data-do=networkTab]')
  assert.equal(await field('retries').inputValue(),'0')
  assert.equal(await field('seconds').inputValue(),'35')
  console.log('Desktop passed: isolated login, provider discovery, model selection, Agent read, subagent routing, streamed tool result, session-only switch and restart')
} catch(error) {
  // Playwright exception text can include request cookies. Only report known, static diagnostics.
  const kinds = ['TimeoutError', 'AssertionError', 'TypeError', 'AbortError']
  const kind = kinds.includes(error?.name) ? error.name : 'Error'
  console.error('Desktop test failed during', phase, kind)
  process.exitCode=1
} finally {
  try { await stop() } catch {
    console.error('Desktop process did not close normally')
    process.exitCode = 1
  }
  const closed=once(server,'close')
  server.close()
  server.closeAllConnections()
  await closed
  const id=createHash('sha256').update(join(home,'code2api','channels.v1')).digest('hex')
  await new AsyncEntry('Code2Api Harness',id,{linux:{store:'secret-service'}}).deletePassword()
  rmSync(temp,{recursive:true,force:true})
}
