import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const signature = createHash('sha256').update(readFileSync('package-lock.json'))
  .update(process.platform + process.arch + process.version).digest('hex')
const stamp = 'node_modules/.code2api-ready'
const record = process.argv.includes('--record')
try {
  if (!record && readFileSync(stamp,'utf8') !== signature) process.exit(1)
  await Promise.all([import('./lib/index.js'), import('./lib/credentials.js'), import('./node_modules/@deepseek-ai/dsh/lib/bin.js')])
  if (record) writeFileSync(stamp,signature)
} catch {
  if (record) console.error('依赖检查失败，请确认使用当前系统的安装包和完整的网络连接。')
  process.exitCode=1
}
