import { stringify } from 'smol-toml'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { PNG } from 'pngjs'
import { cli, dist, mcp } from './clients.mjs'
import { image, sample } from './images.mjs'

const sprite = (red) =>
  image(28, 22, (x, y) => (x < 2 || x >= 26 || y < 2 || y >= 20 ? null : [red, 123, 165]))
const alternate = sprite(210)
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))
const update = (nodes, id, patch) => nodes.map((n) => (n.id === id ? { ...n, ...patch } : n))

function rgba(bytes) {
  const { width, height, data } = PNG.sync.read(bytes)
  return { width, height, data }
}

// Windows keeps each child's working directory locked until the MCP/CLI process exits.
// File-level teardown runs after the individual tests have closed all their clients.
const scratch = await mkdtemp(join(tmpdir(), 'pix-canvas-'))
after(() => rm(scratch, { recursive: true, force: true }))

async function files() {
  const root = await mkdtemp(join(scratch, 'case-'))
  const file = join(root, 'sprite.png'),
    extra = join(root, 'other.png'),
    out = join(root, 'out')
  const env = { ...process.env, PIX_OPT_HOME: root, PIX_OPT_OUTPUT: out }
  await Promise.all([writeFile(file, sample), writeFile(extra, alternate)])
  return { root, file, extra, out, env }
}

async function fixture(t, { reference = false } = {}) {
  const paths = await files()
  const { root, file, extra, env } = paths
  const { call, invoke } = await mcp(t, root, env)
  const { session } = await invoke('show_editor', { input: file, ...(reference && { reference: extra }) })
  const raw = (request) => call('editor_ui', { session, request })
  const ui = async (request) => {
    const response = await raw(request)
    assert.ok(!response.isError, response.content[0]?.text)
    return response._meta.data
  }
  const read = () => ui({ op: 'init' })
  const graph = (revision, nodes, active) => ({ op: 'graph', revision, nodes, active })
  const initial = await read()
  const [source, tidy] = initial.nodes
  return { ...paths, call, invoke, session, raw, ui, read, graph, initial, source, tidy }
}

async function ready(canvas, id, current) {
  for (let i = 0; current.views[id].state === 'busy' && i < 100; i++) {
    await delay(20)
    current = await canvas.ui({ op: 'poll' })
  }
  assert.equal(current.views[id].state, 'ready', current.views[id].message)
  return current.views[id]
}

async function provider(t, { root }, reply = sprite, name = 'fixture') {
  let hits = 0
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        images: [(await reply(++hits, JSON.parse(Buffer.concat(chunks)))).toString('base64')],
      }),
    )
  })
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const endpoint = `http://127.0.0.1:${server.address().port}/sdapi/v1/img2img`
  await writeFile(join(root, 'config.toml'), stringify({ providers: [{ name, type: 'a1111', endpoint }] }))
  return { endpoint, name, hits: () => hits }
}

async function withModel(t, reply) {
  const canvas = await fixture(t)
  const service = await provider(t, canvas, reply)
  const { source, initial, graph, ui } = canvas
  const model = { kind: 'model', id: 'model', input: source.id, x: 650, y: 0, w: 240 }
  const nodes = [...initial.nodes, model]
  const wired = await ui(graph(initial.revision, nodes))
  const request = (revision, consent = true, node = model.id) => ({
    op: 'draw',
    node,
    revision,
    consent,
    provider: service.name,
    endpoint: service.endpoint,
    prompt: 'Keep the silhouette',
  })
  const draw = (revision) => ui(request(revision))
  return { ...canvas, model, service, wired, draw, request }
}

test('import returns an image and a linked tidy with an immediately usable result', async (t) => {
  const { initial, source, tidy, ui } = await fixture(t)
  assert.deepEqual(
    initial.nodes.map((n) => n.kind),
    ['image', 'tidy'],
  )
  assert.equal(tidy.input, source.id)
  assert.equal(initial.active, tidy.id)
  assert.equal((await ui({ op: 'image', key: source.asset })).data, sample.toString('base64'))
  const result = initial.views[tidy.id]
  assert.equal(result.state, 'ready')
  assert.equal(result.report.output.width, 28)
  const { data } = await ui({ op: 'image', key: result.image })
  const { width, height } = PNG.sync.read(Buffer.from(data, 'base64'))
  assert.deepEqual([width, height], [28, 22])
})

test('editing one tidy refreshes its descendant and leaves its sibling result intact', async (t) => {
  const c = await fixture(t)
  const { initial, tidy, source } = c
  const sibling = { ...tidy, id: 'sibling', y: 450 }
  const child = { ...tidy, id: 'child', input: tidy.id, x: 650 }
  const nodes = [...initial.nodes, sibling, child]
  const wired = await c.ui(c.graph(initial.revision, nodes))
  const beforeChild = await ready(c, child.id, wired)
  const beforeSibling = await ready(c, sibling.id, wired)
  const resized = update(nodes, tidy.id, {
    settings: { ...tidy.settings, grid: 'size', width: 14, height: 11 },
  })
  const changed = await c.ui(c.graph(wired.revision, resized))
  const afterChild = await ready(c, child.id, changed)
  const after = await c.read()
  assert.equal(afterChild.report.output.width, 14)
  assert.notEqual(afterChild.image, beforeChild.image)
  assert.deepEqual(after.views[sibling.id], beforeSibling)
  assert.deepEqual(after.views[source.id], initial.views[source.id])
})

test('canvas can create, tune and export a pixelize node or prepare an unsent request', async (t) => {
  const c = await fixture(t)
  const canvas = (revision, ops) => c.invoke('canvas', { session: c.session, revision, ops })
  const made = await canvas(c.initial.revision, [
    {
      op: 'add',
      node: { kind: 'pixelize', input: c.source.id, id: 'p', settings: { width: 84, height: 66 } },
    },
  ])
  const p = made.nodes.find((n) => n.id === 'p')
  assert.deepEqual([p.width, p.height, p.settings.palette, p.settings.refine], [84, 66, [], true])
  const tuned = await canvas(made.revision, [
    { op: 'tune', id: 'p', settings: { width: 56, height: 44, maxColors: 7 } },
  ])
  const result = await c.invoke('export_png', {
    session: c.session,
    revision: tuned.revision,
    node: 'p',
    directory: c.out,
  })
  assert.equal(PNG.sync.read(await readFile(result.path)).width, 56)
  assert.equal(basename(result.path), 'sprite.pix.png')
  assert.equal(basename(result.report), 'sprite.pix.json')
  assert.equal((await readJson(result.report)).output.width, 56)
  const service = await provider(t, c)
  const waiting = await canvas(tuned.revision, [
    { op: 'brief', id: 'p', provider: service.name, prompt: '保留眼睛', params: { size: '1024x1536' } },
  ])
  assert.equal(waiting.nodes.find((n) => n.id === 'p').state, 'idle')
  assert.equal(service.hits(), 0)
})

test('pixelize reuses the chosen raw drawing for local adjustments, export and reload', async (t) => {
  const requests = []
  const c = await withModel(t, (n, body) => {
    requests.push(body)
    return sprite(n * 85)
  })
  const pixel = { kind: 'pixelize', id: 'art', input: c.source.id, x: 320, y: 450 }
  const local = await c.ui(c.graph(c.wired.revision, [c.source, pixel]))
  const first = await ready(c, 'art', local)
  assert.deepEqual([first.width, first.height], [307, 500])
  const node = (await c.read()).nodes[1]
  assert.deepEqual(node.settings.palette, [])
  const cloud = {
    ...node,
    provider: c.service.name,
    params: { size: '1024x1536' },
    settings: { ...node.settings, width: 28, height: 22, maxColors: 8 },
  }
  const graph = await c.ui(c.graph(local.revision, [c.source, cloud]))
  assert.equal(graph.views.art.state, 'idle')
  assert.equal(c.service.hits(), 0)
  const one = await c.ui(c.request(graph.revision, true, 'art'))
  const r = await ready(c, 'art', one)
  assert.deepEqual([requests[0].width, requests[0].height], [1024, 1536])
  assert.notEqual(r.current, r.image)
  assert.equal(r.width, 28)
  assert.ok(r.report.output.colors <= 8)
  const two = await c.ui(c.request(one.revision, true, 'art'))
  const picked = { ...cloud, pick: r.current, settings: { ...cloud.settings, width: 42, height: 33 } }
  const edited = await c.ui(c.graph(two.revision, [c.source, picked]))
  const final = await ready(c, 'art', edited)
  assert.deepEqual([final.current, final.width, final.height], [r.current, 42, 33])
  assert.equal(final.drawn.length, 2)
  const { files } = await c.ui({ op: 'save', revision: edited.revision, nodes: ['art'] })
  assert.equal(basename(files[0].path), 'sprite.fixture.pix.png')
  assert.equal(PNG.sync.read(await readFile(files[0].path)).width, 42)
  const stored = await c.ui({ op: 'flows', action: 'save', revision: edited.revision })
  await c.ui({ op: 'flows', action: 'open', id: stored.flow.id, revision: stored.revision })
  const reopened = await c.read()
  assert.equal((await ready(c, 'art', reopened)).image, final.image)
  assert.equal(c.service.hits(), 2)
})

test('a local tidy setting change preserves the paid model result', async (t) => {
  const c = await withModel(t)
  const drawn = await c.draw(c.wired.revision)
  const result = drawn.views[c.model.id]
  assert.equal(result.drawn.length, 1)
  const current = await c.read()
  await c.ui(
    c.graph(
      current.revision,
      update(current.nodes, c.tidy.id, {
        settings: { ...c.tidy.settings, maxColors: 8 },
      }),
    ),
  )
  assert.deepEqual((await c.read()).views[c.model.id].drawn, result.drawn)
  assert.equal(c.service.hits(), 1)
})

test('failed drawings stay visible after polling and a retry keeps the last usable result', async (t) => {
  const c = await withModel(t, (n) => (n === 2 ? alternate : Buffer.from('not an image')))
  assert.ok((await c.raw(c.request(c.wired.revision))).isError)
  const failed = (await c.ui({ op: 'poll', since: c.wired.tick })).views[c.model.id]
  assert.equal(failed.working, false)
  assert.equal(failed.state, 'error')
  assert.match(failed.message, /PNG/)
  const retry = await c.draw(c.wired.revision)
  assert.equal(retry.views[c.model.id].state, 'ready')
  assert.ok(!retry.views[c.model.id].message)
  assert.ok((await c.raw(c.request(retry.revision))).isError)
  const state = await c.read()
  const previous = state.views[c.model.id]
  assert.equal(previous.state, 'ready')
  assert.equal(previous.image, retry.views[c.model.id].image)
  assert.match(previous.message, /PNG/)
  const exported = await c.invoke('export_png', {
    session: c.session,
    revision: state.revision,
    node: c.model.id,
    directory: c.out,
  })
  assert.deepEqual(rgba(await readFile(exported.path)), rgba(alternate))
})

