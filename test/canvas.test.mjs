import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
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

async function files(t) {
  const root = await mkdtemp(join(tmpdir(), 'pix-canvas-'))
  const file = join(root, 'sprite.png'),
    extra = join(root, 'other.png'),
    out = join(root, 'out')
  const env = { ...process.env, PIX_OPT_HOME: root, PIX_OPT_OUTPUT: out }
  t.after(() => rm(root, { recursive: true, force: true }))
  await Promise.all([writeFile(file, sample), writeFile(extra, alternate)])
  return { root, file, extra, out, env }
}

async function fixture(t, { reference = false } = {}) {
  const paths = await files(t)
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
  return { ...paths, invoke, session, raw, ui, read, graph, initial, source, tidy }
}

async function ready(canvas, id, current) {
  for (let i = 0; current.views[id].state === 'busy' && i < 100; i++) {
    await delay(20)
    current = await canvas.ui({ op: 'poll' })
  }
  assert.equal(current.views[id].state, 'ready', current.views[id].message)
  return current.views[id]
}

async function provider(t, { root }, reply = sprite) {
  let hits = 0
  const server = createServer(async (req, res) => {
    for await (const _ of req) {
      /* Drain the request before replying. */
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ images: [reply(++hits).toString('base64')] }))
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
  const name = 'fixture'
  await writeFile(join(root, 'providers.json'), JSON.stringify([{ name, type: 'a1111', endpoint }]))
  return { endpoint, name, hits: () => hits }
}

async function withModel(t) {
  const canvas = await fixture(t)
  const service = await provider(t, canvas)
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

test('MCP tool names and input schemas match the 0.2.0 wire contract', async (t) => {
  const { root, env } = await files(t)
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
    save_preset: schema({ ...save, name: string }, ['session', 'revision', 'directory']),
    export_png: schema(save, ['session', 'revision', 'directory']),
    batch: schema({ input: string, directory: string, preset: string, settings: object }, [
      'input',
      'directory',
    ]),
    editor_ui: schema({ session: string, request: object }, ['session', 'request']),
  })
})

test('CLI export keeps the 0.2.0 flags and PNG/report filenames', async (t) => {
  const c = await files(t)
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

test('CLI analyze still returns a read-only JSON report', async (t) => {
  const c = await files(t)
  const report = JSON.parse(await cli(c.root, c.env, 'analyze', c.file, '--json'))
  assert.equal(report.file, 'sprite.png')
  assert.equal(report.output.width, 28)
  assert.equal(report.files, undefined)
  assert.ok(!(await readdir(c.root)).includes('out'))
})

test('CLI serve still returns a usable loopback URL as JSON', async (t) => {
  const c = await files(t)
  const args = ['serve', c.file, '--reference', c.extra, '--port', '0', '--json']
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
  const c = await files(t)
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
  const c = await files(t)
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

// The project does not ship a browser. Set these to an installed Playwright module and Chromium.
const browserOptions = {
  timeout: 20_000,
  skip: !process.env.PIX_OPT_PLAYWRIGHT && 'requires PIX_OPT_PLAYWRIGHT and a Chromium executable',
}

async function openPage(t, c) {
  const { chromium } = await import(process.env.PIX_OPT_PLAYWRIGHT)
  const { url } = await c.invoke('open_workbench', { session: c.session })
  const browser = await chromium.launch({ executablePath: process.env.PIX_OPT_CHROMIUM, timeout: 5000 })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(5000)
  await page.goto(url)
  await page.locator('.node.tidy img').first().waitFor()
  return page
}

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
    await divider.press('End')
    assert.deepEqual(await clip(left), [0, 0, 0, 0])
    assert.deepEqual(await clip(right), [0, 0, 0, 1])

    await card.locator('header').click()
    await page.getByRole('button', { name: '交换左右' }).click()
    await page.waitForFunction(
      (src) => document.querySelector('.node.compare img[alt="左图"]')?.src === src,
      tidyData,
    )
    assert.equal(await right.getAttribute('src'), referenceData)
  },
)
