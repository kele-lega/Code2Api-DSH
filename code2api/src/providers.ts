import type { Context } from '@deepseek-ai/cordis'
import { resolveImageAttachmentAccess, LlmError, type AdapterRegistrationHandle } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter, type PiAiAdapterOptions, type PiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import { z } from 'zod'
import { API, memberAgent, chatModelId, effort, gpt, errors, fail, levelsFor, memberDefaults, requiresLevel, modelId, normalize, Problem, type Route, type Model } from './domain.ts'
import { boundedJson, classify, request } from './http.ts'

type Target = Pick<Route, 'base' | 'protocol' | 'key' | 'options' | 'hub'>
export const protocols = {
  'openai-completions': { path: '/chat/completions', catalog: '/models', auth: 'authorization' },
  'openai-responses': { path: '/responses', catalog: '/models', auth: 'authorization' },
  'anthropic-messages': { path: '/v1/messages', catalog: '/v1/models?limit=1000', auth: 'x-api-key' },
}

function authenticate(headers: Headers, target: Target, ticket?: string | void) {
  for (const name of ['authorization', 'x-api-key', 'api-key', 'cookie','proxy-authorization','x-goog-api-key','mj-api-secret','sec-websocket-protocol','x-auth-session','x-dsh-group']) headers.delete(name)
  if (target.hub) {
    if (target.base !== API || target.protocol !== 'openai-responses' || target.key) fail('TARGET')
    if (!ticket || !ticket.startsWith('dsh.')) fail('EXPIRED')
    headers.set('user-agent', memberAgent)
    headers.set('authorization', 'Bearer ' + ticket)
    return
  }
  if (ticket || !target.key) fail('TARGET')
  const name = protocols[target.protocol].auth
  if (name === 'x-api-key') {
    headers.set(name, target.key)
    if (!headers.has('anthropic-version')) headers.set('anthropic-version', '2023-06-01')
  } else headers.set(name, 'Bearer ' + target.key)
}

const flag = z.union([z.boolean(), z.object({ supported: z.boolean() }).transform(v => v.supported)])
  .optional().catch(undefined)
const windowSize = z.int().positive().max(100_000_000).nullish().catch(undefined)
const entry = z.object({
  id: modelId, context_length: windowSize, context_window: windowSize,
  contextWindow: windowSize, max_input_tokens: windowSize,
  max_output_tokens: windowSize, maxOutputTokens: windowSize, max_tokens: windowSize, maxTokens: windowSize,
  limit: z.object({ context: windowSize, output: windowSize }).nullish().catch(undefined),
  top_provider: z.object({ max_completion_tokens: windowSize }).nullish().catch(undefined),
  architecture: z.object({ input_modalities: z.array(z.string()).optional(), output_modalities: z.array(z.string()).optional() }).nullish().catch(undefined),
  supported_parameters: z.array(z.string()).nullish().catch(undefined),
  supported_endpoint_types: z.array(z.string()).nullish().catch(undefined),
  native_endpoints: z.array(z.string()).nullish().catch(undefined),
  modalities: z.object({ input: z.array(z.string()).optional() }).nullish().catch(undefined),
  tool_call: flag,
  reasoning_levels: z.array(z.string()).nullish().catch(undefined),
  supported_reasoning_levels: z.array(z.union([z.string(), z.object({ effort: z.string() }).transform(v => v.effort)])).nullish().catch(undefined),
  reasoning: z.boolean().nullish().catch(undefined),
  reasoning_effort: z.string().nullish().catch(undefined),
  reasoning_efforts: z.array(z.string()).nullish().catch(undefined),
  capabilities: z.object({
    tools: flag, vision: flag, streaming: flag, image_input: flag,
  }).nullish().catch(undefined),
})
const catalog = z.object({ data: z.array(z.unknown()).max(10000) })

