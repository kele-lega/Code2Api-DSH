import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { build, artifact } from './installers/build.mjs'
import { sha256, targets } from './installers/runtimes.mjs'

export { targets } from './installers/runtimes.mjs'

const here = import.meta.dirname
const root = resolve(here, '..')
const read = file => readFileSync(join(here, file), 'utf8')
const version = JSON.parse(read('package.json')).version
const app = 'Code2Api-DSH'
const stem = app + '-' + version

/** Publish an entire verified local directory atomically. A failed build never replaces an earlier release. */
export async function assemble({ out, cache, preview, target }) {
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
    const matrix = target ? [artifact(target)] : targets().map(row => artifact(row.id))
    for (const item of matrix) {
      await build({ target:item.id, cache, out:work, prepareOnly:false })
      renameSync(join(work, item.asset), join(payload, item.asset))
      files.push(item.asset)
    }
    if (!preview && (git(['status', '--porcelain']) || revision !== git(['rev-parse', 'HEAD']))) throw Error('Source tree changed')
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
    target: { type:'string' }, out: { type: 'string' }, cache: { type: 'string' }, preview: { type: 'boolean' },
  } })
  const out = resolve(values.out ?? join(root, 'dist', stem + (values.preview ? '-preview' : '')))
  await assemble({ ...values, out })
}