test('each model node can retain up to five distinct drawings', async (t) => {
  const c = await withModel(t)
  const other = { ...c.model, id: 'other-model', y: 450 }
  const current = await c.read()
  let state = await c.ui(c.graph(current.revision, [...current.nodes, other]))
  for (let i = 0; i < 5; i++) state = await c.draw(state.revision)
  const five = state.views[c.model.id].drawn
  assert.equal(new Set(five).size, 5)
  await c.raw(c.request(state.revision))
  const after = await c.read()
  assert.equal(new Set(after.views[c.model.id].drawn).size, 5)
  state = await c.ui(c.request(after.revision, true, other.id))
  assert.deepEqual(state.views[c.model.id].drawn, after.views[c.model.id].drawn)
  assert.equal(state.views[other.id].drawn.length, 1)
})

async function refusedGraph(c, nodes, message) {
  const response = await c.raw(c.graph(c.initial.revision, nodes))
  const after = await c.read()
  const stored = after.nodes.filter((n) => !c.initial.nodes.some((old) => old.id === n.id))
  assert.equal(
    response.isError === true,
    true,
    `RPC succeeded; read-back revision ${after.revision}, added ${stored.map((n) => `${n.kind}:${n.id}`).join(', ')}`,
  )
  assert.equal(after.revision, c.initial.revision)
  assert.deepEqual(after.nodes, c.initial.nodes)
  if (message) assert.match(response.content[0].text, message)
}

test('server rejects a cyclic graph before writing it', async (t) => {
  const c = await fixture(t)
  const child = { ...c.tidy, id: 'child', input: c.tidy.id, x: 650 }
  await refusedGraph(c, [c.source, { ...c.tidy, input: child.id }, child], /连线不能绕成一圈/)
})

test('server rejects a connection from the output of a compare node', async (t) => {
  const c = await fixture(t)
  const compare = { kind: 'compare', id: 'compare', a: c.source.id, b: c.tidy.id, x: 650, y: 0, w: 240 }
  const child = { ...c.tidy, id: 'child', input: compare.id, x: 974 }
  await refusedGraph(c, [...c.initial.nodes, compare, child])
})

test('server rejects a connection to the input of an image node', async (t) => {
  const c = await fixture(t)
  await refusedGraph(c, [
    { ...c.source, input: c.tidy.id },
    { ...c.tidy, input: '' },
  ])
})

test('deleting a feeder empties downstream ports and explains the missing input', async (t) => {
  const c = await fixture(t, { reference: true })
  const compare = c.initial.nodes.find((n) => n.kind === 'compare')
  await c.ui(
    c.graph(
      c.initial.revision,
      c.initial.nodes.filter((n) => n.id !== c.source.id),
    ),
  )
  const after = await c.read()
  assert.equal(after.nodes.find((n) => n.id === c.tidy.id).input, '')
  assert.equal(after.views[c.tidy.id].state, 'idle')
  assert.match(after.views[c.tidy.id].message, /接入.*图/)
  assert.equal(after.views[c.tidy.id].image, undefined)
  assert.equal(after.views[compare.id].state, 'idle')
  assert.match(after.views[compare.id].message, /等待|接入/)
})

test('writing back the pre-deletion graph restores its model drawing', async (t) => {
  const c = await withModel(t)
  await c.draw(c.wired.revision)
  const before = await c.read()
  const removed = await c.ui(
    c.graph(
      before.revision,
      before.nodes.filter((n) => n.id !== c.model.id),
    ),
  )
  assert.equal(removed.views[c.model.id], undefined)
  const restored = await c.ui(c.graph(removed.revision, before.nodes, before.active))
  const result = restored.views[c.model.id]
  assert.equal(result.state, 'ready')
  assert.deepEqual(result.drawn, before.views[c.model.id].drawn)
  const { data } = await c.ui({ op: 'image', key: result.image })
  assert.equal(data, sprite(1).toString('base64'))
  assert.equal(c.service.hits(), 1)
})

test('moving or resizing a node keeps the revision and persists the geometry', async (t) => {
  const c = await fixture(t)
  const { revision, nodes } = c.initial
  const moved = update(nodes, c.source.id, { x: 48, y: 32 })
  assert.equal((await c.ui(c.graph(revision, moved))).revision, revision)
  const resized = update(moved, c.source.id, { w: 320 })
  assert.equal((await c.ui(c.graph(revision, resized))).revision, revision)
  assert.deepEqual((await c.read()).nodes, resized)
})

test('parameters, wiring, adding and deleting each advance the revision', async (t) => {
  const c = await fixture(t)
  const extra = { ...c.tidy, id: 'second-tidy', input: c.source.id, y: 450 }
  const settings = update(c.initial.nodes, c.tidy.id, { settings: { ...c.tidy.settings, maxColors: 8 } })
  const wired = update(settings, c.tidy.id, { input: '' })
  let revision = c.initial.revision
  for (const [action, nodes] of Object.entries({ settings, wired, add: [...wired, extra], remove: wired })) {
    const result = await c.ui(c.graph(revision, nodes))
    assert.ok(result.revision > revision, action)
    revision = result.revision
  }
})

test('stale graph write returns the latest graph and has no side effects', async (t) => {
  const c = await fixture(t)
  const { revision, nodes } = c.initial
  await c.invoke('preview', { session: c.session, revision, settings: { tones: 1 } })
  const latest = await c.read()
  const stale = update(nodes, c.tidy.id, { settings: { ...c.tidy.settings, outline: 'outer' } })
  const result = await c.ui(c.graph(revision, stale))
  assert.equal(result.conflict, true)
  assert.equal(result.revision, latest.revision)
  assert.deepEqual(result.nodes, latest.nodes)
  assert.deepEqual(result.views, latest.views)
  assert.deepEqual(await c.read(), latest)
})

test('a model draw without affirmative consent makes zero provider requests', async (t) => {
  const c = await withModel(t)
  const denied = await c.raw(c.request(c.wired.revision, false))
  assert.equal(denied.isError, true)
  assert.equal(c.service.hits(), 0)
})

test('MCP tools read, edit and export the selected tidy', async (t) => {
  const c = await fixture(t)
  const second = {
    ...c.tidy,
    id: 'selected',
    y: 450,
    settings: { ...c.tidy.settings, grid: 'size', width: 14, height: 11 },
  }
  const { revision } = await c.ui(c.graph(c.initial.revision, [...c.initial.nodes, second], second.id))
  await ready(c, second.id, await c.read())
  assert.equal((await c.invoke('analyze', { session: c.session })).report.output.width, 14)
  const preview = await c.invoke('preview', { session: c.session, revision, settings: { width: 12 } })
  assert.equal(preview.report.output.width, 12)
  assert.deepEqual(
    (await c.read()).nodes.find((n) => n.id === c.tidy.id),
    c.tidy,
  )
  const args = { session: c.session, revision: preview.revision, directory: c.out }
  const preset = await c.invoke('save_preset', { ...args, name: 'selected' })
  assert.equal((await readJson(preset.path)).width, 12)
  const exported = await c.invoke('export_png', args)
  assert.equal((await readJson(exported.report)).output.width, 12)
})

test('MCP exports the picked model drawing as a PNG without a report', async (t) => {
  const c = await withModel(t)
  const node = c.model.id
  const first = await c.draw(c.wired.revision)
  await c.draw(first.revision)
  const newest = await c.read()
  const pick = first.views[node].image
  assert.notEqual(newest.views[node].image, pick)
  const selected = await c.ui(c.graph(newest.revision, update(newest.nodes, node, { pick })))
  assert.equal(selected.views[node].image, pick)
  const displayed = await c.ui({ op: 'image', key: selected.views[node].image })
  const exported = await c.invoke('export_png', {
    session: c.session,
    revision: selected.revision,
    node,
    directory: c.out,
  })
  assert.equal(basename(exported.path), 'sprite.fixture.png')
  assert.equal(Object.hasOwn(exported, 'report'), false)
  assert.deepEqual(await readdir(c.out), ['sprite.fixture.png'])
  assert.deepEqual(rgba(await readFile(exported.path)), rgba(Buffer.from(displayed.data, 'base64')))
})

test('MCP refuses to export a model before it has a drawing', async (t) => {
  const c = await withModel(t)
  await mkdir(c.out)
  const exported = await c.call('export_png', {
    session: c.session,
    revision: c.wired.revision,
    node: c.model.id,
    directory: c.out,
  })
  assert.equal(exported.isError, true)
  assert.match(exported.content[0].text, /还没有生成图片/)
  assert.deepEqual(await readdir(c.out), [])
})

test('MCP exports the retained model drawing after disconnecting its input', async (t) => {
  const c = await withModel(t, () => alternate)
  const node = c.model.id
  const drawn = await c.draw(c.wired.revision)
  const disconnected = await c.invoke('canvas', {
    session: c.session,
    revision: drawn.revision,
    ops: [{ op: 'disconnect', to: node, port: 'input' }],
  })
  assert.equal((await c.read()).nodes.find((n) => n.id === node).input, '')
  const exported = await c.invoke('export_png', {
    session: c.session,
    revision: disconnected.revision,
    node,
    directory: c.out,
  })
  assert.equal(basename(exported.path), 'fixture.png')
  assert.deepEqual(rgba(await readFile(exported.path)), rgba(alternate))
})

async function assertRetainedExport(c, state, node) {
  const view = await ready(c, node, state)
  const displayed = await c.ui({ op: 'image', key: view.image })
  const exported = await c.invoke('export_png', {
    session: c.session,
    revision: state.revision,
    node,
    directory: c.out,
  })
  assert.equal(basename(exported.path), 'fixture.pix.png')
  assert.equal(basename(exported.report), 'fixture.pix.json')
  assert.deepEqual(rgba(await readFile(exported.path)), rgba(Buffer.from(displayed.data, 'base64')))
  const { source, provider } = await readJson(exported.report)
  assert.deepEqual({ source, provider }, { source: c.service.name, provider: c.service.name })
}

test('MCP exports a service-backed pixelize result after losing its source', async (t) => {
  for (const action of ['disconnect', 'remove']) {
    await t.test(action, async (t) => {
      const c = await withModel(t, () => alternate)
      const pixel = {
        kind: 'pixelize',
        id: 'pixel',
        input: c.source.id,
        provider: c.service.name,
        x: 650,
        y: 0,
        settings: { width: 14, height: 11 },
      }
      const wired = await c.ui(c.graph(c.wired.revision, [c.source, pixel]))
      const drawn = await c.ui(c.request(wired.revision, true, pixel.id))
      await ready(c, pixel.id, drawn)
      const op =
        action === 'disconnect'
          ? { op: 'disconnect', to: pixel.id, port: 'input' }
          : { op: 'remove', id: c.source.id }
      await c.invoke('canvas', { session: c.session, revision: drawn.revision, ops: [op] })
      const detached = await c.read()
      assert.equal(detached.nodes.find((n) => n.id === pixel.id).input, '')
      const sourcePresent = detached.nodes.some((n) => n.id === c.source.id)
      assert.equal(sourcePresent, action === 'disconnect')
      await assertRetainedExport(c, detached, pixel.id)
    })
  }
})

