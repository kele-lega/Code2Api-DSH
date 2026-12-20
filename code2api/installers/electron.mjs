/** Build one sandboxed Electron shell. Only the separate Node process loads Harness and its native addons. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import asar from '@electron/asar'
import fuses from '@electron/fuses'
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit'
import { sha256 } from './runtimes.mjs'

const source = import.meta.dirname
const require = createRequire(import.meta.url)
const { version } = require('electron/package.json')
const checksums = require('electron/checksums.json')

export function desktopRuntime({ os, arch }) {
  const platform = os === 'win' ? 'win32' : os
  const filename = 'electron-v' + version + '-' + platform + '-' + arch + '.zip'
  const digest = checksums[filename]
  if (!digest || !/^[0-9a-f]{64}$/.test(digest)) throw Error('Missing desktop runtime pin ' + filename)
  return { filename, digest, url: 'https://github.com/electron/electron/releases/download/v' + version + '/' + filename }
}

async function extract(root, payload, target, cache) {
  const { filename, digest, url } = desktopRuntime(target)
  const zip = join(root, filename)
  if (cache) copyFileSync(join(cache, filename), zip)
  else execFileSync('curl', ['--proto', '=https', '--proto-redir', '=https', '-fLSs', '--retry', '3',
    '--max-time', '600', url, '-o', zip])
  if (await sha256(zip) !== digest) throw Error('Invalid desktop runtime digest for ' + filename)
  const mac = target.os === 'darwin'
  if (mac) {
    execFileSync('ditto', ['-x', '-k', zip, root])
    const resources = join(root, 'Electron.app/Contents/Resources')
    for (const file of ['LICENSE', 'LICENSES.chromium.html']) renameSync(join(root, file), join(resources, file))
  } else execFileSync('unzip', ['-q', zip, '-d', payload])
  rmSync(zip)
  const resources = mac ? join(root, 'Electron.app/Contents/Resources') : join(payload, 'resources')
  rmSync(join(resources, 'default_app.asar'))
  return resources
}

async function shell(root, resources, target) {
  const entry = resolve(source, '../desktop')
  const staging = join(root, 'shell')
  mkdirSync(staging)
  if (require('../desktop/package.json').version !== target.version) throw Error('Desktop and Host versions must agree')
  for (const file of ['package.json','main.mjs','policy.mjs','launch.html','preload.cjs']) {
    copyFileSync(join(entry, file), join(staging, file))
  }
  copyFileSync(join(source, '../public/seal.webp'), join(staging, 'seal.webp'))
  copyFileSync(join(root, 'mark.png'), join(staging, 'mark.png'))
  const archive = join(resources, 'app.asar')
  await asar.createPackage(staging, archive)
  rmSync(staging, { recursive:true })
  const { headerString, header } = asar.getRawHeader(archive)
  if (!header.files['main.mjs']?.integrity?.hash) throw Error('Desktop archive missing file integrity metadata')
  return createHash('sha256').update(headerString).digest('hex')
}

function windows(root, payload, target, hash) {
  const original = join(payload, 'electron.exe')
  const path = join(payload, 'Code2ApiDSH.exe')
  const exe = NtExecutable.from(readFileSync(original), { ignoreCert: true })
  // IMAGE_SUBSYSTEM_WINDOWS_GUI keeps the launcher independent of a console window.
  if (exe.newHeader.optionalHeader.subsystem !== 2) throw Error('Expected a Windows GUI executable')
  const resource = NtExecutableResource.from(exe)
  const info = Resource.VersionInfo.fromEntries(resource.entries)[0]
  const language = info.getAllLanguagesForStringValues()[0]
  const icons = Data.IconFile.from(readFileSync(join(root, 'app.ico'))).icons.map(item => item.data)
  const groups = Resource.IconGroupEntry.fromEntries(resource.entries)
  if (!groups.length) throw Error('Missing desktop icon resources')
  for (const group of groups) Resource.IconGroupEntry.replaceIconsForResource(resource.entries, group.id, group.lang, icons)
  info.setProductVersion(target.version)
  info.setFileVersion(target.version)
  info.setStringValues(language, {
    FileDescription: 'Code2Api DSH', ProductName: 'Code2Api DSH', InternalName: 'Code2ApiDSH',
    OriginalFilename: 'Code2ApiDSH.exe', CompanyName: 'Code2Api DSH contributors',
    FileVersion: target.version, ProductVersion: target.version,
  })
  info.outputToResourceEntries(resource.entries)
  const integrity = [{ file: 'resources\\app.asar', alg: 'SHA256', value: hash }]
  resource.entries.push({ ...language, type:'INTEGRITY', id:'ELECTRONASAR', bin:Buffer.from(JSON.stringify(integrity)) })
  resource.outputResource(exe)
  writeFileSync(path, Buffer.from(exe.generate()))
  rmSync(original)
  return path
}

export async function desktop(root, payload, target, cache) {
  const resources = await extract(root, payload, target, cache)
  const hash = await shell(root, resources, target)
  let executable
  if (target.os === 'darwin') {
    executable = join(root, 'Electron.app')
    const integrity = { 'Resources/app.asar': { algorithm: 'SHA256', hash } }
    execFileSync('plutil', ['-replace', 'ElectronAsarIntegrity', '-json', JSON.stringify(integrity),
      join(executable, 'Contents/Info.plist')])
  } else if (target.os === 'win') executable = windows(root, payload, target, hash)
  else {
    executable = join(payload, 'code2api-desktop')
    renameSync(join(payload, 'electron'), executable)
  }
  const { FuseV1Options: flags } = fuses
  const settings = {
    [flags.RunAsNode]: false,
    [flags.EnableNodeOptionsEnvironmentVariable]: false,
    [flags.EnableNodeCliInspectArguments]: false,
    [flags.EnableEmbeddedAsarIntegrityValidation]: target.os !== 'linux',
    [flags.OnlyLoadAppFromAsar]: true,
    [flags.GrantFileProtocolExtraPrivileges]: false,
  }
  await fuses.flipFuses(executable, { version:fuses.FuseVersion.V1, ...settings })
  const actual = await fuses.getCurrentFuseWire(executable)
  for (const [index, enabled] of Object.entries(settings)) {
    if (actual[index] !== (enabled ? 49 : 48)) throw Error('Invalid Electron fuse ' + flags[index])
  }
}
