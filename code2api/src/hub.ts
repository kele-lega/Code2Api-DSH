import { createCipheriv, createHash, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { HUB, chatModelId, fail, label, secret, session, type Session, type Code, Problem } from './domain.ts'
import { request } from './http.ts'

const envelope = z.object({ success: z.boolean(), data: z.unknown().optional() })
const encryption = z.discriminatedUnion('enabled', [
  z.object({ enabled: z.literal(false) }),
  z.object({ enabled: z.literal(true), kid: secret, public_key: z.string() }),
])
const loginResult = z.object({
  access_token: secret, access_expires_at: z.int(),
  user: z.object({ id: z.int().positive(), username: label }),
  session: z.object({ sid: secret, expires_at: z.int() }),
})
const challenge = z.object({
  require_verification: z.literal(true), flow_token: secret, expires_at: z.int(),
  methods: z.array(z.object({ method: z.string(), available: z.boolean() })),
})
const overview = z.object({
  me: z.object({ id: z.int(), quota: z.number(), concurrent: z.number(), access: z.array(label).nullable(), group: z.string().optional() }),
  pools: z.record(z.string(), z.object({
    name: z.string().optional(), ratio: z.number(), enabled: z.boolean(), models: z.array(z.string()).nullish(),
  })),
  usage: z.object({ total: z.object({ count: z.number(), tokens: z.number(), quota: z.number() }) }),
  limited: z.boolean(), day: z.string().optional(),
  limits: z.object({ daily: z.number(), monthly: z.number(), minute: z.number() }).optional(),
})
const tokenMetadata = z.object({
  id: z.int().positive(), name: z.string(), user_id: z.int(), group: z.string(), status: z.int(),
  expired_time: z.number(), unlimited_quota: z.boolean(), remain_quota: z.number(),
})
const list = z.object({ items: z.array(tokenMetadata).nullable() })
const status = z.object({ quota_per_unit: z.number().positive(), quota_display_type: z.string(), turnstile_check: z.boolean() })
const cookieName = 'hub_new_api_refresh'
const now = () => Math.floor(Date.now() / 1000)

function decode<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data)
  if (!parsed.success) fail('FORMAT')
  return parsed.data
}

export function passwordFields(password: string, settings: z.infer<typeof encryption>) {
  if (!settings.enabled) return { password }
  const key = createPublicKey(settings.public_key)
  const bits = key.asymmetricKeyDetails?.modulusLength
  if (key.asymmetricKeyType !== 'rsa' || !bits || bits < 2048) fail('FORMAT')
  const opts = { key, oaepHash: 'sha256' }
  const plain = Buffer.from(password)
  let encrypted: string
  if (plain.length <= bits / 8 - 66) encrypted = publicEncrypt(opts, plain).toString('base64')
  else {
    const contentKey = randomBytes(32)
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', contentKey, iv)
    cipher.setAAD(Buffer.from('password-v2:' + settings.kid))
    const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
    const wrapped = publicEncrypt({ ...opts, oaepLabel: Buffer.from('password-v2') }, contentKey)
    encrypted = 'v2.' + [wrapped, iv, body].map(part => part.toString('base64')).join('.')
  }
  return { password_encrypted: encrypted, encryption_key_id: settings.kid }
}

export type Grant = { session: Session, access: string, until: number }
export type Site = z.infer<typeof status>
export type Summary = Awaited<ReturnType<Hub['summary']>>
export class Hub {
  private readonly send: typeof fetch
  constructor(send: typeof fetch = fetch) { this.send = send }

  private async call(path: string, signal: AbortSignal, opts: {
    access?: string, post?: object, session?: Session, refusal?: Code,
  } = {}) {
    const headers = new Headers({ accept: 'application/json', origin: HUB, 'user-agent': 'Code2Api-Harness/0.1' })
    if (opts.access) headers.set('authorization', 'Bearer ' + opts.access)
    if (opts.session) {
      if (!/^[a-zA-Z0-9_.~+/=-]+$/.test(opts.session.refresh)) fail('FORMAT')
      headers.set('cookie', cookieName + '=' + opts.session.refresh)
      headers.set('x-auth-session', opts.session.sid)
    }
    if (opts.post) headers.set('content-type', 'application/json')
    const result = await request(this.send, HUB + '/api/' + path, {
      headers, method: opts.post ? 'POST' : 'GET', body: JSON.stringify(opts.post),
    }, signal)
    const response = decode(envelope, result.data)
    if (!response.success) fail(opts.refusal ?? 'DENIED')
    return { data: response.data, headers: result.headers }
  }

