import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { assets } from './src/assets.ts'

const source = import.meta.dirname
const artifacts = ['assets', 'background', 'credentials', 'desktop-auth', 'domain', 'http', 'hub', 'index', 'manager', 'providers', 'safety', 'vault']
/** Package only named build outputs, never local configuration, test fixtures or a developer's installed modules. */
export function pack(output) {
  const put = (from, to) => copyFileSync(resolve(source, from), join(output, to))
  mkdirSync(join(output, 'lib'), { recursive: true })
  mkdirSync(join(output, 'public'), { recursive: true })
  mkdirSync(join(output, 'ui/lib'), { recursive: true })
  for (const file of ['ui/package.json', 'ui/lib/index.js', 'ui/lib/client.js']) put(file, file)
  put('../packages/api/session-controller/lib/index.js', 'lib/session-controller.js')
  for (const file of ['package.json','package-lock.json']) put('runtime/' + file, file)
  for (const name of artifacts) put('lib/' + name + '.js', 'lib/' + name + '.js')
  for (const file of [...Object.keys(assets), 'Lora-OFL.txt']) put('public/' + file, 'public/' + file)
  for (const file of ['desktop.mjs', 'start.mjs', 'web.patch.yml']) put(file, file)
  for (const file of ['LICENSE', 'BRAND_GUIDELINES.md', 'BRAND_GUIDELINES.zh.md', 'THIRD_PARTY_NOTICES.md', 'SAFETY.md', 'SAFETY.zh.md']) {
    put('../' + file, file)
  }
  put('node_modules/@napi-rs/keyring/LICENSE', 'KEYRING-LICENSE.txt')
  for (const suffix of ['.md', '.zh.md']) {
    const readme = readFileSync(join(source, 'README' + suffix), 'utf8')
    writeFileSync(join(output, 'UserGuide' + suffix), readme.replaceAll('](README.', '](UserGuide.'))
  }
  for (const [consumer, provider, upstream, filename] of [
    ['desktop-auth', 'dsh-host-authentication-desktop', 'host/authentication-desktop', 'desktop-auth-provider'],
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
