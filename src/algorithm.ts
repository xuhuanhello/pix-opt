import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { decode, encode } from './pixels'
import { fingerprint, input } from './jobs'
import { locationOf, resource, type Algorithm } from './library'

const point = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  size: z.number().int().positive().optional(),
  label: z.string().max(128).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional(),
})
export type Issue = z.infer<typeof point>
const bundledPython = join(
  homedir(),
  '.cache',
  'codex-runtimes',
  'codex-primary-runtime',
  'dependencies',
  'python',
  process.platform === 'win32' ? 'python.exe' : 'bin/python3',
)
function launch(dir: string, request: object) {
  const python =
    process.env.PIX_OPT_PYTHON ||
    (existsSync(bundledPython) ? bundledPython : process.platform === 'win32' ? 'python' : 'python3')
  return new Promise<string>((ok, fail) => {
    const child = execFile(
      python,
      ['-I', '-B', '-X', 'utf8', 'run.py'],
      {
        cwd: dir,
        timeout: 60000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        env: Object.fromEntries(
          ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'USERPROFILE', 'HOME', 'LOCALAPPDATA'].map(
            (k) => [k, process.env[k]],
          ),
        ),
      },
      (err, stdout, stderr) => {
        if (!err) return ok(stdout)
        const reason = err.killed
          ? '运行超时'
          : err.code === 'ENOENT'
            ? '找不到 Python，请设置 PIX_OPT_PYTHON'
            : stderr.trim().slice(-420) || err.message
        fail(Error('节点运行失败 · ' + reason))
      },
    )
    child.stdin?.on('error', () => {}) // The Python process may exit before consuming stdin.
    child.stdin?.end(JSON.stringify(request))
  })
}
export async function runAlgorithm(
  entry: Algorithm & { builtin: boolean },
  images: Buffer[],
  mask: Buffer | undefined,
  values: unknown,
  allow: boolean,
) {
  if (!allow) throw Error('请先确认运行本机 Python 脚本')
  if (images.length !== entry.inputs.length) throw Error('需要 ' + entry.inputs.length + ' 张输入图片')
  const params = z
    .object(
      Object.fromEntries(
        entry.fields.map((f) => [
          f.key,
          f.type === 'number'
            ? z.number().min(f.min).max(f.max).default(f.default)
            : f.type === 'boolean'
              ? z.boolean().default(f.default)
              : z.enum(f.choices).default(f.default),
        ]),
      ),
    )
    .strict()
    .parse(values ?? {})
  const source = await resource(locationOf(entry), 'run.py')
  if (fingerprint(source) !== entry.digest) throw Error('脚本已变更，请刷新后重新确认')
  const dir = await mkdtemp(join(tmpdir(), 'pix-opt-node-'))
  try {
    const files: string[] = []
    let w = 0,
      h = 0
    for (const bytes of images) {
      const im = decode(bytes)
      if (w && entry.mask && (w !== im.width || h !== im.height))
        throw Error('两张图片尺寸不同，请先对齐像素网格')
      if (!w) {
        w = im.width
        h = im.height
      }
      const file = join(dir, 'input-' + files.length + '.png')
      await writeFile(file, encode(im))
      files.push(file)
    }
    const selection = entry.mask ? join(dir, 'mask.png') : undefined
    if (selection) {
      if (!mask) throw Error('请先涂出需要采纳的区域')
      const m = decode(mask)
      if (m.width !== w || m.height !== h) throw Error('选区尺寸不匹配')
      if (!m.data.some((c, i) => i % 4 === 3 && c >= 128)) throw Error('选区为空')
      await writeFile(selection, encode(m))
    }
    const output = join(dir, 'result.png')
    await writeFile(join(dir, 'run.py'), source)
    const result = await launch(dir, { inputs: files, mask: selection, output, params })
    if (entry.result === 'image') {
      const data = await input(output)
      const im = decode(data)
      if (entry.mask && (im.width !== w || im.height !== h)) throw Error('结果尺寸与原图不一致')
      return { image: encode(im) }
    }
    let answer
    try {
      answer = JSON.parse(result)
    } catch {
      throw Error('检查脚本应输出含 spots 的 JSON')
    }
    const spots = point.array().max(20000).parse(answer?.spots)
    if (spots.some((p) => p.x >= w || p.y >= h)) throw Error('检查坐标超出原图范围')
    return { spots }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