/** An omitted field stays unknown. Identifier substrings never assert tool, image or context support. */
export function parseModels(raw: unknown, protocol?: keyof typeof protocols, member = false) {
  const result = catalog.safeParse(raw)
  if (!result.success) fail('FORMAT')
  const rows = new Map<string, Model>()
  for (const item of result.data.data) {
    const parsed = entry.safeParse(item)
    if (!parsed.success) continue
    const m = parsed.data
    const endpoints = m.supported_endpoint_types
    const native = m.native_endpoints
    const responses = ['openai-response', 'openai-responses', 'responses']
    if (endpoints?.length && !endpoints.some(p => [...responses, 'openai', 'anthropic'].includes(p))) continue
    if (m.architecture?.output_modalities && !m.architecture.output_modalities.includes('text')) continue
    if (!chatModelId(m.id)) continue
    const modalities = m.architecture?.input_modalities ?? m.modalities?.input
    const image = m.capabilities?.image_input ?? m.capabilities?.vision ?? modalities?.includes('image')
    const listed = [m.reasoning_efforts, m.reasoning_levels, m.supported_reasoning_levels]
      .find(list => list?.length) ?? (m.reasoning_effort ? [m.reasoning_effort] : [])
    const reasoningLevels = effort.options.filter(level => m.reasoning !== false && listed.includes(level))
    if (protocol === 'openai-completions' && native?.length && !native.some(p => p.endsWith('/chat/completions'))) continue
    // The Code2Api family tag "openai" on a GPT row is not a list of native endpoint paths.
    const familyOnly = member && gpt.test(m.id) && endpoints?.length === 1 && endpoints[0] === 'openai'
    const supportsResponses = endpoints?.length && !familyOnly ? endpoints.some(p => responses.includes(p)) : undefined
    const nativeResponses = native?.length ? native.some(p => /(^|\/)responses\/?$/.test(p)) : undefined
    const compatible = supportsResponses !== false && nativeResponses !== false
    if (protocol === 'openai-responses' && !compatible) continue
    rows.set(m.id, {
      id: m.id, context: m.context_length ?? m.context_window ?? m.contextWindow ?? m.max_input_tokens ?? m.limit?.context ?? undefined,
      // A provider's advertised capacity is a hint, not an instruction to request that many tokens.
      outputLimit: m.max_output_tokens ?? m.maxOutputTokens ?? m.max_tokens ?? m.maxTokens
        ?? m.limit?.output ?? m.top_provider?.max_completion_tokens ?? undefined,
      image, tools: m.capabilities?.tools ?? m.tool_call ?? m.supported_parameters?.includes('tools'),
      streaming: m.capabilities?.streaming,
      responses: compatible ? supportsResponses ?? nativeResponses : false,
      ...(reasoningLevels.length || m.reasoning === false || listed.length ? { reasoning: reasoningLevels } : {}),
    })
  }
  if (!rows.size) fail(result.data.data.length ? 'FORMAT' : 'EMPTY')
  if (rows.size > 4096) fail('FORMAT')
  return Array.from(rows.values())
}

export async function discover(target: Target, signal: AbortSignal, send: typeof fetch = fetch, ticket?: string) {
  const { base, protocol } = normalize(target)
  const headers = new Headers({ accept: 'application/json' })
  authenticate(headers, target, ticket)
  const start = performance.now()
  const result = await request(send, base + protocols[protocol].catalog, { headers }, signal,
    Math.min(60, target.options.seconds), target.options.retries)
  return { models: parseModels(result.data, protocol, !!target.hub && base === API), ms: Math.round(performance.now() - start) }
}

export function profileFor(route: Route): PiAiProviderProfile {
  const { options } = route
  const overrides = new Map(route.overrides?.map(row => [row.model, row.values]))
  const profile: PiAiProviderProfile = {
    displayName: route.name, api: route.protocol, baseURL: route.base, transport: 'sse',
    timeoutMs: options.seconds * 1000, streamIdleTimeoutMs: options.seconds * 1000,
    retryPolicy: { mode: 'normal', maxRetries: options.retries },
    defaultContextWindow: route.hub ? 262144 : 32768,
    defaultMaxTokens: 8192,
    models: route.models.map(m => {
      const params = overrides.get(m.id) ?? options
      const efforts = levelsFor(route, m)
      const defaults = memberDefaults(route,m)
      const contextWindow = params.context ?? m.context ?? defaults?.context
      const maxTokens = params.maxTokens
      if (maxTokens !== undefined && contextWindow !== undefined && maxTokens >= contextWindow) fail('LIMIT')
      return {
        id: m.id,
        ...(contextWindow === undefined ? {} : { contextWindow }),
        ...(maxTokens === undefined ? {} : { maxTokens }),
        input: (params.image ?? m.image ?? defaults?.image) ? ['text','image'] : ['text'],
        ...(efforts?.length ? { reasoningEfforts: Object.fromEntries(efforts.map(e => [e,e])) } : {}),
      }
    }),
  }
  if (route.protocol === 'openai-completions' && new URL(route.base).hostname === 'api.deepseek.com') {
    profile.compat = { thinkingFormat: 'deepseek', supportsDeveloperRole: false, supportsStore: false }
  }
  return profile
}

