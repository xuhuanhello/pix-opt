import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import {
  ArrowLeft,
  BrushCleaning,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Eye,
  Grid2x2,
  Hand,
  LoaderCircle,
  Minus,
  PaintBucket,
  Pencil,
  Pipette,
  Plus,
  Redo2,
  Scan,
  Shield,
  Undo2,
} from 'lucide-react'
import type { Edit } from '../style'
import type { Of, View } from '../graph'
import { Background } from './controls'
import { Picture, usePicture } from './pictures'
import { MAX_ZOOM, anchoredZoom, stepZoom, type Point } from './viewport'

type Tool = Edit['op'] | 'pick' | 'pan'
const tools = [
  ['pan', Hand, '移动', 'V', '拖动画面，按住空格也可以'],
  ['pick', Pipette, '取色', 'I', '点一格，把它的颜色拿来画'],
  ['paint', Pencil, '画笔', 'B', '用选中的颜色补一格'],
  ['erase', Eraser, '橡皮', 'E', '擦成透明'],
  ['fill', PaintBucket, '填充', 'G', '把相连的同色块换成选中的颜色'],
  ['cut', BrushCleaning, '清块', 'X', '把相连的同色块擦成透明'],
  ['protect', Shield, '保护', 'P', '重新整理时保住这一格'],
] as const
type Props = {
  node: Of<'tidy'>
  view?: View
  before?: View
  spot?: number
  bg: number
  setBg: (n: number) => void
  paint: (edits: Edit[]) => void
  undo?: () => void
  redo?: () => void
  close: () => void
}
export function PixelEditor({ node, view, before, spot, bg, setBg, paint, undo, redo, close }: Props) {
  const report = view?.report,
    w = view?.width ?? 1,
    h = view?.height ?? 1
  const colors = report?.palette ?? node.settings.palette
  const [tool, setTool] = useState<Tool>(spot === undefined ? 'paint' : 'pan'),
    [chosen, choose] = useState(''),
    [grid, setGrid] = useState(true),
    [peek, setPeek] = useState(false),
    [space, holdSpace] = useState(false)
  const [offset, move] = useState<Point>({ x: 0, y: 0 }),
    [zoom, scale] = useState<number | null>(null),
    [size, resize] = useState({ w: 0, h: 0 })
  const [point, mark] = useState<Point>(),
    [at, visit] = useState(-1),
    [ghost, setGhost] = useState<Edit[]>([])
  const canvas = useRef<HTMLDivElement>(null),
    drag = useRef<{ id: number; x: number; y: number; pan: boolean; ox: number; oy: number }>(undefined),
    stroke = useRef<Edit[]>([])
  const src = usePicture(view?.image)
  const color = colors.includes(chosen) ? chosen : (colors.find((c) => c !== '#000000') ?? '#000000')
  const fit = Math.max(0.05, Math.min((size.w - 48) / w, (size.h - 48) / h, MAX_ZOOM))
  const z = zoom ?? (fit > 1 ? Math.floor(fit) : fit)
  const left = Math.round((size.w - w * z) / 2 + offset.x),
    top = Math.round((size.h - h * z) / 2 + offset.y)
  const spots = report?.spots ?? []

  function reset() {
    scale(null)
    move({ x: 0, y: 0 })
  }
  function zoomTo(to: number, x = size.w / 2, y = size.h / 2) {
    if (to === z) return
    move({
      x: anchoredZoom(z, to, size.w / 2, offset.x, x),
      y: anchoredZoom(z, to, size.h / 2, offset.y, y),
    })
    scale(to)
  }
  function goTo(i: number) {
    const s = spots[(i + spots.length) % spots.length]
    if (!s) return
    const k = Math.max(12, Math.floor(fit))
    visit((i + spots.length) % spots.length)
    scale(k)
    move({ x: (w / 2 - s.x - 0.5) * k, y: (h / 2 - s.y - 0.5) * k })
    mark({ x: s.x, y: s.y })
  }
  const latest = useRef({ z, zoomTo, close, undo, redo })
  latest.current = { z, zoomTo, close, undo, redo }
  useLayoutEffect(() => {
    const area = canvas.current!
    const read = () => resize({ w: area.clientWidth, h: area.clientHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(area)
    let rest = 0
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      // One notch is one zoom step, a trackpad has to travel a little for each.
      rest += e.deltaMode ? e.deltaY * 30 : e.deltaY
      if (Math.abs(rest) < 24) return
      const { z, zoomTo } = latest.current,
        r = area.getBoundingClientRect()
      zoomTo(stepZoom(z, -Math.sign(rest)), e.clientX - r.left, e.clientY - r.top)
      rest = 0
    }
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        if (e.type === 'keydown') e.preventDefault()
        holdSpace(e.type === 'keydown')
        return
      }
      if (e.type === 'keyup') return
      const { close, undo, redo } = latest.current
      if (e.key === 'Escape') close()
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo?.()
        else undo?.()
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const hit = tools.find((t) => t[3] === e.key.toUpperCase())
        if (hit) setTool(hit[0])
      }
    }
    const blur = () => holdSpace(false)
    area.addEventListener('wheel', wheel, { passive: false })
    addEventListener('keydown', key)
    addEventListener('keyup', key)
    addEventListener('blur', blur)
    return () => {
      ro.disconnect()
      area.removeEventListener('wheel', wheel)
      removeEventListener('keydown', key)
      removeEventListener('keyup', key)
      removeEventListener('blur', blur)
    }
  }, [])
  useEffect(() => {
    if (spot !== undefined && size.w) goTo(spot)
  }, [spot, !!size.w])
  // Strokes stay visible until the redrawn picture includes them.
  useEffect(() => setGhost([...stroke.current]), [src, view?.state === 'error'])

  function cell(e: PointerEvent): Point {
    const r = canvas.current!.getBoundingClientRect()
    return { x: Math.floor((e.clientX - r.left - left) / z), y: Math.floor((e.clientY - r.top - top) / z) }
  }
  const within = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h
  function draw(p: Point) {
    if (tool === 'pan' || tool === 'pick' || !within(p)) return
    const from = stroke.current.length,
      last = stroke.current.at(-1) ?? p,
      steps = Math.max(1, Math.abs(p.x - last.x), Math.abs(p.y - last.y))
    for (let i = 1; i <= steps; i++) {
      const x = Math.round(last.x + ((p.x - last.x) * i) / steps),
        y = Math.round(last.y + ((p.y - last.y) * i) / steps)
      const prior = stroke.current.at(-1)
      if (prior?.x !== x || prior.y !== y)
        stroke.current.push({ x, y, op: tool, ...(tool === 'paint' || tool === 'fill' ? { color } : {}) })
    }
    const added = stroke.current.slice(from)
    setGhost((old) => [...old, ...added])
    mark(p)
  }
  function pickColor(p: Point) {
    const image = canvas.current!.querySelector<HTMLImageElement>('.pixels > img')
    if (!image) return
    const c = document.createElement('canvas')
    c.width = c.height = 1
    const ctx = c.getContext('2d')!
    ctx.drawImage(image, p.x, p.y, 1, 1, 0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    if (!a) return
    choose(
      '#' +
        [r, g, b]
          .map((v) => v.toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase(),
    )
    setTool('paint')
    mark(p)
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (drag.current || e.button === 2) return
    const pan = tool === 'pan' || space || e.button === 1,
      p = cell(e)
    if (!pan && !within(p)) return
    if (!pan && tool === 'pick') return pickColor(p)
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, pan, ox: offset.x, oy: offset.y }
    if (!pan) draw(p)
  }
  function motion(e: PointerEvent) {
    const d = drag.current
    if (d?.id !== e.pointerId) {
      const p = cell(e)
      if (!d && (p.x !== point?.x || p.y !== point?.y)) mark(within(p) ? p : undefined)
      return
    }
    if (d.pan) move({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y })
    else if (tool !== 'cut' && tool !== 'fill') draw(cell(e))
  }
  function up(e: PointerEvent) {
    if (drag.current?.id !== e.pointerId) return
    drag.current = undefined
    if (stroke.current.length) {
      if (e.type === 'pointerup') paint(stroke.current)
      else setGhost([])
    }
    stroke.current = []
  }
  const place = (p: Point): CSSProperties => ({ left: p.x * z, top: p.y * z, width: z, height: z })
  const needsColor = tool === 'paint' || tool === 'fill'
  return (
    <div className="editor" role="dialog" aria-label="修像素" data-ui>
      <div className="editor-top">
        <button onClick={close}>
          <ArrowLeft />
          返回画布
        </button>
        <strong title={view?.name}>{view?.name}</strong>
        {view?.state === 'busy' && <LoaderCircle className="spin" aria-label="整理中" />}
        <div className="spacer" />
        {spots.length > 0 && (
          <div className="pager">
            <button aria-label="上一处疑点" onClick={() => goTo(at < 0 ? -1 : at - 1)}>
              <ChevronLeft />
            </button>
            <span>疑点 {at < 0 ? spots.length : at + 1 + ' / ' + spots.length}</span>
            <button aria-label="下一处疑点" onClick={() => goTo(at + 1)}>
              <ChevronRight />
            </button>
          </div>
        )}
        <button className="icon" title="撤销" aria-label="撤销" disabled={!undo} onClick={undo}>
          <Undo2 />
        </button>
        <button className="icon" title="重做" aria-label="重做" disabled={!redo} onClick={redo}>
          <Redo2 />
        </button>
      </div>
      <div className="editor-body">
        <div className="tools" role="toolbar" aria-label="像素工具">
          {tools.map(([id, Icon, label, shortcut, hint]) => (
            <button
              key={id}
              title={hint + ' · ' + shortcut}
              aria-pressed={tool === id}
              onClick={() => setTool(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
        <div
          ref={canvas}
          className={'pixel-area ' + (tool === 'pan' || space ? 'grab' : 'draw')}
          onPointerDown={down}
          onPointerMove={motion}
          onPointerUp={up}
          onPointerCancel={up}
          onLostPointerCapture={up}
          onPointerLeave={() => !drag.current && mark(undefined)}
        >
          <div className={'pixels bg' + bg} style={{ left, top, width: w * z, height: h * z }}>
            {src && <img className="sharp" src={src} alt="整理结果" draggable={false} />}
            {!peek &&
              ghost.map((e, i) => (
                <i
                  key={i}
                  style={{
                    ...place(e),
                    background: e.color ?? (e.op === 'protect' ? '#60eab9a0' : '#ff6b5ea0'),
                  }}
                />
              ))}
            {tool === 'protect' &&
              !peek &&
              node.edits
                .filter((e) => e.op === 'protect')
                .map((e, i) => <i key={'p' + i} style={{ ...place(e), background: '#60eab998' }} />)}
            {peek && (
              <div className={'layer bg' + bg}>
                <Picture of={before?.image} width={before?.width} alt="原图" />
              </div>
            )}
            {grid && !peek && z >= 6 && <div className="grid" style={{ backgroundSize: `${z}px ${z}px` }} />}
            {point && !peek && <i className="mark" style={place(point)} />}
          </div>
          {view?.state === 'error' && <p className="editor-error">{view.message}</p>}
        </div>
      </div>
      <div className="editor-foot">
        <div className={'swatches' + (needsColor ? '' : ' quiet')} aria-label="画笔颜色">
          {colors.map((c) => (
            <button
              key={c}
              title={c}
              aria-label={'用 ' + c + ' 画'}
              aria-pressed={needsColor && c === color}
              style={{ background: c }}
              onClick={() => {
                choose(c)
                if (!needsColor) setTool('paint')
              }}
            />
          ))}
        </div>
        <div className="spacer" />
        <button
          disabled={!before?.image}
          aria-pressed={peek}
          title="按住时显示原图"
          onPointerDown={() => setPeek(true)}
          onPointerUp={() => setPeek(false)}
          onPointerLeave={() => setPeek(false)}
          onKeyDown={(e) => e.key === 'Enter' && setPeek(true)}
          onKeyUp={() => setPeek(false)}
          onBlur={() => setPeek(false)}
        >
          <Eye />
          按住看原图
        </button>
        <button
          className="icon"
          title="像素网格"
          aria-label="像素网格"
          aria-pressed={grid}
          onClick={() => setGrid(!grid)}
        >
          <Grid2x2 />
        </button>
        <Background bg={bg} setBg={setBg} />
        <div className="zoom">
          <button
            className="icon"
            title="缩小"
            aria-label="缩小"
            disabled={z <= 1}
            onClick={() => zoomTo(stepZoom(z, -1))}
          >
            <Minus />
          </button>
          <span>{Math.round(z * 100) / 100}×</span>
          <button
            className="icon"
            title="放大"
            aria-label="放大"
            disabled={z >= MAX_ZOOM}
            onClick={() => zoomTo(stepZoom(z, 1))}
          >
            <Plus />
          </button>
          <button className="icon" title="适应窗口" aria-label="适应窗口" onClick={reset}>
            <Scan />
          </button>
        </div>
      </div>
    </div>
  )
}
