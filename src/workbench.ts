import { createServer, type Server } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import {
  checkImage,
  exportDir,
  fingerprint,
  input,
  outputStem,
  run,
  save,
  savePreset,
  safeStem,
  unique,
  workdir,
} from './jobs'
import {
  compare,
  configPath,
  publicProviders,
  preferences,
  writeProvider,
  discover,
  saveInterval,
} from './providers'
import { defaults, presetSchema, editSchema, type Preset, type Result } from './style'
import { decode, encode, packed } from './pixels'
import { flowRequest, listFlows, readFlow, readAsset, newFlow, saveFlow, thumbnail, type Flow } from './flows'
import { editGraph, expandTemplates } from './commands'
import { library, lookup, saveTemplate, type Library } from './library'
import { runAlgorithm } from './algorithm'
import { inspect } from './inspect'
import {
  MAX_DRAWN,
  MAX_NODES,
  add,
  addPicture,
  addRedraw,
  chain,
  find,
  hasOutput,
  isGenerator,
  isResult,
  linkOf,
  nodeSchema,
  ordered,
  parents,
  plug,
  portsOf,
  rootOf,
  type Comparison,
  type Node,
  type Of,
  type View,
} from './graph'

export const html = () => readFile(new URL('./ui.html', import.meta.url), 'utf8')
type Picture = { bytes: Buffer; name: string }
type Asset = Picture & { width: number; height: number }
type Look = Omit<View, 'tick'>
export type Drawing = { provider: string; endpoint: string; profileVersion?: string; prompt: string }
const MAX_ASSETS = 512 * 1024 * 1024
const MAX_RESULTS = 2 * MAX_NODES
const picture = async (path: string) => ({ bytes: await input(path), name: basename(path) })
function measure(ref: Picture, bytes: Buffer): Comparison {
  const a = decode(ref.bytes),
    b = decode(bytes)
  const sameSize = a.width === b.width && a.height === b.height
  if (!sameSize) return { name: ref.name, sameSize }
  const original = packed(a, 128),
    out = packed(b)
  let mask = 0,
    colors = 0,
    overlap = 0
  for (let i = 0; i < out.length; i++) {
    if (out[i] < 0 !== original[i] < 0) mask++
    else if (out[i] >= 0) {
      overlap++
      if (out[i] !== original[i]) colors++
    }
  }
  return { name: ref.name, sameSize, mask, colors, overlap }
}
function upload(file: any): Picture {
  const bytes = checkImage(Buffer.from(z.string().max(23_000_000).parse(file.data), 'base64'))
  return { bytes, name: basename(z.string().min(1).max(255).parse(file.name)) }
}
async function savedPresets() {
  const dir = join(workdir(), 'presets')
  const names = await readdir(dir).catch(() => [])
  const all = await Promise.all(
    names
      .filter((f) => f.endsWith('.json'))
      .slice(0, 60)
      .map(async (f) => {
        try {
          return presetSchema.parse(JSON.parse(await readFile(join(dir, f), 'utf8')))
        } catch {
          return undefined
        }
      }),
  )
  return all.filter((p) => !!p)
}
// Moving or resizing a card changes no picture, so it must not expire a revision.
const essence = (nodes: Node[], active: string) =>
  JSON.stringify([active, nodes.map(({ x, y, w, ...rest }) => rest)])

export class Session {
  private catalog?: Library
  readonly id = randomUUID()
  revision = 0
  nodes: Node[] = []
  /** The tidy node that tools without a node argument read and change. */
  active = ''
  private base: Preset = defaults
  private tick = 0
  private listed = 0
  private views = new Map<string, View>()
  private assets = new Map<string, Asset>()
  private drawn = new Map<string, { asset: string; provider: string }[]>()
  private working = new Set<string>()
  private drawErrors = new Map<string, string>()
  private results = new Map<string, Result | Error>()
  private measured = new Map<string, Comparison>()
  private draining = false
  private waiting: (() => void)[] = []
  private server?: Server
  private url?: string
  private flow: Flow['info'] | null = null
  private home = true
  private dirty = false
  private switching = false
  private epoch = 0

