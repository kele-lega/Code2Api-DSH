/** The desktop owns one local Harness process. A renderer never receives its IPC channel or credential. */
import { app, BrowserWindow, dialog, Menu, nativeTheme, session } from 'electron'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { authorizeRequest, failureMessage, HUB_ORIGIN, HUB_URL, readyMessage, safeLink } from './policy.mjs'

const title = 'Code2Api DSH'
const root = resolve(process.env.CODE2API_HOME || join(homedir(),'.code2api-harness'))
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const resources = process.resourcesPath
const packaged = app.isPackaged
const runtime = mac ? join(resources, 'runtime') : dirname(resources)
const shell = app.getAppPath()
const mark = join(shell, 'mark.png')
const profile = join(root, 'desktop')
const siteWindows = new Map()
let main
let child
let stopping = false
let failed = false
let startupTimer

app.name = title
if (windows) app.setAppUserModelId('top.kelelega.code2api.dsh')
if (process.platform === 'linux') app.setDesktopName('code2api-dsh.desktop')
try {
  mkdirSync(profile, { recursive: true, mode: 0o700 })
  app.setPath('userData', profile)
} catch {
  dialog.showErrorBox(title, failureMessage(73))
  app.exit(1)
}

const preferences = {
  nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
  contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false,
  allowRunningInsecureContent: false, navigateOnDragDrop: false, devTools: !packaged,
}

function bringForward(win) {
  if (win?.isDestroyed() !== false) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function end(code = 0) {
  if (stopping) return
  stopping = true
  clearTimeout(startupTimer)
  for (const link of siteWindows.values()) if (!link.isDestroyed()) link.destroy()
  if (main && !main.isDestroyed()) main.hide()
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) {
    app.exit(code)
    return
  }
  const kill = setTimeout(() => { child.kill('SIGKILL') }, 7500)
  child.once('exit', () => { clearTimeout(kill); app.exit(code) })
  child.stdin.end()
}

function failure(code) {
  if (failed || stopping) return
  failed = true
  clearTimeout(startupTimer)
  dialog.showErrorBox(title, failureMessage(code))
  end(1)
}

function restrict(ses) {
  ses.setPermissionCheckHandler(() => false)
  ses.setPermissionRequestHandler((_owner, _permission, respond) => respond(false))
  ses.on('will-download', (event, download) => {
    const url = URL.parse(download.getURL())
    if (!url || !['blob:', 'data:'].includes(url.protocol)) event.preventDefault()
  })
}

// Site links open only after an explicit click, in an unprivileged, separate, nonpersistent session.
async function openLink(href) {
  const target = safeLink(href)
  if (!target || stopping || !main || main.isDestroyed()) return
  if (target.origin !== HUB_ORIGIN) {
    const answer = await dialog.showMessageBox(main, {
      type:'question', title, buttons:['取消','打开链接'], defaultId:0, cancelId:0,
      message:'在独立窗口中打开外部网站？', detail:target.origin,
    })
    if (answer.response !== 1 || stopping) return
  }
  // Keep the hub's sign-in and navigation intact when opening registration or other links.
  const slot = target.href === HUB_URL ? 'hub' : 'other'
  const current = siteWindows.get(slot)
  if (current && !current.isDestroyed()) {
    if (slot === 'hub') return bringForward(current)
    current.destroy()
  }
  const external = session.fromPartition('code2api-links-' + crypto.randomUUID())
  restrict(external)
  const link = new BrowserWindow({ parent:main, title:target.hostname, width:990, height:740,
    webPreferences:{ ...preferences, session:external }, autoHideMenuBar:true })
  siteWindows.set(slot,link)
  const web = link.webContents
  const guard = (event, url) => {
    if (safeLink(url)?.origin !== target.origin) event.preventDefault()
  }
  web.on('will-navigate', guard)
  web.on('will-redirect', guard)
  web.setWindowOpenHandler(() => ({ action:'deny' }))
  web.on('page-title-updated', event => event.preventDefault())
  link.on('closed', () => { if (siteWindows.get(slot) === link) siteWindows.delete(slot) })
  try { await link.loadURL(target.href) } catch {
    if (!link.isDestroyed()) {
      link.destroy()
      if (!stopping) dialog.showErrorBox(title,'无法打开该网站，请检查网络连接后重试。')
    }
  }
}

function showLink(url) {
  void openLink(url).catch(() => {
    if (!stopping) dialog.showErrorBox(title,'打开链接失败，请检查网址和网络连接。')
  })
}

function installMenu() {
  const menu = [
    ...(mac ? [{ label:title, submenu:[{role:'about'}, {type:'separator'}, {role:'hide'}, {role:'hideOthers'},
      {role:'unhide'}, {type:'separator'}, {role:'quit'}] }] : []),
    { label:'编辑', submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},
      {role:'paste'},{role:'selectAll'}] },
    { label:'显示', submenu:[{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}] },
    { label:'窗口', submenu:[{role:'minimize'},{role:'close'}] },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu))
}

