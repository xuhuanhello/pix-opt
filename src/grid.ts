import {
  preloadWasm,
  detectWithAlgorithm,
  PixelationAlgorithm,
  pixelateImage,
  PixelationMode,
  PixelationMethod,
  CellColorPicker,
  removeBackground,
  modeBorderColor,
} from '@xprite/pixelate'
import { packed, type Frame } from './pixels'
import type { Info, Preset } from './style'
function gcd(a: number, b: number): number {
  while (b) {
    const r = a % b
    a = b
    b = r
  }
  return a
}
// Only collapse a lattice shared by every visible transition on both axes.
function scaleOf(im: Frame, force: boolean) {
  const p = packed(im),
    w = im.width,
    h = im.height
  let n = gcd(w, h)
  const xEdges = new Set<number>(),
    yEdges = new Set<number>()
  for (let i = 0; i < p.length && n > 1; i++) {
    if (i % w && p[i] !== p[i - 1]) {
      xEdges.add(i % w)
      n = gcd(n, i % w)
    }
    if (i >= w && p[i] !== p[i - w]) {
      yEdges.add(Math.floor(i / w))
      n = gcd(n, Math.floor(i / w))
    }
  }
  // A centered rectangle can be aligned by coincidence. Require repeated boundaries.
  return Math.min(xEdges.size, yEdges.size) >= (force ? 1 : 3) ? n : 1
}
function fit(im: Frame, width: number, height: number, crisp: boolean) {
  const scale = Math.min(width / im.width, height / im.height)
  const w = Math.max(1, Math.round(scale * im.width)),
    h = Math.max(1, Math.round(scale * im.height))
  const sub =
    w === im.width && h === im.height
      ? im
      : pixelateImage(im, {
          mode: PixelationMode.Convert,
          method:
            scale >= 1
              ? PixelationMethod.Nearest
              : crisp
                ? PixelationMethod.Crisp
                : PixelationMethod.Structure,
          targetSize: { width: w, height: h },
          removeNoise: crisp,
          alphaMode: 'premultiplied',
        })
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < h; y++)
    data.set(
      sub.data.subarray(y * w * 4, (y + 1) * w * 4),
      ((y + Math.floor((height - h) / 2)) * width + Math.floor((width - w) / 2)) * 4,
    )
  return { data, width, height }
}
export async function resample(source: Frame, input: Info, p: Preset) {
  let im = p.background === 'edge' ? removeBackground(source) : source
  const steps: string[] = []
  const whiteMatte =
    p.background === 'edge' &&
    input.visible === source.width * source.height &&
    modeBorderColor(source)
      .slice(0, 3)
      .every((v) => v >= 244)
  let crisp = false
  const ready = (grid: string) => ({ im, grid, steps, whiteMatte, crisp })
  function resize(width: number, height: number) {
    // Smooth high-color edges before palette mapping. Native grids bypass this path.
    crisp = p.refine && p.noise !== 'off' && input.colors > 128 && (width < im.width || height < im.height)
    if (crisp) steps.push('高色数原图用 Crisp 缩小，合并边缘近似色')
    im = fit(im, width, height, crisp)
  }
  if (p.grid === 'original') return ready('保留原格')
  if (p.grid === 'size') {
    resize(p.width, p.height)
    return ready('指定尺寸')
  }
  const scale = scaleOf(im, p.grid === 'recover')
  if (scale > 1) {
    const width = im.width / scale,
      height = im.height / scale
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const j = 4 * (y * scale * im.width + x * scale)
        data.set(im.data.subarray(j, j + 4), 4 * (y * width + x))
      }
    im = { width, height, data }
    return ready('整数网格 ×' + scale)
  }
  if (p.grid === 'auto' && input.colors <= 128 && input.soft === 0) return ready('原生像素')
  if (Math.min(im.width, im.height) > 15) {
    await preloadWasm()
    const grid = detectWithAlgorithm(im, PixelationAlgorithm.Auto)
    if (grid.reliable && grid.cellWidth >= 1.5 && grid.cellHeight >= 1.5) {
      im = pixelateImage(im, {
        mode: PixelationMode.RecoverGrid,
        grid,
        colorPicker: CellColorPicker.TwoStage,
        removeNoise: false,
      })
      return ready('恢复格线 ' + grid.cellWidth.toFixed(2) + ' × ' + grid.cellHeight.toFixed(2))
    }
  }
  if (p.grid === 'recover') throw Error('未找到可靠格线，请指定尺寸或保留原格')
  if (Math.max(im.width, im.height) > 512) {
    const s = 256 / Math.max(im.width, im.height)
    resize(Math.max(1, Math.round(im.width * s)), Math.max(1, Math.round(im.height * s)))
    steps.push('未找到稳定格线，暂按长边 256 格预览。可指定尺寸。')
  } else steps.push('未找到稳定格线，已保留原尺寸。')
  return ready('无稳定格线')
}
