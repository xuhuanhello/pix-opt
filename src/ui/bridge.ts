import { App } from '@modelcontextprotocol/ext-apps'
import { VERSION, type Preset } from '../style'
import type { ProfileDraft } from '../protocol'
import type { Node, View } from '../graph'
import type { Flow } from '../flows'
import type { Library } from '../library'

export type Source = { name: string; data: string }
export type Profile = ProfileDraft & {
  ready: boolean
  version: string
  hasKey: boolean
}
export type Snapshot = {
  session: string
  home: boolean
  dirty: boolean
  flow: Flow['info'] | null
  epoch: number
  revision: number
  tick: number
  active: string
  nodes?: Node[]
  views: Record<string, View>
  conflict?: boolean
}
export type Workspace = Snapshot & {
  library: Library
  nodes: Node[]
  base: Preset
  presets: Preset[]
  profiles: Profile[]
  autosaveSeconds: number
  config: string
  output: string
  warning?: string
}
let app: App | undefined,
  session = ''
const local =
  location.protocol === 'http:' &&
  location.hostname === '127.0.0.1' &&
  /^\/r\/[a-f0-9]+\/$/.test(location.pathname)
export function start(load: () => void, fail: (msg: string) => void) {
  if (local) {
    load()
    return
  }
  const instance = (app = new App({ name: 'pix-opt', version: VERSION }, {}, { autoResize: false }))
  instance.ontoolresult = (params) => {
    const content = params.content?.find((c) => c.type === 'text')
    const id =
      params._meta?.session ?? (content?.type === 'text' ? JSON.parse(content.text)?.session : undefined)
    if (typeof id === 'string' && session !== id) {
      session = id
      load()
    }
  }
  instance.connect().catch((e) => fail(e.message))
}
export async function rpc(request: Record<string, unknown>) {
  if (local) {
    const res = await fetch('./rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
    if (!res.headers.get('Content-Type')?.includes('application/json'))
      throw Error('工作台连接已失效，请重新打开')
    const data = await res.json()
    if (!res.ok) throw Error(data.error || '操作失败')
    return data
  }
  const result = await app!.callServerTool(
    { name: 'editor_ui', arguments: { session, request } },
    { timeout: 210000 },
  )
  if (result.isError) {
    const msg = result.content.find((c) => c.type === 'text')
    let error = msg?.type === 'text' ? msg.text : '操作失败'
    try {
      error = JSON.parse(error).error || error
    } catch {}
    throw Error(error)
  }
  return result._meta?.data as any
}
/** Tells the host which node the user is looking at, so "this one" means the same to the agent. */
export function context(w: Workspace) {
  if (!app) return
  const node = w.nodes.find((n) => n.id === w.active),
    view = w.views[w.active]
  const compact = {
    session: w.session,
    flow: w.flow,
    home: w.home,
    revision: w.revision,
    name: view?.name,
    ...(node?.kind === 'tidy' ? { settings: node.settings, edits: node.edits.length } : {}),
    output: view?.report?.output,
    canvas: w.nodes.map((n) => ({ id: n.id, kind: n.kind, name: w.views[n.id]?.name })),
  }
  void app.updateModelContext({ content: [{ type: 'text', text: JSON.stringify(compact) }] }).catch(() => {})
}
export async function fileData(file: File): Promise<Source> {
  if (file.size > 16 * 1024 * 1024) throw Error('单张文件上限 16 MiB')
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
  return { name: file.name, data }
}
export const url = (data?: string) =>
  'data:image/' + (data?.startsWith('/9j') ? 'jpeg' : 'png') + ';base64,' + data
