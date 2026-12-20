/** The member site has a fixed destination independent of model endpoints. */
export const HUB_ORIGIN = 'https://api.kelelega.top'
export const HUB_URL = HUB_ORIGIN + '/hub'

/** Only accept canonical HTTP loopback origins with a port assigned by the OS. */
export function readyMessage(value) {
  if (value?.type !== 'code2api-ready' || typeof value.origin !== 'string'
    || typeof value.secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.secret)) return false
  const url = URL.parse(value.origin)
  return !!url && url.protocol === 'http:' && url.hostname === '127.0.0.1'
    && Number(url.port) > 0 && url.origin === value.origin
}

/** Attach the private Host credential only for requests owned by this window and going to this Host. */
export function authorizeRequest(details, windowId, origin, secret) {
  const target = URL.parse(details.url)
  if (!target || !windowId || details.webContentsId !== windowId || target.username || target.password) return { cancel:true }
  const socket = target.protocol === 'ws:'
  const expected = socket ? 'ws:' + origin.slice(5) : origin
  if (target.origin !== expected || (!socket && target.protocol !== 'http:')) return { cancel:true }
  const headers = Object.fromEntries(Object.entries(details.requestHeaders).map(([key,value])=>[key.toLowerCase(),value]))
  if ((socket || headers.origin !== undefined) && headers.origin !== origin) return { cancel:true }
  if (headers['sec-fetch-site'] === 'cross-site') return { cancel:true }
  return { requestHeaders: { ...headers, cookie:'dsh-desktop-session=' + secret } }
}

export function safeLink(href) {
  const u = URL.parse(href)
  if (u?.protocol !== 'https:' || u.username || u.password || u.port) return
  return u
}

export function failureMessage(code) {
  return ({
    72:'未找到完整的应用文件，请重新安装 Code2Api DSH。',
    73:'无法打开项目或数据目录，请检查当前用户的写入权限和磁盘空间。',
    77:'无法使用系统安全存储。请解锁登录钥匙串、Windows 凭据管理器或 Linux 密钥环，然后重新启动。',
    78:'无法使用本机端口。请检查端口设置或关闭占用该端口的程序。',
  })[code] ?? '工作台未能正常启动或已停止。请检查应用文件、磁盘空间和系统密钥环，然后重新打开。'
}
