import { type Preset, num } from './style'
const linear = Float64Array.from({ length: 256 }, (_, i) =>
  i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
)
export function lab(c: number) {
  const r = linear[c >> 16],
    g = linear[(c >> 8) & 255],
    b = linear[c & 255]
  const l = Math.cbrt(0.41222147 * r + 0.53633254 * g + 0.05144599 * b)
  const m = Math.cbrt(0.2119035 * r + 0.68069955 * g + 0.10739696 * b)
  const s = Math.cbrt(0.08830246 * r + 0.28171884 * g + 0.6299787 * b)
  return [
    0.21045426 * l + 0.79361779 * m - 0.00407205 * s,
    1.9779985 * l - 2.4285922 * m + 0.4505937 * s,
    0.025904 * l + 0.78277177 * m - 0.80867577 * s,
  ]
}
export const distance = (x: number[], y: number[]) =>
  (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2
export function family(c: number) {
  if (c < 0) return 0
  const r = c >> 16,
    g = (c >> 8) & 255,
    b = c & 255,
    hi = Math.max(r, g, b),
    lo = Math.min(r, g, b)
  if (hi < 32) return 1
  if (hi - lo < hi * 0.22) return 2
  // Hue sectors keep blue, green and warm materials apart.
  const h = hi === r ? (g - b) / (hi - lo) : hi === g ? 2 + (b - r) / (hi - lo) : 4 + (r - g) / (hi - lo)
  return 3 + ((Math.floor(h + 0.2) + 6) % 6)
}
export function paletteFor(src: Int32Array, p: Preset, extras: number[]) {
  const base = new Set([...p.locked.map(num), ...extras])
  if (p.outline !== 'keep') base.add(0)
  if (base.size > p.maxColors) throw Error('需先增加颜色上限或减少锁定色')
  const from = p.palette.map(num)
  if (from.length && new Set([...from, ...base]).size <= p.maxColors) return [...new Set([...from, ...base])]
  // Bounded histogram with observed RGB representatives, even on high-color sources.
  const bins = new Map<number, { c: number; n: number }>()
  for (const c of src) {
    if (c < 0) continue
    const key = bins.size < 32768 ? c : c & 0xf8f8f8
    const bin = bins.get(key)
    if (bin) bin.n++
    else bins.set(key, { c, n: 1 })
  }
  const samples = from.length ? from.map((c) => ({ c, n: 1 })) : [...bins.values()]
  const choices = samples
    .filter((a) => !base.has(a.c))
    .map(({ c, n }) => ({ c, n, lab: lab(c), d: Infinity }))
  if (!choices.length && !base.size) throw Error('图片没有可见像素')
  if (choices.length + base.size <= p.maxColors) return [...base, ...choices.map((v) => v.c)]
  // Farthest-point sampling with tempered frequency keeps small bright accents.
  const update = (c: number) => {
    const k = lab(c)
    for (const v of choices) v.d = Math.min(v.d, distance(v.lab, k))
  }
  for (const c of base) update(c)
  while (base.size < p.maxColors) {
    let score = -1,
      pick = -1
    for (const v of choices) {
      const s = base.size ? v.d * (1 + Math.log2(v.n)) : v.n
      if (s > score) {
        score = s
        pick = v.c
      }
    }
    if (pick < 0 || score === 0) break
    base.add(pick)
    update(pick)
  }
  return [...base]
}
export function match(palette: number[], reserveBlack: boolean) {
  const options = palette.filter((c) => c !== 0 || !reserveBlack || palette.length === 1)
  const points = options.map(lab),
    cache = new Map(options.map((c) => [c, c]))
  return (c: number) => {
    if (c < 0) return -1
    const old = cache.get(c)
    if (old !== undefined) return old
    let best = Infinity,
      out = options[0]
    const a = lab(c)
    for (let k = 0; k < points.length; k++) {
      const d = distance(points[k], a)
      if (d < best) {
        best = d
        out = options[k]
      }
    }
    if (cache.size < 65536) cache.set(c, out)
    return out
  }
}
