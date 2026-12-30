import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { X } from 'lucide-react'
import { canConnect, linkOf, parents, portsOf, type Node, type Port, type View } from '../graph'
import type { NodeLabel } from './labels'
import { NodeCard, type NodeActions } from './node'
import {
  bounds,
  boxOf,
  fitTo,
  inside,
  nudgeTo,
  overlaps,
  portAt,
  routeWire,
  typeScale,
  wirePath,
  zoomAround,
  type Box,
  type Camera,
  type Inset,
  type Point,
} from './viewport'

export type Wire = { to: string; port: Port }
export type Spot = { screen: Point; world: Point; node?: string; from?: string }
export type CanvasApi = {
  fit: (ids?: string[]) => void
  /** Brings a card into view, together with the cards beside it when they fit at a readable size. */
  reveal: (id: string, beside?: string[]) => void
  zoom: (factor: number) => void
  center: () => Point
  world: (x: number, y: number) => Point
}
type Props = {
  nodes: Node[]
  views: Record<string, View>
  labels: ReadonlyMap<string, NodeLabel>
  needsModel: boolean
  bg: number
  selection: Set<string>
  wire?: Wire
  inset: Inset
  act: NodeActions
  toolbar?: ReactNode
  composer?: ReactNode
  api: Ref<CanvasApi>
  select: (ids: Set<string>, wire?: Wire) => void
  tapped: (id: string) => void
  open: (id: string) => void
  move: (ids: string[], by: Point) => void
  resize: (id: string, w: number) => void
  link: (from: string, to: string, port: Port) => void
  unlink: (wire: Wire) => void
  menu: (spot: Spot) => void
  scaled: (k: number) => void
}
type Gesture = { pointer: number; start: Point; moved: boolean } & (
  | { kind: 'pan'; cam: Camera; blank: boolean }
  | { kind: 'move'; ids: string[]; node: string; toggle: boolean }
  | { kind: 'size'; node: string; w: number }
  | { kind: 'box'; before: Set<string> }
  | { kind: 'wire'; from: string; back?: Wire; loose?: Wire }
)
type Pull = { at: Point; to?: string; port?: Port }

