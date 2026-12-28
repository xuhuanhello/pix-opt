#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { resolve, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { batch, exportDir, style, workdir } from './jobs'
import { configPath, publicProviders } from './providers'
import { Session } from './workbench'
import { presetSchema, VERSION } from './style'

const help = [
  'Pix Opt ' + VERSION + '  ·  本机像素工作台',
  'node dist/cli.mjs <command> [input] [options]',
  '  serve [image] [--reference image] [--port 0]    打开工作台服务',
  '  analyze image | preview image [--out dir]      检查原图与预览',
  '  export image [--out dir]                       另存 PNG 与报告',
  '  preset image [--name class] [--out dir]        提取类别色卡和规则',
  '  batch folder --preset file --out dir           批处理同类素材',
  '  providers                                      列出本地模型配置',
  '  compare image --provider name --prompt text --allow-upload --out dir',
  '  --preset mech|auto|file.json|file.gpl|file.hex  --colors 2..20  --tones 1..3',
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
    more.length ||
    !['serve', 'analyze', 'preview', 'export', 'batch', 'preset', 'providers', 'compare'].includes(cmd)
  )
    throw Error('命令或参数无效。请使用 --help')
  const print = (o: unknown) => console.log(JSON.stringify(o, null, v.json ? undefined : 2))
  if (cmd === 'providers') {
    print({ config: configPath(), profiles: await publicProviders() })
    return
  }
  if (cmd !== 'serve' && !path) throw Error('缺少输入路径')
  const settings: any = await style(v.preset ?? (cmd === 'preset' ? 'auto' : undefined))
  for (const k of ['grid', 'outline', 'noise', 'background'] as const) if (v[k]) settings[k] = v[k]
  for (const k of ['colors', 'tones', 'alpha', 'island'] as const)
    if (v[k]) settings[k === 'colors' ? 'maxColors' : k] = Number(v[k])
  if (v['no-trim']) settings.trimDouble = false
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
    const candidate: any = await session.rpc({
      op: 'compare',
      revision,
      consent: true,
      provider: v.provider,
      endpoint: target.endpoint,
      profileVersion: target.version,
      prompt: v.prompt,
    })
    print({
      local: { ...(await session.export(revision, dir)), metrics: session.result!.report.output },
      candidate: {
        provider: target.name,
        ...(await session.export(revision, dir, candidate.key)),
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
