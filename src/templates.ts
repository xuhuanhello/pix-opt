import type { Of } from './graph'
import { endpoints, imageControls, type ProfileDraft } from './protocol'

export type Native = Of<'tidy' | 'pixelize' | 'model'>
export type Template = { node: Native; protocol?: string }
type Profile = ProfileDraft & { ready: boolean }

// Resolve a portable model preference against this machine. Never turn a missing model into a local run.
export function expand(t: Template, profiles: Profile[], input: string, provider?: string): Native {
  const n = t.node
  if (n.kind === 'tidy') return { ...n, input }
  const requested = n.params?.model
  if (n.kind === 'pixelize' && (provider === '' || (provider === undefined && !t.protocol && !requested)))
    return { ...n, input, provider: '', params: undefined }
  const matches = (p: Profile) =>
    (!t.protocol || p.type === t.protocol) &&
    (!requested ||
      p.model === requested ||
      (p.type === 'gemini-api-cli' && endpoints['gemini-api-cli'].models.includes(requested)))
  const choices = profiles.filter(
    (p) => p.ready && (provider !== undefined ? p.name === provider : matches(p)),
  )
  if (choices.length !== 1) throw Error('请为这个模板选择本机模型服务')
  const target = choices[0]
  const params = matches(target) ? { ...n.params } : { count: n.params?.count }
  // A configured model is a matching hint, not a per-request override.
  if (params.model === target.model) delete params.model
  const model = params.model || target.model
  const { sizes, aspects } = imageControls({ type: target.type, model })
  if ((params.size && !sizes.includes(params.size)) || (params.aspect && !aspects.includes(params.aspect)))
    throw Error('模型不支持模板中的尺寸或比例')
  return { ...n, input, provider: target.name, params }
}
