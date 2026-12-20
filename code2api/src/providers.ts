import type { Context } from '@deepseek-ai/cordis'
import { resolveImageAttachmentAccess, LlmError, type AdapterRegistrationHandle } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter, type PiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import { z } from 'zod'
import { chatModelId, errors, fail, modelId, normalize, Problem, type Route, type Model } from './domain.ts'
import { boundedJson, classify, request } from './http.ts'

type Target = Pick<Route, 'base' | 'protocol' | 'key' | 'options'>
export const protocols = {
  'openai-completions': { path: '/chat/completions', catalog: '/models', auth: 'authorization' },
  'openai-responses': { path: '/responses', catalog: '/models', auth: 'authorization' },
  'anthropic-messages': { path: '/v1/messages', catalog: '/v1/models?limit=1000', auth: 'x-api-key' },
}

function authenticate(headers: Headers, target: Target) {
  for (const name of ['authorization', 'x-api-key', 'api-key', 'cookie','proxy-authorization']) headers.delete(name)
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
  capabilities: z.object({
    tools: flag, vision: flag, streaming: flag, image_input: flag,
  }).nullish().catch(undefined),
})
const catalog = z.object({ data: z.array(z.unknown()).max(10000) })

/** An omitted field stays unknown. Identifier substrings never assert tool, image or context support. */
export function parseModels(raw: unknown) {
  const result = catalog.safeParse(raw)
  if (!result.success) fail('FORMAT')
  const rows = new Map<string, Model>()
  for (const item of result.data.data) {
    const parsed = entry.safeParse(item)
    if (!parsed.success) continue
    const m = parsed.data
    const endpoints = m.supported_endpoint_types
    if (endpoints?.length && !endpoints.some(p => ['openai','openai-response','anthropic'].includes(p))) continue
    if (m.architecture?.output_modalities && !m.architecture.output_modalities.includes('text')) continue
    if (!chatModelId(m.id)) continue
    const image = m.capabilities?.image_input ?? m.capabilities?.vision ?? m.architecture?.input_modalities?.includes('image')
    rows.set(m.id, {
      id: m.id, context: m.context_length ?? m.context_window ?? m.contextWindow ?? m.max_input_tokens ?? m.limit?.context ?? undefined,
      // A provider's advertised capacity is a hint, not an instruction to request that many tokens.
      outputLimit: m.max_output_tokens ?? m.maxOutputTokens ?? m.max_tokens ?? m.maxTokens
        ?? m.limit?.output ?? m.top_provider?.max_completion_tokens ?? undefined,
      image, tools: m.capabilities?.tools ?? m.supported_parameters?.includes('tools'),
      streaming: m.capabilities?.streaming,
      responses: endpoints?.length ? endpoints.includes('openai-response') : undefined,
    })
  }
  if (!rows.size) fail(result.data.data.length ? 'FORMAT' : 'EMPTY')
  if (rows.size > 4096) fail('FORMAT')
  return Array.from(rows.values())
}

export async function discover(target: Target, signal: AbortSignal, send: typeof fetch = fetch) {
  const { base, protocol } = normalize(target)
  const headers = new Headers({ accept: 'application/json' })
  authenticate(headers, target)
  const start = performance.now()
  const result = await request(send, base + protocols[protocol].catalog, { headers }, signal,
    Math.min(60, target.options.seconds), target.options.retries)
  return { models: parseModels(result.data), ms: Math.round(performance.now() - start) }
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
      const efforts = params.reasoning ?? m.reasoning
      const contextWindow = params.context ?? m.context
      if (params.maxTokens !== undefined && contextWindow !== undefined && params.maxTokens >= contextWindow) fail('LIMIT')
      return {
        id: m.id,
        ...(contextWindow === undefined ? {} : { contextWindow }),
        ...(params.maxTokens === undefined ? {} : { maxTokens: params.maxTokens }),
        input: (params.image ?? m.image) ? ['text','image'] : ['text'],
        ...(efforts?.length ? { reasoningEfforts: Object.fromEntries(efforts.map(e => [e,e])) } : {}),
      }
    }),
  }
  if (route.protocol === 'openai-completions' && new URL(route.base).hostname === 'api.deepseek.com') {
    profile.compat = { thinkingFormat: 'deepseek', supportsDeveloperRole: false, supportsStore: false }
  }
  return profile
}

export type Authorize = (route: Route, signal: AbortSignal) => Promise<void>

/** Keep only explicit gateway markers or typed provider errors. Never forward the error body. */
async function policyFailure(res: Response, signal: AbortSignal) {
  const header = res.status === 403 ? res.headers.get('x-code2api-policy') : null
  if (header === 'repeated_refusal') return 'REPEATED_REFUSAL'
  if (header === 'refused') return 'CONTENT_REFUSED'
  if (res.status < 400 || !/^application\/(?:[\w.+-]+\+)?json\b/i.test(res.headers.get('content-type') ?? '')) return
  if (Number(res.headers.get('content-length')) > 65536) return
  try {
    const body = await boundedJson(res, 65536)
    if (body && typeof body === 'object' && 'error' in body && PiAiAdapter.isRefusalError(body.error)) return 'CONTENT_REFUSED'
  } catch (_unreadableError) {
    signal.throwIfAborted()
    // Preserve the existing status classification for a malformed or truncated error.
  }
}

/** Release the credential only to one exact endpoint after validating the SDK's final request. */
export function transport(route: Route, active: AbortSignal, authorize: Authorize, send: typeof fetch = fetch,
  reportRefusal?: (message: string) => void): typeof fetch {
  return async (input, init) => {
    const req = new Request(input, init)
    const signal = AbortSignal.any([req.signal, active])
    const url = new URL(req.url)
    if (req.method !== 'POST' || url.origin + url.pathname !== route.base + protocols[route.protocol].path
      || url.username || url.password || url.hash) fail('TARGET')
    await authorize(route, signal)
    signal.throwIfAborted()
    const headers = new Headers(req.headers)
    authenticate(headers, route)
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
    const policy = await policyFailure(res, signal)
    if (!res.bodyUsed) await res.body?.cancel()
    if (policy) reportRefusal?.(errors[policy])
    const code = policy ?? classify(res.status)
    const safe = new Headers()
    for (const field of ['retry-after', 'retry-after-ms']) {
      const value = res.headers.get(field)
      if (value && /^\d{1,10}$/.test(value)) safe.set(field, value)
    }
    return Response.json({ error: { message: errors[code], type: code } }, { status: policy ? 403 : res.status, headers: safe })
  }
}

/** A distinct pi-ai adapter has no fallback to shell, native profile or another route's credentials. */
export class Providers {
  private bound = new Map<string, { channel: Route, controller: AbortController }>()
  private profiles = PiAiAdapter.snapshotProfiles({})
  private registration?: AdapterRegistrationHandle
  private readonly adapter: PiAiAdapter
  private readonly ctx: Context
  constructor(ctx: Context, authorize: Authorize) {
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
      resolveFetch: (id, profile, reportRefusal) => {
        const bound = this.bound.get(id)
        if (!bound || this.profiles.get(id) !== profile) throw new LlmError(errors.TARGET, 'MISSING_CREDENTIAL')
        return transport(bound.channel, bound.controller.signal, authorize, fetch, reportRefusal)
      },
      resolveAttachments: () => ctx.get('attachments'),
      resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(
        attachments, path => ctx.get('fs')?.processPathFromHostPath(path), ref,
      ),
    })
  }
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
        && priorRoute.key === route.key && priorRoute.hub?.user === route.hub?.user && priorRoute.hub?.token === route.hub?.token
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
