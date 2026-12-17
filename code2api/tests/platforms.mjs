/** Resolve a clean install for each target. This checks dependency selection, not OS execution. */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const source = resolve(import.meta.dirname, '../runtime')
const cwd = mkdtempSync(join(tmpdir(), 'c2a-platforms-'))
try {
  for (const file of ['package.json', 'package-lock.json']) copyFileSync(join(source, file), join(cwd, file))
  for (const os of ['win32', 'darwin', 'linux']) {
    const script = readFileSync(join(source, os === 'win32' ? 'start.cmd' : 'start.sh'), 'utf8')
    for (const cpu of ['x64', 'arm64']) {
      const suffix = { win32: '-msvc', linux: '-gnu', darwin: '' }[os]
      const binding = '@napi-rs/keyring-' + os + '-' + cpu + suffix
      assert.ok(script.includes((os === 'win32' ? 'win' : os) + '-' + cpu))
      const args = ['ci', '--os=' + os, '--cpu=' + cpu, '--libc=glibc', '--dry-run', '--ignore-scripts', '--no-audit', '--no-fund']
      const output = execFileSync('npm', args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' })
      assert.ok(output.includes('add ' + binding + ' '), 'Missing ' + binding)
      assert.ok(output.includes('add @deepseek-ai/dsh '), 'Missing CLI')
      console.log(os, cpu, 'dependency resolution passed')
    }
  }
} finally {
  rmSync(cwd, { force: true, recursive: true })
}