// Keep the native caption buttons and Windows snapping, with the workbench drawn underneath.
function captionOverlay(dark) {
  return { height:40, color:'#00000000', symbolColor:dark ? '#e8e3d8' : '#191816' }
}

function startHost(window, ses) {
  const bin = windows ? 'node.exe' : 'bin/node'
  const node = packaged ? join(runtime,'node',bin) : process.env.CODE2API_DEV_NODE
  const script = packaged ? join(runtime,'app/desktop.mjs') : resolve(shell,'../desktop.mjs')
  if (!node) { failure(72); return }
  const env = { ...process.env, CODE2API_PORT:process.env.CODE2API_PORT ?? '0' }
  if (process.env.CODE2API_HOME) env.CODE2API_HOME = root
  for (const key of ['NODE_OPTIONS','NODE_PATH','ELECTRON_RUN_AS_NODE','CODE2API_DEV_NODE','NODE_INSPECT_RESUME_ON_START']) delete env[key]
  child = spawn(node,[script,'--managed'], {
    cwd:homedir(), env, windowsHide:true, stdio:['pipe','ignore','ignore','ipc'],
  })
  let ready = false
  startupTimer = setTimeout(() => failure(), 120000)
  child.stdin.on('error', () => { if (!stopping) failure() })
  child.once('error', () => failure(72))
  child.once('exit', code => { if (!stopping) failure(code) })
  child.on('message', message => {
    if (stopping || ready) return
    if (!readyMessage(message)) { failure(); return }
    ready = true
    const { origin, secret } = message
    const web = window.webContents
    if (windows) {
      web.ipc.on('code2api:caption-theme', (event, dark) => {
        const frame = event.senderFrame
        if (stopping || window.isDestroyed() || typeof dark !== 'boolean' ||
          !frame || frame !== web.mainFrame || URL.parse(frame.url)?.origin !== origin) return
        window.setTitleBarOverlay(captionOverlay(dark))
      })
    }
    ses.webRequest.onBeforeSendHeaders({ urls:['http://*/*','https://*/*','ws://*/*','wss://*/*'] }, (details, reply) => {
      if (stopping || web.isDestroyed()) { reply({cancel:true}); return }
      reply(authorizeRequest(details, web.id, origin, secret))
    })
    web.setWindowOpenHandler(({url}) => {
      showLink(url)
      return { action: 'deny' }
    })
    web.on('will-navigate', (event, url) => {
      event.preventDefault()
      if (URL.parse(url)?.origin !== origin) showLink(url)
    })
    web.on('will-redirect', event => event.preventDefault())
    web.on('will-attach-webview', event => event.preventDefault())
    void window.loadURL(origin + '/').then(() => {
      clearTimeout(startupTimer)
      if (!window.isDestroyed()) window.webContents.navigationHistory.clear()
    }, () => failure())
  })
}

async function launch() {
  installMenu()
  const ses = session.fromPartition('code2api-workbench', {cache:false})
  restrict(ses)
  await ses.setProxy({mode:'direct'})
  const window = new BrowserWindow({
    title, width:1220, height:830, minWidth:720, minHeight:540, show:false, autoHideMenuBar:true,
    ...(packaged ? {icon:mark} : {}),
    ...(windows ? {titleBarStyle:'hidden', titleBarOverlay:captionOverlay(nativeTheme.shouldUseDarkColors)} : {}),
    backgroundColor:nativeTheme.shouldUseDarkColors ? '#101215' : '#f4f1ea',
    webPreferences:{...preferences, preload:join(shell,'preload.cjs'), session:ses},
  })
  main = window
  window.on('page-title-updated', e => e.preventDefault())
  window.on('closed', () => end())
  window.webContents.on('render-process-gone', () => { if (!stopping) failure() })
  // File access stays disabled for every renderer, including this static startup document.
  const icon = readFileSync(join(shell, packaged ? 'seal.webp' : '../public/seal.webp')).toString('base64')
  const launchPage = readFileSync(join(shell, 'launch.html'), 'utf8').replace('ICON_DATA',icon)
  await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(launchPage))
  if (stopping) return
  bringForward(window)
  startHost(window, ses)
}

if (!app.requestSingleInstanceLock()) app.exit(0)
else {
  app.on('second-instance', () => bringForward(main))
  app.on('activate', () => bringForward(main))
  app.on('before-quit', event => { if (!stopping) { event.preventDefault(); end() } })
  app.on('window-all-closed', () => end())
  app.whenReady().then(launch).catch(() => failure())
}
