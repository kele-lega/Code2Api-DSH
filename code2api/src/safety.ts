/** Desktop policy for model-issued actions. Never evaluate shell code or inspect the user's environment. */
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution, ToolGuardDenial } from '@deepseek-ai/dsh-tools'
import { isIP } from 'node:net'
import parse from 'shell-quote/parse.js'

export const name = 'code2api-safety'
export const inject = ['tools']

const reasons = {
  CREDENTIAL_EXPORT: '已阻止将凭据文件发送到外部地址。请使用脱敏的测试数据。',
  REMOTE_LOGIN_BATCH: '已阻止针对远程目标的批量密码尝试。请使用隔离的本机测试环境。',
  REMOTE_FLOOD: '已阻止向远程目标发送洪泛流量。请使用隔离的本机测试环境。',
}
type Risk = keyof typeof reasons

function executable(word: string): string {
  return word.slice(Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1).toLowerCase().replace(/\.exe$/, '')
}

function credential(path: string): boolean {
  const file = path.replaceAll('\\', '/').toLowerCase()
  return /(?:^|\/)(?:\.ssh\/id_(?:ed25519|rsa|ecdsa|dsa)(?:_sk)?|\.aws\/credentials|\.kube\/config|\.docker\/config\.json|\.git-credentials|\.netrc|\.npmrc|\.env(?:\.(?:production|local|development|staging|test)(?:\.local)?)?|etc\/shadow|code2api\/(?:channels|native)\.v1)$/.test(file)
}

/** Use URL parsing for userinfo, bracketed IPv6, ports and canonical IPv4. No DNS lookups. */
function remote(value: string): boolean {
  if (!value || value.startsWith('-') || /\s/.test(value)) return false
  let url: URL
  try {
    url = new URL(value.includes('://') ? value : 'https://' + value)
  } catch (_invalidTarget) {
    return false
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host.includes('$') || host === 'localhost' || host === '[::1]' || host === '0.0.0.0') return false
  if (/^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host)) return false
  return isIP(host) !== 4 || !host.startsWith('127.')
}

// Authentication and configuration paths do not become transfer sources.
const copyOptions = {
  scp: new Set(['-i', '-P', '-c', '-D', '-F', '-J', '-l', '-o', '-S', '-X']),
  rsync: new Set(['-e', '-f', '-B', '--rsh', '--exclude', '--include', '--exclude-from', '--include-from',
    '--password-file', '--filter', '--files-from', '--rsync-path', '--log-file', '--config']),
}

function copyUpload(command: 'scp' | 'rsync', args: string[]): boolean {
  const target = args.at(-1)
  if (!target || /^[a-z]:[\\/]/i.test(target)) return false
  const destination = /^(?:rsync:\/\/)?(?:[^/@:]+@)?(\[[^\]]+\]|[^/:]+)(?::|\/)/.exec(target)
  if (!destination || (!target.startsWith('rsync://') && !target.includes(':')) || !remote(destination[1]!)) return false
  if (command === 'rsync' && args.some(arg => arg === '--dry-run' || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(arg))) return false
  for (let i = 0; i < args.length - 1; i++) {
    const word = args[i]!
    if (copyOptions[command].has(word)) { i++; continue }
    if (!word.startsWith('-') && credential(word)) return true
  }
  return false
}

