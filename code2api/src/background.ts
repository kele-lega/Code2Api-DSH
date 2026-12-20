import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { existsSync } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

const limit = 4 * 1024 * 1024
const preferences = z.object({
  transparency: z.number().int().min(0).max(100),
  fit: z.enum(['cover', 'contain']),
  position: z.enum(['center', 'top', 'bottom', 'left', 'right']),
  chats: z.boolean(),
}).strict()

// The renderer exports a single flattened WebP frame. Reject animations and
// oversized dimensions before persisting anything supplied over loopback.
function validFrame(bytes: Buffer) {
  if (bytes.length < 30 || bytes.length > limit || bytes.toString('latin1', 0, 4) !== 'RIFF'
    || bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.toString('latin1', 8, 12) !== 'WEBP') return false
  // Chromium may prepend a VP8X canvas header and the sRGB profile it used for export.
  let at = 12
  if (bytes.toString('latin1', at, at + 4) === 'VP8X') {
    if (bytes.readUInt32LE(16) !== 10 || bytes[20] !== 0x20 || bytes.readUIntLE(24, 3) >= 2560
      || bytes.readUIntLE(27, 3) >= 2560 || bytes.length < 38 || bytes.toString('latin1', 30, 34) !== 'ICCP') return false
    const profileSize = bytes.readUInt32LE(34)
    at = 38 + profileSize + (profileSize % 2)
  }
  if (at + 18 > bytes.length) return false
  const size = bytes.readUInt32LE(at + 4)
  if (at + 8 + size + (size % 2) !== bytes.length) return false
  const kind = bytes.toString('latin1', at, at + 4)
  if (kind === 'VP8 ' && bytes.readUIntBE(at + 11, 3) === 0x9d012a) {
    const width = bytes.readUInt16LE(at + 14) & 0x3fff
    const height = bytes.readUInt16LE(at + 16) & 0x3fff
    return width > 0 && height > 0 && Math.max(width, height) <= 2560
  }
  if (kind === 'VP8L' && bytes[at + 8] === 0x2f) {
    const dimensions = bytes.readUInt32LE(at + 9)
    return (dimensions & 0x3fff) < 2560 && ((dimensions >>> 14) & 0x3fff) < 2560
  }
  return false
}

/** Store only a local display copy, outside the credential vault and workspace.
 * @param ctx - Desktop Host owning the authenticated routes.
 * @param dir - Private Code2Api profile directory.
 */
export function registerBackground(ctx: Context, dir: string) {
  const web = ctx.webServer
  const origin = web.getOrigin()
  const host = new URL(origin).host
  const path = join(dir, 'background.v1')
  let present = existsSync(path)
  let writing = false
  // No background request on a default startup. Reloads see the last committed state.
  ctx.effect(() => web.tapIndex(html => present
    ? html.replace('</head>', '<meta name="code2api-background" content="1"></head>') : html))
  ctx.effect(() => web.register({
    kind: 'exact', path: '/code2api/background', auth: 'required',
    async handler(req, res) {
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      res.setHeader('cross-origin-resource-policy', 'same-origin')
      const sameOrigin = req.headers.origin === origin || (req.method === 'GET' && req.headers.origin === undefined)
      if (!sameOrigin || req.headers.host !== host || req.socket.remoteAddress !== '127.0.0.1'
        || req.headers['x-code2api'] !== '1') {
        res.writeHead(403).end()
        return
      }
      if (req.method === 'GET') {
        if (!present) { res.writeHead(204).end(); return }
        try {
          const file = await open(path, 'r')
          let content: Buffer
          try {
            const stat = await file.stat()
            if (!stat.isFile() || stat.size > limit + 256) { res.writeHead(422).end(); return }
            content = await file.readFile()
          } finally { await file.close() }
          const split = content.indexOf(10)
          if (split < 1 || split > 255 || !validFrame(content.subarray(split + 1))) { res.writeHead(422).end(); return }
          const options = preferences.parse(JSON.parse(content.toString('utf8', 0, split)))
          res.writeHead(200, { 'content-type': 'image/webp', 'x-background': JSON.stringify(options) })
          res.end(content.subarray(split + 1))
        } catch { res.writeHead(500).end() }
        return
      }
      if (req.method !== 'POST' && req.method !== 'DELETE') { res.writeHead(405).end(); return }
      if (writing) { res.writeHead(409).end(); return }
      writing = true
      try {
        if (req.method === 'DELETE') {
          await rm(path, { force: true })
          present = false
        } else {
          const header = req.headers['x-background']
          if (req.headers['content-type'] !== 'image/webp' || typeof header !== 'string' || header.length > 255) {
            res.writeHead(400).end()
            return
          }
          let options: z.infer<typeof preferences>
          try { options = preferences.parse(JSON.parse(header)) }
          catch { res.writeHead(400).end(); return }
          const chunks: Buffer[] = []
          let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > limit) { res.writeHead(413).end(); return }
            chunks.push(chunk)
          }
          const image = Buffer.concat(chunks)
          if (!validFrame(image)) { res.writeHead(422).end(); return }
          await writeFileAtomic(path, Buffer.concat([Buffer.from(JSON.stringify(options) + '\n'), image]), { mode: 0o600 })
          present = true
        }
        res.writeHead(204).end()
      } catch { res.writeHead(500).end() }
      finally { writing = false }
    },
  }))
}