export type Authorize = (route: Route, signal: AbortSignal) => Promise<string | void>

type DiscardTicket = (route: Route, ticket: string) => void

/** Keep only explicit gateway markers or typed provider errors. Never forward the error body. */
async function policyFailure(res: Response, signal: AbortSignal, member: boolean) {
  const header = res.status === 403 ? res.headers.get('x-code2api-policy') : null
  if (header === 'repeated_refusal') return 'REPEATED_REFUSAL'
  if (header === 'refused') return 'CONTENT_REFUSED'
  if (res.status < 400 || !/^application\/(?:[\w.+-]+\+)?json\b/i.test(res.headers.get('content-type') ?? '')) return
  if (Number(res.headers.get('content-length')) > 65536) return
  try {
    const body = await boundedJson(res, 65536)
    if (member && res.status === 422 && isRecord(body) && isRecord(body.error)
      && body.error.code === 'dsh_route_mismatch') return 'BLOCKED_ROUTE'
    if (member && (res.status === 404 || res.status === 503) && isRecord(body)
      && isRecord(body.error) && body.error.code === 'model_not_found') return 'NO_ROUTE'
    if (body && typeof body === 'object' && 'error' in body && PiAiAdapter.isRefusalError(body.error)) return 'CONTENT_REFUSED'
  } catch (_unreadableError) {
    signal.throwIfAborted()
    // Preserve the existing status classification for a malformed or truncated error.
  }
}

/** Release the credential only to one exact endpoint after validating the SDK's final request. */
export function transport(route: Route, active: AbortSignal, authorize: Authorize, send: typeof fetch = fetch,
  reportRefusal?: (message: string) => void, discard?: DiscardTicket): typeof fetch {
  return async (input, init) => {
    const req = new Request(input, init)
    const signal = AbortSignal.any([req.signal, active])
    const url = new URL(req.url)
    if (req.method !== 'POST' || url.origin + url.pathname !== route.base + protocols[route.protocol].path
      || url.username || url.password || url.hash || (route.hub && url.search)) fail('TARGET')
    const ticket = await authorize(route, signal)
    signal.throwIfAborted()
    const headers = new Headers(req.headers)
    authenticate(headers, route, ticket)
    // Only the gateway marks a forwarded hop. Leave account selection and backup routing to the group.
    headers.delete('x-aihub-fallback')
    let body: string | undefined
    if (route.options.temperature !== undefined || route.overrides?.some(row => row.values.temperature !== undefined)) {
      const payload = JSON.parse(await req.clone().text())
      const override = route.overrides?.find(row => row.model === payload.model)
      const temperature = (override?.values ?? route.options).temperature
      if (temperature !== undefined && payload.temperature === undefined) {
        payload.temperature = temperature
        body = JSON.stringify(payload)
        headers.delete('content-length')
      }
    }
    const res = await send(body === undefined ? req : req.url, {
      method: 'POST', ...(body === undefined ? {} : { body }), headers, redirect: 'manual', signal, credentials: 'omit',
    })
    if (res.ok) return res
    if (res.status === 401 && route.hub && ticket) discard?.(route, ticket)
    const policy = await policyFailure(res, signal, !!route.hub)
    if (!res.bodyUsed) await res.body?.cancel()
    if (policy === 'NO_ROUTE' || policy === 'BLOCKED_ROUTE') {
      return Response.json({error:{message:errors[policy],type:policy}}, {status:policy === 'NO_ROUTE' ? 404 : 422})
    }
    if (policy) reportRefusal?.(errors[policy])
    const code = policy ?? (route.hub && res.status === 401 ? 'EXPIRED' : classify(res.status))
    const safe = new Headers()
    for (const field of ['retry-after', 'retry-after-ms']) {
      const value = res.headers.get(field)
      if (value && /^\d{1,10}$/.test(value)) safe.set(field, value)
    }
    return Response.json({ error: { message: errors[code], type: code } }, { status: policy ? 403 : res.status, headers: safe })
  }
}

