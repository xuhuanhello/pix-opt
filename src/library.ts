import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { nodeSchema, type Node } from './graph'
import { fingerprint, workdir } from './jobs'
import { endpoints, type ProfileDraft } from './protocol'
import type { Template } from './templates'

export const nodeFolder = () => join(workdir(), 'nodes')
const bundled = fileURLToPath(new URL('../nodes/', import.meta.url))
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'ID 只能用小写字母、数字和短横线')
const label = z.string().trim().min(1).max(64)
const meta = {
  schema: z.literal(1),
  id: slug,
  name: label,
  version: z.string().regex(/^\d+\.\d+\.\d+$/, '版本号示例 1.0.0'),
  description: z.string().max(180).optional(),
}
const field = { key: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/), label }
const parameter = z.discriminatedUnion('type', [
  z
    .object({ ...field, type: z.literal('number'), min: z.number(), max: z.number(), default: z.number() })
    .strict(),
  z.object({ ...field, type: z.literal('boolean'), default: z.boolean() }).strict(),
  z.object({ ...field, type: z.literal('select'), choices: z.array(label).min(1), default: label }).strict(),
])
const python = z
  .object({
    ...meta,
    base: z.literal('python'),
    inputs: z.array(label).min(1).max(2),
    result: z.enum(['spots', 'image']),
    mask: z.boolean().default(false),
    fields: z.array(parameter).max(12).default([]),
  })
  .strict()
