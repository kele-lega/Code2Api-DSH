// Only the local top-level workbench receives the capability descriptor. No Node or IPC API is exposed.
const { contextBridge } = require('electron')
if (process.isMainFrame && location.protocol === 'http:' && location.hostname === '127.0.0.1') {
  contextBridge.exposeInMainWorld('dshDesktop', { protocolVersion: 1, platform: process.platform })
}
