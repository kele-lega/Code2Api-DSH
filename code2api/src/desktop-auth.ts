import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { apply as authenticate } from '@deepseek-ai/dsh-host-authentication-desktop'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { fail } from './domain.ts'

export const name = 'code2api-desktop-auth'
export const inject = ['connection', 'connection.authentication', 'webServer']

/** Issue an in-memory desktop credential exclusively on the parent's private IPC channel. */
export function apply(ctx: Context) {
  if (!process.connected || !process.send) fail('TARGET')
  const secret = randomBytes(32).toString('base64url')
  authenticate(ctx, { readSecret: () => secret })
  const origin = ctx.webServer.getOrigin()
  if (new URL(origin).hostname !== '127.0.0.1') fail('TARGET')
  let disposed = false
  ctx.effect(() => () => { disposed = true })
  const settled = ctx.get('loader')?.await()
  if (!settled) fail('TARGET')
  void settled.then(() => {
    if (!disposed && process.connected) process.send?.({ type: 'code2api-ready', origin, secret })
  }).catch(() => {
    if (process.connected) process.send?.({ type: 'code2api-failed' })
  })
}