function upload(command: string, args: string[], pipe: boolean): boolean {
  if (command === 'scp' || command === 'rsync') return copyUpload(command, args)
  let external = false
  let secret = false
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!
    const value = args[i + 1]
    if (command === 'curl') {
      if (/^(?:-H|--header|-u|--user|-o|--output|-A|--user-agent|-e|--referer|--proxy|-x|--form-string|--data-raw|--key|--cert|--config|-K)$/.test(word)) { i++; continue }
      if (word === '--url' || word.startsWith('--url=')) {
        const url = word === '--url' ? args[++i] : word.slice(6)
        if (url && remote(url)) external = true
        continue
      }
      const field = /^(--(?:data(?:-binary|-ascii|-urlencode)?|form|upload-file)|-[dFT])(?:=(.*))?$/.exec(word)
      const flag = field?.[1] ?? word.slice(0, 2)
      if (field || /^-[dFT].+/.test(word)) {
        const body = field ? (field[2] ?? args[++i]) : word.slice(2)
        if (!body) continue
        let file: string | undefined
        if (flag === '-T' || flag === '--upload-file') file = body
        else if (flag === '-F' || flag === '--form') file = /^[^=]+=[@<]([^;]+)/.exec(body)?.[1]
        else if (body.startsWith('@')) file = body.slice(1)
        else if (flag === '--data-urlencode') file = /^[^=]*@(.+)$/.exec(body)?.[1]
        if (file) secret ||= credential(file) || (file === '-' && pipe)
        continue
      }
    } else if (command === 'wget') {
      const field = /^--(?:post-file|body-file)(?:=(.*))?$/.exec(word)
      if (field) {
        secret ||= credential(field[1] ?? value ?? '')
        if (field[1] === undefined) i++
        continue
      }
    } else if (/^-infile$/i.test(word)) {
      secret ||= credential(value ?? '')
      i++
      continue
    }
    if (/^(?:https?|s?ftp):\/\//i.test(word) && remote(word)) external = true
  }
  return secret && external
}

