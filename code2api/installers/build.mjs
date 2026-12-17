import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { pack } from '../pack.mjs'
import { sha256, stageRuntime, targets } from './runtimes.mjs'
import { desktop } from './electron.mjs'
import { icons } from './icons.mjs'

const source = import.meta.dirname
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const version = json(join(source, '../package.json')).version
const names = { darwin: 'macOS', linux: 'Linux', win: 'Windows' }
const extensions = { darwin: 'pkg', linux: 'deb', win: 'exe' }
const recipes = { darwin: ['package.sh'], win: ['setup.nsi', 'package.sh'],
  linux: ['code2api-dsh', 'code2api-dsh.desktop', 'package.sh'] }

/** Keep filenames unambiguous in GitHub's alphabetical asset list. */
export function artifact(id) {
  const target = targets().find(t => t.id === id)
  if (!target) throw Error('Use one of ' + targets().map(t => t.id).join(', '))
  const { os, arch } = target
  const cpu = os === 'linux' && arch === 'x64' ? 'amd64' : arch
  return { ...target, version, asset: 'Code2Api-DSH-' + version + '-' + names[os] + '-' + cpu + '.' + extensions[os] }
}

/** Only run npm against an integrity-pinned, published dependency graph. */
export function checkLock(lock, expectedVersion) {
  if (!/^\d+\.\d+\.\d+$/.test(expectedVersion) || lock.version !== expectedVersion
    || lock.packages?.['']?.version !== expectedVersion || lock.lockfileVersion !== 3) throw Error('Inconsistent package version')
  for (const [name, dep] of Object.entries(lock.packages)) {
    if (name && (!dep.resolved?.startsWith('https://registry.npmjs.org/') || !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(dep.integrity))) {
      throw Error('Unpinned dependency ' + name)
    }
  }
}

