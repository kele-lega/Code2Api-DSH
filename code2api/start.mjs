import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve, delimiter } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
const root=import.meta.dirname
// Native windows use exit codes for known startup failures and never display child logs.
if (!process.connected || !process.argv[1]?.endsWith('desktop.mjs')) {
  console.error('请从应用菜单打开 Code2Api DSH。')
  process.exit(72)
}
const local=join(root,'node_modules/@deepseek-ai/dsh/lib/bin.js')
const cli=existsSync(local)?local:resolve(root,'../apps/cli/lib/bin.js')
const home=resolve(process.env.CODE2API_HOME || join(homedir(),'.code2api-harness'))
const port=Number(process.env.CODE2API_PORT ?? 0)

async function launch() {
  if (!Number.isInteger(port) || port<0 || port>65535) throw Error('port')
  if (!existsSync(cli) || !existsSync(join(root,'lib/index.js'))) throw Error('build')
  process.env.PATH=[join(root,'node_modules','.bin'),process.env.PATH].join(delimiter)
  process.env.DSH_HOME=home
  process.env.DSH_PERMISSION_MODE='read-only'
  process.umask(0o077)
  const profile=join(home,'profiles','web')
  mkdirSync(profile,{recursive:true,mode:0o700})
  const patch=join(profile,'cordis.patch.yml')
  if (!existsSync(patch)) {
    const rows = [
      {id:'locale',config:{preference:'zh'}},
      {id:'workspace-controller',config:{documentsDirectory:join(process.env.CODE2API_HOME || homedir(),'Code2Api Projects')}},
    ]
    writeFileSync(patch, JSON.stringify(rows,null,2)+'\n', {flag:'wx',mode:0o600})
  }
  const { Vault } = await import('./lib/vault.js')
  await new Vault(join(home,'code2api')).read()
  const { runCli }=await import(pathToFileURL(cli).href)
  process.argv=[process.execPath,cli,'web','--patch',join(root,'web.patch.yml'),...process.argv.slice(2),'--host','127.0.0.1','--port',String(port)]
  await runCli()
}
launch().catch(error=>{
  const notice = {
    port:'端口无效，请将 CODE2API_PORT 设为 0 至 65535。',
    build:'未找到构建产物，请重新运行安装程序。',
    VAULT:'无法使用系统安全存储。请解锁钥匙串、Windows 凭据管理器或 Linux Secret Service 后重试。不会回退到明文存储。',
  }
  console.error(notice[error.kind ?? error.message] ?? '启动失败。请检查本机运行环境、安全存储和端口占用。')
  process.exitCode=1
  if (error.kind === 'VAULT') process.exitCode=77
  else if (error.message === 'port' || error.code === 'EADDRINUSE') process.exitCode=78
  else if (error.message === 'build') process.exitCode=72
  else if (['EACCES', 'ENOSPC', 'ENOTDIR', 'EROFS'].includes(error.code)) process.exitCode=73
})
