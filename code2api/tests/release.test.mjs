import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assets } from '../src/assets.ts'
import { pack } from '../pack.mjs'
import { desktopRuntime } from '../installers/electron.mjs'
import { assemble, targets } from '../release.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'c2a-package-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('one pinned Node archive for every operating system and processor', () => {
  const list = targets()
  assert.deepEqual(list.map(item => item.id).sort(), [
    'darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win-arm64', 'win-x64',
  ])
  for (const item of list) {
    const electron = desktopRuntime(item)
    assert.equal(new URL(electron.url).origin,'https://github.com')
    assert.match(electron.digest,/^[a-f0-9]{64}$/)
    assert.match(item.digest, /^[a-f0-9]{64}$/)
    assert.ok(item.url.endsWith('/' + item.filename))
    assert.equal(new URL(item.url).origin, 'https://nodejs.org')
  }
})

test('desktop theme URLs resolve to packaged local assets with their font license', t => {
  const stage = fixture(t)
  pack(stage)
  const publicDir = join(stage, 'public')
  const css = readFileSync(join(publicDir, 'ink.css'), 'utf8')
  const urls = Array.from(css.matchAll(/url\(([^)]+)\)/g), match => match[1])
  const files = Object.keys(assets).filter(file => !file.endsWith('.css'))
  assert.deepEqual(urls.sort(), files.map(file => '/code2api/' + file).sort())
  for (const file of [...Object.keys(assets), 'Lora-OFL.txt']) {
    assert.deepEqual(readFileSync(join(publicDir, file)), readFileSync(new URL('../public/' + file, import.meta.url)))
  }
})

test('packages contain the intended launchers, patched modules and attribution without local state', t => {
  const dir = fixture(t)
  const stage = join(dir, 'app')
  pack(stage)
  const files = readdirSync(stage, { recursive: true })
  assert.deepEqual(files.filter(f => /^start\.(cmd|command|sh)$/.test(f)), [])
  for (const file of ['LICENSE', 'KEYRING-LICENSE.txt', 'THIRD_PARTY_NOTICES.md', 'lib/local.js', 'lib/adapter.js',
    'lib/session-controller.js','lib/desktop-auth-provider.js','lib/safety.js','ui/lib/client.js','desktop.mjs','UserGuide.zh.md']) {
    assert.ok(existsSync(join(stage, file)), file)
  }
  assert.match(readFileSync(join(stage, 'lib/providers.js'), 'utf8'), /\.\/adapter\.js/)
  assert.match(readFileSync(join(stage, 'lib/adapter.js'), 'utf8'), /CONTENT_REFUSED/)
  assert.match(readFileSync(join(stage, 'lib/adapter.js'), 'utf8'), /prepareWire/)
  assert.match(readFileSync(join(stage, 'lib/providers.js'), 'utf8'), /UNVERIFIED/)
  assert.match(readFileSync(join(stage, 'ui/lib/client.js'), 'utf8'), /data-c2a-effort/)
  assert.match(readFileSync(join(stage, 'lib/safety.js'), 'utf8'), /shell-quote\/parse\.js/)
  const manifest=JSON.parse(readFileSync(join(stage,'package.json'),'utf8'))
  const lock=JSON.parse(readFileSync(join(stage,'package-lock.json'),'utf8'))
  assert.equal(manifest.dependencies['shell-quote'],lock.packages['node_modules/shell-quote'].version)
  assert.match(readFileSync(join(stage, 'lib/credentials.js'), 'utf8'), /\.\/local\.js/)
  const patch = readFileSync(join(stage, 'web.patch.yml'), 'utf8')
  assert.match(patch, /openBrowser: false/)
  assert.match(patch, /id: code2api-safety\s+name: \.\/lib\/safety\.js/)
  const connection = patch.split(/^- id: /m).find(row => row.startsWith('connection\n'))
  assert.match(connection, /recovery:\s*followBrowserNetwork: false/)
  assert.match(connection, /trustedHosts: !!js ctx\.webStartup\.trustedHosts/)
  assert.ok(files.every(f => !/node_modules|native\.v1|channels\.v1|\.env|\.credentials|tests|\.log$/.test(f)))
})

test('a damaged runtime cannot create a partial release or overwrite an existing directory', async t => {
  const dir = fixture(t)
  const out = join(dir, 'artifacts')
  const name = targets()[0].filename
  writeFileSync(join(dir, name), 'corrupt archive')
  await assert.rejects(assemble({ out, cache: dir, preview: true }), /Invalid Node digest/)
  assert.deepEqual(readdirSync(dir), [name])
  await assert.rejects(assemble({ out: dir, cache: dir, preview: true }), /unused release directory/)
  assert.deepEqual(readdirSync(dir), [name])
})