test('MCP exports a tidy fed by a retained model drawing after deleting the source', async (t) => {
  const c = await withModel(t, () => alternate)
  const tidy = { ...c.tidy, input: c.model.id }
  const wired = await c.ui(c.graph(c.wired.revision, [c.source, c.model, tidy]))
  const drawn = await c.draw(wired.revision)
  await ready(c, tidy.id, drawn)
  const detached = await c.ui(c.graph(drawn.revision, [c.model, tidy]))
  await assertRetainedExport(c, detached, tidy.id)
})

test('MCP tidy exports name the nearest model service even when nodes are listed in reverse', async (t) => {
  const c = await withModel(t)
  const nearest = await provider(t, c, () => alternate, 'nearest')
  await writeFile(
    join(c.root, 'config.toml'),
    stringify({
      providers: [c.service, nearest].map(({ name, endpoint }) => ({ name, type: 'a1111', endpoint })),
    }),
  )
  const second = { ...c.model, id: 'second-model', input: c.model.id, x: 974 }
  const tidy = { ...c.tidy, input: second.id, x: 1298 }
  const wired = await c.ui(c.graph(c.wired.revision, [c.source, tidy, second, c.model]))
  const modelIds = (await c.read()).nodes.filter((n) => n.kind === 'model').map((n) => n.id)
  assert.deepEqual(modelIds, [second.id, c.model.id])
  const first = await c.draw(wired.revision)
  const drawn = await c.ui({
    ...c.request(first.revision, true, second.id),
    provider: nearest.name,
    endpoint: nearest.endpoint,
  })
  await ready(c, tidy.id, drawn)
  const exported = await c.invoke('export_png', {
    session: c.session,
    revision: drawn.revision,
    node: tidy.id,
    directory: c.out,
  })
  assert.equal(basename(exported.path), 'sprite.nearest.pix.png')
  assert.equal(basename(exported.report), 'sprite.nearest.pix.json')
  assert.equal((await readJson(exported.report)).provider, nearest.name)
})

test('editor save returns a path for the image, tidy and model drawing together', async (t) => {
  const c = await withModel(t)
  const drawn = await c.draw(c.wired.revision)
  const nodes = [c.source.id, c.tidy.id, c.model.id]
  const { files } = await c.ui({ op: 'save', revision: drawn.revision, nodes })
  assert.equal(files.length, nodes.length)
  for (const id of nodes) assert.ok(files.find((f) => f.id === id)?.path, JSON.stringify(files))
})

test('MCP input appends a new picture pair and preserves the existing picture', async (t) => {
  const c = await fixture(t)
  const summary = await c.invoke('preview', {
    session: c.session,
    revision: c.initial.revision,
    input: c.extra,
  })
  const after = await c.read()
  const [newSource, newTidy] = after.nodes.slice(2)
  assert.deepEqual(after.nodes.slice(0, 2), c.initial.nodes)
  assert.deepEqual(
    after.nodes.map((n) => n.kind),
    ['image', 'tidy', 'image', 'tidy'],
  )
  assert.equal(newTidy.input, newSource.id)
  assert.equal(newTidy.y, newSource.y)
  assert.notEqual(newSource.y, c.source.y)
  assert.equal(summary.active, newTidy.id)
  assert.equal(after.views[newTidy.id].state, 'ready')
  assert.equal((await c.ui({ op: 'image', key: c.source.asset })).data, sample.toString('base64'))
  assert.equal((await c.ui({ op: 'image', key: newSource.asset })).data, alternate.toString('base64'))
})

test('canvas edits are atomic, reject stale writes and inspect real pixels at grid scale', async (t) => {
  const c = await fixture(t)
  const invoke = (args = {}) => c.invoke('canvas', { session: c.session, ...args })
  const { revision } = await invoke()
  const made = await invoke({
    revision,
    ops: [
      { op: 'detach', id: c.source.id },
      { op: 'add', node: { kind: 'tidy', id: 'fine', input: c.source.id, settings: { refine: true } } },
      { op: 'add', node: { kind: 'compare', id: 'diff', a: c.source.id, b: 'fine' } },
      { op: 'move', id: 'diff', x: 1150, y: 20 },
      { op: 'tune', id: 'fine', settings: { maxColors: 12 } },
    ],
  })
  assert.equal(made.nodes[1].input, '')
  assert.equal(made.nodes[2].settings.refine, true)
  assert.equal(made.nodes[2].output.colors <= 12, true)
  assert.equal(made.nodes[3].x, 1150)
  assert.ok(made.nodes[3].comparison.sameSize)
  await assert.rejects(invoke({ revision, ops: [{ op: 'remove', id: 'fine' }] }), /预览已变化/)
  await assert.rejects(
    invoke({
      revision: made.revision,
      ops: [
        { op: 'remove', id: 'diff' },
        { op: 'connect', from: 'fine', to: 'fine', port: 'input' },
      ],
    }),
    /连线/,
  )
  assert.deepEqual(await invoke(), made)
  const { call, invoke: launch } = await mcp(t, c.root, c.env)
  const session = await launch('show_editor', { input: c.file })
  const { nodes } = await launch('canvas', { session: session.session })
  const shot = await call('inspect_pixels', {
    session: session.session,
    node: nodes[0].id,
    x: 8,
    y: 10,
    span: 10,
    zoom: 8,
  })
  const { rgba } = JSON.parse(shot.content[0].text)
  const preview = PNG.sync.read(Buffer.from(shot.content[1].data, 'base64'))
  assert.equal(preview.width, 80)
  const i = 4 * (10 * 28 + 8)
  assert.deepEqual(rgba, [...PNG.sync.read(sample).data.subarray(i, i + 4)])
})

test('library reopens drawings offline in a fresh process and isolates named copies', async (t) => {
  const c = await withModel(t)
  const drawn = await c.draw(c.wired.revision)
  const work = (action, revision, opts = {}) =>
    c.invoke('flows', { session: c.session, action, revision, ...opts })
  const { flow } = await work('save', drawn.revision, { title: 'First' })
  const copy = await work('copy', drawn.revision, { id: flow.id, title: 'Copy' })
  const { revision } = await work('new', drawn.revision, { title: 'Empty' })
  assert.equal((await c.read()).nodes.length, 0)
  await work('home', revision)
  const { invoke } = await mcp(t, c.root, c.env)
  const start = await invoke('show_editor')
  const { session } = start
  const list = await invoke('flows', { session, action: 'list' })
  assert.equal(list.flows.length, 3)
  assert.equal(list.flows[0].cover, undefined)
  const open = async (id, revision) => invoke('flows', { session, action: 'open', id, revision })
  const loaded = await open(copy.flow.id, start.revision)
  const first = await invoke('canvas', {
    session,
    revision: loaded.revision,
    ops: [{ op: 'remove', id: 'model' }],
  })
  assert.equal(first.nodes.length, 2)
  await open(flow.id, first.revision)
  const original = await invoke('canvas', { session })
  assert.equal(original.nodes.at(-1).state, 'ready')
  assert.equal(c.service.hits(), 1)
  assert.equal((await readdir(join(c.root, 'flows', 'assets'))).length, 2)
})

test('MCP tool names and input schemas keep existing fields and add workflows', async (t) => {
  const { root, env } = await files()
  const { client } = await mcp(t, root, env)
  const { tools } = await client.listTools()
  // Wire fields from the v0.2.0 tools/list response. Descriptions are allowed to change.
  const string = { type: 'string' },
    integer = { type: 'integer' },
    object = { type: 'object' }
  const basic = {
    session: string,
    revision: integer,
    input: string,
    preset: string,
    settings: object,
    edits: { type: 'array', items: object },
  }
  const editor = { ...basic, reference: string }
  const save = { session: string, revision: integer, directory: string }
  const schema = (properties, required = []) => ({
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  })
  const actual = Object.fromEntries(
    tools.map(({ name, inputSchema }) => [
      name,
      {
        ...inputSchema,
        properties: Object.fromEntries(
          Object.entries(inputSchema.properties).map(([key, { description, ...field }]) => [key, field]),
        ),
      },
    ]),
  )
  assert.deepEqual(actual, {
    show_editor: schema(editor),
    open_workbench: schema(editor),
    analyze: schema({ session: string, input: string, preset: string, settings: object }),
    preview: schema({ ...basic, includeImage: { type: 'boolean' } }),
    inspect_pixels: schema(
      { session: string, node: string, x: integer, y: integer, zoom: integer, span: integer },
      ['session', 'node', 'x', 'y'],
    ),
    nodes: schema({ action: string, id: string }, ['action']),
    canvas: schema({ session: string, revision: integer, ops: { type: 'array', items: object } }, [
      'session',
    ]),
    flows: schema({ session: string, revision: integer, action: string, id: string, title: string }, [
      'session',
      'action',
    ]),
    save_preset: schema({ ...save, name: string }, ['session', 'revision', 'directory']),
    export_png: schema({ ...save, node: string }, ['session', 'revision', 'directory']),
    batch: schema({ input: string, directory: string, preset: string, settings: object }, [
      'input',
      'directory',
    ]),
    editor_ui: schema({ session: string, request: object }, ['session', 'request']),
  })
})

test('CLI export keeps the 0.2.0 flags and PNG/report filenames', async () => {
  const c = await files()
  const args = [
    'export',
    c.file,
    '--json',
    '--out',
    c.out,
    '--reference',
    c.extra,
    '--preset',
    'auto',
    '--size',
    '14x11',
    '--colors',
    '8',
    '--tones',
    '2',
    '--grid',
    'original',
    '--alpha',
    '120',
    '--background',
    'edge',
    '--outline',
    'outer',
    '--noise',
    'review',
    '--island',
    '8',
    '--no-trim',
  ]
  const report = JSON.parse(await cli(c.root, c.env, ...args))
  assert.deepEqual((await readdir(c.out)).sort(), ['sprite.pix.json', 'sprite.pix.png'])
  const saved = await readJson(report.files.report)
  const { grid, width, height, maxColors, tones, alpha, background, outline, noise, island, trimDouble } =
    saved.preset
  assert.deepEqual(
    { grid, width, height, maxColors, tones, alpha, background, outline, noise, island, trimDouble },
    {
      grid: 'size',
      width: 14,
      height: 11,
      maxColors: 8,
      tones: 2,
      alpha: 120,
      background: 'edge',
      outline: 'outer',
      noise: 'review',
      island: 8,
      trimDouble: false,
    },
  )
  assert.equal(saved.comparison.name, 'other.png')
  assert.equal(saved.outputName, basename(report.files.path))
})

