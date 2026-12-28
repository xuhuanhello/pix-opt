import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transform } from 'esbuild'
async function load(path) {
  const { code } = await transform(await readFile(path, 'utf8'), { loader: 'ts', format: 'esm' })
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
}
const { stepZoom, splitPercent, anchoredZoom, splitClip, layersFor } = await load('src/ui/viewport.ts')
const { resolveEndpoint, modelListUrl } = await load('src/protocol.ts')
test('split geometry follows a panned image, including both limits and swapped layers', () => {
  assert.equal(splitClip(-270, 900, 100, false), 'inset(0 530px 0 0)')
  assert.equal(splitClip(-270, 900, 100, true), 'inset(0 0 0 370px)')
  assert.equal(splitClip(100, 200, 0, false), 'inset(0 200px 0 0)')
  assert.equal(splitClip(100, 200, 500, true), 'inset(0 0 0 200px)')
})
test('layer names, model variants, and export target remain distinct', () => {
  const s = {
    source: { data: 'a', name: 'source.png' },
    ref: { data: 'b', name: 'target.png' },
    png: 'local-data',
    branches: [
      { key: 'b1', name: 'Model', png: 'png1' },
      { key: 'b2', name: 'Model', png: 'png2' },
    ],
  }
  const same = layersFor(s, 'ref', '')
  assert.equal(same.output.data, 'local-data')
  assert.match(same.baseline.label, /target\.png/)
  const pair = layersFor(s, 'b1', 'b2')
  assert.equal(pair.output.data, 'png2')
  assert.equal(pair.baseline.data, 'png1')
  assert.notEqual(pair.output.label, pair.baseline.label)
  assert.deepEqual(
    pair.alternatives.map((x) => x.key),
    ['original', 'ref', 'local', 'b1'],
  )
  assert.equal(layersFor(s, 'local', 'local').baseline.key, 'original')
  assert.equal(layersFor(s, 'missing', 'missing').output.key, 'local')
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
