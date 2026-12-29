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
  assert.equal(r.report.candidates, 0)
  assert.deepEqual(r.report.spots, [])
  const review = await processImage(bytes, { ...native, noise: 'review' })
  assert.equal(review.report.candidates, 1)
  assert.deepEqual(
    review.report.spots.map(({ x, y }) => [x, y]),
    [[4, 4]],
  )
  const painted = await processImage(bytes, { ...native, noise: 'review' }, [
    { op: 'paint', x: 4, y: 4, color: '#46494B' },
  ])
  assert.equal(painted.report.candidates, 0)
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
test('refine narrows ink between faces, protects lights and can ink the center black', async () => {
  const bytes = image(32, 32, (x, y) => {
    if (x === 0 || y === 0 || x === 31 || y === 31) return null
    if (x === 5 && y === 5) return [255, 244, 182]
    if (x >= 14 && x <= 16) return [23, 23, 29]
    return x < 14 ? [255, 182, 51] : [121, 121, 131]
  })
  for (const blackSeams of [false, true]) {
    const p = { grid: 'original', refine: true, blackSeams }
    const result = await processImage(bytes, p)
    const line = [14, 15, 16].map((x) => colorAt(result, x, 16))
    assert.equal(line.filter((c) => c === (blackSeams ? '#000000' : '#16161C')).length, 1)
    assert.equal(colorAt(result, 5, 5), '#FFF2A8')
    assert.equal(result.report.output.missed, 0)
    assert.equal(result.report.output.soft, 0)
    assert.ok(result.report.output.isolated >= 1)
    assert.equal((await processImage(bytes, p)).png, result.png)
    const held = await processImage(bytes, p, [{ op: 'protect', x: 14, y: 16 }])
    assert.equal(colorAt(held, 14, 16), '#16161C')
  }
})
const fine = { grid: 'original', refine: true }
test('a high contrast pixel in a uniform field can belong to the same hue family', async () => {
  const bytes = image(25, 19, (x, y) => {
    if ((x === 6 && y === 8) || (x === 13 && y === 9) || (x === 14 && y === 10)) return [250, 0, 0]
    if (x === 5 && y === 13) return [255, 184, 53]
    if (x === 19 && y === 8) return [255, 244, 182]
    return [255, 182, 51]
  })
  const preview = await processImage(bytes, { ...native, noise: 'review' })
  assert.equal(preview.report.candidates, 1)
  assert.equal(preview.report.spots[0].change, '#FFB633')
  const r = await processImage(bytes, native)
  assert.equal(r.report.replaced, 1)
  assert.equal(colorAt(r, 6, 8), '#FFB633')
  assert.equal(colorAt(r, 13, 9), '#FA0000')
  assert.equal(colorAt(r, 5, 13), '#FFB835')
  assert.equal(colorAt(r, 19, 8), '#FFF4B6')
  const kept = await processImage(bytes, native, [{ op: 'protect', x: 6, y: 8 }])
  assert.equal(kept.report.replaced, 0)
})
test('intentional inlays, diagonal joins and protected flecks stay out of the work queue', async () => {
  const bytes = image(36, 24, (x, y) => {
    if (x >= 5 && x <= 8 && y >= 4 && y <= 6) return [96, 97, 107]
    if ((x === 18 && y === 10) || (x === 19 && y === 11) || (x === 26 && y === 9)) return [0, 41, 232]
    return [255, 182, 51]
  })
  for (const noise of ['clean', 'review']) {
    const r = await processImage(bytes, { ...native, noise }, [{ op: 'protect', x: 26, y: 9 }])
    assert.equal(r.report.candidates, 0)
    assert.equal(r.report.replaced, 0)
    assert.deepEqual(r.report.spots, [])
  }
})
test('scaled high-color art uses the same sampling in either preset order, leaving native grids intact', async () => {
  const bytes = image(150, 180, (x, y) => {
    if (x < 7 || y < 9 || x > 142 || y > 170) return null
    const d = Math.round(7 * Math.sin((x + y) * 0.22))
    return (x + Math.floor(y / 3)) % 49 > 20
      ? [238 + d, 168 + (y % 15), 45 + d]
      : [48 + d, 48 + (x % 17), 61 + d]
  })
  const size = { grid: 'size', width: 50, height: 60 }
  const plain = await processImage(bytes, size)
  const r = await processImage(bytes, { ...size, refine: true })
  assert.ok(r.report.steps.some((step) => step.includes('Crisp')))
  assert.equal((await processImage(bytes, size)).png, plain.png)
  assert.ok(!(await processImage(bytes, fine)).report.steps.some((step) => step.includes('Crisp')))
  assert.ok(
    !(await processImage(bytes, { ...size, refine: true, noise: 'off' })).report.steps.some((step) =>
      step.includes('Crisp'),
    ),
  )
})
const gold = [255, 182, 51],
  crease = [145, 78, 34],
  ochre = [194, 110, 40]

