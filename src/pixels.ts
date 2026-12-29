import { PNG } from 'pngjs'
import jpeg from 'jpeg-js'
import type { Info } from './style'
export type Frame = { width: number; height: number; data: Uint8ClampedArray }
export const MAX_BYTES = 16 * 1024 * 1024
export function decode(buf: Buffer): Frame {
  if (buf.length > MAX_BYTES) throw Error('单张文件上限 16 MiB')
  let image
  if (buf.length > 28 && buf.readUInt32BE(0) === 0x89504e47) {
    const w = buf.readUInt32BE(16),
      h = buf.readUInt32BE(20)
    if (!w || !h || w * h > 8388608 || Math.max(w, h) > 8192)
      throw Error('PNG 尺寸超出限制（最多 8 百万像素）')
    image = PNG.sync.read(buf)
  } else if (buf[0] === 255 && buf[1] === 216) {
    image = jpeg.decode(buf, {
      useTArray: true,
      maxResolutionInMP: 8,
      maxMemoryUsageInMB: 300,
      tolerantDecoding: false,
    })
  } else throw Error('只支持 PNG 或 JPEG 静态图片')
  return {
    width: image.width,
    height: image.height,
    data: new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.length),
  }
}
export function encode(frame: Frame) {
  return PNG.sync.write(
    {
      width: frame.width,
      height: frame.height,
      data: Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength),
    } as PNG,
    { deflateLevel: 5 },
  )
}
export function packed(im: Frame, threshold = 1) {
  const data = im.data,
    buf = new Int32Array(data.length / 4)
  for (let i = 0, j = 0; i < buf.length; i++, j += 4)
    buf[i] = data[j + 3] >= threshold ? (data[j] << 16) | (data[j + 1] << 8) | data[j + 2] : -1
  return buf
}
export function unpack(p: Int32Array, width: number): Frame {
  const data = new Uint8ClampedArray(p.length * 4)
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c < 0) continue
    data.set([c >> 16, (c >> 8) & 255, c & 255, 255], i * 4)
  }
  return { data, width, height: p.length / width }
}
export function boundary(p: Int32Array, w: number) {
  const b = new Uint8Array(p.length)
  for (let i = 0; i < p.length; i++) {
    if (
      p[i] >= 0 &&
      ((i % w > 0 && p[i - 1] < 0) || (i % w < w - 1 && p[i + 1] < 0) || p[i - w] < 0 || p[i + w] < 0)
    )
      b[i] = 1
  }
  return b
}
export function info(im: Frame, p = packed(im)): Info {
  const w = im.width,
    b = boundary(p, w)
  // An RGB bitmap bounds memory even for photos with millions of unique colours.
  const seen = new Uint8Array(1 << 21)
  let colors = 0,
    soft = 0,
    visible = 0,
    black = 0,
    edge = 0,
    missed = 0,
    isolated = 0,
    solidBlack = 0
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c < 0) continue
    const bit = 1 << (c & 7)
    if (!(seen[c >>> 3] & bit)) {
      seen[c >>> 3] |= bit
      colors++
    }
    visible++
    const left = i % w > 0,
      right = i % w < w - 1
    if (
      p[i - w] !== c &&
      p[i + w] !== c &&
      (!left || (p[i - 1] !== c && p[i - w - 1] !== c && p[i + w - 1] !== c)) &&
      (!right || (p[i + 1] !== c && p[i - w + 1] !== c && p[i + w + 1] !== c))
    )
      isolated++
    if (im.data[4 * i + 3] !== 255) soft++
    if (b[i]) {
      edge++
      if (c !== 0) missed++
    }
    if (!c) {
      black++
      if (i % w && p[i - 1] === 0 && p[i - w] === 0 && p[i - w - 1] === 0) solidBlack++
    }
  }
  return { width: w, height: im.height, colors, soft, visible, black, edge, solidBlack, missed, isolated }
}