export function Canvas(props: Props) {
  const { nodes, views, bg, selection, wire, inset, act, toolbar, select, scaled } = props
  const root = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLDivElement>(null),
    bar = useRef<HTMLDivElement>(null)
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, k: 1 }),
    [size, resize] = useState({ w: 0, h: 0 }),
    [glide, setGlide] = useState(false),
    [space, holdSpace] = useState(false)
  const [shift, setShift] = useState<{ ids: string[]; by: Point }>(),
    [stretch, setStretch] = useState<{ id: string; w: number }>(),
    [lasso, setLasso] = useState<Box>(),
    [pull, setPull] = useState<Pull>()
  const gesture = useRef<Gesture>(undefined),
    tap = useRef({ id: '', at: 0, x: 0, y: 0 })
  const now = useRef({ cam, size, props, space })
  now.current = { cam, size, props, space }

  // While a card is dragged its new place lives here and is committed once on release.
  const placed = nodes.map((n) => {
    if (stretch?.id === n.id) return { ...n, w: stretch.w }
    return shift?.ids.includes(n.id) ? { ...n, x: n.x + shift.by.x, y: n.y + shift.by.y } : n
  })
  const boxes = new Map(placed.map((n) => [n.id, boxOf(n, views[n.id])]))
  const byId = new Map(placed.map((n) => [n.id, n]))
  const active = gesture.current

  const fly = (next: Camera) => {
    setGlide(true)
    setCam(next)
  }
  // Read from the element, because the first fit runs before the size has reached state.
  const area = () => ({ w: root.current!.clientWidth, h: root.current!.clientHeight })
  const boxesOf = (ids?: string[]) =>
    now.current.props.nodes
      .filter((n) => !ids || ids.includes(n.id))
      .map((n) => boxOf(n, now.current.props.views[n.id]))
  // The form under a generator covers canvas too.
  const room = (): Inset => {
    const { inset } = now.current.props,
      form = composer.current
    return form ? { ...inset, bottom: inset.bottom + form.offsetHeight + 14 } : inset
  }
  useImperativeHandle(props.api, () => ({
    fit(ids) {
      const all = boxesOf(ids)
      if (all.length) fly(fitTo(bounds(all), area(), room(), ids ? 1.5 : 1.25))
    },
    reveal(id, beside = []) {
      const { cam } = now.current,
        [box] = boxesOf([id])
      if (!box) return
      const group = bounds([box, ...boxesOf(beside)]),
        fitted = fitTo(group, area(), room(), cam.k)
      if (fitted.k === cam.k) fly(nudgeTo(cam, group, area(), room()))
      else fly(beside.length && fitted.k >= 0.5 ? fitted : nudgeTo(cam, box, area(), room()))
    },
    zoom(factor) {
      const { cam, size } = now.current
      fly(zoomAround(cam, cam.k * factor, { x: size.w / 2, y: size.h / 2 }))
    },
    center: () => world(size.w / 2, size.h / 2),
    world: (x, y) => {
      const r = root.current!.getBoundingClientRect()
      return world(x - r.left, y - r.top)
    },
  }))
  function world(x: number, y: number): Point {
    const { cam } = now.current
    return { x: (x - cam.x) / cam.k, y: (y - cam.y) / cam.k }
  }
  function local(e: { clientX: number; clientY: number }): Point {
    const r = root.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  useEffect(() => scaled(cam.k), [cam.k])
  useEffect(() => {
    if (!glide) return
    const t = setTimeout(() => setGlide(false), 240)
    return () => clearTimeout(t)
  }, [glide, cam])
  useLayoutEffect(() => {
    const node = root.current!
    const read = () => resize({ w: node.clientWidth, h: node.clientHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(node)
    let last = 0,
      panning = false
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('[data-ui]')) return
      e.preventDefault()
      const { cam } = now.current
      const unit = e.deltaMode ? 30 : 1
      // A trackpad swipe starts with small whole steps, a wheel notch does not. Decide once per gesture.
      if (e.timeStamp - last > 220)
        panning = !e.deltaMode && (e.deltaX !== 0 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) < 40))
      last = e.timeStamp
      setGlide(false)
      if (e.ctrlKey || e.metaKey || !panning) {
        const dy = Math.max(-120, Math.min(120, e.deltaY * unit))
        setCam(zoomAround(cam, cam.k * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016)), local(e)))
      } else setCam({ ...cam, x: cam.x - e.deltaX, y: cam.y - e.deltaY })
    }
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      if (e.type === 'keyup') return holdSpace(false)
      const at = e.target as Element
      if (
        at.closest('input,textarea,select,button,dialog,[role=slider]') ||
        document.querySelector('.editor')
      )
        return
      e.preventDefault()
      holdSpace(true)
    }
    const blur = () => holdSpace(false)
    // A press on a button or a dialog in between means the next tap on the card starts over.
    const elsewhere = (e: globalThis.PointerEvent) => {
      const at = e.target as Element
      if (!node.contains(at) || at.closest('[data-ui]')) tap.current.id = ''
    }
    document.addEventListener('pointerdown', elsewhere, true)
    node.addEventListener('wheel', wheel, { passive: false })
    addEventListener('keydown', key)
    addEventListener('keyup', key)
    addEventListener('blur', blur)
    return () => {
      ro.disconnect()
      document.removeEventListener('pointerdown', elsewhere, true)
      node.removeEventListener('wheel', wheel)
      removeEventListener('keydown', key)
      removeEventListener('keyup', key)
      removeEventListener('blur', blur)
    }
  }, [])

  /** The input a wire would land in. A two-input card offers the half under the pointer first. */
  function landing(from: string, at: Point, back?: Wire): Pull {
    const hit = [...nodes].reverse().find((n) => inside(boxes.get(n.id)!, at, 14))
    if (!hit) return { at }
    if (back) return canConnect(nodes, hit.id, back.to) ? { at, to: hit.id } : { at }
    if (!canConnect(nodes, from, hit.id)) return { at }
    const ports = portsOf(hit.kind),
      box = boxes.get(hit.id)!
    let port = ports[0]
    if (ports.length > 1) {
      const near: Port = at.y < box.y + box.h / 2 ? 'a' : 'b',
        other: Port = near === 'a' ? 'b' : 'a'
      port = linkOf(hit, near) && !linkOf(hit, other) ? other : near
    }
    return { at, to: hit.id, port }
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (gesture.current || e.button === 2) return
    const target = e.target as Element
    if (target.closest('[data-ui],[data-wire]')) return
    const id = target.closest<HTMLElement>('[data-node]')?.dataset.node ?? '',
      port = target.closest<HTMLElement>('[data-port]')?.dataset.port as Port | 'out' | undefined
    const start = local(e),
      common = { pointer: e.pointerId, start, moved: false }
    const many = e.shiftKey || e.metaKey || e.ctrlKey
    if (e.button === 1 || space) gesture.current = { ...common, kind: 'pan', cam, blank: false }
    else if (id && port) {
      const node = byId.get(id)!,
        linked = port === 'out' ? '' : linkOf(node, port)
      gesture.current =
        port === 'out'
          ? { ...common, kind: 'wire', from: id }
          : linked
            ? { ...common, kind: 'wire', from: linked, loose: { to: id, port } }
            : { ...common, kind: 'wire', from: id, back: { to: id, port } }
    } else if (id && target.closest('[data-grip]'))
      gesture.current = { ...common, kind: 'size', node: id, w: byId.get(id)!.w }
    else if (id) {
      const toggle = many && selection.has(id)
      const next = selection.has(id) ? selection : many ? new Set([...selection, id]) : new Set([id])
      if (next !== selection || wire) select(next)
      if (target.closest('[data-live]')) return
      gesture.current = { ...common, kind: 'move', ids: [...next], node: id, toggle }
    } else if (many) gesture.current = { ...common, kind: 'box', before: selection }
    else gesture.current = { ...common, kind: 'pan', cam, blank: true }
    const focused = document.activeElement as HTMLElement | null
    if (focused && focused !== document.body) focused.blur()
    root.current!.setPointerCapture(e.pointerId)
    setGlide(false)
  }
  function motion(e: PointerEvent) {
    const g = gesture.current
    if (g?.pointer !== e.pointerId) return
    const at = local(e),
      dx = at.x - g.start.x,
      dy = at.y - g.start.y
    if (!g.moved && Math.hypot(dx, dy) < 4) return
    g.moved = true
    if (g.kind === 'pan') setCam({ ...g.cam, x: g.cam.x + dx, y: g.cam.y + dy })
    if (g.kind === 'move') setShift({ ids: g.ids, by: { x: dx / cam.k, y: dy / cam.k } })
    if (g.kind === 'size')
      setStretch({ id: g.node, w: Math.round(Math.max(180, Math.min(900, g.w + dx / cam.k))) })
    if (g.kind === 'wire') setPull(landing(g.from, world(at.x, at.y), g.back))
    if (g.kind === 'box') {
      const a = world(g.start.x, g.start.y),
        b = world(at.x, at.y)
      const area = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.abs(a.x - b.x),
        h: Math.abs(a.y - b.y),
      }
      setLasso(area)
      const caught = nodes.filter((n) => overlaps(boxes.get(n.id)!, area)).map((n) => n.id)
      select(new Set([...g.before, ...caught]))
    }
  }
  function up(e: PointerEvent) {
    const g = gesture.current
    if (g?.pointer !== e.pointerId) return
    gesture.current = undefined
    setShift(undefined)
    setStretch(undefined)
    setLasso(undefined)
    setPull(undefined)
    if (e.type !== 'pointerup') return
    const at = local(e),
      here = world(at.x, at.y),
      screen = { x: e.clientX, y: e.clientY }
    const twice = (id: string) => {
      const last = tap.current
      tap.current = { id, at: e.timeStamp, ...at }
      if (last.id !== id || e.timeStamp - last.at > 360 || Math.hypot(at.x - last.x, at.y - last.y) > 12)
        return false
      tap.current.id = ''
      return true
    }
    if (g.kind === 'pan' && g.blank && !g.moved) {
      if (twice('blank')) props.menu({ screen, world: here })
      else select(new Set())
    }
    if (g.kind === 'move') {
      const by = { x: Math.round((at.x - g.start.x) / cam.k), y: Math.round((at.y - g.start.y) / cam.k) }
      if (g.moved) props.move(g.ids, by)
      else if (twice(g.node)) props.open(g.node)
      else {
        if (g.toggle) select(new Set([...selection].filter((id) => id !== g.node)))
        else if (selection.size > 1 && !(e.shiftKey || e.metaKey || e.ctrlKey)) select(new Set([g.node]))
        props.tapped(g.node)
      }
    }
    if (g.kind === 'size' && g.moved)
      props.resize(g.node, Math.round(Math.max(180, Math.min(900, g.w + (at.x - g.start.x) / cam.k))))
    if (g.kind === 'wire') {
      if (!g.moved) {
        if (g.loose) select(new Set(), g.loose)
        else if (!g.back) props.menu({ screen, world: here, from: g.from })
        return
      }
      const end = landing(g.from, here, g.back)
      if (g.back) {
        if (end.to) props.link(end.to, g.back.to, g.back.port)
        return
      }
      if (end.to && g.loose?.to === end.to && g.loose.port === end.port) return
      if (g.loose) props.unlink(g.loose)
      if (end.to) props.link(g.from, end.to, end.port!)
      else if (!g.loose) props.menu({ screen, world: { x: here.x, y: here.y - 120 }, from: g.from })
    }
  }

  const picked = placed.filter((n) => selection.has(n.id))
  const lit = new Set(
    placed
      .filter((n) => selection.size === 1 && !selection.has(n.id))
      .filter(
        (n) => parents(n).some((p) => selection.has(p)) || picked.some((s) => parents(s).includes(n.id)),
      )
      .map((n) => n.id),
  )
  const wires = placed.flatMap((n) =>
    portsOf(n.kind).flatMap((port) => {
      const from = linkOf(n, port)
      return boxes.has(from) ? [{ key: n.id + port, from, to: n.id, port }] : []
    }),
  )
  const route = (w: (typeof wires)[number]) =>
    routeWire(
      portAt(boxes.get(w.from)!, 'out'),
      portAt(boxes.get(w.to)!, w.port),
      placed.filter((n) => n.id !== w.from && n.id !== w.to).map((n) => boxes.get(n.id)!),
    )
  const chosen = wire && wires.find((w) => w.to === wire.to && w.port === wire.port)
  const middle = chosen && route(chosen).middle
  const dragging = !!(shift || stretch || pull || lasso)
  const around = picked.length ? bounds(picked.map((n) => boxes.get(n.id)!)) : undefined
  const owner = props.composer && !dragging ? picked[0]?.id : undefined
  const [composerHeight, measureComposer] = useState(0)
  useLayoutEffect(() => {
    const el = composer.current
    if (!el) return
    const measure = () => measureComposer(el.offsetHeight)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [owner])
  // Reserve screen pixels for the form without multiplying its size by the canvas zoom.
  useLayoutEffect(() => {
    if (!owner || !around || !composerHeight || !size.h) return
    const padding = { ...inset, bottom: inset.bottom + composerHeight + 14 }
    setCam((c) =>
      around.h * c.k > size.h - padding.top - padding.bottom
        ? fitTo(around, size, padding, c.k)
        : nudgeTo(c, around, size, padding),
    )
  }, [owner, composerHeight, size.w, size.h, around?.h])
  // A smaller window or a panel that opens must not leave the selected card underneath.
  const seen = useRef(size)
  useLayoutEffect(() => {
    const resized = seen.current.w > 0 && seen.current !== size
    seen.current = size
    if (owner || !around || dragging || !size.w) return
    const fits =
      around.w * cam.k <= size.w - inset.left - inset.right &&
      around.h * cam.k <= size.h - inset.top - inset.bottom
    if (fits) setCam((c) => nudgeTo(c, around, size, inset))
    else if (resized) setCam((c) => fitTo(around, size, inset, c.k))
  }, [size, inset.right, inset.bottom])
  useLayoutEffect(() => {
    const node = bar.current
    if (!node || !around) return
    const half = node.offsetWidth / 2,
      tall = node.offsetHeight + 12
    const middle = cam.x + (around.x + around.w / 2) * cam.k,
      top = cam.y + around.y * cam.k,
      bottom = cam.y + (around.y + around.h) * cam.k
    // Clamped to the edge it would look like the toolbar of whichever card is there.
    const away =
      middle + (around.w / 2) * cam.k < 0 ||
      middle - (around.w / 2) * cam.k > size.w - inset.right ||
      bottom < 0 ||
      top > size.h - inset.bottom
    node.style.visibility = away ? 'hidden' : ''
    const right = Math.max(half + 8, size.w - inset.right - half - 8)
    node.style.left = Math.round(Math.max(half + 8, Math.min(right, middle)) - half) + 'px'
    // Above the card when it fits, otherwise below, and always inside the canvas.
    const y = owner || top - tall >= 60 ? top - tall : bottom + 12
    node.style.top = Math.round(Math.max(60, Math.min(size.h - inset.bottom - tall + 12, y))) + 'px'
    const form = composer.current
    if (form) {
      form.style.left =
        Math.round(Math.max(8, Math.min(size.w - form.offsetWidth - 8, middle - form.offsetWidth / 2))) + 'px'
      form.style.top =
        Math.round(Math.max(62, Math.min(size.h - inset.bottom - form.offsetHeight, bottom + 14))) + 'px'
    }
  })
  // Dots thin out while zooming away instead of turning into a texture.
  let dots = 24 * cam.k
  while (dots < 14) dots *= 4
  const loose = active?.kind === 'wire' ? active.loose : undefined
  const pullFrom = active?.kind === 'wire' ? active : undefined
  return (
    <div
      ref={root}
      className={'canvas' + (space ? ' grab' : '') + (active?.kind === 'pan' ? ' grabbing' : '')}
      style={{
        backgroundSize: `${dots}px ${dots}px`,
        backgroundPosition: `${cam.x}px ${cam.y}px`,
      }}
      onPointerDown={down}
      onPointerMove={motion}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
      onKeyDown={(e) => {
        const id = (e.target as HTMLElement).dataset.node
        if (!id || selection.has(id) || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        e.stopPropagation()
        select(new Set([id]))
        props.tapped(id)
      }}
      onContextMenu={(e) => {
        if ((e.target as Element).closest('[data-ui]')) return
        e.preventDefault()
        const at = local(e),
          id = (e.target as Element).closest<HTMLElement>('[data-node]')?.dataset.node
        if (id && !selection.has(id)) select(new Set([id]))
        props.menu({ screen: { x: e.clientX, y: e.clientY }, world: world(at.x, at.y), node: id })
      }}
    >
      <div
        className={'world' + (glide ? ' glide' : '')}
        style={
          {
            transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`,
            '--type': typeScale(cam.k),
          } as CSSProperties
        }
      >
        <svg className="wires">
          {wires.map((w) => {
            if (loose && loose.to === w.to && loose.port === w.port) return null
            const { path } = route(w)
            const on = w === chosen || selection.has(w.from) || selection.has(w.to)
            return (
              <g key={w.key}>
                <path className={'wire' + (on ? ' on' : '') + (w === chosen ? ' chosen' : '')} d={path} />
                <path
                  className="hit"
                  data-wire
                  d={path}
                  onPointerDown={(e) => {
                    if (!e.button) select(new Set(), { to: w.to, port: w.port })
                  }}
                />
              </g>
            )
          })}
        </svg>
        {placed.map((n) => (
          <NodeCard
            key={n.id}
            node={n}
            needsModel={n.kind === 'model' && props.needsModel}
            title={props.labels.get(n.id)?.title}
            view={views[n.id]}
            a={n.kind === 'compare' ? views[n.a] : undefined}
            b={n.kind === 'compare' ? views[n.b] : undefined}
            leftLabel={n.kind === 'compare' ? props.labels.get(n.a)?.caption : undefined}
            rightLabel={n.kind === 'compare' ? props.labels.get(n.b)?.caption : undefined}
            bg={bg}
            selected={selection.has(n.id)}
            lit={lit.has(n.id)}
            target={pull?.to === n.id ? (pull.port ?? true) : undefined}
            act={act}
          />
        ))}
        {pull && pullFrom && (
          <svg className="wires pulling">
            <path
              className="wire on pull"
              d={
                pullFrom.back
                  ? wirePath(
                      pull.to ? portAt(boxes.get(pull.to)!, 'out') : pull.at,
                      portAt(boxes.get(pullFrom.back.to)!, pullFrom.back.port),
                    )
                  : wirePath(
                      portAt(boxes.get(pullFrom.from)!, 'out'),
                      pull.to ? portAt(boxes.get(pull.to)!, pull.port!) : pull.at,
                    )
              }
            />
          </svg>
        )}
        {lasso && (
          <div
            className="lasso"
            style={{ left: lasso.x, top: lasso.y, width: lasso.w, height: lasso.h, borderWidth: 1 / cam.k }}
          />
        )}
        {middle && (
          <button
            className="cut"
            data-ui
            title="断开连线"
            aria-label="断开连线"
            style={{
              left: middle.x,
              top: middle.y,
              transform: `translate(-50%, -50%) scale(${1 / cam.k})`,
            }}
            onClick={() => props.unlink(wire!)}
          >
            <X />
          </button>
        )}
      </div>
      {toolbar && around && !dragging && (
        <div ref={bar} className={'toolbar' + (glide ? ' glide' : '')} data-ui>
          {toolbar}
        </div>
      )}
      {owner && (
        <div ref={composer} data-ui className={'composer-anchor' + (glide ? ' glide' : '')}>
          {props.composer}
        </div>
      )}
    </div>
  )
}