export type RouteCheck = {
  model: string, level: string, time: number, result: 'unverified' | 'confirmed' | 'model' | 'effort'
  history?: 'all_turns' | 'current_turn' | 'removed' | 'unknown'
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'

/** Inspect SDK payloads and already-parsed events without copying the SSE stream or retaining user text. */
function checkWire(request: Parameters<NonNullable<PiAiAdapterOptions['prepareWire']>>[0], route: Route, publish: (check: RouteCheck) => void) {
  const { api, model, effort: level } = request
  const responses = api === 'openai-responses'
  if (!responses && api !== 'openai-completions') return
  const strict = responses && gpt.test(model) && (!!route.hub || /^(codex|auto|newapi-28-codex)\//i.test(model))
  const reuseHistory = responses && !!memberDefaults(route, { id: model })
  let removed = false
  let started = false
  let verified = false
  let withTools = false
  const record = (result: RouteCheck['result'], history?: RouteCheck['history']) => {
    if (strict && withTools && level) publish({ model, level, time: Date.now(), result, ...history ? { history } : {} })
  }
  return {
    finish: (failed: boolean) => strict && !verified && (started || !failed) ? errors.UNVERIFIED : undefined,
    invalidRequest: strict && !level && requiresLevel.test(model) ? errors.LEVELS : errors.REQUEST,
    payload(value: unknown) {
      if (!isRecord(value) || value.model !== model || api !== route.protocol || value.stream !== true) fail('REQUEST')
      const actual = responses && isRecord(value.reasoning) ? value.reasoning.effort : value.reasoning_effort
      if ((responses || gpt.test(model)) && level && actual !== level) fail('REQUEST')
      if (strict && !level && requiresLevel.test(model)) fail('LEVELS')
      // Match the CLI on known member models without changing unrelated providers.
      if (reuseHistory && isRecord(value.reasoning)) value.reasoning.context = 'all_turns'
      withTools = Array.isArray(value.tools) && value.tools.length > 0
      record('unverified')
      // Let Responses allocate reasoning and output together unless the caller set a budget.
      if (responses && gpt.test(model) && level && request.maxTokens === undefined
        && (route.overrides?.find(row => row.model === model)?.values ?? route.options).maxTokens === undefined) delete value.max_output_tokens
      return value
    },
    check(event: unknown) {
      if (!isRecord(event)) return
      if (event.type === 'response.created' || event.type === 'response.output_item.added'
        || event.type === 'response.output_text.delta' || event.type === 'response.output_item.done') started = true
      const reply = responses ? event.response : event
      if (!isRecord(reply)) return
      // Retain only the status. Item IDs, removal reasons and encrypted content stay out of the panel.
      if (reuseHistory && Array.isArray(reply.input_transformations) && reply.input_transformations.some(item =>
        isRecord(item) && item.type === 'reasoning' && item.action === 'removed')) removed = true
      if (typeof reply.model === 'string' && reply.model) {
        const suffix = reply.model.slice(model.length)
        const dated = !strict && reply.model.startsWith(model) && /^-\d{4}-\d{2}-\d{2}$/.test(suffix)
        if (reply.model !== model && !dated && (strict || gpt.test(model))) {
          record('model')
          return errors.ROUTE
        }
      }
      const echoed = isRecord(reply.reasoning) ? reply.reasoning.effort : reply.reasoning_effort
      if (level && typeof echoed === 'string') {
        if (echoed !== level) {
          record('effort')
          return errors.EFFORT
        }
      }
      if ((event.type === 'response.incomplete' || reply.status === 'incomplete') && isRecord(reply.incomplete_details)
        && reply.incomplete_details.reason === 'max_output_tokens') return errors.INCOMPLETE
      // The completed result must stand on its own even if creation echoed the request.
      if (strict && (event.type === 'response.completed' || event.type === 'response.done' || event.type === 'response.incomplete')) {
        if (reply.model !== model || (level && echoed !== level) || event.type === 'response.incomplete'
          || (reply.status !== undefined && reply.status !== 'completed')) return errors.UNVERIFIED
        verified = true
        const mode = isRecord(reply.reasoning) ? reply.reasoning.context : undefined
        let history: RouteCheck['history'] = mode === 'all_turns' || mode === 'current_turn' ? mode : 'unknown'
        if (removed) history = 'removed'
        record('confirmed', reuseHistory ? history : undefined)
      }
      return
    },
  }
}

/** A distinct pi-ai adapter has no fallback to shell, native profile or another route's credentials. */
export class Providers {
  private bound = new Map<string, { channel: Route, controller: AbortController, check?: RouteCheck }>()
  private profiles = PiAiAdapter.snapshotProfiles({})
  private registration?: AdapterRegistrationHandle
  private readonly adapter: PiAiAdapter
  private readonly ctx: Context
  constructor(ctx: Context, authorize: Authorize, discard?: DiscardTicket) {
    this.ctx = ctx
    this.adapter = new PiAiAdapter({
      profiles: () => this.profiles,
      auth: {
        credentials: { read: async () => undefined, list: async () => [], modify: async () => fail('TARGET'), delete: async () => fail('TARGET') },
        authContext: { env: async () => undefined, fileExists: async () => false },
      },
      // The SDK expects a key. Only transport() receives the real value.
      resolveApiKey: async () => 'sk-local-transport',
      refusalMessage: errors.CONTENT_REFUSED,
      defaultReasoning: (api, model, levels) => api === 'openai-responses' && gpt.test(model)
        ? levels.filter(level => level !== 'off').at(-1) : undefined,
      prepareWire: request => {
        const bound = this.bound.get(request.provider)
        const channel = bound?.channel
        const item = channel?.models.find(m => m.id === request.model)
        if (!bound || !channel || !item) fail('TARGET')
        if (channel.hub && (item.tools === false || item.streaming === false || item.responses === false)) {
          throw new LlmError(errors.CAPABILITY, 'INVALID_REQUEST')
        }
        // The record belongs to this registration. A replaced account cannot see a stale stream's result.
        return checkWire(request, channel, check => { bound.check = check })
      },
      resolveFetch: (id, profile, reportRefusal) => {
        const bound = this.bound.get(id)
        if (!bound || this.profiles.get(id) !== profile) throw new LlmError(errors.TARGET, 'MISSING_CREDENTIAL')
        return transport(bound.channel, bound.controller.signal, authorize, fetch, reportRefusal, discard)
      },
      resolveAttachments: () => ctx.get('attachments'),
      resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(
        attachments, path => ctx.get('fs')?.processPathFromHostPath(path), ref,
      ),
    })
  }
  lastCheck(id: string) { return this.bound.get(id)?.check }
  replace(routes: Route[]) {
    const next = new Map(PiAiAdapter.snapshotProfiles(Object.fromEntries(routes.map(r => [r.id, profileFor(r)]))))
    const bound: typeof this.bound = new Map()
    for (const route of routes) {
      const prior = this.bound.get(route.id)
      if (prior && JSON.stringify(prior.channel) === JSON.stringify(route)) {
        bound.set(route.id, prior)
        next.set(route.id, this.profiles.get(route.id)!)
        continue
      }
      // Existing streams keep their request parameters. Credential changes must revoke old transports immediately.
      const priorRoute = prior?.channel
      const sameCredential = priorRoute && priorRoute.protocol === route.protocol && priorRoute.base === route.base
        && priorRoute.key === route.key && priorRoute.hub?.user === route.hub?.user && priorRoute.hub?.group === route.hub?.group
      const controller = prior && sameCredential ? prior.controller : new AbortController()
      bound.set(route.id, { channel: route, controller })
    }
    const old = this.profiles
    this.profiles = next
    try {
      if (this.registration) this.registration.replace([...next.keys()])
      else if (next.size) this.registration = this.ctx.llm.registerAdapter([...next.keys()], this.adapter)
    } catch (error) {
      this.profiles = old
      throw error
    }
    for (const [id, item] of this.bound) {
      if (item.controller !== bound.get(id)?.controller) item.controller.abort(new Problem('CANCEL'))
    }
    this.bound = bound
  }
  dispose() {
    for (const item of this.bound.values()) item.controller.abort()
    this.bound.clear()
    this.registration?.()
  }
}
