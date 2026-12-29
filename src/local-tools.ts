import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { access, lstat, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable, Writable } from 'node:stream'
import { client, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { input } from './jobs'
import { localTools, type LocalTool, type ImageOptions } from './protocol'

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  )

// Launch npm's actual JS entry on Windows, without a shell.
export async function locateTool(type: LocalTool) {
  const name = localTools[type].command
  const win = process.platform === 'win32'
  const js =
    type === 'codex-cli'
      ? '@openai/codex/bin/codex.js'
      : type === 'gemini-cli'
        ? '@google/gemini-cli/dist/index.js'
        : ''
  for (const dir of (process.env.PATH || '').split(delimiter).filter(isAbsolute)) {
    const exe = join(dir, name + (win ? '.exe' : ''))
    if (await exists(exe)) return [exe]
    if (win && js) {
      const script = join(dir, 'node_modules', js)
      if (await exists(script)) return [process.execPath, script]
    }
  }
}

const editRequest =
  'Edit the supplied input.png using the image generation tool. Preserve the original. Save the one edited PNG as result.png in the working directory. Do not substitute text or programmatic drawing. Art direction:\n'

function invocation(type: LocalTool, model?: string, options: ImageOptions = {}) {
  const selected = model ? ['--model', model] : []
  switch (type) {
    case 'codex-cli':
      return [
        'exec',
        '--json',
        '--ephemeral',
        '--skip-git-repo-check',
        '--ignore-user-config',
        '--sandbox',
        'workspace-write',
        ...selected,
        '--image',
        'input.png',
        '-',
      ]
    case 'gemini-cli':
      return [
        '--extensions',
        'nanobanana',
        '--allowed-tools',
        'edit_image',
        ...selected,
        '--prompt',
        'Use the Nano Banana edit_image tool exactly once on input.png. Read the requested edits from standard input and leave the generated image in nanobanana-output.',
      ]
    case 'gemini-api-cli':
      return [
        'image',
        '--input',
        'input.png',
        '--out',
        'result.png',
        ...(model === 'gemini-nano-banana-3'
          ? [
              '--auto-continue=false',
              '--body',
              JSON.stringify({
                response_format: {
                  type: 'image',
                  image_size: options.size || '1K',
                  aspect_ratio: options.aspect,
                  mime_type: 'image/png',
                  background: 'transparent',
                },
                store: false,
              }),
            ]
          : [
              '--auto-continue=false',
              '--output-mime-type',
              'image/png',
              ...(options.size ? ['--image-size', options.size] : []),
              ...(options.aspect ? ['--aspect-ratio', options.aspect] : []),
            ]),
        ...selected,
        '--stdin',
      ]
    case 'agy-acp':
      return ['acp', '--stdio', '--sandbox']
  }
}

// The native image tool saves under its own thread, independently of the agent's final reply.
async function codexImage(
  child: ChildProcessWithoutNullStreams,
  cwd: string,
  prompt: string,
  done: Promise<unknown[]>,
) {
  const lines = createInterface({ input: child.stdout })
  child.stdin.end(
    '$imagegen Edit the attached input.png once using the image generation tool. Leave the PNG in its native output directory. Only save as result.png if the tool did not save a file. Do not use code to draw. Art direction:\n' +
      prompt,
  )
  let thread = ''
  for await (const line of lines) {
    if (thread || !line.trim()) continue
    const event = JSON.parse(line)
    if (event.type === 'thread.started' && typeof event.thread_id === 'string') thread = event.thread_id
  }
  const [code] = await done
  const result = join(cwd, 'result.png')
  if ((await lstat(result).catch(() => undefined))?.isFile()) return input(result)
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(thread)) {
    const home = process.env.CODEX_HOME || join(homedir(), '.codex')
    const dir = join(home, 'generated_images', thread)
    if ((await lstat(dir).catch(() => undefined))?.isDirectory()) {
      const files = (await readdir(dir, { withFileTypes: true })).filter(
        (f) => f.isFile() && /\.png$/i.test(f.name),
      )
      if (files.length === 1) return input(join(dir, files[0].name))
      if (files.length > 1) throw Error('Codex CLI 生成了多张图片，请检查 generated_images/' + thread)
    }
  }
  if (child.killed) throw Error('Codex CLI 等待超过 3 分钟，请先检查本次会话是否已出图。')
  if (code !== 0) throw Error('Codex CLI 执行失败，请检查 codex login status 和所选模型。')
  throw Error('Codex CLI 本次会话没有输出图片，请确认所选模型可使用图像生成工具。')
}

