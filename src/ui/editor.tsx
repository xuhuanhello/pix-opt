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
  Save,
  X,
  Scan,
  Shield,
  Undo2,
} from 'lucide-react'
import type { Edit } from '../style'
import type { Of, View } from '../graph'
import { DraftCanvas, LeaveDialog, useDraft, type SavePixels } from './draft'
import { Background, keys } from './controls'
import { Picture, usePicture } from './pictures'
import { Split } from './node'
import { MAX_ZOOM, anchoredZoom, gridState, stepZoom, type Point } from './viewport'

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
  node?: Of<'tidy'>
  caption?: string
  view?: View
  before?: View
  compareWith?: string
  spot?: number
  bg: number
  setBg: (n: number) => void
  autosaveSeconds: number
  save: SavePixels
  startEdit?: () => void
  close: () => void
}
export function PixelEditor({
  node,
  caption,
  view,
  before,
  compareWith,
  spot,
  bg,
  setBg,
  autosaveSeconds,
  save,
  startEdit,
  close: exit,
}: Props) {
  const draft = useDraft(node, view?.image, autosaveSeconds, save, exit)
  const { undo, redo, close } = draft
  const preview = !node
  const modal = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const d = modal.current!
    d.showModal()
    return () => d.close()
  }, [])
  // A concurrent canvas update must not resize a stroke or change its palette mid-edit.
  const [initial] = useState(view)
  const frame = preview ? view : initial
  const w = Math.max(frame?.width ?? 1, (compareWith && before?.width) || 1),
    h = Math.max(frame?.height ?? 1, (compareWith && before?.height) || 1)
  const colors = frame?.report?.palette ?? node?.settings.palette ?? []
  const [tool, setTool] = useState<Tool>(preview || spot !== undefined ? 'pan' : 'paint'),
    [chosen, choose] = useState(''),
    [gridEnabled, setGrid] = useState<boolean>(),
    [peek, setPeek] = useState(false),
    [space, holdSpace] = useState(false)
  const [offset, move] = useState<Point>({ x: 0, y: 0 }),
    [zoom, scale] = useState<number | null>(null),
    [size, resize] = useState({ w: 0, h: 0 })
  const [point, mark] = useState<Point>(),
    [samples, sample] = useState<{ side: string; at?: Point; value: string }[]>([]),
    [at, visit] = useState(-1),
    [ghost, setGhost] = useState<Edit[]>([])
  const canvas = useRef<HTMLDivElement>(null),
    drag = useRef<{ id: number; x: number; y: number; pan: boolean; ox: number; oy: number }>(undefined),
    stroke = useRef<Edit[]>([])
  const src = usePicture(compareWith ? undefined : preview ? view?.image : draft.image)
  const color = colors.includes(chosen) ? chosen : (colors.find((c) => c !== '#000000') ?? '#000000')
  const fit = Math.max(0.05, Math.min((size.w - 48) / w, (size.h - 48) / h, MAX_ZOOM))
  const z = zoom ?? (fit > 1 ? Math.floor(fit) : fit)
  const grid = gridState(z, gridEnabled, peek)
  const left = Math.round((size.w - w * z) / 2 + offset.x),
    top = Math.round((size.h - h * z) / 2 + offset.y)
  const spots = preview ? [] : (view?.report?.spots ?? [])
  const target = spots[at]

  function mesh(pitch: number) {
    if (!grid.visible) return null
    return (
      <div
        className="grid"
        style={{ '--pitch': `${pitch}px`, opacity: Math.min(0.18, pitch * 0.037) } as CSSProperties}
      />
    )
  }
  function layer(image: View, side: string) {
    const iw = image.width!,
      ih = image.height!
    // Match the card's contain fit. Each grid follows its own source pixels.
    const pitch = z * Math.min(w / iw, h / ih)
    const hover = point && samples.find((s) => s.side === side)?.at
    return (
      <div
        className={'pixels bg' + bg}
        style={{
          left: left + Math.round((w * z - iw * pitch) / 2),
          top: top + Math.round((h * z - ih * pitch) / 2),
          width: iw * pitch,
          height: ih * pitch,
        }}
      >
        <Picture of={image.image} alt={side} />
        {mesh(pitch)}
        {hover && pitch >= 4 && (
          <i
            className="mark"
            style={{ left: hover.x * pitch, top: hover.y * pitch, width: pitch, height: pitch }}
          />
        )}
      </div>
    )
  }
  function reset() {
    mark(undefined)
    scale(null)
    move({ x: 0, y: 0 })
  }
  function zoomTo(to: number, x = size.w / 2, y = size.h / 2) {
    if (to === z) return
    mark(undefined)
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
    mark(undefined)
  }
  const latest = useRef({ z, zoomTo, close, undo, redo, draft })
  latest.current = { z, zoomTo, close, undo, redo, draft }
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
      if (latest.current.draft.asking) return
      if (e.type === 'keydown' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (!preview) void latest.current.draft.commit()
        return
      }
      if (e.code === 'Space') {
        if (e.type === 'keydown') e.preventDefault()
        holdSpace(e.type === 'keydown')
        return
      }
      if (e.type === 'keyup') return
      const { close, undo, redo } = latest.current
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      } else if (preview) return
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo?.()
        else undo?.()
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const hit = tools.find((t) => t[3] === e.key.toUpperCase())
        if (hit) setTool(hit[0])
      }
    }
    const blur = () => {
      holdSpace(false)
      setPeek(false)
    }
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
  useEffect(() => {
    if (window.top !== window || preview) return
    const push = () => history.pushState({ pixEditor: true }, '')
    const back = () => {
      if (latest.current.draft.dirty || latest.current.draft.saving) push()
      latest.current.close()
    }
    push()
    addEventListener('popstate', back)
    return () => {
      removeEventListener('popstate', back)
      if (history.state?.pixEditor) history.back()
    }
  }, [])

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
  const sampler = useRef<CanvasRenderingContext2D | null>(null)
  function pixel(image: HTMLCanvasElement | HTMLImageElement, p: Point) {
    if (!sampler.current) {
      const c = document.createElement('canvas')
      c.width = c.height = 1
      sampler.current = c.getContext('2d', { willReadFrequently: true })!
    }
    const ctx = sampler.current
    ctx.clearRect(0, 0, 1, 1)
    ctx.drawImage(image, p.x, p.y, 1, 1, 0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    if (!a) return
    return (
      '#' +
      [r, g, b]
        .map((v) => v.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    )
  }
  function inspect(e: PointerEvent) {
    const images = canvas.current!.querySelectorAll<HTMLImageElement>('.pixels > img')
    sample(
      Array.from(images, (image) => {
        const side = image.alt
        const box = image.getBoundingClientRect()
        const x = Math.floor(((e.clientX - box.left) * image.naturalWidth) / box.width)
        const y = Math.floor(((e.clientY - box.top) * image.naturalHeight) / box.height)
        if (x < 0 || y < 0 || x >= image.naturalWidth || y >= image.naturalHeight) return { side, value: '—' }
        return { side, at: { x, y }, value: x + ', ' + y + '  ' + (pixel(image, { x, y }) ?? '透明') }
      }),
    )
  }
  function pickColor(p: Point) {
    const image = canvas.current!.querySelector<HTMLCanvasElement | HTMLImageElement>(
      '.pixels > canvas, .pixels > img',
    )
    const value = image && pixel(image, p)
    if (!value) return
    choose(value)
    setTool('paint')
    mark(p)
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (drag.current || e.button === 2) return
    const pan = preview || tool === 'pan' || space || e.button === 1,
      p = cell(e)
    if (!pan && !within(p)) return
    if (!pan && tool === 'pick') return pickColor(p)
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, pan, ox: offset.x, oy: offset.y }
    if (!pan) draw(p)
    else mark(undefined)
  }
  function motion(e: PointerEvent) {
    const d = drag.current
    if (d?.id !== e.pointerId) {
      const p = cell(e)
      // A centered image can cross a cell boundary while the other side stays in the same cell.
      const separateGrids = compareWith && (view?.width !== before?.width || view?.height !== before?.height)
      if (!d && (separateGrids || p.x !== point?.x || p.y !== point?.y)) {
        mark(within(p) ? p : undefined)
        if (preview && within(p)) inspect(e)
      }
      return
    }
    if (d.pan) move({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y })
    else if (tool !== 'cut' && tool !== 'fill') draw(cell(e))
  }
  function up(e: PointerEvent) {
    if (drag.current?.id !== e.pointerId) return
    drag.current = undefined
    if (stroke.current.length) {
      if (e.type === 'pointerup') draft.push(stroke.current)
      setGhost([])
    }
    stroke.current = []
  }
  const place = (p: Point): CSSProperties => ({ left: p.x * z, top: p.y * z, width: z, height: z })
  const needsColor = tool === 'paint' || tool === 'fill'
  const current = tools.find((t) => t[0] === tool)!
  return (
    <dialog
      ref={modal}
      className={preview ? 'editor detail' : 'editor'}
      aria-label={compareWith ? '放大对比' : preview ? '图片详情' : '修像素'}
      data-ui
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === modal.current && preview) close()
      }}
    >
      <div className="editor-top">
        {!preview && (
          <button onClick={close} disabled={draft.saving}>
            <ArrowLeft />
            返回画布
          </button>
        )}
        {compareWith ? (
          <div className="compare-names">
            <div title={compareWith}>
              <b>左</b>
              <strong>{compareWith}</strong>
              <span className="detail-size">
                {before?.width} × {before?.height}
              </span>
            </div>
            <div title={caption}>
              <b>右</b>
              <strong>{caption}</strong>
              <span className="detail-size">
                {view?.width} × {view?.height}
              </span>
            </div>
          </div>
        ) : (
          <strong title={caption}>{caption}</strong>
        )}
        {preview && !compareWith && (
          <span className="detail-size">
            {w} × {h}
          </span>
        )}
        {view?.state === 'busy' && <LoaderCircle className="spin" aria-label="整理中" />}
        <div className="spacer" />
        {!preview && !spots.length && (
          <span className="tool-hint">
            <b>{current[2]}</b>
            {current[4]}
          </span>
        )}
        {!preview && !spots.length && <div className="spacer" />}
        {spots.length > 0 && (
          <div className="pager">
            <button aria-label="上一处建议" onClick={() => goTo(at < 0 ? -1 : at - 1)}>
              <ChevronLeft />
            </button>
            <span>
              {target
                ? `建议 ${at + 1}/${spots.length} · ${target.area} 格 (${target.x}, ${target.y}) → ${target.change}`
                : `${spots.length} 处建议`}
            </span>
            <button aria-label="下一处建议" onClick={() => goTo(target ? at + 1 : 0)}>
              <ChevronRight />
            </button>
          </div>
        )}
        {preview ? (
          <>
            {startEdit && (
              <button onClick={startEdit}>
                <Pencil />
                修像素
              </button>
            )}
            <button className="icon" aria-label="关闭详情" title="关闭详情" onClick={close}>
              <X />
            </button>
          </>
        ) : (
          <>
            <button
              className="icon"
              title={'撤销 · ' + keys('z')}
              aria-label="撤销"
              disabled={!undo}
              onClick={undo}
            >
              <Undo2 />
            </button>
            <button
              className="icon"
              title={'重做 · ' + keys('shift z')}
              aria-label="重做"
              disabled={!redo}
              onClick={redo}
            >
              <Redo2 />
            </button>
            <button
              className="save-draft"
              aria-label="保存笔触"
              title={'保存到画布 · ' + keys('s')}
              disabled={!draft.dirty || draft.saving}
              onClick={() => void draft.commit()}
            >
              {draft.saving ? <LoaderCircle className="spin" /> : <Save />}
              <span>{draft.saving ? '保存中' : draft.dirty ? '保存' : '已保存'}</span>
            </button>
          </>
        )}
      </div>
      <div className="editor-body">
        {!preview && (
          <div className="tools" role="toolbar" aria-label="像素工具">
            {tools.map(([id, Icon, label, shortcut, hint]) => (
              <button
                key={id}
                title={hint + '，快捷键 ' + shortcut}
                aria-pressed={tool === id}
                onClick={() => setTool(id)}
              >
                <Icon />
                {label}
              </button>
            ))}
          </div>
        )}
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
          {compareWith ? (
            <Split
              a={before}
              b={view}
              leftLabel={compareWith}
              rightLabel={caption}
              width={size.w}
              bg={bg}
              renderImage={layer}
            />
          ) : (
            <div className={'pixels bg' + bg} style={{ left, top, width: w * z, height: h * z }}>
              {draft.dirty && draft.base.image ? (
                <DraftCanvas
                  image={draft.base.image}
                  edits={draft.edits}
                  colors={colors}
                  width={w}
                  height={h}
                />
              ) : (
                src && (
                  <img
                    className="sharp"
                    src={src}
                    alt={preview ? '图片详情' : '整理结果'}
                    draggable={false}
                  />
                )
              )}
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
                [...draft.base.edits, ...draft.edits]
                  .filter((e) => e.op === 'protect')
                  .map((e, i) => <i key={'p' + i} style={{ ...place(e), background: '#60eab998' }} />)}
              {peek && (
                <div className={'layer bg' + bg}>
                  <Picture of={before?.image} width={before?.width} alt="原图" />
                </div>
              )}
              {mesh(z)}
              {target && !peek && <i className="suggestion" style={place(target)} />}
              {point && !peek && (!preview || z >= 4) && <i className="mark" style={place(point)} />}
            </div>
          )}
          {preview && point && samples.length > 0 && (
            <output
              className="pixel-readout"
              aria-label="像素读数"
              aria-live="off"
              style={point.y * z + top > size.h - 92 ? { bottom: 'auto', top: 12 } : undefined}
            >
              {samples.map(({ value, side }) => (
                <span key={side}>
                  {compareWith && <b>{side[0]}</b>}
                  {value}
                </span>
              ))}
            </output>
          )}
          {(draft.error || view?.state === 'error') && (
            <p role="alert" className="editor-error">
              {draft.error || view?.message}
            </p>
          )}
        </div>
      </div>
      <div className="editor-foot">
        {!preview && (
          <>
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
              onPointerCancel={() => setPeek(false)}
              onPointerLeave={() => setPeek(false)}
              onKeyDown={(e) => e.key === 'Enter' && setPeek(true)}
              onKeyUp={() => setPeek(false)}
              onBlur={() => setPeek(false)}
            >
              <Eye />
              按住看原图
            </button>
          </>
        )}
        {preview && <div className="spacer" />}
        <button
          className="grid-toggle"
          title={grid.hint}
          aria-label="像素网格"
          aria-pressed={grid.visible}
          disabled={!grid.available}
          onClick={() => {
            if (z < 2) zoomTo(2)
            setGrid(!grid.visible)
          }}
        >
          <Grid2x2 />
          {grid.text}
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
          {preview && (
            <button
              className="jump-zoom"
              aria-label={z >= 8 ? '查看原始大小' : '放大到 8 倍'}
              title={z >= 8 ? '一格显示成一个点' : '看清每一格像素'}
              onClick={() => zoomTo(z >= 8 ? 1 : 8)}
            >
              {z >= 8 ? '原始大小' : '看 8×'}
            </button>
          )}
        </div>
      </div>
      {draft.asking && (
        <LeaveDialog
          save={() => void draft.commit(true)}
          discard={exit}
          cancel={draft.cancel}
          busy={draft.saving}
        />
      )}
    </dialog>
  )
}
