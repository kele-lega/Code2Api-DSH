import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { artifact, targets } from '../installers/runtimes.mjs'
import { publish } from '../publish.mjs'

const repo = 'kele-lega/Code2Api-DSH'
const sha = 'a'.repeat(40)
const tag = 'v' + JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const url = 'https://github.com/' + repo + '/releases/tag/' + tag
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsh publish '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const expected = []
  for (const target of targets()) {
    const { platform, asset } = artifact(target.id)
    const dir = join(root, 'Code2Api-DSH-' + platform)
    mkdirSync(dir, {recursive: true})
    writeFileSync(join(dir, asset), target.id)
    const line = digest(target.id) + '  ' + asset
    expected.push(line)
    writeFileSync(join(dir, 'SHA256SUMS.txt'), line + '\n', { flag: 'a' })
  }
  const env = {
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: repo, GITHUB_REF: 'refs/heads/code2api',
    GITHUB_SHA: sha, GH_TOKEN: 'local-fixture', RELEASE_TAG: tag,
  }
  const state = { root, env, expected, head: sha, uploads: 0, assets: [], changes: [], run: () => publish(root, env) }
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    const req = new URL(address)
    assert.equal(req.protocol, 'https:')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer local-fixture')
    assert.ok(req.pathname.startsWith('/repos/' + repo))
    const path = req.pathname.slice(('/repos/' + repo).length)
    const { method, body } = options
    if (method !== 'GET') state.changes.push(method + ' ' + path)
    if (body instanceof Blob) {
      assert.equal(req.host, 'uploads.github.com')
      assert.equal(method + ' ' + path, 'POST /releases/42/assets')
      const name = req.searchParams.get('name')
      assert.ok(!state.assets.some(item => item.name === name))
      if (state.interrupt && state.uploads === 2) return new Response('', {status: 502})
      const bytes = Buffer.from(await body.arrayBuffer())
      if (name === 'SHA256SUMS.txt') assert.deepEqual(bytes.toString().trim().split('\n').sort(), [...expected].sort())
      const asset = { name, size: bytes.length, state: 'uploaded', digest: 'sha256:' + digest(bytes) }
      state.uploads++
      state.assets.push(asset)
      if (state.move) state.head = 'b'.repeat(40)
      return Response.json(asset)
    }
    assert.equal(req.host, 'api.github.com')
    switch (method + ' ' + path) {
      case 'GET ': return Response.json({ private: !state.public, full_name: repo, default_branch: 'code2api' })
      case 'GET /git/ref/heads/code2api': return Response.json({ object: {sha: state.head} })
      case 'GET /git/matching-refs/tags/' + tag: return Response.json(state.tags ?? [])
      case 'GET /releases': return Response.json(state.release ? [state.release] : [])
      case 'POST /releases': {
        assert.equal(state.release, undefined)
        state.release = { ...JSON.parse(body), id: 42 }
        assert.equal(state.release.target_commitish, sha)
        assert.equal(state.release.tag_name, tag)
        assert.equal(state.release.draft, true)
        return Response.json(state.release)
      }
      case 'GET /releases/42': return Response.json(state.release)
      case 'GET /releases/42/assets': {
        const assets = structuredClone(state.assets)
        if (state.corrupt && assets.length === 7) assets[0].digest = 'sha256:unexpected'
        return Response.json(assets)
      }
      case 'DELETE /releases/assets/17': {
        state.assets = state.assets.filter(asset => asset.id !== 17)
        return new Response(null, {status:204})
      }
      case 'PATCH /releases/42': {
        assert.equal(state.assets.length, 7)
        assert.deepEqual(JSON.parse(body), { draft: false, make_latest: 'true' })
        state.release = { ...state.release, draft: false, html_url: url }
        return Response.json(state.release)
      }
      case 'GET /git/ref/tags/' + tag: return Response.json({ object: {sha} })
      case 'GET /releases/latest': return Response.json(state.release)
      default: assert.fail('Unexpected request ' + method + ' ' + path)
    }
  })
  return state
}

test('publication checks every installer and the combined manifest before promoting one draft', async t => {
  const s = fixture(t)
  assert.equal(await s.run(), url)
  assert.equal(s.uploads, 7)
  for (const item of s.assets) assert.ok(s.release.body.includes(url.replace('/tag/', '/download/') + '/' + item.name))
  const writes = s.changes.length
  await assert.rejects(s.run(), /Published release/)
  assert.equal(s.changes.length, writes)
})

test('package-only mode, a wrong tag, an unrelated repository or ref cannot publish', async t => {
  const s = fixture(t)
  for (const override of [{RELEASE_TAG:''}, {RELEASE_TAG:'v0.0.0'}, {GITHUB_EVENT_NAME:'push'},
    {GITHUB_REF:'refs/heads/other'}, {GITHUB_REPOSITORY:'example/other'}]) {
    await assert.rejects(publish(s.root, {...s.env,...override}), /Invalid release request/)
  }
  s.public = true
  await assert.rejects(s.run(), /Repository changed/)
  s.public = false
  s.tags = [{ref:'refs/tags/' + tag,object:{type:'commit',sha:'e'.repeat(40)}}]
  await assert.rejects(s.run(), /Tag already/)
  assert.deepEqual(s.changes, [])
})

test('unexpected files, corrupt packages and missing architectures stop before draft creation', async t => {
  const s = fixture(t)
  const dir = join(s.root, 'Code2Api-DSH-Windows')
  const extra = join(dir, 'extra.exe')
  writeFileSync(extra, 'extra')
  await assert.rejects(s.run(), /Unexpected or missing/)
  rmSync(extra)
  const exe = join(dir, artifact('win-x64').asset)
  writeFileSync(exe, 'changed')
  await assert.rejects(s.run(), /Checksum mismatch/)
  rmSync(exe)
  await assert.rejects(s.run(), /Unexpected or missing/)
  assert.deepEqual(s.changes, [])
})

test('retry keeps verified uploads and removes only an empty starter owned by the workflow', async t => {
  const s = fixture(t)
  s.interrupt = true
  await assert.rejects(s.run(), /HTTP 502/)
  assert.equal(s.release.draft, true)
  const starter = { id:17, name: 'SHA256SUMS.txt', size:0, state:'starter', uploader:{login:'other'} }
  s.assets.push(starter)
  s.interrupt = false
  await assert.rejects(s.run(), /damaged GitHub asset/)
  assert.ok(!s.changes.some(item => item.startsWith('DELETE')))
  starter.uploader.login = 'github-actions[bot]'
  assert.equal(await s.run(), url)
  assert.equal(s.uploads, 7)
  assert.equal(s.changes.filter(item => item === 'POST /releases').length, 1)
})

test('a changed branch or a bad remote checksum keeps the uploaded release in draft', async t => {
  const s = fixture(t)
  s.move = true
  await assert.rejects(s.run(), /Branch moved/)
  s.move = false
  s.head = sha
  s.corrupt = true
  await assert.rejects(s.run(), /damaged GitHub asset/)
  assert.equal(s.release.draft, true)
  assert.ok(!s.changes.some(item => item.startsWith('PATCH')))
})
