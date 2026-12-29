import { useRef, useState, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  Columns2,
  Import,
  LockKeyhole,
  LockKeyholeOpen,
  Minus,
  Plus,
  RotateCcw,
  Save,
} from 'lucide-react'
import { Picture } from './pictures'
import { defaults, refined, parseStyle, type Preset } from '../style'
import { retune, type Of, type View } from '../graph'
import { ColorInput, Group, Modes, NumberField, Row } from './controls'

const cool: Preset = {
  ...defaults,
  name: '冷灰内线',
  palette: [
    '#000000',
    '#17171D',
    '#282931',
    '#373841',
    '#4A4B55',
    '#60616B',
    '#797983',
    '#9696A0',
    '#BDBCC1',
    '#673923',
    '#935126',
    '#BC6C2B',
    '#FFB633',
    '#FFD561',
    '#FFEB95',
    '#FFF4B6',
  ],
}
const builtin: { preset: Preset; purpose: string }[] = [
  { preset: { ...defaults, name: '从图片提色', palette: [] }, purpose: '保留角色主色，合并相近颜色' },
  { preset: defaults, purpose: '统一黄黑装甲，强化明暗对比' },
  { preset: refined, purpose: '收细粗接缝，保留大块暗面和眼灯' },
  { preset: cool, purpose: '用深灰区分接缝，保留金属层次' },
]

export function Panel({
  title,
  icon,
  folded,
  fold,
  children,
}: {
  title: string
  icon: ReactNode
  folded: boolean
  fold: (v: boolean) => void
  children: ReactNode
}) {
  return (
    <aside className={folded ? 'panel folded' : 'panel'} data-ui aria-label={title}>
      <button className="panel-head" aria-expanded={!folded} onClick={() => fold(!folded)}>
        {icon}
        <b>{title}</b>
        <ChevronDown />
      </button>
      {!folded && <div className="scroll">{children}</div>}
    </aside>
  )
}