const template = z
  .object({
    ...meta,
    base: z.enum(['pixelize', 'tidy', 'model']),
    prompt: z.literal('prompt.md').optional(),
    palette: z.literal('palette.hex').optional(),
    defaults: z.record(z.string(), z.unknown()).optional(),
    protocol: z
      .string()
      .refine((p) => Object.hasOwn(endpoints, p), '未知模型协议')
      .optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()

export type Algorithm = z.output<typeof python> & { digest: string }
type Entry = (
  Algorithm | (Pick<z.output<typeof template>, 'id' | 'name' | 'description' | 'version'> & Template)
) & { builtin: boolean }
export type Library = { folder: string; entries: Entry[]; errors: { path: string; error: string }[] }
export const locationOf = (entry: Entry) => join(entry.builtin ? bundled : nodeFolder(), slug.parse(entry.id))

export async function resource(dir: string, name: string) {
  const path = join(dir, name)
  const info = await lstat(path).catch(() => undefined)
  if (!info?.isFile() || info.size > 256 * 1024) throw Error('缺少可读的普通文件或文件超过 256 KiB · ' + name)
  return readFile(path)
}
const utf8 = (b: Buffer) => b.toString('utf8').replace(/^\uFEFF/, '')
export async function readEntry(dir: string, builtin = false): Promise<Entry> {
  const manifest = JSON.parse(utf8(await resource(dir, 'node.json')))
  if (manifest?.base === 'python') {
    const script = python.parse(manifest)
    const source = await resource(dir, 'run.py')
    if (!source.length) throw Error('run.py 为空')
    if (new Set(script.fields.map((f) => f.key)).size !== script.fields.length) throw Error('参数名重复')
    for (const f of script.fields) {
      if (
        (f.type === 'select' && !f.choices.includes(f.default)) ||
        (f.type === 'number' && (f.default < f.min || f.default > f.max))
      )
        throw Error(f.label + ' 默认值不在范围内')
    }
    return { ...script, builtin, digest: fingerprint(source) }
  }
  const m = template.parse(manifest)
  if (m.base === 'model' && (m.defaults || m.palette)) throw Error('重画模板不使用本地整理参数')
  if (m.base === 'tidy' && (m.prompt || m.protocol || m.params)) throw Error('整理模板不使用模型参数')
  const palette = m.palette
    ? utf8(await resource(dir, m.palette))
        .trim()
        .split(/\r?\n/)
        .map((s) => s.trim())
    : undefined
  const prompt = m.prompt ? utf8(await resource(dir, m.prompt)).trim() : undefined
  const settings =
    m.base === 'model'
      ? {}
      : {
          settings: {
            ...(m.base === 'tidy' ? { palette: [] } : {}),
            ...m.defaults,
            ...(palette ? { palette } : {}),
            name: m.name,
          },
        }
  const node = nodeSchema.parse({
    id: 'template',
    kind: m.base,
    x: 0,
    y: 0,
    ...settings,
    ...(m.base === 'tidy' ? {} : { prompt, params: m.params }),
  })
  if (node.kind === 'image' || node.kind === 'compare') throw Error('模板类型错误')
  if (node.kind === 'pixelize' && !m.protocol && !node.params?.model && (m.prompt || m.params))
    throw Error('模型像素化模板需要 protocol 或 params.model')
  return {
    id: m.id,
    name: m.name,
    version: m.version,
    description: m.description,
    protocol: m.protocol,
    node,
    builtin,
  }
}

export async function library(): Promise<Library> {
  const result: Library = { folder: nodeFolder(), entries: [], errors: [] }
  for (const root of [bundled, result.folder]) {
    const dirs = await readdir(root, { withFileTypes: true }).catch((e) => {
      if (e.code !== 'ENOENT') result.errors.push({ path: root, error: e.message })
      return []
    })
    for (const item of dirs) {
      if (!item.isDirectory() || item.name.startsWith('.')) continue
      const path = join(root, item.name)
      try {
        const entry = await readEntry(path, root === bundled)
        if (result.entries.some((e) => e.id === entry.id)) throw Error('ID 已存在 · ' + entry.id)
        if (entry.id !== item.name) throw Error('目录名应为 ' + entry.id)
        result.entries.push(entry)
      } catch (e: any) {
        const issue = e.issues?.[0]
        result.errors.push({ path, error: issue ? [...issue.path, issue.message].join(' · ') : e.message })
      }
    }
  }
  return result
}
export function lookup(data: Library, id: unknown) {
  const entry = data.entries.find((e) => e.id === id)
  if (!entry) throw Error('找不到节点 ' + id + '，请检查目录并刷新')
  return entry
}
export async function catalog(action: unknown, id?: unknown) {
  const data = await library()
  if (action === 'list') return data
  if (action !== 'check') throw Error('请选择 list 或 check')
  if (id) return lookup(data, id)
  if (data.errors.length) throw Error(data.errors.map((e) => e.path + ' · ' + e.error).join('\n'))
  return { ok: true, count: data.entries.length }
}

// Snapshot only transferable settings. Never serialize node links, prior images, edits or provider credentials.
export async function saveTemplate(
  node: Node | undefined,
  id: unknown,
  name: unknown,
  profiles: ProfileDraft[],
) {
  if (!node || node.kind === 'compare' || node.kind === 'image')
    throw Error('请选择像素整理、像素化或模型重画')
  const key = slug.parse(id),
    title = label.parse(name)
  const manifest: z.input<typeof template> = {
    schema: 1,
    id: key,
    name: title,
    version: '1.0.0',
    base: node.kind,
  }
  const files: Record<string, string> = {}
  if (node.kind !== 'model') {
    const { palette, name: _, schema, ...settings } = node.settings
    manifest.defaults = settings
    if (palette.length) {
      manifest.palette = 'palette.hex'
      files['palette.hex'] = palette.join('\n') + '\n'
    }
  }
  if (node.kind !== 'tidy' && (node.kind === 'model' || node.provider)) {
    const profile = profiles.find((p) => p.name === node.provider)
    if (!profile && node.provider) throw Error('请重新选择模型服务')
    manifest.protocol = profile?.type
    manifest.params = { ...node.params, model: node.params?.model || profile?.model }
    manifest.prompt = 'prompt.md'
    files['prompt.md'] = node.prompt
  }
  return writePackage(key, { 'node.json': JSON.stringify(manifest, null, 2) + '\n', ...files })
}
export async function installPackage(path: string) {
  const dir = resolve(path),
    entry = await readEntry(dir)
  const names = ['node.json']
  if ('node' in entry) {
    const spec = template.parse(JSON.parse(utf8(await resource(dir, 'node.json'))))
    if (spec.prompt) names.push(spec.prompt)
    if (spec.palette) names.push(spec.palette)
  } else names.push('run.py')
  const files: Record<string, Buffer> = {}
  for (const name of names) files[name] = await resource(dir, name)
  return writePackage(entry.id, files)
}
async function writePackage(id: string, files: Record<string, Buffer | string>) {
  if ((await library()).entries.some((e) => e.id === id)) throw Error('ID 已存在，请换一个名称')
  const folder = nodeFolder(),
    dir = join(folder, id)
  await mkdir(folder, { recursive: true })
  await mkdir(dir)
  for (const [name, data] of Object.entries(files)) await writeFile(join(dir, name), data, { flag: 'wx' })
  return { path: dir, entry: await readEntry(dir) }
}
