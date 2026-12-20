// Only the local top-level workbench receives the capability descriptor. No Node or IPC API is exposed.
const { contextBridge, ipcRenderer } = require('electron')
if (process.isMainFrame && location.protocol === 'http:' && location.hostname === '127.0.0.1') {
  contextBridge.exposeInMainWorld('dshDesktop', { protocolVersion: 1, platform: process.platform })
  if (process.platform === 'win32') {
    window.addEventListener('DOMContentLoaded', () => {
      const overlay = navigator.windowControlsOverlay
      const syncCaption = () => document.documentElement.toggleAttribute('data-code2api-caption', overlay?.visible ?? true)
      syncCaption()
      overlay?.addEventListener('geometrychange', syncCaption)

      // The app can override the system appearance. Send only that choice, never a window command.
      let previous
      const syncTheme = () => {
        const dark = document.body.hasAttribute('data-ds-dark-theme')
        if (dark === previous) return
        previous = dark
        ipcRenderer.send('code2api:caption-theme', dark)
      }
      const observer = new MutationObserver(syncTheme)
      observer.observe(document.body, { attributeFilter:['data-ds-dark-theme'] })
      syncTheme()
      window.addEventListener('pagehide', () => {
        observer.disconnect()
        overlay?.removeEventListener('geometrychange', syncCaption)
      }, { once:true })
    }, { once:true })
  }
}
