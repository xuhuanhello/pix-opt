import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './src/graph'; export { boxOf } from './src/ui/viewport'`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: 'esm',
})
const { addPicture, boxOf, canConnect, connect, ordered, nodeSchema, remove, retune } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)

const source = { id: 'image', kind: 'image', asset: 'source.png', x: 0, y: 0, w: 240 }
const tidy = nodeSchema.parse({ id: 'tidy', kind: 'tidy', input: source.id, x: 320, y: 0, settings: {} })
const next = { ...tidy, id: 'next', input: tidy.id, x: 640 }
const compare = { id: 'compare', kind: 'compare', a: source.id, b: tidy.id, x: 640, y: 450, w: 240 }

test('imported picture pairs occupy separate rows without overlapping cards', () => {
  const first = addPicture([], 'first.png', tidy.settings)
  const second = addPicture(first.nodes, 'second.png', tidy.settings)
  const { nodes } = addPicture(second.nodes, 'third.png', tidy.settings)
  const rows = []
  for (let i = 0; i < nodes.length; i += 2) {
    const [image, result] = nodes.slice(i, i + 2)
    rows.push(image.y)
    assert.equal(result.y, image.y)
    assert.ok(result.x >= image.x + image.w)
  }
  assert.equal(new Set(rows).size, 3)

  const cards = nodes.map((node) => boxOf(node, { width: 28, height: 35 }))
  for (const [i, a] of cards.entries()) {
    for (const b of cards.slice(i + 1)) {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)
    }
  }
})

test('graph rules refuse a link back to an ancestor', () => {
  const nodes = [source, tidy, next]
  assert.equal(canConnect(nodes, next.id, tidy.id), false)
  assert.deepEqual(connect(nodes, next.id, tidy.id, 'input'), nodes)
  assert.throws(() => ordered([source, { ...tidy, input: next.id }, next]), /连线不能绕成一圈/)
})

test('graph rules refuse an outgoing link from a compare node', () => {
  const nodes = [source, tidy, next, compare]
  assert.equal(canConnect(nodes, compare.id, next.id), false)
  assert.deepEqual(connect(nodes, compare.id, next.id, 'input'), nodes)
})

test('graph rules refuse an incoming link to an image node', () => {
  const nodes = [source, { ...tidy, input: '' }]
  assert.equal(canConnect(nodes, tidy.id, source.id), false)
  assert.deepEqual(connect(nodes, tidy.id, source.id, 'input'), nodes)
})

test('removing a node clears only the ports fed by that node', () => {
  assert.deepEqual(remove([source, tidy, next, compare], new Set([tidy.id])), [
    source,
    { ...next, input: '' },
    { ...compare, b: '' },
  ])
})

const red = { op: 'paint', x: 4, y: 5, color: '#FF0000' }
const blue = { op: 'fill', x: 5, y: 5, color: '#0000FF' }
const protect = { op: 'protect', x: 6, y: 5 }
const erase = { op: 'erase', x: 7, y: 5 }
const edited = {
  ...tidy,
  settings: {
    ...tidy.settings,
    grid: 'size',
    width: 28,
    height: 22,
    palette: ['#FF0000', '#0000FF', '#FFFF00'],
  },
  edits: [red, blue, protect, erase],
}

for (const [field, value] of Object.entries({
  grid: 'original',
  width: 24,
  height: 18,
  background: 'edge',
})) {
  test(`changing ${field} clears manual edits`, () => {
    assert.deepEqual(retune(edited, { [field]: value }).edits, [])
  })
}

test('shrinking the palette clears only edits using the removed color', () => {
  assert.deepEqual(retune(edited, { palette: ['#FF0000', '#FFFF00'] }).edits, [red, protect, erase])
})

test('changing other processing settings preserves manual edits', () => {
  const patch = {
    alpha: 120,
    maxColors: 8,
    tones: 2,
    outline: 'outer',
    noise: 'review',
    island: 8,
    trimDouble: false,
  }
  assert.deepEqual(retune(edited, patch).edits, edited.edits)
})
