import { useEffect, useState } from 'react'
import { ArrowUp, LoaderCircle, Plus, Settings, SlidersHorizontal } from 'lucide-react'
import { MAX_DRAWN, type GeneratorNode, type Of, type View } from '../graph'
import { endpoints, imageControls, isLocal, localTools } from '../protocol'
import type { Profile } from './bridge'
import { NumberField, keys } from './controls'
import { Picture } from './pictures'

export type Brief = Partial<Pick<Of<'pixelize'>, 'prompt' | 'provider' | 'params' | 'settings' | 'pick'>>
type Props = {
  node: GeneratorNode
  view?: View
  source?: View
  profiles: Profile[]
  warning?: string
  change: (patch: Brief, label?: string) => void
  settings: () => void
  attach: () => void
  draw: (profile: Profile, count: number) => Promise<void>
}
export function Composer({ node, view, source, profiles, warning, change, settings, attach, draw }: Props) {
  const [confirm, ask] = useState(false)
  const [expand, show] = useState(false)
  const [sending, setSending] = useState(false)
  const pixel = node.kind === 'pixelize' && node.settings
  const offline = pixel && !node.provider
  const available = profiles.flatMap((p) => {
    const label = (model?: string) =>
      model ? p.name + ' · ' + model.replace(/^gemini-nano-banana-/, 'Nano Banana ') : p.name
    const base = { profile: p, label: label(p.model), model: undefined as string | undefined }
    if (p.type !== 'gemini-api-cli') return [base]
    return [
      base,
      ...endpoints['gemini-api-cli'].models
        .filter((m) => m !== p.model)
        .map((model) => ({ profile: p, model, label: label(model) })),
    ]
  })
  const index = available.findIndex(
    (a) =>
      a.profile.name === node.provider &&
      a.model === (node.params?.model === a.profile.model ? undefined : node.params?.model),
  )
  const choice = available[!node.provider && !pixel ? 0 : index]
  const profile = choice?.profile
  const model = choice?.model || profile?.model
  const local = profile && isLocal(profile.type) ? localTools[profile.type] : undefined
  const { sizes, aspects } = profile
    ? imageControls({ type: profile.type, model })
    : { sizes: [], aspects: [] }
  const update = (patch: GeneratorNode['params']) => change({ params: { ...node.params, ...patch } })
  const count = node.params?.count || 1
  const size =
    node.params?.size || (profile?.type === 'gemini-api-cli' && model === 'gemini-nano-banana-3' ? '1K' : '')
  const detail = [sizes.length && (size || '自动尺寸'), aspects.length && node.params?.aspect, count + ' 张']
    .filter(Boolean)
    .join(' · ')
  const working = sending || view?.working
  // Presets keep the shape of the source. Typing a size still allows any canvas.
  const shape =
    source?.width && source.height ? [source.width, source.height] : pixel && [pixel.width, pixel.height]
  const presets =
    shape &&
    [32, 64, 128].map((edge) => {
      const [width, height] = shape.map((v) => Math.max(1, Math.round((v * edge) / Math.max(...shape))))
      return { edge, width, height }
    })
  const onThisMachine = /^https?:\/\/(localhost|127\.|\[::1\])/.test(profile?.endpoint ?? '')
  const blocked = !profile
    ? '请添加模型服务'
    : !profile.ready
      ? '未检测到 ' + local?.command + '，请安装后重启工作台'
      : source?.state !== 'ready'
        ? '请先接入参考图'
        : (view?.drawn?.length || 0) + count > MAX_DRAWN
          ? '最多保留 5 张，请减少张数或删除旧结果'
          : !node.prompt.trim()
            ? '请输入提示词'
            : ''
  const failure = !working && view?.state !== 'idle' && view?.message
  useEffect(
    () => ask(false),
    [
      node.prompt,
      node.provider,
      profile?.version,
      source?.image,
      node.input,
      node.params?.size,
      node.params?.aspect,
      node.params?.count,
      node.params?.model,
    ],
  )
  const action = working
    ? '生成中'
    : failure
      ? '重试'
      : view?.drawn?.length
        ? count === 1
          ? '再生成一张'
          : '再生成 ' + count + ' 张'
        : '生成'
  return (
    <aside
      aria-label={pixel ? '像素化' : '模型重画'}
      className="composer"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && (expand || confirm)) {
          e.stopPropagation()
          show(false)
          ask(false)
        }
      }}
    >
      <div className="compose-top">
        <button
          disabled={!!working}
          className="compose-ref"
          aria-label={source?.image ? '更换参考图' : '添加参考图'}
          title={source?.name || '添加参考图'}
          onClick={attach}
        >
          {source?.image ? <Picture of={source.image} alt="参考图" /> : <Plus />}
        </button>
        {offline ? (
          <div className="offline-size">
            <strong>{source?.name || '选择参考图'}</strong>
            <span>
              {source?.width ? source.width + ' × ' + source.height + ' → ' : ''}
              {pixel.width} × {pixel.height} px
            </span>
          </div>
        ) : (
          <textarea
            aria-label="提示词"
            placeholder="描述要生成的图片…"
            value={node.prompt}
            maxLength={4000}
            disabled={!!working}
            onChange={(e) => change({ prompt: e.target.value }, 'prompt' + node.id)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !blocked && !working) {
                e.preventDefault()
                ask(true)
              }
            }}
          />
        )}
      </div>
      {pixel && (
        <div className="output-spec">
          <span>成图</span>
          <NumberField
            title="成图宽度"
            value={pixel.width}
            min={1}
            max={2048}
            change={(width) => change({ settings: { ...pixel, width } })}
          />
          ×
          <NumberField
            title="成图高度"
            value={pixel.height}
            min={1}
            max={2048}
            change={(height) => change({ settings: { ...pixel, height } })}
          />
          px
          {presets && (
            <div className="modes" role="group" aria-label="成图长边">
              {presets.map(({ edge, width, height }) => (
                <button
                  key={edge}
                  title={'长边 ' + edge + ' 格，' + width + ' × ' + height}
                  aria-pressed={pixel.width === width && pixel.height === height}
                  onClick={() => change({ settings: { ...pixel, width, height } })}
                >
                  {edge}
                </button>
              ))}
            </div>
          )}
          <span className="limit">最多颜色</span>
          <NumberField
            title="颜色上限"
            min={2}
            max={20}
            value={pixel.maxColors}
            change={(maxColors) => change({ settings: { ...pixel, maxColors } })}
          />
        </div>
      )}
      {expand && !confirm && profile && (
        <div className="generation-options">
          {!!sizes.length && (
            <label>
              模型尺寸
              <select
                aria-label="模型尺寸"
                value={size}
                onChange={(e) => update({ size: e.target.value || undefined })}
              >
                {!(profile.type === 'gemini-api-cli' && model === 'gemini-nano-banana-3') && (
                  <option value="">自动</option>
                )}
                {sizes.map((s) => (
                  <option key={s} value={s}>
                    {s.replace('x', ' × ')}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!aspects.length && (
            <label>
              画幅比例
              <select
                value={node.params?.aspect || ''}
                onChange={(e) => update({ aspect: e.target.value || undefined })}
              >
                <option value="">自动</option>
                {aspects.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            生成张数
            <select value={count} onChange={(e) => update({ count: Number(e.target.value) })}>
              {[1, 2, 3].map((n) => (
                <option value={n} key={n}>
                  {n} 张
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {(warning || failure || (!offline && profile && blocked && !working)) && (
        <div role={failure ? 'alert' : undefined} className="compose-status">
          {failure ? (
            <>
              <b>{view?.image ? '生成失败，保留上次结果' : '生成失败'}</b> {failure}
            </>
          ) : (
            warning || blocked
          )}
        </div>
      )}
      {confirm && !blocked && profile ? (
        <div className="send-confirm">
          <p>
            <b>发送参考图和提示词给「{model || profile.name}」？</b>
            {[
              local ? local.title : profile.endpoint,
              size,
              node.params?.aspect,
              '共 ' + count + ' 次' + (onThisMachine ? '' : '，可能收费'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <button onClick={() => ask(false)}>取消</button>
          <button
            className="primary"
            onClick={() => {
              ask(false)
              setSending(true)
              void draw(profile, count).finally(() => setSending(false))
            }}
          >
            确认发送
          </button>
        </div>
      ) : (
        <div className="compose-tools">
          <button className="icon" aria-label="管理模型服务" title="管理模型服务" onClick={settings}>
            <Settings />
          </button>
          <label
            className="model-picker"
            title={choice?.label || (offline ? '本地转换，不发送图片' : '选择模型')}
          >
            <select
              aria-label="模型服务"
              disabled={!!working}
              value={offline ? 'local' : choice ? available.indexOf(choice) : 'missing'}
              onChange={(e) => {
                if (e.target.value === 'add') return settings()
                const next = available[Number(e.target.value)]
                change({
                  provider: next?.profile.name || '',
                  params: next?.model ? { model: next.model } : undefined,
                })
                show(false)
              }}
            >
              {pixel && <option value="local">本地像素化</option>}
              {!choice && !offline && (
                <option value="missing" disabled>
                  {node.provider || '选择模型'}
                </option>
              )}
              {available.map((item, i) => (
                <option value={i} key={i}>
                  {item.label}
                </option>
              ))}
              <option value="add">＋ 添加模型服务</option>
            </select>
          </label>
          {offline ? (
            <span className="live-result">{view?.state === 'busy' ? '转换中' : '本地实时预览'}</span>
          ) : profile ? (
            <>
              <div className="options-anchor">
                <button
                  aria-label="生成参数"
                  title="生成参数"
                  aria-expanded={expand}
                  disabled={!!working}
                  onClick={() => show(!expand)}
                >
                  <SlidersHorizontal />
                  {detail}
                </button>
              </div>
              <button
                className="primary send"
                aria-label={action}
                title={blocked || action + ' · ' + keys('enter')}
                disabled={!!working || !!blocked}
                onClick={() => {
                  show(false)
                  ask(true)
                }}
              >
                {working ? <LoaderCircle className="spin" /> : <ArrowUp />}
              </button>
            </>
          ) : (
            <button className="primary" onClick={settings}>
              添加模型
            </button>
          )}
        </div>
      )}
    </aside>
  )
}
