const host = document.createElement('div')
host.id = 'code2api'
document.body.prepend(host)
const root = host.attachShadow({ mode: 'open' })
const app = document.getElementById('root')
app.style.height = 'calc(100% - 36px)'
root.innerHTML = `<link rel="stylesheet" href="/code2api/panel.css">
  <div id="bar"></div>
  <dialog aria-labelledby="title">
    <header><span class="mark" aria-hidden="true">&gt;_</span><strong>Code2Api</strong>
    <button data-do="language"></button><button data-do="close"></button></header>
    <main></main><div id="alert" role="alert"></div>
    <div id="busy" role="status" hidden></div><footer></footer>
  </dialog>`
const $ = s => root.querySelector(s)
const dialog = $('dialog')
const main = $('main')
let en = localStorage.getItem('c2a-language') === 'en'
const t = (zh, english) => en ? english : zh
const esc = v => String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const option = (id, text, current) => `<option value="${esc(id)}" ${id === current ? 'selected' : ''}>${esc(text)}</option>`
const button = (id, text, style = '') => `<button type="button" data-do="${id}" class="${style}">${text}</button>`
const submit = text => `<button type="submit" class="primary">${text}</button>`
const title = (name, desc) => `<h1 id="title">${esc(name)}</h1><p>${esc(desc)}</p>`
const field = (key, text, props, value = '') => `<label>${text}<input name="${key}" ${props} value="${esc(value)}"></label>`
const select = (key, text, options) => `<label>${text}<select name="${key}">${options}</select></label>`
const link = (path, text) => `<a href="https://api.kelelega.top/${path}" target="_blank" rel="noopener noreferrer">${text} ↗</a>`
const presets = [
  ['OpenAI', 'https://api.openai.com/v1', 'openai-responses'],
  ['DeepSeek', 'https://api.deepseek.com/v1', 'openai-completions'],
  ['Anthropic', 'https://api.anthropic.com', 'anthropic-messages'],
  ['OpenRouter', 'https://openrouter.ai/api/v1', 'openai-completions'],
  ['Custom', '', 'openai-completions'],
]
const protocolNames = { 'openai-completions':'OpenAI Chat Completions', 'openai-responses':'OpenAI Responses', 'anthropic-messages':'Anthropic Messages' }
let data = { routes: [], selected: {} }
let view = 'login'
let focusId
let controller
let connected = false
const focused = () => data.routes.find(r => r.id === focusId)
const hasSelection = () => data.routes.some(r => r.id === data.selected.provider && r.models.some(m => m.id === data.selected.model))
function landing() {
  if (data.routes.length) return 'channels'
  return data.account ? 'account' : 'login'
}
function message(text) {
  $('#alert').textContent = text
  if (text) $('#alert').scrollIntoView({ block:'nearest' })
}
function paintBar() {
  const r = data.routes.find(r => r.id === data.selected.provider)
  const name = r?.name ?? t('原生设置','Native settings')
  const checked = r?.checked
  const status = checked ? t('上次检测成功','Last check passed') + ' · ' + checked.ms + ' ms' : t('未检测','Untested')
  $('#bar').innerHTML = `<button data-do="home" class="brand"><span class="mark" aria-hidden="true">&gt;_</span><span class="word">Code2Api</span></button>
    <span class="grow">${esc(data.account?.name ?? t('未登录','Signed out'))}　·　<span class="${checked?'now':''}">${esc(status)}</span></span>
    <button data-do="home"><span class="name">${esc(r ? name + ' / ' + data.selected.model : t('账号与模型','Accounts and models'))}</span> ▾</button>`
}
async function api(action, params = {}) {
  const response = await fetch('/code2api/manage', {
    method:'POST', headers:{'content-type':'application/json','x-code2api':'1'},
    body:JSON.stringify({action,...params}), signal:controller?.signal, redirect:'error',
  })
  if (response.headers.get('content-type')?.includes('json') !== true) throw new Error(t('本机连接失效，请重新启动客户端。','Restart to restore your local session.'))
  const reply = await response.json()
  if (!reply.ok) {
    const error = new Error(en ? reply.code + ' · ' + reply.message : reply.message)
    error.code = reply.code
    throw error
  }
  data = reply.result
  connected = true
  paintBar()
  if (data.focus) focusId = data.focus
  return data
}
function money(amount, s) {
  if (s.currency !== 'USD') return amount.toLocaleString() + t(' 额度',' units')
  return '$' + (amount / s.unit).toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:5})
}
function settings(options = {}) {
  return `<details><summary>${t('高级参数','Advanced parameters')}</summary><div class="group">
    ${field('seconds',t('请求超时（秒）','Timeout (s)'),'type="number" min="5" max="1800" required', options.seconds ?? 180)}
    ${field('retries',t('临时错误重试次数','Transient retries'),'type="number" min="0" max="5" required', options.retries ?? 2)}
    ${field('context',t('上下文窗口','Context window'),'type="number" min="1024" placeholder="Auto"',options.context)}
    ${field('maxTokens',t('最大输出 Token','Max output tokens'),'type="number" min="1" placeholder="Auto"',options.maxTokens)}
    ${field('temperature',t('温度','Temperature'),'type="number" min="0" max="2" step="0.01" placeholder="Auto"',options.temperature)}
    ${select('image', t('图片输入','Image input'),[['',t('自动','Auto')],['true',t('支持','Supported')],['false',t('不支持','Unsupported')]].map(([k,v])=>option(k,v,String(options.image??''))).join(''))}
    </div><br>${field('reasoning',t('已确认支持的推理档位，英文逗号分隔','Supported reasoning efforts, comma-separated'),'placeholder="low,medium,high"',options.reasoning?.join(','))}
    </details>`
}
function options(values) {
  const out = {}
  for (const key of ['seconds','retries','context','maxTokens','temperature']) {
    if (values[key]) out[key] = Number(values[key])
  }
  if (values.image) out.image = values.image === 'true'
  if (values.reasoning) out.reasoning = values.reasoning.split(',').map(v => v.trim())
  return out
}
function login() {
  if (data.pending) return title(t('验证身份','Verify sign-in'), t('请输入验证器生成的动态码。','Enter your authenticator code.')) +
    `<form id="verify">${field('code',t('验证码','Code'),'required autocomplete="one-time-code" inputmode="numeric"')}
      ${submit(t('验证并登录','Verify'))}${button('logout',t('返回登录','Back'))}</form>`
  return title(t('登录后开始编程','Sign in to start coding'), t('使用 Code2Api 成员账号，自动获取可用模型。','Use your Code2Api account to find available models.')) +
    `<form id="login"><div class="row"><span>api.kelelega.top</span><span class="pill">${t('推荐渠道','Recommended')}</span></div>
      ${field('username',t('登录账号','Username'),'autocomplete="username" required maxlength="72"')}
      ${field('password',t('密码','Password'),'autocomplete="current-password" required type="password" maxlength="1024"')}
      ${submit(t('登录 Code2Api','Sign in to Code2Api'))}
      <div class="row">${link('sign-up',t('注册账号','Create account'))}<p>${t('密码仅用于本次登录','Password is never saved')}</p></div>
    </form><div class="split"></div>
    ${button('new',t('使用其他 API 渠道','Use another provider'),'secondary')}`
}
function account() {
  const s = data.summary
  let text = title(data.account.name, t('Code2Api 成员','Code2Api member') + ' · #' + data.account.id)
  if (s) {
    const stats = [[t('可用余额','Balance'), money(s.quota,s)],[t('今日消费','Today'),money(s.usage.quota,s)],['Token',s.usage.tokens.toLocaleString()]]
    text += `<div class="stats">${stats.map(([k,v])=>`<span>${k}<b>${esc(v)}</b></span>`).join('')}</div>
      <p>${esc(s.day)} · ${s.usage.count} ${t('次请求','requests')} · ${t('并发上限','Concurrency')} ${s.concurrent}${s.limited?t(' · 仅部分记录',' · Partial data'):''}</p>
      <p>${[s.limits?.daily && t('每日额度 ','Daily ') + money(s.limits.daily,s),s.limits?.monthly && t('每月额度 ','Monthly ') + money(s.limits.monthly,s)].filter(Boolean).join(' · ')}</p>`
    if (s.quota <= 0) text += `<p class="danger">${t('余额不足，请联系管理员分配额度。','Ask your administrator for credit.')}</p>`
    if (s.pools.length) text += `<form id="connect">${select('group',t('选择号池','Pool'),s.pools.map(p=>option(p.group,p.name + ' · ×' + p.ratio,focused()?.group)).join(''))}
      <p class="tip">${t('将复用本设备密钥，首次使用会在所选号池创建专属密钥。密钥沿用账号额度，没有独立限额或到期日。','Reuse this device’s key or create one in the selected pool. Account limits apply. The key has no separate cap or expiry.')}</p>
      ${submit(t('连接并获取模型','Connect and load models'))}</form>`
    else text += `<p>${t('没有已授权的可用号池，请联系管理员。','No available pool. Contact your administrator.')}</p>`
  }
  return text + `<div class="actions">${button('summary', t('刷新用量','Refresh'))}${link('hub?view=models', t('模型与价格','Pricing'))}
    ${button('logout',t('退出或切换账号','Sign out / switch'),'danger')}</div>`
}
function editor(r) {
  if (r?.group) return title(r.name,protocolNames[r.protocol]) + `<form id="options">${settings(r.options)}${submit(t('保存参数','Save settings'))}</form>`
  const base = r?.base ?? presets[0][1]
  const protocol = r?.protocol ?? presets[0][2]
  return title(r ? t('编辑渠道','Edit provider') : t('添加其他渠道','Add a provider'),t('凭证通过系统安全存储保护。更换地址或协议会另存为新渠道。','Protected by OS storage. Changing URL or protocol creates a separate provider.')) +
    `<form id="save">
      ${select('preset',t('服务商','Provider'),presets.map(([name])=>option(name,name === 'Custom' ? t('自定义','Custom') : name,r?'Custom':'OpenAI')).join(''))}
      ${field('name',t('显示名称','Name'),'required maxlength="72"',r?.name ?? 'OpenAI')}
      ${field('base','Base URL','type="url" required placeholder="https://example.com/v1"',base)}
      ${select('protocol',t('协议','Protocol'),Object.entries(protocolNames).map(([id,name])=>option(id,name,protocol)).join(''))}
      ${field('key','API Key','type="password" autocomplete="off" placeholder="' + (r?t('留空保留当前密钥','Blank keeps current key'):'sk-…') + '"')}
      ${field('model',t('手动指定模型（可选）','Optional model ID'),'placeholder="' + t('留空自动获取列表','Leave blank for discovery') + '"')}
      ${settings(r?.options)}<div id="probe-result"></div>
      ${button('probe',t('测试模型列表连接','Test model listing'),'secondary')}${submit(t('保存并选择模型','Save and choose a model'))}</form>`
}
function channels() {
  const r = focused() ?? data.routes[0]
  if (!r) return login()
  focusId = r.id
  const selected = data.selected.provider === r.id ? data.selected.model : ''
  const items = r.models.map(m => option(m.id,m.id,selected)).join('')
  return title(t('渠道与模型','Providers and models'),t('用于新会话。进行中的会话可在输入框旁切换模型。','New chats use this selection. Change active chats in the composer.')) +
    `<form id="select">
      ${select('channel',t('服务渠道','Provider'),data.routes.map(c=>option(c.id,c.name,r.id)).join(''))}
      <p>${esc(new URL(r.base).host)} · ${protocolNames[r.protocol]}<br>
      ${r.checked ? esc(t('模型列表已连接','Catalog reached') + ' · ' + r.checked.ms + ' ms · ' + new Date(r.checked.time).toLocaleTimeString()) : t('尚未测试模型列表','Catalog untested')}</p>
      ${select('model',t('模型','Model') + ' · ' + r.models.length,items)}
      <p id="capabilities" class="tip"></p>
      ${submit(t('使用此模型','Use this model'))}
    </form><div class="actions">${button('refresh',t('检测并刷新','Test & refresh'))}
      ${button('edit',t('编辑','Edit'))}${button('new',t('添加渠道','Add provider'),'link')}${button('remove',t('移除','Remove'),'danger')}</div>`
}
function capabilities() {
  const m = focused()?.models.find(m => m.id === $('select[name=model]')?.value)
  if (!m || !$('#capabilities')) return
  const status = v => {
    if (v == null) return t('未声明','unknown')
    return v ? t('支持','yes') : t('不支持','no')
  }
  $('#capabilities').textContent = [t('上下文 ','Context ') + (m.context ?? t('未声明','unknown')),
    t('工具 ','Tools ') + status(m.tools), t('图片 ','Images ') + status(m.image), t('流式 ','Streaming ') + status(m.streaming)].join(' · ')
}
function render(next) {
  view = next
  message('')
  const active = !!data.routes.length
  $('[data-do=language]').textContent = en ? '简中' : 'EN'
  $('[data-do=close]').textContent = t('关闭','Close')
  if (view === 'channels') main.innerHTML = channels()
  else if (view === 'account' && data.account) main.innerHTML = account()
  else if (view === 'edit' || view === 'new') main.innerHTML = editor(view === 'edit' ? focused() : undefined)
  else main.innerHTML = login()
  let accountAction = ''
  if (view !== 'login' && view !== 'account') {
    accountAction = data.account ? button('account',esc(data.account.name)) : button('login',t('登录','Sign in'))
  }
  $('footer').innerHTML = (active && view !== 'channels' ? button('channels',t('返回渠道','Providers')) : accountAction)
    + (active || data.account ? button('reset',t('恢复默认','Reset')) : button('skip',t('使用原生设置','Native settings')))
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  capabilities()
  main.querySelector('input,select,button')?.focus({preventScroll:true})
}
function draft(values) {
  return { name:values.name, base:values.base, protocol:values.protocol, key:values.key || undefined,
    model:values.model || undefined, id:view === 'edit' ? focusId : undefined, options:options(values) }
}
function busy(value) {
  for (const el of dialog.querySelectorAll('main button, header button, footer button, input, select')) el.disabled = value
  $('#busy').hidden = !value
  $('#busy').innerHTML = t('正在连接…','Connecting…') + button('cancel',t('取消','Cancel'))
  if (value) $('#busy').scrollIntoView({block:'nearest'})
}
async function act(action, values = {}) {
  if (action === 'cancel') { controller?.abort(); return }
  if (controller) return
  controller = new AbortController()
  message('')
  try {
    if (action === 'close') { dialog.close(); return }
    if (action === 'language') {
      en = !en
      localStorage.setItem('c2a-language', en?'en':'zh')
      paintBar()
      render(view)
      return
    }
    if (['new','edit','channels','login'].includes(action)) { render(action); return }
    busy(true)
    if (action === 'home' || action === 'init') {
      await api('status')
      focusId = hasSelection() ? data.selected.provider : undefined
      if (action === 'home' || (!data.skip && !hasSelection())) render(landing())
      if (data.account && dialog.open && view === 'account') {
        await api('summary')
        if (dialog.open && view === 'account') render('account')
      }
    } else if (action === 'login-submit' || action === 'verify') {
      const method = action === 'verify' ? 'verify' : 'login'
      for (const input of main.querySelectorAll('input[type=password],input[name=code]')) input.value = ''
      await api(method, values)
      if (data.pending) render('login')
      else { render('account'); await api('summary'); render('account') }
    } else if (action === 'account' || action === 'summary') {
      render('account')
      await api('summary')
      render('account')
    } else if (action === 'connect' || action === 'refresh' || action === 'save') {
      if (action === 'save') await api('save',{draft:draft(values)})
      else if (action === 'refresh') await api('refresh',{id:focusId})
      else await api('connect',values)
      render('channels')
    } else if (action === 'options') {
      await api('options',{id:focusId,options:options(values)})
      render('channels')
    } else if (action === 'probe') {
      const { probe } = await api('probe',{draft:draft(values)})
      $('#probe-result').textContent = t('已连接，模型数量 ','Connected, models ') + probe.models.length + ' · ' + probe.ms + ' ms'
    } else if (action === 'select') {
      await api('select', {id:focusId,model:values.model})
      dialog.close()
      location.reload()
    } else if (action === 'skip') {
      await api('skip')
      dialog.close()
    } else if (['reset','logout','remove'].includes(action)) {
      const warning = action === 'reset' ? t('退出并清除本机定制渠道？原生配置、聊天记录和服务器密钥会保留。','Sign out and reset local channels? Native settings, chats and server keys stay intact.')
        : t('仅清除本机对应的登录或渠道。服务器密钥仍会保留。继续吗？','Clear this local login or channel? Server keys will remain.')
      if (!data.pending && !confirm(warning)) return
      await api(action, {id:focusId})
      focusId = undefined
      render(landing())
    }
  } catch (e) {
    if (controller.signal.aborted) { message(t('操作已取消，请刷新核对结果。','Cancelled. Refresh to check the result.')); return }
    if (action === 'refresh' || ['EXPIRED','LOGOUT','CONFLICT'].includes(e.code)) {
      try { await api('status') } catch { connected = false }
      render(landing())
    }
    if (!dialog.open) render(landing())
    message(e.message)
    if (!connected) $('#bar').textContent = t('安全存储或本机连接不可用，请重新启动。','Restart to restore the vault or connection.')
  } finally { busy(false); controller = undefined }
}

