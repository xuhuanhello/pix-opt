import { z } from 'zod'
import {
  add,
  canConnect,
  connect,
  disconnect,
  isGenerator,
  linkOf,
  plug,
  portsOf,
  remove,
  retune,
  nodeSchema,
  type Node,
} from './graph'
import { presetSchema, type Preset } from './style'
import { basename, isAbsolute } from 'node:path'
import { input } from './jobs'
import { library, lookup } from './library'
import { expand } from './templates'
import { publicProviders } from './providers'

const id = z.string().min(1).max(40)
const port = z.enum(['input', 'a', 'b'])
const commands = z
  .discriminatedUnion('op', [
    z.object({ op: z.literal('add'), node: z.record(z.string(), z.unknown()) }),
    z.object({
      op: z.literal('addTemplate'),
      template: z.string().min(1).max(48),
      id,
      input: id.optional(),
      provider: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
    }),
    z.object({ op: z.literal('move'), id, x: z.number(), y: z.number() }),
    z.object({ op: z.literal('tune'), id, settings: z.record(z.string(), z.unknown()) }),
    z.object({
      op: z.literal('brief'),
      id,
      provider: z.string().optional(),
      prompt: z.string().optional(),
      params: z.record(z.string(), z.unknown()).optional(),
    }),
    z.object({ op: z.literal('connect'), from: id, to: id, port }),
    z.object({ op: z.literal('disconnect'), to: id, port }),
    z.object({ op: z.literal('detach'), id }),
    z.object({ op: z.literal('remove'), id }),
    z.object({ op: z.literal('select'), id }),
  ])
  .array()
  .max(120)

// Only the CLI and stdio MCP caller can supply filesystem paths. The browser accepts asset ids.
export async function prepareImages(
  ops: unknown,
  upload: (file: { name: string; data: string }) => Promise<{ id: string }>,
) {
  if (ops === undefined) return
  const list = commands.parse(ops)
  for (const c of list)
    if (c.op === 'add' && c.node.kind === 'image' && c.node.path !== undefined) {
      const path = z.string().parse(c.node.path)
      if (!isAbsolute(path)) throw Error('图片需要本机绝对路径')
      const file = { name: basename(path), data: (await input(path)).toString('base64') }
      c.node.asset = (await upload(file)).id
      delete c.node.path
    }
  return list
}

// Materialize templates before the atomic graph edit, without persisting a dependency on the library.
export async function expandTemplates(ops: unknown) {
  const list = commands.parse(ops)
  if (!list.some((c) => c.op === 'addTemplate')) return { list }
  const catalog = await library()
  const profiles = await publicProviders()
  const templates: { id: string; template: string; version: string }[] = []
  const expanded = list.map((c) => {
    if (c.op !== 'addTemplate') return c
    const t = lookup(catalog, c.template)
    if (!('node' in t)) throw Error('算法需要单独确认运行')
    const node = expand(t, profiles, c.input ?? '', c.provider)
    templates.push({ id: c.id, template: t.id, version: t.version })
    const { x, y, ...fields } = node
    return {
      op: 'add',
      node: {
        ...fields,
        id: c.id,
        ...(c.x !== undefined ? { x: c.x } : {}),
        ...(c.y !== undefined ? { y: c.y } : {}),
      },
    }
  })
  return { list: expanded, templates }
}
export function editGraph(nodes: Node[], active: string, base: Preset, ops: unknown) {
  const get = (id: string) => {
    const n = nodes.find((n) => n.id === id)
    if (!n) throw Error('没有节点 ' + id)
    return n
  }
  for (const c of commands.parse(ops)) {
    if (c.op === 'addTemplate') throw Error('模板尚未展开')
    if (c.op === 'add') {
      const n = nodeSchema.parse({
        x: 0,
        y: 0,
        ...c.node,
        ...(c.node.kind === 'tidy' ? { settings: c.node.settings ?? base } : {}),
      })
      for (const p of portsOf(n.kind)) if (linkOf(n, p)) get(linkOf(n, p))
      const placed = add(nodes, n).nodes.at(-1)!
      nodes = [...nodes, { ...n, x: Number(c.node.x ?? placed.x), y: Number(c.node.y ?? placed.y) }]
      if (n.kind === 'tidy') active = n.id
    } else if (c.op === 'connect' || c.op === 'disconnect') {
      if (!portsOf(get(c.to).kind).includes(c.port)) throw Error('输入端口不匹配')
      if (c.op === 'connect') {
        if (!canConnect(nodes, c.from, c.to)) throw Error('连线无效或形成循环')
        nodes = connect(nodes, c.from, c.to, c.port)
      } else nodes = disconnect(nodes, c.to, c.port)
    } else {
      const n = get(c.id)
      if (c.op === 'move') nodes = nodes.map((m) => (m === n ? { ...m, x: c.x, y: c.y } : m))
      if (c.op === 'remove') nodes = remove(nodes, new Set([c.id]))
      if (c.op === 'detach')
        nodes = nodes.map((m) =>
          portsOf(m.kind).reduce((a, p) => (m === n || linkOf(a, p) === c.id ? plug(a, p, '') : a), m),
        )
      if (c.op === 'brief') {
        if (!isGenerator(n)) throw Error('请选择像素化或重画节点')
        const {
          provider = n.provider,
          prompt = n.prompt,
          params = provider === n.provider ? n.params : undefined,
        } = c
        const next = nodeSchema.parse({ ...n, provider, prompt, params })
        nodes = nodes.map((m) => (m === n ? next : m))
      } else if (c.op === 'tune' && n.kind === 'pixelize') {
        const settings = presetSchema.parse({ ...n.settings, ...c.settings })
        nodes = nodes.map((m) => (m === n ? { ...n, settings } : m))
      } else if (c.op === 'select' || c.op === 'tune') {
        if (n.kind !== 'tidy') throw Error('请选择整理节点')
        active = n.id
        if (c.op === 'tune') {
          const patch = presetSchema.parse({ ...n.settings, ...c.settings })
          nodes = nodes.map((m) => (m === n ? retune(n, patch) : m))
        }
      }
    }
  }
  return { nodes, active }
}
