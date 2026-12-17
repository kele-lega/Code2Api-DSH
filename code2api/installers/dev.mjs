/** Start a development desktop with the checkout's pinned Electron and the current Node binary. */
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
const executable = createRequire(import.meta.url)('electron')
const child = spawn(executable, [resolve(import.meta.dirname, '../desktop')], {
  stdio: 'inherit', env: { ...process.env, CODE2API_DEV_NODE: process.execPath },
})
child.once('error', () => { console.error('无法启动 Electron，请检查工作区依赖。'); process.exitCode = 1 })
child.once('exit', code => { process.exitCode = code ?? 1 })
