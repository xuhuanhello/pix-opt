import type { Node, Port, View } from '../graph'

export type Point = { x: number; y: number }
export type Box = Point & { w: number; h: number }
export type Camera = Point & { k: number }
export type Inset = { top: number; right: number; bottom: number; left: number }

// Pixel editor zoom
export const MAX_ZOOM = 40
export function gridState(z: number, enabled: boolean | undefined, peek: boolean) {
  if (peek) return { available: false, visible: false, text: '已隐藏', hint: '查看原图时隐藏网格' }
  // At 1× even a one-pixel rule would cover every pixel.
  if (z < 2) return { available: true, visible: false, text: '显示网格', hint: '放大到 2× 并显示网格' }
  const visible = enabled ?? z >= 4
  return {
    available: true,
    visible,
    text: visible ? '网格开' : '网格关',
    hint: visible ? '隐藏像素网格' : '显示像素网格',
  }
}
// Auto-fit is a command, never an implicit step in the manual zoom ladder.
export function stepZoom(z: number, delta: number) {
  if (!delta || (delta < 0 && z <= 1) || (delta > 0 && z >= MAX_ZOOM)) return z
  return delta > 0 ? Math.min(MAX_ZOOM, Math.floor(z) + 1) : Math.max(1, Math.ceil(z) - 1)
}
export function splitPercent(value: number) {
  return Math.max(0, Math.min(100, value))
}
export function anchoredZoom(z: number, next: number, center: number, offset: number, anchor: number) {
  return offset + (anchor - center - offset) * (1 - next / z)
}

// Canvas geometry
export const HEAD = 34
export const FOOT = 32
export const MIN_SCALE = 0.1
export const MAX_SCALE = 4
export function boxOf(node: Node, view?: View): Box {
  const ratio = view?.width && view.height ? view.height / view.width : 0.8
  const stage = Math.round(node.w * Math.min(1.25, Math.max(0.6, ratio)))
  return { x: node.x, y: node.y, w: node.w, h: HEAD + stage + FOOT }
}
export function portAt(box: Box, port: Port | 'out'): Point {
  const share = port === 'a' ? 0.36 : port === 'b' ? 0.64 : 0.5
  return { x: port === 'out' ? box.x + box.w : box.x, y: box.y + box.h * share }
}
export function wirePath(a: Point, b: Point) {
  const bend = Math.max(Math.abs(b.x - a.x) * 0.5, 40)
  return `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`
}
/**
 * The wire between two cards. One that runs left to right and would pass behind a third card goes
 * around it, otherwise it seems to leave from that card.
 */
export function routeWire(a: Point, b: Point, others: Box[]): { path: string; middle: Point } {
  const direct = { path: wirePath(a, b), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
  if (b.x <= a.x) return direct
  const bend = Math.max((b.x - a.x) * 0.5, 40)
  const hidden = others.filter((box) => {
    for (let t = 0.04; t < 1; t += 0.04) {
      const s = 1 - t
      const x = s ** 3 * a.x + 3 * s * s * t * (a.x + bend) + 3 * s * t * t * (b.x - bend) + t ** 3 * b.x
      const y = (s ** 3 + 3 * s * s * t) * a.y + (3 * s * t * t + t ** 3) * b.y
      if (inside(box, { x, y })) return true
    }
    return false
  })
  if (!hidden.length) return direct
  const wall = bounds(hidden),
    above = wall.y - 20,
    below = wall.y + wall.h + 20
  const lane = direct.middle.y - above <= below - direct.middle.y ? above : below
  const left = Math.max(a.x + 8, wall.x),
    right = Math.max(left, Math.min(b.x - 8, wall.x + wall.w))
  const rise = (left - a.x) / 2,
    fall = (b.x - right) / 2
  return {
    path:
      `M ${a.x} ${a.y} C ${a.x + rise} ${a.y}, ${left - rise} ${lane}, ${left} ${lane} ` +
      `L ${right} ${lane} C ${right + fall} ${lane}, ${b.x - fall} ${b.y}, ${b.x} ${b.y}`,
    middle: { x: (left + right) / 2, y: lane },
  }
}
export function bounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)),
    y = Math.min(...boxes.map((b) => b.y))
  return {
    x,
    y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  }
}
export const inside = (box: Box, p: Point, slack = 0) =>
  p.x >= box.x - slack && p.x <= box.x + box.w + slack && p.y >= box.y - slack && p.y <= box.y + box.h + slack
export const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

export const clampScale = (k: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, k))
/** Card text shrinks and grows less than the canvas does, so names stay readable in an overview. */
export const typeScale = (k: number) => Math.round(Math.min(1.7, Math.max(0.8, 1 / k)) * 100) / 100
/** Scales around a screen point, so whatever is under the pointer stays there. */
export function zoomAround(cam: Camera, k: number, at: Point): Camera {
  const next = clampScale(k)
  return {
    k: next,
    x: at.x - ((at.x - cam.x) / cam.k) * next,
    y: at.y - ((at.y - cam.y) / cam.k) * next,
  }
}
/** Shows the whole box in the part of the canvas no panel covers. */
export function fitTo(box: Box, size: { w: number; h: number }, inset: Inset, max = 1.5): Camera {
  const w = Math.max(80, size.w - inset.left - inset.right),
    h = Math.max(80, size.h - inset.top - inset.bottom)
  const k = clampScale(Math.min(w / box.w, h / box.h, max))
  return {
    k,
    x: inset.left + (w - box.w * k) / 2 - box.x * k,
    y: inset.top + (h - box.h * k) / 2 - box.y * k,
  }
}
/** The smallest pan that brings the box into the uncovered area. */
export function nudgeTo(cam: Camera, box: Box, size: { w: number; h: number }, inset: Inset): Camera {
  const axis = (from: number, length: number, low: number, high: number) =>
    length > high - low || from < low ? low - from : from + length > high ? high - from - length : 0
  return {
    k: cam.k,
    x: cam.x + axis(cam.x + box.x * cam.k, box.w * cam.k, inset.left, size.w - inset.right),
    y: cam.y + axis(cam.y + box.y * cam.k, box.h * cam.k, inset.top, size.h - inset.bottom),
  }
}
