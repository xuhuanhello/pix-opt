import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { Session, html } from './workbench'
import { prepareImages } from './commands'
import { catalog } from './library'
import { batch, style } from './jobs'
import { presetSchema, VERSION } from './style'

const uri = 'ui://pix-opt/editor.html',
  mimeType = 'text/html;profile=mcp-app'
const api = new Server({ name: 'pix-opt', version: VERSION }, { capabilities: { tools: {}, resources: {} } })
const sessions = new Map<string, Session>()
const resource = { uri, name: 'Pix Opt', mimeType, description: '像素美术工作台' }
api.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [resource] }))
api.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
  if (params.uri !== uri) throw Error('Unknown resource')
  return {
    contents: [
      {
        uri,
        mimeType,
        text: await html(),
        _meta: {
          ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
          'openai/ui': {
            preferredDisplayMode: 'fullscreen',
            availableDisplayModes: ['fullscreen', 'inline'],
          },
        },
      },
    ],
  }
})
const string = { type: 'string' },
  directory = { ...string, description: 'Absolute local output directory. Files are never overwritten.' }
const id = {
  session: { ...string, description: 'ID of an active editor' },
  revision: {
    type: 'integer',
    description: 'Expected current revision. Required when changing or saving a live session.',
  },
}
const basic = {
  ...id,
  input: { ...string, description: 'Absolute PNG/JPEG path' },
  preset: { ...string, description: 'mech, refine, auto, or absolute JSON, GPL or HEX path' },
  settings: {
    type: 'object',
    description:
      'Partial preset. grid auto/original/recover/size; width, height, alpha, background keep/edge, maxColors 2..20, palette and locked hex arrays, outline parts/outer/keep, trimDouble, refine, blackSeams, tones 1..3, noise off/review/clean, island 1..48.',
  },
  edits: {
    type: 'array',
    items: { type: 'object' },
    description:
      'Replace image-only edits with {x,y,op,color?} entries. op protect, paint, erase, cut, fill.',
  },
}
const editor = { ...basic, reference: { ...string, description: 'Optional local reference image' } }
function tool(
  name: string,
  description: string,
  properties: Record<string, object>,
  required: string[] = [],
  write = false,
): Tool {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint: !write, destructiveHint: false, openWorldHint: false },
  }
}
const tools: Tool[] = [
  {
    ...tool(
      'show_editor',
      'Open Pix Opt in the thread panel. Pass {} for the workflow library or an image to start directly on the canvas.',
      editor,
    ),
    _meta: { ui: { resourceUri: uri }, 'openai/ui': { entrypoints: [{ type: 'thread' }] } },
  },
  tool(
    'open_workbench',
    'Start a private loopback fallback for the right Codex browser. Keep its URL private.',
    editor,
  ),
  tool(
    'analyze',
    'Inspect the image and processing report, or read the current session without changing it.',
    { session: id.session, input: basic.input, preset: basic.preset, settings: basic.settings },
  ),
  tool(
    'preview',
    'Change the active tidy node and synchronize the canvas. The active node is the one the user last selected. Existing session edits require its revision. A new input is added beside the others. An image is returned to the model only with includeImage.',
    { ...basic, includeImage: { type: 'boolean' } },
  ),
  tool(
    'inspect_pixels',
    'Read a node at integer zoom with a 1px grid. Returns a PNG crop and exact RGBA. Use 0-based x,y. For a comparison inspect its a and b inputs at the same location.',
    {
      session: id.session,
      node: string,
      x: { type: 'integer' },
      y: { type: 'integer' },
      zoom: { type: 'integer' },
      span: { type: 'integer' },
    },
    ['session', 'node', 'x', 'y'],
  ),
  tool(
    'nodes',
    'List installed Pix Opt templates and algorithms, or check one by id. Does not run code.',
    { action: string, id: string },
    ['action'],
  ),
  tool(
    'canvas',
    'Inspect nodes, links, metrics and revision. With revision, apply atomic ops. add requires node {id,kind,input?,settings?,a?,b?,path?}. Image path must be absolute. pixelize uses the source locally unless provider is set. Use addTemplate(template,id,input?,provider?) with a template ID from nodes. Omit provider to match a local profile, or explicitly pass an empty string for local pixelization. Other ops: move(id,x,y), connect(from,to,port), disconnect(to,port), detach(id) removes links, remove(id), tune(id,settings) for tidy or pixelize, brief(id,provider?,prompt?,params?) for model or pixelize, select(id) for tidy. Ports input/a/b. No model calls.',
    { ...id, ops: { type: 'array', items: { type: 'object' } } },
    ['session'],
    true,
  ),
  tool(
    'flows',
    'List local workflows, or use new, save, open, home, copy, rename, archive, restore with revision. open, copy, rename, archive and restore take id. Switching saves edits first. No model calls.',
    { ...id, action: string, id: string, title: string },
    ['session', 'action'],
    true,
  ),
  tool(
    'save_preset',
    'Save category colors and rules, excluding image-specific edits.',
    { ...id, directory, name: string },
    ['session', 'revision', 'directory'],
    true,
  ),
  tool(
    'export_png',
    'Write a PNG for the given revision. Pass node for a specific image, tidy, pixelize or model result. Tidy and pixelize also write a JSON report.',
    { ...id, directory, node: string },
    ['session', 'revision', 'directory'],
    true,
  ),
  tool(
    'batch',
    'Process one directory with a fixed shared preset. No recursion.',
    { input: string, directory, preset: basic.preset, settings: basic.settings },
    ['input', 'directory'],
    true,
  ),
  {
    ...tool(
      'editor_ui',
      'Private editor transport. Only the embedded app calls this.',
      { session: string, request: { type: 'object' } },
      ['session', 'request'],
      true,
    ),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
]
api.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
const absolute = (value: unknown) => {
  const path = z.string().parse(value)
  if (!isAbsolute(path)) throw Error('需要本机绝对路径')
  return path
}
function find(id: unknown) {
  const s = sessions.get(z.string().parse(id))
  if (!s) throw Error('工作台已关闭，请重新打开')
  sessions.delete(s.id)
  sessions.set(s.id, s)
  return s
}
function add(s: Session) {
  if (sessions.size >= 8) {
    const first = sessions.values().next().value!
    first.close()
    sessions.delete(first.id)
  }
  sessions.set(s.id, s)
}
async function options(args: any) {
  const p = args.preset
    ? await style(['mech', 'refine', 'auto'].includes(args.preset) ? args.preset : absolute(args.preset))
    : undefined
  return { ...p, ...z.record(z.string(), z.unknown()).parse(args.settings ?? {}) }
}
const textResult = (x: any) => ({ content: [{ type: 'text' as const, text: JSON.stringify(x) }] })
api.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  try {
    const a = params.arguments ?? {},
      n = params.name
    const spec = tools.find((t) => t.name === n)
    if (!spec || Object.keys(a).some((k) => !Object.hasOwn(spec.inputSchema.properties!, k)))
      throw Error('无效工具或参数')
    if (n === 'editor_ui') return { content: [], _meta: { data: await find(a.session).rpc(a.request) } }
    if (n === 'nodes') return textResult(await catalog(a.action, a.id))
    if (n === 'batch') {
      const p = presetSchema.parse(await options(a))
      if (!p.palette.length) throw Error('批量处理前需保存类别色卡')
      return textResult(await batch(absolute(a.input), absolute(a.directory), p))
    }
    const s = a.session ? find(a.session) : new Session()
    if (n === 'inspect_pixels') {
      if (!a.session) throw Error('缺少 session')
      const { area, png } = await s.inspectNode(z.string().parse(a.node), a)
      return {
        content: [
          ...textResult(area).content,
          { type: 'image' as const, mimeType: 'image/png', data: png.toString('base64') },
        ],
      }
    }
    if (n === 'canvas' || n === 'flows') {
      if (!a.session) throw Error('缺少 session')
      const v = z.number().int().optional().parse(a.revision)
      if (n === 'flows') return textResult(await s.flows(a, v))
      const ops = await prepareImages(
        a.ops,
        (file) => s.rpc({ op: 'asset', file }) as Promise<{ id: string }>,
      )
      return textResult(await s.canvas(ops, v))
    }
    if (n === 'export_png' || n === 'save_preset') {
      if (!a.session) throw Error('缺少 session')
      const v = z.number().int().parse(a.revision)
      return textResult(
        n === 'export_png'
          ? await s.export(v, absolute(a.directory), z.string().optional().parse(a.node))
          : { path: await s.saveStyle(v, absolute(a.directory), z.string().optional().parse(a.name)) },
      )
    }
    if (n === 'analyze' && a.session && (a.input || a.settings || a.preset))
      throw Error('请使用 preview 更新现有工作台')
    if (!a.session || a.input || a.settings || a.edits || a.preset || a.reference) {
      const v = a.session ? z.number().int().parse(a.revision) : 0
      await s.load(
        a.input ? absolute(a.input) : undefined,
        a.reference ? absolute(a.reference) : undefined,
        await options(a),
        a.edits,
        v,
      )
    }
    if (!s.source && ['analyze', 'preview'].includes(n)) throw Error('请指定输入图片')
    if (!a.session) add(s)
    if (n === 'open_workbench')
      return textResult({ url: await s.serve(), session: s.id, revision: s.revision })
    const summary = s.summary()
    if (n === 'show_editor')
      return {
        ...textResult({ session: s.id, revision: s.revision, name: summary.name }),
        _meta: { session: s.id },
      }
    if (n === 'preview' && a.includeImage === true)
      return {
        content: [
          ...textResult(summary).content,
          { type: 'image' as const, mimeType: 'image/png', data: s.result!.png },
        ],
      }
    return textResult(summary)
  } catch (err: any) {
    return {
      isError: true,
      ...textResult({ error: (err.issues?.[0]?.message || err.message || '处理失败').slice(0, 400) }),
    }
  }
})
api.onclose = () => {
  for (const s of sessions.values()) s.close()
}
await api.connect(new StdioServerTransport())
