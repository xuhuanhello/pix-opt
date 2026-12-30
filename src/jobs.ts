import { Worker } from 'node:worker_threads'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { MAX_BYTES } from './pixels'
import { presetSchema, parseStyle, refined, type Result, type Edit, type Preset } from './style'

export const workdir = () => resolve(process.env.PIX_OPT_HOME || join(homedir(), '.pixopt'))
export const exportDir = () => resolve(process.env.PIX_OPT_OUTPUT || join(homedir(), 'PixOpt', 'Exports'))
export function checkImage(b: Buffer) {
  if (!b.length || b.length > MAX_BYTES) throw Error('图片大小超出 16 MiB 限制或文件为空')
  if (!b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && !(b[0] === 255 && b[1] === 216))
    throw Error('需要 PNG 或 JPEG')
  return b
}
export async function input(path: string) {
  const s = await stat(path)
  if (!s.isFile() || s.size > MAX_BYTES) throw Error('仅支持 16 MiB 以内的图片文件')
  return checkImage(await readFile(path))
}
export async function style(path?: string) {
  if (!path || path === 'mech') return presetSchema.parse({})
  if (path === 'refine') return { ...refined }
  if (path === 'auto') return presetSchema.parse({ name: '自适应', palette: [] })
  if ((await stat(path)).size > 100000) throw Error('预设文件过大')
  return parseStyle(await readFile(path, 'utf8'))
}
let worker: Worker | undefined
let tail = Promise.resolve()
export function run(bytes: Buffer, settings: Preset, actions: Edit[] = []): Promise<Result> {
  const next = tail.then(() => {
    const attempt = () =>
      new Promise<Result>((ok, fail) => {
        const w = (worker ??= new Worker(new URL('./engine.mjs', import.meta.url), {
          env: { XPRITE_AC_RL_WORKER: '0' },
        }))
        w.ref()
        const timeout = setTimeout(() => {
          cleanup()
          worker = undefined
          void w.terminate()
          fail(Error('处理超过 90 秒，请改用指定尺寸'))
        }, 90000)
        function cleanup() {
          clearTimeout(timeout)
          w.removeAllListeners('message')
          w.removeAllListeners('error')
          w.removeAllListeners('exit')
          w.unref()
        }
        w.once('error', (err) => {
          cleanup()
          worker = undefined
          fail(err)
        })
        w.once('exit', () => {
          cleanup()
          worker = undefined
          fail(Error('图片工作线程退出'))
        })
        w.once('message', ({ value, error }) => {
          cleanup()
          if (error) fail(Error(error))
          else ok(value)
        })
        w.postMessage({ bytes, settings, actions })
      })
    return attempt().catch((err) => {
      // A plugin refresh can unlink the server's cwd. Node reads it before starting the worker.
      if (err.code !== 'ENOENT' || err.syscall !== 'uv_cwd') throw err
      process.chdir(homedir())
      return attempt()
    })
  })
  tail = next.then(
    () => {},
    () => {},
  )
  return next
}
export const safeStem = (name: string) =>
  basename(name, extname(name))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .slice(0, 90) || 'sprite'
/** A drawing without a source picture is named after its service, which then needs no repeating. */
export const outputStem = (name: string, provider?: string) =>
  safeStem(name) + (provider && provider !== name ? '.' + safeStem(provider) : '')
export const fingerprint = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
export async function unique(dir: string, name: string, extension: string, data: Buffer | string) {
  await mkdir(dir, { recursive: true })
  for (let i = 0; i < 1000; i++) {
    const path = join(dir, name + (i ? '-' + i : '') + extension)
    try {
      await writeFile(path, data, { flag: 'wx' })
      return resolve(path)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw Error('输出目录同名文件过多')
}
export const savePreset = (p: Preset, dir: string) =>
  unique(dir, safeStem(p.name) + '.pix', '.json', JSON.stringify(p, null, 2))
export async function save(
  result: Result,
  bytes: Buffer,
  name: string,
  dir: string,
  preset: Preset,
  edits: Edit[] = [],
  provider?: string,
) {
  const base = outputStem(name, provider) + '.pix'
  const png = Buffer.from(result.png, 'base64')
  const path = await unique(dir, base, '.png', png)
  const entry = {
    source: basename(name),
    inputHash: fingerprint(bytes),
    provider,
    outputName: basename(path),
    outputHash: fingerprint(png),
    preset,
    edits,
    ...result.report,
  }
  const report = await unique(dir, basename(path, '.png'), '.json', JSON.stringify(entry, null, 2))
  return { path, report }
}
export async function batch(path: string, dir: string, p: Preset) {
  if (resolve(path).toLowerCase() === resolve(dir).toLowerCase()) throw Error('请选择独立输出目录')
  const names = (await readdir(path, { withFileTypes: true }))
    .filter((f) => f.isFile() && /\.(png|jpe?g)$/i.test(f.name))
    .map((f) => f.name)
    .sort()
  if (!names.length) throw Error('文件夹中没有 PNG 或 JPEG')
  const results = []
  for (const file of names) {
    try {
      const b = await input(join(path, file)),
        r = await run(b, p)
      results.push({
        file,
        ...(await save(r, b, file, dir, p)),
        colors: r.report.output.colors,
        candidates: r.report.candidates,
      })
    } catch (err) {
      results.push({ file, error: (err as Error).message })
    }
  }
  return { total: names.length, failed: results.filter((r) => r.error).length, results }
}