async function acpImage(
  child: ChildProcessWithoutNullStreams,
  cwd: string,
  png: Buffer,
  prompt: string,
  model?: string,
) {
  const stream = ndJsonStream(
    Writable.toWeb(child.stdin),
    Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    { maxMessageBytes: 24 * 1024 * 1024 },
  )
  const api = client({ name: 'Pix Opt' })
  let image: Buffer | undefined
  api.onNotification(methods.client.session.update, ({ params: { update } }) => {
    if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'image')
      image = Buffer.from(update.content.data, 'base64')
    if (update.sessionUpdate === 'tool_call_update' || update.sessionUpdate === 'tool_call')
      for (const item of update.content ?? [])
        if (item.type === 'content' && item.content.type === 'image')
          image = Buffer.from(item.content.data, 'base64')
  })
  api.onRequest(methods.client.session.requestPermission, ({ params }) => {
    const option = params.options.find((o) => o.kind === 'allow_once')
    if (option && /^(generate_image|edit_image)$/i.test(params.toolCall.title ?? ''))
      return { outcome: { outcome: 'selected', optionId: option.optionId } }
    return { outcome: { outcome: 'cancelled' } }
  })
  await api.connectWith(stream, async (agent) => {
    const init = await agent.request(methods.agent.initialize, {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
    })
    const { sessionId, configOptions } = await agent.request(methods.agent.session.new, {
      cwd,
      mcpServers: [],
    })
    if (model) {
      const option = configOptions?.find((o) => o.category === 'model')
      if (!option) throw Error('不支持模型切换')
      await agent.request(methods.agent.session.setConfigOption, {
        sessionId,
        configId: option.id,
        value: model,
      })
    }
    const result = await agent.request(methods.agent.session.prompt, {
      sessionId,
      prompt: [
        {
          type: 'text',
          text:
            'You may also return the edited image directly as an ACP image block. ' + editRequest + prompt,
        },
        ...(init.agentCapabilities?.promptCapabilities?.image
          ? [{ type: 'image' as const, mimeType: 'image/png', data: png.toString('base64') }]
          : []),
      ],
    })
    if (result.stopReason !== 'end_turn') throw Error('重画已中止')
  })
  return image
}

export async function runLocal(
  type: LocalTool,
  png: Buffer,
  prompt: string,
  model?: string,
  options?: ImageOptions,
) {
  const tool = localTools[type],
    command = await locateTool(type)
  if (!command) throw Error('未找到 ' + tool.command + '，请先安装并重启 Pix Opt')
  const cwd = await mkdtemp(join(tmpdir(), 'pix-opt-draw-'))
  try {
    await writeFile(join(cwd, 'input.png'), png, { mode: 0o600 })
    const [bin, ...prefix] = command
    const child = spawn(bin, [...prefix, ...invocation(type, model, options)], {
      cwd,
      windowsHide: true,
      timeout: 180000,
    })
    const done = once(child, 'close').catch(() => [-1])
    child.stderr.resume()
    child.stdin.on('error', () => {})
    try {
      if (type === 'codex-cli') return await codexImage(child, cwd, prompt, done)
      if (type === 'agy-acp') {
        const image = await acpImage(child, cwd, png, prompt, model)
        if (image) return image
      } else {
        child.stdout.resume()
        child.stdin.end(prompt)
        const [code] = await done
        if (code !== 0) throw Error('执行失败')
      }
      let file = join(cwd, 'result.png')
      if (type === 'gemini-cli') {
        const dir = join(cwd, 'nanobanana-output')
        const output = (await readdir(dir).catch(() => [])).find((f) => /\.(png|jpe?g)$/i.test(f))
        if (output && (await lstat(dir)).isDirectory()) file = join(dir, output)
      }
      if (!(await lstat(file)).isFile()) throw Error('无输出图片')
      return await input(file)
    } catch (err) {
      if (type === 'codex-cli') {
        if (err instanceof Error && err.message.startsWith('Codex CLI')) throw err
        throw Error('Codex CLI 的会话信息或图片无法读取，请检查本机输出。')
      }
      throw Error(tool.title + ' 未返回可用图片，请检查登录、模型与图像工具。' + tool.hint)
    } finally {
      if (child.exitCode === null) child.kill()
      await done
    }
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}