  check(revision: number) {
    if (revision !== this.revision) throw Error('预览已变化，请同步后再操作')
  }
  get source(): Picture | undefined {
    return this.origin(this.active)?.asset
  }
  get result(): Result | undefined {
    return this.resultOf(this.active)
  }
  resultOf(id: string): Result | undefined {
    const view = this.views.get(id)
    const made = view?.state === 'ready' && view.image ? this.results.get(view.image) : undefined
    if (!made || made instanceof Error) return
    const against = this.comparedWith(id)
    const comparison = against && this.views.get(against.id)?.comparison
    return comparison ? { ...made, report: { ...made.report, comparison } } : made
  }
  /** The compare node that measures this result against another picture. */
  private comparedWith(id: string) {
    return this.nodes.findLast((n): n is Of<'compare'> => n.kind === 'compare' && n.b === id && !!n.a)
  }
  /** The picture a result started from, and the service that drew it last. */
  private origin(id: string) {
    const drawings = ordered(chain(this.nodes, id)).flatMap((n) =>
      n.kind === 'model' || (n.kind === 'pixelize' && n.provider) ? (this.drawingOf(n) ?? []) : [],
    )
    // Drawings outlive the picture they were made from, so the first one stands in for it.
    const key = rootOf(this.nodes, id)?.asset ?? drawings[0]?.asset,
      asset = key && this.assets.get(key)
    return asset ? { asset, provider: drawings.at(-1)?.provider } : undefined
  }
  private drawingOf(node: Of<'model' | 'pixelize'>) {
    const all = this.drawn.get(node.id) ?? []
    return all.find((d) => d.asset === node.pick) ?? all.at(-1)
  }
  private bytesOf(key: string) {
    const made = this.results.get(key)
    if (made && !(made instanceof Error)) return Buffer.from(made.png, 'base64')
    const asset = this.assets.get(key)
    if (!asset) throw Error('图片已过期，请重新导入')
    return asset.bytes
  }
  private keep(file: Picture) {
    const { width, height } = decode(file.bytes)
    const id = fingerprint(Buffer.concat([file.bytes, Buffer.from(file.name)]))
    this.assets.delete(id)
    this.assets.set(id, { ...file, width, height })
    const used = new Set([
      id,
      ...this.nodes.map((n) => (n.kind === 'image' ? n.asset : '')),
      ...[...this.drawn.values()].flat().map((d) => d.asset),
    ])
    let total = 0
    for (const a of this.assets.values()) total += a.bytes.length
    for (const [key, a] of this.assets) {
      if (total <= MAX_ASSETS) break
      if (used.has(key)) continue
      this.assets.delete(key)
      total -= a.bytes.length
    }
    return id
  }

