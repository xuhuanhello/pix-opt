import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transform } from 'esbuild'
async function load(path) {
  const { code } = await transform(await readFile(path, 'utf8'), { loader: 'ts', format: 'esm' })
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
}
const { stepZoom, splitPercent, anchoredZoom } = await load('src/ui/viewport.ts')
const { resolveEndpoint, modelListUrl } = await load('src/protocol.ts')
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
