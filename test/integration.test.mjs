import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, mkdtemp, writeFile, rm, readdir } from 'node:fs/promises'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { sample } from './images.mjs'
import { cli as command, mcp as connect } from './clients.mjs'
const root = await mkdtemp(join(tmpdir(), 'pix-opt-'))
const src = join(root, 'in'),
  file = join(src, 'sprite.png'),
  dir = join(root, 'out')
await mkdir(src)
await writeFile(file, sample)
const env = { ...process.env, PIX_OPT_HOME: root, PIX_OPT_OUTPUT: dir, PIX_OPT_TEST_KEY: 'fixture-value' }
const cli = async (...args) => JSON.parse(await command(root, env, ...args, '--json'))
const mcp = (t) => connect(t, root, env)
const read = async (f) => JSON.parse(await readFile(f, 'utf8'))
async function shownWhenReady(current, id, poll) {
  for (let i = 0; current.views[id].state === 'busy' && i < 50; i++) {
    await delay(20)
    current = await poll()
  }
  assert.equal(current.views[id].state, 'ready', current.views[id].message)
  return current
}
after(async () => {
  await rm(root, { recursive: true, force: true })
})
test('CLI preview, GPL import, non-overwriting export, fixed category batch', async () => {
  const gpl = join(root, 'colors.gpl')
  await writeFile(gpl, 'GIMP Palette\n#\n0 0 0 outline\n255 182 51 gold\n96 97 107 steel\n')
  const a = await cli('preview', file, '--preset', gpl)
  assert.equal(a.output.colors, 3)
  assert.equal(a.files, undefined)
  const preset = await cli('preset', file, '--name', 'robots')
  assert.equal((await read(preset.path)).name, 'robots')
  const x = await cli('export', file, '--preset', preset.path)
  const y = await cli('export', file, '--preset', preset.path)
  assert.notEqual(x.files.path, y.files.path)
  assert.deepEqual(await readFile(x.files.path), await readFile(y.files.path))
  assert.equal((await read(x.files.report)).outputName, basename(x.files.path))
  assert.deepEqual(await readFile(file), sample)
  const batch = await cli('batch', src, '--preset', preset.path, '--out', dir)
  assert.deepEqual([batch.total, batch.failed], [1, 0])
  await assert.rejects(cli('batch', src, '--out', src))
  await assert.rejects(cli('batch', src, '--preset', 'auto'))
})
test('MCP panel, private UI transport, revision guards, browser synchronization, exports', async (t) => {
  const { client, call, invoke } = await mcp(t)
  const entry = (await client.listTools()).tools.find((x) => x.name === 'show_editor')
  assert.equal(entry._meta['openai/ui'].entrypoints[0].type, 'thread')
  const resource = await client.readResource({ uri: entry._meta.ui.resourceUri })
  assert.match(resource.contents[0].mimeType, /mcp-app/)
  assert.match(resource.contents[0].text, /<title>Pix Opt/)
  const empty = await invoke('show_editor')
  assert.ok(empty.session)
  const first = await invoke('show_editor', { input: file, reference: file })
  const session = first.session
  const ui = async (request) => {
    const r = await call('editor_ui', { session, request })
    assert.equal(r.content.length, 0, r.content[0]?.text)
    return r._meta.data
  }
  const a = await ui({ op: 'init' })
  const [image, tidy, ref, against] = a.nodes
  assert.deepEqual(
    a.nodes.map((n) => n.kind),
    ['image', 'tidy', 'image', 'compare'],
  )
  assert.deepEqual([tidy.input, against.a, against.b, a.active], [image.id, ref.id, tidy.id, tidy.id])
  assert.equal((await ui({ op: 'image', key: image.asset })).data, sample.toString('base64'))
  assert.equal(a.views[against.id].comparison.mask, 0)
  assert.equal(a.views[tidy.id].report.output.width, 28)
  const protectedNode = { ...tidy, edits: [{ op: 'protect', x: 5, y: 5 }] }
  const b = await ui({
    op: 'graph',
    revision: a.revision,
    nodes: a.nodes.map((n) => (n === tidy ? protectedNode : n)),
  })
  const c = await invoke('preview', { session, revision: b.revision, settings: { maxColors: 8 } })
  assert.equal(c.editCount, 1)
  assert.equal(c.settings.maxColors, 8)
  assert.equal((await call('export_png', { directory: dir, session, revision: b.revision })).isError, true)
  const save = await invoke('export_png', { directory: dir, session, revision: c.revision })
  assert.equal((await read(save.report)).edits.length, 1)
  const p = await invoke('save_preset', { directory: dir, name: 'troopers', session, revision: c.revision })
  assert.ok(!('edits' in (await read(p.path))))
  const { url } = await invoke('open_workbench', { session })
  assert.match(url, /^http:\/\/127\.0\.0\.1:/)
  assert.ok((await fetch(url)).ok)
  const post = (origin, request = { op: 'init' }) =>
    fetch(url + 'rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(request),
    })
  assert.equal((await post('https://other.invalid')).status, 403)
  assert.equal((await fetch(new URL('/rpc', url))).status, 403)
  const origin = new URL(url).origin
  const view = await (await post(origin)).json()
  assert.equal(view.revision, c.revision)
  const shownResponse = await post(origin, { op: 'image', key: view.views[view.active].image })
  assert.equal(shownResponse.status, 200)
  const shown = await shownResponse.json()
  assert.deepEqual(Buffer.from(shown.data, 'base64'), await readFile(save.path))
  const preview = await cli('preview', file, '--colors', '8', '--edits', save.report, '--out', dir)
  assert.deepEqual(await readFile(preview.files.path), await readFile(save.path))
  const updated = await invoke('analyze', { session })
  assert.equal(updated.revision, c.revision)
  assert.equal((await call('preview', { session, settings: { maxColors: 18 } })).isError, true)
  assert.equal((await invoke('batch', { input: src, directory: dir, preset: p.path })).failed, 0)
})
test('two providers via loopback only, consent gates, no key exposure or retry', async (t) => {
  const seen = []
  const service = createServer(async (req, res) => {
    const chunks = []
    for await (const part of req) chunks.push(part)
    const body = Buffer.concat(chunks).toString('latin1')
    seen.push({ url: req.url, auth: req.headers.authorization, body, type: req.headers['content-type'] })
    if (req.url === '/redirect') {
      res.writeHead(307, { Location: '/unexpected' }).end()
      return
    }
    const png = sample.toString('base64')
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify(req.url === '/sdapi/v1/img2img' ? { images: [png] } : { data: [{ b64_json: png }] }),
    )
  })
  await new Promise((ok) => service.listen(0, '127.0.0.1', ok))
  t.after(() => {
    service.closeAllConnections()
    service.close()
  })
  const base = 'http://127.0.0.1:' + service.address().port
  const config = [
    { name: 'local', type: 'a1111', endpoint: base + '/sdapi/v1/img2img', strength: 0.33 },
    {
      name: 'edit',
      type: 'openai',
      model: 'model-test',
      endpoint: base + '/v1/images/edits',
      keyEnv: 'PIX_OPT_TEST_KEY',
    },
    { name: 'reject', type: 'a1111', endpoint: base + '/redirect' },
  ]
  await writeFile(join(root, 'providers.json'), JSON.stringify(config))
  const profiles = await cli('providers')
  assert.equal(profiles.profiles.length, 3)
  assert.doesNotMatch(JSON.stringify(profiles), /fixture-value|PIX_OPT_TEST_KEY/)
  const args = ['compare', file, '--prompt', 'keep eyes', '--provider']
  await assert.rejects(cli(...args, 'edit'))
  const { invoke, call } = await mcp(t),
    { session, revision } = await invoke('show_editor', { input: file })
  const canvas = async (request) =>
    (await call('editor_ui', { session, request: { revision, ...request } }))._meta.data
  const { nodes, active } = await canvas({ op: 'init' })
  const model = { id: 'm', kind: 'model', x: 0, y: 900, w: 240, input: nodes[0].id }
  const tidied = { ...nodes[1], id: 't', x: 400, y: 900, input: 'm' }
  const against = { id: 'c', kind: 'compare', x: 800, y: 0, w: 240, a: active, b: 't' }
  const wired = await canvas({ op: 'graph', nodes: [...nodes, model, tidied, against] })
  const post = (data) =>
    call('editor_ui', {
      session,
      request: {
        op: 'draw',
        node: 'm',
        revision: wired.revision,
        prompt: 'keep eyes',
        provider: 'local',
        endpoint: config[0].endpoint,
        ...data,
      },
    })
  assert.ok((await post({})).isError)
  assert.ok((await post({ consent: true, endpoint: base + '/unknown' })).isError)
  assert.equal(seen.length, 0)
  const result = await post({ consent: true })
  assert.ok(!result.isError)
  const drawn = await shownWhenReady(result._meta.data, 't', () => canvas({ op: 'poll' }))
  assert.equal(drawn.views.m.drawn.length, 1)
  assert.equal(drawn.views.c.comparison.mask, 0)
  const a = JSON.parse(seen[0].body)
  assert.equal(a.init_images.length, 1)
  assert.equal(a.denoising_strength, 0.33)
  assert.equal(a.save_images, false)
  assert.equal(a.prompt, 'keep eyes')
  const pair = await cli(...args, 'edit', '--allow-upload')
  assert.deepEqual(pair.local.metrics, pair.candidate.metrics)
  assert.match(seen[1].type, /multipart\/form-data/)
  assert.match(seen[1].body, /name="image"; filename="sprite.png"/)
  assert.match(seen[1].body, /model-test/)
  assert.equal(seen[1].auth, 'Bearer fixture-value')
  const meta = await read(pair.candidate.report)
  assert.equal(meta.provider, 'edit')
  assert.doesNotMatch(JSON.stringify(meta), /fixture-value|keep eyes/)
  await assert.rejects(cli(...args, 'reject', '--allow-upload'))
  assert.equal(seen.length, 3)
  assert.ok((await readdir(dir)).some((f) => f.endsWith('.json')))
})

