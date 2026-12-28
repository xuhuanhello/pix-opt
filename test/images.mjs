import { PNG } from 'pngjs'
export function image(width, height, fn) {
  const data = Buffer.alloc(4 * width * height)
  for (let i = 0; i < width * height; i++) {
    const c = fn(i % width, Math.floor(i / width))
    if (c) data.set([c[0], c[1], c[2], c[3] ?? 255], 4 * i)
  }
  return PNG.sync.write({ width, height, data })
}
function get(b, i) {
  return b[i + 3]
    ? '#' +
        b
          .subarray(i, i + 3)
          .toString('hex')
          .toUpperCase()
    : null
}
export function colorAt(r, x, y) {
  const { data, width } = PNG.sync.read(Buffer.from(r.png, 'base64'))
  return get(data, 4 * (x + y * width))
}
export function pixels(r) {
  const { data } = PNG.sync.read(Buffer.from(r.png, 'base64'))
  return Array.from({ length: data.length / 4 }, (_, i) => get(data, i * 4))
}
export const sample = image(28, 22, (x, y) =>
  x < 2 || x >= 26 || y < 2 || y >= 20 ? null : x < 14 ? [255, 182, 51] : [96, 97, 107],
)