function execute(bin, args, cwd) {
  execFileSync(bin, args, { cwd, stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' } })
}

function unpackNode(root, payload, t) {
  const node = join(payload, 'node')
  if (t.os === 'win') {
    execute('unzip', ['-q', join(root, t.filename), '-d', payload], root)
    renameSync(join(payload, basename(t.filename, '.zip')), node)
  } else {
    mkdirSync(node)
    execute('tar', ['-xzf', join(root, t.filename), '-C', node, '--strip-components=1'], root)
  }
  rmSync(join(root, t.filename))
  for (const name of [t.os === 'win' ? 'node.exe' : 'bin/node', 'LICENSE']) {
    if (!existsSync(join(node, name))) throw Error('Incomplete runtime ' + t.id)
  }
}

async function prepareModules(payload, t) {
  const platform = t.os === 'win' ? 'win32' : t.os
  const app = join(payload, 'app')
  const modules = join(app, 'node_modules')
  const binding = platform + '-' + t.arch
  const suffix = { win32:'-msvc', linux:'-gnu', darwin:'' }[platform]
  const lock = json(join(app, 'package-lock.json'))
  checkLock(lock, t.version)
  if (json(join(app, 'package.json')).version !== t.version) throw Error('Inconsistent runtime version')
  // Cross-packaging must never execute foreign binaries or package installation hooks.
  execute('npm', ['ci', '--os=' + platform, '--cpu=' + t.arch, '--libc=glibc', '--ignore-scripts',
    '--no-audit', '--no-fund', '--prefer-offline', '--include=optional', '--bin-links=true'], app)
  // Preserve upstream defaults everywhere except this profile's opt-out from saving temporary model switches.
  const controller = join(modules, '@deepseek-ai/dsh-api-session-controller')
  const pinned = json(join(controller, 'package.json')).version
  if (pinned !== json(join(modules, '@deepseek-ai/dsh/package.json')).version
    || pinned !== json(join(source, '../../packages/api/session-controller/package.json')).version) {
    throw Error('Session controller version mismatch')
  }
  renameSync(join(app, 'lib/session-controller.js'), join(controller, 'lib/index.js'))
  const pty = join(modules, 'node-pty/prebuilds', binding)
  for (const name of ['@deepseek-ai/dsh/lib/bin.js', '@napi-rs/keyring-' + binding + suffix,
    '@vscode/ripgrep-' + binding + '/bin/rg' + (t.os === 'win' ? '.exe' : ''),
    'node-pty/prebuilds/' + binding + '/' + (t.os === 'win' ? 'conpty.node' : 'pty.node')]) {
    if (!existsSync(join(modules, name))) throw Error('Missing ' + name)
  }
  // Mirror the two native helper postinstalls without running code for another OS.
  if (t.os === 'darwin') chmodSync(join(pty, 'spawn-helper'), 0o755)
  if (t.os === 'win') {
    const release = join(modules, 'node-pty/build/Release/conpty')
    mkdirSync(release, { recursive: true })
    for (const file of ['conpty.dll', 'OpenConsole.exe']) copyFileSync(join(pty, 'conpty', file), join(release, file))
  }
  for (const folder of readdirSync(join(modules, 'node-pty/prebuilds'))) {
    if (folder !== binding) rmSync(join(modules, 'node-pty/prebuilds', folder), { recursive: true })
  }
  const shim = t.os === 'win' ? createRequire(import.meta.url)(join(payload, 'node/node_modules/npm/node_modules/cmd-shim')) : null
  const base = realpathSync(payload) + sep
  for (const entry of readdirSync(payload, { withFileTypes:true, recursive:true })) {
    if (!entry.isSymbolicLink()) continue
    const path = join(entry.parentPath, entry.name)
    if (isAbsolute(readlinkSync(path)) || !realpathSync(path).startsWith(base)) throw Error('Nonportable link ' + path)
    if (shim) {
      if (basename(entry.parentPath) !== '.bin') throw Error('Unexpected Windows symlink ' + path)
      // Use npm's own Windows wrapper generator, shipped in the verified Node distribution.
      await shim(realpathSync(path), path)
    }
  }
  if (shim && !existsSync(join(modules, '.bin/pnpm.cmd'))) throw Error('Missing Windows npm shims')
}

/** Prepare an offline installation tree and platform recipe. All source paths are explicitly enumerated. */
export async function prepare(root, target, cache) {
  const t = artifact(target)
  const payload = join(root, 'payload')
  const app = join(payload, 'app')
  await stageRuntime(t, cache, root)
  pack(app)
  unpackNode(root, payload, t)
  await prepareModules(payload, t)
  await icons(root, t.os)
  await desktop(root, payload, t, cache)
  const recipe = { win: 'windows', darwin: 'macos', linux: 'linux' }[t.os]
  for (const name of recipes[t.os]) copyFileSync(join(source, recipe, name), join(root, name))
  writeFileSync(join(root, 'version.txt'), t.version + '\n')
  writeFileSync(join(root, 'asset.txt'), t.asset + '\n')
  writeFileSync(join(payload, 'code2api-install.txt'), 'Code2Api DSH ' + t.version + ' ' + t.id + '\n')
  return t
}

/** Prepare a self-contained installer, leaving existing outputs untouched. */
export async function build({ target, cache, out, prepareOnly }) {
  const t = artifact(target)
  const dest = resolve(out ?? join(source, '../../dist/installers'))
  const result = join(dest, prepareOnly ? t.id : t.asset)
  if (existsSync(result) || existsSync(result + '.sha256')) throw Error('Output already exists: ' + result)
  mkdirSync(dest, { recursive:true })
  const stage = mkdtempSync(join(dest, '.installer-'))
  try {
    await prepare(stage, target, cache && resolve(cache))
    if (prepareOnly) renameSync(stage, result)
    else {
      execute('bash', ['package.sh'], stage)
      const file = join(stage, t.asset)
      const digest = await sha256(file)
      renameSync(file, result)
      writeFileSync(result + '.sha256', digest + '  ' + t.asset + '\n', { flag:'wx' })
    }
    console.log(result)
  } finally {
    rmSync(stage, { recursive:true, force:true })
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    target: { type:'string' }, out: { type:'string' }, cache: { type:'string' },
    'prepare-only': { type:'boolean' },
  } })
  await build({ ...values, prepareOnly: values['prepare-only'] })
}