test('CLI analyze still returns a read-only JSON report', async () => {
  const c = await files()
  const report = JSON.parse(await cli(c.root, c.env, 'analyze', c.file, '--json'))
  assert.equal(report.file, 'sprite.png')
  assert.equal(report.output.width, 28)
  assert.equal(report.files, undefined)
  assert.ok(!(await readdir(c.root)).includes('out'))
})

test('CLI serve still returns a usable loopback URL as JSON', async (t) => {
  const c = await files()
  const args = [
    'serve',
    c.file,
    '--reference',
    c.extra,
    '--port',
    '0',
    '--json',
    '--session-file',
    'live.local.json',
  ]
  const child = spawn(process.execPath, [join(dist, 'cli.mjs'), ...args], {
    cwd: c.root,
    env: c.env,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const stopped = once(child, 'exit')
    child.kill()
    await stopped
  })
  const lines = createInterface({ input: child.stdout })
  t.after(() => lines.close())
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(5000) })
  const { url, session } = JSON.parse(line)
  assert.match(url, /^http:\/\/127\.0\.0\.1:/)
  assert.ok(session)
  assert.match(await (await fetch(url, { signal: AbortSignal.timeout(5000) })).text(), /<title>Pix Opt/)
  const canvas = async (...rest) =>
    JSON.parse(await cli(c.root, c.env, 'canvas', '--session-file', 'live.local.json', ...rest))
  const { revision } = await canvas()
  await writeFile(
    join(c.root, 'ops.json'),
    JSON.stringify([{ op: 'add', node: { kind: 'image', id: 'pic', path: c.extra } }]),
  )
  const changed = await canvas('--ops', 'ops.json', '--revision', String(revision))
  assert.equal(changed.nodes.at(-1).name, 'other.png')
  assert.equal(changed.nodes.at(-1).id, 'pic')
})

async function runComparison(c, model, ...options) {
  const args = [
    'compare',
    c.file,
    '--out',
    c.out,
    '--provider',
    model.name,
    '--prompt',
    'Keep the silhouette',
    '--allow-upload',
    '--json',
    ...options,
  ]
  return JSON.parse(await cli(c.root, c.env, ...args))
}

test('CLI compare retains both output pairs and candidate comparison metrics from 0.2.0', async (t) => {
  const c = await files()
  const model = await provider(t, c, () => alternate)
  const result = await runComparison(c, model, '--reference', c.extra)
  assert.deepEqual((await readdir(c.out)).sort(), [
    'sprite.fixture.pix.json',
    'sprite.fixture.pix.png',
    'sprite.pix.json',
    'sprite.pix.png',
  ])
  const local = await readJson(result.local.report)
  const candidate = await readJson(result.candidate.report)
  assert.equal(local.provider, undefined)
  assert.equal(candidate.provider, model.name)
  assert.equal(local.outputName, basename(result.local.path))
  assert.equal(candidate.outputName, basename(result.candidate.path))
  assert.notEqual(local.outputHash, candidate.outputHash)
  assert.deepEqual(candidate.comparison, {
    name: 'other.png',
    sameSize: true,
    mask: 0,
    colors: 432,
    overlap: 432,
  })
})

test('CLI compare without --reference keeps the 0.2.0 comparison against the local result', async (t) => {
  const c = await files()
  const model = await provider(t, c, () => alternate)
  const result = await runComparison(c, model)
  const candidate = await readJson(result.candidate.report)
  assert.deepEqual(candidate.comparison, {
    name: '本地整理',
    sameSize: true,
    mask: 0,
    colors: 352,
    overlap: 432,
  })
})

test('changing a comparison reference refreshes its metrics and preserves the model drawing', async (t) => {
  const c = await withModel(t)
  await c.draw(c.wired.revision)
  const before = await c.read()
  const compare = { kind: 'compare', id: 'compare', a: c.source.id, b: c.model.id, x: 974, y: 0, w: 240 }
  const wired = await c.ui(c.graph(before.revision, [...before.nodes, compare]))
  assert.ok(wired.views[compare.id].comparison.colors > 0)
  const file = { name: 'new-reference.png', data: sprite(1).toString('base64') }
  const { id: asset } = await c.ui({ op: 'asset', file })
  const ref = { kind: 'image', id: 'reference', asset, x: 650, y: 450, w: 240 }
  const result = await c.ui(c.graph(wired.revision, [...before.nodes, ref, { ...compare, a: ref.id }]))
  assert.deepEqual(result.views[c.model.id], before.views[c.model.id])
  assert.equal(result.views[compare.id].comparison.name, file.name)
  assert.equal(result.views[compare.id].comparison.colors, 0)
})

test('canvas exports the chosen tidy for a selected model variant in a comparison', async (t) => {
  const c = await withModel(t)
  const first = await c.draw(c.wired.revision)
  await c.draw(first.revision)
  const before = await c.read()
  const model = before.views[c.model.id]
  assert.equal(new Set(model.drawn).size, 2)
  const candidate = {
    ...c.tidy,
    id: 'candidate',
    input: c.model.id,
    x: 974,
    settings: { ...c.tidy.settings, grid: 'size', width: 14, height: 11 },
  }
  const compare = { kind: 'compare', id: 'compare', a: c.tidy.id, b: candidate.id, x: 1298, y: 0, w: 240 }
  const nodes = [...update(before.nodes, c.model.id, { pick: model.drawn[0] }), candidate, compare]
  const selected = await c.ui(c.graph(before.revision, nodes, candidate.id))
  assert.equal(selected.views[c.model.id].image, model.drawn[0])
  const displayed = await ready(c, candidate.id, selected)
  const result = await c.ui({ op: 'save', revision: selected.revision, nodes: [candidate.id] })
  assert.equal(result.files.length, 1)
  const [{ path, report }] = result.files
  const { data } = await c.ui({ op: 'image', key: displayed.image })
  assert.deepEqual(await readFile(path), Buffer.from(data, 'base64'))
  assert.equal((await readJson(report)).output.width, 14)
})

test('node packages expand through MCP, refuse missing providers, and survive template removal', async (t) => {
  const c = await fixture(t)
  const available = await c.invoke('nodes', { action: 'list' })
  assert.deepEqual(available.errors, [])
  assert.equal(available.entries.find((e) => e.id === 'tidal-eyes').node.params.size, '1K')
  const add = (template, id, extra = {}) => ({
    op: 'addTemplate',
    template,
    id,
    input: c.source.id,
    ...extra,
  })
  const apply = (revision, ...ops) => c.invoke('canvas', { session: c.session, revision, ops })
  const bad = await c.raw({
    op: 'canvas',
    revision: c.initial.revision,
    ops: [add('tidal-local', 'temp'), add('tidal-eyes', 'absent')],
  })
  assert.ok(bad.isError)
  assert.match(bad.content[0].text, /模型服务/)
  assert.equal((await c.read()).nodes.length, 2)
  const initial = await apply(c.initial.revision, add('tidal-eyes', 'local', { provider: '' }))
  const local = initial.nodes.at(-1)
  assert.equal(local.kind, 'pixelize')
  assert.equal(local.state, 'ready')
  assert.equal(local.width, 307)
  assert.equal(local.height, 500)
  assert.equal(local.settings.palette.length, 16)
  assert.deepEqual(initial.templates, [{ template: 'tidal-eyes', version: '1.0.0', id: 'local' }])
  const saved = await c.ui({
    op: 'saveTemplate',
    revision: initial.revision,
    id: 'coral',
    node: 'local',
    name: '珊瑚',
  })
  assert.deepEqual((await readdir(saved.path)).sort(), ['node.json', 'palette.hex'])
  const template = await readJson(join(saved.path, 'node.json'))
  assert.equal(template.name, '珊瑚')
  assert.equal(template.defaults.grid, 'size')
  assert.ok(!('input' in template) && !('edits' in template))
  const replay = await apply(initial.revision, add('coral', 'replay'))
  assert.deepEqual(replay.nodes.at(-1).output, local.output)
  const action = (action, revision, id) => c.invoke('flows', { session: c.session, action, revision, id })
  const { flow } = await action('save', replay.revision)
  await rm(join(c.root, 'nodes', 'coral'), { recursive: true })
  const empty = await action('new', replay.revision)
  await action('open', empty.revision, flow.id)
  const back = await c.invoke('canvas', { session: c.session })
  assert.deepEqual(back.nodes.at(-1).output, local.output)
})

test('save a service template without endpoint, previous results or key and resolve a matching local profile', async (t) => {
  const c = await withModel(t, () => alternate)
  const { revision } = await c.draw(c.wired.revision)
  const saved = await c.ui({ op: 'saveTemplate', revision, node: c.model.id, id: 'retouch', name: '修整' })
  const manifest = await readJson(join(saved.path, 'node.json'))
  assert.equal(manifest.protocol, 'a1111')
  assert.ok(!JSON.stringify(manifest).includes(c.service.endpoint))
  const graph = await c.invoke('canvas', {
    session: c.session,
    revision,
    ops: [{ op: 'addTemplate', template: 'retouch', id: 'clone', input: c.source.id }],
  })
  const n = graph.nodes.at(-1)
  assert.equal(n.provider, c.service.name)
  assert.equal(n.state, 'idle')
  assert.equal(n.pick, '')
  assert.equal(c.service.hits(), 1)
})

test('configured API model hints never become unsupported request overrides', async (t) => {
  const c = await fixture(t)
  const service = await provider(t, c, () => alternate)
  await writeFile(
    join(c.root, 'config.toml'),
    stringify({
      providers: [
        {
          type: 'a1111',
          endpoint: service.endpoint,
          name: service.name,
          model: 'studio',
          api_key: 'private-test-key',
        },
      ],
    }),
  )
  const node = { kind: 'model', provider: service.name, input: c.source.id, id: 'model', x: 300, y: 400 }
  const before = await c.ui(c.graph(c.initial.revision, [...c.initial.nodes, node]))
  const saved = await c.ui({
    op: 'saveTemplate',
    node: node.id,
    id: 'studio',
    name: '测试模板',
    revision: before.revision,
  })
  const manifest = await readJson(join(saved.path, 'node.json'))
  assert.equal(manifest.params.model, 'studio')
  assert.ok(!JSON.stringify(manifest).includes('private-test-key'))
  const made = await c.invoke('canvas', {
    session: c.session,
    revision: before.revision,
    ops: [{ op: 'addTemplate', template: 'studio', id: 'draft', input: c.source.id }],
  })
  assert.equal(made.nodes.at(-1).params?.model, undefined)
  assert.equal(service.hits(), 0)
  await c.ui({
    op: 'draw',
    node: 'draft',
    provider: service.name,
    endpoint: service.endpoint,
    revision: made.revision,
    prompt: 'test',
    consent: true,
  })
  assert.equal(service.hits(), 1)
})

