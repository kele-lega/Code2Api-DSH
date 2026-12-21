import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-settings'
import { z } from 'zod'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { readFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { fail, reported, Problem } from './domain.ts'
import { Providers } from './providers.ts'
import { Manager } from './manager.ts'
import { registerBackground } from './background.ts'
import { assets } from './assets.ts'
import { Vault } from './vault.ts'

export const name = 'code2api-workbench'
export const inject = ['webServer', 'agentDefaultModel', 'llm', 'configEditor', 'settings']

async function readCommand(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 32768) fail('INPUT')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { return fail('INPUT') }
}

/** Mount only on the authenticated loopback Web profile. Native launch authorization is still required. */
export async function apply(ctx: Context) {
  const web = ctx.webServer
  const origin = web.getOrigin()
  if (new URL(origin).hostname !== '127.0.0.1') fail('TARGET')
  const providers = new Providers(ctx, (channel, signal) => manager.authorize(channel, signal),
    (channel, ticket) => manager.discardTicket(channel, ticket))
  const childNamespace = 'subagent-model-selection-settings'
  const modelRoute = z.object({ provider: z.string(), model: z.string() })
  const childSettings = z.object({
    defaultModel: modelRoute.optional(),
    enabled: z.boolean().default(false),
    allowedModels: z.array(modelRoute).default([]),
  })
  const manager: Manager = new Manager(new Vault(dshHomePath('code2api')), {
    replace: channels => providers.replace(channels),
    lastCheck: id => providers.lastCheck(id),
    current: () => ctx.agentDefaultModel.currentSelection(),
    async select(provider, model, level) {
      if (!level) return ctx.agentDefaultModel.saveSelection({ provider, model })
      const info = await ctx.llm.resolveModelInfo(provider, model)
      const chosen = info.reasoning?.efforts.find(e => e.id === level)
      if (!chosen) fail('EFFORT')
      await ctx.agentDefaultModel.saveSelection({ provider, model, reasoningEffort: chosen.id })
    },
    children: {
      read() {
        const section = ctx.settings.describe().find(row => row.ns === childNamespace)
        if (!section) return undefined
        const parsed = childSettings.safeParse(section.value)
        if (!parsed.success) fail('CHILD')
        return {
          route: parsed.data.defaultModel, revision: section.revision,
          pool: { enabled: parsed.data.enabled, choices: parsed.data.allowedModels },
        }
      },
      async write(next, revision, pool) {
        try {
          await ctx.settings.mutate(childNamespace, [next
            ? { op: 'set', path: ['defaultModel'], value: { provider: next.provider, model: next.model } }
            : { op: 'unset', path: ['defaultModel'] },
            ...pool ? [
              { op: 'set' as const, path: ['allowedModels'], value: pool.choices },
              { op: 'set' as const, path: ['enabled'], value: pool.enabled },
            ] : [],
          ], revision)
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'SETTINGS_CONFLICT') fail('CONFLICT')
          fail('CHILD')
        }
      },
    },
  })
  ctx.effect(() => async () => { providers.dispose(); await manager.stop() })
  let bootError: Problem | undefined
  try { await manager.start() } catch (error) { bootError = reported(error) }
  registerBackground(ctx, dshHomePath('code2api'))
  for (const [file, mime] of Object.entries(assets)) {
    const bytes = readFileSync(new URL('../public/' + file, import.meta.url))
    ctx.effect(() => web.register({
      kind: 'exact', path: '/code2api/' + file, auth: 'required',
      handler(req, res) {
        if (req.method !== 'GET') { res.writeHead(405).end(); return }
        res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store',
          'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' })
        res.end(bytes)
      },
    }))
  }
  ctx.effect(() => web.register({
    kind: 'exact', path: '/code2api/manage', auth: 'required',
    async handler(req, res) {
      res.setHeader('cache-control', 'no-store')
      res.setHeader('content-type', 'application/json; charset=utf-8')
      if (req.method !== 'POST' || req.headers.origin !== origin || req.headers.host !== new URL(origin).host
        || req.headers['content-type'] !== 'application/json' || req.headers['x-code2api'] !== '1'
        || req.socket.remoteAddress !== '127.0.0.1') {
        res.writeHead(403).end()
        return
      }
      const controller = new AbortController()
      res.once('close', () => { if (!res.writableEnded) controller.abort() })
      try {
        if (bootError) throw bootError
        const result = await manager.dispatch(await readCommand(req), controller.signal)
        res.end(JSON.stringify({ ok: true, result }))
      } catch (error) {
        const safe = reported(error)
        res.writeHead(400).end(JSON.stringify({ ok: false, code: safe.kind, message: safe.message }))
      }
    },
  }))
  ctx.effect(() => web.tapIndex(html => html.replace(/<title>[^<]*<\/title>/, '<title>Code2Api DSH</title>')))
}
