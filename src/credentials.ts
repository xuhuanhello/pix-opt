import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { workdir } from './jobs'

const generated = /^PIX_OPT_LOCAL_[A-F0-9]{32}_KEY$/
const keys = new Map<string, { binding: string; secret: string }>()
const directory = () => join(workdir(), 'keys')
const pathFor = (id: string) => join(directory(), id + '.bin')
export const canRemember = process.platform === 'win32'
export const isPrivateKey = (id: string) => generated.test(id)
// DPAPI receives only stdin. No secrets are interpolated into the script or command line.
function protect(value: string, binding: string, read = false): Promise<string> {
  if (!canRemember) throw Error('此系统请使用环境变量或本次会话密钥')
  const executable = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  const script =
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
    '$v=[Convert]::FromBase64String([Console]::ReadLine()); $b=[Convert]::FromBase64String([Console]::ReadLine()); ' +
    '$r=[Security.Cryptography.ProtectedData]::' +
    (read ? 'Unprotect' : 'Protect') +
    '($v,$b,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([Convert]::ToBase64String($r))'
  return new Promise((ok, fail) => {
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 15000,
    })
    let out = ''
    const error = () => fail(Error('无法使用 Windows 当前用户密钥库，请改用环境变量或本次会话'))
    child.on('error', error)
    child.stdout.on('data', (b) => {
      out += b.toString()
    })
    child.once('close', (code) => {
      if (code || !out) error()
      else ok(read ? Buffer.from(out, 'base64').toString() : out)
    })
    child.stdin.on('error', error)
    child.stdin.end(
      (read ? value : Buffer.from(value).toString('base64')) +
        '\n' +
        Buffer.from(binding).toString('base64') +
        '\n',
    )
  })
}
export async function storeKey(secret: string, binding: string, persistent: boolean) {
  const id = 'PIX_OPT_LOCAL_' + randomBytes(16).toString('hex').toUpperCase() + '_KEY'
  if (persistent) {
    const data = await protect(secret, binding)
    await mkdir(directory(), { recursive: true, mode: 0o700 })
    await writeFile(pathFor(id), data, { mode: 0o600, flag: 'wx' })
  } else keys.set(id, { binding, secret })
  return id
}
export async function discardKey(id: string) {
  if (!generated.test(id)) return
  keys.delete(id)
  await unlink(pathFor(id)).catch(() => {})
}
export async function getKey(id: string, binding: string) {
  if (!generated.test(id)) return process.env[id]
  const local = keys.get(id)
  if (local) return local.binding === binding ? local.secret : undefined
  const bytes = await readFile(pathFor(id), 'utf8').catch(() => undefined)
  if (bytes) return protect(bytes, binding, true)
}
export function isSession(id: string) {
  return keys.has(id)
}
