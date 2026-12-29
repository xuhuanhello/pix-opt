import { z } from 'zod'
import { presetSchema, editSchema, type Edit, type Preset, type Report } from './style'

// The canvas graph. The session and the UI both import these rules, so a node, a link and a
// placement mean the same thing on either side.
export const MAX_NODES = 60
export const MAX_DRAWN = 5
export const WIDTH = 240
export const GAP = 84
export const PROMPT = '整理成清晰的像素美术，保持角色原姿态、构图和配色。外轮廓一格，保护眼睛和图案。'
export const PIXEL_PROMPT =
  '将参考图转成像素立绘。保持剪影、姿态、配色和透明区域。用连续的像素阶梯、清晰的单格轮廓和每个面 1–3 级明暗，保留眼神与标志性细节。避免渐变、抗锯齿、抖色和散点。'
export const pixelDefaults = presetSchema.parse({
  name: '像素化',
  grid: 'size',
  width: 307,
  height: 500,
  palette: [],
  refine: true,
})

const link = z.string().max(40).default('')
const generator = {
  input: link,
  // In a pixelize node an empty provider uses the source directly.
  provider: z.string().max(64).default(''),
  pick: z.string().max(80).default(''),
  params: z
    .object({
      model: z.string().max(128).optional(),
      size: z.string().max(16).optional(),
      aspect: z.string().max(8).optional(),
      count: z.number().int().min(1).max(3).optional(),
    })
    .strict()
    .optional(),
}
const base = {
  id: z.string().min(1).max(40),
  x: z.number(),
  y: z.number(),
  w: z.number().min(180).max(900).default(WIDTH),
}
export const nodeSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('image'), asset: z.string().min(1).max(80) }).strict(),
  z
    .object({
      ...base,
      kind: z.literal('tidy'),
      input: link,
      settings: presetSchema,
      edits: editSchema.array().max(20000).default([]),
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal('model'),
      ...generator,
      prompt: z.string().max(4000).default(PROMPT),
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal('pixelize'),
      ...generator,
      prompt: z.string().max(4000).default(PIXEL_PROMPT),
      settings: z
        .preprocess(
          (fields) => (fields && typeof fields === 'object' ? { ...pixelDefaults, ...fields } : fields),
          presetSchema,
        )
        .default(pixelDefaults),
    })
    .strict(),
  z.object({ ...base, kind: z.literal('compare'), a: link, b: link }).strict(),
])
export type Node = z.output<typeof nodeSchema>
export type Kind = Node['kind']
export type Port = 'input' | 'a' | 'b'
export type Of<K extends Kind> = Extract<Node, { kind: K }>
export type GeneratorNode = Of<'model' | 'pixelize'>
export const isGenerator = (node: Node): node is GeneratorNode =>
  node.kind === 'model' || node.kind === 'pixelize'
export const isResult = (node: Node): node is Of<'tidy' | 'pixelize'> =>
  node.kind === 'tidy' || node.kind === 'pixelize'
export type Comparison = NonNullable<Report['comparison']>
export type View = {
  state: 'ready' | 'busy' | 'idle' | 'error'
  tick: number
  name?: string
  image?: string
  width?: number
  height?: number
  message?: string
  report?: Report
  comparison?: Comparison
  drawn?: string[]
  current?: string
  working?: boolean
}

export const newId = () => Math.random().toString(36).slice(2, 12)
export const portsOf = (kind: Kind): Port[] =>
  kind === 'image' ? [] : kind === 'compare' ? ['a', 'b'] : ['input']
export const hasOutput = (kind: Kind) => kind !== 'compare'
export function linkOf(node: Node, port: Port) {
  if (node.kind === 'image') return ''
  if (node.kind === 'compare') return port === 'input' ? '' : node[port]
  return port === 'input' ? node.input : ''
}
export const parents = (node: Node) =>
  portsOf(node.kind)
    .map((port) => linkOf(node, port))
    .filter(Boolean)
export const find = <K extends Kind>(nodes: Node[], id: string, kind: K) =>
  nodes.find((n): n is Of<K> => n.id === id && n.kind === kind)

/** Upstream nodes first. Throws when the links form a loop. */
export function ordered(nodes: Node[]) {
  const byId = new Map(nodes.map((n) => [n.id, n])),
    done = new Set<string>(),
    open = new Set<string>(),
    out: Node[] = []
  const visit = (node: Node) => {
    if (done.has(node.id)) return
    if (open.has(node.id)) throw Error('连线不能绕成一圈')
    open.add(node.id)
    for (const id of parents(node)) if (byId.has(id)) visit(byId.get(id)!)
    open.delete(node.id)
    done.add(node.id)
    out.push(node)
  }
  nodes.forEach(visit)
  return out
}
/** The node and everything it is made from. */
export function chain(nodes: Node[], id: string) {
  const byId = new Map(nodes.map((n) => [n.id, n])),
    seen = new Set<string>(),
    todo = [id]
  while (todo.length) {
    const node = byId.get(todo.pop()!)
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    todo.push(...parents(node))
  }
  return nodes.filter((n) => seen.has(n.id))
}
export const rootOf = (nodes: Node[], id: string) =>
  chain(nodes, id).find((n): n is Of<'image'> => n.kind === 'image')

