import { useState, useRef, useEffect, type PointerEvent, type RefObject } from 'react'
import { ArrowUpDown, Brush, Eraser, Eye, Minus, Play, Plus, Trash2 } from 'lucide-react'
import type { Library } from '../library'
import type { Issue } from '../algorithm'
import type { LibraryProps } from './my-nodes'
import { rpc, url } from './bridge'
import { Picture } from './pictures'
import { kinds } from './node'

type Props = LibraryProps & {
  entry: Extract<Library['entries'][number], { base: 'python' }>
  busy: boolean
  perform: (act: () => Promise<void>) => Promise<void>
}
export function AlgorithmPanel({ ws, intent, labels, entry, busy, perform, saved, addNode }: Props) {
  const sources = ws.nodes.filter((n) => ws.views[n.id]?.image && ws.views[n.id]?.state === 'ready')
  const name = (id: string) => {
    const node = sources.find((n) => n.id === id),
      view = ws.views[id]
    if (!node) return ''
    const title = labels.get(id)?.title || view.name || id
    return kinds[node.kind].label + ' · ' + title + '（' + view.width + ' × ' + view.height + '）'
  }
  const [inputs, feed] = useState(() =>
    entry.inputs.map((_, i) => sources.find((n) => n.id === intent.ids[i])?.id ?? ''),
  )
  const [params, change] = useState<Record<string, string | number | boolean>>(() =>
    Object.fromEntries(entry.fields.map((f) => [f.key, f.default])),
  )
  const [consent, enable] = useState(false)
  const [spots, report] = useState<Issue[]>()
  const [current, focus] = useState(0)
  const [limit, showMore] = useState(100)
  const canvas = useRef<HTMLCanvasElement>(null)
  const a = ws.views[inputs[0]],
    b = ws.views[inputs[1]]
  const mismatch = entry.mask && b && a && (a.width !== b.width || a.height !== b.height)
  const ready = inputs.every((id) => sources.some((n) => n.id === id)) && !mismatch
  // Says what is still missing next to the button that waits for it.
  const [painted, paint] = useState(false)
  const missing = mismatch
    ? '两张图尺寸不同'
    : !ready
      ? '先选好图片'
      : entry.mask && !painted
        ? '先在图上涂出区域'
        : !consent
          ? '先打开左边的开关'
          : ''
  const run = () =>
    perform(async () => {
      const w = await saved()
      if (inputs.some((id) => w.views[id]?.image !== ws.views[id]?.image))
        throw Error('输入图片已变化，请重新确认')
      const mask = canvas.current?.toDataURL('image/png').split(',')[1]
      const result = await rpc({
        op: 'runAlgorithm',
        revision: w.revision,
        id: entry.id,
        digest: entry.digest,
        params,
        inputs,
        mask,
        consent,
      })
      if (result.asset) {
        const origin = w.nodes.find((n) => n.id === inputs[0])!
        addNode(
          { kind: 'image', asset: result.asset },
          intent.at ?? { x: origin.x + origin.w + 84, y: origin.y },
        )
      } else {
        report(result.spots)
        focus(0)
        showMore(100)
      }
    })
  return (
    <>
      <div className="algorithm-body">
        <div className="alg-stage" inert={busy}>
          {mismatch ? (
            <p>两张图尺寸不同，请先对齐像素网格</p>
          ) : spots?.length ? (
            <SpotGrid node={inputs[0]} issue={spots[current]} />
          ) : a?.image ? (
            entry.mask ? (
              <MaskEditor
                key={inputs.join('/') + a.image + (b?.image || '')}
                canvas={canvas}
                image={a.image}
                candidate={b?.image}
                w={a.width!}
                h={a.height!}
                painted={paint}
              />
            ) : (
              <Picture of={a.image} alt="输入图片" />
            )
          ) : (
            <p>从画布选择{entry.inputs[0]}</p>
          )}
        </div>
        <fieldset className="alg-params" disabled={busy}>
          <div className="alg-selectors">
            {entry.inputs.map((label, i) => (
              <label key={i}>
                {label}
                <span className="alg-source">
                  {ws.views[inputs[i]]?.image && <Picture of={ws.views[inputs[i]].image!} />}
                  <select
                    aria-label={label}
                    value={inputs[i]}
                    onChange={(e) => {
                      feed(inputs.map((v, j) => (i === j ? e.target.value : v)))
                      report(undefined)
                    }}
                  >
                    <option value="">选择图片</option>
                    {sources.map((n) => (
                      <option key={n.id} value={n.id}>
                        {name(n.id)}
                      </option>
                    ))}
                  </select>
                </span>
              </label>
            ))}
            {inputs.length === 2 && (
              <button
                className="swap"
                aria-label="交换两张输入图"
                title="把两张图对调"
                onClick={() => {
                  feed([...inputs].reverse())
                  report(undefined)
                }}
              >
                <ArrowUpDown />
                对调
              </button>
            )}
          </div>
          {entry.fields.map((f) => {
            const update = (value: string | number | boolean) => {
              change({ ...params, [f.key]: value })
              report(undefined)
            }
            return (
              <label key={f.key} className="alg-field">
                {f.label}
                {f.type === 'boolean' ? (
                  <input
                    type="checkbox"
                    checked={!!params[f.key]}
                    onChange={(e) => update(e.target.checked)}
                  />
                ) : f.type === 'select' ? (
                  <select value={String(params[f.key])} onChange={(e) => update(e.target.value)}>
                    {f.choices.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="number"
                    min={f.min}
                    max={f.max}
                    value={Number(params[f.key])}
                    onChange={(e) => update(+e.target.value)}
                  />
                )}
              </label>
            )
          })}
          {entry.mask && <small>在图上涂出要采纳的区域。选区外保留底图。</small>}
          {spots && (
            <div className="alg-issues">
              <div className="issue-count">
                <strong>{spots.length ? '待检查 · ' + spots.length : '未发现待检查区域'}</strong>
                <button className="text" onClick={() => report(undefined)}>
                  调整参数
                </button>
              </div>
              {spots.slice(0, limit).map((s, i) => (
                <button key={i} aria-pressed={current === i} onClick={() => focus(i)}>
                  <i style={{ background: s.color }} />
                  {s.x}, {s.y}
                  <small>
                    {s.label} {s.size && s.size + ' 格'}
                  </small>
                </button>
              ))}
              {spots.length > limit && (
                <button className="text" onClick={() => showMore(limit + 100)}>
                  显示更多
                </button>
              )}
            </div>
          )}
        </fieldset>
      </div>
      <footer className="alg-footer">
        <label title={entry.id + ' · v' + entry.version + ' · ' + entry.digest}>
          <input
            type="checkbox"
            disabled={busy}
            checked={consent}
            onChange={(e) => enable(e.target.checked)}
          />
          <span>
            允许运行本机 Python 脚本
            <small>
              {entry.builtin ? '插件内置' : '本机用户权限'} · {entry.id}/run.py
            </small>
          </span>
        </label>
        {missing && !busy && <em>{missing}</em>}
        <button className="primary" onClick={run} disabled={busy || !!missing}>
          <Play />
          {busy ? '运行中' : entry.result === 'spots' ? '开始检查' : '生成独立图片'}
        </button>
      </footer>
    </>
  )
}

function SpotGrid({ node, issue }: { node: string; issue: Issue }) {
  const [grid, set] = useState<{ src: string; x: number; y: number; w: number; h: number }>()
  const [error, fail] = useState('')
  useEffect(() => {
    let stale = false
    set(undefined)
    fail('')
    rpc({ op: 'inspect', node, x: issue.x, y: issue.y, span: 25, zoom: 16 })
      .then(({ area, data }) => {
        if (!stale)
          set({
            src: url(data),
            x: (100 * (issue.x - area.left)) / area.cols,
            y: (100 * (issue.y - area.top)) / area.rows,
            w: 100 / area.cols,
            h: 100 / area.rows,
          })
      })
      .catch((e) => {
        if (!stale) fail(e.message)
      })
    return () => {
      stale = true
    }
  }, [node, issue])
  return grid ? (
    <div className="alg-grid">
      <img alt="坐标网格" src={grid.src} />
      <i style={{ left: grid.x + '%', top: grid.y + '%', width: grid.w + '%', height: grid.h + '%' }} />
    </div>
  ) : (
    <p>{error || '读取中'}</p>
  )
}

function MaskEditor({
  canvas,
  image,
  candidate,
  w,
  h,
  painted,
}: {
  canvas: RefObject<HTMLCanvasElement | null>
  image: string
  candidate?: string
  w: number
  h: number
  painted: (any: boolean) => void
}) {
  const [size, brush] = useState(15),
    [erase, rub] = useState(false),
    [zoom, scale] = useState(1),
    [peek, show] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const last = useRef<{ x: number; y: number } | undefined>(undefined)
  const [fit, resize] = useState(1)
  // Another picture starts with an empty selection.
  useEffect(() => painted(false), [])
  useEffect(() => {
    const el = viewport.current!
    const observer = new ResizeObserver(() =>
      resize(Math.min((el.clientWidth - 8) / w, (el.clientHeight - 8) / h)),
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [w, h])
  function paint(e: PointerEvent<HTMLCanvasElement>) {
    const el = e.currentTarget
    if (!el.hasPointerCapture(e.pointerId)) return
    const rect = el.getBoundingClientRect(),
      ctx = el.getContext('2d')!
    const x = Math.floor(((e.clientX - rect.left) * w) / rect.width),
      y = Math.floor(((e.clientY - rect.top) * h) / rect.height)
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
    ctx.fillStyle = '#ff58b2'
    const start = last.current ?? { x, y },
      dx = x - start.x,
      dy = y - start.y
    const steps = Math.max(1, Math.abs(dx), Math.abs(dy))
    // Stamp on the image grid, including a single click. The mask contains only 0 or 255 alpha.
    for (let i = 1; i <= steps; i++) {
      const cx = start.x + Math.round((dx * i) / steps),
        cy = start.y + Math.round((dy * i) / steps)
      for (let row = 0; row < size; row++) {
        const radius = Math.sqrt((size / 2) ** 2 - (row + 0.5 - size / 2) ** 2)
        const inset = Math.ceil((size - 1) / 2 - radius)
        ctx.fillRect(cx - Math.floor(size / 2) + inset, cy - Math.floor(size / 2) + row, size - inset * 2, 1)
      }
    }
    last.current = { x, y }
    if (!erase) painted(true)
  }
  const zoomTo = (next: number) => {
    const el = viewport.current!
    const left = (el.scrollLeft + el.clientWidth / 2) / Math.max(el.clientWidth, w * zoom * fit)
    const top = (el.scrollTop + el.clientHeight / 2) / Math.max(el.clientHeight, h * zoom * fit)
    scale(next)
    requestAnimationFrame(() =>
      el.scrollTo(left * w * fit * next - el.clientWidth / 2, top * h * fit * next - el.clientHeight / 2),
    )
  }
  return (
    <div className="mask-editor">
      <div ref={viewport} className="mask-view">
        <div style={{ width: Math.max(1, fit * w * zoom), height: Math.max(1, fit * h * zoom) }}>
          <Picture of={image} alt="选区底图" />
          {candidate && peek && <Picture of={candidate} alt="候选图" />}
          <canvas
            aria-label="涂选采纳区域"
            ref={canvas}
            width={w}
            height={h}
            style={{ cursor: erase ? 'cell' : 'crosshair' }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              last.current = undefined
              paint(e)
            }}
            onPointerMove={paint}
            onPointerUp={(e) => {
              if (!erase) return
              const { data } = e.currentTarget.getContext('2d')!.getImageData(0, 0, w, h)
              painted(data.some((v, i) => i % 4 === 3 && v > 0))
            }}
          />
        </div>
      </div>
      <div className="mask-tools">
        <button aria-label="涂选" title="涂选" aria-pressed={!erase} onClick={() => rub(false)}>
          <Brush />
        </button>
        <button aria-label="擦除选区" title="擦除选区" aria-pressed={erase} onClick={() => rub(true)}>
          <Eraser />
        </button>
        <input
          type="range"
          aria-label="选区笔宽"
          min="1"
          max="72"
          value={size}
          onChange={(e) => brush(+e.target.value)}
        />
        <small>{size} 格</small>
        <button
          title="清空选区"
          aria-label="清空选区"
          onClick={() => {
            canvas.current?.getContext('2d')?.clearRect(0, 0, w, h)
            painted(false)
          }}
        >
          <Trash2 />
        </button>
        {candidate && (
          <button title="在底图和候选图之间切换" aria-pressed={peek} onClick={() => show(!peek)}>
            <Eye />
            看候选图
          </button>
        )}
        <button aria-label="缩小选区视图" disabled={zoom <= 1} onClick={() => zoomTo(zoom / 2)}>
          <Minus />
        </button>
        <button aria-label="放大选区视图" disabled={zoom >= 16} onClick={() => zoomTo(zoom * 2)}>
          <Plus />
        </button>
      </div>
    </div>
  )
}
