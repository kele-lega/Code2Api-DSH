/** Publish only the six installers from one manual Code2Api build. No npm install in the write-enabled job. */
import { createHash } from 'node:crypto'
import { appendFileSync, lstatSync, openAsBlob, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { artifact, sha256, targets } from './installers/runtimes.mjs'

const repo = 'kele-lega/Code2Api-DSH'
const branch = 'code2api'
const base = 'https://github.com/' + repo
const installers = targets().map(({ id }) => artifact(id))
const tag = 'v' + installers[0].version
const sums = 'SHA256SUMS.txt'

function check(ok, message) {
  if (!ok) throw Error(message)
}

/** Read filenames from the installer recipes. Never use paths supplied by a downloaded manifest. */
async function collect(root) {
  const files = []
  for (const [platform, group] of Map.groupBy(installers, item => item.platform)) {
    const directory = join(root, 'Code2Api-DSH-' + platform)
    check(lstatSync(directory).isDirectory(), 'Invalid artifact directory for ' + platform)
    const names = [sums, ...group.map(item => item.asset)]
    const items = readdirSync(directory, { withFileTypes: true })
    check(items.length === names.length && items.every(item => item.isFile() && names.includes(item.name)),
      'Unexpected or missing release file for ' + platform)
    const manifest = join(directory, sums)
    check(lstatSync(manifest).size < 4096, 'Invalid checksum file for ' + platform)
    const recorded = readFileSync(manifest, 'utf8').trimEnd().split(/\r?\n/)
    check(recorded.length === group.length, 'Invalid checksum count for ' + platform)
    for (const { asset: name } of group) {
      const path = join(directory, name)
      const digest = await sha256(path)
      const data = await openAsBlob(path)
      check(data.size > 0 && recorded.includes(digest + '  ' + name), 'Checksum mismatch for ' + name)
      files.push({ name, digest, data })
    }
  }
  files.sort((a, b) => a.name.localeCompare(b.name))
  const text = files.map(file => file.digest + '  ' + file.name + '\n').join('')
  files.push({ name: sums, digest: createHash('sha256').update(text).digest('hex'), data: new Blob([text]) })
  return files
}

function notes() {
  const url = base + '/releases/download/' + tag + '/'
  const link = (title, file) => '[' + title + '](' + url + file + ')'
  const download = (title, id) => link(title, artifact(id).asset)
  return [
    '## Windows 更新',
    '',
    '- 安装向导新增「选择安装位置」。可以更换磁盘和文件夹，升级时默认沿用原位置。项目和个人设置留在原处。',
    '- 主窗口取消独立标题栏。右上角可最小化、最大化、还原或关闭，顶部空白处可拖动和双击。窗口按钮跟随工作台的浅色或深色主题。',
    '',
    '## 下载安装',
    '',
    '升级前请退出工作台。安装后从系统应用菜单打开 **Code2Api DSH**。' +
      ' [中文使用指南](' + base + '/blob/' + tag + '/code2api/README.zh.md)',
    '',
    '| 系统 | Intel / AMD | ARM64 |',
    '| --- | --- | --- |',
    '| Windows 10 / 11 | ' + download('x64 · EXE', 'win-x64') + ' | ' + download('Windows on Arm · EXE', 'win-arm64') + ' |',
    '| macOS 13.5 及以上 | ' + download('Intel · PKG', 'darwin-x64') + ' | ' + download('Apple 芯片 · PKG', 'darwin-arm64') + ' |',
    '| Debian / Ubuntu 桌面 | ' + download('amd64 · DEB', 'linux-x64') + ' | ' + download('ARM64 · DEB', 'linux-arm64') + ' |',
    '',
    '请用 ' + link('SHA-256 校验表', sums) + ' 核对下载文件。Windows 安装包未签名，macOS 应用仅作本地签名，未公证。',
    '',
    '## 工作台',
    '',
    '- 默认采用水墨界面。在「设置 → 工作台背景」选择本地图片，可调整透明度、尺寸和位置。',
    '- 登录后可自动选择分组和模型，侧栏可独立打开中转站。',
    '- 拦截部分涉及敏感文件外传的工具调用。模型拒绝请求后，可在原会话继续提问。',
    '- 从系统菜单启动时只打开工作台。再次启动会回到已有窗口。',
  ].join('\n')
}

function github(token) {
  return async (path, method = 'GET', data) => {
    const upload = data instanceof Blob
    const host = upload ? 'uploads.github.com' : 'api.github.com'
    const response = await fetch('https://' + host + '/repos/' + repo + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(upload ? 600000 : 45000),
      headers: {
        Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
        'Content-Type': upload ? 'application/octet-stream' : 'application/json',
        'User-Agent': 'Code2Api-DSH-release',
      },
      body: upload ? data : JSON.stringify(data),
    })
    check(response.ok, method + ' ' + path + ' failed with HTTP ' + response.status)
    if (response.status !== 204) return response.json()
  }
}

