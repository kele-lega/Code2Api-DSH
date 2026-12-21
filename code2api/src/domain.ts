import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'

export const HUB = 'https://api.kelelega.top'
export const API = HUB + '/v1'
export const memberAgent = 'Code2Api-DSH/0.1.8'
export const errors = {
  INPUT: '请检查名称、模型和参数。地址必须使用 HTTPS，本机服务可用 HTTP。',
  KEY: '请填写此服务的 API 密钥。更换地址或协议后需重新输入。',
  AUTH: '认证失败。请核对账号、验证码或密钥，必要时重新登录。',
  EXPIRED: '登录已失效，请重新登录 Code2Api。',
  VERIFY: '需要网站验证。请在工作台核对登录方式，或使用个人密钥添加第三方渠道。',
  DENIED: '没有访问权限。请核对分组、模型授权和余额。',
  CONTENT_REFUSED: '模型服务商已拒绝本次请求。你可以继续其他任务。',
  REPEATED_REFUSAL: '模型服务商已多次拒绝相同请求，暂时停止重复提交。其他任务不受影响。',
  RATE: '请求过多。请等待现有任务结束或按服务商的限流时间稍后重试。',
  TIMEOUT: '连接超时。请检查网络或在高级设置提高超时时间。',
  NETWORK: '无法连接。请检查网络、证书和服务地址。',
  SERVER: '服务暂时不可用，请稍后重试。',
  FORMAT: '服务返回的数据不符合接口格式，请核对地址与协议。',
  EMPTY: '没有可用的对话模型。请检查模型授权，或手动指定模型。',
  POOL: '当前没有可用的分组，请在成员工作台检查授权。',
  LIMIT: '最大输出需要小于上下文窗口，请为提示词和工具结果留出空间。',
  CHILD_POOL: '启用子模型池时，请至少勾选一个可用模型。',
  CHILD: '子代理模型未保存。请重新打开高级设置，检查模型和分组是否可用。',
  GATEWAY: '当前网关尚未提供 DSH 客户端授权，请联系站长升级。未创建个人密钥。',
  CONFLICT: '其他窗口已更新设置，请刷新后重试。',
  VAULT: '无法打开安全存储。请解锁系统钥匙串或检查数据文件，凭证不会写入明文文件。',
  BLOCKED_ROUTE: '网关发现渠道会改变所选分组、模型或推理档位，已停止发送。请检查分组或联系站长。',
  ROUTE: '服务返回的模型与所选模型不一致。已停止本次请求，请核对渠道。',
  EFFORT: '服务未按所选推理档位响应。已停止本次请求，请检查渠道和档位。',
  UNVERIFIED: '服务未确认所选模型或推理档位。已暂停使用本次结果，请检查渠道。',
  INCOMPLETE: '响应已达到输出上限。请提高最大输出或恢复自动设置后重试。',
  LEVELS: '此模型未声明可用的推理档位。请刷新目录，或在高级设置中填写已确认的档位。',
  NO_ROUTE: '所选模型在该分组没有可用渠道。请稍后重试，或选择其他分组。',
  CAPABILITY: '该模型不支持工具调用或流式输出，请选择支持两项能力的模型。',
  PAUSED: '手动渠道已暂停。请在账号面板退出会员后，再明确启用手动渠道。',
  REQUEST: '模型、协议或推理档位不匹配，已阻止发送。请刷新模型列表或检查高级设置。',
  TARGET: '目标地址或模型不匹配，已阻止发送凭证。',
  CANCEL: '操作已取消。',
  SAVE: '保存设置失败，请检查本机目录的写入权限。',
  LOGOUT: '本机已退出，远程会话未确认撤销。请在工作台的登录会话中检查。',
  UNKNOWN: '操作失败，请检查设置并重试。',
}
export type Code = keyof typeof errors
export class Problem extends HarnessError {
  constructor(readonly kind: Code) { super(errors[kind], 'CODE2API_' + kind) }
}
export function fail(kind: Code): never { throw new Problem(kind) }
export function reported(error: unknown): Problem {
  if (error instanceof Problem) return error
  if (error instanceof z.ZodError) return new Problem('INPUT')
  return new Problem('UNKNOWN')
}