test('node discovery isolates malformed packages and never executes Python while listing', async (t) => {
  const c = await fixture(t)
  const { mkdir } = await import('node:fs/promises')
  const dir = join(c.root, 'outside')
  await mkdir(dir)
  const script = {
    schema: 1,
    version: '1.0.0',
    id: 'mini',
    name: '校验',
    base: 'python',
    inputs: ['原图'],
    result: 'spots',
    fields: [{ key: 'row', label: '行', type: 'number', min: 0, max: 10, default: 4 }],
  }
  await writeFile(join(dir, 'node.json'), JSON.stringify(script))
  await writeFile(join(dir, 'run.py'), 'raise RuntimeError("not allowed")')
  const cmd = (...args) => cli(c.root, c.env, 'nodes', ...args, '--json')
  assert.equal(JSON.parse(await cmd('check', dir)).id, 'mini')
  await cmd('install', dir)
  await assert.rejects(cmd('install', dir), /ID 已存在/)
  const bad = join(c.root, 'nodes', 'bad')
  await mkdir(bad)
  await writeFile(
    join(bad, 'node.json'),
    JSON.stringify({ ...script, id: 'bad', base: 'model', prompt: '../secret' }),
  )
  const data = await c.ui({ op: 'library' })
  assert.equal(data.errors.length, 1)
  const entry = data.entries.find((e) => e.id === 'mini')
  assert.ok(entry)
  const input = {
    op: 'runAlgorithm',
    id: entry.id,
    digest: entry.digest,
    revision: c.initial.revision,
    inputs: [c.source.id],
  }
  const denied = await c.raw(input)
  assert.ok(denied.isError)
  assert.match(denied.content[0].text, /确认运行/)
  await writeFile(join(c.root, 'nodes', 'mini', 'run.py'), 'raise RuntimeError("changed")')
  assert.match((await c.raw({ ...input, consent: true })).content[0].text, /脚本已变更/)
  await writeFile(
    join(c.root, 'nodes', 'mini', 'run.py'),
    [
      'import sys, json',
      'job = json.load(sys.stdin)',
      'print(json.dumps({"spots":[{"x":2,"y":job["params"]["row"]}]}))',
    ].join('\n'),
  )
  const refreshed = (await c.ui({ op: 'library' })).entries.find((e) => e.id === 'mini')
  const run = { ...input, consent: true, digest: refreshed.digest }
  assert.deepEqual((await c.ui(run)).spots, [{ x: 2, y: 4 }])
  assert.deepEqual((await c.ui({ ...run, params: { row: 5 } })).spots, [{ x: 2, y: 5 }])
  assert.equal((await c.raw({ ...run, params: { row: 11 } })).isError, true)
})

test('algorithm nodes preserve RGBA outside the mask, lock boundaries and locate an off-hue cell', async (t) => {
  const c = await fixture(t)
  const base = image(12, 12, (x, y) => (x === 6 && y === 6 ? [230, 15, 2] : [98, 100, 110]))
  const candidate = image(12, 12, (x, y) => (x === 5 && y === 5 ? null : [20, 210, 190]))
  const mask = image(12, 12, (x, y) => (x <= 6 && y <= 6 ? [255, 200, 0] : null))
  const src = join(c.root, 'a.png'),
    ref = join(c.root, 'b.png'),
    sel = join(c.root, 'mask.png')
  await Promise.all([writeFile(src, base), writeFile(ref, candidate), writeFile(sel, mask)])
  const cmd = (...args) => cli(c.root, c.env, 'nodes', 'run', '--input', src, ...args, '--json')
  await assert.rejects(cmd('--id', 'cross-hue'), /确认运行/)
  const inspect = JSON.parse(await cmd('--id', 'cross-hue', '--allow-script'))
  assert.deepEqual(
    inspect.spots.map((s) => [s.x, s.y, s.size]),
    [[6, 6, 1]],
  )
  const run = (path) => cmd('--id', 'adopt-region', '--reference', path, '--mask', sel, '--allow-script')
  await assert.rejects(run(c.extra), /尺寸不同/)
  const { path } = JSON.parse(await run(ref))
  const out = PNG.sync.read(await readFile(path)).data
  const a = PNG.sync.read(base).data,
    b = PNG.sync.read(candidate).data
  for (let i = 0; i < 144; i++) {
    const x = i % 12,
      y = Math.floor(i / 12)
    const expected = x > 0 && y > 0 && x <= 6 && y <= 6 && b[4 * i + 3] ? b : a
    assert.deepEqual(out.subarray(4 * i, 4 * i + 4), expected.subarray(4 * i, 4 * i + 4))
  }
})

// The project does not ship a browser. Set these to an installed Playwright module and Chromium.
const browserOptions = {
  timeout: 20_000,
  skip: !process.env.PIX_OPT_PLAYWRIGHT && 'requires PIX_OPT_PLAYWRIGHT and a Chromium executable',
}

test('native MCP panel processes the sample after the launch directory is replaced', browserOptions, async (t) => {
  const { chromium } = await import(process.env.PIX_OPT_PLAYWRIGHT)
  const { root, env } = await files()
  const cwd = await mkdtemp(join(root, 'launch-'))
  const { client, call } = await mcp(t, cwd, env)
  const opened = await call('show_editor')
  const resource = await client.readResource({ uri: 'ui://pix-opt/editor.html' })
  const browser = await chromium.launch({ executablePath: process.env.PIX_OPT_CHROMIUM })
  t.after(() => browser.close())
  const host = await browser.newPage()
  host.setDefaultTimeout(8000)
  await host.exposeFunction('callTool', (p) => call(p.name, p.arguments))
  // Host the actual MCP App in an iframe, without the loopback web server.
  await host.evaluate(({ html, opened }) => {
    const frame = document.createElement('iframe')
    frame.width = '1200'
    frame.height = '800'
    const send = (msg) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...msg }, '*')
    window.addEventListener('message', async ({ source, data: { method, id, params } }) => {
      if (source !== frame.contentWindow) return
      if (method === 'ui/initialize')
        send({
          id,
          result: {
            protocolVersion: params.protocolVersion,
            hostInfo: { name: 'test', version: '1' },
            hostCapabilities: { serverTools: {} },
            hostContext: {},
          },
        })
      else if (method === 'ui/notifications/initialized')
        send({ method: 'ui/notifications/tool-result', params: opened })
      else if (method === 'tools/call') send({ id, result: await window.callTool(params) })
      else if (id != null) send({ id, result: {} })
    })
    frame.srcdoc = html
    document.body.append(frame)
  }, { html: resource.contents[0].text, opened })
  const panel = host.frameLocator('iframe')
  const example = panel.getByRole('button', { name: '试用示例' })
  await example.waitFor()
  // POSIX lets a cache refresh unlink a live process's cwd and recreate the same path.
  if (process.platform !== 'win32') {
    await rmdir(cwd)
    await mkdir(cwd)
  }
  await example.click()
  await panel.locator('.node.image img').waitFor()
  const tidy = panel.locator('.node.tidy')
  await tidy.locator('img, [role=alert]').first().waitFor()
  assert.equal(await tidy.locator('[role=alert]').count(), 0, await tidy.innerText())
  assert.match(await panel.locator('.node.image footer').innerText(), /512 × 512/)
  assert.match(await tidy.locator('footer').innerText(), /32 × 32.*9 色/)
})

async function openPage(t, c) {
  const { chromium } = await import(process.env.PIX_OPT_PLAYWRIGHT)
  const { url } = await c.invoke('open_workbench', { session: c.session })
  const browser = await chromium.launch({ executablePath: process.env.PIX_OPT_CHROMIUM, timeout: 5000 })
  t.after(() => browser.close())
  // Keep the context open while Chromium runs the tab's beforeunload handler.
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(url)
  await page.locator('.node.tidy img').first().waitFor()
  return page
}

test('the model card toolbar exports one PNG once the drawing is ready', browserOptions, async (t) => {
  const c = await withModel(t)
  const page = await openPage(t, c)
  const card = page.locator('article.model')
  const button = page.locator('.toolbar').getByRole('button', { name: '导出', exact: true })
  await card.locator('header').click()
  assert.ok(await button.isDisabled())

  await c.draw(c.wired.revision)
  await card.locator('img').waitFor()
  assert.ok(await button.isEnabled())
  await button.click()
  await page
    .locator('.toast')
    .getByText(/^已导出 /)
    .waitFor()
  assert.deepEqual(await readdir(c.out), ['sprite.fixture.png'])
  assert.equal(PNG.sync.read(await readFile(join(c.out, 'sprite.fixture.png'))).width, 28)
})

test(
  'the top export counts a model only when it has no ready tidy or pixelize child',
  browserOptions,
  async (t) => {
    const c = await withModel(t)
    const drawn = await c.draw(c.wired.revision)
    const page = await openPage(t, c)
    const top = (name) => page.locator('.top-right').getByRole('button', { name, exact: true })
    await page.keyboard.press('Escape')
    await top('导出全部 2 张').waitFor()

    const tidy = await c.ui(c.graph(drawn.revision, [c.source, { ...c.tidy, input: c.model.id }, c.model]))
    await ready(c, c.tidy.id, tidy)
    await top('导出全部 1 张').waitFor()
    await page.locator('article.model header').click()
    await top('导出选中').waitFor()
    await page.keyboard.press('Escape')
    await top('导出全部 1 张').waitFor()

    const pixelize = { kind: 'pixelize', id: 'pixel', input: c.model.id, x: 974, y: 0, w: 240 }
    const wired = await c.ui(c.graph(tidy.revision, [c.source, c.tidy, c.model, pixelize]))
    await ready(c, pixelize.id, wired)
    await page.locator('article.pixelize img').waitFor()
    await top('导出全部 2 张').waitFor()
  },
)

test('both export controls count the same three selected card types', browserOptions, async (t) => {
  const c = await withModel(t)
  await c.draw(c.wired.revision)
  const page = await openPage(t, c)
  await page.locator('article.model img').waitFor()
  await page.keyboard.press('Control+a')
  await page.locator('article.node.selected').nth(2).waitFor()
  await page.locator('.toolbar').getByRole('button', { name: '导出 3 张', exact: true }).waitFor()
  await page.locator('.top-right').getByRole('button', { name: '导出选中 3 张', exact: true }).waitFor()
})

