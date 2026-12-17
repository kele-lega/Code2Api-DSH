// The desktop launcher exclusively owns this Host. Never write inside the application directory.
import { mkdirSync } from 'node:fs'
import { dirname, delimiter, join } from 'node:path'
import { homedir } from 'node:os'

if (process.argv[2] !== '--managed' || !process.connected) {
  console.error('请从应用菜单打开 Code2Api DSH。')
  process.exit(72)
}
const work = join(process.env.CODE2API_HOME || homedir(), 'Code2Api Projects')
try {
  mkdirSync(work, { recursive: true, mode: 0o700 })
  process.chdir(work)
} catch {
  console.error('无法进入用户目录下的 Code2Api Projects。请检查目录权限和磁盘空间。')
  process.exit(73)
}
process.env.PATH = [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter)
// The private input pipe owns the server lifetime, including abrupt parent termination.
process.argv.splice(2, 1)
process.argv.push('--no-open')
let stopping = false
const shutdown = () => {
  if (stopping) return
  stopping = true
  process.stdin.pause()
  if (!process.emit('SIGTERM', 'SIGTERM')) process.exit(0)
  setTimeout(() => process.exit(0), 5000).unref()
}
process.once('disconnect', shutdown)
process.channel?.unref()
process.stdin.once('data', shutdown)
process.stdin.once('end', shutdown)
process.stdin.once('error', shutdown)
process.stdin.unref?.()
await import('./start.mjs')
