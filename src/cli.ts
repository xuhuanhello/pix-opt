#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { resolve, join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { batch, exportDir, input, style, workdir } from './jobs'
import { inspect } from './inspect'
import { prepareImages } from './commands'
import { catalog, installPackage, library, lookup, readEntry } from './library'
import { runAlgorithm } from './algorithm'
import { configPath, publicProviders } from './providers'
import { Session } from './workbench'
import { presetSchema, VERSION } from './style'

const help = [
  'Pix Opt ' + VERSION + '  ·  本机像素工作台',
  'node dist/cli.mjs <command> [input] [options]',
  '  serve [image] [--reference image] [--port 0]    打开工作台服务',
  '  serve [image] --session-file file               写入本机私有连接信息',
  '  canvas --session-file file [--ops file --revision n]  查看或批量编辑节点',
  '  nodes list | nodes check [folder | --id id] | nodes install folder',
  '  nodes save --session-file file --revision n --node node --id id --name name',
  '  nodes run --id id --input file [--reference file --mask png --params file.json] --allow-script [--out folder]',
  '  flows list|new|open|save|home|copy|rename|archive|restore --session-file file [--id id --name name --revision n]',
  '  inspect image --at x,y [--zoom 12 --span 32 --out dir]  局部像素网格',
  '  analyze image | preview image [--out dir]      检查原图与预览',
  '  export image [--out dir]                       另存 PNG 与报告',
  '  preset image [--name class] [--out dir]        提取类别色卡和规则',
  '  batch folder --preset file --out dir           批处理同类素材',
  '  providers                                      列出本地模型配置',
  '  compare image --provider name --prompt text --allow-upload --out dir',
  '  --preset mech|refine|auto|file.json|file.gpl|file.hex  --colors 2..20  --tones 1..3',
  '  --refine 收细接缝  --black-seams 使用纯黑内线',
  '  --grid auto|original|recover  --size 307x500  --alpha 1..255  --background keep|edge',
  '  --outline parts|outer|keep  --noise off|review|clean  --island 1..48  --no-trim',
  '  --edits file.json  --json  --help  --version',
].join('\n')
const str = { type: 'string' } as const,
  flag = { type: 'boolean' } as const
