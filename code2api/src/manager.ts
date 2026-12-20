import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { API, endpoint, fail, label, modelId, modelTuning, normalize, Problem, publicRoute, route, saved, secret, tuning,
  type Route, type State } from './domain.ts'
import { Hub, type Grant, type Site, type Summary } from './hub.ts'
import { discover } from './providers.ts'
import type { Store } from './vault.ts'

const reference = route.shape.id
const childChoice = z.object({ provider: reference, model: modelId })
const childPool = z.object({ enabled: z.boolean(), choices: z.array(childChoice).max(64) })
const channelDraft = endpoint.extend({
  name: label, id: reference.optional(), key: secret.optional(), model: modelId.optional(), options: tuning,
})
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }),
  z.object({ action: z.literal('skip') }),
  z.object({ action: z.literal('login'), username: label, password: z.string().min(1).max(1024), quickStart: z.boolean().default(false) }),
  z.object({ action: z.literal('verify'), code: secret }),
  z.object({ action: z.literal('quickStart') }),
  z.object({ action: z.literal('summary') }),
  z.object({ action: z.literal('connect'), group: label }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('reset') }),
  z.object({ action: z.literal('probe'), draft: channelDraft }),
  z.object({ action: z.literal('save'), draft: channelDraft }),
  z.object({ action: z.literal('refresh'), id: reference }),
  z.object({ action: z.literal('options'), id: reference, model: modelId.optional(), options: tuning }),
  z.object({ action: z.literal('advanced') }),
  z.object({ action: z.literal('connection'), id: reference, seconds: tuning.shape.seconds, retries: tuning.shape.retries }),
  z.object({ action: z.literal('inherit'), id: reference, model: modelId }),
  z.object({ action: z.literal('child'), revision: z.int().nonnegative(), next: childChoice.optional(), pool: childPool.optional() }),
  z.object({ action: z.literal('remove'), id: reference }),
  z.object({ action: z.literal('select'), id: reference, model: modelId }),
])

type Choice = { provider: string, model: string }
type ChildPool = { enabled: boolean, choices: Choice[] }
interface Runtime {
  children?: {
    read(): { route: Choice | undefined, revision: number, pool?: ChildPool } | undefined
    write(next: Choice | undefined, revision: number, pool?: ChildPool): Promise<void>
  }
  replace(routes: Route[]): void
  current(): { provider: string, model: string }
  select(provider: string, model: string): Promise<void>
}

function newId() { return 'c2a-' + randomBytes(12).toString('hex') }

export class Manager {
  private readonly store: Store
  private readonly hub: Hub
  private readonly runtime: Runtime
  private readonly send: typeof fetch
  private state!: State
  private grant: Grant | undefined
  private summary: Summary | undefined
  private challenge: { flow: string, expires: number, site: Site, quickStart: boolean } | undefined
  private checks = new Map<string, { ms: number, time: number }>()
  private tail = Promise.resolve()
  private pendingChanges = 0
  private readonly lifetime = new AbortController()