export function plug(node: Node, port: Port, from: string): Node {
  if (node.kind === 'image') return node
  if (node.kind === 'compare') return port === 'input' ? node : { ...node, [port]: from }
  return port === 'input' ? { ...node, input: from } : node
}
export const canConnect = (nodes: Node[], from: string, to: string) => {
  const a = nodes.find((n) => n.id === from),
    b = nodes.find((n) => n.id === to)
  return (
    !!a && !!b && hasOutput(a.kind) && portsOf(b.kind).length > 0 && !chain(nodes, from).some((n) => n === b)
  )
}
export const connect = (nodes: Node[], from: string, to: string, port: Port) =>
  canConnect(nodes, from, to) ? nodes.map((n) => (n.id === to ? plug(n, port, from) : n)) : nodes
export const disconnect = (nodes: Node[], to: string, port: Port) =>
  nodes.map((n) => (n.id === to ? plug(n, port, '') : n))
export function remove(nodes: Node[], ids: Set<string>) {
  return nodes
    .filter((n) => !ids.has(n.id))
    .map((n) => portsOf(n.kind).reduce((m, port) => (ids.has(linkOf(m, port)) ? plug(m, port, '') : m), n))
}

// A card is never taller than this, so placement needs no knowledge of the picture inside.
export const bulk = (w: number) => Math.ceil(w * 1.25) + 72
export function freeSpot(nodes: Node[], x: number, y: number, w = WIDTH, h = bulk(w)) {
  for (;;) {
    const hit = nodes.find(
      (n) => x < n.x + n.w + 24 && n.x < x + w + 24 && y < n.y + bulk(n.w) && n.y < y + h,
    )
    if (!hit) return { x, y }
    y = hit.y + bulk(hit.w) + 24
  }
}
type Draft = Node extends infer N ? (N extends Node ? Omit<N, 'id' | 'x' | 'y' | 'w'> : never) : never
/** Adds a node right of what feeds it, or below the other pictures when nothing does. */
export function add(nodes: Node[], draft: Draft, at?: { x: number; y: number }) {
  const id = newId()
  const made = { ...draft, id, w: WIDTH, x: 0, y: 0 } as Node
  const from = parents(made)
    .map((p) => nodes.find((n) => n.id === p))
    .filter((n) => !!n)
  const wanted =
    at ??
    (from.length
      ? { x: Math.max(...from.map((n) => n.x + n.w)) + GAP, y: from.at(-1)!.y }
      : { x: nodes.length ? Math.min(...nodes.map((n) => n.x)) : 0, y: 0 })
  return { id, nodes: [...nodes, { ...made, ...freeSpot(nodes, wanted.x, wanted.y) }] }
}
export const addTidy = (nodes: Node[], input: string, settings: Preset, at?: { x: number; y: number }) =>
  add(nodes, { kind: 'tidy', input, settings, edits: [] }, at)
/** A picture and its tidied result, side by side in the first row that has room for both. */
export function addPicture(
  nodes: Node[],
  asset: string,
  settings: Preset,
  at?: { x: number; y: number },
  edits: Edit[] = [],
) {
  const x = at?.x ?? (nodes.length ? Math.min(...nodes.map((n) => n.x)) : 0)
  const row = freeSpot(nodes, x, at?.y ?? 0, 2 * WIDTH + GAP, bulk(WIDTH))
  const image = add(nodes, { kind: 'image', asset }, row)
  return add(image.nodes, { kind: 'tidy', input: image.id, settings, edits })
}
/** A model drawing of the same source, tidied to the size and colors of the given result. */
export function addRedraw(nodes: Node[], tidy: Of<'tidy'>, report: Report, provider = '', prompt = PROMPT) {
  const model = add(nodes, { kind: 'model', input: tidy.input, provider, prompt, pick: '' }, tidy)
  const { width, height } = report.output
  const settings = { ...tidy.settings, grid: 'size' as const, width, height, palette: report.palette }
  const made = addTidy(model.nodes, model.id, settings)
  return { nodes: made.nodes, model: model.id, tidy: made.id }
}
/**
 * Changes the rules of a tidy node. Hand edits are pixel positions in palette colors: a new pixel
 * grid drops them all, a smaller palette drops the strokes whose color is gone.
 */
export function retune(node: Of<'tidy'>, patch: Partial<Preset>): Of<'tidy'> {
  const settings = { ...node.settings, ...patch }
  const moved = (['grid', 'width', 'height', 'background'] as const).some(
    (k) => settings[k] !== node.settings[k],
  )
  const colors = new Set([...settings.palette, ...(settings.outline === 'keep' ? [] : ['#000000'])])
  const edits = moved
    ? []
    : patch.palette && settings.palette.length
      ? node.edits.filter((e) => !e.color || colors.has(e.color))
      : node.edits
  return { ...node, settings, edits }
}