async function main() {
  const {
    positionals: [cmd, path, ...more],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { ...flag, short: 'h' },
      version: flag,
      json: flag,
      reference: str,
      port: str,
      'session-file': str,
      revision: str,
      ops: str,
      at: str,
      zoom: str,
      span: str,
      id: str,
      node: str,
      input: str,
      mask: str,
      params: str,
      'allow-script': flag,
      preset: str,
      colors: str,
      size: str,
      tones: str,
      alpha: str,
      grid: str,
      outline: str,
      background: str,
      island: str,
      noise: str,
      edits: str,
      out: str,
      name: str,
      'no-trim': flag,
      refine: flag,
      'black-seams': flag,
      provider: str,
      prompt: str,
      'allow-upload': flag,
    },
  })
  if (v.version) {
    console.log(VERSION)
    return
  }
  if (v.help || !cmd || cmd === 'help') {
    console.log(help)
    return
  }
  if (
    more.length > (cmd === 'nodes' && (path === 'check' || path === 'install') ? 1 : 0) ||
    ![
      'serve',
      'inspect',
      'canvas',
      'nodes',
      'flows',
      'analyze',
      'preview',
      'export',
      'batch',
      'preset',
      'providers',
      'compare',
    ].includes(cmd)
  )
    throw Error('命令或参数无效。请使用 --help')
  const print = (o: unknown) => console.log(JSON.stringify(o, null, v.json ? undefined : 2))
  if (cmd === 'nodes' && path !== 'save') {
    if (path === 'install') {
      if (!more[0]) throw Error('请指定节点文件夹')
      print(await installPackage(more[0]))
    } else if (path === 'check' && more[0]) print(await readEntry(resolve(more[0])))
    else if (path === 'run') {
      const entry = lookup(await library(), v.id)
      if ('node' in entry) throw Error('模板请用 canvas addTemplate')
      if (!v.input) throw Error('缺少 --input')
      const files = [await input(v.input)]
      if (v.reference) files.push(await input(v.reference))
      const result = await runAlgorithm(
        entry,
        files,
        v.mask ? await input(v.mask) : undefined,
        v.params ? JSON.parse((await readFile(v.params, 'utf8')).replace(/^\uFEFF/, '')) : {},
        !!v['allow-script'],
      )
      if (result.image) {
        const dir = resolve(v.out || exportDir())
        await mkdir(dir, { recursive: true })
        const file = join(dir, entry.id + '-' + Date.now() + '.png')
        await writeFile(file, result.image, { flag: 'wx' })
        print({ path: file })
      } else print(result)
    } else print(await catalog(path || 'list', v.id))
    return
  }
  if (cmd === 'canvas' || cmd === 'flows' || cmd === 'nodes') {
    if (!v['session-file']) throw Error('缺少 --session-file')
    const json = async (file: string) => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
    const { url } = await json(v['session-file'])
    if (!/^http:\/\/127\.0\.0\.1:\d+\/r\/[a-f0-9]+\/$/.test(url)) throw Error('无效的本机工作台地址')
    const call = async (request: object) => {
      const response = await fetch(url + 'rpc', {
        method: 'POST',
        redirect: 'error',
        headers: { origin: new URL(url).origin, 'content-type': 'application/json' },
        body: JSON.stringify(request),
      })
      const data = await response.json()
      if (!response.ok) throw Error(data.error)
      return data
    }
    const ops = v.ops
      ? await prepareImages(await json(v.ops), (file) => call({ op: 'asset', file }))
      : undefined
    print(
      await call({
        op: cmd === 'nodes' ? 'saveTemplate' : cmd,
        node: v.node,
        name: v.name,
        revision: v.revision === undefined ? undefined : Number(v.revision),
        ops,
        action: path || 'list',
        id: v.id,
        title: v.name,
      }),
    )
    return
  }
  if (cmd === 'providers') {
    print({ config: configPath(), profiles: await publicProviders() })
    return
  }
  if (cmd !== 'serve' && !path) throw Error('缺少输入路径')
  if (cmd === 'inspect') {
    if (!v.at || !/^\d+,\d+$/.test(v.at)) throw Error('请指定 --at x,y')
    const [x, y] = v.at.split(',').map(Number)
    const { area, png } = inspect(await input(path!), {
      x,
      y,
      zoom: Number(v.zoom ?? 12),
      span: Number(v.span ?? 32),
    })
    const dir = resolve(v.out || exportDir())
    await mkdir(dir, { recursive: true })
    const file = join(dir, 'grid-' + x + '-' + y + '-' + Date.now() + '.png')
    await writeFile(file, png, { flag: 'wx' })
    print({ file, ...area })
    return
  }
  const settings: any = await style(v.preset ?? (cmd === 'preset' ? 'auto' : undefined))
  for (const k of ['grid', 'outline', 'noise', 'background'] as const) if (v[k]) settings[k] = v[k]
  for (const k of ['colors', 'tones', 'alpha', 'island'] as const)
    if (v[k]) settings[k === 'colors' ? 'maxColors' : k] = Number(v[k])
  if (v['no-trim']) settings.trimDouble = false
  if (v.refine) settings.refine = true
  if (v['black-seams']) settings.blackSeams = true
  if (v.size) {
    const match = v.size.match(/^(\d+)[x×](\d+)$/i)
    if (!match) throw Error('请用 宽x高 指定画布尺寸')
    Object.assign(settings, { grid: 'size', width: Number(match[1]), height: Number(match[2]) })
  }
  const p = presetSchema.parse(settings)
  const dir = resolve(v.out || exportDir())
  if (cmd === 'batch') {
    if (v.edits) throw Error('请勿在批处理里复用单图修正')
    if (!p.palette.length) throw Error('请先用 preset 提取类别色卡')
    const result = await batch(path!, dir, p)
    print(result)
    if (result.failed) process.exitCode = 2
    return
  }
  const session = new Session()
  const edits = v.edits ? JSON.parse((await readFile(v.edits, 'utf8')).replace(/^\uFEFF/, '')) : []
  await session.load(path, v.reference, p, edits.edits ?? edits)
  if (cmd === 'serve') {
    const url = await session.serve(Number(v.port || 0))
    if (v['session-file']) {
      try {
        await writeFile(v['session-file'], JSON.stringify({ url, session: session.id }), {
          mode: 0o600,
          flag: 'wx',
        })
      } catch (e) {
        session.close()
        throw e
      }
    }
    if (v.json) print({ url, session: session.id })
    else console.log(url)
    return
  }
  const revision = session.revision
  if (cmd === 'preset') {
    const file = await session.saveStyle(revision, v.out ? dir : join(workdir(), 'presets'), v.name)
    print({ path: file, palette: session.result!.report.palette })
    return
  }
  if (cmd === 'compare') {
    if (!v['allow-upload'] || !v.provider || !v.prompt)
      throw Error('请提供 --provider、--prompt，并使用 --allow-upload 确认发送图片')
    const target = (await publicProviders()).find((p) => p.name === v.provider)
    if (!target) throw Error('找不到模型配置')
    const candidate = await session.redraw({
      provider: v.provider,
      endpoint: target.endpoint,
      profileVersion: target.version,
      prompt: v.prompt,
    })
    print({
      local: { ...(await session.export(session.revision, dir)), metrics: session.result!.report.output },
      candidate: {
        provider: target.name,
        ...(await session.export(session.revision, dir, candidate.id)),
        metrics: candidate.report.output,
      },
    })
    return
  }
  const written =
    cmd === 'export' || (cmd === 'preview' && v.out) ? await session.export(revision, dir) : undefined
  const report = session.result!.report
  if (v.json) {
    print({ file: session.source!.name, ...report, files: written })
    return
  }
  const line = (x: typeof report.input) =>
    x.width + ' × ' + x.height + '   ' + x.colors + ' 色   ' + x.soft + ' 半透明'
  console.log(session.source!.name, '·', line(report.input), '→', line(report.output))
  console.log(
    report.grid,
    '·',
    report.ms + ' ms',
    '·',
    report.replaced + ' 处已清理',
    '·',
    report.candidates + ' 处候选',
  )
  for (const note of report.steps) console.log(note)
  if (written) console.log(written.path + '\n' + written.report)
}
main().catch((err) => {
  const error = (err.issues?.[0]?.message || err.message || String(err)).slice(0, 500)
  console.error(process.argv.includes('--json') ? JSON.stringify({ error }) : error)
  process.exitCode = 1
})
