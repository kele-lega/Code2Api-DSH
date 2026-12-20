/** Desktop admission tests. No live account or credential service is required. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { authorizeRequest, HUB_ORIGIN, HUB_URL, readyMessage, safeLink, failureMessage } from '../desktop/policy.mjs'
import { HUB } from '../lib/domain.js'

const origin = 'http://127.0.0.1:40812'
const secret = 'x'.repeat(43)
const ready = { type:'code2api-ready', origin, secret }
const windowId = 23
const authorize = (url, headers = {}, id = windowId) =>
  authorizeRequest({url,webContentsId:id,requestHeaders:headers},windowId,origin,secret)

test('the private handshake accepts an exact loopback origin, nonce and message type',()=>{
  assert.equal(readyMessage(ready),true)
  for (const url of [origin+'/',origin+'?token=x',origin+'/page','http://localhost:40812','https://127.0.0.1:40812',
    'http://127.0.0.1:0','http://127.0.0.1:80','http://127.0.0.1','http://other.invalid:40812','http://user@127.0.0.1:40812','bad']) {
    assert.equal(readyMessage({...ready,origin:url}),false)
  }
  for (const bad of [null,{}, {...ready,type:'other'}, {...ready,secret:'short'}, {...ready,secret:'0'.repeat(42)+';'}]) {
    assert.equal(readyMessage(bad),false)
  }
})

test('Host credential is scoped to the owning window, origin, port and HTTP or WebSocket',()=>{
  const url = origin + '/code2api/manage'
  const socket = 'ws://127.0.0.1:40812/session'
  const value = 'dsh-desktop-session=' + secret
  const headers = { Cookie:'untrusted', Origin:origin, 'Sec-Fetch-Site':'same-origin' }
  assert.equal(authorize(url,headers).requestHeaders.cookie,value)
  assert.equal(authorize(socket,{Origin:origin}).requestHeaders.cookie,value)
  assert.equal(headers.Cookie,'untrusted')
  for (const attempt of [
    authorize(url,headers,12), authorize(url,headers,0), authorize(socket), authorize('wss'+socket.slice(2),headers),
    authorize('http://127.0.0.1:40813/'), authorize('https://other.invalid/'), authorize('file:///tmp/index'),
    authorize('blob:'+origin+'/other'),authorize('http://other@127.0.0.1:40812/'), authorize(url,{Origin:'null'}),
    authorize(url,{'Sec-Fetch-Site':'cross-site'}),authorize(socket,{Origin:'https://untrusted.invalid'}),
  ]) assert.deepEqual(attempt,{cancel:true})
})

test('the member hub uses the official site and never receives the workbench credential',()=>{
  assert.equal(HUB_ORIGIN,HUB)
  assert.equal(HUB_URL,'https://api.kelelega.top/hub')
  assert.equal(safeLink(HUB_URL)?.href,HUB_URL)
  assert.deepEqual(authorize(HUB_URL),{cancel:true})
})

test('outgoing links use ordinary HTTPS only and failure copy is local and static',()=>{
  assert.equal(safeLink('https://api.kelelega.top/sign-up').pathname,'/sign-up')
  for (const link of ['http://127.0.0.1:3086','https://user:secret@api.kelelega.top/','https://host:8443/',
    'file:///tmp/index','javascript:void(0)','data:text/plain,hello','not a URL']) {
    assert.equal(safeLink(link),undefined)
  }
  assert.match(failureMessage(77),/安全存储/)
  assert.doesNotMatch(failureMessage('sensitive detail'),/sensitive detail/)
})

test('standalone Host scripts never fall back to a browser or print a sign-in token',()=>{
  for (const file of ['start.mjs','desktop.mjs']) {
    const result = spawnSync(process.execPath,[fileURLToPath(new URL('../'+file,import.meta.url)),'--managed'],
      {encoding:'utf8',timeout:8000,windowsHide:true})
    assert.equal(result.status,72)
    assert.equal(result.stdout,'')
    assert.doesNotMatch(result.stderr,/token|https?:|cookie|\.code2api-harness/i)
  }
})