  private grant(result: { data: unknown, headers: Headers }, expected?: Session): Grant {
    const bundle = decode(loginResult, result.data)
    const cookie = result.headers.getSetCookie().find(c => c.startsWith(cookieName + '='))
    const refresh = cookie?.split(';')[0]?.slice(cookieName.length + 1)
    const record = decode(session, {
      refresh, expires: bundle.session.expires_at, sid: bundle.session.sid,
      user: bundle.user.id, username: bundle.user.username,
    })
    if (record.expires <= now() || bundle.access_expires_at <= now()) fail('EXPIRED')
    if (expected && (record.sid !== expected.sid || record.user !== expected.user)) fail('EXPIRED')
    return { session: record, access: bundle.access_token, until: bundle.access_expires_at }
  }

  async login(username: string, password: string, signal: AbortSignal) {
    const [key, site] = await Promise.all([this.call('user/login/encryption-key', signal), this.info(signal)])
    if (site.turnstile_check) fail('VERIFY')
    const result = await this.call('user/login', signal, {
      post: { username, ...passwordFields(password, decode(encryption, key.data)) }, refusal: 'AUTH',
    })
    const pending = challenge.safeParse(result.data)
    if (pending.success) {
      if (!pending.data.methods.some(m => m.method === '2fa' && m.available)) fail('VERIFY')
      return { flow: pending.data.flow_token, expires: pending.data.expires_at, site }
    }
    return { grant: this.grant(result), site }
  }

  async verify(flow: string, code: string, signal: AbortSignal) {
    return this.grant(await this.call('user/login/verify', signal, {
      post: { flow_token: flow, method: '2fa', code }, refusal: 'AUTH',
    }))
  }

  async refresh(record: Session, signal: AbortSignal) {
    if (record.expires <= now()) fail('EXPIRED')
    try {
      return this.grant(await this.call('user/auth/refresh', signal, {
        session: record, post: {}, refusal: 'EXPIRED',
      }), record)
    } catch (error) {
      if (error instanceof Problem && ['AUTH','CONFLICT'].includes(error.kind)) fail('EXPIRED')
      throw error
    }
  }

  async logout(record: Session, signal: AbortSignal) {
    await this.call('user/auth/logout', signal, { session: record, post: {} })
  }

  private async info(signal: AbortSignal) {
    return decode(status, (await this.call('status', signal)).data)
  }

  async summary(grant: Grant, signal: AbortSignal, loginSite?: Site) {
    const [result, site] = await Promise.all([
      this.call('hub/self/overview', signal, { access: grant.access }), loginSite ?? this.info(signal),
    ])
    const data = decode(overview, result.data)
    if (data.me.id !== grant.session.user) fail('EXPIRED')
    const pools = (data.me.access ?? []).flatMap(group => {
      const pool = data.pools[group]
      if (!pool?.enabled || (pool.models && !pool.models.some(chatModelId))) return []
      return [{ group, name: pool.name || group, ratio: pool.ratio }]
    })
    return {
      pools, defaultGroup: data.me.group, quota: data.me.quota, concurrent: data.me.concurrent, usage: data.usage.total,
      limited: data.limited, day: data.day, limits: data.limits,
      unit: site.quota_per_unit, currency: site.quota_display_type,
    }
  }

  /** Look up only the signed-in member's device and pool. A lost POST response never triggers a second POST. */
  async provision(grant: Grant, group: string, device: string, signal: AbortSignal) {
    const { access, session: member } = grant
    const tag = createHash('sha256').update(group).digest('hex').slice(0, 10)
    const name = 'Harness-' + device + '-' + tag
    const find = async () => {
      const { data } = await this.call('token/search?keyword=' + encodeURIComponent(name) + '&p=1&size=50', signal, { access })
      const hits = (decode(list, data).items ?? []).filter(t => t.name === name)
      if (hits.length > 1) fail('CREATE')
      return hits[0]
    }
    let token = await find()
    if (!token) {
      try {
        const created = await this.call('token/', signal, {
          access, refusal: 'CREATE',
          post: { name, group, unlimited_quota: true, expired_time: -1, allow_user_quota_query: false },
        })
        // Current gateways return the masked token record. Older ones only acknowledge creation.
        if (created.data != null) token = decode(tokenMetadata, created.data)
      } catch (error) {
        if (!(error instanceof Problem) || !['NETWORK','TIMEOUT','SERVER'].includes(error.kind)) throw error
      }
      token ??= await find()
    }
    if (!token || token.name !== name || token.user_id !== member.user || token.group !== group || token.status !== 1
      || (token.expired_time !== -1 && token.expired_time <= now())
      || (!token.unlimited_quota && token.remain_quota <= 0)) fail('CREATE')
    const result = await this.call('token/' + token.id + '/key', signal, { access, post: {}, refusal: 'CREATE' })
    const raw = decode(z.object({ key: secret }), result.data).key
    return { key: raw.startsWith('sk-') ? raw : 'sk-' + raw, hub: { user: member.user, group, token: token.id } }
  }
}
