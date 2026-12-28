import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { processImage } from '../plugins/pix-opt/dist/engine.mjs'
import { image, colorAt, pixels } from './images.mjs'
process.env.XPRITE_AC_RL_WORKER = '0'
const native = { grid: 'original', palette: [], outline: 'keep' }
test('white matte gap cleanup preserves lights, protected pockets and untouched originals', async () => {
  const white = [255, 255, 255]
  const bytes = image(48, 64, (x, y) => {
    if (x < 3 || x > 44 || y < 3 || y > 60) return white
    if (y >= 12 && y < 52 && ((x >= 10 && x < 15) || (x >= 26 && x < 31))) return white
    if (x >= 20 && x < 24 && y >= 7 && y < 11) return white
    return [42, 42, 42]
  })
  const p = { ...native, background: 'edge' }
  const r = await processImage(bytes, p, [{ op: 'protect', x: 27, y: 30 }])
  assert.equal(colorAt(r, 1, 1), null)
  assert.equal(colorAt(r, 12, 30), null)
  assert.equal(colorAt(r, 28, 30), '#FFFFFF')
  assert.equal(colorAt(r, 21, 8), '#FFFFFF')
  assert.equal(colorAt(await processImage(bytes, native), 12, 30), '#FFFFFF')
})
test('deterministic, max 20 including black, binary alpha, one black rim', async () => {
  const bytes = image(31, 29, (x, y) =>
    x * y === 0 || x === 30 || y === 28 ? null : [x * 8, y * 8, 225, x === 3 ? 120 : x === 4 ? 140 : 255],
  )
  const p = { grid: 'original', palette: [], maxColors: 12, locked: ['#112233'] }
  const a = await processImage(bytes, p),
    b = await processImage(bytes, p)
  assert.equal(a.png, b.png)
  const { output, palette } = a.report
  assert.ok(output.colors <= 12)
  assert.equal(palette.length, 12)
  assert.ok(palette.includes('#112233'))
  assert.equal(output.soft, 0)
  assert.equal(output.missed, 0)
  assert.equal(output.black, output.edge)
  assert.equal(colorAt(a, 3, 5), null)
  assert.equal(colorAt(a, 4, 5), '#000000')
  for (const c of pixels(a)) assert.ok(c === null || palette.includes(c))
})
test('native data stays aligned, confirmed 2x lattice collapses to true size', async () => {
  const bytes = image(18, 14, (x, y) => [30 + Math.floor(x / 2) * 10, 20 + Math.floor(y / 2) * 12, 80])
  const a = await processImage(bytes, { ...native, grid: 'auto' })
  assert.deepEqual([a.report.output.width, a.report.output.height], [9, 7])
  const b = await processImage(bytes, native)
  assert.equal(b.report.output.width, 18)
  const c = await processImage(bytes, { ...native, grid: 'size', width: 32, height: 32 })
  assert.equal(c.report.output.width, 32)
  assert.equal(colorAt(c, 2, 0), null)
})
test('one vivid outlier cleaned, diagonals, highlights, locks and review preserved', async () => {
  const gray = [70, 73, 75],
    red = [250, 0, 0]
  const bytes = image(20, 17, (x, y) =>
    (x === 4 && y === 4) || (x === 9 && y === 6) || (x === 10 && y === 7)
      ? red
      : x === 13 && y === 13
        ? [255, 255, 247]
        : gray,
  )
  const r = await processImage(bytes, native)
  assert.equal(r.report.replaced, 1)
  assert.equal(colorAt(r, 4, 4), '#46494B')
  assert.equal(colorAt(r, 9, 6), '#FA0000')
  assert.equal(colorAt(r, 10, 7), '#FA0000')
  assert.equal(colorAt(r, 13, 13), '#FFFFF7')
  for (const [p, edits] of [
    [{ noise: 'review' }],
    [{ noise: 'off' }],
    [{ locked: ['#FA0000'] }],
    [{}, [{ op: 'protect', x: 4, y: 4 }]],
  ]) {
    assert.equal(colorAt(await processImage(bytes, { ...native, ...p }, edits), 4, 4), '#FA0000')
  }
})
test('manual changes stay in palette, flood is four-connected', async () => {
  const bytes = image(6, 6, (x, y) => (x === y ? [200, 200, 200] : [40, 40, 40]))
  const r = await processImage(bytes, native, [
    { op: 'cut', x: 2, y: 2 },
    { op: 'paint', x: 1, y: 3, color: '#C8C8C8' },
  ])
  assert.equal(colorAt(r, 2, 2), null)
  assert.equal(colorAt(r, 3, 3), '#C8C8C8')
  assert.equal(colorAt(r, 1, 3), '#C8C8C8')
  await assert.rejects(processImage(bytes, native, [{ op: 'paint', x: 3, y: 3, color: '#DDEEFF' }]))
  await assert.rejects(processImage(bytes, native, [{ op: 'protect', x: 6, y: 4 }]))
})
test('dark shared seams narrow to one column, highlight transitions do not get inked', async () => {
  const bytes = image(32, 24, (x, y) =>
    x === 15 || x === 16 ? [23, 23, 29] : x < 15 ? [255, 182, 51] : [96, 97, 107],
  )
  const r = await processImage(bytes, { grid: 'original', noise: 'off' })
  const row = Array.from({ length: 32 }, (_, x) => colorAt(r, x, 10))
  assert.equal(row.filter((c) => c === '#16161C' || c === '#46200D').length, 1)
  const b = image(20, 20, (x, y) => (x < 10 ? [255, 182, 51] : [255, 216, 98]))
  assert.equal((await processImage(b, {})).report.output.colors, 2)
})
test('shade cap on connected ramps, shape, version and palette validation', async () => {
  const bytes = image(24, 13, (x) => Array(3).fill(55 + Math.floor(x / 4) * 15))
  for (const tones of [1, 2, 3]) {
    const r = await processImage(bytes, { ...native, tones })
    assert.ok(r.report.output.colors <= tones)
  }
  for (const p of [
    { maxColors: 21 },
    { palette: ['#112233', '#112233'] },
    { locked: ['#123456', '#112233'], maxColors: 2 },
    { schema: 2 },
    { unknown: true },
  ]) {
    await assert.rejects(processImage(bytes, p))
  }
  await assert.rejects(
    processImage(
      image(8, 8, () => null),
      {},
    ),
  )
  const corrupt = Buffer.from(bytes)
  corrupt.writeUInt32BE(50000, 16)
  await assert.rejects(processImage(corrupt, {}))
})
test('bundled WASM runs without source dependencies on soft, high-colour image', async () => {
  const bytes = image(128, 96, (x, y) => [x * 2, y * 2, (x ^ y) * 2, 210])
  const a = await processImage(bytes, { palette: [] })
  assert.ok(a.report.output.colors <= 20)
  assert.equal(PNG.sync.read(Buffer.from(a.png, 'base64')).width, a.report.output.width)
})
