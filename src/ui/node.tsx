import { memo, useState, type PointerEvent } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Columns2,
  Grid3x3,
  GripVertical,
  Image as ImageIcon,
  LoaderCircle,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'
import { hasOutput, linkOf, portsOf, type Kind, type Node, type Port, type View } from '../graph'
import { Picture } from './pictures'
import { boxOf, splitPercent } from './viewport'

export const kinds: Record<Kind, { label: string; icon: LucideIcon; hint: string }> = {
  image: { label: '图片', icon: ImageIcon, hint: '导入 PNG 或 JPEG' },
  tidy: { label: '像素整理', icon: Grid3x3, hint: '对齐网格、限色、描边' },
  model: { label: '模型重画', icon: Sparkles, hint: '用图像模型按提示词重画' },
  compare: { label: '对比', icon: Columns2, hint: '拖滑杆看两张图的差别' },
}
export type NodeActions = {
  load: (id: string) => void
  edit: (id: string) => void
  pick: (id: string, asset: string) => void
}
type Props = {
  node: Node
  view?: View
  a?: View
  b?: View
  bg: number
  selected: boolean
  lit: boolean
  target?: Port | true
  act: NodeActions
}
const caption = (v: View) => (v.report ? '整理后 · ' : '') + v.name
const size = (v?: View) => (v?.image && v.width ? v.width + ' × ' + v.height : '')

export const NodeCard = memo(function NodeCard(props: Props) {
  const { node, view, a, b, bg, selected, lit, target, act } = props
  const { label, icon: Icon } = kinds[node.kind],
    box = boxOf(node, view)
  const state = view?.state ?? 'busy'
  const title = node.kind === 'tidy' ? node.settings.name : node.kind === 'compare' ? '' : (view?.name ?? '')
  return (
    <article
      data-node={node.id}
      tabIndex={0}
      aria-label={[label, title, view?.name].filter(Boolean).join(' · ')}
      className={
        'node ' + node.kind + (selected ? ' selected' : '') + (lit ? ' lit' : '') + (target ? ' target' : '')
      }
      style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
    >
      <header>
        <Icon />
        <b>{label}</b>
        <span title={title}>{title}</span>
        {(state === 'busy' || view?.working) && <LoaderCircle className="spin" aria-label="处理中" />}
      </header>
      {node.kind === 'compare' ? (
        <Split a={a} b={b} bg={bg} message={view?.message} ready={!!(a?.image && b?.image)} />
      ) : (
        <div className={'frame bg' + bg + (state === 'busy' && view?.image ? ' stale' : '')}>
          <Picture of={view?.image} width={view?.width} alt={label + '结果'} />
          {view?.working && <Notice text="等待模型返回" busy />}
          {!view?.working && state === 'busy' && !view?.image && <Notice text="整理中" busy />}
          {!view?.working && state === 'error' && <Notice text={view!.message!} bad />}
          {!view?.working && state === 'idle' && (
            <div className="notice">
              <p>
                {view!.message}
                {!linkOf(node, 'input') && <small>从图片右边的圆点拖线到这里</small>}
                {node.kind === 'model' && linkOf(node, 'input') && <small>选中后写提示词，再点生成</small>}
              </p>
              {!linkOf(node, 'input') && (
                <button data-live onClick={() => act.load(node.id)}>
                  选择图片
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <footer>
        <Foot node={node} view={view} act={act} />
      </footer>
      {portsOf(node.kind).map((port) => (
        <i
          key={port}
          data-port={port}
          title={port === 'input' ? '输入' : port === 'a' ? '左图' : '右图'}
          className={
            'port in ' + port + (linkOf(node, port) ? ' used' : '') + (target === port ? ' snap' : '')
          }
        />
      ))}
      {hasOutput(node.kind) && (
        <i data-port="out" title="拖到下一步，或点一下选择下一步" className="port out" />
      )}
      <i data-grip className="grip" title="拖动改变大小" />
    </article>
  )
})
function Notice({ text, busy, bad }: { text: string; busy?: boolean; bad?: boolean }) {
  return (
    <div className={'notice' + (bad ? ' bad' : '')} role={bad ? 'alert' : undefined}>
      {busy ? <LoaderCircle className="spin" /> : <CircleAlert />}
      <p>{text}</p>
    </div>
  )
}
function Foot({ node, view, act }: { node: Node; view?: View; act: NodeActions }) {
  if (node.kind === 'compare') {
    const c = view?.comparison
    if (!c) return null
    if (!c.sameSize) return <span>尺寸不同，仅供目视</span>
    return c.mask || c.colors ? (
      <span>
        轮廓差 {c.mask} 格 · 异色 {c.colors} 格
      </span>
    ) : (
      <span>两张完全一致</span>
    )
  }
  if (node.kind === 'model' && view?.drawn && view.drawn.length > 1) {
    const at = view.drawn.indexOf(view.image!),
      go = (step: number) =>
        act.pick(node.id, view.drawn![(at + step + view.drawn!.length) % view.drawn!.length])
    return (
      <>
        <span>{size(view)}</span>
        <div className="pager" data-live>
          <button aria-label="上一张结果" onClick={() => go(-1)}>
            <ChevronLeft />
          </button>
          {at + 1} / {view.drawn.length}
          <button aria-label="下一张结果" onClick={() => go(1)}>
            <ChevronRight />
          </button>
        </div>
      </>
    )
  }
  const report = view?.state === 'ready' ? view.report : undefined
  return (
    <>
      <span>
        {size(view)}
        {report && ' · ' + report.output.colors + ' 色'}
      </span>
      {!!report?.spots.length && (
        <button data-live className="spots" title="逐个查看疑点" onClick={() => act.edit(node.id)}>
          {report.candidates} 处疑点
        </button>
      )}
    </>
  )
}
function Split({
  a,
  b,
  bg,
  message,
  ready,
}: {
  a?: View
  b?: View
  bg: number
  message?: string
  ready: boolean
}) {
  const [ratio, set] = useState(50)
  const drag = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    set(splitPercent(((e.clientX - r.left) * 100) / r.width))
  }
  if (!ready)
    return (
      <div className={'frame bg' + bg}>
        <div className="notice">
          <p>
            {message}
            <small>两张图分别接到左边的两个圆点</small>
          </p>
        </div>
      </div>
    )
  return (
    <div
      className={'frame split bg' + bg}
      data-live
      onPointerDown={(e) => {
        if (e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag(e)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e)
      }}
      onDoubleClick={() => set(50)}
    >
      <div className={'layer bg' + bg} style={{ clipPath: `inset(0 0 0 ${ratio}%)` }}>
        <Picture of={b!.image} width={b!.width} alt="右图" />
      </div>
      <div className={'layer bg' + bg} style={{ clipPath: `inset(0 ${100 - ratio}% 0 0)` }}>
        <Picture of={a!.image} width={a!.width} alt="左图" />
      </div>
      <em className="left">{caption(a!)}</em>
      <em className="right">{caption(b!)}</em>
      <div
        className="slider"
        role="slider"
        tabIndex={0}
        aria-label="对比分隔线"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio)}
        style={{ left: ratio + '%' }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 2,
            to = { ArrowLeft: ratio - step, ArrowRight: ratio + step, Home: 0, End: 100, Enter: 50 }[e.key]
          if (to === undefined) return
          e.preventDefault()
          set(splitPercent(to))
        }}
      >
        <span>
          <GripVertical />
        </span>
      </div>
    </div>
  )
}
