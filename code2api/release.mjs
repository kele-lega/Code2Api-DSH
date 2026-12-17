import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pack } from './pack.mjs'

const here = import.meta.dirname
const root = resolve(here, '..')
const read = file => readFileSync(join(here, file), 'utf8')
const version = JSON.parse(read('package.json')).version
const app = 'Code2Api-DSH'
const stem = app + '-' + version
const names = { win: 'windows', darwin: 'macos', linux: 'linux' }

export async function sha256(file) {
  const hash = createHash('sha256')
  for await (const block of createReadStream(file)) hash.update(block)
  return hash.digest('hex')
}

/** Derive the target list from the installer pins so the verified archive is the one the launcher consumes. */
export function targets() {
  const scripts = read('runtime/start.cmd') + '\n' + read('runtime/start.sh')
  const versions = new Set(scripts.match(/v\d+\.\d+\.\d+/g))
  if (versions.size !== 1) throw Error('Use a single Node version across launchers')
  const [node] = versions
  const pins = /target=(win|darwin|linux)-(arm64|x64)[";\s]+(?:set ")?digest=([0-9a-f]{64})/gi
  const rows = [...scripts.matchAll(pins)].map(([, os, arch, digest]) => {
    const id = os + '-' + arch
    const filename = 'node-' + node + '-' + id + (os === 'win' ? '.zip' : '.tar.gz')
    return { os, arch, id, digest, filename, url: 'https://nodejs.org/dist/' + node + '/' + filename }
  })
  const wanted = Object.keys(names).flatMap(os => ['x64', 'arm64'].map(arch => os + '-' + arch))
  if (rows.length !== wanted.length || wanted.some(id => !rows.some(row => row.id === id))) {
    throw Error('Missing or duplicate Node release pin')
  }
  return rows
}

/** Stage and verify the same official runtime for portable and system installers. */
export async function stageRuntime(target, cache, stage) {
  const file = join(stage, target.filename)
  if (cache) copyFileSync(join(cache, target.filename), file)
  else execFileSync('curl', ['--proto', '=https', '--proto-redir', '=https', '-fLSs', '--retry', '3',
    '--max-time', '300', target.url, '-o', file])
  if (await sha256(file) !== target.digest) throw Error('Invalid Node digest for ' + target.filename)
  writeFileSync(join(stage, 'platform.txt'), target.id + (target.os === 'win' ? '\r\n' : '\n'))
}

function archive(cwd, target, filename) {
  const env = { ...process.env, COPYFILE_DISABLE: '1' }
  if (target === 'linux') execFileSync('tar', ['-czf', filename, app], { cwd, env })
  else execFileSync('zip', ['-X', '-qr', filename, app], { cwd, env })
  execFileSync(target === 'linux' ? 'tar' : 'unzip', [target === 'linux' ? '-tzf' : '-tq', filename], { stdio: 'ignore' })
}

/** Publish an entire verified local directory atomically. A failed build never replaces an earlier release. */
export async function assemble({ out, cache, preview }) {
  if (existsSync(out)) throw Error('Choose an unused release directory: ' + out)
  for (const file of ['runtime/package.json', 'runtime/package-lock.json']) {
    if (JSON.parse(read(file)).version !== version) throw Error('Version mismatch in ' + file)
  }
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  if (!preview && git(['status', '--porcelain'])) throw Error('Commit changes first or build a local --preview')
  const revision = git(['rev-parse', 'HEAD'])
  mkdirSync(dirname(out), { recursive: true })
  const work = mkdtempSync(join(dirname(out), '.release-'))
  const payload = join(work, 'assets')
  try {
    mkdirSync(payload)
    const files = []
    for (const target of [...targets(), { os: 'universal' }]) {
      const folder = join(work, target.id ?? target.os)
      const stage = join(folder, app)
      pack(stage, target.os)
      if (target.id) await stageRuntime(target, cache, stage)
      const suffix = target.id ? names[target.os] + '-' + target.arch : 'universal'
      const file = stem + '-' + suffix + (target.os === 'linux' ? '.tar.gz' : '.zip')
      archive(folder, target.os, join(payload, file))
      files.push(file)
      console.log('Verified', file)
    }
    if (!preview) {
      const source = stem + '-source.zip'
      git(['archive', '--format=zip', '--prefix=deepseek-harness/', '--output=' + join(payload, source), revision])
      execFileSync('unzip', ['-tq', join(payload, source)], { stdio: 'ignore' })
      if (git(['status', '--porcelain']) || revision !== git(['rev-parse', 'HEAD'])) throw Error('Source tree changed')
      files.push(source)
    }
    const sums = []
    for (const file of files.sort()) sums.push(await sha256(join(payload, file)) + '  ' + file)
    writeFileSync(join(payload, 'SHA256SUMS.txt'), sums.join('\n') + '\n')
    renameSync(payload, out)
    console.log(preview ? 'Local preview' : revision, out)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, cache: { type: 'string' }, preview: { type: 'boolean' },
  } })
  const out = resolve(values.out ?? join(root, 'dist', stem + (values.preview ? '-preview' : '')))
  await assemble({ ...values, out })
}
