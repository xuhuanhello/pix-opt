import { useRef, useState, useEffect } from 'react'
import { Scan, Minus, Plus, Check, ChevronDown, Maximize2, X, Columns2, ArrowLeftRight } from 'lucide-react'
import { url, type State } from './bridge'
import { stepZoom, MAX_ZOOM, anchoredZoom, layersFor } from './viewport'

export function ZoomControls({
  z,
  zoom,
  zoomAt,
  reset,
}: {
  z: number
  zoom: number | null
  zoomAt: (n: number) => void
  reset: () => void
}) {
  return (
    <div className="float zoom">
      <button title="适应窗口" aria-label="适应窗口" className={!zoom ? 'active' : ''} onClick={reset}>
        <Scan />
      </button>
      <button title="缩小" aria-label="缩小" disabled={z <= 1} onClick={() => zoomAt(stepZoom(z, -1))}>
        <Minus />
      </button>
      <span aria-label="当前缩放">{zoom === null ? '适应 ' + Math.round(z * 100) + '%' : zoom + '×'}</span>
      <button title="放大" aria-label="放大" disabled={z >= MAX_ZOOM} onClick={() => zoomAt(stepZoom(z, 1))}>
        <Plus />
      </button>
      <em />
      {[1, 8].map((n) => (
        <button key={n} className={zoom === n ? 'active' : ''} onClick={() => zoomAt(n)}>
          {n}×
        </button>
      ))}
    </div>
  )
}
const backgrounds = ['棋盘格', '浅色', '深色']
export function Background({ bg, setBg }: { bg: number; setBg: (n: number) => void }) {
  const [open, toggle] = useState(false)
  const wrap = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const dismiss = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) toggle(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        toggle(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div
      className="background"
      ref={wrap}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) toggle(false)
      }}
    >
      <button
        ref={trigger}
        aria-label={'画布底色 · ' + backgrounds[bg]}
        title={'画布底色 · ' + backgrounds[bg]}
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span className={'chip bg' + bg} />
        <span className="bg-name">{backgrounds[bg]}</span>
        <ChevronDown />
      </button>
      {open && (
        <div className="bg-options" role="group" aria-label="画布底色">
          {backgrounds.map((name, i) => (
            <button
              key={i}
              aria-pressed={bg === i}
              onClick={() => {
                setBg(i)
                toggle(false)
                trigger.current?.focus()
              }}
            >
              <span className={'chip bg' + i} />
              {name}
              {bg === i && <Check />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

type Pair = { a: string; b: string; reverse: boolean }
type Props = {
  state: State
  pair: Pair
  bg: number
  setBg: (bg: number) => void
  apply: (p: Pair) => void
  load: () => void
}
export function PreviewPanel(props: Props) {
  const { state, pair, apply, bg } = props
  const { output, baseline, results } = layersFor(state, pair.a, pair.b)
  const [open, show] = useState(false)
  if (!state.png)
    return (
      <button className="outline" onClick={props.load}>
        打开图片进行对比
      </button>
    )
  const left = pair.reverse ? output : baseline,
    right = pair.reverse ? baseline : output
  return (
    <>
      <div className="preview-heading">
        <h3>版本对比</h3>
        <button onClick={() => show(true)}>
          <Maximize2 />
          并排查看
        </button>
      </div>
      <button className="preview-pair" aria-label="打开并排对比窗口" onClick={() => show(true)}>
        {[left, right].map((item, i) => (
          <span key={item.key} className={item === output ? 'layer-b' : 'layer-a'} title={item.label}>
            <span className={'mini-frame bg' + bg}>
              <img src={url(item.data)} alt={item.label} />
            </span>
            <span className="mini-label">
              <b>{i === 0 ? '左' : '右'}</b>
              <span>{item.label}</span>
            </span>
          </span>
        ))}
      </button>
      {results.length > 1 && (
        <div className="versions">
          {results.map((item) => (
            <button
              key={item.key}
              title={'查看 ' + item.label}
              aria-pressed={item === output}
              onClick={() =>
                apply({
                  a: item.key === 'local' ? (state.ref ? 'ref' : 'original') : 'local',
                  b: item.key,
                  reverse: false,
                })
              }
            >
              <img alt="" src={url(item.data)} />
              <span>{item.label}</span>
              {item === output && <Check />}
            </button>
          ))}
        </div>
      )}
      {open && <CompareWindow {...props} close={() => show(false)} />}
    </>
  )
}

function CompareWindow({ state, pair, close, apply, bg, setBg }: Props & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null),
    area = useRef<HTMLDivElement>(null)
  const [selection, select] = useState(pair)
  const { a, b, reverse } = selection
  const { baseline, output, alternatives, results } = layersFor(state, a, b)
  const [size, resize] = useState({ width: 1, height: 1 })
  const [zoom, scale] = useState<number | null>(null),
    [offset, move] = useState({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; id: number } | null>(null)
  const { width, height } = state.report!.output
  const fit = Math.max(0.01, Math.min((size.width - 24) / width, (size.height - 32) / height, 8))
  const z = zoom ?? fit
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const ro = new ResizeObserver(([e]) =>
      resize({ width: e.contentRect.width, height: e.contentRect.height }),
    )
    ro.observe(area.current!)
    return () => {
      ro.disconnect()
      dialog.close()
    }
  }, [])
  function zoomAt(n: number, x = 0, y = 0) {
    if (n === z && zoom !== null) return
    move({ x: anchoredZoom(z, n, 0, offset.x, x), y: anchoredZoom(z, n, 0, offset.y, y) })
    scale(n)
  }
  const reset = () => {
    move({ x: 0, y: 0 })
    scale(null)
  }
  const pane = (isResult: boolean) => {
    const version = isResult ? output : baseline
    const entries = isResult ? results : alternatives
    return (
      <section className={isResult ? 'layer-b' : 'layer-a'}>
        <div className="pane-label">
          <strong>{isResult ? '结果' : '对照'}</strong>
          <select
            aria-label={isResult ? '并排结果' : '并排对照'}
            value={version.key}
            title={version.label}
            disabled={entries.length === 1}
            onChange={(e) => {
              const k = e.target.value
              select(isResult ? { a: k === a ? output.key : a, b: k, reverse } : { ...selection, a: k })
            }}
          >
            {entries.map((v) => (
              <option key={v.key} value={v.key}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
        <div
          className={'pane bg' + bg}
          ref={isResult ? area : undefined}
          onPointerDown={(e) => {
            if (drag.current || e.button > 1) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { x: e.clientX - offset.x, y: e.clientY - offset.y, id: e.pointerId }
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (d && d.id === e.pointerId) move({ x: e.clientX - d.x, y: e.clientY - d.y })
          }}
          onLostPointerCapture={() => {
            drag.current = null
          }}
          onDoubleClick={reset}
          onWheel={(e) => {
            const r = e.currentTarget.getBoundingClientRect(),
              next = stepZoom(z, -Math.sign(e.deltaY))
            if (next !== z) zoomAt(next, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2)
          }}
        >
          <img
            alt={version.label}
            draggable={false}
            src={url(version.data)}
            style={{
              width: width * z,
              height: height * z,
              left: Math.round((size.width - width * z) / 2 + offset.x),
              top: Math.round((size.height - height * z) / 2 + offset.y),
            }}
          />
        </div>
      </section>
    )
  }
  return (
    <dialog className="compare-window" ref={ref} aria-label="并排对比" onCancel={close}>
      <div className="compare-head">
        <Columns2 />
        <h2>并排对比</h2>
        <div className="spacer" />
        <Background bg={bg} setBg={setBg} />
        <button
          aria-label="交换窗口左右"
          title="交换左右"
          onClick={() => select({ ...selection, reverse: !reverse })}
        >
          <ArrowLeftRight />
        </button>
        <button aria-label="关闭对比" title="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="panes">
        {pane(reverse)}
        {pane(!reverse)}
      </div>
      <div className="compare-foot">
        <span>同步缩放与平移</span>
        <ZoomControls zoom={zoom} z={z} zoomAt={zoomAt} reset={reset} />
        <button
          className="primary"
          onClick={() => {
            apply({ a: baseline.key, b: output.key, reverse })
            close()
          }}
        >
          <Columns2 />
          在画布中对比
        </button>
      </div>
    </dialog>
  )
}