test('armor polish keeps a continuous line, broad shadows, pins and lit studs on finished palettes', async () => {
  const bytes = image(48, 38, (x, y) => {
    if (x >= 7 && x <= 37 && (y === 7 || y === 8)) return crease
    if (x >= 7 && x <= 37 && y >= 16 && y <= 23) return crease
    if (x >= 7 && x <= 10 && y >= 28 && y <= 31) return crease
    if (x === 16 && y === 30) return [255, 242, 168]
    return gold
  })
  const r = await processImage(bytes, fine)
  const grid = pixels(r)
  for (let x = 7; x <= 37; x++) {
    assert.equal([7, 8].filter((y) => grid[y * 48 + x] === '#914E22').length, 1)
    for (let y = 16; y <= 23; y++) assert.equal(grid[y * 48 + x], '#914E22')
  }
  assert.equal(colorAt(r, 16, 30), '#FFF2A8')
  assert.equal(grid.filter((c) => c === '#914E22').length, 31 + 31 * 8 + 16)
  assert.equal((await processImage(Buffer.from(r.png, 'base64'), fine)).png, r.png)
  for (const p of [{ refine: false }, { noise: 'off' }, { noise: 'review' }, { locked: ['#914E22'] }]) {
    assert.deepEqual(
      pixels(await processImage(bytes, { ...fine, ...p })),
      pixels({ png: bytes.toString('base64') }),
    )
  }
  const pinned = await processImage(bytes, fine, [{ x: 14, y: 8, op: 'protect' }])
  assert.equal(colorAt(pinned, 14, 8), '#914E22')
})

test('two-cell creases keep both ends and a connected single-cell path in every direction', async () => {
  for (const slope of [0, 0.5, 1, -1])
    for (const vertical of [false, true]) {
      const bytes = image(48, 48, (x, y) => {
        if (vertical) [x, y] = [y, x]
        const start = (slope < 0 ? 39 : 7) + Math.floor((x - 6) * slope)
        return x >= 6 && x < 38 && (y === start || y === start + 1) ? crease : gold
      })
      const grid = pixels(await processImage(bytes, fine))
      let last
      for (let x = 6; x < 38; x++) {
        const cols = Array.from({ length: 48 }, (_, y) => y)
        const hit = cols.filter((y) => grid[vertical ? y + x * 48 : x + y * 48] === '#914E22')
        assert.equal(hit.length, 1, JSON.stringify({ x, slope, vertical }))
        if (last !== undefined) assert.ok(Math.abs(hit[0] - last) <= 1)
        last = hit[0]
      }
    }
})

test('polish removes a flat-edge burr and a stray midtone without flattening a diagonal or a highlight', async () => {
  const bytes = image(26, 28, (x, y) => {
    if (y < 8 || (x === 6 && y === 8)) return ochre
    if (x === 11 && (y === 14 || y === 15)) return ochre
    if (x === 16 && y === 19) return [255, 242, 168]
    if (x === 18 && y === 12) return crease
    if (x === y && y >= 19 && y <= 22) return ochre
    return y >= 12 && x < 11 ? crease : gold
  })
  const r = await processImage(bytes, fine)
  assert.equal(colorAt(r, 6, 8), '#FFB633')
  assert.equal(colorAt(r, 11, 14), '#914E22')
  assert.equal(colorAt(r, 16, 19), '#FFF2A8')
  assert.equal(colorAt(r, 18, 12), '#FFB633')
  for (let i = 19; i <= 22; i++) assert.equal(colorAt(r, i, i), '#C26E28')
  const review = await processImage(bytes, { ...fine, noise: 'review' })
  assert.equal(colorAt(review, 11, 14), '#C26E28')
  assert.ok(review.report.spots.some((s) => s.x === 11 && s.y === 14 && s.area === 2))
  const from = pixels(review),
    to = pixels(r)
  assert.equal(
    review.report.spots.reduce((sum, s) => sum + s.area, 0),
    from.filter((c, i) => c !== to[i]).length,
  )
  for (const s of review.report.spots) {
    const i = s.y * 26 + s.x
    assert.equal(s.color, from[i])
    assert.equal(s.change, to[i])
    assert.notEqual(s.change, s.color)
  }
  const held = await processImage(bytes, fine, [{ x: 11, y: 15, op: 'protect' }])
  assert.equal(colorAt(held, 11, 14), '#C26E28')
  assert.equal(colorAt(await processImage(bytes, { ...fine, island: 1 }), 11, 14), '#C26E28')
})

test('refine handles small foreign-color blobs in flat areas but skips paired diodes and protected groups', async () => {
  const bytes = image(30, 23, (x, y) => {
    if (x >= 6 && x <= 7 && y >= 6 && y <= 7) return [0, 41, 232]
    if ((x === 18 && y === 5) || (x >= 17 && x <= 19 && y === 6)) return [0, 41, 232]
    if ((x === 17 && y === 12) || (x === 18 && y === 13)) return [255, 244, 182]
    return gold
  })
  const r = await processImage(bytes, fine)
  assert.equal(colorAt(r, 6, 6), '#FFB633')
  assert.equal(colorAt(r, 7, 7), '#FFB633')
  assert.notEqual(colorAt(r, 18, 5), '#FFB633')
  assert.equal(colorAt(r, 17, 12), '#FFF2A8')
  assert.equal(colorAt(r, 18, 13), '#FFF2A8')
  const pinned = await processImage(bytes, fine, [{ x: 7, y: 7, op: 'protect' }])
  assert.notEqual(colorAt(pinned, 6, 6), '#FFB633')
  assert.notEqual(colorAt(await processImage(bytes, { ...fine, noise: 'review' }), 6, 6), '#FFB633')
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