test(
  'my nodes UI saves, filters, selects local fallback and inspects coordinates',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const page = await openPage(t, c)
    const mine = () => page.locator('.dock').getByRole('button', { name: '我的节点' }).click()
    const modal = page.locator('dialog.node-library')
    await page.locator('article.tidy header').click({ button: 'right' })
    await page.getByText('存为我的节点', { exact: true }).click()
    await modal.getByLabel('节点名称').fill('角色整理')
    await modal.getByLabel('目录 ID').fill('character')
    await modal.getByText('保存节点').click()
    await modal.waitFor({ state: 'detached' })
    await page.locator('article.image header').click()
    await mine()
    await modal.getByLabel('搜索节点').fill('角色整理')
    await modal.getByRole('button', { name: '角色整理' }).click()
    await page.locator('article.tidy').nth(1).waitFor()
    await page.getByLabel('看全部', { exact: true }).click()
    await page.locator('article.image header').click()
    await mine()
    await modal.getByLabel('青鳞精修').click()
    await modal.getByText('改用本地').click()
    await page.locator('article.pixelize img').waitFor()
    await page.getByLabel('看全部', { exact: true }).click()
    await page.locator('article.image header').click()
    await mine()
    await modal.getByLabel('异色检查').click()
    assert.ok(await modal.getByText('开始检查').isDisabled())
    await modal.getByRole('checkbox').check()
    await modal.getByText('开始检查').click()
    await modal.locator('.alg-issues').waitFor()
  },
)

test(
  'brush a candidate into an independent image and reopen it without a script call',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const page = await openPage(t, c)
    await page.locator('article.image header').click()
    await page.locator('.dock').getByRole('button', { name: '我的节点' }).click()
    const modal = page.locator('dialog.node-library')
    await modal.getByRole('button', { name: '局部采纳' }).click()
    await modal.locator('select').nth(1).selectOption(c.tidy.id)
    const canvas = modal.locator('canvas')
    const run = modal.getByRole('button', { name: '生成独立图片', exact: true })
    const noRegion = modal.getByText('先在图上涂出区域', { exact: true })
    await noRegion.waitFor()
    assert.ok(await run.isDisabled())
    await canvas.click()
    await modal.getByText('先打开左边的开关', { exact: true }).waitFor()
    assert.ok(await run.isDisabled())
    await modal.getByRole('button', { name: '清空选区' }).click()
    await noRegion.waitFor()
    await modal.getByLabel('允许运行', { exact: false }).check()
    const disabledWithoutRegion = await run.isDisabled()
    await canvas.click()
    assert.ok(await run.isEnabled())
    await modal.getByRole('button', { name: '擦除选区', exact: true }).click()
    await canvas.click()
    await noRegion.waitFor()
    assert.ok(await run.isDisabled())
    await modal.getByRole('button', { name: '涂选', exact: true }).click()
    await canvas.click()
    await run.click()
    await page.locator('article.image img').nth(1).or(modal.locator('[role=alert]')).first().waitFor()
    assert.equal(
      await modal
        .locator('[role=alert]')
        .allTextContents()
        .then((a) => a.join('')),
      '',
    )
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(450)
    const state = await c.read()
    const result = state.nodes.at(-1)
    assert.equal(result.kind, 'image')
    assert.equal(state.views[result.id].name, '局部采纳.png')
    const exported = await c.invoke('export_png', {
      session: c.session,
      node: result.id,
      directory: c.out,
      revision: state.revision,
    })
    assert.deepEqual(
      await readFile(exported.path),
      Buffer.from((await c.ui({ op: 'image', key: result.asset })).data, 'base64'),
    )
    const empty = await c.invoke('flows', { action: 'new', session: c.session, revision: state.revision })
    await c.invoke('flows', {
      action: 'open',
      session: c.session,
      revision: empty.revision,
      id: state.flow.id,
    })
    assert.equal((await c.read()).views[result.id].image, result.asset)
    assert.ok(disabledWithoutRegion, 'the run button must require a painted region even with consent')
  },
)

test(
  'only pending color changes open in the editor and a pointer move keeps their location',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const bytes = image(36, 28, (x, y) => {
      if (x >= 5 && x <= 8 && y >= 4 && y < 7) return [96, 97, 107]
      if (x === 24 && y === 12) return [0, 41, 232]
      return [255, 182, 51]
    })
    const file = { name: 'inlay.png', data: bytes.toString('base64') }
    const { id: asset } = await c.ui({ op: 'asset', file })
    const settings = { ...c.tidy.settings, noise: 'review', palette: [], grid: 'original', outline: 'keep' }
    await c.ui(
      c.graph(
        c.initial.revision,
        [
          { ...c.source, asset },
          { ...c.tidy, settings },
        ],
        c.tidy.id,
      ),
    )
    const page = await openPage(t, c)
    const badge = page.getByRole('button', { name: '1 处建议', exact: true })
    await badge.click()
    const modal = page.getByRole('dialog', { name: '修像素' })
    await modal.getByText(/建议 1\/1.*24, 12.*#FFB633/).waitFor()
    const target = modal.locator('.suggestion')
    await target.waitFor()
    const before = await target.boundingBox()
    await page.mouse.move(210, 260)
    assert.deepEqual(await target.boundingBox(), before)
    await modal.getByRole('button', { name: '返回画布' }).click()
    await page.getByText('清理', { exact: true }).click()
    await page.getByText('已清理异色').waitFor()
    assert.equal(await badge.count(), 0)
  },
)

test('a dock press between clicks breaks the double tap on an image card', browserOptions, async (t) => {
  const c = await fixture(t)
  const page = await openPage(t, c)
  const image = page.locator('article.image img')
  const importButton = page
    .getByRole('navigation', { name: '添加节点' })
    .getByRole('button', { name: '图片', exact: true })
  const details = page.getByRole('dialog', { name: '图片详情' })
  await image.hover()
  const card = await image.boundingBox()
  const button = await importButton.boundingBox()
  const click = ({ x, y, width, height }) => page.mouse.click(x + width / 2, y + height / 2)

  // Intercept the file picker so the button press does not move the camera or leave the page.
  const chooser = page.waitForEvent('filechooser')
  await click(card)
  await click(button)
  await click(card)
  await chooser
  assert.equal(await details.count(), 0)

  await page.waitForTimeout(400)
  await image.dblclick()
  await details.waitFor()
})

test(
  'renaming a flow on the canvas updates its title on the canvas and at home',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const page = await openPage(t, c)
    const title = page.getByRole('button', { name: '修改流程名称', exact: true })
    const name = '重新命名的机甲'
    await title.click()
    const dialog = page.getByRole('dialog', { name: '修改流程名称' })
    await dialog.getByRole('textbox', { name: '流程名称' }).fill(name)
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await title.getByText(name, { exact: true }).waitFor()
    await page.getByRole('button', { name: '我的流程', exact: true }).click()
    await page.locator('.flow-open').getByText(name, { exact: true }).waitFor()
  },
)

test(
  'the selected tidy card and its toolbar stay beside the panel after resize',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const page = await openPage(t, c)
    const card = page.locator('article.tidy')
    await card.locator('header').click()
    await page.locator('article.tidy.selected').waitFor()
    const panel = page.getByRole('complementary', { name: '像素整理' })
    await panel.waitFor()
    await page.setViewportSize({ width: 660, height: 900 })
    await page.waitForTimeout(340)

    const selected = await page.locator('article.tidy.selected').boundingBox()
    const parameters = await panel.boundingBox()
    const tools = page.locator('.toolbar')
    assert.ok(await tools.isVisible())
    const toolbar = await tools.boundingBox()
    assert.ok(
      selected.x >= 0 &&
        selected.y >= 0 &&
        selected.y + selected.height <= 900 &&
        selected.x + selected.width <= parameters.x,
      JSON.stringify({ selected, parameters }),
    )
    const center = toolbar.x + toolbar.width / 2
    assert.ok(
      center >= selected.x && center <= selected.x + selected.width,
      JSON.stringify({ selected, toolbar }),
    )
  },
)

test(
  'canvas bars and the parameter panel fit without overlaps at responsive widths',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const page = await openPage(t, c)
    await page.locator('article.tidy header').click()
    const controls = ['.brand', '.top-right', '.dock', '.view-tools', '.panel']
    for (const width of [1280, 1189, 1000, 900, 660, 520, 375, 320]) {
      await page.setViewportSize({ width, height: 900 })
      const boxes = await Promise.all(controls.map((selector) => page.locator(selector).boundingBox()))
      for (const [i, box] of boxes.entries()) {
        const label = `${width}px ${controls[i]}`
        assert.ok(box, `${label} should be present`)
        assert.ok(box.x >= 0 && box.x + box.width <= width, `${label} overflows: ${JSON.stringify(box)}`)
        for (const [j, other] of boxes.slice(0, i).entries()) {
          assert.ok(
            box.x + box.width <= other.x ||
              other.x + other.width <= box.x ||
              box.y + box.height <= other.y ||
              other.y + other.height <= box.y,
            `${label} overlaps ${controls[j]}: ${JSON.stringify({ box, other })}`,
          )
        }
      }
    }
  },
)

test('home saves, names, archives and restores independent canvases', browserOptions, async (t) => {
  const c = await fixture(t)
  const page = await openPage(t, c)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('我的流程').click()
  await button('重命名 sprite').click()
  assert.equal(await page.locator('.flow-map rect').count(), 2)
  await page.getByLabel('流程名称').fill('我的机甲')
  await button('确定').click()
  await button('复制 我的机甲').click()
  await button('确定').click()
  await button('归档 我的机甲').click()
  await page.locator('.flow-cards article').nth(1).waitFor({ state: 'hidden' })
  await button('已归档').click()
  await button('恢复 我的机甲').click()
  await page.getByText('还没有归档的流程').waitFor()
  await button('最近编辑').click()
  await page.getByLabel('搜索流程').fill('副本')
  assert.equal(await page.locator('.flow-open').count(), 1)
  await button('新建流程').click()
  await page.getByLabel('流程名称').fill('另一个')
  await button('创建').click()
  await button('我的流程').waitFor()
  assert.equal(await page.locator('article.node').count(), 0)
  assert.ok(await button('撤销').isDisabled())
  await button('我的流程').click()
  await page.locator('.flow-open').filter({ hasText: '我的机甲 的副本' }).click()
  await page.locator('.node.tidy img').waitFor()
  assert.equal(await page.locator('article.node').count(), 2)
  assert.ok(await button('撤销').isDisabled())
  await page.keyboard.press('Control+s')
})

