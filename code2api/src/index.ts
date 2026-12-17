import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { readFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { fail, reported, Problem } from './domain.ts'
import { Providers } from './providers.ts'
import { Manager } from './manager.ts'
import { Vault } from './vault.ts'

export const name = 'code2api-workbench'
export const inject = ['webServer', 'agentDefaultModel', 'llm', 'configEditor']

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
  const providers = new Providers(ctx, (channel, signal) => manager.authorize(channel, signal))
  const manager: Manager = new Manager(new Vault(dshHomePath('code2api')), {
    replace: channels => providers.replace(channels),
    current: () => ctx.agentDefaultModel.currentSelection(),
    select: (provider, model) => ctx.agentDefaultModel.saveSelection({ provider, model }),
  })
  ctx.effect(() => async () => { providers.dispose(); await manager.stop() })
  let bootError: Problem | undefined
  try { await manager.start() } catch (error) { bootError = reported(error) }
  for (const [file, mime] of [['panel.js', 'text/javascript'], ['panel.css', 'text/css']] as const) {
    const bytes = readFileSync(new URL('../public/' + file, import.meta.url))
    ctx.effect(() => web.register({
      kind: 'exact', path: '/code2api/' + file, auth: 'required',
      handler(req, res) {
        if (req.method !== 'GET') { res.writeHead(405).end(); return }
        res.writeHead(200, { 'content-type': mime + '; charset=utf-8', 'cache-control': 'no-store',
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
  ctx.effect(() => web.tapIndex(html => html.replace('</body>', '<script type="module" src="/code2api/panel.js"></script></body>')))
}
