// This entry point is used only in installed packages. Never write inside the application directory.
import { mkdirSync } from 'node:fs'
import { dirname, delimiter, join } from 'node:path'
import { homedir } from 'node:os'

const managed = process.argv[2] === '--managed'
const work = join(homedir(), 'Code2Api Projects')
try {
  mkdirSync(work, { recursive: true, mode: 0o700 })
  process.chdir(work)
} catch {
  console.error('无法进入用户目录下的 Code2Api Projects。请检查目录权限和磁盘空间。')
  process.exit(73)
}
process.env.PATH = [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter)
if (managed) {
  // Only the enclosing native window reads the login URL. Its private input pipe owns the server lifetime.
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
  process.stdin.once('data', shutdown)
  process.stdin.once('end', shutdown)
  process.stdin.once('error', shutdown)
  process.stdin.unref?.()
} else {
  console.log('Code2Api DSH 正在启动。工作台将在默认浏览器中打开。')
  console.log('请保持此窗口开启。按 Ctrl+C 可停止本机服务。')
}
await import('./start.mjs')