test('provider settings round trip, stale writes, key binding, listing and image protocols', async (t) => {
  const seen = []
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const chunk of req) parts.push(chunk)
    const payload = parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : null
    seen.push({
      path: req.url,
      method: req.method,
      payload,
      key: req.headers['x-goog-api-key'] || req.headers.authorization,
    })
    const data = sample.toString('base64')
    const reply =
      req.method === 'GET'
        ? req.url === '/v1beta/models'
          ? { models: [{ name: 'models/test-image' }] }
          : req.url === '/sdapi/v1/sd-models'
            ? [{ title: 'test-image' }]
            : { data: [{ id: 'test-image' }] }
        : req.url.endsWith(':generateContent')
          ? { candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { data } }] } }] }
          : req.url.endsWith('completions')
            ? {
                choices: [{ message: { images: [{ image_url: { url: 'data:image/png;base64,' + data } }] } }],
              }
            : { data: [{ b64_json: data }] }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply))
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const host = 'http://127.0.0.1:' + server.address().port
  const { invoke, call } = await mcp(t)
  const { session, revision } = await invoke('show_editor', { input: file })
  async function ui(op, input = {}, extra = {}) {
    const r = await call('editor_ui', { session, request: { op, input, revision, ...extra } })
    if (r.isError) throw Error(r.content[0].text)
    assert.doesNotMatch(JSON.stringify(r), /secret-test|fixture-value/)
    return r._meta.data
  }
  const opened = await ui('init')
  const model = { id: 'm', kind: 'model', x: 0, y: 900, w: 240, input: opened.nodes[0].id }
  const tidied = { ...opened.nodes[1], id: 't', x: 400, y: 900, input: 'm' }
  const wired = await ui('graph', {}, { nodes: [...opened.nodes, model, tidied] })
  let now = wired.revision
  let prefs = await ui('preferences')
  const initial = prefs.stamp
  for (const [type, path, list] of [
    ['openai', '/v1/images/edits', '/v1/models'],
    ['a1111', '/sdapi/v1/img2img', '/sdapi/v1/sd-models'],
    ['gemini', '/v1beta/models/{model}:generateContent', '/v1beta/models'],
    ['openrouter', '/api/v1/images', '/api/v1/images/models'],
    ['chat', '/v1/chat/completions', '/v1/models'],
  ]) {
    const profile = { name: 'saved-' + type, endpoint: host + path, type, model: 'test-image' }
    const input = { profile, stamp: prefs.stamp, auth: 'session', secret: 'secret-test' }
    const count = seen.length
    prefs = await ui('saveProvider', input)
    assert.equal(seen.length, count)
    assert.equal(prefs.profiles.at(-1).ready, true)
    await assert.rejects(ui('saveProvider', input))
    const saved = { old: profile.name, profile, stamp: prefs.stamp, auth: 'keep' }
    await assert.rejects(
      ui('discover', { ...saved, profile: { ...profile, endpoint: host + '/custom' + path } }),
    )
    assert.deepEqual((await ui('discover', saved)).models, ['test-image'])
    const req = seen.at(-1)
    assert.equal(req.method, 'GET')
    assert.equal(req.payload, null)
    assert.equal(req.path, list)
    assert.equal(req.key, type === 'gemini' ? 'secret-test' : 'Bearer secret-test')
    if (type === 'openai' || type === 'a1111') continue
    const job = {
      node: 'm',
      revision: now,
      consent: true,
      provider: profile.name,
      endpoint: profile.endpoint,
      prompt: 'preserve eyes',
    }
    await assert.rejects(ui('draw', {}, { ...job, profileVersion: 'stale' }))
    const branch = await ui('draw', {}, { ...job, profileVersion: prefs.profiles.at(-1).version })
    now = branch.revision
    const ready = await shownWhenReady(branch, 't', () => ui('poll'))
    assert.equal(ready.views.m.name, profile.name)
    assert.equal(ready.views.t.report.output.width, 28)
    const last = seen.at(-1)
    assert.equal(last.path, path.replace('{model}', profile.model))
    if (type === 'gemini') assert.ok(last.payload.contents[0].parts[1].inlineData.data)
    if (type === 'chat') assert.ok(last.payload.messages[0].content[1].image_url.url)
    if (type === 'openrouter') assert.ok(last.payload.input_references[0].image_url.url)
  }
  // Changing the local result leaves paid model drawings in place.
  const kept = await ui('init')
  await ui(
    'graph',
    {},
    {
      revision: kept.revision,
      nodes: kept.nodes.map((n) =>
        n.id === kept.active ? { ...n, settings: { ...n.settings, maxColors: 8 } } : n,
      ),
    },
  )
  assert.equal((await ui('init')).views.m.drawn.length, 3)
  const path = join(root, 'providers.json')
  assert.doesNotMatch(await readFile(path, 'utf8'), /secret-test|fixture-value/)
  await assert.rejects(ui('removeProvider', { old: 'saved-openai', stamp: initial }))
  prefs = await ui('removeProvider', { old: 'saved-openai', stamp: prefs.stamp })
  assert.ok(!prefs.profiles.some((x) => x.name === 'saved-openai'))
  const profile = { type: 'a1111', endpoint: host + '/sdapi/v1/img2img', name: 'new name', strength: 0.46 }
  prefs = await ui('saveProvider', { old: 'saved-a1111', profile, stamp: prefs.stamp, auth: 'none' })
  assert.equal(prefs.profiles.find((x) => x.name === 'new name').strength, 0.46)
  assert.equal((await read(path)).find((x) => x.name === 'edit').keyEnv, 'PIX_OPT_TEST_KEY')
  if (process.platform === 'win32') {
    prefs = await ui('saveProvider', {
      profile: { ...profile, name: 'DPAPI' },
      stamp: prefs.stamp,
      auth: 'windows',
      secret: 'secret-test',
    })
    const { call: next, invoke: service } = await mcp(t)
    const opened = await service('show_editor')
    const lookup = await next('editor_ui', {
      session: opened.session,
      request: {
        op: 'discover',
        input: { old: 'DPAPI', stamp: prefs.stamp, profile: { ...profile, name: 'DPAPI' }, auth: 'keep' },
      },
    })
    assert.equal(lookup._meta?.data?.models?.[0], 'test-image', lookup.content[0]?.text)
    assert.equal(seen.at(-1).key, 'Bearer secret-test')
    await ui('removeProvider', { old: 'DPAPI', stamp: prefs.stamp })
    assert.deepEqual(await readdir(join(root, 'keys')), [])
  }
})