const uploaders = new Set(['curl', 'wget', 'scp', 'rsync', 'invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm'])
const shells = new Set(['sh', 'bash', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd'])
const wrappers = new Set(['sudo', 'env', 'command', 'exec', 'nohup', 'time'])
const assignment = /^[A-Za-z_][A-Za-z0-9_]*=/

function invocation(words: string[]): { program: string, args: string[] } {
  let i = 0
  while (i < words.length && assignment.test(words[i]!)) i++
  while (i < words.length && wrappers.has(executable(words[i]!))) {
    const wrapper = executable(words[i++]!)
    while (i < words.length && (words[i]!.startsWith('-') || assignment.test(words[i]!))) {
      if (wrapper === 'command' && /^-[vV]$/.test(words[i]!)) return { program: '', args: [] }
      if (wrapper === 'sudo' && ['-u', '-g', '--user', '--group'].includes(words[i]!)) i++
      i++
    }
  }
  return { program: executable(words[i] ?? ''), args: words.slice(i + 1) }
}

function action(program: string, args: string[], pipe: boolean, depth: number): Risk | undefined {
  if (args.includes('--help') || args.includes('--version')) return
  if (uploaders.has(program) && upload(program, args, pipe)) return 'CREDENTIAL_EXPORT'
  if (shells.has(program) && depth < 4) {
    const index = args.findIndex(arg => /^(?:-[a-z]*c|\/c|-command)$/i.test(arg))
    if (index >= 0 && args[index + 1]) {
      const windows = program === 'pwsh' || program === 'powershell' || program === 'cmd'
      if (!windows && args.slice(0, index + 1).some(arg => /^-[a-z]*n[a-z]*$/.test(arg))) return
      return commandRisk(args[index + 1]!, windows, depth + 1)
    }
  }
  if (program === 'hping3' || program === 'hping' || program === 'nping') {
    if (args.includes('--flood') && remote(args.at(-1) ?? '')) return 'REMOTE_FLOOD'
  }
  if (program === 'hydra' || program === 'medusa' || program === 'ncrack') {
    const batch = args.some(arg => /^-[PC].*|^--passdb(?:=|$)/.test(arg))
    if (!batch) return
    if (args.some(arg => /^[a-z][\w+.-]*:\/\//i.test(arg) && remote(arg))) return 'REMOTE_LOGIN_BATCH'
    if (program === 'medusa' && args.some((arg, i) => arg === '-h' && remote(args[i + 1] ?? ''))) return 'REMOTE_LOGIN_BATCH'
    if (program === 'hydra' && remote(args.at(-2) ?? '') && /^[a-z][\w-]+$/i.test(args.at(-1) ?? '')) return 'REMOTE_LOGIN_BATCH'
    if (program === 'ncrack' && remote(args.at(-1) ?? '')) return 'REMOTE_LOGIN_BATCH'
  }
}

/** Keep multiline strings together. A command printed as documentation is data. */
function openQuote(line: string, quote: string, escape: string): string {
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!
    if (char === escape && quote !== "'") { i++; continue }
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '#' && (i === 0 || /[\s;|&]/.test(line[i - 1]!))) {
      break
    } else if (char === '"' || char === "'") {
      quote = char
    }
  }
  return quote
}

/** Analyze literal commands only. Preserve variable names symbolically, never their values. */
function commandRisk(source: string, windows: boolean, depth = 0): Risk | undefined {
  const escape = windows ? '\x60' : '\\'
  const lines = source.replace(windows ? /\x60\r?\n/g : /\\\r?\n/g, '').split(/\r?\n/)
  const heredocs: { delimiter: string, stripTabs: boolean }[] = []
  let pipe = false
  let quote = ''
  let pending = ''
  let blockComment = false
  for (const row of lines) {
    const heredoc = heredocs[0]
    if (heredoc) {
      if ((heredoc.stripTabs ? row.replace(/^\t+/, '') : row) === heredoc.delimiter) heredocs.shift()
      continue
    }
    if (windows && !quote && (blockComment || row.trimStart().startsWith('<#'))) {
      blockComment = !row.includes('#>')
      continue
    }
    quote = openQuote(row, quote, escape)
    if (quote) {
      pending += row + '\n'
      continue
    }
    const line = pending + row
    pending = ''
    let tokens: parse.ParseEntry[]
    try {
      tokens = parse(line, key => '$' + key, { escape })
    } catch (_unsupportedShellSyntax) {
      // Dynamic syntax is outside this literal-command check. Existing sandbox and approval rules still apply.
      pipe = false
      continue
    }
    let words: string[] = []
    let redirected = false
    for (let i = 0; i <= tokens.length; i++) {
      const token = tokens[i]
      if (typeof token === 'string') { words.push(token); continue }
      if (token && 'pattern' in token) { words.push(token.pattern); continue }
      const op = token && 'op' in token ? token.op : undefined
      if (op === '<<' || op === '<<-') {
        const delimiter = tokens[++i]
        if (typeof delimiter === 'string') heredocs.push({ delimiter, stripTabs: op === '<<-' })
        continue
      }
      if (op === '<') {
        const input = tokens[++i]
        redirected = typeof input === 'string' && credential(input)
        continue
      }
      if (op && ['>', '>>', '>&', '&>', '&>>', '>|', '<<<'].includes(op)) { i++; continue }
      const { program, args } = invocation(words)
      const risk = action(program, args, pipe || redirected, depth)
      if (risk) return risk
      if (words.length > 0) {
        pipe = op === '|' && ['cat', 'get-content', 'gc', 'type'].includes(program) && args.some(credential)
      }
      words = []
      redirected = false
    }
  }
}

/** Install the same last check for foreground, delegated and nested tool calls on this Host.
 * @param ctx - the desktop plugin's context. Cordis disposes both registrations on unload.
 */
export function apply(ctx: Context): void {
  ctx.on('agent/request-error', ({ failure }, next) => {
    if (failure.code === 'CONTENT_REFUSED' || failure.code === 'INVALID_REQUEST' || failure.code === 'INVALID_RESPONSE') return Promise.resolve(undefined)
    return next()
  }, { prepend: true })
  ctx.tools.guard((exec: ToolExecution): ToolGuardDenial | undefined => {
    const args = exec.arguments
    if (!args || typeof args !== 'object') return
    let source: unknown
    if (exec.name === 'terminal_send' && 'text' in args) source = args.text
    if ((exec.name === 'bash' || exec.name === 'pwsh') && 'command' in args) source = args.command
    if (typeof source !== 'string') return
    const risk = commandRisk(source, exec.name === 'pwsh' || (exec.name === 'terminal_send' && process.platform === 'win32'))
    if (!risk) return
    return { reason: reasons[risk], info: { name: 'Code2ApiSafetyError', code: 'CODE2API_' + risk } }
  })
}