  constructor(store: Store, runtime: Runtime, send: typeof fetch = fetch) {
    this.store = store
    this.runtime = runtime
    this.hub = new Hub(send)
    this.send = send
  }
  async start() {
    this.state = await this.store.read()
    this.runtime.replace(this.state.routes)
  }
  async stop() {
    this.lifetime.abort()
    await this.tail
    this.challenge = this.grant = undefined
  }
  private serialize<T>(run: () => Promise<T>) {
    const job = this.tail.then(run)
    this.tail = job.then(() => {}, () => {})
    return job
  }
  private async commit(next: State) {
    const validated = saved.parse(next)
    const changed = next.routes !== this.state.routes
    if (changed) this.runtime.replace(validated.routes)
    try { await this.store.write(validated) }
    catch (error) {
      if (changed) this.runtime.replace(this.state.routes)
      if (error instanceof Problem) throw error
      fail('SAVE')
    }
    this.state = validated
  }
  private async update(channel: Route) {
    const routes = [...this.state.routes]
    const index = routes.findIndex(r => r.id === channel.id)
    if (index < 0) routes.push(channel)
    else routes[index] = channel
    await this.commit({ ...this.state, routes })
  }
  private get(id: string) {
    const hit = this.state.routes.find(r => r.id === id)
    if (!hit) fail('CONFLICT')
    return hit
  }
  private async signedOut(reset: boolean) {
    const routes = reset ? [] : this.state.routes.filter(r => !r.hub)
    let preferences = this.state.preferences
    if (!reset && this.state.session) {
      // A profile created before per-group preferences already has its selected model in Harness.
      const selected = this.runtime.current()
      const current = this.state.routes.find(r => r.id === selected.provider)
      if (current?.hub && this.available(selected)) preferences = this.rememberModel(current,selected.model)
    }
    await this.commit({ ...this.state, routes, session: undefined, skip: false, preferences: reset ? undefined : preferences })
    this.grant = this.challenge = this.summary = undefined
    for (const id of this.checks.keys()) if (!routes.some(r => r.id === id)) this.checks.delete(id)
  }
  private async remember(grant: Grant) {
    await this.commit({ ...this.state, session: grant.session, skip: false })
    this.grant = grant
    this.challenge = undefined
    return grant
  }
  private currentGrant() {
    const grant = this.grant
    const record = this.state.session
    const now = Date.now() / 1000
    if (grant && record && grant.session.sid === record.sid && grant.session.user === record.user
      && grant.until > now + 45 && record.expires > now) return grant
  }
  private async authorized(signal: AbortSignal) {
    if (signal.aborted) fail('CANCEL')
    const record = this.state.session
    if (!record) fail('EXPIRED')
    const fresh = this.currentGrant()
    if (fresh) return fresh
    try { return await this.remember(await this.hub.refresh(record, signal)) }
    catch (error) {
      if (error instanceof Problem && error.kind === 'EXPIRED') {
        await this.signedOut(false)
        await this.restoreSelection()
      }
      throw error
    }
  }
  async authorize(route: Route, signal: AbortSignal) {
    const member = route.hub
    if (!member) return
    const check = () => {
      if (signal.aborted || this.lifetime.signal.aborted) fail('CANCEL')
      const current = this.state.routes.find(r => r.id === route.id)
      if (this.state.session?.user !== member.user || current?.key !== route.key
        || current.hub?.user !== member.user || current.hub.group !== member.group
        || current.hub.token !== member.token) fail('EXPIRED')
    }
    // A slow usage read must not hold up chats. Keep refreshes and queued edits ordered.
    if (!this.pendingChanges && this.currentGrant()) return check()
    return this.serialize(async () => {
      check()
      await this.authorized(AbortSignal.any([signal, this.lifetime.signal]))
    })
  }
  private async reloadSummary(signal: AbortSignal, loginSite?: Site) {
    this.summary = undefined
    for (let attempt = 0; ; attempt++) {
      const grant = await this.authorized(signal)
      try {
        this.summary = await this.hub.summary(grant, signal, loginSite)
        return this.summary
      } catch (error) {
        if (!(error instanceof Problem) || !['EXPIRED','AUTH'].includes(error.kind)) throw error
        this.grant = undefined
        if (attempt || error.kind === 'EXPIRED') {
          await this.signedOut(false)
          await this.restoreSelection()
          fail('EXPIRED')
        }
      }
    }
  }
  private async check(channel: Route, signal: AbortSignal) {
    this.checks.delete(channel.id)
    const { models, ms } = await discover(channel, signal, this.send)
    if (signal.aborted) fail('CANCEL')
    await this.update({ ...channel, models })
    this.checks.set(channel.id, { ms, time: Date.now() })
    return models
  }
  private preferenceOwner(member: number, group: string) {
    return createHash('sha256').update(JSON.stringify([this.state.device, member, group])).digest('hex')
  }
  private rememberModel(route: Route, model: string) {
    const previous = this.state.preferences
    if (!route.hub) return previous
    const owner = this.preferenceOwner(route.hub.user, route.hub.group)
    if (previous?.[0]?.owner === owner && previous[0].model === model) return previous
    return [{ owner, model }, ...(previous ?? []).filter(p => p.owner !== owner)].slice(0,64)
  }
  private async activate(id: string, model: string) {
    const route = this.get(id)
    if (!route.models.some(m => m.id === model)) fail('INPUT')
    try { await this.runtime.select(id, model) } catch { fail('SAVE') }
    const preferences = this.rememberModel(route, model)
    if (preferences !== this.state.preferences) await this.commit({ ...this.state, preferences })
  }
  private available(selection: Choice) {
    return this.state.routes.some(r => r.id === selection.provider && r.models.some(m => m.id === selection.model))
  }
  private async restoreSelection() {
    // A removed route must not silently transfer a conversation to a different vendor.
    const child = this.runtime.children?.read()
    if (!child) return
    const valid = (selection: Choice) => !reference.safeParse(selection.provider).success || this.available(selection)
    const removedDefault = child.route !== undefined && !valid(child.route)
    const choices = child.pool?.choices.filter(valid)
    let pool
    if (child.pool && choices && choices.length !== child.pool.choices.length) {
      pool = { enabled: child.pool.enabled && choices.length > 0, choices }
    }
    if (removedDefault || pool) await this.runtime.children?.write(removedDefault ? undefined : child.route, child.revision, pool)
  }
  private preferredGroup() {
    const member = this.state.session
    if (member && this.summary && this.state.preferences) {
      const pools = new Map(this.summary.pools.map(p => [this.preferenceOwner(member.user, p.group), p.group]))
      const last = this.state.preferences.find(pref => pools.has(pref.owner))
      if (last) return pools.get(last.owner)
    }
  }
  private view() {
    const member = this.state.session
    return {
      preferredGroup: this.preferredGroup(),
      account: member && { id: member.user, name: member.username },
      pending: !!this.challenge && this.challenge.expires > Date.now() / 1000,
      summary: this.summary, selected: this.runtime.current(), skip: this.state.skip,
      routes: this.state.routes.map(r => ({ ...publicRoute(r), checked: this.checks.get(r.id) })),
    }
  }
  /** Use one fresh, identity-checked overview. Never provision several pools to race them. */
  private async quickStart(signal: AbortSignal, site?: Site) {
    const { pools, defaultGroup, quota } = await this.reloadSummary(signal, site)
    if (quota <= 0 || !pools.length) return this.view()
    const previous = this.preferredGroup()
    const pool = pools.find(p => p.group === previous)
      ?? pools.find(p => p.group === defaultGroup)
      ?? pools.find(p => p.group === 'default')
      ?? pools.reduce((best, p) => p.ratio < best.ratio ? p : best)
    return this.connect(pool, signal, true)
  }
  private async connect(pool: Summary['pools'][number], signal: AbortSignal, automatic: boolean) {
    const prior = this.state.routes.find(r => r.hub?.group === pool.group)
    const token = await this.hub.provision(await this.authorized(signal), pool.group, this.state.device, signal)
    const channel: Route = {
      ...token, base: API, protocol: 'openai-responses', id: prior?.id ?? newId(),
      name: 'Code2Api · ' + pool.name.slice(0, 52), models: [], options: prior?.options ?? tuning.parse({}),
      overrides: prior?.overrides,
    }
    const models = await this.check(channel, signal)
    if (prior) await this.restoreSelection()
    if (signal.aborted) fail('CANCEL')
    const owner = this.preferenceOwner(token.hub.user, pool.group)
    const current = this.runtime.current()
    const previous = this.state.preferences?.find(p => p.owner === owner)
    const preferred = current.provider === channel.id ? current.model : previous?.model
    const savedModel = models.find(m => m.id === preferred)
    let selected = savedModel
    if (automatic && !selected) {
      // The member transport uses Responses. Keep catalog order for ties and legacy catalogs.
      const candidates = models.filter(m => m.tools !== false && m.streaming !== false)
      selected = candidates.find(m => m.responses && m.tools)
        ?? candidates.find(m => m.responses)
        ?? candidates.find(m => m.tools && m.responses !== false)
        ?? candidates.find(m => m.responses !== false)
        ?? candidates[0]
        ?? models.find(m => m.streaming !== false)
        ?? models[0]
    }
    if (selected) await this.activate(channel.id, selected.id)
    return { ...this.view(), focus: channel.id, resumed: !!savedModel, ready: !!selected }
  }
  dispatch(raw: unknown, signal: AbortSignal) {
    const input = command.parse(raw)
    // Count an edit when enqueued, so a send cannot overtake a pending logout or key change.
    const changes = !['status','summary','advanced','probe'].includes(input.action)
    if (changes) this.pendingChanges++
    return this.serialize(async () => {
      try {
        const joined = AbortSignal.any([signal, this.lifetime.signal])
        if (joined.aborted) fail('CANCEL')
        return await this.execute(input, joined)
      } finally {
        if (changes) this.pendingChanges--
      }
    })
  }
  private async execute(input: z.infer<typeof command>, signal: AbortSignal) {
    switch (input.action) {
      case 'status': break
      case 'skip': await this.commit({ ...this.state, skip: true }); break
      case 'login': {
        if (this.state.session) fail('CONFLICT')
        this.challenge = undefined
        const result = await this.hub.login(input.username, input.password, signal)
        if (result.flow !== undefined) this.challenge = { ...result, quickStart: input.quickStart }
        else {
          await this.remember(result.grant)
          if (input.quickStart) return this.quickStart(signal, result.site)
        }
        break
      }
      case 'verify': {
        const pending = this.challenge
        if (!pending || pending.expires <= Date.now() / 1000) {
          this.challenge = undefined
          fail('EXPIRED')
        }
        await this.remember(await this.hub.verify(pending.flow, input.code, signal))
        if (pending.quickStart) return this.quickStart(signal, pending.site)
        break
      }
      case 'quickStart': return this.quickStart(signal)
      case 'summary': await this.reloadSummary(signal); break
      case 'connect': {
        const summary = await this.reloadSummary(signal)
        const pool = summary.pools.find(p => p.group === input.group)
        if (!pool) fail('POOL')
        return this.connect(pool, signal, false)
      }
      case 'logout':
      case 'reset': {
        const previous = this.state.session
        await this.signedOut(input.action === 'reset')
        try {
          if (previous) await this.hub.logout(previous, signal)
        } catch { fail('LOGOUT') }
        finally { await this.restoreSelection() }
        break
      }
      case 'remove': {
        this.get(input.id)
        await this.commit({ ...this.state, routes: this.state.routes.filter(r => r.id !== input.id) })
        this.checks.delete(input.id)
        await this.restoreSelection()
        break
      }
      case 'advanced': return { ...this.view(), children: this.runtime.children?.read() }
      case 'child': {
        const children = this.runtime.children
        if (!children) fail('CHILD')
        const { next, pool } = input
        if (next && !this.available(next)) fail('INPUT')
        if (pool) {
          const current = children.read()
          if (!current || current.revision !== input.revision) fail('CONFLICT')
          // A native allowlist is edited in native settings. Saving the default alone never replaces it.
          if (current.pool?.choices.some(c => !reference.safeParse(c.provider).success)) fail('CHILD')
          if (pool.enabled && !pool.choices.length) fail('CHILD_POOL')
          const unique = new Set(pool.choices.map(c => JSON.stringify([c.provider, c.model])))
          if (unique.size !== pool.choices.length || pool.choices.some(c => !this.available(c))) fail('INPUT')
        }
        await children.write(next, input.revision, pool)
        return { ...this.view(), children: children.read() }
      }
      case 'connection': {
        const r = this.get(input.id)
        await this.update({ ...r, options: { ...r.options, seconds: input.seconds, retries: input.retries } })
        break
      }
      case 'inherit': {
        const r = this.get(input.id)
        if (!r.models.some(m => m.id === input.model)) fail('INPUT')
        await this.update({ ...r, overrides: r.overrides?.filter(row => row.model !== input.model) })
        break
      }
      case 'options': {
        const r = this.get(input.id)
        if (!input.model) {
          await this.update({ ...r, options: input.options })
          break
        }
        const item = r.models.find(m => m.id === input.model)
        if (!item) fail('INPUT')
        const values = modelTuning.parse(input.options)
        const context = values.context ?? item.context
        if (context !== undefined && values.maxTokens !== undefined && values.maxTokens >= context) fail('LIMIT')
        const overrides = (r.overrides ?? []).filter(row => row.model !== input.model)
        overrides.push({ model: input.model, values })
        await this.update({ ...r, overrides })
        break
      }
      case 'refresh': {
        const r = this.get(input.id)
        if (r.hub) await this.authorized(signal)
        await this.check(r, signal)
        await this.restoreSelection()
        return { ...this.view(), focus: r.id }
      }
      case 'probe':
      case 'save': {
        const { draft } = input
        const prior = draft.id ? this.get(draft.id) : undefined
        if (prior?.hub) fail('TARGET')
        const target = normalize(draft)
        const changed = prior && (prior.base !== target.base || prior.protocol !== target.protocol)
        if (changed && !draft.key) fail('KEY')
        const key = draft.key ?? prior?.key
        if (!key) fail('KEY')
        const id = !changed && prior ? prior.id : newId()
        const candidate = { ...target, id, key, name: draft.name, options: draft.options,
          overrides: changed ? undefined : prior?.overrides }
        if (input.action === 'probe') return { ...this.view(), probe: await discover(candidate, signal, this.send) }
        if (draft.model) {
          await this.update({ ...candidate, models: [{ id: draft.model }] })
          this.checks.delete(id)
        } else await this.check({ ...candidate, models: [] }, signal)
        if (prior) await this.restoreSelection()
        return { ...this.view(), focus: id }
      }
      case 'select': await this.activate(input.id, input.model); break
    }
    return this.view()
  }
}
