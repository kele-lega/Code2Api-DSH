import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { API, effort, endpoint, fail, gpt, label, levelsFor, memberDefaults, modelId, modelTuning, normalize, preferredTarget, Problem, publicRoute, requiresLevel, route, saved, secret, tuning,
  type Effort, type Model, type Route, type State } from './domain.ts'
import { Hub, type Grant, type RelayTicket, type Site, type Summary } from './hub.ts'
import { discover, type RouteCheck } from './providers.ts'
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
  z.object({ action: z.literal('resumeManual') }),
  z.object({ action: z.literal('login'), username: label, password: z.string().min(1).max(1024), quickStart: z.boolean().default(true) }),
  z.object({ action: z.literal('verify'), code: secret }),
  z.object({ action: z.literal('quickStart') }),
  z.object({ action: z.literal('summary') }),
  z.object({ action: z.literal('connect'), group: label, attachOnly: z.boolean().default(false) }),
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
  z.object({ action: z.literal('select'), id: reference, model: modelId, reasoningEffort: effort.optional() }),
])

type Choice = { provider: string, model: string }
type ChildPool = { enabled: boolean, choices: Choice[] }

/** Only rank usable routes. A naming prefix is a preference, never proof of the upstream identity. */
function automaticModel(route: Route) {
  const candidates = route.models.filter(m => m.tools !== false && m.streaming !== false
    && (route.protocol !== 'openai-responses' || m.responses !== false)
    && (!route.hub || !requiresLevel.test(m.id) || levelsFor(route,m).length > 0)
    && !/^(auto|newapi-28-codex)\//i.test(m.id))
  const targets = candidates.filter(m => preferredTarget(m.id) && levelsFor(route,m).includes('max'))
  return targets.find(m => m.id === (route.hub ? 'gpt-6.3-astra' : 'codex/gpt-6.3-astra'))
    ?? targets[0]
    ?? candidates.find(m => m.id.startsWith('codex/gpt-') && m.reasoning?.length && m.tools)
    ?? candidates.find(m => m.id === 'codex/gpt-6.3-astra')
    ?? candidates.find(m => m.responses && m.tools)
    ?? candidates.find(m => m.tools)
    ?? candidates.find(m => m.responses)
    ?? candidates[0]
}
interface Runtime {
  children?: {
    read(): { route: Choice | undefined, revision: number, pool?: ChildPool } | undefined
    write(next: Choice | undefined, revision: number, pool?: ChildPool): Promise<void>
  }
  lastCheck?(id: string): RouteCheck | undefined
  replace(routes: Route[]): void
  current(): { provider: string, model: string, reasoningEffort?: string }
  select(provider: string, model: string, reasoningEffort?: Effort): Promise<void>
}

// Membership and manually configured endpoints are separate modes. Expiry never reactivates old endpoints.
function activeRoutes(state: State) {
  if (state.session) return state.routes.filter(route => route.hub?.user === state.session?.user)
  return state.manualPaused ? [] : state.routes
}

function memberModel(r: Route, m: Model) {
  return m.tools !== false && m.streaming !== false && m.responses !== false
    && (!requiresLevel.test(m.id) || levelsFor(r, m).length > 0)
}

// Retain disabled entries for account management, but keep them out of all conversation pickers.
function chatRoutes(state: State) {
  return activeRoutes(state).flatMap(r => {
    if (!r.hub) return [r]
    const models = r.models.filter(m => memberModel(r,m))
    return models.length ? [{ ...r, models }] : []
  })
}

function newId() { return 'c2a-' + randomBytes(12).toString('hex') }

export class Manager {
  private readonly store: Store
  private readonly hub: Hub
  private readonly runtime: Runtime
  private readonly send: typeof fetch
  private state!: State
  private grant: Grant | undefined
  private readonly tickets = new Map<string, RelayTicket>()
  private summary: Summary | undefined
  private challenge: { flow: string, expires: number, site: Site, quickStart: boolean } | undefined
  private catalogFailure: { id: string, problem: Problem } | undefined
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
    // Legacy local proxies predate the account/standalone choice. Do not send until the owner opts in.
    if (!this.state.session && this.state.manualPaused === undefined && this.state.routes.some(route => {
      const host = new URL(route.base).hostname.replace(/\.$/, '')
      return host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)
    })) this.state = { ...this.state, manualPaused: true }
    this.runtime.replace(chatRoutes(this.state))
    if (!this.state.session) return
    const legacy = this.legacyCatalog(this.runtime.current())
    if (legacy) {
      // Old clients recorded a family tag as a denial. Only a fresh catalog for this group can correct it.
      const timeout = AbortSignal.timeout(6000)
      try { await this.check(legacy, AbortSignal.any([timeout, this.lifetime.signal])) }
      catch (error) {
        if (!(error instanceof Problem)) throw error
        const problem = timeout.aborted && error.kind === 'CANCEL' ? new Problem('TIMEOUT') : error
        if (this.state.session) this.catalogFailure = { id: legacy.id, problem }
      }
    }
    await this.restoreSelection()
  }
  async stop() {
    this.lifetime.abort()
    await this.tail
    this.tickets.clear()
    this.challenge = this.grant = undefined
  }
  private serialize<T>(run: () => T | Promise<T>) {
    const job = this.tail.then(run)
    this.tail = job.then(() => {}, () => {})
    return job
  }
  private async commit(next: State) {
    const validated = saved.parse(next)
    const changed = next.routes !== this.state.routes
      || !!next.session !== !!this.state.session || next.manualPaused !== this.state.manualPaused
    if (changed) this.runtime.replace(chatRoutes(validated))
    try { await this.store.write(validated) }
    catch (error) {
      if (changed) this.runtime.replace(chatRoutes(this.state))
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
    await this.commit({ ...this.state, routes, manualPaused: channel.hub ? this.state.manualPaused : false })
  }
  private get(id: string) {
    const hit = activeRoutes(this.state).find(r => r.id === id)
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
      // Keep an unavailable selection for review on the next login, including a retired group or tier.
      const level = effort.optional().safeParse(selected.reasoningEffort)
      if (current?.hub && modelId.safeParse(selected.model).success && level.success) {
        preferences = this.rememberModel(current, selected.model, level.data)
      }
    }
    await this.commit({ ...this.state, routes, session: undefined, skip: false,
      manualPaused: !reset && routes.length > 0 && (!!this.state.session || this.state.manualPaused), preferences: reset ? undefined : preferences })
    this.tickets.clear()
    this.catalogFailure = undefined
    this.grant = this.challenge = this.summary = undefined
    for (const id of this.checks.keys()) if (!routes.some(r => r.id === id)) this.checks.delete(id)
  }
  private async remember(grant: Grant) {
    const signingIn = !this.state.session
    await this.commit({ ...this.state, session: grant.session, skip: false })
    this.tickets.clear()
    this.grant = grant
    this.challenge = undefined
    if (signingIn) await this.restoreSelection()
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
  private currentTicket(member: NonNullable<Route['hub']>) {
    const ticket = this.tickets.get(member.group)
    if (ticket && ticket.user === member.user && ticket.expires > Date.now() / 1000 + 30 && this.currentGrant()) return ticket.ticket
  }
  /** Called inside the edit queue. Cold requests for the same group share one ticket. */
  private async relayTicket(member: NonNullable<Route['hub']>, signal: AbortSignal) {
    const grant = await this.authorized(signal)
    if (grant.session.user !== member.user) fail('EXPIRED')
    const cached = this.currentTicket(member)
    if (cached) return cached
    let issued
    try { issued = await this.hub.ticket(grant, member.group, signal) }
    catch (error) {
      if (error instanceof Problem && error.kind === 'AUTH') {
        await this.signedOut(false)
        await this.restoreSelection()
        fail('EXPIRED')
      }
      throw error
    }
    if (signal.aborted) fail('CANCEL')
    this.tickets.set(member.group, issued)
    return issued.ticket
  }
  /** A delayed 401 must not invalidate a newer grant. Never replay an inference request. */
  discardTicket(route: Route, ticket: string) {
    const member = route.hub
    if (member && this.tickets.get(member.group)?.ticket === ticket) this.tickets.delete(member.group)
  }
  async authorize(route: Route, signal: AbortSignal) {
    const member = route.hub
    if (!member) {
      const checkManual = () => {
        if (signal.aborted || this.lifetime.signal.aborted) fail('CANCEL')
        if (this.state.session || this.state.manualPaused) fail('PAUSED')
        const current = this.get(route.id)
        if (current.hub || current.key !== route.key || current.base !== route.base || current.protocol !== route.protocol) fail('TARGET')
      }
      return this.pendingChanges ? this.serialize(checkManual) : checkManual()
    }
    const check = () => {
      if (signal.aborted || this.lifetime.signal.aborted) fail('CANCEL')
      const current = this.state.routes.find(r => r.id === route.id)
      if (this.state.session?.user !== member.user || route.key || !current || current.base !== route.base
        || current.protocol !== route.protocol || current.hub?.user !== member.user || current.hub.group !== member.group
        || 'token' in member) fail('EXPIRED')
    }
    // A slow usage read must not hold up chats. Keep refreshes and queued edits ordered.
    if (!this.pendingChanges) {
      check()
      const cached = this.currentTicket(member)
      if (cached) return cached
    }
    return this.serialize(async () => {
      check()
      return this.relayTicket(member, AbortSignal.any([signal, this.lifetime.signal]))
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
    const ticket = channel.hub ? await this.relayTicket(channel.hub, signal) : undefined
    const { models, ms } = await discover(channel, signal, this.send, ticket).catch(error => {
      if (ticket && error instanceof Problem && error.kind === 'AUTH') {
        this.discardTicket(channel, ticket)
        fail('EXPIRED')
      }
      throw error
    })
    if (signal.aborted) fail('CANCEL')
    await this.update({ ...channel, models })
    if (this.catalogFailure?.id === channel.id) this.catalogFailure = undefined
    this.checks.set(channel.id, { ms, time: Date.now() })
    return models
  }
  private preferenceOwner(member: number, group: string) {
    return createHash('sha256').update(JSON.stringify([this.state.device, member, group])).digest('hex')
  }
  private accountScope(member: number) {
    return createHash('sha256').update(JSON.stringify([this.state.device, member])).digest('hex')
  }
  private rememberModel(route: Route, model: string, reasoningEffort?: Effort) {
    const previous = this.state.preferences
    if (!route.hub) return previous
    const owner = this.preferenceOwner(route.hub.user, route.hub.group)
    const account = this.accountScope(route.hub.user)
    if (previous?.[0]?.owner === owner && previous[0].account === account && previous[0].model === model
      && previous[0].reasoningEffort === reasoningEffort) return previous
    return [{ owner, account, model, ...reasoningEffort ? { reasoningEffort } : {} }, ...(previous ?? []).filter(p => p.owner !== owner)].slice(0,64)
  }
  private async activate(id: string, model: string, requested?: Effort) {
    const route = this.get(id)
    const item = route.models.find(m => m.id === model)
    if (!item || (route.protocol === 'openai-responses' && item.responses === false)) fail('INPUT')
    if (route.hub && (item.tools === false || item.streaming === false)) fail('CAPABILITY')
    const levels = levelsFor(route, item)
    if (route.hub && requiresLevel.test(model) && !levels.length) fail('LEVELS')
    if (requested && !levels.includes(requested)) fail('EFFORT')
    const useHighest = route.protocol === 'openai-responses' && gpt.test(model)
    const level = requested ?? (useHighest ? levels.at(-1) : undefined)
    try { await this.runtime.select(id, model, level) } catch { fail('SAVE') }
    const preferences = this.rememberModel(route, model, level)
    if (preferences !== this.state.preferences) await this.commit({ ...this.state, preferences })
  }
  private available(selection: Choice & { reasoningEffort?: string }) {
    return activeRoutes(this.state).some(r => r.id === selection.provider && r.models.some(m => m.id === selection.model
      && (!r.hub || (memberModel(r,m)
        && (!selection.reasoningEffort || levelsFor(r,m).some(level => level === selection.reasoningEffort))))))
  }
  private legacyCatalog(selection: Choice) {
    return activeRoutes(this.state).find(r => r.id === selection.provider && r.hub && r.models.some(m =>
      m.id === selection.model && m.responses === false && memberDefaults(r,m)))
  }
  private async restoreSelection() {
    // A removed route must not silently transfer a conversation to a different vendor.
    const child = this.runtime.children?.read()
    if (!child) return
    const valid = (selection: Choice) => !reference.safeParse(selection.provider).success || this.available(selection) || !!this.legacyCatalog(selection)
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
      // Older records only identify the member within a still-accessible group.
      const account = this.accountScope(member.user)
      const last = this.state.preferences.find(pref => pref.account === account || pools.has(pref.owner))
      if (last) return pools.get(last.owner) ?? null
    }
  }
  private view() {
    const member = this.state.session
    const current = this.runtime.current()
    const available = this.available(current)
    const missing = !available && member && activeRoutes(this.state).find(r => r.id === current.provider)
    const failure = this.catalogFailure?.id === current.provider ? this.catalogFailure.problem : undefined
    return {
      manualPaused: !member && !!this.state.manualPaused,
      preferredGroup: this.preferredGroup(),
      account: member && { id: member.user, name: member.username },
      pending: !!this.challenge && this.challenge.expires > Date.now() / 1000,
      summary: this.summary, selected: available ? current : {}, skip: this.state.skip,
      unavailable: missing ? { id: missing.id, model: current.model, reasoningEffort: current.reasoningEffort,
        code: failure?.kind, message: failure?.message } : undefined,
      routes: activeRoutes(this.state).map(r => ({ ...publicRoute(r), checked: this.checks.get(r.id), lastCheck: this.runtime.lastCheck?.(r.id) })),
    }
  }
  /** Use one fresh, identity-checked overview. Connect only the selected group. */
  private async quickStart(signal: AbortSignal, site?: Site) {
    const { pools, defaultGroup, quota } = await this.reloadSummary(signal, site)
    if (quota <= 0 || !pools.length) return this.view()
    const previous = this.preferredGroup()
    if (previous === null) return this.view()
    const savedPool = pools.find(p => p.group === previous)
    const baseline = pools.find(p => p.group === defaultGroup)
      ?? pools.find(p => p.group === 'default')
      ?? pools.reduce((best, p) => p.ratio < best.ratio ? p : best)
    // Only use an explicitly advertised alternative at or below the baseline multiplier.
    const match = pools.filter(p => p.target && p.ratio <= baseline.ratio)
      .sort((a,b) => a.ratio - b.ratio)[0]
    const pool = savedPool ?? (baseline.target ? baseline : match ?? baseline)
    if (!savedPool && pool.target === false) return this.view()
    return this.connect(pool, signal, 'automatic')
  }
  private async connect(pool: Summary['pools'][number], signal: AbortSignal, mode: 'automatic' | 'manual' | 'attach') {
    const automatic = mode === 'automatic'
    const prior = this.state.routes.find(r => r.hub?.group === pool.group)
    if (mode === 'attach' && prior) return this.view()
    const hub = { user: (await this.authorized(signal)).session.user, group: pool.group }
    const channel: Route = {
      hub, base: API, protocol: 'openai-responses', id: prior?.id ?? newId(),
      name: 'Code2Api · ' + pool.name.slice(0, 52), models: [], options: prior?.options ?? tuning.parse({}),
      overrides: prior?.overrides,
    }
    const models = await this.check(channel, signal)
    if (prior) await this.restoreSelection()
    if (signal.aborted) fail('CANCEL')
    if (mode === 'attach') return this.view()
    const owner = this.preferenceOwner(hub.user, pool.group)
    const current = this.runtime.current()
    const previous = this.state.preferences?.find(p => p.owner === owner)
    const preferred = current.provider === channel.id ? current.model : previous?.model
    const savedLevel = current.provider === channel.id ? effort.safeParse(current.reasoningEffort).data : previous?.reasoningEffort
    const connected = this.get(channel.id)
    const savedModel = models.find(m => m.id === preferred && memberModel(connected,m)
      && (!savedLevel || levelsFor(connected, m).includes(savedLevel)))
    // A missing saved model or effort requires a new selection in the account dialog.
    const suggested = automaticModel(connected)
    const alias = savedModel && /^(auto|newapi-28-codex)\//i.test(savedModel.id)
    const reviewAlias = automatic && alias
    const reviewTier = automatic && !preferred && (!suggested || !preferredTarget(suggested.id)
      || !levelsFor(connected, suggested).includes('max'))
    let selected = savedModel
    if (reviewAlias) selected = undefined
    if (automatic && !preferred && !reviewTier) selected = suggested
    if (selected) await this.activate(channel.id, selected.id, savedLevel)
    const review = automatic && !selected
    return { ...this.view(), focus: channel.id, suggested: suggested?.id, review, resumed: !!savedModel && !!selected, ready: !!selected }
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
      case 'resumeManual': {
        if (this.state.session || !this.state.manualPaused) fail('CONFLICT')
        await this.commit({ ...this.state, manualPaused: false })
        break
      }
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
        return this.connect(pool, signal, input.attachOnly ? 'attach' : 'manual')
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
        const channel = this.get(input.id)
        if (channel.hub) this.tickets.delete(channel.hub.group)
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
        if (r.hub) this.tickets.delete(r.hub.group)
        await this.check(r, signal)
        await this.restoreSelection()
        return { ...this.view(), focus: r.id }
      }
      case 'probe':
      case 'save': {
        if (this.state.session || this.state.manualPaused) fail('PAUSED')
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
        return { ...this.view(), focus: id, suggested: automaticModel(this.get(id))?.id }
      }
      case 'select': await this.activate(input.id, input.model, input.reasoningEffort); break
    }
    return this.view()
  }
}