function verifyAsset(asset, file) {
  check(file && asset.name === file.name && asset.state === 'uploaded' && asset.size === file.data.size
    && asset.digest === 'sha256:' + file.digest, 'Unexpected or damaged GitHub asset: ' + asset.name)
}

/**
 * Resume a matching draft, then publish by numeric ID after checking the remote digests.
 * @param root - Download directory for the three platform artifacts.
 * @param env - Environment supplied by the workflow.
 * @returns The verified release URL.
 */
export async function publish(root, env) {
  const sha = env.GITHUB_SHA
  check(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REPOSITORY === repo
    && env.GITHUB_REF === 'refs/heads/' + branch && /^[a-f0-9]{40}$/.test(sha)
    && env.GH_TOKEN && env.RELEASE_TAG === tag && /^v\d+\.\d+\.\d+$/.test(tag), 'Invalid release request')
  const files = await collect(root)
  const api = github(env.GH_TOKEN)
  const title = 'Code2Api DSH ' + tag
  const body = notes()
  async function guard() {
    const info = await api('')
    check(info.private && info.default_branch === branch && info.full_name === repo, 'Repository changed')
    const head = await api('/git/ref/heads/' + branch)
    check(head.object.sha === sha, 'Branch moved since the build started')
    const refs = await api('/git/matching-refs/tags/' + tag)
    const ref = refs.find(item => item.ref === 'refs/tags/' + tag)
    if (ref) check(ref.object.type === 'commit' && ref.object.sha === sha, 'Tag already points elsewhere')
  }
  function validateDraft(release) {
    check(release.draft && !release.prerelease && release.tag_name === tag && release.target_commitish === sha
      && release.name === title && release.body?.replaceAll('\r\n','\n') === body && Number.isSafeInteger(release.id),
      'Published release or unrelated draft exists. No files were replaced.')
  }
  await guard()
  const releases = await api('/releases?per_page=100')
  const matches = releases.filter(release => release.tag_name === tag)
  check(matches.length < 2, 'Multiple releases for ' + tag)
  const draft = matches[0] ?? await api('/releases', 'POST', {
    tag_name: tag, target_commitish: sha, draft: true, prerelease: false, name: title, body,
  })
  validateDraft(draft)
  const path = '/releases/' + draft.id
  async function verifyRemote(resume = false) {
    const assets = await api(path + '/assets?per_page=100')
    const seen = new Set()
    for (const asset of assets) {
      check(!seen.has(asset.name), 'Duplicate asset')
      const file = files.find(candidate => candidate.name === asset.name)
      // GitHub can leave an empty starter after an interrupted upload. Never overwrite completed files.
      if (resume && file && asset.state === 'starter' && !asset.digest && asset.size === 0
        && asset.uploader?.login === 'github-actions[bot]' && Number.isSafeInteger(asset.id)) {
        await api('/releases/assets/' + asset.id, 'DELETE')
        continue
      }
      verifyAsset(asset, file)
      seen.add(asset.name)
    }
    return seen
  }
  const existing = await verifyRemote(true)
  for (const file of files) {
    if (existing.has(file.name)) continue
    console.log('Uploading ' + file.name)
    const asset = await api(path + '/assets?name=' + encodeURIComponent(file.name), 'POST', file.data)
    verifyAsset(asset, file)
  }
  await guard()
  validateDraft(await api(path))
  check((await verifyRemote()).size === files.length, 'Release upload incomplete')
  const release = await api(path, 'PATCH', { draft: false, make_latest: 'true' })
  check(!release.draft && release.tag_name === tag && release.html_url === base + '/releases/tag/' + tag,
    'Publication was not confirmed')
  const ref = await api('/git/ref/tags/' + tag)
  check(ref.object.sha === sha && (await verifyRemote()).size === files.length, 'Verify published tag and assets')
  check((await api('/releases/latest')).id === draft.id, 'Release was not marked as latest')
  return release.html_url
}

if (import.meta.main) {
  const url = await publish(process.argv[2], process.env)
  console.log(url)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, '[已发布 ' + tag + '](' + url + ')\n')
}
