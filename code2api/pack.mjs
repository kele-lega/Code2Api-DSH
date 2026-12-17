import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const source = import.meta.dirname
const artifacts = ['credentials', 'domain', 'http', 'hub', 'index', 'manager', 'providers', 'vault']
const entries = {
  installed: [],
  universal: ['start.cmd', 'start.sh', 'start.command'],
  win: ['start.cmd'],
  darwin: ['start.sh', 'start.command'],
  linux: ['start.sh'],
}

/** Package only named build outputs, never local configuration, test fixtures or a developer's installed modules. */
export function pack(output, platform = 'universal') {
  const put = (from, to) => copyFileSync(resolve(source, from), join(output, to))
  mkdirSync(join(output, 'lib'), { recursive: true })
  mkdirSync(join(output, 'public'), { recursive: true })
  for (const file of ['package.json', 'package-lock.json', 'ready.mjs', ...entries[platform]]) {
    put('runtime/' + file, file)
    if (file === 'start.cmd') {
      const path = join(output, file)
      writeFileSync(path, readFileSync(path, 'utf8').replace(/\r?\n/g, '\r\n'))
    } else if (file.startsWith('start.')) chmodSync(join(output, file), 0o755)
  }
  for (const name of artifacts) put('lib/' + name + '.js', 'lib/' + name + '.js')
  for (const file of ['public/panel.js', 'public/panel.css', 'start.mjs', 'web.patch.yml']) put(file, file)
  for (const file of ['LICENSE', 'BRAND_GUIDELINES.md', 'BRAND_GUIDELINES.zh.md', 'THIRD_PARTY_NOTICES.md', 'SAFETY.md', 'SAFETY.zh.md']) {
    put('../' + file, file)
  }
  put('node_modules/@napi-rs/keyring/LICENSE', 'KEYRING-LICENSE.txt')
  for (const suffix of ['.md', '.zh.md']) {
    const readme = readFileSync(join(source, 'README' + suffix), 'utf8')
    writeFileSync(join(output, 'UserGuide' + suffix), readme.replaceAll('](README.', '](UserGuide.'))
  }
  for (const [consumer, provider, upstream, filename] of [
    ['providers', 'dsh-llm-pi-ai', 'llm/llm-pi-ai', 'adapter'],
    ['credentials', 'dsh-credentials-local', 'credentials/credentials-local', 'local'],
  ]) {
    put('../packages/' + upstream + '/lib/index.js', 'lib/' + filename + '.js')
    const path = join(output, 'lib', consumer + '.js')
    const code = readFileSync(path, 'utf8')
    const specifier = '@deepseek-ai/' + provider
    if (!code.includes(specifier)) throw Error('Build the extension before packing')
    writeFileSync(path, code.replaceAll(specifier, './' + filename + '.js'))
  }
}

if (import.meta.main) {
  const output = resolve(source, '../dist/Code2Api-DSH')
  pack(output)
  console.log(output)
}
