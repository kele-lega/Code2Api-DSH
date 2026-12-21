import { HUB_ORIGIN, HUB_URL } from '../desktop/policy.mjs'

/** The account dialog is a single, disposable owner shared by the sidebar, settings and composer slots. */
export function mountPanel(locale, setLocale) {
  const host = document.createElement('div')
  host.id = 'code2api'
  const stylesheet = document.createElement('link')
  stylesheet.rel = 'stylesheet'
  stylesheet.href = '/code2api/ink.css'
  document.head.append(stylesheet)
  document.body.prepend(host)
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = `<link rel="stylesheet" href="/code2api/panel.css">
    <dialog aria-labelledby="title">
      <header><span class="mark" aria-hidden="true"></span><strong>Code2Api</strong>
      <a data-code2api-hub href="${HUB_URL}" target="_blank" rel="noopener noreferrer"><span></span> <span aria-hidden="true">↗</span></a>
      <button data-do="language"></button><button data-do="close"></button></header>
      <main></main><div id="alert" role="alert"></div>
      <div id="busy" role="status" hidden></div><footer></footer>
    </dialog>`
  const $ = s => root.querySelector(s)
  const dialog = $('dialog')
  const main = $('main')
  let en = locale !== 'zh'
  const t = (zh, english) => en ? english : zh
  const esc = v => String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
  const option = (id, text, current) => `<option value="${esc(id)}" ${id === current ? 'selected' : ''}>${esc(text)}</option>`
  const button = (id, text, style = '') => `<button type="button" data-do="${id}" class="${style}">${text}</button>`
  const submit = text => `<button type="submit" class="primary">${text}</button>`
  const title = (name, desc) => `<h1 id="title">${esc(name)}</h1><p>${esc(desc)}</p>`
  const field = (key, text, props, value = '') => `<label>${text}<input name="${key}" ${props} value="${esc(value)}"></label>`
  const select = (key, text, options) => `<label>${text}<select name="${key}">${options}</select></label>`
  const link = (path, text) => `<a href="${HUB_ORIGIN}/${path}" target="_blank" rel="noopener noreferrer">${text} ↗</a>`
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
  let connected = true
  let advancedModel
  let tab = 'modelTab'
  let dirty = false
  let disposed = false
  let interacting = false
  const focused = () => data.routes.find(r => r.id === focusId)
  let snapshot
  const listeners = new Set()
  const store = {
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
  const selectedRoute = () => data.routes.find(r => r.id === data.selected.provider && r.models.some(m => m.id === data.selected.model))
  function landing() {
    if (data.pending) return 'login'
    if (data.account) {
      if (!data.routes.some(r => r.group)) return 'groups'
      if (!selectedRoute()) return 'default'
      return 'account'
    }
    return 'login'
  }
  function message(text, success = false) {
    $('#alert').classList.toggle('success',success)
    $('#alert').textContent = text
    if (text) $('#alert').scrollIntoView({ block:'nearest' })
  }
  function startChat() {
    dialog.close()
    // The sign-in button disappears once a model is available. Return focus to the main draft.
    const editor = document.querySelector('[data-slot="main.conversation"] [data-composer-input="true"][contenteditable="true"]')
    if (editor && !editor.closest('[inert],[hidden],[aria-hidden="true"]')) editor.focus({ preventScroll:true })
  }
  function publish() {
    const r = selectedRoute()
    const name = data.account?.name
    let detail = data.account ? t('设置默认分组','Choose default group') : t('账号与模型','Accounts and models')
    if (data.unavailable) detail = t('核对默认模型','Check default model')
    if (r) detail = r.name
    const start = data.account || data.routes.length ? t('继续设置','Continue') : t('登录','Sign in')
    const title = name ?? t('登录 Code2Api','Sign in to Code2Api')
    const checked = r?.checked
    const status = checked ? t('上次检测成功','Last check passed') + ' · ' + checked.ms + ' ms' : t('未检测','Untested')
    snapshot = {
      checked: !!checked && connected,
      initial: name ? Array.from(name)[0].toUpperCase() : '',
      title, detail: connected ? detail : t('本机连接不可用','Local connection unavailable'),
      tip: r ? [title,t('新会话','New chats'),detail,data.selected.model,status].join(' · ') : title,
      start: r ? '' : start, settings: t('账号与模型','Accounts and models'),
      hub: {
        url: HUB_URL,
        label: t('进入中转站','Open hub'),
        title: t('在独立窗口打开 Code2Api 中转站','Open the Code2Api hub in a separate window'),
      },
      manage: t('管理渠道与高级设置','Providers and advanced settings'),
      advanced: t('高级设置','Advanced settings'),
      chooseModel: t('请先在右侧选择可用的会话模型','Select an available model before sending'),
      signIn: t('登录 Code2Api 或添加 API 渠道后即可开始','Sign in to Code2Api or add a provider to start'),
      quick: {
        manageGroups: data.account ? t('连接其他分组…','Connect another group…') : '',
        group: t('分组','Group'), model: t('模型','Model'), effort: t('推理','Effort'), auto: t('服务默认','Provider default'),
        failed: t('切换失败，请检查模型权限后重试。','Could not switch. Check model access and retry.'),
        confirm: t('切换后，目标渠道将收到本会话上下文。','The new provider will receive this conversation history.'),
        change: t('切换','Switch'), cancel: t('取消','Cancel'), unknown: t('未声明档位','No levels listed'),
        changed: t('该模型不支持当前推理档位，请确认新档位。','The new model cannot keep this effort. Confirm its new setting.'),
        alias: t('兼容路由','Compatibility route'), loading: t('切换中…','Switching…'),
      },
      routes: data.routes.map(route=>route.id),
      heading: t('今天想做什么？','What shall we build?'),
    }
    const hub = $('header [data-code2api-hub]')
    hub.querySelector('span').textContent = snapshot.hub.label
    hub.title = snapshot.hub.title
    for (const notify of listeners) notify()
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
    publish()
    if (data.focus) focusId = data.focus
    return data
  }
  function money(amount, s) {
    if (s.currency !== 'USD') return amount.toLocaleString() + t(' 额度',' units')
    return '$' + (amount / s.unit).toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:5})
  }
  const efforts = ['minimal','low','medium','high','xhigh','max']
  function modelControls(params, model = {}) {
    const auto = t('自动','Auto')
    const levels = params.reasoning ?? []
    const declared = model.reasoning?.join(' / ')
    return `<div class="group">
      ${field('context',t('上下文窗口（Token）','Context window (tokens)'),'type="number" min="1024" max="100000000" placeholder="'+esc(model.context ?? model.defaults?.context ?? auto)+'"',params.context)}
      ${field('maxTokens',t('最大输出（Token）','Max output tokens'),'type="number" min="1" max="10000000" placeholder="'+auto+'"',params.maxTokens)}
      ${field('temperature',t('温度','Temperature'),'type="number" min="0" max="2" step="0.01" placeholder="'+auto+'"',params.temperature)}
      ${select('image', t('图片输入','Image input'),[['',auto],['true',t('支持','Supported')],['false',t('不支持','Unsupported')]].map(([k,v])=>option(k,v,String(params.image??''))).join(''))}
      </div>
      <fieldset><legend>${t('支持的推理档位','Supported reasoning efforts')}</legend>
        <div class="efforts">${efforts.map(level=>`<label><input type="checkbox" name="effort-${level}" ${levels.includes(level)?'checked':''}><span>${level}</span></label>`).join('')}</div>
      </fieldset>
      <p>${t('不勾选时自动识别。仅勾选模型实际支持的档位，具体强度可在会话中选择。','Leave unchecked for automatic detection. Select only supported levels, then choose the effort in a chat.')}
      ${declared ? esc(t('服务返回的档位为 ','Provider reports ') + declared) : ''}</p>`
  }
  function connectionControls(settings) {
    return `<div class="group">
      ${field('seconds',t('超时（秒）','Timeout (seconds)'),'type="number" min="5" max="1800" required', settings.seconds ?? 180)}
      ${field('retries',t('最多重试次数','Max retries'),'type="number" min="0" max="5" required', settings.retries ?? 2)}
      </div>`
  }
  function settings(params = {}) {
    return `<details><summary>${t('高级设置','Advanced settings')}</summary>
      <div class="stack"><p>${t('这些默认值适用于本渠道，之后可为单个模型单独设置。','Defaults for this provider. You can customize individual models later.')}</p>
      ${modelControls(params)}${connectionControls(params)}</div></details>`
  }
  function options(values) {
    const out = {}
    for (const key of ['seconds','retries','context','maxTokens','temperature']) {
      if (values[key]) out[key] = Number(values[key])
    }
    if (values.image) out.image = values.image === 'true'
    const levels = efforts.filter(level=>values['effort-'+level])
    if (levels.length) out.reasoning = levels
    return out
  }
  const setupNote = () => t('登录后直接使用账号额度，不创建个人密钥。请求记录标为「DSH 客户端」。','Sign in to use account credit without creating a personal key. History shows DSH client.')
  const routingNote = () => t('请求按所选分组的设置发送。模型或推理档位不符时会停止本次请求。','Requests follow the selected group’s settings. A model or effort mismatch stops the request.')
  function login() {
    if (data.pending) return title(t('验证身份','Verify sign-in'), t('请输入验证器生成的动态码。','Enter your authenticator code.')) +
      `<form id="verify">${field('code',t('验证码','Code'),'required autocomplete="one-time-code" inputmode="numeric"')}
        ${submit(t('验证并登录','Verify'))}${button('logout',t('返回登录','Back'))}</form>`
    return title(t('登录 Code2Api','Sign in to Code2Api'),t('使用 api.kelelega.top 会员账号，免填 API 密钥，无需本地代理。','Use your api.kelelega.top account. No API key or local proxy required.')) +
      `<form id="login">
        ${field('username',t('登录账号','Username'),'autocomplete="username" required maxlength="72"')}
        ${field('password',t('密码','Password'),'autocomplete="current-password" required type="password" maxlength="1024"')}
        <div class="setup">
          <label class="check"><input name="quickStart" type="checkbox" checked aria-describedby="setup-note">
            ${t('登录后自动选择分组和模型','Set up my group and model automatically')}</label>
          <p id="setup-note">${setupNote()}${data.routes.length ? ' ' + t('登录成功后会暂停手动渠道。','Signing in pauses manual providers.') : ''}</p>
        </div>
        ${submit(t('登录并自动配置','Sign in and set up'))}
        <div class="row">${link('sign-up',t('注册账号','Create account'))}<p>${t('密码仅用于本次登录','Password is never saved')}</p></div>
      </form><div class="split"></div>
      ${data.manualPaused ? button('resumeManual',t('重新启用已暂停的手动渠道','Re-enable paused providers'),'secondary')
        : button('new',t('使用其他 API 渠道','Use another provider'),'secondary')}`
  }
  function connectGroup() {
    const head = title(t('连接其他分组','Connect another group'),
      t('连接后可在输入框上方切换。当前对话和新会话的默认选择都会保留。','Switch above the composer after connecting. Your current chat and new chat defaults stay unchanged.'))
    const s = data.summary
    if (!s) return head
    const available = s.pools.filter(pool => !data.routes.some(route => route.group === pool.group))
    if (!available.length) return head + '<p class="tip">' + t('所有可用分组都已连接。','All available groups are connected.') + '</p>'
    if (s.quota <= 0) return head + '<p class="danger">' + t('请先补充账号额度。','Add credit to your account first.') + '</p>'
    return head + `<form id="attach">
      ${select('group',t('会员分组','Member group'),available.map(p=>option(p.group,p.name + ' · ×' + p.ratio)).join(''))}
      <p class="tip">${setupNote()} ${routingNote()}</p>
      ${submit(t('连接分组','Connect group'))}</form>`
  }
  function groups() {
    const s = data.summary
    const head = title(t('选择默认分组','Choose a default group'), data.account.name + ' · api.kelelega.top')
    const setup = button('quickStart',t('自动配置分组和模型','Set up automatically'),'secondary')
    if (!s) return head + `<div class="stack"><p>${setupNote()}</p>${setup}</div>`
    const current = selectedRoute()?.group ?? data.preferredGroup ?? s.defaultGroup
    if (!s.pools.length) return head + `<div class="stack"><p class="tip">${t('当前账号没有可用的对话分组，请联系管理员。','No chat groups are available. Contact your administrator.')}</p></div>`
    if (s.quota <= 0) return head + `<div class="stack"><p class="danger">${t('账号余额不足，请补充额度后重试。','Add credit to your account and try again.')}</p>${setup}</div>`
    let notice = ''
    if (data.preferredGroup === null) {
      notice = t('上次使用的分组已不可用，请确认新的分组和倍率。','Your previous group is unavailable. Review the new group and multiplier.')
    } else if (!data.routes.length && s.pools.find(p=>p.group===current)?.target === false) {
      notice = t('默认分组未列出目标 GPT，请核对支持的模型和倍率。','The default group does not list the target GPT. Review models and pricing.')
    }
    return head + `<form id="connect">
      ${notice ? '<p class="tip">' + esc(notice) + '</p>' : ''}
      ${select('group',t('默认分组','Default group'),s.pools.map(p=>option(p.group,p.name + '  ·  ×' + p.ratio + (p.target ? ' · GPT-6.3 Astra' : ''),current)).join(''))}
      <p>${t('可用余额','Available balance')} · ${esc(money(s.quota,s))}　${link('hub?view=models', t('查看价格','Pricing'))}</p>
      <p class="tip">${t('切换分组沿用当前登录，按所选分组计费，不新增个人密钥。','Use your current login and pay the selected group’s rate. Switching groups creates no personal keys.')}</p>
      <p>${routingNote()}</p>
      ${submit(t('继续','Continue'))}</form>${data.routes.some(r=>r.group)?'':'<div class="stack">'+setup+'</div>'}`
  }
  function chooseDefault() {
    const r = focused() ?? data.routes.find(route => route.id === data.unavailable?.id)
      ?? data.routes.find(route => route.group) ?? data.routes[0]
    if (!r) return groups()
    focusId = r.id
    const old = r.id === data.unavailable?.id ? data.unavailable : undefined
    const saved = old && [r.name,old.model,old.reasoningEffort].filter(Boolean).join(' · ')
    const retry = button('refresh',t('刷新原分组的模型','Refresh saved group'),'secondary')
    if (old?.code) {
      return title(t('暂时无法核对默认模型','Could not verify the default model'),saved) +
        `<div class="stack"><p class="tip">${esc(t(old.message,'Check your connection and group access, then retry. · ' + old.code))}</p>
        ${retry}${button('groups',t('更换分组','Change group'),'link')}</div>`
    }
    let guidance = t('只需设置一次。之后可以在对话输入框旁切换当前会话的模型。','Choose once. Switch the model for an individual chat in the composer.')
    if (data.review) guidance = t('未能自动确认首选模型和档位，请核对分组、完整模型名和推理档位后再开始。','Automatic setup could not confirm the preferred model and effort. Check the group, full model name and effort to continue.')
    if (old) guidance = t('原来的模型或档位不可用，请刷新或重新选择。','The saved model or effort is unavailable. Refresh or choose a new one.')
    return title(t('选择默认模型','Choose a default model'),guidance) +
      (old ? `<p class="tip">${esc(saved)}</p>${retry}` : '') +
      `<form id="select"><div class="row"><span>${esc(r.name)}</span>${r.group?button('groups',t('更换分组','Change group'),'link'):''}</div>
        ${select('model',t('默认模型','Default model'),r.models.map(m => option(m.id,m.id,data.suggested)).join(''))}
        <div id="default-effort"></div><p id="capabilities" class="tip"></p>
        ${submit(t('开始使用','Start chatting'))}
        ${button('advanced',t('高级设置','Advanced settings'),'link')}
      </form>`
  }
  function account() {
    const s = data.summary
    const r = selectedRoute()
    let text = title(data.account.name, 'Code2Api · #' + data.account.id + t(' · DSH 客户端',' · DSH client'))
    if (s) {
      const stats = [[t('可用余额','Balance'), money(s.quota,s)],[t('今日消费','Today'),money(s.usage.quota,s)],['Token',s.usage.tokens.toLocaleString()]]
      text += `<div class="stats">${stats.map(([k,v])=>`<span>${k}<b>${esc(v)}</b></span>`).join('')}</div>
        <p>${s.day ? esc(s.day) + ' · ' : ''}${s.usage.count} ${t('次请求','requests')} · ${t('并发上限','Concurrency')} ${s.concurrent}${s.limited?t(' · 仅部分记录',' · Partial data'):''}</p>
        <p>${[s.limits?.daily && t('每日额度 ','Daily ') + money(s.limits.daily,s),s.limits?.monthly && t('每月额度 ','Monthly ') + money(s.limits.monthly,s)].filter(Boolean).join(' · ')}</p>`
      if (s.quota <= 0) text += `<p class="danger">${t('余额不足，请联系管理员分配额度。','Ask your administrator for credit.')}</p>`
    }
    if (r) text += `<p class="tip">${t('新会话 · 按分组策略路由','New chats · Group routing')} · ${esc(r.name)} · ${esc(data.selected.model)} ${esc(data.selected.reasoningEffort)}</p>`
    const latest = data.routes.filter(route => route.lastCheck).sort((a,b) => b.lastCheck.time - a.lastCheck.time)[0]
    if (latest) {
      const {model,level,time,result,history} = latest.lastCheck
      const status = {
        unverified:t('尚未收到完整回显','Waiting for full confirmation'),
        confirmed:t('模型和档位回显一致','Model and effort confirmed'),
        model:t('模型不符，已拦截','Model mismatch blocked'),
        effort:t('档位不符，已拦截','Effort mismatch blocked'),
      }
      text += `<p data-c2a-proof class="${result === 'confirmed' ? 'tip' : 'danger'}">
        ${t('最近的带工具请求','Last request with tools')} · ${esc(new Date(time).toLocaleTimeString())}<br>
        ${esc(latest.name)} · ${esc(model)} · ${esc(level)} · ${status[result]}</p>`
      if (history) {
        const reuse = {
          all_turns:t('网关允许沿用兼容的历史推理。','The gateway allows compatible reasoning from earlier turns.'),
          current_turn:t('网关仅使用本轮推理。','The gateway uses reasoning from this turn only.'),
          removed:t('网关报告部分历史推理已被移除。请核对模型和分组。','The gateway reported removing earlier reasoning. Check the model and group.'),
          unknown:t('已请求沿用历史推理，网关未确认。','Requested earlier reasoning. The gateway did not confirm the setting.'),
        }
        const limited = history === 'current_turn' || history === 'removed'
        text += `<p data-c2a-history class="${limited ? 'danger' : 'tip'}">${esc(reuse[history])}</p>`
      }
    }
    return text + `<div class="actions">${button('summary',t('刷新用量','Refresh'))}${link('hub?view=models', t('模型与价格','Pricing'))}</div>
      <div class="stack">${button('groups',t('更换默认分组','Change default group'),'secondary')}
      ${button('channels',t('渠道与默认模型','Providers and default model'),'secondary')}
      ${button('advanced',t('高级设置','Advanced settings'),'secondary')}</div>`
  }
  function advanced() {
    const r = focused() ?? selectedRoute() ?? data.routes[0]
    if (!r) return login()
    focusId = r.id
    const m = r.models.find(x => x.id === advancedModel) ?? r.models.find(x => x.id === data.selected.model) ?? r.models[0]
    advancedModel = m.id
    const custom = r.overrides?.find(row=>row.model === m.id)?.values
    const tabs = [['modelTab',t('模型参数','Model')],['childTab',t('子模型','Subagent')],['networkTab',t('连接','Connection')]]
    const header = `<h1 id="title">${t('高级设置','Advanced settings')}</h1>
      <div class="tabs" role="group" aria-label="${t('设置类别','Sections')}">
        ${tabs.map(([id,label])=>`<button type="button" data-do="${id}" aria-pressed="${id === tab}">${label}</button>`).join('')}
      </div>`
    if (tab === 'childTab') return header + subagent()
    const provider = select('advancedRoute',t('服务渠道','Provider'),data.routes.map(c=>option(c.id,c.name,r.id)).join(''))
    if (tab === 'networkTab') return header + `<form id="connection">
      ${provider}
      <p class="tip">${esc(new URL(r.base).host)} · ${esc(protocolNames[r.protocol])}</p>
      ${connectionControls(r.options)}
      <p>${t('应用于此渠道的全部模型。超时也用于检测流式响应中断。设为 0 次可关闭自动重试。','Applies to all models on this provider. The timeout also covers idle streams. Use zero retries to turn off automatic retries.')}</p>
      ${submit(t('保存连接设置','Save connection settings'))}
    </form>`
    return header + `<form id="options">
        <div class="group route">${provider}
        ${select('advancedModel',t('配置模型','Model to edit'),r.models.map(item=>option(item.id,item.id,m.id)).join(''))}</div>
        <p id="budget" aria-live="polite"></p>
        ${modelControls(custom ?? r.options, m)}
        <div class="save">${custom ? button('inherit',t('恢复渠道默认','Use provider defaults'),'secondary') : ''}
        ${submit(t('保存模型参数','Save model parameters'))}</div>
      </form>`
  }
  function modelPool(pool, choices) {
    if (!pool) return ''
    const selected = new Set(pool.choices.map(c=>JSON.stringify([c.provider,c.model])))
    const ids = new Set(choices.map(c=>JSON.stringify([c.id,c.model])))
    if (selected.size > 64 || [...selected].some(key=>!ids.has(key))) {
      return `<p class="tip">${t('子模型池包含原生设置管理的模型，此处仅修改默认子模型。','Manage this model pool in native settings. Only the default is edited here.')}</p>`
    }
    const status = pool.enabled ? t('已启用','On') + ' · ' + selected.size : t('未启用','Off')
    return `<details class="pool" ${pool.enabled?'open':''}>
      <summary>${t('子模型池','Subagent model pool')} · ${status}</summary>
      <div class="stack">
        <label class="check"><input name="poolEnabled" type="checkbox" ${pool.enabled?'checked':''}>${t('允许 Agent 从池中选择子模型','Allow the agent to select from this pool')}</label>
        <div id="pool-body" ${pool.enabled?'':'hidden'}>
          <p>${t('最多选择 64 个模型。未指定子模型的任务仍使用上方默认值。','Select up to 64 models. Tasks without an explicit model still use the default above.')}</p>
          ${choices.length > 6 ? field('poolSearch',t('查找模型','Find a model'),'type="search" autocomplete="off"') : ''}
          <div class="pool-list" role="group" aria-label="${t('可用子模型','Available subagent models')}">
            ${choices.map((c,i)=>`<label class="check"><input type="checkbox" name="pool-${i}"
              ${selected.has(JSON.stringify([c.id,c.model]))?'checked':''}><span>${esc(c.name)} / ${esc(c.model)}</span></label>`).join('')}
          </div>
        </div>
      </div>
    </details>`
  }
  function subagent() {
    const children = data.children
    if (!children) return `<p class="tip">${t('当前配置未启用原生子代理模型设置。','Native subagent model selection is disabled in this profile.')}</p>`
    const child = children.route
    const choices = data.routes.flatMap(c=>c.models.map(item=>({id:c.id, name:c.name, model:item.id})))
    const current = choices.findIndex(choice=>choice.id === child?.provider && choice.model === child.model)
    const unavailable = child && current < 0
    return `<form id="child">
        ${select('childRoute', t('默认子模型','Default subagent model'),
          (unavailable ? option('unavailable', t('当前模型由原生设置管理或已不可用','Native or unavailable selection'),'unavailable') : '') +
          option('inherit',t('跟随主会话','Follow the conversation'),!child ? 'inherit' : '') +
          choices.map((choice,i)=>option(String(i),choice.name+' / '+choice.model,String(current))).join(''))}
        <p>${t('未指定模型时，新建的独立子代理使用此模型。已有会话和从当前对话分叉的任务不受影响。','New independent subagents use this model when no model is specified. Existing chats and forks retain their models.')}</p>
        <p class="tip">${t('默认子模型或模型池使用其他渠道时，子任务会将分配的内容发送到对应渠道，并使用其额度。','Choosing another provider sends delegated content to that provider and uses its quota.')}</p>
        ${modelPool(children.pool,choices)}
        ${submit(t('保存子模型','Save subagent model'))}
      </form>`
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
        ${select('model',t('默认模型','Default model') + ' · ' + r.models.length,items)}
        <div id="default-effort"></div><p id="capabilities" class="tip"></p>
        ${submit(t('设为默认模型','Set as default'))}
      </form><div class="actions">${button('refresh',t('检测并刷新','Test & refresh'))}
        ${button('advanced',t('高级设置','Advanced settings'))}${r.group?'':button('edit',t('编辑','Edit'))}${data.account ? button('groups',t('会员分组','Member groups'),'link') : button('new',t('添加渠道','Add provider'),'link')}${button('remove',t('移除','Remove'),'danger')}</div>`
  }
  function budget() {
    const info = $('#budget')
    if (!info) return
    const m = focused()?.models.find(item => item.id === advancedModel)
    if (!m) return
    const context = $('input[name=context]').valueAsNumber || m.context || m.defaults?.context
    const output = $('input[name=maxTokens]').valueAsNumber
    const count = n => n.toLocaleString(en ? 'en-US' : 'zh-CN')
    const limits = []
    if (m.context) limits.push(t('上下文 ','context ') + count(m.context))
    if (m.outputLimit) limits.push(t('最大输出 ','max output ') + count(m.outputLimit))
    let tip = t('只修改这个模型，留空时自动选择参数。','Edit this model only. Leave fields blank for automatic values.')
    if (context && output) {
      tip = output < context
        ? t('扣除最大输出后，输入预算约为 ','Estimated input budget after reserving maximum output · ') + count(context - output) + ' tokens'
        : t('最大输出应小于上下文窗口。','Keep maximum output below the context window.')
    }
    if ((!context || output < context) && m.outputLimit && output > m.outputLimit) tip = t('设置值超出服务声明的输出上限，请核对。','Check the output size. It exceeds the advertised limit.')
    info.textContent = limits.length ? t('服务声明 · ','Provider reports · ') + limits.join(' · ') + '\n' + tip : tip
  }
  function capabilities() {
    const m = focused()?.models.find(m => m.id === $('select[name=model]')?.value)
    if (!m || !$('#capabilities')) return
    const status = v => {
      if (v == null) return t('未声明','unknown')
      return v ? t('支持','yes') : t('不支持','no')
    }
    const r = focused()
    const tuning = r.overrides?.find(row=>row.model === m.id)?.values ?? r.options
    const levels = m.selectable ?? []
    const same = data.selected.provider === r.id && data.selected.model === m.id
    const highest = r.protocol === 'openai-responses' && /(?:^|\/)gpt-\d/i.test(m.id)
    const saved = same && levels.includes(data.selected.reasoningEffort) && data.selected.reasoningEffort
    const initial = saved || (highest ? levels.at(-1) : '')
    const picker = $('#default-effort')
    picker.hidden = !levels.length
    const providerDefault = highest ? '' : option('',t('服务默认','Provider default'),initial)
    picker.innerHTML = levels.length ? select('reasoningEffort',t('新会话推理档位','New chat effort'),
      providerDefault + levels.map(level=>option(level,level,initial)).join('')) : ''
    const effort = levels.length ? t('请求档位 ','Requested level ') + levels.join(' / ') : t('未声明推理档位','No effort levels listed')
    const source = m.defaults && (!m.reasoning || !m.context || m.image == null)
      ? t('缺失参数采用客户端配置，实际档位以网关回显为准。','Client defaults fill missing fields. Effort requires gateway confirmation.') : ''
    $('#capabilities').textContent = [effort, t('上下文 ','Context ') + (tuning.context ?? m.context ?? m.defaults?.context ?? t('未声明','unknown')),
      t('工具 ','Tools ') + status(m.tools), t('图片 ','Images ') + status(tuning.image ?? m.image ?? m.defaults?.image), t('流式 ','Streaming ') + status(m.streaming), source].filter(Boolean).join(' · ')
  }
  function discardChanges() {
    return !dirty || confirm(t('切换后将丢弃尚未保存的修改。继续吗？','Discard unsaved changes and continue?'))
  }
  function render(next) {
    view = next
    dirty = false
    dialog.classList.toggle('advanced',view === 'advanced')
    message('')
    const active = !!data.routes.length
    $('[data-do=language]').textContent = en ? '简中' : 'EN'
    $('[data-do=close]').textContent = t('关闭','Close')
    if (view === 'channels') main.innerHTML = channels()
    else if (view === 'account' && data.account) main.innerHTML = account()
    else if (view === 'connectGroup' && data.account) main.innerHTML = connectGroup()
    else if (view === 'groups' && data.account) main.innerHTML = groups()
    else if (view === 'default') main.innerHTML = chooseDefault()
    else if (view === 'advanced') main.innerHTML = advanced()
    else if (view === 'edit' || view === 'new') main.innerHTML = editor(view === 'edit' ? focused() : undefined)
    else main.innerHTML = login()
    const footer = []
    if (view === 'connectGroup') footer.push(button('connectGroup', t('刷新分组','Refresh groups')))
    else if (view === 'account' || view === 'groups') {
      footer.push(button('logout',t('退出或切换账号','Sign out / switch'),'danger'))
      if (view === 'groups') footer.push(button('groups', t('刷新分组','Refresh groups')))
    } else if (view === 'default' && data.account) {
      footer.push(button('logout',t('退出或切换账号','Sign out / switch'),'danger'))
    } else if (view !== 'login' && view !== 'default') {
      if (active && view !== 'channels') footer.push(button('channels',t('返回渠道','Providers')))
      else footer.push(data.account ? button('account', t('账号与余额','Account')) : button('login',t('登录 Code2Api','Sign in to Code2Api')))
    }
    if (active && view === 'login' && !data.pending) footer.push(button('channels',t('管理已有渠道','Manage existing providers')))
    if (view === 'channels' || view === 'account') footer.push(button('reset',t('恢复默认','Reset')))
    $('footer').innerHTML = footer.join('')
    $('footer').hidden = !footer.length
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
    capabilities()
    budget()
    if (interacting) busy(true)
    else main.querySelector('input,select,button')?.focus({preventScroll:true})
  }
  function draft(values) {
    return { name:values.name, base:values.base, protocol:values.protocol, key:values.key || undefined,
      model:values.model || undefined, id:view === 'edit' ? focusId : undefined, options:options(values) }
  }
  function busy(value) {
    interacting = value
    for (const el of dialog.querySelectorAll('main button, header button, footer button, input, select')) el.disabled = value
    $('#busy').hidden = !value
    $('#busy').innerHTML = t('正在连接…','Connecting…') + button('cancel',t('取消','Cancel'))

  }
  async function act(action, values = {}) {
    if (action === 'cancel') { controller?.abort(); return }
    if (controller || disposed) return
    const signingIn = ['login-submit','verify','quickStart'].includes(action)
    if (['modelTab','childTab','networkTab'].includes(action)) {
      if (action !== tab && discardChanges()) { tab = action; render('advanced') }
      return
    }
    if (['close','language','channels','inherit'].includes(action) && !discardChanges()) return
    controller = new AbortController()
    message('')
    const currentMain = main.firstElementChild
    try {
      if (action === 'close') { dialog.close(); return }
      if (action === 'language') {
        setLocale(en ? 'zh' : 'en')
        render(view)
        return
      }
      if (['new','edit','channels','login'].includes(action)) { render(action); return }
      busy(true)
      if (action === 'home' || action === 'init') {
        await api('status')
        focusId = selectedRoute()?.id
        if (action === 'init') return
        render(landing())
        if (data.account && ['account','groups'].includes(view)) {
          await api('summary')
          if (dialog.open) render(view)
        }
      } else if (action === 'resumeManual') {
        await api('resumeManual')
        focusId = selectedRoute()?.id
        render('channels')
      } else if (signingIn) {
        const method = action === 'login-submit' ? 'login' : action
        if (method === 'login') values.quickStart = values.quickStart === 'on'
        for (const input of main.querySelectorAll('input[type=password],input[name=code]')) input.value = ''
        await api(method, values)
        if (data.pending) render('login')
        else if (data.ready) startChat()
        else if (data.focus) render('default')
        else {
          if (!data.summary) await api('summary')
          render('groups')
        }
      } else if (action === 'connectGroup') {
        if (!data.account) { render('login'); return }
        render('connectGroup')
        await api('summary')
        render('connectGroup')
      } else if (action === 'attach') {
        await api('connect',{group:values.group,attachOnly:true})
        startChat()
      } else if (['account','summary','groups'].includes(action)) {
        const next = action === 'groups' ? 'groups' : 'account'
        render(next)
        await api('summary')
        render(next)
      } else if (action === 'connect') {
        await api('connect', values)
        if (data.resumed) startChat()
        else render('default')
      } else if (action === 'refresh' || action === 'save') {
        const restoring = action === 'refresh' && view === 'default'
        if (action === 'save') await api('save',{draft:draft(values)})
        else await api('refresh',{id:focusId})
        if (restoring) {
          if (selectedRoute()) startChat()
          else render('default')
          return
        }
        render(action === 'save' && !selectedRoute() ? 'default' : 'channels')
      } else if (action === 'advanced') {
        tab = 'modelTab'
        advancedModel = values.model ?? $('select[name=model]')?.value
        await api('advanced')
        focusId = values.provider ?? focusId ?? selectedRoute()?.id
        if (data.routes.length) render('advanced')
        else {
          render(landing())
          if (view === 'groups') {
            await api('summary')
            if (dialog.open) render('groups')
          }
        }
      } else if (action === 'child') {
        const choices = data.routes.flatMap(r=>r.models.map(m=>({provider:r.id,model:m.id})))
        const next = choices[Number(values.childRoute)]
        if (values.childRoute !== 'inherit' && !next) throw Error(t('请选择可用的子模型。','Choose an available model.'))
        let pool
        if ($('[name=poolEnabled]')) {
          const selected = choices.filter((_,i)=>values['pool-'+i])
          const enabled = !!values.poolEnabled
          if (enabled && !selected.length) throw Error(t('请勾选至少一个可用的子模型。','Choose at least one subagent model.'))
          if (selected.length > 64) throw Error(t('最多选择 64 个子模型。','Select up to 64 subagent models.'))
          if (enabled || data.children.pool.enabled) pool = { enabled, choices:selected }
        }
        await api('child',{next,pool,revision:data.children.revision})
        render('advanced')
        message(t('子模型已保存，对新建的子代理生效。','Saved for new subagents.'),true)
      } else if (action === 'inherit' || action === 'connection') {
        const params = action === 'inherit' ? {model:advancedModel} : options(values)
        await api(action,{id:focusId,...params})
        await api('advanced')
        render('advanced')
        message(action === 'inherit' ? t('已恢复渠道默认参数。','Provider defaults restored.') : t('连接设置已保存。','Connection settings saved.'),true)
      } else if (action === 'options') {
        const params = {id:focusId,options:options(values)}
        if (view === 'advanced') params.model = advancedModel
        await api('options',params)
        if (view === 'advanced') await api('advanced')
        render(view === 'advanced' ? 'advanced' : 'channels')
        message(t('模型参数已保存。','Model settings saved.'),true)
      } else if (action === 'probe') {
        const { probe } = await api('probe',{draft:draft(values)})
        $('#probe-result').textContent = t('已连接，模型数量 ','Connected, models ') + probe.models.length + ' · ' + probe.ms + ' ms'
      } else if (action === 'select') {
        await api('select', {id:focusId,model:values.model,reasoningEffort:values.reasoningEffort || undefined})
        if (view === 'default') startChat()
        else dialog.close()
      } else if (['reset','logout','remove'].includes(action)) {
        const warning = action === 'reset' ? t('退出并清除本机定制渠道与模型偏好？原生配置、聊天记录和个人密钥会保留。','Sign out and reset local providers and model preferences? Native settings, chats and personal keys stay intact.')
          : t('退出会结束本机登录。移除渠道只影响本机设置。继续吗？','Signing out ends this device’s login. Removing a provider only changes local settings. Continue?')
        if (!data.pending && !confirm(warning)) return
        await api(action, {id:focusId})
        focusId = undefined
        if (action === 'reset') dialog.close()
        else render(action === 'logout' ? 'login' : landing())
      }
    } catch (e) {
      if (disposed) return
      if (action === 'init') { connected = false; publish(); return }
      const cancelled = controller.signal.aborted
      if (signingIn || action === 'refresh' || ['EXPIRED','LOGOUT','CONFLICT'].includes(e.code)) {
        // Session persistence may have finished before catalog discovery failed or was cancelled.
        if (cancelled) controller = new AbortController()
        try { await api('status') } catch { connected = false; publish() }
        if (disposed) return
        if (!signingIn || data.account || data.pending !== (action === 'verify') || action === 'quickStart') render(landing())
      }
      if (cancelled) { message(t('操作已取消，请核对当前设置。','Cancelled. Check your current settings.')); return }
      if (!dialog.open) render(landing())
      message(e.message)
    } finally {
      busy(false)
      if (dialog.open && currentMain !== main.firstElementChild) main.querySelector('input,select,button')?.focus({preventScroll:true})
      controller = undefined
    }
  }
  root.addEventListener('click', e => {
    const button = e.target.closest('[data-do]')
    if (button) void act(button.dataset.do, button.form ? Object.fromEntries(new FormData(button.form)) : {})
  })
  dialog.addEventListener('submit', e => {
    e.preventDefault()
    void act(e.target.id === 'login' ? 'login-submit' : e.target.id, Object.fromEntries(new FormData(e.target)))
  })
  dialog.addEventListener('close', () => { if (!dialog.open) { dirty = false; main.replaceChildren(); message('') } })
  dialog.addEventListener('cancel', e => {
    if (controller) { e.preventDefault(); controller.abort() }
    else if (!discardChanges()) e.preventDefault()
  })
  dialog.addEventListener('change', e => {
    const el = e.target
    if (['advancedRoute','advancedModel'].includes(el.name) && !discardChanges()) {
      el.value = el.name === 'advancedRoute' ? focusId : advancedModel
      return
    }
    if (el.name === 'advancedRoute') { focusId = el.value; advancedModel = undefined; render('advanced') }
    if (el.name === 'advancedModel') { advancedModel = el.value; render('advanced') }
    if (el.name === 'poolEnabled') {
      $('#pool-body').hidden = !el.checked
      $('.pool summary').textContent = t('子模型池','Subagent model pool')
    }
    if (el.name === 'quickStart') $('#login button[type=submit]').textContent = el.checked
      ? t('登录并自动配置','Sign in and set up') : t('登录并选择分组','Sign in and choose a group')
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
    if (['context','maxTokens'].includes(e.target.name)) budget()
    if (e.target.name === 'poolSearch') {
      const term = e.target.value.trim().toLowerCase()
      for (const row of root.querySelectorAll('.pool-list label')) row.hidden = !row.textContent.toLowerCase().includes(term)
      return
    }
    if ($('#alert').textContent) message('')
    if (view === 'advanced' && !['advancedRoute','advancedModel'].includes(e.target.name)) dirty = true
    if (['base','protocol'].includes(e.target.name)) e.target.form.elements.key.value = ''
    if ($('#probe-result')) $('#probe-result').textContent = ''
  })
  dialog.addEventListener('keydown', e => e.stopPropagation())
  const theme = () => host.toggleAttribute('dark',document.body.hasAttribute('data-ds-dark-theme'))
  const observer = new MutationObserver(theme)
  observer.observe(document.body,{attributes:true,attributeFilter:['data-ds-dark-theme']})
  theme()
  publish()
  const boot = act('init')
  return {
    store,
    language(value) {
      en = value !== 'zh'
      publish()
    },
    refresh() {
      if (!controller && !dialog.open) void act('init')
    },
    open: () => { void boot.then(() => act('home')) },
    groups: () => { void boot.then(() => act('connectGroup')) },
    advanced: selection => { void boot.then(() => act('advanced',selection)) },
    dispose() {
      disposed = true
      controller?.abort()
      observer.disconnect()
      dialog.close()
      stylesheet.remove()
      host.remove()
      listeners.clear()
    },
  }
}