root.addEventListener('click', e => {
  const button = e.target.closest('[data-do]')
  if (button) void act(button.dataset.do, button.form ? Object.fromEntries(new FormData(button.form)) : {})
})
dialog.addEventListener('submit', e => {
  e.preventDefault()
  void act(e.target.id === 'login' ? 'login-submit' : e.target.id, Object.fromEntries(new FormData(e.target)))
})
dialog.addEventListener('close', () => { main.replaceChildren(); message('') })
dialog.addEventListener('cancel', e => { if (controller) { e.preventDefault(); controller.abort() } })
dialog.addEventListener('change', e => {
  const el = e.target
  if (el.name === 'channel') { focusId = el.value; render('channels') }
  if (el.name === 'model') capabilities()
  if (el.name === 'preset') {
    const [name,base,protocol] = presets.find(p => p[0] === el.value)
    const controls = el.form.elements
    controls.namedItem('name').value = base ? name : ''
    controls.base.value = base
    controls.protocol.value = protocol
    controls.key.value = ''
    controls.model.value = ''
  }
})
dialog.addEventListener('input', e => {
  if (['base','protocol'].includes(e.target.name)) e.target.form.elements.key.value = ''
  if ($('#probe-result')) $('#probe-result').textContent = ''
})
dialog.addEventListener('keydown', e => e.stopPropagation())
const theme = () => host.toggleAttribute('dark',document.body.hasAttribute('data-ds-dark-theme'))
new MutationObserver(theme).observe(document.body,{attributes:true,attributeFilter:['data-ds-dark-theme']})
theme()
paintBar()
void act('init')
