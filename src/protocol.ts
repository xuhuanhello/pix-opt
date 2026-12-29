export const localTools = {
  'codex-cli': { title: 'Codex CLI', command: 'codex', hint: '使用本机 Codex 登录和图像生成工具。' },
  'gemini-cli': { title: 'Gemini CLI', command: 'gemini', hint: '需要 Nano Banana 扩展及其图像授权。' },
  'gemini-api-cli': {
    title: 'Gemini API CLI',
    command: 'gemini-api',
    hint: '使用 gemini-api 的本机配置或 GEMINI_API_KEY。',
  },
  'agy-acp': { title: 'Antigravity · agy ACP', command: 'agy', hint: '使用本机 agy 登录和 ACP 图像工具。' },
} as const
export type LocalTool = keyof typeof localTools
export const isLocal = (type: string): type is LocalTool => Object.hasOwn(localTools, type)
const local = (type: LocalTool) => ({
  title: localTools[type].title,
  base: 'cli://' + type,
  path: '',
  list: '',
  models: [] as string[],
})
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
  'codex-cli': local('codex-cli'),
  'gemini-cli': local('gemini-cli'),
  'gemini-api-cli': {
    ...local('gemini-api-cli'),
    models: ['gemini-nano-banana-3', 'gemini-nano-banana-2.1'],
  },
  'agy-acp': local('agy-acp'),
}
export type Protocol = keyof typeof endpoints
export type ProfileDraft = {
  name: string
  type: Protocol
  endpoint: string
  model?: string
  strength?: number
}
export type ImageOptions = { size?: string; aspect?: string; model?: string }

// Keep choices within the workbench's decoded-image limit (8 megapixels).
export function imageControls(p: Pick<ProfileDraft, 'type' | 'model'>) {
  const ratios = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9']
  const gemini = p.type === 'gemini-api-cli' || p.type === 'gemini'
  const sizes = gemini
    ? p.model?.includes('2.5-flash')
      ? []
      : ['1K', '2K']
    : p.type === 'openai' || p.type === 'a1111'
      ? ['1024x1024', '1024x1536', '1536x1024']
      : []
  return { sizes, aspects: gemini ? ratios : [] }
}
export function resolveEndpoint(type: Protocol, input: string, full: boolean) {
  if (isLocal(type)) return endpoints[type].base
  if (full) return input.trim()
  let url = input.trim().replace(/\/+$/, '')
  const spec = endpoints[type]
  if (!url || url.endsWith(spec.path) || (type === 'gemini' && url.endsWith(':generateContent'))) return url
  if (URL.canParse(url) && new URL(url).pathname === '/') url += new URL(spec.base).pathname
  return url + spec.path
}
export function modelListUrl(type: Protocol, url: string) {
  if (isLocal(type)) return ''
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
