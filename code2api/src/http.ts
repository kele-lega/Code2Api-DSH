import { setTimeout as sleep } from 'node:timers/promises'
import { fail, Problem, type Code } from './domain.ts'

export function classify(status: number): Code {
  if (status === 401) return 'AUTH'
  if (status === 403 || status === 402) return 'DENIED'
  if (status === 429) return 'RATE'
  if (status === 408 || status === 504) return 'TIMEOUT'
  if (status >= 500) return 'SERVER'
  if (status >= 300 && status < 400) return 'TARGET'
  return 'FORMAT'
}

export async function boundedJson(res: Response, limit = 8 * 1024 * 1024): Promise<unknown> {
  if (!res.body) return fail('FORMAT')
  const blocks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of res.body) {
    bytes += chunk.length
    if (bytes > limit) fail('FORMAT')
    blocks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(blocks).toString('utf8')) }
  catch { return fail('FORMAT') }
}

export function retryDelay(header: string | null, attempt: number) {
  if (header) {
    const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now()
    if (Number.isFinite(ms)) return Math.max(0, ms)
  }
  return 300 * (2 ** attempt) + Math.random() * 150
}

/** Only idempotent metadata reads can be retried. The deadline includes backoff and body consumption. */
export async function request(send: typeof fetch, url: string, init: RequestInit, signal: AbortSignal,
  seconds = 20, retries = 2) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)])
  const limit = init.method && init.method !== 'GET' ? 0 : retries
  for (let attempt = 0; ; attempt++) {
    let delay = retryDelay(null, attempt)
    try {
      const res = await send(url, { ...init, redirect: 'manual', signal: deadline, cache: 'no-store' })
      if (res.ok) return { data: await boundedJson(res), headers: res.headers }
      await res.body?.cancel()
      delay = retryDelay(res.headers.get('retry-after'), attempt)
      if (res.status === 409) fail('CONFLICT')
      fail(classify(res.status))
    } catch (error) {
      if (signal.aborted) fail('CANCEL')
      if (deadline.aborted) fail('TIMEOUT')
      const failure = error instanceof Problem ? error : new Problem('NETWORK')
      if (attempt >= limit || delay > 4000 || !['NETWORK','SERVER','TIMEOUT','RATE'].includes(failure.kind)) throw failure
      try { await sleep(delay, undefined, { signal: deadline }) }
      catch { fail(signal.aborted ? 'CANCEL' : 'TIMEOUT') }
    }
  }
}