test(
  'browser replays a pending edit over a conflicting MCP edit to another setting',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const page = await openPage(t, c)
    const { revision } = c.initial
    const graphReply = (matches) =>
      page.waitForResponse(
        (response) => {
          const request = response.request()
          if (!new URL(request.url()).pathname.endsWith('/rpc') || request.method() !== 'POST') return false
          const body = request.postDataJSON()
          return body.op === 'graph' && matches(body)
        },
        { timeout: 5000 },
      )
    let agent
    await page.route('**/rpc', async (route) => {
      const body = route.request().postDataJSON()
      if (!agent && body.op === 'graph') {
        agent = c.invoke('preview', { session: c.session, revision, settings: { tones: 1 } })
        await agent
      }
      await route.continue()
    })
    const [conflict, replay] = await Promise.all([
      graphReply((body) => body.revision === revision),
      graphReply((body) => body.revision > revision),
      page.getByLabel('黑色描边').selectOption('outer'),
    ])
    assert.equal((await conflict.json()).conflict, true)
    assert.equal(replay.ok(), true)
    assert.equal((await replay.json()).conflict, undefined)
    const saved = (await c.read()).nodes.find((n) => n.id === c.tidy.id).settings
    assert.deepEqual([saved.tones, saved.outline], [1, 'outer'])
  },
)

test(
  'same-source comparison identifies both branches across swap and preset changes',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const copy = { ...c.tidy, id: 'copy', y: c.tidy.y + 330 }
    const pair = { kind: 'compare', id: 'pair', a: c.tidy.id, b: copy.id, x: copy.x + 324, y: copy.y, w: 240 }
    await c.ui(c.graph(c.initial.revision, [...c.initial.nodes, copy, pair], copy.id))
    const page = await openPage(t, c)
    const card = page.locator('.node.compare')
    const labels = card.locator('.split em')
    await card.getByRole('slider').waitFor()
    assert.deepEqual(await labels.allTextContents(), ['#1 机甲 · sprite.png', '#2 机甲 · sprite.png'])
    await card.locator('header').click()
    await page.getByRole('button', { name: '交换左右' }).click()
    assert.deepEqual(await labels.allTextContents(), ['#2 机甲 · sprite.png', '#1 机甲 · sprite.png'])
    await page
      .getByRole('article', { name: /#2 机甲/ })
      .locator('header')
      .click()
    await page
      .getByRole('group', { name: '风格预设' })
      .getByRole('button', { name: /冷灰内线/ })
      .click()
    await card.getByText('冷灰内线 · sprite.png').waitFor()
    assert.deepEqual(await labels.allTextContents(), ['冷灰内线 · sprite.png', '机甲 · sprite.png'])
    await page.getByRole('button', { name: '修像素' }).click()
    await page.getByRole('dialog', { name: '修像素' }).getByText('冷灰内线 · sprite.png').waitFor()
  },
)

test('pixel strokes stay local until save, discard or autosave', browserOptions, async (t) => {
  const c = await fixture(t)
  const page = await openPage(t, c)
  const action = (name) => page.getByRole('button', { name, exact: true }).click()
  const modal = page.getByRole('dialog', { name: '修像素' })
  const leave = (name) => page.locator('.leave').getByRole('button', { name, exact: true }).click()
  const draw = () => modal.locator('.pixel-area').click()
  const edits = async () => (await c.read()).nodes.find((n) => n.id === c.tidy.id).edits
  let saves = 0
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.postDataJSON()?.op === 'savePixels') saves++
  })
  await action('修像素')
  await draw()
  await modal.locator('canvas').waitFor()
  const warning = page.waitForEvent('dialog')
  await page.close({ runBeforeUnload: true })
  const prompt = await warning
  assert.equal(prompt.type(), 'beforeunload')
  await prompt.dismiss()
  await action('返回画布')
  await leave('继续编辑')
  await page.keyboard.press('Escape')
  await leave('不保存')
  assert.equal(saves, 0)
  assert.equal((await edits()).length, 0)
  await action('修像素')
  await draw()
  await page.goBack()
  await leave('保存')
  await modal.waitFor({ state: 'hidden' })
  assert.equal((await edits()).length, 1)
  await action('设置')
  const seconds = page.getByLabel('自动保存间隔', { exact: true })
  assert.equal(await seconds.inputValue(), '60')
  await seconds.fill('1')
  await action('保存设置')
  await action('修像素')
  await action('橡皮')
  await draw()
  await draw()
  assert.equal(saves, 1)
  await modal.getByText('已保存').waitFor()
  assert.equal(saves, 2)
  assert.equal((await edits()).length, 3)
  await draw()
  await page.keyboard.press('Control+s')
  await modal.getByText('已保存').waitFor()
  assert.equal((await edits()).length, 4)
  await modal.getByRole('button', { name: '撤销' }).click()
  await modal.getByRole('button', { name: '保存笔触' }).click()
  await modal.getByText('已保存').waitFor()
  assert.equal((await edits()).length, 3)
  await action('返回画布')
  await modal.waitFor({ state: 'hidden' })
})

test(
  'image details are read-only and an unconfigured model opens the CLI selector',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const page = await openPage(t, c)
    const details = page.getByRole('dialog', { name: '图片详情' })
    for (const kind of ['image', 'tidy']) {
      await page.locator('.node.' + kind + ' img').dblclick()
      await details.waitFor()
      assert.equal(await details.getByRole('button', { name: '画笔' }).count(), 0)
      await details.getByRole('button', { name: '缩小' }).click()
      const target = details.locator('.pixels')
      const box = await target.boundingBox()
      await page.mouse.move(640, 400)
      await page.mouse.down()
      await page.mouse.move(680, 445)
      await page.mouse.up()
      assert.equal((await target.boundingBox()).x - box.x, 40)
      assert.equal((await target.boundingBox()).y - box.y, 45)
      assert.equal(await details.locator('.grid').count(), 1)
      await details.getByRole('button', { name: '像素网格' }).click()
      assert.equal(await details.locator('.grid').count(), 0)
      await details.getByRole('button', { name: '关闭详情' }).click()
    }
    await page.getByRole('navigation', { name: '添加节点' }).getByRole('button', { name: '模型重画' }).click()
    await page
      .locator('.node.model')
      .getByRole('button', { name: /添加模型服务/ })
      .click()
    const dialog = page.getByRole('dialog', { name: '设置' })
    assert.equal(await dialog.locator('select').count(), 0)
    await dialog.getByRole('button', { name: '接口协议' }).click()
    for (const name of ['Codex CLI', 'Gemini CLI', 'Gemini API CLI', 'agy ACP'])
      assert.ok(await dialog.getByRole('button', { name: new RegExp(name) }).isVisible())
    await dialog.getByRole('button', { name: /Codex CLI/ }).click()
    assert.equal(await dialog.getByLabel('API 密钥').count(), 0)
    assert.equal(await dialog.getByLabel('接口地址').count(), 0)
    await dialog.getByRole('button', { name: '保存并选用' }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal((await c.read()).profiles[0].type, 'codex-cli')
    await page.getByRole('combobox', { name: '模型服务' }).waitFor()
  },
)

test(
  'pixel composer stays below its node and submits only the confirmed parameters',
  browserOptions,
  async (t) => {
    const reqs = []
    const c = await fixture(t)
    const fixtureService = await provider(t, c, (n, body) => {
      reqs.push(body)
      return sprite(95 * n)
    })
    const page = await openPage(t, c)
    await page.locator('article.image header').click()
    await page.locator('.dock').getByRole('button', { name: '像素化', exact: true }).click()
    const form = page.getByRole('complementary', { name: '像素化' })
    await form.getByLabel('提示词').fill('保留第三只眼')
    await form.getByLabel('成图宽度').fill('44')
    await form.getByLabel('成图宽度').press('Enter')
    await form.getByLabel('生成参数').click()
    await form.getByLabel('模型尺寸').selectOption('1024x1536')
    await form.getByLabel('生成张数').selectOption('2')
    await form.getByLabel('提示词').click()
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: 780 })
      await page.waitForTimeout(340)
      const rect = await form.boundingBox(),
        card = await page.locator('article.pixelize').boundingBox()
      assert.ok(
        rect.x >= 0 && rect.x + rect.width <= width && rect.y >= card.y + card.height - 1,
        JSON.stringify({ rect, card }),
      )
      assert.ok(rect.y + rect.height < 725)
    }
    await form.getByRole('button', { name: '生成', exact: true }).click()
    await form.getByText(/共 2 次/).waitFor()
    assert.equal(fixtureService.hits(), 0)
    await form.getByText('确认发送').click()
    await page.locator('.node.pixelize .pager').waitFor()
    assert.equal(fixtureService.hits(), 2)
    assert.ok(reqs.every((r) => r.width === 1024 && r.height === 1536 && r.prompt === '保留第三只眼'))
    await page.locator('.node.pixelize footer').getByText(/44 × 22/).waitFor()
    await form.getByLabel('模型服务', { exact: true }).selectOption('local')
    await form.getByText('本地实时预览').waitFor()
    assert.equal(fixtureService.hits(), 2)
    assert.equal(await page.locator('article.tidy').count(), 1)
  },
)

test('batch stops on first failure and retains its previous image', browserOptions, async (t) => {
  const c = await withModel(t, (n) => (n === 1 ? alternate : Buffer.from('broken')))
  const page = await openPage(t, c)
  await page.locator('article.model header').click()
  const form = page.locator('.composer')
  await form.getByLabel('生成参数').click()
  await form.getByLabel('生成张数').selectOption('3')
  await form.getByRole('button', { name: '生成', exact: true }).click()
  await form.getByText('取消').click()
  assert.equal(c.service.hits(), 0)
  await form.getByRole('button', { name: '生成', exact: true }).click()
  await form.getByText('确认发送').click()
  await form.getByRole('alert').waitFor()
  await page.locator('article.model img').waitFor()
  assert.equal(c.service.hits(), 2)
})

test(
  'the model card keeps the failure reason until a confirmed retry succeeds',
  browserOptions,
  async (t) => {
    const first = Promise.withResolvers()
    const c = await withModel(t, (n) => (n === 1 ? first.promise : alternate))
    const page = await openPage(t, c)
    const model = page.locator('article.model')
    const panel = page.getByRole('complementary', { name: '模型重画' })
    const button = (name) => panel.getByRole('button', { name, exact: true })
    await model.locator('header').click()
    await button('生成').click()
    await button('确认发送').click()
    await button('生成中').waitFor()
    assert.ok(await button('生成中').isDisabled())
    first.resolve(Buffer.from('not an image'))
    await button('重试').waitFor()
    assert.match(await model.getByRole('alert').innerText(), /PNG/)
    assert.match(await panel.getByRole('alert').innerText(), /生成失败/)
    await page.reload()
    await model.getByRole('alert').waitFor()
    await model.locator('header').click()
    await button('重试').click()
    assert.equal(c.service.hits(), 1)
    await button('确认发送').click()
    await model.locator('img').waitFor()
    await button('再生成一张').waitFor()
    assert.equal(await page.getByRole('alert').count(), 0)
    assert.equal(c.service.hits(), 2)
  },
)