type TidyProps = {
  node: Of<'tidy'>
  view?: View
  presets: Preset[]
  source?: View
  compare: () => void
  change: (edit: (node: Of<'tidy'>) => Of<'tidy'>, label?: string) => void
  saveStyle: (name: string) => void
  edit: (spot?: number) => void
  notify: (s: string) => void
}
export function TidyPanel({
  node,
  view,
  source,
  compare,
  presets,
  change,
  saveStyle,
  edit,
  notify,
}: TidyProps) {
  const p = node.settings,
    report = view?.report
  // The rule wins over the last result, so a change shows before the picture catches up.
  const colors = p.palette.length ? p.palette : (report?.palette ?? [])
  const [chosen, choose] = useState(''),
    [naming, name] = useState<string>()
  const file = useRef<HTMLInputElement>(null)
  const color = colors.includes(chosen) ? chosen : colors[0],
    locked = p.locked.includes(color)
  const set = (patch: Partial<Preset>, label?: string) => {
    const lost = node.edits.length - retune(node, patch).edits.length
    if (lost) notify('网格或颜色变了，' + lost + ' 格手工修改已清掉，可以撤销')
    change((n) => retune(n, patch), label)
  }
  const styles = presets.filter((s) => !builtin.some((b) => b.preset.name === s.name))
  const custom = !builtin.some((b) => b.preset.name === p.name)
  function recolor(to: string) {
    if (to === color || colors.includes(to)) return
    const swap = (c: string) => (c === color ? to : c)
    choose(to)
    change((n) => ({
      ...n,
      settings: { ...n.settings, palette: colors.map(swap), locked: n.settings.locked.map(swap) },
      edits: n.edits.map((e) => (e.color === color ? { ...e, color: to } : e)),
    }))
  }
  return (
    <>
      <Group
        title={
          <span className="style-tools">
            整理风格
            <span className="spacer" />
            <button title="导入 JSON、HEX 或 GPL" aria-label="导入预设" onClick={() => file.current?.click()}>
              <Import />
            </button>
            <button
              title="把当前设置存成预设"
              aria-label="保存预设"
              aria-expanded={naming !== undefined}
              onClick={() => name(naming === undefined ? p.name : undefined)}
            >
              <Save />
            </button>
            <button title="恢复默认设置" aria-label="恢复默认设置" onClick={() => set(defaults)}>
              <RotateCcw />
            </button>
          </span>
        }
      >
        <div className="style-list" role="group" aria-label="风格预设">
          {builtin.map(({ preset, purpose }) => (
            <button
              key={preset.name}
              aria-pressed={p.name === preset.name}
              onClick={() =>
                set({
                  ...preset,
                  grid: p.grid,
                  width: p.width,
                  height: p.height,
                  background: p.background,
                  alpha: p.alpha,
                })
              }
            >
              <span className="style-sample" aria-hidden="true">
                {preset.palette.length ? (
                  preset.palette.map((c) => <i key={c} style={{ background: c }} />)
                ) : (
                  <Picture of={source?.image} />
                )}
              </span>
              <span>
                <b>{preset.name}</b>
                {preset.palette.length > 0 && <em>{preset.palette.length} 色</em>}
                <small>{purpose}</small>
              </span>
              {p.name === preset.name && <Check />}
            </button>
          ))}
        </div>
        {(custom || styles.length > 0) && (
          <select
            className="saved-style"
            aria-label="已保存的预设"
            value={custom ? p.name : ''}
            onChange={(e) => {
              const next = styles.find((s) => s.name === e.target.value)
              if (next) set(next)
            }}
          >
            <option value="" disabled>
              使用已保存的预设
            </option>
            {custom && !styles.some((s) => s.name === p.name) && <option>{p.name}</option>}
            {styles.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
        )}
        <button
          className="style-preview"
          disabled={!source?.image || view?.state !== 'ready'}
          onClick={compare}
        >
          <Columns2 />
          预览整理前后
          {report && (
            <span>
              {report.input.colors.toLocaleString()} → {report.output.colors} 色
            </span>
          )}
        </button>
        <input
          ref={file}
          hidden
          type="file"
          accept=".json,.gpl,.hex,.txt"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            try {
              if (f.size > 100000) throw Error('文件过大')
              set(parseStyle(await f.text()))
            } catch {
              notify('预设无效，请检查格式和色数')
            }
          }}
        />
        {naming !== undefined && (
          <form
            className="line"
            onSubmit={(e) => {
              e.preventDefault()
              if (!naming.trim()) return
              saveStyle(naming.trim())
              name(undefined)
            }}
          >
            <input
              autoFocus
              aria-label="预设名称"
              value={naming}
              maxLength={64}
              onChange={(e) => name(e.target.value)}
            />
            <button className="primary" disabled={!naming.trim()}>
              保存
            </button>
          </form>
        )}
      </Group>
      <Group title="像素网格">
        <Row title="对齐方式">
          <select
            aria-label="对齐方式"
            value={p.grid}
            onChange={(e) => set({ grid: e.target.value as Preset['grid'] })}
          >
            <option value="auto">自动识别</option>
            <option value="original">保留原格</option>
            <option value="recover">恢复格线</option>
            <option value="size">指定尺寸</option>
          </select>
        </Row>
        {p.grid === 'size' && (
          <Row title="宽 × 高">
            <div className="pair">
              <NumberField title="宽" value={p.width} min={1} max={2048} change={(width) => set({ width })} />
              ×
              <NumberField
                title="高"
                value={p.height}
                min={1}
                max={2048}
                change={(height) => set({ height })}
              />
            </div>
          </Row>
        )}
        <Row title="白底" hint="从图片边缘开始去掉白色背景">
          <Modes
            label="白底"
            value={p.background}
            items={[
              ['keep', '保留'],
              ['edge', '去掉'],
            ]}
            change={(background) => set({ background })}
          />
        </Row>
      </Group>
      <Group title="颜色">
        <Row title="最多颜色">
          <div className="range">
            <input
              aria-label="最多颜色"
              type="range"
              min={2}
              max={20}
              value={p.maxColors}
              onChange={(e) => set({ maxColors: +e.target.value }, 'colors' + node.id)}
            />
            <b>{p.maxColors}</b>
          </div>
        </Row>
        <div className="swatches">
          {colors.map((c) => (
            <button
              key={c}
              aria-label={c + (p.locked.includes(c) ? ' 已锁定' : '')}
              aria-pressed={c === color}
              title={c}
              onClick={() => choose(c)}
              style={{ background: c, color: parseInt(c.slice(3, 5), 16) > 140 ? 'black' : 'white' }}
            >
              {p.locked.includes(c) ? <LockKeyhole /> : c === color ? <Check /> : null}
            </button>
          ))}
        </div>
        {color && (
          <div className="line swatch-edit">
            <label title="点击换成别的颜色">
              <ColorInput value={color} label={'修改 ' + color} commit={recolor} />
              {color}
            </label>
            <button
              title={locked ? '解除锁定' : '锁定这个颜色，整理时一定保留'}
              aria-label={locked ? '解除锁定' : '锁定颜色'}
              aria-pressed={locked}
              onClick={() =>
                set({ locked: locked ? p.locked.filter((c) => c !== color) : [...p.locked, color] })
              }
            >
              {locked ? <LockKeyhole /> : <LockKeyholeOpen />}
            </button>
            <button
              title="从色卡移除"
              aria-label="从色卡移除"
              disabled={colors.length < 3 || locked || (color === '#000000' && p.outline !== 'keep')}
              onClick={() => set({ palette: colors.filter((c) => c !== color) })}
            >
              <Minus />
            </button>
            <label className="add" title="添加颜色">
              <Plus />
              <ColorInput
                value="#FFFFFF"
                label="添加颜色"
                commit={(c) => {
                  if (colors.includes(c) || colors.length >= 20) return
                  choose(c)
                  set({ palette: [...colors, c], maxColors: Math.max(colors.length + 1, p.maxColors) })
                }}
              />
            </label>
          </div>
        )}
        <Row title="明暗层数" hint="每个色块最多分几阶明暗">
          <Modes<string>
            label="明暗层数"
            value={String(p.tones)}
            items={[
              ['1', '1'],
              ['2', '2'],
              ['3', '3'],
            ]}
            change={(v) => set({ tones: +v })}
          />
        </Row>
      </Group>
      <Group title="描边与杂点">
        <Row title="描边范围">
          <select
            aria-label="黑色描边"
            value={p.outline}
            onChange={(e) => set({ outline: e.target.value as Preset['outline'] })}
          >
            <option value="parts">外缘和部件接缝</option>
            <option value="outer">只描外缘</option>
            <option value="keep">不改原线</option>
          </select>
        </Row>
        {p.outline === 'parts' && (
          <>
            <Row title="接缝颜色">
              <Modes
                label="接缝颜色"
                value={p.blackSeams ? 'black' : 'auto'}
                items={[
                  ['auto', '随材质'],
                  ['black', '纯黑'],
                ]}
                change={(v) => set({ blackSeams: v === 'black' })}
              />
            </Row>
            <Row title="收细接缝">
              <input
                type="checkbox"
                aria-label="收细接缝"
                checked={p.refine || p.blackSeams}
                disabled={p.blackSeams}
                onChange={(e) => set({ refine: e.target.checked })}
              />
            </Row>
          </>
        )}
        <Row title="合并双层描边" hint="外圈有两层深色线时只留一层">
          <input
            aria-label="合并双层描边"
            type="checkbox"
            checked={p.trimDouble}
            disabled={p.outline === 'keep'}
            onChange={(e) => set({ trimDouble: e.target.checked })}
          />
        </Row>
        <Row title="孤立杂点">
          <Modes
            label="孤立杂点"
            value={p.noise}
            items={[
              ['off', '不管'],
              ['review', '标出'],
              ['clean', '清理'],
            ]}
            change={(noise) => set({ noise })}
          />
        </Row>
        <details>
          <summary>高级</summary>
          <Row title="色块面积上限" hint="只检查不超过这么多格的小色块">
            <NumberField
              title="色块面积上限"
              value={p.island}
              min={1}
              max={48}
              change={(island) => set({ island })}
            />
          </Row>
          <Row title="不透明阈值" hint="透明度低于它的像素当作透明">
            <NumberField
              title="不透明阈值"
              value={p.alpha}
              min={1}
              max={255}
              change={(alpha) => set({ alpha })}
            />
          </Row>
        </details>
      </Group>
      {(report || node.edits.length > 0) && (
        <Group title="检查结果">
          {node.edits.length > 0 && (
            <Row title={'手工修改 ' + node.edits.length + ' 格'}>
              <button className="text" onClick={() => change((n) => ({ ...n, edits: [] }))}>
                全部清掉
              </button>
            </Row>
          )}
          {report && (
            <>
              <Row title="颜色数">
                <b>
                  {report.input.colors.toLocaleString()} → {report.output.colors}
                </b>
              </Row>
              <Row title="孤立色点" hint="相邻八格内没有同色的像素，也可能是刻意保留的高光">
                <b>
                  {report.input.isolated.toLocaleString()} → {report.output.isolated.toLocaleString()}
                </b>
              </Row>
              {report.output.missed > 0 && (
                <Row title="外缘缺黑边">
                  <b>
                    {report.output.missed} / {report.output.edge}
                  </b>
                </Row>
              )}
              {report.output.solidBlack > 0 && (
                <Row title="2 × 2 纯黑块">
                  <b>{report.output.solidBlack}</b>
                </Row>
              )}
              <p>{[report.grid, ...report.steps].join('。')}</p>
              {report.replaced > 0 && (
                <Row title="已清理异色">
                  <b>{report.replaced} 处</b>
                </Row>
              )}
              {report.spots.slice(0, 5).map((s, i) => (
                <button className="spot" key={i} onClick={() => edit(i)} title={s.color + ' → ' + s.change}>
                  <i style={{ background: s.color }} />→ <i style={{ background: s.change }} />
                  {s.x}, {s.y}
                  <span>{s.area} 格</span>
                </button>
              ))}
              {report.spots.length > 5 && (
                <button className="outline" onClick={() => edit(0)}>
                  逐个查看 {report.spots.length} 处建议
                </button>
              )}
            </>
          )}
        </Group>
      )}
    </>
  )
}
