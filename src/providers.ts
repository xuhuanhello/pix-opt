import { z } from 'zod'
import { createHash } from 'node:crypto'
import {
  endpoints,
  imageControls,
  isLocal,
  localTools,
  type LocalTool,
  modelListUrl,
  type Protocol,
  type ImageOptions,
} from './protocol'
import { readConfig, updateConfig, interval } from './config'
export { configPath } from './config'
import { locateTool, runLocal } from './local-tools'
import { checkImage } from './jobs'
import { decode, encode } from './pixels'
const protocol = z.enum(Object.keys(endpoints) as [Protocol, ...Protocol[]])
const entry = z
  .object({
    name: z.string().trim().min(1).max(64),
    type: protocol,
    endpoint: z.string().trim().max(2048).default(''),
    model: z.string().trim().max(128).optional(),
    api_key: z.string().trim().min(1).max(4096).optional(),
    strength: z.number().min(0).max(1).default(0.28),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (isLocal(e.type)) {
      if (e.api_key || (e.model && !/^[a-zA-Z0-9][\w.:/-]*$/.test(e.model)))
        ctx.addIssue({ code: 'custom', message: '本地工具无需密钥，请检查模型 ID' })
      return
    }
    if (!URL.canParse(e.endpoint)) return ctx.addIssue({ code: 'custom', message: '请填写完整的服务地址' })
    const u = new URL(e.endpoint)
    const loop = ['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname)
    if (
      (u.protocol !== 'https:' && !(loop && u.protocol === 'http:')) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      ctx.addIssue({ code: 'custom', message: '只支持 HTTPS 或本机 HTTP，地址不得含凭证、参数或片段' })
    if (
      e.type === 'gemini' &&
      (!e.endpoint.endsWith('/models/{model}:generateContent') || !e.model?.match(/^[A-Za-z0-9._-]+$/))
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Gemini 请使用 /models/{model}:generateContent 和有效的模型 ID',
      })
    if (e.type !== 'a1111' && !e.model) ctx.addIssue({ code: 'custom', message: '缺少模型名' })
  })
  .transform((p) => ({ ...p, endpoint: isLocal(p.type) ? endpoints[p.type].base : p.endpoint }))
function parseProviders(input: unknown) {
  const parsed = entry.array().max(30).safeParse(input)
  if (!parsed.success) throw Error('模型配置格式无效，请检查服务类型、地址和模型 ID')
  const arr = parsed.data
  if (new Set(arr.map((p) => p.name)).size !== arr.length) throw Error('模型名称重复')
  return arr
}
export async function providers() {
  return parseProviders((await readConfig()).providers)
}

type Provider = z.infer<typeof entry>
const stamp = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
async function describe(p: Provider) {
  const { api_key, ...fields } = p
  const ready = !isLocal(p.type) || !!(await locateTool(p.type))
  return { ...fields, hasKey: !!api_key, ready, version: stamp(p) }
}
export async function publicProviders() {
  return Promise.all((await providers()).map(describe))
}
export async function preferences(includeTools = false) {
  const config = await readConfig()
  const items = parseProviders(config.providers)
  const installed = includeTools
    ? (
        await Promise.all(
          (Object.keys(localTools) as LocalTool[]).map(async (type) =>
            (await locateTool(type)) ? type : null,
          ),
        )
      ).filter(Boolean)
    : undefined
  return {
    installed,
    profiles: await Promise.all(items.map(describe)),
    stamp: stamp(items),
    autosaveSeconds: config.autosave_seconds,
  }
}
export async function saveInterval(input: unknown) {
  const seconds = interval.parse(input)
  await updateConfig((config) => {
    parseProviders(config.providers)
    config.autosave_seconds = seconds
  })
  return { autosaveSeconds: seconds }
}
const identity = z.object({ old: z.string().optional(), stamp: z.string() })
const draft = identity
  .extend({
    profile: z
      .object({
        name: z.string(),
        type: protocol,
        endpoint: z.string(),
        model: z.string().optional(),
        strength: z.number().optional(),
      })
      .strict(),
    secret: z.string().trim().max(4096).optional(),
  })
  .strict()
function existing(items: Provider[], args: z.infer<typeof identity>) {
  if (args.stamp !== stamp(items)) throw Error('设置已变化，请重新打开设置')
  const old = items.find((p) => p.name === args.old)
  if (args.old && !old) throw Error('找不到原配置')
  return old
}
function profile(input: unknown, old?: Provider, test = false) {
  const { profile: p, secret } = draft.parse(input)
  if (secret === undefined && old?.api_key && (p.type !== old.type || p.endpoint !== old.endpoint))
    throw Error('地址已变化，请重新输入密钥')
  const key = secret === undefined ? old?.api_key : secret
  if (key && /[\r\n]/.test(key)) throw Error('请填写有效密钥')
  return entry.parse({
    ...p,
    name: p.name.trim() || (test ? 'discovery' : ''),
    model: p.model || (test ? 'discovery' : undefined),
    api_key: key || undefined,
  })
}
function authHeaders(type: Protocol, key: string): Record<string, string> {
  if (!key) return {}
  return type === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key }
}
async function request(url: string, opts: RequestInit, limit: number, timeout: number) {
  let res
  try {
    res = await fetch(url, { ...opts, redirect: 'error', signal: AbortSignal.timeout(timeout) })
  } catch {
    throw Error('连接失败，请检查端点、超时或重定向')
  }
  if (!res.ok || !res.body) {
    await res.body?.cancel()
    throw Error('请求失败，HTTP ' + res.status)
  }
  const reader = res.body.getReader()
  let length = 0
  const chunks: Uint8Array[] = []
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > limit) {
      await reader.cancel()
      throw Error('模型响应过大')
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Error('模型响应不是 JSON')
  }
}
export async function discover(input: unknown) {
  const old = existing(await providers(), identity.parse(input))
  const provider = profile(input, old, true)
  if (isLocal(provider.type)) throw Error('本地工具使用 CLI 模型设置')
  const key = provider.api_key || ''
  const url = modelListUrl(provider.type, provider.endpoint)
  if (new URL(url).origin !== new URL(provider.endpoint).origin) throw Error('请检查模型列表地址')
  const ans = await request(
    url,
    { method: 'GET', headers: authHeaders(provider.type, key) },
    4 * 1024 * 1024,
    12000,
  )
  const rows = provider.type === 'a1111' ? ans : provider.type === 'gemini' ? ans?.models : ans?.data
  if (!Array.isArray(rows)) throw Error('该端点没有返回模型列表，可手动填写模型 ID')
  const names = new Set<string>()
  for (const r of rows) {
    if (provider.type === 'openrouter' && r?.supported_parameters && !r.supported_parameters.input_references)
      continue
    const value =
      provider.type === 'a1111' ? (r?.title ?? r?.model_name) : provider.type === 'gemini' ? r?.name : r?.id
    if (typeof value === 'string' && value.trim() && value.length <= 128 && (!key || !value.includes(key)))
      names.add(value.replace(/^models\//, ''))
    if (names.size >= 500) break
  }
  return { models: [...names] }
}
export async function writeProvider(input: unknown, remove = false) {
  await updateConfig((config) => {
    const items = parseProviders(config.providers)
    const old = existing(items, identity.parse(input))
    const at = old ? items.indexOf(old) : items.length
    if (remove) {
      if (!old) throw Error('找不到原配置')
      items.splice(at, 1)
    } else {
      const next = profile(input, old)
      if (items.some((p) => p !== old && p.name === next.name)) throw Error('已存在同名服务')
      if (at >= 30) throw Error('最多保存 30 个服务')
      items[at] = next
    }
    config.providers = items.map((p) =>
      Object.fromEntries(
        Object.entries(p).filter(
          ([k, v]) =>
            v !== undefined &&
            (k !== 'strength' || p.type === 'a1111') &&
            !(k === 'endpoint' && isLocal(p.type)),
        ),
      ),
    )
  })
  return preferences(true)
}
export async function compare(
  name: string,
  endpoint: string,
  image: Buffer,
  prompt: string,
  version?: string,
  options: ImageOptions = {},
) {
  const cfg = (await providers()).find((x) => x.name === name)
  if (!cfg || cfg.endpoint !== endpoint || (version && stamp(cfg) !== version))
    throw Error('模型配置已变更，请重新确认地址')
  if (!prompt?.trim() || prompt.length > 4000) throw Error('提示词长度应为 1–4000 字符')
  if (
    options.model &&
    (cfg.type !== 'gemini-api-cli' || !endpoints['gemini-api-cli'].models.includes(options.model))
  )
    throw Error('请重新选择模型')
  const model = options.model || cfg.model
  const controls = imageControls({ type: cfg.type, model })
  if (
    (options.size && !controls.sizes.includes(options.size)) ||
    (options.aspect && !controls.aspects.includes(options.aspect))
  )
    throw Error('当前模型不支持该尺寸或比例')
  const headers = authHeaders(cfg.type, cfg.api_key || '')
  // Re-encode to exclude metadata. Only send the selected image and prompt.
  const original = decode(image)
  const png = encode(original)
  if (isLocal(cfg.type)) {
    const bytes = checkImage(await runLocal(cfg.type, png, prompt, model, options))
    decode(bytes)
    return bytes
  }
  let body: FormData | string
  if (cfg.type === 'openai') {
    body = new FormData()
    body.set('model', cfg.model!)
    body.set('prompt', prompt)
    body.set('n', '1')
    if (options.size) body.set('size', options.size)
    body.set('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'sprite.png')
  } else if (cfg.type === 'openrouter') {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify({
      model: cfg.model,
      prompt,
      response_format: 'b64_json',
      input_references: [
        { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png.toString('base64') } },
      ],
    })
  } else if (cfg.type === 'gemini' || cfg.type === 'chat') {
    headers['Content-Type'] = 'application/json'
    const data = png.toString('base64')
    body = JSON.stringify(
      cfg.type === 'gemini'
        ? {
            contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: 'image/png', data } }] }],
            generationConfig: {
              responseModalities: ['TEXT', 'IMAGE'],
              imageConfig:
                options.aspect || options.size
                  ? { aspectRatio: options.aspect, imageSize: options.size }
                  : undefined,
            },
          }
        : {
            model: cfg.model,
            modalities: ['image', 'text'],
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  { type: 'image_url', image_url: { url: 'data:image/png;base64,' + data } },
                ],
              },
            ],
          },
    )
  } else {
    headers['Content-Type'] = 'application/json'
    const side = (x: number) => Math.max(64, Math.min(1536, Math.round(x / 8) * 8))
    const [width, height] = options.size?.split('x').map(Number) ?? [
      side(original.width),
      side(original.height),
    ]
    body = JSON.stringify({
      init_images: [png.toString('base64')],
      prompt,
      denoising_strength: cfg.strength,
      width,
      height,
      batch_size: 1,
      n_iter: 1,
      save_images: false,
      ...(cfg.model
        ? {
            override_settings: { sd_model_checkpoint: cfg.model },
            override_settings_restore_afterwards: true,
          }
        : {}),
    })
  }
  const url =
    cfg.type === 'gemini' ? cfg.endpoint.replace('{model}', encodeURIComponent(cfg.model!)) : cfg.endpoint
  const answer = await request(url, { method: 'POST', headers, body }, 24 * 1024 * 1024, 180000)
  const part =
    cfg.type === 'gemini'
      ? answer?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData || p.inline_data)
      : undefined
  const b64 =
    cfg.type === 'openai' || cfg.type === 'openrouter'
      ? answer?.data?.[0]?.b64_json
      : cfg.type === 'gemini'
        ? (part?.inlineData ?? part?.inline_data)?.data
        : cfg.type === 'chat'
          ? answer?.choices?.[0]?.message?.images?.[0]?.image_url?.url
          : answer?.images?.[0]
  if (typeof b64 !== 'string') throw Error('需要 base64 图片响应，不跟随外部 URL')
  const bytes = checkImage(Buffer.from(b64.replace(/^data:image\/(png|jpeg);base64,/, ''), 'base64'))
  decode(bytes)
  return bytes
}
