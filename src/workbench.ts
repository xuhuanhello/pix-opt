import { createServer, type Server } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { checkImage, exportDir, input, run, save, savePreset, workdir } from './jobs'
import { compare, configPath, publicProviders, preferences, writeProvider, discover } from './providers'
import { defaults, presetSchema, editSchema, type Edit, type Preset, type Result } from './style'
import { decode, packed } from './pixels'

export const html = () => readFile(new URL('./ui.html', import.meta.url), 'utf8')
type Picture = { bytes: Buffer; name: string }
const picture = async (path: string) => ({ bytes: await input(path), name: basename(path) })
const encodePicture = (p?: Picture) => p && { name: p.name, data: p.bytes.toString('base64') }
function measure(result: Result, ref: Picture, a = decode(ref.bytes)) {
  const b = decode(Buffer.from(result.png, 'base64'))
  const sameSize = a.width === b.width && a.height === b.height
  if (!sameSize) {
    result.report.comparison = { name: ref.name, sameSize }
    return
  }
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
  result.report.comparison = { name: ref.name, sameSize, mask, colors, overlap }
}
function upload(file: any): Picture {
  const bytes = checkImage(Buffer.from(z.string().max(23_000_000).parse(file.data), 'base64'))
  return { bytes, name: basename(z.string().min(1).max(255).parse(file.name)) }
}

export class Session {
  readonly id = randomUUID()
  revision = 0
  source?: Picture
  reference?: Picture
  settings: Preset = defaults
  edits: Edit[] = []
  result?: Result
  private comparisons = new Map<string, { name: string; result: Result }>()
  private busy = false
  private server?: Server
  private url?: string

  check(revision: number) {
    if (revision !== this.revision) throw Error('预览已变化，请同步后再操作')
  }
  async load(
    path?: string,
    reference?: string,
    settings?: unknown,
    edits?: unknown,
    revision = this.revision,
  ) {
    const src = path ? await picture(path) : this.source
    const ref = reference ? await picture(reference) : path ? null : this.reference
    await this.update(revision, settings, edits ?? (path ? [] : this.edits), src, ref)
  }
  async update(
    revision: number,
    settings: unknown,
    actions: unknown,
    src = this.source,
    ref: Picture | null | undefined = this.reference,
  ) {
    this.check(revision)
    const p = presetSchema.parse({
      ...this.settings,
      ...z.record(z.string(), z.unknown()).parse(settings ?? {}),
    })
    const edits = editSchema.array().max(20000).parse(actions)
    if (!src && edits.length) throw Error('请先选择图片')
    const result = src ? await run(src.bytes, p, edits) : undefined
    this.check(revision)
    if (ref) {
      if (result) measure(result, ref)
      else decode(ref.bytes)
    }
    this.settings = p
    this.edits = edits
    this.source = src
    this.reference = ref ?? undefined
    this.result = result
    this.comparisons.clear()
    this.revision++
  }
  summary() {
    return {
      session: this.id,
      revision: this.revision,
      name: this.source?.name,
      reference: this.reference?.name,
      settings: this.settings,
      editCount: this.edits.length,
      report: this.result?.report,
    }
  }
  state(full = false) {
    return {
      ...this.summary(),
      edits: this.edits,
      png: this.result?.png,
      ...(full
        ? {
            source: encodePicture(this.source),
            ref: encodePicture(this.reference),
            branches: [...this.comparisons].map(([key, { name, result }]) => ({ key, name, ...result })),
          }
        : {}),
    }
  }
  async export(revision: number, dir: string, branch?: string) {
    this.check(revision)
    if (!this.source || !this.result) throw Error('请先选择图片')
    if (branch) {
      const candidate = this.comparisons.get(branch)
      if (!candidate) throw Error('对比结果已过期')
      const { width, height } = candidate.result.report.output
      return save(
        candidate.result,
        this.source.bytes,
        this.source.name,
        dir,
        { ...this.settings, grid: 'size', width, height, palette: candidate.result.report.palette },
        [],
        candidate.name,
      )
    }
    return save(this.result, this.source.bytes, this.source.name, dir, this.settings, this.edits)
  }
  async saveStyle(revision: number, dir: string, name?: string) {
    this.check(revision)
    const palette = this.result?.report.palette ?? this.settings.palette
    if (!palette.length) throw Error('请先提取色卡')
    return savePreset(
      presetSchema.parse({ ...this.settings, name: name || this.settings.name, palette }),
      dir,
    )
  }
  async rpc(data: any) {
    const d = z.object({ op: z.string(), revision: z.number().int().optional() }).passthrough().parse(data)
    if (d.op === 'version') return { revision: this.revision }
    if (['preferences', 'saveProvider', 'removeProvider', 'discover'].includes(d.op)) {
      try {
        if (d.op === 'preferences') return await preferences()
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
        warning = ''
      try {
        profiles = await publicProviders()
      } catch {
        warning = '请检查模型配置文件格式'
      }
      return { ...this.state(true), profiles, config: configPath(), warning, output: exportDir() }
    }
    const v = z.number().int().parse(d.revision)
    this.check(v)
    if (d.op === 'reference') {
      if (!this.result) throw Error('请先选择图片')
      const ref = upload(d.ref)
      const pixels = decode(ref.bytes)
      measure(this.result, ref, pixels)
      for (const branch of this.comparisons.values()) measure(branch.result, ref, pixels)
      this.reference = ref
      this.revision++
      return {
        revision: this.revision,
        report: this.result.report,
        comparisons: [...this.comparisons.values()].map((b) => b.result.report.comparison),
      }
    }
    if (d.op === 'render') {
      const ref = d.ref ? upload(d.ref) : d.ref === null ? null : this.reference
      await this.update(v, d.settings, d.edits ?? this.edits, d.source ? upload(d.source) : this.source, ref)
      return this.state()
    }
    if (d.op === 'save') return this.export(v, exportDir(), z.string().optional().parse(d.branch))
    if (d.op === 'preset')
      return {
        path: await this.saveStyle(v, join(workdir(), 'presets'), z.string().optional().parse(d.name)),
      }
    if (d.op === 'batch') {
      const file = upload(d.source)
      const p = presetSchema.parse(d.settings)
      const result = await run(file.bytes, p)
      this.check(v)
      return save(result, file.bytes, file.name, exportDir(), p)
    }
    if (d.op === 'compare' && d.consent === true) {
      if (!this.source || !this.result) throw Error('请先选择图片')
      if (this.comparisons.size >= 5 || this.busy) throw Error('请等待当前请求完成，每轮最多 5 份对比')
      this.busy = true
      try {
        const name = z.string().parse(d.provider),
          key = randomUUID()
        const { width, height } = this.result.report.output
        const target = presetSchema.parse({
          ...this.settings,
          grid: 'size',
          width,
          height,
          palette: this.result.report.palette,
        })
        const bytes = await compare(
          name,
          z.string().parse(d.endpoint),
          this.source.bytes,
          z.string().parse(d.prompt),
          z.string().optional().parse(d.profileVersion),
        )
        this.check(v)
        const result = await run(bytes, target)
        this.check(v)
        measure(result, this.reference ?? { name: '本地整理', bytes: Buffer.from(this.result.png, 'base64') })
        this.comparisons.set(key, { name, result })
        return { name, key, ...result }
      } finally {
        this.busy = false
      }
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
      if (active >= 4) {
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
