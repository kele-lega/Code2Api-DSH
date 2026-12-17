import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pack } from '../pack.mjs'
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
    assert.match(item.digest, /^[a-f0-9]{64}$/)
    assert.ok(item.url.endsWith('/' + item.filename))
    assert.equal(new URL(item.url).origin, 'https://nodejs.org')
  }
})

test('packages contain the intended launchers, patched modules and attribution without local state', t => {
  const dir = fixture(t)
  for (const [os, launchers] of Object.entries({
    installed: [], linux: ['start.sh'], win: ['start.cmd'], darwin: ['start.command', 'start.sh'],
    universal: ['start.cmd','start.command','start.sh'],
  })) {
    const stage = join(dir, os)
    pack(stage, os)
    const files = readdirSync(stage, { recursive: true })
    assert.deepEqual(files.filter(f => /^start\.(cmd|command|sh)$/.test(f)).sort(), launchers)
    for (const file of ['LICENSE', 'KEYRING-LICENSE.txt', 'THIRD_PARTY_NOTICES.md', 'lib/local.js', 'lib/adapter.js', 'UserGuide.zh.md']) {
      assert.ok(existsSync(join(stage, file)), file)
    }
    assert.match(readFileSync(join(stage, 'lib/providers.js'), 'utf8'), /\.\/adapter\.js/)
    assert.match(readFileSync(join(stage, 'lib/credentials.js'), 'utf8'), /\.\/local\.js/)
    assert.ok(files.every(f => !/node_modules|native\.v1|channels\.v1|\.env|\.credentials|tests|\.log$/.test(f)))
    if (os === 'win') assert.doesNotMatch(readFileSync(join(stage, 'start.cmd'), 'utf8'), /(?<!\r)\n/)
  }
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
