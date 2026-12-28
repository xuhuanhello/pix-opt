import { z } from 'zod'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkImage, workdir } from './jobs'
import { decode, encode } from './pixels'
const entry = z
  .object({
    name: z.string().trim().min(1).max(64),
    type: z.enum(['openai', 'a1111']),
    endpoint: z.string().url(),
    model: z.string().max(128).optional(),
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
    if (e.type === 'openai' && !e.model) ctx.addIssue({ code: 'custom', message: '缺少模型名' })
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
export async function publicProviders() {
  return (await providers()).map(({ keyEnv, ...e }) => ({ ...e, ready: !keyEnv || !!process.env[keyEnv] }))
}
export async function compare(name: string, endpoint: string, image: Buffer, prompt: string) {
  const cfg = (await providers()).find((x) => x.name === name)
  if (!cfg || cfg.endpoint !== endpoint) throw Error('模型配置已变更，请重新确认地址')
  if (!prompt?.trim() || prompt.length > 4000) throw Error('提示词长度应为 1–4000 字符')
  const headers: Record<string, string> = {}
  if (cfg.keyEnv) {
    const key = process.env[cfg.keyEnv]
    if (!key) throw Error('未设置 ' + cfg.keyEnv)
    headers.Authorization = 'Bearer ' + key
  }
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
  const res = await fetch(cfg.endpoint, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(180000),
  })
  if (!res.ok || !res.body) throw Error('模型请求失败，HTTP ' + res.status)
  let length = 0
  const chunks: Uint8Array[] = []
  for await (const chunk of res.body as any) {
    length += chunk.byteLength
    if (length > 24 * 1024 * 1024) throw Error('模型响应过大')
    chunks.push(chunk)
  }
  let answer
  try {
    answer = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Error('模型响应不是 JSON')
  }
  const b64 = cfg.type === 'openai' ? answer?.data?.[0]?.b64_json : answer?.images?.[0]
  if (typeof b64 !== 'string') throw Error('需要 base64 图片响应，不跟随外部 URL')
  const bytes = checkImage(Buffer.from(b64.replace(/^data:image\/(png|jpeg);base64,/, ''), 'base64'))
  decode(bytes)
  return bytes
}
