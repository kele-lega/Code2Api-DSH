import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const preload = readFileSync(new URL('../desktop/preload.cjs', import.meta.url), 'utf8')

function load(platform, hostname = '127.0.0.1', isMainFrame = true) {
  const messages = []
  const window = new EventTarget()
  const overlay = Object.assign(new EventTarget(), { visible:true })
  const body = { dark:false, hasAttribute: key => key === 'data-ds-dark-theme' && body.dark }
  const root = { toggleAttribute: (key, value) => { root[key] = value } }
  const electron = {
    contextBridge: { exposeInMainWorld: (key, value) => { window[key] = value } },
    ipcRenderer: { send: (...args) => messages.push(args) },
  }
  runInNewContext(preload, {
    process:{ platform, isMainFrame }, location:{ protocol:'http:', hostname },
    window, document:{ body, documentElement:root }, navigator:{ windowControlsOverlay:overlay },
    require: name => { assert.equal(name,'electron'); return electron },
    MutationObserver: class {
      constructor(callback) { this.callback = callback }
      observe(target, config) {
        assert.equal(target, body)
        assert.deepEqual([...config.attributeFilter], ['data-ds-dark-theme'])
        body.changed = this.callback
      }
      disconnect() { delete body.changed }
    },
  })
  window.dispatchEvent(new Event('DOMContentLoaded'))
  return { window, overlay, body, root, messages }
}

test('Windows captions hide in full screen and send only appearance changes to the main process', () => {
  const { window, overlay, body, root, messages } = load('win32')
  assert.deepEqual(Object.keys(window.dshDesktop).sort(), ['platform','protocolVersion'])
  assert.equal(root['data-code2api-caption'], true)
  for (const visible of [false, true]) {
    overlay.visible = visible
    overlay.dispatchEvent(new Event('geometrychange'))
    assert.equal(root['data-code2api-caption'], visible)
  }
  body.dark = true
  body.changed()
  body.changed()
  assert.deepEqual(messages, [['code2api:caption-theme',false], ['code2api:caption-theme',true]])
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(body.changed, undefined)
  overlay.visible = false
  overlay.dispatchEvent(new Event('geometrychange'))
  assert.equal(root['data-code2api-caption'], true)
})

test('other platforms, subframes and external pages have no caption listener', () => {
  for (const app of [load('darwin'), load('linux'), load('win32','example.org'), load('win32','127.0.0.1',false)]) {
    assert.equal(app.root['data-code2api-caption'], undefined)
    assert.equal(app.body.changed, undefined)
    assert.deepEqual(app.messages, [])
  }
})
