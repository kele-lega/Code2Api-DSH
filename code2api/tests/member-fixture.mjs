import assert from 'node:assert/strict'
import { Manager } from '../lib/manager.js'
import { HUB } from '../lib/domain.js'

const signal = new AbortController().signal
const initial = () => ({ version:1, device:'aabbcc112233', routes:[], skip:false })
const json = data => Response.json({ success:true, data })
/** Simulate the external member service only. Never contact a real member account. */
export function mockHub(options = {}) {
  const now = Math.floor(Date.now()/1000)
  const calls = []
  const tokens = new Map()
  const session = refresh => Response.json({success:true, data:{
    user:{id:refresh && options.mismatch ? 2 : options.user ?? 1, username:'tester'},
    session:{sid:'test-session',expires_at:now + 500},
    access_token:'short-lived-token', access_expires_at:now + 300,
  }},{headers:{'set-cookie':'hub_new_api_refresh=test-session.' + (refresh?'rotated':'first') + '; Path=/api/user/auth; Secure; HttpOnly'}})
  const send = async (url,init)=>{
    const {pathname} = new URL(url)
    assert.equal(new URL(url).origin,HUB)
    assert.equal(init.redirect,'manual')
    const h = init.headers
    calls.push({path:pathname,cookie:h.get('cookie'),auth:h.get('authorization')})
    if (pathname === '/api/status') return json({quota_per_unit:500000,quota_display_type:'USD',turnstile_check:!!options.verifySite})
    if (pathname === '/api/user/login/encryption-key') return json({enabled:false})
    if (pathname === '/api/user/login') return options.mfa ? json({require_verification:true,flow_token:'hidden-flow',expires_at:now+60,
      methods:[{method:'2fa',available:true}]}) : session(false)
    if (pathname === '/api/user/login/verify') {
      assert.deepEqual(JSON.parse(init.body),{flow_token:'hidden-flow',method:'2fa',code:'123456'})
      return session(false)
    }
    if (pathname === '/api/user/auth/refresh') return session(true)
    if (pathname === '/api/user/auth/logout') return json(null)
    if (pathname === '/v1/models') {
      assert.equal(h.get('authorization'),'Bearer sk-test-member')
      assert.equal(h.has('cookie'),false)
      return Response.json({data:options.models ?? [{id:'catalog-entry'}]})
    }
    assert.equal(h.get('authorization'),'Bearer short-lived-token')
    assert.equal(h.has('cookie'),false)
    if (pathname === '/api/hub/self/overview') return json({
      me:{id:options.owner ?? options.user ?? 1,quota:options.quota ?? 123456,concurrent:5,group:options.group,access:options.access ?? ['a','b']},
      pools:options.pools ?? {a:{enabled:true,ratio:1},b:{enabled:false,ratio:1}},
      usage:{total:{count:9,tokens:11,quota:19}},limited:false,
    })
    if (pathname === '/api/token/search') {
      const token=tokens.get(new URL(url).searchParams.get('keyword'))
      return json({items:token?[token]:[]})
    }
    if (pathname === '/api/token/') {
      const {name,group}=JSON.parse(init.body)
      const token={user_id:options.badOwner?2:options.user ?? 1, name, group, id:17, status:1,expired_time:-1,
        unlimited_quota:true,remain_quota:0,...options.token}
      tokens.set(name,token)
      if (options.lostPost) throw new TypeError('disconnected')
      return json(options.legacy?null:token)
    }
    if (pathname === '/api/token/17/key') return json({key:'test-member'})
    assert.fail('unexpected request')
  }
  return {send,calls}
}

export async function setup(send, state=initial(), children) {
  const store = {state,read:async()=>store.state,write:newState=>{store.state=newState}}
  let selected={provider:'deepseek-official',model:'deepseek-flash'}
  const runtime={children,replace:()=>{},current:()=>selected, select:async(provider,model)=>{selected={provider,model}}}
  const manager=new Manager(store,runtime,send)
  await manager.start()
  const run=(action,rest={})=>manager.dispatch({action,...rest},signal)
  return {run,store,manager}
}
export const credentials={username:'tester',password:'dummy-password'}
