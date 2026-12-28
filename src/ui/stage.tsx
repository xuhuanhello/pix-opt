import { useRef, useState, useEffect, type CSSProperties, type PointerEvent } from 'react'
import {
  Hand,
  Pencil,
  Eraser,
  Shield,
  PaintBucket,
  Pipette,
  Grid2x2,
  Columns2,
  ArrowLeftRight,
  GripVertical,
  ImagePlus,
  BrushCleaning,
} from 'lucide-react'
import { type Edit, type Result } from '../style'
import { type State, url } from './bridge'
import { Background, ZoomControls } from './comparison'
import { MAX_ZOOM, stepZoom, splitPercent, anchoredZoom, layersFor, splitClip } from './viewport'
export type Point = { x: number; y: number }
type Tool = Edit['op'] | 'pick' | 'pan'
export type View = 'before' | 'split' | 'after'
type Props = {
  swapped: boolean
  swap: (v: boolean) => void
  bg: number
  setBg: (n: number) => void
  view: View
  setView: (v: View) => void
  chooseSource: (s: string) => void
  chooseResult: (s: string) => void
  resultKey: string
  loadReference: () => void
  state: State
  result?: Result
  source: string
  readOnly: boolean
  point?: Point
  focus?: Point
  color: string
  open: () => void
  select: (p?: Point) => void
  paint: (e: Edit[]) => void
  pick: (c: string) => void
  busy: boolean
}
export function Stage({
  bg,
  setBg,
  swapped,
  swap,
  view,
  setView,
  chooseSource,
  chooseResult,
  resultKey,
  loadReference,
  state,
  result,
  source,
  readOnly,
  point,
  focus,
  color,
  open,
  select,
  paint,
  pick,
  busy,
}: Props) {
  const [tool, setTool] = useState<Tool>('pan'),
    [grid, setGrid] = useState(false)
  const [ratio, setRatio] = useState(50),
    [space, setSpace] = useState(false)
  const split = view === 'split'
  const [offset, move] = useState({ x: 0, y: 0 }),
    [zoom, scale] = useState<number | null>(null),
    [size, resize] = useState({ w: 0, h: 0 })
  const [stroke, draw] = useState<Edit[]>([])
  const canvas = useRef<HTMLDivElement>(null),
    img = useRef<HTMLImageElement>(null)
  const drag = useRef<
    { id: number; x: number; y: number; split: boolean; pan: boolean; ox: number; oy: number } | undefined
  >(undefined)
  const buffer = useRef<Edit[]>([])
  const frame = result?.report.output,
    w = frame?.width || 1,
    h = frame?.height || 1
  const fit = Math.max(0.01, Math.min((size.w - 56) / w, (size.h - 122) / h, 8))
  const z = zoom ?? fit
  const left = Math.round((size.w - w * z) / 2 + offset.x),
    top = Math.round((size.h - h * z) / 2 + offset.y - 4)
  function reset() {
    scale(null)
    move({ x: 0, y: 0 })
    setGrid(false)
    select(undefined)
  }
  function zoomAt(to: number, x = size.w / 2, y = size.h / 2 - 4) {
    const v = Math.min(MAX_ZOOM, Math.max(1, Math.round(to)))
    if (v === z && zoom !== null) return
    move({
      x: anchoredZoom(z, v, size.w / 2, offset.x, x),
      y: anchoredZoom(z, v, size.h / 2 - 4, offset.y, y),
    })
    if (v < 4) setGrid(false)
    scale(v)
  }
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => resize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(canvas.current!)
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Space' && e.type === 'keyup') setSpace(false)
      if (
        e.code === 'Space' &&
        !document.querySelector('dialog[open]') &&
        !/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName) &&
        !(e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible'))
      ) {
        setSpace(e.type === 'keydown')
        e.preventDefault()
      }
    }
    const cancel = () => setSpace(false)
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', key)
    window.addEventListener('blur', cancel)
    return () => {
      ro.disconnect()
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', key)
      window.removeEventListener('blur', cancel)
    }
  }, [])
  useEffect(() => {
    reset()
    setTool('pan')
    setRatio(50)
    swap(false)
  }, [state.source?.data, w, h])
  useEffect(() => {
    if (focus) {
      setView('after')
      scale(8)
      move({ x: (w / 2 - focus.x - 0.5) * 8, y: (h / 2 - focus.y - 0.5) * 8 })
      select(focus)
      setGrid(true)
    }
  }, [focus])
  useEffect(() => {
    if (readOnly || view !== 'after') setTool('pan')
  }, [readOnly, view])
  const { alternatives, baseline, output } = layersFor(state, source, resultKey)
  const outputName = output.label
  const flip = swapped
  useEffect(() => {
    if (split) setRatio(50)
  }, [baseline.key, output.key, state.ref?.data, split])
  const aLabel = source === 'ref' ? '参考图' : source === 'original' ? '原图' : '对照'
  const pickView = (v: View) => {
    if (v === 'split' && (ratio === 100 || ratio === 0)) setRatio(50)
    setView(v)
  }
  const before = (
    <div className={'layer layer-a ' + (view === 'after' ? 'dim' : '')} title={baseline.label}>
      <b>{split ? (flip ? '右' : '左') : 'A'}</b>
      <select
        aria-label="对照图"
        value={baseline.key}
        onChange={(e) => {
          chooseSource(e.target.value)
          pickView('split')
        }}
      >
        {alternatives.map((a) => (
          <option key={a.key} value={a.key}>
            {a.label}
          </option>
        ))}
      </select>
      <button title="加载参考图" aria-label="加载参考图" disabled={busy} onClick={loadReference}>
        <ImagePlus />
      </button>
    </div>
  )
  const after = (
    <div className={'layer layer-b ' + (view === 'before' ? 'dim' : '')} title={'导出结果 · ' + outputName}>
      <b>{split ? (flip ? '左' : '右') : 'B'}</b>
      {state.branches.length ? (
        <select aria-label="结果版本" value={resultKey} onChange={(e) => chooseResult(e.target.value)}>
          <option value="">结果 · 本地整理</option>
          {state.branches.map((b, i) => (
            <option key={b.key} value={b.key}>
              结果 · {b.name} · {i + 1}
            </option>
          ))}
        </select>
      ) : (
        <strong>结果 · 本地整理</strong>
      )}
    </div>
  )
  function coords(e: PointerEvent) {
    const r = canvas.current!.getBoundingClientRect()
    return { x: Math.floor((e.clientX - r.left - left) / z), y: Math.floor((e.clientY - r.top - top) / z) }
  }
  function strokePoint(p: Point) {
    if (p.x < 0 || p.x >= w || p.y < 0 || p.y >= h || tool === 'pan' || tool === 'pick') return
    const last = buffer.current.at(-1) ?? p,
      steps = Math.max(1, Math.abs(p.x - last.x), Math.abs(p.y - last.y))
    for (let i = 1; i <= steps; i++) {
      const x = Math.round(last.x + ((p.x - last.x) * i) / steps),
        y = Math.round(last.y + ((p.y - last.y) * i) / steps)
      if (buffer.current.at(-1)?.x !== x || buffer.current.at(-1)?.y !== y)
        buffer.current.push({ x, y, op: tool, ...(tool === 'paint' || tool === 'fill' ? { color } : {}) })
    }
    draw([...buffer.current])
    select(p)
  }
  function down(e: PointerEvent) {
    if (!frame || drag.current || e.button === 2) return
    const handle = (e.target as Element).closest<HTMLElement>('.splitter')
    const separator = !!handle
    const pan = tool === 'pan' || space || e.button === 1 || readOnly || view !== 'after'
    const p = coords(e)
    if (!separator && !pan && (busy || p.x < 0 || p.y < 0 || p.x >= w || p.y >= h)) return
    if (!separator && !pan && tool === 'pick') {
      const c = document.createElement('canvas')
      c.width = c.height = 1
      const ctx = c.getContext('2d')!
      ctx.drawImage(img.current!, p.x, p.y, 1, 1, 0, 0, 1, 1)
      const rgb = ctx.getImageData(0, 0, 1, 1).data
      if (rgb[3])
        pick(
          '#' +
            [...rgb.slice(0, 3)]
              .map((x) => x.toString(16).padStart(2, '0'))
              .join('')
              .toUpperCase(),
        )
      select(p)
      return
    }
    handle?.focus({ preventScroll: true })
    const capture = handle ?? e.currentTarget
    capture.setPointerCapture(e.pointerId)
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ox: offset.x,
      oy: offset.y,
      split: separator,
      pan,
    }
    if (!pan && !separator) strokePoint(p)
  }
  function motion(e: PointerEvent) {
    const d = drag.current
    if (d?.id !== e.pointerId) return
    if (d.split)
      setRatio(splitPercent(((e.clientX - canvas.current!.getBoundingClientRect().left) * 100) / size.w))
    else if (d.pan) move({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y })
    else if (!['cut', 'fill'].includes(tool)) strokePoint(coords(e))
  }
  function up(e: PointerEvent) {
    const d = drag.current
    if (d?.id !== e.pointerId) return
    drag.current = undefined
    if (
      e.type === 'pointerup' &&
      d?.pan &&
      !d.split &&
      Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 4
    ) {
      const p = coords(e)
      select(p.x >= 0 && p.x < w && p.y >= 0 && p.y < h ? p : undefined)
    }
    if (buffer.current.length && e.type === 'pointerup') paint(buffer.current)
    draw([])
    buffer.current = []
  }
  const scene = { left, top, width: w * z, height: h * z }
  const tools = [
    ['pan', Hand, '平移 · 空格'],
    ['pick', Pipette, '取色'],
    ['paint', Pencil, '补线'],
    ['erase', Eraser, '擦除单格'],
    ['fill', PaintBucket, '替换相连同色'],
    ['cut', BrushCleaning, '清除相连同色'],
    ['protect', Shield, '保护像素'],
  ] as const
  const pos = (p: Point): CSSProperties => ({ left: p.x * z, top: p.y * z, width: z, height: z })
  return (
    <>
      {result && (
        <div className="layers">
          {flip ? after : before}
          <button
            className="swap"
            title={split ? '交换左右图层' : '开启滑动对比'}
            aria-label={split ? '交换左右图层' : '开启滑动对比'}
            onClick={() => {
              if (split) swap(!swapped)
              else pickView('split')
            }}
          >
            {split ? <ArrowLeftRight /> : <Columns2 />}
          </button>
          {flip ? before : after}
        </div>
      )}
      <section ref={canvas} className={'stage bg' + bg}>
        {result ? (
          <>
            <div
              className="surface"
              style={{ cursor: tool === 'pan' || space ? 'grab' : 'crosshair' }}
              onPointerDown={down}
              onPointerMove={motion}
              onPointerUp={up}
              onPointerCancel={up}
              onLostPointerCapture={up}
              onWheel={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                const next = stepZoom(z, -Math.sign(e.deltaY))
                if (next !== z) zoomAt(next, e.clientX - r.left, e.clientY - r.top)
              }}
            >
              <div className="scene" style={scene}>
                <img
                  ref={img}
                  hidden={view === 'before'}
                  alt={'结果 · ' + outputName}
                  src={url(result.png)}
                />
                {view !== 'after' && baseline.data && (
                  <div
                    className={'before bg' + bg}
                    style={{
                      clipPath: split ? splitClip(left, w * z, (size.w * ratio) / 100, flip) : undefined,
                      backgroundPosition: -left + 'px ' + -top + 'px',
                    }}
                  >
                    <img alt={baseline.label} src={url(baseline.data)} />
                  </div>
                )}
                {grid && z >= 4 && <div className="grid" style={{ backgroundSize: z + 'px ' + z + 'px' }} />}
                {stroke.map((e, i) => (
                  <i key={i} style={{ ...pos(e), background: e.color || '#69eaba' }} />
                ))}
                {tool === 'protect' &&
                  state.edits
                    .filter((e) => e.op === 'protect')
                    .map((p, i) => <i key={i} style={{ ...pos(p), background: '#60eab998' }} />)}
                {point && <i className="mark" style={pos(point)} />}
              </div>
              {split && (
                <div
                  className="splitter"
                  role="slider"
                  aria-label="左右对比分隔线"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(ratio)}
                  aria-valuetext={Math.round(ratio) + '% ' + (flip ? outputName : baseline.label)}
                  tabIndex={0}
                  style={{ left: ratio + '%' }}
                  title="拖动对比，双击居中"
                  onDoubleClick={() => setRatio(50)}
                  onKeyDown={(e) => {
                    const step = e.shiftKey ? 10 : 1
                    const n = (
                      {
                        ArrowLeft: ratio - step,
                        ArrowRight: ratio + step,
                        Home: 0,
                        End: 100,
                        Enter: 50,
                      } as Record<string, number>
                    )[e.key]
                    if (n !== undefined) {
                      e.preventDefault()
                      setRatio(splitPercent(n))
                    }
                  }}
                >
                  <span>
                    <GripVertical />
                  </span>
                </div>
              )}
            </div>
            <div className="rail float">
              {tools.map(([key, Icon, label]) => (
                <button
                  key={key}
                  aria-label={label}
                  title={label}
                  disabled={readOnly && key !== 'pan'}
                  className={tool === key ? 'active' : ''}
                  onClick={() => {
                    setTool(key)
                    if (key !== 'pan') {
                      setView('after')
                      if (z < 3) zoomAt(4)
                    }
                  }}
                >
                  <Icon />
                </button>
              ))}
            </div>
            <div className={'float modesView' + (flip ? ' reversed' : '')} role="group" aria-label="画布模式">
              <button aria-pressed={view === 'before'} onClick={() => pickView('before')}>
                {aLabel}
              </button>
              <button aria-pressed={split} onClick={() => pickView('split')}>
                <Columns2 />
                滑动对比
              </button>
              <button aria-pressed={view === 'after'} onClick={() => pickView('after')}>
                结果
              </button>
            </div>
            <div className="float view">
              <Background bg={bg} setBg={setBg} />
              <em />
              <button
                title={grid ? '关闭网格' : z < 4 ? '显示网格并放大到 4×' : '显示像素网格'}
                aria-pressed={grid}
                aria-label="像素网格"
                className={grid ? 'active' : ''}
                onClick={() => {
                  if (!grid && z < 4) zoomAt(4)
                  setGrid(!grid)
                }}
              >
                <Grid2x2 />
                <span>网格 {grid ? '开' : '关'}</span>
              </button>
            </div>
            <ZoomControls z={z} zoom={zoom} zoomAt={zoomAt} reset={reset} />
            {point && (
              <div className="coords float">
                {point.x}, {point.y}
              </div>
            )}
          </>
        ) : (
          <button className="dropzone" onClick={open}>
            <ImagePlus size={30} />
            <strong>选择或拖入图片</strong>
            <span>PNG / JPEG · 支持多选</span>
          </button>
        )}
      </section>
    </>
  )
}