  // What a node shows, worked out only from its inputs and finished work.
  private look(node: Node): Look {
    if (node.kind === 'image') {
      const { name, width, height } = this.assets.get(node.asset)!
      return { state: 'ready', image: node.asset, name, width, height }
    }
    if (node.kind === 'compare') {
      const a = this.views.get(node.a),
        b = this.views.get(node.b)
      const shape = { width: (b ?? a)?.width, height: (b ?? a)?.height }
      if (!a || !b) return { state: 'idle', message: '接入两张图片', ...shape }
      if (a.state === 'busy' || b.state === 'busy') return { state: 'busy', ...shape }
      if (!a.image || !b.image || a.state !== 'ready' || b.state !== 'ready')
        return { state: 'idle', message: '等待上一步', ...shape }
      const key = a.image + b.image,
        name = find(this.nodes, node.a, 'tidy') ? '本地整理' : a.name!
      if (!this.measured.has(key))
        this.measured.set(
          key,
          a.width === b.width && a.height === b.height
            ? measure({ name, bytes: this.bytesOf(a.image) }, this.bytesOf(b.image))
            : { name, sameSize: false },
        )
      return { state: 'ready', comparison: this.measured.get(key), ...shape }
    }
    const up = this.views.get(node.input)
    if (node.kind === 'model' || (node.kind === 'pixelize' && node.provider)) {
      const drawing = this.drawingOf(node),
        asset = drawing && this.assets.get(drawing.asset),
        error = this.drawErrors.get(node.id)
      const extra = {
        drawn: (this.drawn.get(node.id) ?? []).map((d) => d.asset),
        current: drawing?.asset,
        working: this.working.has(node.id),
      }
      if (!asset)
        return {
          state: error ? 'error' : 'idle',
          message: error ?? (up ? '还没有生成' : '接入一张图片'),
          name: up?.name,
          width: up?.width,
          height: up?.height,
          ...extra,
        }
      const { width, height } = asset
      if (node.kind === 'pixelize') {
        const result = this.rendered(node, { state: 'ready', image: drawing.asset, name: drawing.provider })
        return { ...result, ...extra, message: result.message || error }
      }
      // A failed retry must not invalidate the previously selected image or its downstream nodes.
      return {
        state: 'ready',
        image: drawing.asset,
        name: drawing.provider,
        width,
        height,
        message: error,
        ...extra,
      }
    }
    return this.rendered(node, up)
  }
  private rendered(node: Of<'tidy' | 'pixelize'>, up?: Look): Look {
    if (!up) return { state: 'idle', message: '接入一张图片' }
    if (up.state === 'error' || up.state === 'idle')
      return { state: 'idle', message: '等待上一步', name: up.name, width: up.width, height: up.height }
    const image = up.state === 'ready' && up.image ? this.keyOf(node, up.image) : '',
      made = this.results.get(image)
    if (made instanceof Error) return { state: 'error', message: made.message, name: up.name }
    if (made) {
      const { width, height } = made.report.output
      return { state: 'ready', image, name: up.name, width, height, report: made.report }
    }
    const last = this.views.get(node.id)
    return {
      state: 'busy',
      name: up.name,
      image: last?.image,
      width: last?.width,
      height: last?.height,
      report: last?.report,
    }
  }
  private keyOf(node: Of<'tidy' | 'pixelize'>, image: string) {
    const rules = JSON.stringify([
      image,
      { ...node.settings, name: '' },
      node.kind === 'tidy' ? node.edits : [],
    ])
    return fingerprint(Buffer.from(rules))
  }
  private derive() {
    const live = new Set(this.nodes.map((n) => n.id))
    for (const id of this.views.keys()) if (!live.has(id)) this.views.delete(id)
    for (const id of this.drawErrors.keys()) if (!live.has(id)) this.drawErrors.delete(id)
    const plain = ({ report, tick, ...view }: Look & { tick?: number }) => JSON.stringify(view)
    for (const node of ordered(this.nodes)) {
      const next = this.look(node),
        old = this.views.get(node.id)
      if (!old || plain(old) !== plain(next)) this.views.set(node.id, { ...next, tick: ++this.tick })
    }
    for (const wake of this.waiting.splice(0)) wake()
  }
  private nextJob() {
    // The node being worked on goes first, so a large batch never holds up a slider.
    for (const node of [...chain(this.nodes, this.active), ...this.nodes]) {
      if (!isResult(node)) continue
      const up = this.views.get(node.input)
      const image =
        node.kind === 'pixelize' && node.provider
          ? this.drawingOf(node)?.asset
          : up?.state === 'ready'
            ? up.image
            : undefined
      if (!image) continue
      const key = this.keyOf(node, image)
      if (!this.results.has(key)) return { node, key, bytes: this.bytesOf(image) }
    }
  }
  private async work() {
    this.derive()
    if (this.draining) return
    this.draining = true
    try {
      for (let job = this.nextJob(); job; job = this.nextJob()) {
        const made = await run(
          job.bytes,
          job.node.settings,
          job.node.kind === 'tidy' ? job.node.edits : [],
        ).catch((err: Error) => err)
        this.results.set(job.key, made)
        this.trim()
        this.derive()
      }
    } finally {
      this.draining = false
    }
  }
  private trim() {
    const used = new Set([...this.views.values()].map((v) => v.image))
    for (const key of this.results.keys()) {
      if (this.results.size <= MAX_RESULTS) break
      if (!used.has(key)) this.results.delete(key)
    }
  }
  private async ready(id: string) {
    while (this.views.get(id)?.state === 'busy') await new Promise<void>((ok) => this.waiting.push(ok))
    return this.views.get(id)
  }

