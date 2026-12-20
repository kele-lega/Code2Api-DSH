import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { artifact, checkLock } from '../installers/build.mjs'
import { icons } from '../installers/icons.mjs'

const json = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
const { version } = json('package.json')

function disposable(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'c2a installer ')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('installer names unambiguously select OS and CPU', () => {
  for (const [target, filename] of Object.entries({
    'win-x64': 'Windows-x64.exe', 'win-arm64': 'Windows-arm64.exe',
    'darwin-x64': 'macOS-x64.pkg', 'darwin-arm64': 'macOS-arm64.pkg',
    'linux-x64': 'Linux-amd64.deb', 'linux-arm64': 'Linux-arm64.deb',
  })) {
    assert.equal(artifact(target).asset, 'Code2Api-DSH-' + version + '-' + filename)
  }
  for (const id of [undefined, 'win-ia32', '../linux-x64', 'linux-amd64']) {
    assert.throws(() => artifact(id), /Use one of/)
  }
})

test('installers expose one graphical workbench without a terminal launcher', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const desktop = read('installers/linux/code2api-dsh.desktop')
  assert.deepEqual(desktop.match(/^(?:Exec|TryExec|Terminal|Actions)=.*$/gm), [
    'Exec=/opt/code2api-dsh/code2api-desktop',
    'TryExec=/opt/code2api-dsh/code2api-desktop',
    'Terminal=false',
  ])
  const deb = read('installers/linux/package.sh')
  assert.equal(deb.match(/\/usr\/share\/applications\//g)?.length, 1)
  assert.doesNotMatch(deb, /\/usr\/bin\/code2api-dsh/)
  const setup = read('installers/windows/setup.nsi')
  assert.deepEqual(setup.match(/CreateShortcut\s+.*$/gmi), [
    'CreateShortcut "$SMPROGRAMS\\${APP}.lnk" "${ROOT}\\program\\Code2ApiDSH.exe"',
  ])
  assert.match(setup, /!define MUI_FINISHPAGE_RUN "\$INSTDIR\\program\\Code2ApiDSH\.exe"/)
  assert.match(setup, /!insertmacro Register "\$INSTDIR"/)
  const mac = read('installers/macos/package.sh')
  assert.match(mac, /CFBundleExecutable -string "\$name"/)
  assert.match(mac, /--install-location \/Applications/)
  assert.doesNotMatch(mac, /\.command\b|Terminal\.app/)
  const main = read('desktop/main.mjs')
  assert.match(main, /app\.requestSingleInstanceLock\(\)/)
  assert.match(main, /app\.on\('second-instance', \(\) => bringForward\(main\)\)/)
  assert.match(main, /spawn\(node,\[script,'--managed'\], \{[^}]*windowsHide:true,[^}]*stdio:\['pipe','ignore','ignore','ipc'\]/)
})

test('Windows offers a folder before extraction and checks the same location in silent mode', () => {
  const setup = readFileSync(new URL('../installers/windows/setup.nsi', import.meta.url), 'utf8')
  assert.deepEqual(setup.match(/!insertmacro MUI_PAGE_\w+/g), [
    '!insertmacro MUI_PAGE_WELCOME', '!insertmacro MUI_PAGE_DIRECTORY',
    '!insertmacro MUI_PAGE_INSTFILES', '!insertmacro MUI_PAGE_FINISH',
  ])
  assert.match(setup, /InstallDirRegKey HKCU .*"InstallRoot"/)
  assert.match(setup, /Function LeaveDirectory\s+Call CheckDirectory/)
  const install = setup.slice(setup.indexOf('Section "Code2Api DSH"'), setup.indexOf('SectionEnd'))
  assert.match(install, /Call CheckDirectory[\s\S]+File \/r "payload/)
  assert.doesNotMatch(install, /StrCpy \$INSTDIR /)
  assert.ok(install.includes('Rename "$OldRoot\\program" "$OldRoot\\previous"'))
  assert.ok(install.includes('Rename "$OldRoot\\previous" "$OldRoot\\program"'))
  assert.doesNotMatch(setup, /RMDir\s+\/r\s+"\$(?:INSTDIR|OldRoot)"/)
})

test('offline build requires the release version and a pinned npm graph', () => {
  const lock = json('runtime/package-lock.json')
  assert.equal(json('runtime/package.json').version, version)
  checkLock(lock, version)
  assert.throws(() => checkLock(lock, version + '.1'), /version/)
  assert.throws(() => checkLock({ ...lock, version:'unexpected' }, version), /version/)
  const name = 'node_modules/zod'
  const valid = lock.packages[name]
  for (const invalid of [
    { integrity:undefined }, { integrity:'sha512-invalid' },
    { resolved:'https://registry.npmjs.org.example.org/module' }, { resolved:'file:./local' },
  ]) {
    lock.packages[name] = { ...valid, ...invalid }
    assert.throws(() => checkLock(lock, version), /Unpinned dependency/)
  }
})

test('installed app icons use valid resource headers and sizes', async t => {
  const out = disposable(t)
  for (const id of ['win', 'darwin', 'linux']) await icons(out, id)
  const ico = readFileSync(join(out, 'app.ico'))
  assert.equal(ico.readUInt16LE(2), 1)
  assert.equal(ico.readUInt16LE(4), 5)
  for (let i = 0; i < 5; i++) {
    const index = 6 + i * 16
    const end = ico.readUInt32LE(index + 8) + ico.readUInt32LE(index + 12)
    assert.equal(end, i === 4 ? ico.length : ico.readUInt32LE(index + 28))
  }
  const icns = readFileSync(join(out, 'app.icns'))
  assert.equal(icns.toString('ascii', 0, 4), 'icns')
  assert.equal(icns.readUInt32BE(4), icns.length)
  for (const [name, width] of [['mark.png', 128], ['code2api-dsh.png', 256]]) {
    const png = readFileSync(join(out, name))
    assert.equal(png.readUInt32BE(0), 0x89504e47)
    assert.equal(png.readUInt32BE(16), width)
    assert.equal(png.readUInt32BE(20), width)
  }
})

test('launcher reports common failures without exposing paths or logs in the GUI', async t => {
  const root = disposable(t)
  const app = join(root, 'desktop.mjs')
  copyFileSync(new URL('../desktop.mjs', import.meta.url), app)
  copyFileSync(new URL('../start.mjs', import.meta.url), join(root, 'start.mjs'))
  for (const [port, expected] of [['invalid', 78], ['0', 72], ['0', 73]]) {
    if (expected === 73) writeFileSync(join(root, 'occupied'), 'not a directory')
    const home = expected === 73 ? join(root, 'occupied') : root
    const child = spawn(process.execPath, [app, '--managed'], {
      env:{ ...process.env, HOME:home, USERPROFILE:home, CODE2API_PORT:port, CODE2API_HOME:home },
      stdio:['pipe', 'pipe', 'pipe', 'ipc'], timeout:10000, killSignal:'SIGKILL', windowsHide:true,
    })
    let output = '', error = ''
    child.stdout.on('data', bytes => { output += bytes })
    child.stderr.on('data', bytes => { error += bytes })
    const [code] = await once(child, 'close')
    assert.equal(code, expected)
    assert.equal(output, '')
    assert.ok(!error.includes(root))
  }
})

for (const shutdown of ['close', 'message']) {
  test('native launcher keeps CLI arguments and stops on pipe ' + shutdown, { timeout:15000 }, async t => {
    const root = disposable(t)
    copyFileSync(new URL('../desktop.mjs', import.meta.url), join(root, 'desktop.mjs'))
    writeFileSync(join(root, 'start.mjs'), `
      import { delimiter } from 'node:path'
      const timer = setInterval(() => {}, 60000)
      process.once('SIGTERM', () => { clearInterval(timer); process.exit(0) })
      console.log(JSON.stringify({ argv:process.argv.slice(2), cwd:process.cwd(), bin:process.env.PATH.split(delimiter)[0] }))
    `)
    const args = ['--patch', join(root, 'temporary.yml')]
    const child = spawn(process.execPath, ['desktop.mjs', '--managed', ...args], {
      cwd:root, env:{ ...process.env, HOME:root, USERPROFILE:root, CODE2API_HOME:root },
      stdio:['pipe', 'pipe', 'inherit', 'ipc'], windowsHide:true,
    })
    const lines = createInterface({ input:child.stdout })
    const exited = once(child, 'exit')
    try {
      const [line] = await Promise.race([
        once(lines, 'line'), exited.then(() => { throw Error('Launcher exited before ready') }),
        once(t.signal, 'abort').then(() => { throw Error('Launcher did not become ready') }),
      ])
      assert.deepEqual(JSON.parse(line), {
        argv:[...args, '--no-open'], cwd:join(root, 'Code2Api Projects'), bin:dirname(process.execPath),
      })
      if (shutdown === 'close') child.stdin.end()
      else child.stdin.write('quit\n')
      const [code, signal] = await Promise.race([
        exited, once(t.signal, 'abort').then(() => { throw Error('Launcher did not exit') }),
      ])
      assert.equal(signal, null)
      assert.equal(code, 0)
    } finally {
      lines.close()
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await exited
    }
  })
}
