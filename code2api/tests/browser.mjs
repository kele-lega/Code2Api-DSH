/** Run only against the disposable home created here. The HTTP fixture receives no real credentials. */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { AsyncEntry } from '@napi-rs/keyring'

const temp = mkdtempSync(join(tmpdir(),'c2a-browser-'))
const home = join(temp,'profile')
const work = join(temp,'workspace')
const initial = join(work,'deepseek-harness','default-workspace')
mkdirSync(initial,{recursive:true})
writeFileSync(join(initial,'sample.txt'),'C2A-TOOL-RESULT')
const overlay = join(temp,'workspace.patch.yml')
writeFileSync(overlay,JSON.stringify([{id:'workspace-controller',config:{documentsDirectory:work}}]))
const target = resolve(process.argv[2] ?? join(import.meta.dirname,'..'))
const fixture = 'fixture-only-secret'
const seen = []
const hasRead = request => request.tools?.some(tool => tool.function?.name === 'read')
const hasResult = request => request.messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes('C2A-TOOL-RESULT'))
let invoked = false
const server = createServer(async (req,res)=>{
  const body = []
  for await (const block of req) body.push(block)
  if (req.headers.authorization !== 'Bearer '+fixture) return res.writeHead(401).end()
  if (req.url === '/v1/models') {
    res.setHeader('content-type','application/json')
    return res.end(JSON.stringify({data:[{id:'local-text',context_length:160000,supported_parameters:['tools']}]}))
  }
  if (req.url !== '/v1/chat/completions') return res.writeHead(404).end()
  const request = JSON.parse(Buffer.concat(body))
  seen.push(request)
  res.writeHead(200,{'content-type':'text/event-stream'})
  if (hasRead(request) && !invoked) {
    invoked = true
    const tool={index:0,id:'call_1',type:'function',function:{name:'read',arguments:JSON.stringify({file_path:'sample.txt'})}}
    const delta={role:'assistant',tool_calls:[tool]}
    res.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:null}]})+'\n\n')
    return res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":8,"completion_tokens":4}}\n\ndata: [DONE]\n\n')
  }
  // Title generation may finish first. Only a turn carrying the read result can pass this test.
  const content = hasResult(request) ? 'C2A-SMOKE-OK' : 'File summary'
  res.write('data: '+JSON.stringify({choices:[{index:0,delta:{role:'assistant',content},finish_reason:null}]})+'\n\n')
  res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":3}}\n\ndata: [DONE]\n\n')
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port+'/v1'
const port = '0'
const installer = process.argv.includes('--installer')
const installed = process.argv.includes('--installed')
const desktop = installed && process.platform !== 'linux'
const slow = process.argv.includes('--emulated')
const launcher = process.platform === 'darwin' ? 'start.command' : 'start.sh'
let program = installer ? join(target,launcher) : process.execPath
const prefix = installer ? [] : [join(target,'start.mjs')]
// macOS looks up the login keychain relative to HOME. Isolate the runtime and profile separately.
const installEnv = installer ? {XDG_DATA_HOME:join(temp,'data'),npm_config_cache:join(temp,'npm-cache')} : {}
if (installed) {
  const executable = process.platform === 'win32' ? 'node.exe' : 'bin/node'
  program = desktop ? join(target,'node',executable) : join(target,'usr/bin/code2api-dsh')
  prefix.splice(0,prefix.length,...(desktop ? [join(target,'app/desktop.mjs'),'--managed'] : []))
  installEnv.npm_config_offline = 'true'
}
if (installer && process.argv.includes('--rosetta')) {
  prefix.push('-x86_64','/bin/bash',program)
  program = '/usr/bin/arch'
}
const child = spawn(program,[...prefix,'--patch',
  resolve(import.meta.dirname,'../../apps/web/tests/pin-browse-picker.overlay.yml'),'--patch',overlay,...(desktop ? [] : ['--no-open'])],{
  env:{...process.env,...installEnv,CODE2API_HOME:home,CODE2API_PORT:port},cwd:work,stdio:[desktop ? 'pipe' : 'ignore','pipe','pipe'],
})
if (desktop) child.stdin.on('error', () => {}) // The child can exit before teardown closes the pipe.
const done = once(child,'exit')
let browser
let page
let phase = 'Web startup'
try {
  const url = await new Promise((ok,bad)=>{
    const timer=setTimeout(()=>bad(Error('Web startup timeout')),180000)
    let output=''
    child.stdout.on('data',bytes=>{
      output=(output+String(bytes)).slice(-4096)
      const url=desktop
        ? output.match(/(?:^|\n)dsh web: (http:\/\/127\.0\.0\.1:\d{1,5}\/\?token=[A-Za-z0-9_-]+)\r?\n/)?.[1]
        : output.match(/http:\/\/127\.0\.0\.1:\d+\/\S+(?=\s)/)?.[0]
      if(url){clearTimeout(timer);ok(url)}
    })
    child.stderr.resume() // Child logs can contain the private bootstrap address.
    done.then(()=>{clearTimeout(timer);bad(Error('Web exited'))})
  })
  phase = 'unauthenticated request'
  const endpoint = new URL('/code2api/manage',url)
  const req = {method:'POST',body:'{"action":"status"}',headers:{'content-type':'application/json','x-code2api':'1',origin:endpoint.origin}}
  assert.equal((await fetch(endpoint,req)).status,401)
  phase = 'login panel'
  browser=await chromium.launch({headless:true,executablePath:process.env.CODE2API_TEST_CHROMIUM})
  page=await browser.newPage({viewport:{width:1152,height:770}})
  page.setDefaultTimeout(slow ? 90000 : 14000)
  await page.goto(url)
  const click = selector=>page.locator('#code2api '+selector).click()
  await page.locator('#code2api input[name=username]').waitFor()
  phase = 'cross-origin rejection'
  const cross=await page.request.post(endpoint.toString(),{
    data:{action:'status'}, headers:{origin:'https://other.invalid','x-code2api':'1'},
    timeout:slow ? 120000 : 30000,
  })
  assert.equal(cross.status(),403)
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
  const nav=page.waitForEvent('load')
  await click('#select button[type=submit]')
  await nav
  const notice=page.getByRole('button',{name:'继续',exact:true})
  if (await notice.isVisible({timeout:2500}) || await notice.waitFor({timeout:slow ? 30000 : 4000}).then(()=>true,()=>false)) await notice.click()
  const box=page.locator('#root [data-composer-input=true]')
  await box.waitFor()
  await page.locator('#root').getByText('local-text',{exact:true}).first().waitFor()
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
  phase = 'encrypted storage'
  const privateFile = join(home,'code2api','channels.v1')
  const nativeFile = join(home,'code2api','native.v1')
  assert.ok(existsSync(privateFile) && existsSync(nativeFile))
  assert.ok(!existsSync(join(home,'.credentials.yaml')))
  assert.doesNotMatch(readFileSync(nativeFile,'utf8'), /browser-session|token:|secret:/)
  for (const path of [privateFile,nativeFile,join(home,'profiles/web/cordis.patch.yml')]) {
    if(existsSync(path)) assert.ok(!readFileSync(path).includes(fixture))
  }
  console.log('Browser passed: native Web boot, local auth, provider discovery, model selection, Agent read and tool result, streamed reply')
} catch(error) {
  // Playwright exception text can include request cookies. Only report known, static diagnostics.
  const kinds = ['TimeoutError', 'AssertionError', 'TypeError', 'AbortError']
  const kind = kinds.includes(error?.name) ? error.name : 'Error'
  console.error('Browser test failed during', phase, kind)
  process.exitCode=1
} finally {
  await browser?.close()
  if (desktop) child.stdin.end()
  else child.kill('SIGTERM')
  const timeout = setTimeout(()=>child.kill('SIGKILL'),12000)
  const [code] = await done
  clearTimeout(timeout)
  if (desktop && code !== 0) {
    console.error('Desktop server did not exit cleanly')
    process.exitCode=1
  }
  const closed=once(server,'close')
  server.close()
  server.closeAllConnections()
  await closed
  const id=createHash('sha256').update(join(home,'code2api','channels.v1')).digest('hex')
  await new AsyncEntry('Code2Api Harness',id,{linux:{store:'secret-service'}}).deletePassword()
  rmSync(temp,{recursive:true,force:true})
}
