import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transform } from 'esbuild'
async function load(path) {
  const { code } = await transform(await readFile(path, 'utf8'), { loader: 'ts', format: 'esm' })
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
}
const { stepZoom, splitPercent, anchoredZoom, gridState, typeScale, wirePath, routeWire } =
  await load('src/ui/viewport.ts')
const { nodeLabels } = await load('src/ui/labels.ts')
const { resolveEndpoint, modelListUrl } = await load('src/protocol.ts')
test('comparison and editor identify branches of the same input by preset and node order', () => {
  const source = { id: 'image', kind: 'image' }
  const base = { id: 'base', kind: 'tidy', input: source.id, settings: { name: '机甲' }, x: 0 }
  const copy = { ...base, id: 'copy', x: 240 }
  const pair = { id: 'compare', kind: 'compare', a: base.id, b: copy.id }
  const view = { name: '3.png' }
  const views = { image: view, base: view, copy: view }
  const nodes = [source, base, copy, pair]
  const captions = () => {
    const labels = nodeLabels(nodes, views)
    return [pair.a, pair.b].map((id) => labels.get(id).caption)
  }
  assert.equal(nodeLabels(nodes, views).get(source.id).caption, '3.png')
  assert.equal(nodeLabels(nodes, views).get(copy.id).title, '#2 机甲')
  assert.deepEqual(captions(), ['#1 机甲 · 3.png', '#2 机甲 · 3.png'])
  base.x = 480
  Object.assign(pair, { a: copy.id, b: base.id })
  assert.deepEqual(captions(), ['#2 机甲 · 3.png', '#1 机甲 · 3.png'])
  copy.settings = { name: '冷灰内线' }
  assert.deepEqual(captions(), ['冷灰内线 · 3.png', '机甲 · 3.png'])
})
test('pixel grid is manual at 2× and automatic at 4× until explicitly toggled', () => {
  const button = (z, enabled, peek = false) => {
    const { available, visible, text } = gridState(z, enabled, peek)
    return [available, visible, text]
  }
  assert.deepEqual(button(1), [true, false, '显示网格'])
  assert.deepEqual(button(2), [true, false, '网格关'])
  assert.deepEqual(button(2, true), [true, true, '网格开'])
  assert.deepEqual(button(4), [true, true, '网格开'])
  assert.deepEqual(button(6), [true, true, '网格开'])
  assert.deepEqual(button(6, false), [true, false, '网格关'])
  assert.deepEqual(button(12, true, true), [false, false, '已隐藏'])
})
test('canvas text scale is the rounded inverse zoom, limited to 0.8–1.7', () => {
  assert.deepEqual([0.5, 0.9, 1, 1.1, 2].map(typeScale), [1.7, 1.11, 1, 0.91, 0.8])
})
test('an unobstructed wire keeps its direct path', () => {
  const a = { x: 0, y: 100 },
    b = { x: 900, y: 100 }
  assert.equal(routeWire(a, b, []).path, wirePath(a, b))
  assert.equal(routeWire(a, b, [{ x: 360, y: 240, w: 180, h: 200 }]).path, wirePath(a, b))
})
test('an obstructed wire detours 20 pixels left to right and keeps the original curve in reverse', () => {
  const a = { x: 0, y: 100 },
    b = { x: 900, y: 100 }
  const cards = [
    { x: 170, y: 60, w: 180, h: 200 },
    { x: 560, y: 70, w: 200, h: 220 },
  ]
  const { path, middle } = routeWire(a, b, cards)
  assert.notEqual(path, wirePath(a, b))
  const above = Math.min(...cards.map((card) => card.y)) - 20
  const below = Math.max(...cards.map((card) => card.y + card.h)) + 20
  assert.ok(middle.y === above || middle.y === below, JSON.stringify({ middle, above, below }))
  const segment = path.match(/(-?[\d.]+) (-?[\d.]+)\s+L (-?[\d.]+) (-?[\d.]+)/)
  assert.ok(segment, path)
  const [x1, y1, x2, y2] = segment.slice(1).map(Number)
  assert.equal(middle.y, y1)
  assert.equal(middle.y, y2)
  assert.ok(middle.x >= Math.min(x1, x2) && middle.x <= Math.max(x1, x2), JSON.stringify(middle))
  assert.ok(
    cards.every(({ y, h }) => middle.y < y || middle.y > y + h),
    JSON.stringify(middle),
  )
  assert.equal(routeWire(b, a, cards).path, wirePath(b, a))
})
test('zoom never enters auto-fit from minus or scroll and retains pointer anchor', () => {
  assert.deepEqual(
    [2.02, 2, 1, 0.72, 40].map((z) => stepZoom(z, -1)),
    [2, 1, 1, 0.72, 39],
  )
  assert.deepEqual(
    [2.02, 2, 1, 0.72, 40].map((z) => stepZoom(z, 1)),
    [3, 3, 2, 1, 40],
  )
  let z = 1
  for (let i = 0; i < 100; i++) z = stepZoom(z, -1)
  assert.equal(z, 1)
  assert.equal(anchoredZoom(1, 2, 100, 20, 150), -10)
  assert.deepEqual([-30, 50, 132].map(splitPercent), [0, 50, 100])
})
test('base URL completion and full custom endpoint modes', () => {
  assert.equal(resolveEndpoint('openai', 'https://foo.org', false), 'https://foo.org/v1/images/edits')
  assert.equal(
    resolveEndpoint('openai', 'https://foo.org/v1/images/edits', false),
    'https://foo.org/v1/images/edits',
  )
  assert.equal(resolveEndpoint('chat', 'https://foo.org/custom', true), 'https://foo.org/custom')
  assert.equal(resolveEndpoint('openai', 'https://foo.org/custom/', true), 'https://foo.org/custom/')
  assert.equal(modelListUrl('chat', 'https://foo.org/custom/'), 'https://foo.org/models')
  assert.equal(modelListUrl('openai', 'https://foo.org'), 'https://foo.org/models')
  assert.equal(
    resolveEndpoint('a1111', 'http://localhost:7860', false),
    'http://localhost:7860/sdapi/v1/img2img',
  )
})
