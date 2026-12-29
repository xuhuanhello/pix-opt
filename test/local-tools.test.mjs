import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtemp, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { sample } from './images.mjs'

const dir = await mkdtemp(join(tmpdir(), 'pix-opt-cli-test-'))
after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
const outfile = join(dir, 'local.mjs')
await build({
  entryPoints: ['src/local-tools.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  banner: { js: "import { createRequire } from 'node:module'; const require=createRequire(import.meta.url)" },
})
const { runLocal } = await import(pathToFileURL(outfile))

// Only the external process is replaced. Exercise real pipes, files and ACP framing.
async function fake() {
  const fs = require('node:fs')
  const assert = require('node:assert/strict')
  const [name, ...args] = process.argv.slice(1)
  const src = fs.readFileSync('input.png')
  if (name === 'agy') {
    assert.deepEqual(args, ['acp', '--stdio', '--sandbox'])
    for await (const line of require('node:readline').createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line)
      const send = (m) => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }))
      if (method === 'initialize')
        send({
          id,
          result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } },
        })
      else if (method === 'session/new')
        send({
          id,
          result: {
            sessionId: 'local',
            configOptions: [
              {
                id: 'choice',
                name: 'Model',
                category: 'model',
                type: 'select',
                currentValue: 'default',
                options: [{ value: 'test', name: 'Test' }],
              },
            ],
          },
        })
      else if (method === 'session/set_config_option') {
        assert.equal(params.value, 'test')
        send({ id, result: { configOptions: [] } })
      } else {
        assert.equal(method, 'session/prompt')
        assert.ok(params.prompt[0].text.includes('test edit'))
        assert.equal(params.prompt[1].data, src.toString('base64'))
        send({
          method: 'session/update',
          params: {
            sessionId: 'local',
            update: { sessionUpdate: 'agent_message_chunk', content: params.prompt[1] },
          },
        })
        send({ id, result: { stopReason: 'end_turn' } })
      }
    }
    return
  }
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  assert.ok(text.endsWith('test edit'))
  const model = args[args.indexOf('--model') + 1]
  if (model === 'gemini-nano-banana-3') {
    assert.equal(name, 'gemini-api')
    assert.ok(args.includes('--auto-continue=false'))
    assert.deepEqual(JSON.parse(args[args.indexOf('--body') + 1]).response_format, {
      type: 'image',
      image_size: text.includes('portrait') ? '2K' : '1K',
      ...(text.includes('portrait') ? { aspect_ratio: '2:3' } : {}),
      mime_type: 'image/png',
      background: 'transparent',
    })
  } else assert.equal(model, 'test')
  if (name === 'gemini') {
    assert.ok(args.includes('edit_image'))
    fs.mkdirSync('nanobanana-output')
    fs.writeFileSync('nanobanana-output/edited.png', src)
  } else {
    assert.equal(args[0], name === 'codex' ? 'exec' : 'image')
    assert.equal(args[args.indexOf(name === 'codex' ? '--image' : '--input') + 1], 'input.png')
    if (name === 'codex' && !text.endsWith('direct test edit')) {
      const { join } = require('node:path')
      const root = join(process.env.CODEX_HOME, 'generated_images')
      const id = require('node:crypto').randomUUID()
      if (args.includes('--json')) console.log(JSON.stringify({ type: 'thread.started', thread_id: id }))
      const save = (thread, bytes) => {
        fs.mkdirSync(join(root, thread), { recursive: true })
        fs.writeFileSync(join(root, thread, 'exec-test.png'), bytes)
      }
      if (!text.endsWith('empty test edit')) save(id, src)
      save(require('node:crypto').randomUUID(), Buffer.from('unrelated newer output'))
      console.log(JSON.stringify({ type: 'turn.completed' }))
      return
    }
    if (name === 'gemini-api') assert.ok(args.includes('--stdin'))
    fs.writeFileSync('result.png', src)
  }
}
const realSpawn = childProcess.spawn
for (const [type, command] of Object.entries({
  'codex-cli': 'codex',
  'gemini-cli': 'gemini',
  'gemini-api-cli': 'gemini-api',
  'agy-acp': 'agy',
})) {
  test(type + ' exchanges a PNG in an isolated directory', { timeout: 8000 }, async (t) => {
    const executable = command + (process.platform === 'win32' ? '.exe' : '')
    await writeFile(join(dir, executable), '', { mode: 0o700 })
    const path = process.env.PATH,
      home = process.env.CODEX_HOME
    process.env.PATH = dir
    process.env.CODEX_HOME = dir
    let cwd
    const spy = t.mock.method(childProcess, 'spawn', (bin, args, options) => {
      assert.equal(basename(bin), executable)
      assert.doesNotMatch(args.join(' '), /test edit/)
      cwd = options.cwd
      return realSpawn(
        process.execPath,
        ['-e', '(' + fake.toString() + ')()', '--', command, ...args],
        options,
      )
    })
    syncBuiltinESMExports()
    try {
      assert.deepEqual(await runLocal(type, sample, 'test edit', 'test'), sample)
      if (type === 'gemini-api-cli') {
        assert.deepEqual(await runLocal(type, sample, 'test edit', 'gemini-nano-banana-3'), sample)
        assert.deepEqual(
          await runLocal(type, sample, 'portrait test edit', 'gemini-nano-banana-3', {
            size: '2K',
            aspect: '2:3',
          }),
          sample,
        )
      }
      await assert.rejects(stat(cwd), { code: 'ENOENT' })
      if (type === 'codex-cli') {
        await assert.rejects(runLocal(type, sample, 'empty test edit', 'test'), /本次会话.*图片/)
        assert.deepEqual(await runLocal(type, sample, 'direct test edit', 'test'), sample)
      }
    } finally {
      process.env.PATH = path
      if (home === undefined) delete process.env.CODEX_HOME
      else process.env.CODEX_HOME = home
      spy.mock.restore()
      syncBuiltinESMExports()
    }
  })
}
