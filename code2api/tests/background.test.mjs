import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { registerBackground } from '../lib/background.js'

const origin = 'http://127.0.0.1:12122'
const image = readFileSync(new URL('../public/paper.webp', import.meta.url))
const preferences = { fit: 'cover', position: 'top', transparency: 65, chats: false }

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-background-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let handler, transform
  registerBackground({
    effect: fn => fn(),
    webServer: {
      getOrigin: () => origin,
      tapIndex: fn => { transform = fn },
      register(route) {
        assert.equal(route.auth, 'required')
        assert.equal(route.kind, 'exact')
        assert.equal(route.path, '/code2api/background')
        handler = route.handler
      },
    },
  }, dir)
  return {
    path: join(dir, 'background.v1'),
    enabled: () => transform('<head></head>').includes('code2api-background'),
    async request(method, body = image, overrides = {}) {
      const headers = {
        host: new URL(origin).host, origin, 'x-code2api': '1', 'content-type': 'image/webp',
        'x-background': JSON.stringify(preferences), ...overrides,
      }
      const req = { method, headers, socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() { yield body } }
      const result = { headers: {} }
      await handler(req, {
        setHeader(key, value) { result.headers[key] = value },
        writeHead(code, values) { result.status = code; Object.assign(result.headers, values); return this },
        end(bytes) { result.bytes = bytes },
      })
      return result
    },
  }
}

test('the background flag and local display copy follow save and reset', async t => {
  const app = fixture(t)
  assert.equal(app.enabled(), false)
  assert.equal((await app.request('GET')).status, 204)
  assert.equal((await app.request('POST')).status, 204)
  assert.equal(app.enabled(), true)
  const saved = await app.request('GET', undefined, { origin: undefined })
  assert.equal(saved.status, 200)
  assert.equal(saved.headers['cache-control'], 'no-store')
  assert.deepEqual(JSON.parse(saved.headers['x-background']), preferences)
  assert.deepEqual(saved.bytes, image)
  assert.equal((await app.request('DELETE')).status, 204)
  assert.equal(existsSync(app.path), false)
  assert.equal(app.enabled(), false)
})

test('invalid settings and non-static or oversized uploads leave the previous wallpaper intact', async t => {
  const app = fixture(t)
  assert.equal((await app.request('POST')).status, 204)
  const animated = Buffer.from(image)
  animated[20] |= 2
  const huge = Buffer.from(image)
  huge.writeUIntLE(2560, 24, 3)
  for (const body of [Buffer.from('<svg/>'), image.subarray(0, 31), animated, huge]) {
    assert.equal((await app.request('POST', body)).status, 422)
  }
  assert.equal((await app.request('POST', Buffer.alloc(4 * 1024 * 1024 + 1))).status, 413)
  for (const options of [{ transparency: -1 }, { transparency: 101 }, { position: 'other' }, { fit: 'url(x)' }, { chats: 'yes' }]) {
    const header = JSON.stringify({ ...preferences, ...options })
    assert.equal((await app.request('POST', image, { 'x-background': header })).status, 400)
  }
  for (const method of ['GET', 'POST', 'DELETE']) {
    for (const headers of [{ origin: 'https://example.invalid' }, { 'x-code2api': undefined }, { host: 'localhost' }]) {
      assert.equal((await app.request(method, image, headers)).status, 403)
    }
  }
  assert.deepEqual((await app.request('GET')).bytes, image)
  writeFileSync(app.path, 'invalid')
  assert.equal((await app.request('GET')).status, 422)
  assert.equal((await app.request('DELETE')).status, 204)
})
