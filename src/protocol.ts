export const endpoints = {
  openai: {
    title: 'OpenAI 图像编辑',
    base: 'https://api.openai.com/v1',
    path: '/images/edits',
    list: '/models',
    models: ['gpt-image-1', 'gpt-image-1.5'],
  },
  openrouter: {
    title: 'OpenRouter Images',
    base: 'https://openrouter.ai/api/v1',
    path: '/images',
    list: '/images/models',
    models: [] as string[],
  },
  chat: {
    title: 'Chat Completions 图像',
    base: 'http://127.0.0.1:8000/v1',
    path: '/chat/completions',
    list: '/models',
    models: [] as string[],
  },
  gemini: {
    title: 'Google Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta',
    path: '/models/{model}:generateContent',
    list: '/models',
    models: ['gemini-2.5-flash-image', 'gemini-3-pro-image-preview'],
  },
  a1111: {
    title: 'Stable Diffusion WebUI',
    base: 'http://127.0.0.1:7860/sdapi/v1',
    path: '/img2img',
    list: '/sd-models',
    models: [] as string[],
  },
}
export type Protocol = keyof typeof endpoints
export type ProfileDraft = {
  name: string
  type: Protocol
  endpoint: string
  model?: string
  strength?: number
}
export function resolveEndpoint(type: Protocol, input: string, full: boolean) {
  if (full) return input.trim()
  let url = input.trim().replace(/\/+$/, '')
  const spec = endpoints[type]
  if (!url || url.endsWith(spec.path) || (type === 'gemini' && url.endsWith(':generateContent'))) return url
  if (URL.canParse(url) && new URL(url).pathname === '/') url += new URL(spec.base).pathname
  return url + spec.path
}
export function modelListUrl(type: Protocol, url: string) {
  const spec = endpoints[type]
  if (!URL.canParse(url)) return ''
  url = url.replace(/\/+$/, '')
  if (new URL(url).pathname === '/') return url + spec.list
  const base =
    type === 'gemini'
      ? url.replace(/\/models\/[^/]+:generateContent$/, '')
      : url.endsWith(spec.path)
        ? url.slice(0, -spec.path.length)
        : url
  return (base === url ? url.slice(0, url.lastIndexOf('/')) : base) + spec.list
}
