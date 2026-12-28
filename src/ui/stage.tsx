import { useRef, useState, useEffect, type CSSProperties, type PointerEvent } from 'react'
import {
  Hand,
  Pencil,
  Eraser,
  Shield,
  PaintBucket,
  Pipette,
  Minus,
  Plus,
  Scan,
  Grid2x2,
  Columns2,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  BrushCleaning,
} from 'lucide-react'
import { type Edit, type Result } from '../style'
import { type State, url } from './bridge'
export type Point = { x: number; y: number }
type Tool = Edit['op'] | 'pick' | 'pan'
type Props = {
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
    [bg, setBg] = useState(0),
    [grid, setGrid] = useState(false)
  const [split, setSplit] = useState(false),
    [ratio, setRatio] = useState(50),
    [space, setSpace] = useState(false)
  const [offset, move] = useState({ x: 0, y: 0 }),
    [zoom, scale] = useState(0),
    [size, resize] = useState({ w: 0, h: 0 })
  const [stroke, draw] = useState<Edit[]>([])
  const canvas = useRef<HTMLDivElement>(null),
    img = useRef<HTMLImageElement>(null)
  const drag = useRef<
    { x: number; y: number; split: boolean; pan: boolean; ox: number; oy: number } | undefined
  >(undefined)
  const buffer = useRef<Edit[]>([])
  const frame = result?.report.output,
    w = frame?.width || 1,
    h = frame?.height || 1
  const fit = Math.max(0.01, Math.min((size.w - 56) / w, (size.h - 122) / h, 8))
  const z = zoom || fit
  const left = Math.round((size.w - w * z) / 2 + offset.x),
    top = Math.round((size.h - h * z) / 2 + offset.y - 4)
  function reset() {
    scale(0)
    move({ x: 0, y: 0 })
    setGrid(false)
    select(undefined)
  }
  function zoomAt(to: number, x = size.w / 2, y = size.h / 2 - 4) {
    if (!to) {
      reset()
      return
    }
    const v = Math.min(40, Math.max(1, Math.round(to)))
    move({
      x: x - size.w / 2 - ((x - left) * v) / z + (w * v) / 2,
      y: y - size.h / 2 + 4 - ((y - top) * v) / z + (h * v) / 2,
    })
    scale(v)
  }
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => resize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(canvas.current!)
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA|BUTTON/.test((e.target as HTMLElement).tagName)) {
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
    select(undefined)
    setTool('pan')
  }, [state.source?.data, w, h])
  useEffect(() => {
    if (focus) {
      scale(8)
      move({ x: (w / 2 - focus.x - 0.5) * 8, y: (h / 2 - focus.y - 0.5) * 8 })
      select(focus)
      setGrid(true)
    }
  }, [focus])
  useEffect(() => {
    if (readOnly) setTool('pan')
  }, [readOnly])
  const prev = source === 'ref' ? state.ref?.data : source === 'local' ? state.png : state.source?.data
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
    const separator = (e.target as HTMLElement).closest('.splitter') !== null
    const pan = tool === 'pan' || space || e.button === 1 || readOnly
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
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y, split: separator, pan }
    if (!pan && !separator) strokePoint(p)
  }
  function motion(e: PointerEvent) {
    const d = drag.current
    if (!d) return
    if (d.split)
      setRatio(
        Math.max(
          1,
          Math.min(99, ((e.clientX - canvas.current!.getBoundingClientRect().left) * 100) / size.w),
        ),
      )
    else if (d.pan) move({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y })
    else if (!['cut', 'fill'].includes(tool)) strokePoint(coords(e))
  }
  function up(e: PointerEvent) {
    const d = drag.current
    drag.current = undefined
    if (d?.pan && !d.split && Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 4) {
      const p = coords(e)
      select(p.x >= 0 && p.x < w && p.y >= 0 && p.y < h ? p : undefined)
    }
    if (buffer.current.length && e.type !== 'pointercancel') paint(buffer.current)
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
            onWheel={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              zoomAt(
                e.deltaY < 0 ? Math.floor(z) + 1 : Math.ceil(z) - 1,
                e.clientX - r.left,
                e.clientY - r.top,
              )
            }}
          >
            <div className="scene" style={scene}>
              <img ref={img} alt="整理结果" src={url(result.png)} />
              {split && prev && (
                <div
                  className={'before bg' + bg}
                  style={{
                    clipPath: 'inset(0 ' + Math.max(0, left + w * z - (size.w * ratio) / 100) + 'px 0 0)',
                    backgroundPosition: -left + 'px ' + -top + 'px',
                  }}
                >
                  <img alt="对照" src={url(prev)} />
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
            {split && prev && (
              <div className="splitter" style={{ left: ratio + '%' }}>
                <span>
                  <ChevronLeft size={12} />
                  <ChevronRight size={12} />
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
                    setSplit(false)
                    if (z < 3) zoomAt(4)
                  }
                }}
              >
                <Icon />
              </button>
            ))}
          </div>
          <div className="float view">
            <button className={split ? 'active' : ''} title="拖动分隔线对比" onClick={() => setSplit(!split)}>
              <Columns2 />
              {split ? '结束对比' : '对比'}
            </button>
            <button title="切换画布底色" aria-label="切换画布底色" onClick={() => setBg((bg + 1) % 3)}>
              <span className={'chip bg' + ((bg + 1) % 3)} />
            </button>
            <button
              title="像素网格"
              aria-label="像素网格"
              className={grid ? 'active' : ''}
              onClick={() => {
                if (!grid && z < 4) zoomAt(8)
                setGrid(!grid)
              }}
            >
              <Grid2x2 />
            </button>
          </div>
          <div className="float zoom">
            <button title="适应窗口" aria-label="适应窗口" className={!zoom ? 'active' : ''} onClick={reset}>
              <Scan />
            </button>
            <button title="缩小" onClick={() => zoomAt(Math.ceil(z) - 1)}>
              <Minus />
            </button>
            <span>{zoom ? zoom + '×' : Math.round(z * 100) + '%'}</span>
            <button title="放大" onClick={() => zoomAt(Math.floor(z) + 1)}>
              <Plus />
            </button>
            <em />
            {[1, 8].map((n) => (
              <button key={n} className={zoom === n ? 'active' : ''} onClick={() => zoomAt(n)}>
                {n}×
              </button>
            ))}
          </div>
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
  )
}