  commit(list: unknown, active = this.active) {
    const parsed = nodeSchema
      .array()
      .max(MAX_NODES, '画布最多放 ' + MAX_NODES + ' 个节点')
      .parse(list)
    const ids = new Set(parsed.map((n) => n.id))
    if (ids.size !== parsed.length) throw Error('节点重复')
    const nodes = parsed.map((n) =>
      portsOf(n.kind).reduce((m, port) => (ids.has(linkOf(m, port)) ? m : plug(m, port, '')), n),
    )
    ordered(nodes)
    const fed = new Set(nodes.flatMap(parents))
    for (const n of nodes) {
      if (n.kind === 'image' && !this.assets.has(n.asset)) throw Error('图片已过期，请重新导入')
      if (fed.has(n.id) && !hasOutput(n.kind)) throw Error('对比节点没有输出，不能接到下一步')
    }
    const target =
      find(nodes, active, 'tidy') ??
      find(nodes, this.active, 'tidy') ??
      nodes.findLast((n) => n.kind === 'tidy')
    const before = essence(this.nodes, this.active)
    if (JSON.stringify(this.nodes) !== JSON.stringify(nodes)) this.dirty = true
    if (nodes.length) this.home = false
    this.nodes = nodes
    this.active = target?.id ?? ''
    this.listed = ++this.tick
    if (essence(nodes, this.active) !== before) this.revision++
    void this.work()
  }
  /** Opens files or changes the active node, the way the command line and Codex tools address it. */
  async load(
    path?: string,
    reference?: string,
    settings?: unknown,
    edits?: unknown,
    revision = this.revision,
  ) {
    this.check(revision)
    const src = path ? await picture(path) : undefined,
      ref = reference ? await picture(reference) : undefined
    this.check(revision)
    const before = { nodes: this.nodes, active: this.active, base: this.base }
    const current = find(this.nodes, this.active, 'tidy')
    const rules = presetSchema.parse({
      ...(current?.settings ?? this.base),
      ...z.record(z.string(), z.unknown()).parse(settings ?? {}),
    })
    const actions = edits === undefined ? undefined : editSchema.array().max(20000).parse(edits)
    let nodes = this.nodes,
      active = this.active
    if (src) {
      const made = addPicture(nodes, this.keep(src), rules, undefined, actions)
      nodes = made.nodes
      active = made.id
    } else if (current)
      nodes = nodes.map((n) =>
        n === current ? { ...current, settings: rules, edits: actions ?? current.edits } : n,
      )
    else {
      if (actions?.length || ref) throw Error('请先选择图片')
      this.base = rules
    }
    if (ref) {
      const image = add(nodes, { kind: 'image', asset: this.keep(ref) })
      nodes = add(image.nodes, { kind: 'compare', a: image.id, b: active }).nodes
    }
    this.commit(nodes, active)
    const view = await this.ready(this.active)
    if (view?.state !== 'error') return
    this.base = before.base
    this.commit(before.nodes, before.active)
    throw Error(view.message)
  }
  summary() {
    const active = find(this.nodes, this.active, 'tidy'),
      against = this.comparedWith(this.active)
    return {
      session: this.id,
      flow: this.flow,
      revision: this.revision,
      name: this.source?.name,
      reference: against && this.views.get(against.a)?.name,
      settings: active?.settings ?? this.base,
      editCount: active?.edits.length ?? 0,
      report: this.result?.report,
      ...(this.nodes.length
        ? {
            active: this.active,
            canvas: this.nodes.map((n) => {
              const view = this.views.get(n.id)
              return { id: n.id, kind: n.kind, name: view?.name, state: view?.state }
            }),
          }
        : {}),
    }
  }
  private snapshot(since = -1) {
    return {
      session: this.id,
      home: this.home,
      flow: this.flow,
      dirty: this.dirty,
      epoch: this.epoch,
      revision: this.revision,
      tick: this.tick,
      active: this.active,
      ...(this.listed > since ? { nodes: this.nodes } : {}),
      views: Object.fromEntries([...this.views].filter(([, v]) => v.tick > since)),
    }
  }
  async export(revision: number, dir: string, id = this.active) {
    this.check(revision)
    const node = this.nodes.find((n) => n.id === id)
    if (node?.kind === 'image') {
      const asset = this.assets.get(node.asset)!
      return {
        path: await unique(dir, safeStem(asset.name), '.png', encode(decode(asset.bytes))),
        report: undefined,
      }
    }
    if (node?.kind === 'model') {
      const drawing = this.drawingOf(node),
        from = this.origin(id)
      if (!drawing || !from) throw Error('还没有生成图片')
      const name = outputStem(from.asset.name, from.provider)
      return {
        path: await unique(dir, name, '.png', encode(decode(this.bytesOf(drawing.asset)))),
        report: undefined,
      }
    }
    if (!node || !isResult(node)) throw Error('请先选择图片')
    const view = await this.ready(id)
    this.check(revision)
    const result = this.resultOf(id),
      from = this.origin(id)
    if (!result || !from) throw Error(view?.message || '请先选择图片')
    return save(
      result,
      from.asset.bytes,
      from.asset.name,
      dir,
      node.settings,
      node.kind === 'tidy' ? node.edits : [],
      from.provider,
    )
  }
  async saveStyle(revision: number, dir: string, name?: string, id = this.active) {
    this.check(revision)
    const settings = find(this.nodes, id, 'tidy')?.settings ?? this.base
    const palette = this.resultOf(id)?.report.palette ?? settings.palette
    if (!palette.length) throw Error('请先提取色卡')
    return savePreset(presetSchema.parse({ ...settings, name: name || settings.name, palette }), dir)
  }
  /** Sends one picture to a model service. Callers must hold the user's consent. */
  async draw(id: string, request: Drawing) {
    const node = this.nodes.find((n) => n.id === id)
    if (!node || !isGenerator(node)) throw Error('请选择模型节点')
    if (node.kind === 'pixelize' && node.provider !== request.provider) throw Error('请先选择像素化模型')
    const up = this.views.get(node.input)
    if (up?.state !== 'ready' || !up.image) throw Error('请先给模型节点接入一张图片')
    if (this.working.has(id) || this.working.size >= 2) throw Error('请等待当前请求完成')
    if ((this.drawn.get(id)?.length ?? 0) >= MAX_DRAWN)
      throw Error('这个节点已有 ' + MAX_DRAWN + ' 张结果，请删掉一张或新建模型节点')
    const bytes = this.bytesOf(up.image)
    this.drawErrors.delete(id)
    this.working.add(id)
    this.derive()
    try {
      const { provider, endpoint, prompt, profileVersion } = request
      const drawing = await compare(provider, endpoint, bytes, prompt, profileVersion, node.params)
      const asset = this.keep({ bytes: drawing, name: provider })
      const others = (this.drawn.get(id) ?? []).filter((d) => d.asset !== asset)
      this.drawn.set(id, [...others, { asset, provider }])
      this.dirty = true
      this.revision++
    } catch (err) {
      this.drawErrors.set(id, (err as Error).message)
      throw err
    } finally {
      this.working.delete(id)
      void this.work()
    }
  }
  /** Draws the active source with a model, tidies it to match the active result and compares the two. */
  async redraw(request: Drawing) {
    const node = find(this.nodes, this.active, 'tidy')
    if (!node || !this.result) throw Error('请先选择图片')
    const made = addRedraw(this.nodes, node, this.result.report, request.provider, request.prompt)
    const against = this.comparedWith(node.id)?.a || node.id
    this.commit(add(made.nodes, { kind: 'compare', a: against, b: made.tidy }).nodes)
    await this.draw(made.model, request)
    const view = await this.ready(made.tidy)
    const result = this.resultOf(made.tidy)
    if (!result) throw Error(view?.message || '模型结果无法整理')
    return { id: made.tidy, report: result.report }
  }
  private async persist(title?: string) {
    const src = this.nodes.find((n) => n.kind === 'image')
    const name = src && this.assets.get(src.asset)?.name.replace(/\.[^.]+$/, '')
    const info = this.flow ?? newFlow(title || name?.slice(0, 64) || '未命名流程')
    const drawn = Object.fromEntries(
      [...this.drawn].filter(([id]) => this.nodes.some((n) => n.id === id && isGenerator(n))),
    )
    const keys = new Set([
      ...this.nodes.flatMap((n) => (n.kind === 'image' ? [n.asset] : [])),
      ...Object.values(drawn)
        .flat()
        .map((d) => d.asset),
    ])
    const names = Object.fromEntries([...keys].map((k) => [k, this.assets.get(k)!.name]))
    const image = this.views.get(this.active)?.image ?? src?.asset
    const cover = image ? thumbnail(this.bytesOf(image)) : ''
    const version = this.listed,
      rev = this.revision
    this.flow = await saveFlow(
      {
        info: { ...info, title: title || info.title },
        active: this.active,
        nodes: this.nodes,
        drawn,
        names,
        cover,
      },
      this.assets,
    )
    this.dirty = version !== this.listed || rev !== this.revision
    this.tick++
  }
  async flows(request: unknown, revision?: number) {
    const { action, id, title, covers } = flowRequest.parse(request)
    if (action === 'list') {
      const items = await listFlows()
      return {
        revision: this.revision,
        flows: covers ? items : items.map(({ cover, layout, ...info }) => info),
      }
    }
    this.check(z.number().int().parse(revision))
    if (this.switching) throw Error('正在保存流程')
    this.switching = true
    try {
      if (action === 'copy' || action === 'rename' || action === 'archive' || action === 'restore') {
        const f = await readFlow(z.uuid().parse(id))
        if (action === 'copy') f.info = newFlow(title || f.info.title.slice(0, 59) + ' 的副本')
        else if (action === 'rename') f.info.title = title || f.info.title
        else f.info.archived = action === 'archive'
        const info = await saveFlow(f)
        if (this.flow?.id === info.id) this.flow = info
        return { flow: info, revision: this.revision }
      }
      if (action === 'save') {
        if (this.home) throw Error('请先打开流程')
        await this.persist(title)
        return { flow: this.flow, revision: this.revision, dirty: this.dirty, tick: this.tick }
      }
      if (this.working.size) throw Error('请等模型生成结束再切换流程')
      if (this.dirty) await this.persist()
      const f = action === 'open' ? await readFlow(z.uuid().parse(id)) : undefined
      const assets = new Map<string, Asset>()
      if (f)
        for (const [key, name] of Object.entries(f.names)) {
          const bytes = await readAsset(key)
          const { width, height } = decode(bytes)
          assets.set(key, { bytes, name, width, height })
        }
      this.check(revision!)
      if (this.dirty || this.working.size) throw Error('画布已变化，请再试一次')
      this.flow = f?.info ?? (action === 'new' ? newFlow(title || '未命名流程') : null)
      this.home = action === 'home'
      this.epoch++
      this.assets = assets
      this.views.clear()
      this.drawn = new Map(Object.entries(f?.drawn ?? {}))
      this.drawErrors.clear()
      this.results.clear()
      this.measured.clear()
      if (action !== 'new') this.base = defaults
      this.commit(f?.nodes ?? [], f?.active ?? '')
      this.dirty = action === 'new'
      if (this.revision === revision) this.revision++
      return { flow: this.flow, revision: this.revision, active: this.active }
    } finally {
      this.switching = false
    }
  }
  async inspectNode(node: string, options: unknown) {
    const v = await this.ready(node)
    if (!v?.image || v.state !== 'ready') throw Error('请选择有结果的图片、整理或模型节点')
    return inspect(this.bytesOf(v.image), options)
  }
  async canvas(ops?: unknown, revision?: number) {
    let templates
    if (ops !== undefined) {
      this.check(z.number().int().parse(revision))
      const resolved = await expandTemplates(ops)
      this.check(revision!)
      templates = resolved.templates
      const next = editGraph(this.nodes, this.active, this.base, resolved.list)
      this.commit(next.nodes, next.active)
    }
    await Promise.all(this.nodes.map((n) => this.ready(n.id)))
    return {
      templates,
      session: this.id,
      revision: this.revision,
      flow: this.flow,
      active: this.active,
      dirty: this.dirty,
      nodes: this.nodes.map((n) => {
        const view = this.views.get(n.id)!
        const item = n.kind === 'tidy' ? { ...n, edits: n.edits.length } : n
        return {
          ...item,
          name: view.name,
          state: view.state,
          message: view.message,
          width: view.width,
          height: view.height,
          comparison: view.comparison,
          output: view.report?.output,
        }
      }),
    }
  }
  async rpc(data: any) {
    const d = z.object({ op: z.string(), revision: z.number().int().optional() }).passthrough().parse(data)
    const since = z.number().int().default(-1)
    if (d.op === 'poll') return this.snapshot(since.parse(d.since))
    if (d.op === 'flows') return this.flows(d, d.revision)
    if (d.op === 'canvas') return this.canvas(d.ops, d.revision)
    if (d.op === 'library') return (this.catalog = await library())
    if (d.op === 'saveTemplate') {
      const profiles = await publicProviders()
      this.check(z.number().int().parse(d.revision))
      let source = this.nodes.find((n) => n.id === d.node)
      if (source?.kind === 'model' && !source.provider)
        source = { ...source, provider: this.drawingOf(source)?.provider || profiles[0]?.name || '' }
      const saved = await saveTemplate(source, d.id, d.name, profiles)
      this.catalog = await library()
      return { ...saved, library: this.catalog }
    }
    if (d.op === 'runAlgorithm') {
      const revision = z.number().int().parse(d.revision)
      this.check(revision)
      const entry = lookup((this.catalog ??= await library()), d.id)
      if ('node' in entry || entry.digest !== d.digest) throw Error('节点已更改，请刷新')
      const files = z
        .array(z.string())
        .max(2)
        .parse(d.inputs)
        .map((id) => {
          const view = this.views.get(id)
          if (view?.state !== 'ready' || !view.image) throw Error('请先选择已完成的图片')
          return this.bytesOf(view.image)
        })
      const mask = d.mask ? Buffer.from(z.string().parse(d.mask), 'base64') : undefined
      const result = await runAlgorithm(entry, files, mask, d.params, d.consent === true)
      this.check(revision)
      if (result.image) return { asset: this.keep({ name: entry.name + '.png', bytes: result.image }) }
      return result
    }
    if (d.op === 'inspect') {
      const { area, png } = await this.inspectNode(z.string().parse(d.node), d)
      return { area, data: png.toString('base64') }
    }
    if (['preferences', 'saveInterval', 'saveProvider', 'removeProvider', 'discover'].includes(d.op)) {
      try {
        if (d.op === 'preferences') return await preferences(true)
        if (d.op === 'saveInterval') return await saveInterval(d.input)
        if (d.op === 'discover') return await discover(d.input)
        return await writeProvider(d.input, d.op === 'removeProvider')
      } catch (err) {
        if (err instanceof z.ZodError) throw Error(err.issues[0]?.message || '配置格式错误')
        if (err instanceof SyntaxError) throw Error('本地配置无法解析，已保留原文件')
        throw err
      }
    }
    if (d.op === 'init') {
      let profiles: Awaited<ReturnType<typeof publicProviders>> = [],
        autosaveSeconds = 60,
        warning = ''
      try {
        const prefs = await preferences()
        profiles = prefs.profiles
        autosaveSeconds = prefs.autosaveSeconds
      } catch {
        warning = '请检查模型配置文件格式'
      }
      return {
        ...this.snapshot(),
        library: (this.catalog ??= await library()),
        base: this.base,
        presets: await savedPresets(),
        profiles,
        autosaveSeconds,
        config: configPath(),
        warning,
        output: exportDir(),
      }
    }
    if (d.op === 'asset') {
      const file = upload(d.file),
        id = this.keep(file)
      const { name, width, height } = this.assets.get(id)!
      return { id, name, width, height }
    }
    if (d.op === 'image') return { data: this.bytesOf(z.string().parse(d.key)).toString('base64') }
    const v = z.number().int().parse(d.revision)
    if (d.op === 'savePixels') {
      this.check(v)
      const node = find(this.nodes, z.string().parse(d.node), 'tidy')
      const view = node && this.views.get(node.id)
      if (!node || view?.state !== 'ready' || view.image !== d.image)
        throw Error('当前图片已变化，笔触还留在编辑器里')
      const next = { ...node, edits: editSchema.array().max(20000, '笔触已超出 20000 格').parse(d.edits) }
      const source = this.views.get(node.input)!.image!
      const key = this.keyOf(next, source)
      const result = await run(this.bytesOf(source), node.settings, next.edits)
      this.check(v)
      this.results.set(key, result)
      this.commit(
        this.nodes.map((n) => (n.id === node.id ? next : n)),
        node.id,
      )
      this.trim()
      return this.snapshot()
    }
    if (d.op === 'graph') {
      // A stale list is not an error here. The caller replays its change on top of the current one.
      if (v !== this.revision) return { ...this.snapshot(), conflict: true }
      this.commit(d.nodes, z.string().optional().parse(d.active))
      const { nodes, ...rest } = this.snapshot(since.parse(d.since))
      return rest
    }
    this.check(v)
    if (d.op === 'save') {
      const out = []
      for (const id of z.string().array().min(1).max(MAX_NODES).parse(d.nodes)) {
        try {
          out.push({ id, ...(await this.export(v, exportDir(), id)) })
        } catch (err) {
          out.push({ id, name: this.views.get(id)?.name, error: (err as Error).message })
        }
      }
      return { files: out }
    }
    if (d.op === 'preset') {
      const name = z.string().optional().parse(d.name),
        id = z.string().optional().parse(d.node)
      return {
        path: await this.saveStyle(v, join(workdir(), 'presets'), name, id),
        presets: await savedPresets(),
      }
    }
    if (d.op === 'draw' && d.consent === true) {
      const request = z
        .object({
          provider: z.string(),
          endpoint: z.string(),
          profileVersion: z.string().optional(),
          prompt: z.string().trim().min(1).max(4000),
        })
        .parse(d)
      await this.draw(z.string().parse(d.node), request)
      return this.snapshot(since.parse(d.since))
    }
    if (d.op === 'discard') {
      const id = z.string().parse(d.node)
      this.drawn.set(
        id,
        (this.drawn.get(id) ?? []).filter((x) => x.asset !== d.asset),
      )
      this.dirty = true
      this.revision++
      void this.work()
      return this.snapshot(since.parse(d.since))
    }
    throw Error('未知操作或尚未确认发送')
  }
  close() {
    this.server?.close()
    this.server?.closeAllConnections()
    this.server = undefined
    this.url = undefined
  }
  async serve(port = 0) {
    if (this.url) return this.url
    const base = '/r/' + randomBytes(24).toString('hex') + '/'
    let origin = '',
      active = 0
    const server = createServer(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; font-src data:; base-uri 'none'; frame-ancestors 'none'",
      )
      if (!origin || 'http://' + req.headers.host !== origin) {
        res.writeHead(403).end()
        return
      }
      if (active >= 8) {
        res.writeHead(429).end()
        return
      }
      active++
      try {
        if (req.method === 'GET' && req.url === base) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.end(await html())
          return
        }
        if (
          req.url !== base + 'rpc' ||
          req.method !== 'POST' ||
          req.headers.origin !== origin ||
          req.headers['content-type'] !== 'application/json'
        ) {
          res.writeHead(403).end()
          return
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        const chunks: Buffer[] = []
        let size = 0
        for await (const part of req) {
          size += part.length
          if (size > 48 * 1024 * 1024) throw Error('请求过大')
          chunks.push(part)
        }
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        res.end(JSON.stringify(await this.rpc(data)))
      } catch (err) {
        res.writeHead(400).end(JSON.stringify({ error: (err as Error).message.slice(0, 450) }))
      } finally {
        active--
      }
    })
    await new Promise<void>((ok, fail) => {
      server.once('error', fail)
      server.listen(port, '127.0.0.1', ok)
    })
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw Error('无法绑定工作台')
    origin = 'http://127.0.0.1:' + addr.port
    this.server = server
    this.url = origin + base
    return this.url
  }
}