test('pixel grid follows zoom, the saved toggle and the original preview', browserOptions, async (t) => {
  const c = await fixture(t)
  const nodes = update(c.initial.nodes, c.tidy.id, {
    settings: { ...c.tidy.settings, grid: 'size', width: 240, height: 180 },
  })
  await c.ui(c.graph(c.initial.revision, nodes, c.tidy.id))
  const page = await openPage(t, c)
  await page.getByRole('button', { name: '修像素' }).click()
  const editor = page.getByRole('dialog', { name: '修像素' })
  const toggle = editor.getByRole('button', { name: '像素网格' })
  const check = async (disabled, visible) => {
    assert.equal(await toggle.isDisabled(), disabled)
    assert.equal(await toggle.getAttribute('aria-pressed'), String(visible))
    assert.equal(await editor.locator('.grid').isVisible(), visible)
  }
  const plus = editor.getByRole('button', { name: '放大', exact: true })
  const minus = editor.getByRole('button', { name: '缩小', exact: true })
  await editor.getByText('4×', { exact: true }).waitFor()
  await check(false, true)
  await minus.click()
  await check(false, false)
  await toggle.click()
  await minus.click()
  await check(false, true)
  await minus.click()
  await check(false, false)
  await toggle.click()
  await editor.getByText('2×', { exact: true }).waitFor()
  await check(false, true)
  await toggle.click()
  await plus.click()
  await plus.click()
  await check(false, false)
  await toggle.click()
  await editor.getByRole('button', { name: '按住看原图' }).hover()
  await page.mouse.down()
  await check(true, false)
  await page.mouse.up()
  await check(false, true)
  for (const width of [640, 375, 320]) {
    await page.setViewportSize({ width, height: 800 })
    const fits = await editor.locator('.editor-foot > button, .editor-foot .zoom').evaluateAll((controls) => {
      const row = controls[0].offsetTop
      return controls.every((el) => el.offsetTop === row && el.scrollWidth <= el.clientWidth)
    })
    assert.ok(fits, `editor controls should fit at ${width}px`)
  }
})

test(
  'compare detail shares zoom and pan, exposes both pixel colors and keeps the divider independent',
  browserOptions,
  async (t) => {
    const c = await fixture(t, { reference: true })
    const page = await openPage(t, c)
    const card = page.locator('.node.compare')
    const face = card.locator('.split')
    await face.dblclick({ position: { x: 25, y: 55 } })
    const modal = page.getByRole('dialog', { name: '放大对比' })
    // The tiny sprite fits at more than 8×, so the shortcut starts at 1×.
    await modal.getByRole('button', { name: '查看原始大小' }).click()
    assert.equal(await modal.getByRole('button', { name: '缩小' }).isDisabled(), true)
    assert.equal(await modal.locator('.grid').count(), 0)
    await modal.getByRole('button', { name: '放大到 8 倍' }).click()
    const left = modal.getByAltText('左图'),
      right = modal.getByAltText('右图')
    const view = modal.locator('.pixel-area')
    const rect = await view.boundingBox()
    const slider = modal.getByRole('slider')
    const before = await left.boundingBox()
    assert.equal(before.width, 28 * 8)
    assert.deepEqual(before, await right.boundingBox())
    assert.equal(await modal.locator('.grid').count(), 2)
    await page.mouse.move(before.x + 8 * 8 + 2, before.y + 8 * 8 + 2)
    const info = modal.getByLabel('像素读数')
    assert.match(await info.innerText(), /左\s*8, 8\s+#D27BA5/)
    const data = await c.ui({ op: 'image', key: c.initial.views[c.tidy.id].image })
    const color = PNG.sync
      .read(Buffer.from(data.data, 'base64'))
      .data.subarray((8 * 28 + 8) * 4, (8 * 28 + 8) * 4 + 3)
    assert.ok((await info.innerText()).includes('#' + color.toString('hex').toUpperCase()))
    await page.mouse.down()
    await page.mouse.move(before.x + 8 * 8 + 22, before.y + 8 * 8 + 14)
    await page.mouse.up()
    const moved = await left.boundingBox()
    assert.equal(moved.x - before.x, 20)
    assert.equal(moved.y - before.y, 12)
    assert.deepEqual(moved, await right.boundingBox())
    assert.equal(await slider.getAttribute('aria-valuenow'), '50')
    await slider.hover()
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width * 0.78, rect.y + rect.height / 2, { steps: 5 })
    await page.mouse.up()
    assert.equal(await slider.getAttribute('aria-valuenow'), '78')
    assert.deepEqual(moved, await left.boundingBox())
    await slider.dblclick()
    assert.equal(await slider.getAttribute('aria-valuenow'), '50')
    await modal.getByRole('button', { name: '像素网格' }).click()
    assert.equal(await modal.locator('.grid').count(), 0)
    await page.keyboard.press('Escape')
    await card.locator('header').click()
    await page.getByRole('button', { name: '放大对比' }).click()
    await modal.waitFor()
  },
)

test('a comparison samples each grid at its own cell boundaries', browserOptions, async (t) => {
  const c = await fixture(t)
  const nodes = update(c.initial.nodes, c.tidy.id, {
    settings: { ...c.tidy.settings, grid: 'size', width: 17, height: 22 },
  })
  await c.ui(c.graph(c.initial.revision, nodes, c.tidy.id))
  const page = await openPage(t, c)
  await page.getByRole('button', { name: /预览整理前后/ }).click()
  const modal = page.getByRole('dialog', { name: '放大对比' })
  const box = await modal.getByAltText('左图').boundingBox()
  const info = modal.getByLabel('像素读数')
  // Centering 17 columns in 28 puts a right-hand boundary halfway through left column 8.
  for (const [x, column] of [
    [8.25, 2],
    [8.75, 3],
  ]) {
    await page.mouse.move(box.x + (x * box.width) / 28, box.y + box.height / 2)
    assert.match(await info.innerText(), /左\s*8, 11/)
    assert.match(await info.innerText(), new RegExp('右\\s*' + column + ', 11'))
  }
})

test('an open node menu tracks changes from Codex without a second click', browserOptions, async (t) => {
  const c = await fixture(t)
  const page = await openPage(t, c)
  await page.getByRole('button', { name: '更多', exact: true }).click()
  const update = (revision, op) => c.invoke('canvas', { session: c.session, revision, ops: [op] })
  const { revision } = await update(c.initial.revision, { op: 'disconnect', to: c.tidy.id, port: 'input' })
  const menu = page.getByRole('menuitem', { name: /重画并整理/ })
  await page.locator('[role="menuitem"]:disabled').filter({ hasText: '重画并整理' }).waitFor()
  await update(revision, { op: 'connect', to: c.tidy.id, from: c.source.id, port: 'input' })
  await menu.click()
  await page.locator('article.model').waitFor()
})

test(
  'presets preview without adding nodes, and a redraw only creates the requested step',
  browserOptions,
  async (t) => {
    const c = await fixture(t)
    const page = await openPage(t, c)
    const group = page.getByRole('group', { name: '风格预设' })
    assert.equal(await group.getByRole('button').count(), 4)
    await group.getByRole('button', { name: /机甲精修/ }).click()
    assert.equal(await page.getByRole('checkbox', { name: '收细接缝' }).isChecked(), true)
    await group.getByRole('button', { name: /从图片提色/ }).click()
    await page.getByRole('button', { name: /预览整理前后/ }).click()
    const modal = page.getByRole('dialog', { name: '放大对比' })
    await modal.getByText(/从图片提色 · sprite.png/).waitFor()
    await modal.getByRole('button', { name: '关闭详情' }).click()
    assert.equal(await page.locator('article.node').count(), 2)
    await page.getByRole('navigation', { name: '添加节点' }).getByRole('button', { name: '模型重画' }).click()
    await page.locator('article.model').waitFor()
    assert.equal(await page.locator('article.tidy').count(), 1)
    assert.equal(await page.locator('article.node').count(), 3)
    await page.locator('article.tidy header').click()
    await page.getByRole('button', { name: '更多', exact: true }).click()
    await page.getByRole('menuitem', { name: /重画并整理/ }).click()
    await page.locator('article.tidy').nth(1).waitFor()
    assert.equal(await page.locator('article.model').count(), 2)
    assert.equal(await page.locator('article.node').count(), 5)
  },
)

test(
  'comparison card shows each input on the correct side through both limits and a swap',
  browserOptions,
  async (t) => {
    const c = await fixture(t, { reference: true })
    const page = await openPage(t, c)
    const card = page.locator('.node.compare')
    const divider = card.getByRole('slider', { name: '对比分隔线' })
    const left = card.getByAltText('左图'),
      right = card.getByAltText('右图')
    await left.waitFor()
    await right.waitFor()
    const tidyImage = await c.ui({ op: 'image', key: c.initial.views[c.tidy.id].image })
    const referenceData = 'data:image/png;base64,' + alternate.toString('base64')
    const tidyData = 'data:image/png;base64,' + tidyImage.data
    const captions = () => card.locator('.split em').allTextContents()
    assert.deepEqual(await captions(), ['other.png', '机甲 · sprite.png'])
    assert.equal(await left.getAttribute('src'), referenceData)
    assert.equal(await right.getAttribute('src'), tidyData)
    const clip = (img) =>
      img.evaluate((el) => {
        const layer = el.parentElement
        const shape = getComputedStyle(layer).clipPath
        const inset = /^inset\(([^)]+)\)$/.exec(shape)
        if (!inset) throw new Error(`Expected inset clipping, got ${shape}`)
        const [top, right = top, bottom = top, left = right] = inset[1].trim().split(/\s+/)
        const span = [layer.offsetHeight, layer.offsetWidth]
        return [top, right, bottom, left].map(
          (value, side) => Number.parseFloat(value) / (value.endsWith('%') ? 100 : span[side % 2]),
        )
      })
    await divider.press('Home')
    assert.deepEqual(await clip(left), [0, 1, 0, 0])
    assert.deepEqual(await clip(right), [0, 0, 0, 0])
    assert.deepEqual(await captions(), ['机甲 · sprite.png'])
    await divider.press('End')
    assert.deepEqual(await clip(left), [0, 0, 0, 0])
    assert.deepEqual(await clip(right), [0, 0, 0, 1])
    assert.deepEqual(await captions(), ['other.png'])
    await divider.press('Enter')
    assert.deepEqual(await captions(), ['other.png', '机甲 · sprite.png'])
    assert.equal(await page.getByRole('dialog', { name: '修像素' }).count(), 0)

    await card.locator('header').click()
    await page.getByRole('button', { name: '交换左右' }).click()
    await page.waitForFunction(
      (src) => document.querySelector('.node.compare img[alt="左图"]')?.src === src,
      tidyData,
    )
    assert.equal(await right.getAttribute('src'), referenceData)
    assert.deepEqual(await captions(), ['机甲 · sprite.png', 'other.png'])
  },
)
