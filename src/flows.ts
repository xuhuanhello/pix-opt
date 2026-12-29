import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { workdir } from './jobs'
import { MAX_NODES, nodeSchema, parents, type Kind } from './graph'
import { decode, encode } from './pixels'

const folder = () => join(workdir(), 'flows')
const path = (id: string) => join(folder(), z.uuid().parse(id) + '.json')
const key = z.string().regex(/^[a-f0-9]{64}$/)
const blob = (id: string) => join(folder(), 'assets', key.parse(id))
const title = z.string().trim().min(1, '请填写流程名').max(64)
export const flowRequest = z.object({
  action: z.enum(['list', 'new', 'open', 'save', 'home', 'copy', 'rename', 'archive', 'restore']),
  id: z.uuid().optional(),
  title: title.optional(),
  covers: z.boolean().optional(),
})
const schema = z.object({
  info: z.object({ id: z.uuid(), title, updated: z.number(), archived: z.boolean().optional() }),
  cover: z.string(),
  nodes: nodeSchema.array().max(MAX_NODES),
  active: z.string(),
  drawn: z.record(z.string(), z.array(z.object({ asset: key, provider: z.string() }))),
  names: z.record(key, z.string()),
})
export type Flow = z.infer<typeof schema>
export type FlowItem = Flow['info'] & {
  count: number
  cover: string
  layout: { id: string; kind: Kind; x: number; y: number; from: string[] }[]
}
export const newFlow = (name: string) => ({ id: randomUUID(), title: title.parse(name), updated: 0 })
export const readFlow = async (id: string): Promise<Flow> =>
  schema.parse(JSON.parse(await readFile(path(id), 'utf8')))
export const readAsset = (id: string) => readFile(blob(id))
export async function listFlows() {
  const files = await readdir(folder()).catch((e) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  const items: FlowItem[] = []
  for (const name of files) {
    if (!name.endsWith('.json')) continue
    const { info, nodes, cover }: Flow = JSON.parse(await readFile(join(folder(), name), 'utf8'))
    const layout = nodes.map((n) => ({ id: n.id, kind: n.kind, x: n.x, y: n.y, from: parents(n) }))
    items.push({ ...info, count: nodes.length, cover, layout })
  }
  return items.sort((a, b) => b.updated - a.updated)
}
// Only the small graph changes on most saves. Originals and paid results are immutable, shared by copies.
export async function saveFlow(flow: Flow, assets?: Map<string, { bytes: Buffer }>) {
  await mkdir(join(folder(), 'assets'), { recursive: true })
  if (assets)
    for (const id of Object.keys(flow.names)) {
      await writeFile(blob(id), assets.get(id)!.bytes, { flag: 'wx', mode: 0o600 }).catch((e) => {
        if (e.code !== 'EEXIST') throw e
      })
    }
  const file = path(flow.info.id)
  if (flow.info.updated && (await readFlow(flow.info.id)).info.updated !== flow.info.updated)
    throw Error('其他窗口已更新此流程，请另存副本')
  const info = { ...flow.info, updated: Math.max(Date.now(), flow.info.updated + 1) }
  const tmp = file + '.' + randomUUID() + '.tmp'
  await writeFile(tmp, JSON.stringify({ ...flow, info }), { mode: 0o600 })
  await rename(tmp, file)
  return info
}
export function thumbnail(bytes: Buffer) {
  const im = decode(bytes)
  const ratio = Math.min(1, 224 / Math.max(im.width, im.height))
  const width = Math.max(1, Math.round(im.width * ratio)),
    height = Math.max(1, Math.round(im.height * ratio))
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = 4 * (Math.floor(y / ratio) * im.width + Math.floor(x / ratio))
      data.set(im.data.subarray(i, i + 4), 4 * (y * width + x))
    }
  return encode({ width, height, data }).toString('base64')
}