export const protocol = z.enum(['openai-completions', 'openai-responses', 'anthropic-messages'])
export const label = z.string().trim().min(1).max(72).regex(/^[^\p{Cc}\p{Cf}]+$/u)
export const modelId = z.string().trim().min(1).max(220).regex(/^[^\s\p{Cc}\p{Cf}?#\\]+$/u)
/** Exclude dedicated non-chat endpoints from group selection and the chat catalog. */
export function chatModelId(id: string) {
  return !/(?:^|[-_./])(embedding[s]?|image[s]?|audio|tts|whisper|video|moderation|rerank)(?:$|[-_./])/i.test(id)
}
export const secret = z.string().trim().min(1).max(8192).regex(/^[!-~]+$/)
export const effort = z.enum(['minimal','low','medium','high','xhigh','max'])
export type Effort = z.infer<typeof effort>
export const gpt = /(?:^|\/)gpt-\d/i
export function preferredTarget(id: string) {
  return id === 'gpt-6.3-astra' || id === 'codex/gpt-6.3-astra'
}
export const requiresLevel = /(?:^|\/)gpt-[56](?:[.\-/]|$)/i
export const model = z.object({
  id: modelId, context: z.int().positive().max(100_000_000).optional(),
  outputLimit: z.int().positive().max(100_000_000).optional(),
  image: z.boolean().optional(), tools: z.boolean().optional(), streaming: z.boolean().optional(),
  responses: z.boolean().optional(),
  reasoning: z.array(effort).optional(),
})
export type Model = z.infer<typeof model>
export const tuning = z.object({
  seconds: z.int().min(5).max(1800).default(180),
  retries: z.int().min(0).max(5).default(2),
  context: z.int().min(1024).max(100_000_000).optional(),
  maxTokens: z.int().positive().max(10_000_000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  image: z.boolean().optional(),
  reasoning: z.array(effort).optional(),
})
export const modelTuning = tuning.omit({ seconds: true, retries: true })
const override = z.object({ model: modelId, values: modelTuning })

export const endpoint = z.object({
  base: z.string().max(1024), protocol,
})
export function normalize(input: z.infer<typeof endpoint>) {
  const url = URL.parse(input.base.trim())
  if (!url || url.username || url.password || url.search || url.hash || /[?#\\\s]/u.test(input.base.trim())) fail('INPUT')
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) fail('INPUT')
  let base = url.href.replace(/\/+$/, '')
  if (input.protocol === 'anthropic-messages') base = base.replace(/\/v1$/, '')
  return { base, protocol: input.protocol }
}
export const route = endpoint.extend({
  id: z.string().regex(/^c2a-[a-f0-9]{24}$/), name: label, key: secret.optional(),
  models: z.array(model).min(1).max(4096), options: tuning,
  overrides: z.array(override).max(4096).optional(),
  hub: z.strictObject({ user: z.int().positive(), group: label }).optional(),
}).refine(r => r.hub ? !r.key && r.base === API && r.protocol === 'openai-responses' : !!r.key)
export type Route = z.infer<typeof route>

// Code2Api's catalog can contain only an ID and a provider family. These exact defaults mirror the
// deployment's Codex client registry. Keep service metadata separate and never extrapolate to new IDs.
const memberContexts = new Map([
  ['gpt-6.3-astra',272000], ['gpt-6.2-astra',272000], ['gpt-6-astra',272000], ['gpt-6-luna',272000],
  ['gpt-6.2-sol',500000], ['gpt-6.1-sol',272000], ['gpt-6-sol',272000], ['gpt-6.1-terra',500000],
])
export function memberDefaults(channel: Route, item: Model) {
  const context = channel.hub && memberContexts.get(item.id)
  if (!context) return
  return { context, image: true, reasoning: ['low','medium','high','xhigh','max'] as Effort[] }
}
/** Exact model settings take precedence over the channel and catalog. */
export function levelsFor(channel: Route, item: Model) {
  const values = channel.overrides?.find(row => row.model === item.id)?.values ?? channel.options
  // Manual settings may narrow a member catalog but cannot re-enable a denied tier.
  const declared = channel.hub && item.reasoning && values.reasoning
    ? item.reasoning.filter(level => values.reasoning?.includes(level))
    : values.reasoning ?? item.reasoning
  // Request options for known member model families. Every effort requires confirmation in the terminal event.
  if (declared === undefined && channel.hub) {
    const defaults = memberDefaults(channel,item)
    if (defaults) return defaults.reasoning
  }
  if (declared === undefined && channel.protocol === 'openai-responses'
    && item.id === 'codex/gpt-6.3-astra') return ['max'] as Effort[]
  return effort.options.filter(level => declared?.includes(level))
}

export const session = z.object({
  user: z.int().positive(), sid: secret, refresh: secret, expires: z.int().positive(), username: label,
})
export type Session = z.infer<typeof session>
export const saved = z.object({
  version: z.literal(1), device: z.string().regex(/^[a-f0-9]{12}$/),
  // No token, username or route ID survives logout here. The digest is local to this installation and group.
  preferences: z.array(z.object({ owner: z.string().regex(/^[a-f0-9]{64}$/), account: z.string().regex(/^[a-f0-9]{64}$/).optional(), model: modelId, reasoningEffort: effort.optional() })).max(64).optional(),
  manualPaused: z.boolean().optional(),
  session: session.optional(), routes: z.array(route).max(64), skip: z.boolean(),
}).refine(s => s.routes.every(r => !r.hub || r.hub.user === s.session?.user))
export type State = z.infer<typeof saved>
export function publicRoute(r: Route) {
  const { id, name, protocol, base, models, options } = r
  return { id, name, protocol, base, options, overrides: r.overrides, group: r.hub?.group,
    models: models.map(m => ({ ...m, selectable: levelsFor(r,m), defaults: memberDefaults(r,m) })) }
}
