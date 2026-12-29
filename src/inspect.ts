import { z } from 'zod'
import { decode, encode } from './pixels'

// Read-only magnification. Leave the color at every cell center untouched.
export function inspect(bytes: Buffer, options: unknown) {
  const { width: w, height: h, data } = decode(bytes)
  const { x, y, zoom, span } = z
    .object({
      x: z
        .number()
        .int()
        .min(0)
        .max(w - 1),
      y: z
        .number()
        .int()
        .min(0)
        .max(h - 1),
      zoom: z.number().int().min(4).max(24).default(12),
      span: z.number().int().min(1).max(64).default(32),
    })
    .parse(options)
  const cols = Math.min(w, span),
    rows = Math.min(h, span)
  const left = Math.max(0, Math.min(w - cols, x - Math.floor(cols / 2)))
  const top = Math.max(0, Math.min(h - rows, y - Math.floor(rows / 2)))
  const width = cols * zoom,
    height = rows * zoom,
    out = new Uint8ClampedArray(width * height * 4)
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const u = left + Math.floor(i / zoom),
        v = top + Math.floor(j / zoom)
      const k = (v * w + u) * 4,
        t = (j * width + i) * 4,
        alpha = data[k + 3] / 255
      const bg = (u + v) % 2 ? 45 : 54
      const line = i % zoom === 0 || j % zoom === 0
      for (let d = 0; d < 3; d++) {
        const color = alpha * data[k + d] + (1 - alpha) * bg
        out[t + d] = line ? color * 0.72 + (color < 120 ? 63 : 0) : color
      }
      out[t + 3] = 255
    }
  const start = (y * w + x) * 4
  const rgba = [...data.subarray(start, start + 4)]
  return { area: { x, y, rgba, left, top, cols, rows, zoom }, png: encode({ width, height, data: out }) }
}
