import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { API, endpoint, fail, label, modelId, normalize, Problem, publicRoute, route, saved, secret, tuning,
  type Route, type State } from './domain.ts'
import { Hub, type Grant, type Summary } from './hub.ts'
import { discover } from './providers.ts'
import type { Store } from './vault.ts'

const reference = route.shape.id
const channelDraft = endpoint.extend({
  name: label, id: reference.optional(), key: secret.optional(), model: modelId.optional(), options: tuning,
})
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }),
  z.object({ action: z.literal('skip') }),
  z.object({ action: z.literal('login'), username: label, password: z.string().min(1).max(1024) }),
  z.object({ action: z.literal('verify'), code: secret }),
  z.object({ action: z.literal('summary') }),
  z.object({ action: z.literal('connect'), group: label }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('reset') }),
  z.object({ action: z.literal('probe'), draft: channelDraft }),
  z.object({ action: z.literal('save'), draft: channelDraft }),
  z.object({ action: z.literal('refresh'), id: reference }),
  z.object({ action: z.literal('options'), id: reference, options: tuning }),
  z.object({ action: z.literal('remove'), id: reference }),
  z.object({ action: z.literal('select'), id: reference, model: modelId }),
])

interface Runtime {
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
  private challenge: { flow: string, expires: number } | undefined
  private checks = new Map<string, { ms: number, time: number }>()
  private tail = Promise.resolve()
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
    await this.commit({ ...this.state, routes: [...this.state.routes.filter(r => r.id !== channel.id), channel] })
  }
  private get(id: string) {
    const hit = this.state.routes.find(r => r.id === id)
    if (!hit) fail('CONFLICT')
    return hit
  }
  private async signedOut(reset: boolean) {
    const routes = reset ? [] : this.state.routes.filter(r => !r.hub)
    await this.commit({ ...this.state, routes, session: undefined, skip: false })
    this.grant = this.challenge = this.summary = undefined
    for (const id of this.checks.keys()) if (!routes.some(r => r.id === id)) this.checks.delete(id)
  }
  private async remember(grant: Grant) {
    await this.commit({ ...this.state, session: grant.session, skip: false })
    this.grant = grant
    this.challenge = undefined
    return grant
  }
  private async authorized(signal: AbortSignal) {
    const record = this.state.session
    if (!record) fail('EXPIRED')
    if (this.grant && this.grant.until > Date.now() / 1000 + 45 && record.expires > Date.now() / 1000) return this.grant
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
    if (!route.hub) return
    return this.serialize(async () => {
      if (this.state.session?.user !== route.hub?.user || this.get(route.id).key !== route.key) fail('EXPIRED')
      await this.authorized(AbortSignal.any([signal, this.lifetime.signal]))
    })
  }
  private async reloadSummary(signal: AbortSignal) {
    this.summary = undefined
    for (let attempt = 0; ; attempt++) {
      const grant = await this.authorized(signal)
      try {
        this.summary = await this.hub.summary(grant, signal)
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
    await this.update({ ...channel, models })
    this.checks.set(channel.id, { ms, time: Date.now() })
  }
  private async activate(id: string, model: string) {
    const route = this.get(id)
    if (!route.models.some(m => m.id === model)) fail('INPUT')
    try { await this.runtime.select(id, model) } catch { fail('SAVE') }
  }
  private async restoreSelection() {
    const selected = this.runtime.current().provider
    if (selected.startsWith('c2a-') && !this.state.routes.some(r => r.id === selected)) {
      const first = this.state.routes[0]
      if (first) await this.activate(first.id, first.models[0]!.id)
      else await this.runtime.select('deepseek-official', 'deepseek-flash')
    }
  }
  private view() {
    const member = this.state.session
    return {
      account: member && { id: member.user, name: member.username },
      pending: !!this.challenge && this.challenge.expires > Date.now() / 1000,
      summary: this.summary, selected: this.runtime.current(), skip: this.state.skip,
      routes: this.state.routes.map(r => ({ ...publicRoute(r), checked: this.checks.get(r.id) })),
    }
  }
  dispatch(raw: unknown, signal: AbortSignal) {
    const input = command.parse(raw)
    return this.serialize(async () => {
      const joined = AbortSignal.any([signal, this.lifetime.signal])
      if (joined.aborted) fail('CANCEL')
      return this.execute(input, joined)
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
        if ('flow' in result) this.challenge = result
        else await this.remember(result)
        break
      }
      case 'verify': {
        const pending = this.challenge
        if (!pending || pending.expires <= Date.now() / 1000) {
          this.challenge = undefined
          fail('EXPIRED')
        }
        await this.remember(await this.hub.verify(pending.flow, input.code, signal))
        break
      }
      case 'summary': await this.reloadSummary(signal); break
      case 'connect': {
        const summary = await this.reloadSummary(signal)
        const pool = summary.pools.find(p => p.group === input.group)
        if (!pool) fail('POOL')
        const prior = this.state.routes.find(r => r.hub?.group === pool.group)
        const token = await this.hub.provision(await this.authorized(signal), pool.group, this.state.device, signal)
        const channel: Route = {
          ...token, base: API, protocol: 'openai-responses', id: prior?.id ?? newId(),
          name: 'Code2Api · ' + pool.name.slice(0, 52), models: [], options: prior?.options ?? tuning.parse({}),
        }
        await this.check(channel, signal)
        return { ...this.view(), focus: channel.id }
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
      case 'options': {
        const r = this.get(input.id)
        await this.update({ ...r, options: input.options })
        break
      }
      case 'refresh': {
        const r = this.get(input.id)
        if (r.hub) await this.authorized(signal)
        await this.check(r, signal)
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
        const candidate = { ...target, id, key, name: draft.name, options: draft.options }
        if (input.action === 'probe') return { ...this.view(), probe: await discover(candidate, signal, this.send) }
        if (draft.model) {
          await this.update({ ...candidate, models: [{ id: draft.model }] })
          this.checks.delete(id)
        } else await this.check({ ...candidate, models: [] }, signal)
        return { ...this.view(), focus: id }
      }
      case 'select': await this.activate(input.id, input.model); break
    }
    return this.view()
  }
}
