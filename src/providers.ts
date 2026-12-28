import { z } from 'zod'
import { randomUUID, createHash } from 'node:crypto'
import { canRemember, discardKey, getKey, isPrivateKey, isSession, storeKey } from './credentials'
import { modelListUrl, type Protocol } from './protocol'
import { mkdir, readFile, rename, unlink, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import { checkImage, workdir } from './jobs'
import { decode, encode } from './pixels'
const entry = z
  .object({
    name: z.string().trim().min(1).max(64),
    type: z.enum(['openai', 'a1111', 'gemini', 'chat', 'openrouter']),
    endpoint: z.string().trim().max(2048).url('请填写完整的服务地址'),
    model: z.string().trim().max(128).optional(),
    keyEnv: z
      .string()
      .regex(/^PIX_OPT_[A-Z0-9_]+_KEY$/)
      .optional(),
    strength: z.number().min(0).max(1).default(0.28),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (!URL.canParse(e.endpoint)) return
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
export const configPath = () => join(workdir(), 'providers.json')
export async function providers() {
  let text: string
  try {
    text = await readFile(configPath(), 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  const arr = entry
    .array()
    .max(30)
    .parse(JSON.parse(text.replace(/^\uFEFF/, '')))
  if (new Set(arr.map((p) => p.name)).size !== arr.length) throw Error('模型名称重复')
  return arr
}

type Provider = z.infer<typeof entry>
const binding = (e: Provider) => JSON.stringify([e.type, e.endpoint])
const stamp = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
async function describe(p: Provider) {
  const { keyEnv, ...fields } = p
  const auth = !keyEnv ? 'none' : isPrivateKey(keyEnv) ? (isSession(keyEnv) ? 'session' : 'windows') : 'env'
  let ready = true
  if (keyEnv && auth === 'env') ready = !!process.env[keyEnv]
  if (keyEnv && auth === 'windows')
    ready =
      canRemember &&
      (await access(join(workdir(), 'keys', keyEnv + '.bin')).then(
        () => true,
        () => false,
      ))
  return { ...fields, auth, ready, version: stamp(p) }
}
export async function publicProviders() {
  return Promise.all((await providers()).map(describe))
}
export async function preferences() {
  const items = await providers()
  return { profiles: await Promise.all(items.map(describe)), canRemember, stamp: stamp(items) }
}
const draft = z
  .object({
    stamp: z.string(),
    old: z.string().optional(),
    profile: z
      .object({
        name: z.string(),
        type: z.enum(['openai', 'chat', 'openrouter', 'gemini', 'a1111']),
        endpoint: z.string(),
        model: z.string().optional(),
        strength: z.number().optional(),
      })
      .strict(),
    auth: z.enum(['none', 'keep', 'env', 'windows', 'session']),
    secret: z.string().trim().max(4096).optional(),
    env: z.string().trim().optional(),
  })
  .strict()
function validate(input: unknown, test = false) {
  const args = draft.parse(input)
  const model = args.profile.model || (test ? 'discovery' : undefined)
  const provider = entry.parse({
    ...args.profile,
    name: args.profile.name.trim() || (test ? 'discovery' : ''),
    model,
  })
  if (args.auth === 'env') {
    if (!args.env?.match(/^PIX_OPT_[A-Z0-9_]+_KEY$/) || isPrivateKey(args.env))
      throw Error('环境变量名应为 PIX_OPT_名称_KEY')
    provider.keyEnv = args.env
  }
  if (['windows', 'session'].includes(args.auth) && (!args.secret || /[\r\n]/.test(args.secret)))
    throw Error('请填写有效的 API 密钥')
  return { args, provider }
}
function existing(items: Provider[], args: { old?: string; stamp: string }) {
  if (args.stamp !== stamp(items)) throw Error('配置已变化，请重新打开设置')
  const old = items.find((p) => p.name === args.old)
  if (args.old && !old) throw Error('找不到原配置')
  return old
}
function keepKey(provider: Provider, old?: Provider) {
  if (!old?.keyEnv || binding(provider) !== binding(old)) throw Error('协议或地址已变化，请重新指定凭据')
  provider.keyEnv = old.keyEnv
}
async function keyFor(cfg: Provider) {
  if (!cfg.keyEnv) return ''
  const key = await getKey(cfg.keyEnv, binding(cfg))
  if (!key) throw Error('密钥不可用，请在设置中重新配置')
  return key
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
  const { args, provider } = validate(input, true)
  const old = existing(await providers(), args)
  if (args.auth === 'keep') keepKey(provider, old)
  const key = ['windows', 'session'].includes(args.auth) ? args.secret! : await keyFor(provider)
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
  await mkdir(workdir(), { recursive: true, mode: 0o700 })
  const path = configPath(),
    lock = path + '.lock',
    tmp = path + '.' + randomUUID() + '.tmp'
  await writeFile(lock, '', { flag: 'wx', mode: 0o600 }).catch(() => {
    throw Error('配置正在写入或目录不可写')
  })
  let fresh: string | undefined
  try {
    const items = await providers()
    const args = remove
      ? z
          .object({ old: z.string().min(1), stamp: z.string() })
          .strict()
          .parse(input)
      : draft.parse(input)
    const old = existing(items, args)
    const at = old ? items.indexOf(old) : items.length
    if (remove) items.splice(at, 1)
    else {
      const { args, provider } = validate(input)
      if (items.some((p) => p !== old && p.name === provider.name)) throw Error('已存在同名提供商')
      if (at >= 30) throw Error('最多保存 30 个配置')
      if (args.auth === 'keep') keepKey(provider, old)
      if (args.auth === 'session' || args.auth === 'windows') {
        fresh = await storeKey(args.secret!, binding(provider), args.auth === 'windows')
        provider.keyEnv = fresh
      }
      items[at] = provider
    }
    await writeFile(tmp, JSON.stringify(items, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(tmp, path)
    fresh = undefined
    if (old?.keyEnv && !items.some((p) => p.keyEnv === old.keyEnv)) await discardKey(old.keyEnv)
    return await preferences()
  } finally {
    if (fresh) await discardKey(fresh)
    await unlink(tmp).catch(() => {})
    await unlink(lock).catch(() => {})
  }
}
export async function compare(
  name: string,
  endpoint: string,
  image: Buffer,
  prompt: string,
  version?: string,
) {
  const cfg = (await providers()).find((x) => x.name === name)
  if (!cfg || cfg.endpoint !== endpoint || (version && stamp(cfg) !== version))
    throw Error('模型配置已变更，请重新确认地址')
  if (!prompt?.trim() || prompt.length > 4000) throw Error('提示词长度应为 1–4000 字符')
  const headers = authHeaders(cfg.type, await keyFor(cfg))
  // Re-encode to exclude metadata. Only send the selected image and prompt.
  const original = decode(image)
  const png = encode(original)
  let body: FormData | string
  if (cfg.type === 'openai') {
    body = new FormData()
    body.set('model', cfg.model!)
    body.set('prompt', prompt)
    body.set('n', '1')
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
            generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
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
    body = JSON.stringify({
      init_images: [png.toString('base64')],
      prompt,
      denoising_strength: cfg.strength,
      width: side(original.width),
      height: side(original.height),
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
