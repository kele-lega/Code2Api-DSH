import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const read = file => readFileSync(join(import.meta.dirname, '..', file), 'utf8')
const systems = ['win', 'darwin', 'linux']
const version = JSON.parse(read('package.json')).version
const names = { darwin: 'macOS', linux: 'Linux', win: 'Windows' }
const extensions = { darwin: 'pkg', linux: 'deb', win: 'exe' }

export async function sha256(file) {
  const hash = createHash('sha256')
  for await (const block of createReadStream(file)) hash.update(block)
  return hash.digest('hex')
}

/** Every installer uses one pinned Node archive and one independently verified Electron archive. */
export function targets() {
  const { nodeVersion: node, pins } = JSON.parse(read('runtime/node.json'))
  if (!/^v\d+\.\d+\.\d+$/.test(node)) throw Error('Missing Node version')
  const wanted = systems.flatMap(os => ['x64', 'arm64'].map(arch => os + '-' + arch))
  if (wanted.length !== Object.keys(pins).length) throw Error('Unexpected Node release pins')
  return wanted.map(id => {
    const [os, arch] = id.split('-')
    const digest = pins[id]
    if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid Node release pin ' + id)
    const filename = 'node-' + node + '-' + id + (os === 'win' ? '.zip' : '.tar.gz')
    return { os, arch, id, digest, filename, url: 'https://nodejs.org/dist/' + node + '/' + filename }
  })
}

/** Keep filenames unambiguous in GitHub's alphabetical asset list. */
export function artifact(id) {
  const target = targets().find(t => t.id === id)
  if (!target) throw Error('Use one of ' + targets().map(t => t.id).join(', '))
  const { os, arch } = target
  const cpu = os === 'linux' && arch === 'x64' ? 'amd64' : arch
  return { ...target, version, platform: names[os], asset: 'Code2Api-DSH-' + version + '-' + names[os] + '-' + cpu + '.' + extensions[os] }
}

/** Stage and verify the official Node runtime before any archive is extracted. */
export async function stageRuntime(target, cache, stage) {
  const file = join(stage, target.filename)
  if (cache) copyFileSync(join(cache, target.filename), file)
  else execFileSync('curl', ['--proto', '=https', '--proto-redir', '=https', '-fLSs', '--retry', '3',
    '--max-time', '300', target.url, '-o', file])
  if (await sha256(file) !== target.digest) throw Error('Invalid Node digest for ' + target.filename)
  writeFileSync(join(stage, 'platform.txt'), target.id + (target.os === 'win' ? '\r\n' : '\n'))
}
