import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, mkdtemp, writeFile, rm, readdir } from 'node:fs/promises'
import { join, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { sample } from './images.mjs'
const root = await mkdtemp(join(tmpdir(), 'pix-opt-'))
const dist = resolve(process.env.PIX_OPT_DIST || 'plugins/pix-opt/dist')
const src = join(root, 'in'),
  file = join(src, 'sprite.png'),
  dir = join(root, 'out')
await mkdir(src)
await writeFile(file, sample)
const env = { ...process.env, PIX_OPT_HOME: root, PIX_OPT_OUTPUT: dir, PIX_OPT_TEST_KEY: 'fixture-value' }
const cli = async (...args) => {
  const { stdout } = await promisify(execFile)(process.execPath, [join(dist, 'cli.mjs'), ...args, '--json'], {
    env,
    cwd: root,
    windowsHide: true,
  })
  return JSON.parse(stdout)
}
const read = async (f) => JSON.parse(await readFile(f, 'utf8'))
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
async function mcp(t) {
  const client = new Client({ name: 'pix-test', version: '1' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(dist, 'mcp.mjs')],
      env,
      cwd: root,
      stderr: 'pipe',
    }),
  )
  t.after(() => client.close())
  const call = (name, args = {}) => client.callTool({ name, arguments: args })
  const invoke = async (...args) => {
    const r = await call(...args)
    assert.ok(!r.isError, r.content[0]?.text)
    return JSON.parse(r.content[0].text)
  }
  return { client, call, invoke }
}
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
  assert.equal(a.source.data, sample.toString('base64'))
  assert.equal(a.report.comparison.mask, 0)
  assert.equal(a.report.output.width, 28)
  const b = await ui({ op: 'render', revision: a.revision, edits: [{ op: 'protect', x: 5, y: 5 }] })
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
  const post = (origin) =>
    fetch(url + 'rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ op: 'init' }),
    })
  assert.equal((await post('https://other.invalid')).status, 403)
  assert.equal((await fetch(new URL('/rpc', url))).status, 403)
  const view = await (await post(new URL(url).origin)).json()
  assert.equal(view.revision, c.revision)
  assert.deepEqual(Buffer.from(view.png, 'base64'), await readFile(save.path))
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
  const post = (data) =>
    call('editor_ui', {
      session,
      request: {
        op: 'compare',
        revision,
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
  assert.equal(result._meta.data.report.comparison.mask, 0)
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
