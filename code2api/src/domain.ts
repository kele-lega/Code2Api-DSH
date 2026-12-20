import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'

export const HUB = 'https://api.kelelega.top'
export const API = HUB + '/v1'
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
  CREATE: '未能确认个人密钥。请检查工作台的密钥数量和状态，再重试。',
  CONFLICT: '其他窗口已更新设置，请刷新后重试。',
  VAULT: '无法打开安全存储。请解锁系统钥匙串或检查数据文件，凭证不会写入明文文件。',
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
export const model = z.object({
  id: modelId, context: z.int().positive().max(100_000_000).optional(),
  outputLimit: z.int().positive().max(100_000_000).optional(),
  image: z.boolean().optional(), tools: z.boolean().optional(), streaming: z.boolean().optional(),
  responses: z.boolean().optional(),
  reasoning: z.array(z.enum(['minimal','low','medium','high','xhigh'])).optional(),
})
export type Model = z.infer<typeof model>
export const tuning = z.object({
  seconds: z.int().min(5).max(1800).default(180),
  retries: z.int().min(0).max(5).default(2),
  context: z.int().min(1024).max(100_000_000).optional(),
  maxTokens: z.int().positive().max(10_000_000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  image: z.boolean().optional(),
  reasoning: z.array(z.enum(['low','medium','high','xhigh','minimal'])).optional(),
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
  id: z.string().regex(/^c2a-[a-f0-9]{24}$/), name: label, key: secret,
  models: z.array(model).min(1).max(4096), options: tuning,
  overrides: z.array(override).max(4096).optional(),
  hub: z.object({ user: z.int().positive(), group: label, token: z.int().positive() }).optional(),
}).refine(r => !r.hub || (r.base === API && r.protocol === 'openai-responses'))
export type Route = z.infer<typeof route>
export const session = z.object({
  user: z.int().positive(), sid: secret, refresh: secret, expires: z.int().positive(), username: label,
})
export type Session = z.infer<typeof session>
export const saved = z.object({
  version: z.literal(1), device: z.string().regex(/^[a-f0-9]{12}$/),
  // No token, username or route ID survives logout here. The digest is local to this installation and group.
  preferences: z.array(z.object({ owner: z.string().regex(/^[a-f0-9]{64}$/), model: modelId })).max(64).optional(),
  session: session.optional(), routes: z.array(route).max(64), skip: z.boolean(),
}).refine(s => s.routes.every(r => !r.hub || r.hub.user === s.session?.user))
export type State = z.infer<typeof saved>
export function publicRoute(r: Route) {
  const { id, name, protocol, base, models, options } = r
  return { id, name, protocol, base, models, options, overrides: r.overrides, group: r.hub?.group }
}
