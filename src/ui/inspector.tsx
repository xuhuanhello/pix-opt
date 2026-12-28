import { useState, useRef, useEffect, type ReactNode } from 'react'
import {
  Palette,
  SlidersHorizontal,
  ScanLine,
  Boxes,
  LockKeyhole,
  LockKeyholeOpen,
  Save,
  Import,
  Plus,
  Minus,
  Settings2,
  RefreshCcw,
  ArrowUpRight,
  LocateFixed,
  X,
  Check,
  ChevronDown,
} from 'lucide-react'
import { type Preset, defaults, parseStyle, type Report } from '../style'
import { type State, type Profile } from './bridge'
import { type Point } from './stage'

const cool = {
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
const styles = [defaults, cool, { ...defaults, name: '从图片提色', palette: [] }]
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="group">
      <h3>{title}</h3>
      {children}
    </section>
  )
}
function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="row">
      <span>{title}</span>
      {children}
    </div>
  )
}
function Modes({ items, value, change }: { items: string[][]; value: string; change: (s: string) => void }) {
  return (
    <div className="modes">
      {items.map(([id, label]) => (
        <button key={id} className={value === id ? 'on' : ''} onClick={() => change(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}
function NumberField({
  value,
  min,
  max,
  change,
  title,
}: {
  value: number
  min: number
  max: number
  change: (v: number) => void
  title: string
}) {
  return (
    <input
      className="number"
      type="number"
      key={value}
      aria-label={title}
      min={min}
      max={max}
      defaultValue={value}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      onBlur={(e) => {
        const n = Math.max(min, Math.min(max, Math.round(+e.target.value || value)))
        e.target.value = String(n)
        if (n !== value) change(n)
      }}
    />
  )
}
type Props = {
  state: State
  preview: ReactNode
  report?: Report
  color: string
  setColor: (c: string) => void
  change: (p: Partial<Preset>, resetEdits?: boolean) => void
  focus: (p: Point) => void
  saveStyle: (name: string) => void
  compare: (profile: Profile, prompt: string) => void
  busy: boolean
  model: boolean
  resetModel: () => void
  settings: () => void
  choice: string
  setChoice: (name: string) => void
  notify: (s: string) => void
}
export default function Inspector({
  state,
  report,
  preview,
  color,
  setColor,
  change,
  focus,
  saveStyle,
  compare,
  busy,
  model,
  resetModel,
  settings,
  choice,
  setChoice,
  notify,
}: Props) {
  const [tab, choose] = useState('style'),
    [save, saving] = useState(false),
    [name, rename] = useState(''),
    [collapsed, collapse] = useState(false)
  const [prompt, promptChange] = useState(
      '整理成清晰的像素美术，保持角色原姿态、构图和配色。外轮廓一格，保护眼睛和图案。',
    ),
    [confirm, setConfirm] = useState(false)
  const [filter, refine] = useState('all')
  const profile = state.profiles.find((p) => p.name === choice) ?? state.profiles[0]
  const file = useRef<HTMLInputElement>(null),
    custom = useRef<HTMLInputElement>(null)
  const p = state.settings,
    colors = state.report?.palette ?? p.palette,
    locked = p.locked.includes(color)
  const options = styles.some((s) => s.name === p.name) ? styles : [...styles, p]
  useEffect(() => {
    setConfirm(false)
  }, [choice, prompt, state.revision, profile?.version, tab])
  const items = report?.spots.filter((s) => filter === 'all' || s.kind === filter) || []
  function reset() {
    change({ ...defaults }, true)
  }
  return (
    <aside className={collapsed ? 'fold' : ''}>
      <nav>
        {(
          [
            ['style', '整理', SlidersHorizontal],
            ['check', '检查', ScanLine],
            ['api', '模型', Boxes],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            className={tab === id && !collapsed ? 'tab' : ''}
            onClick={() => {
              choose(id)
              collapse(false)
            }}
          >
            <Icon />
            {label}
          </button>
        ))}
        <button className="foldBtn" aria-label="收起或展开设置" onClick={() => collapse(!collapsed)}>
          <ChevronDown />
        </button>
      </nav>
      <div className="scroll" key={tab === 'api' ? tab + state.branches.length : tab}>
        {tab === 'style' &&
          (model ? (
            <div className="group">
              <p>模型结果沿用本地色卡和尺寸。</p>
              <button className="outline" onClick={resetModel}>
                回到本地整理
              </button>
            </div>
          ) : (
            <fieldset disabled={busy}>
              <div className="preset">
                <Palette />
                <select
                  aria-label="风格预设"
                  value={p.name}
                  onChange={(e) =>
                    change(
                      options.find((a) => a.name === e.target.value)!,
                      true,
                    )
                  }
                >
                  {options.map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                </select>
                <button
                  title="导入 JSON、HEX 或 GPL"
                  aria-label="导入预设"
                  onClick={() => file.current?.click()}
                >
                  <Import />
                </button>
                <button
                  title="保存类别预设"
                  aria-label="保存类别预设"
                  onClick={() => {
                    saving(!save)
                    rename(p.name)
                  }}
                >
                  <Save />
                </button>
                <button title="重置预设与单图修正" aria-label="重置" onClick={reset}>
                  <RefreshCcw />
                </button>
                <input
                  ref={file}
                  hidden
                  type="file"
                  accept=".json,.gpl,.hex,.txt"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f)
                      try {
                        if (f.size > 100000) throw Error('文件过大')
                        change(parseStyle(await f.text()), true)
                      } catch {
                        notify('预设无效，请检查格式和色数')
                      }
                  }}
                />
              </div>
              {save && (
                <div className="inset">
                  <input
                    aria-label="预设名称"
                    value={name}
                    onChange={(e) => rename(e.target.value)}
                    maxLength={64}
                  />
                  <button
                    className="primary"
                    disabled={!name.trim()}
                    onClick={() => {
                      saveStyle(name)
                      saving(false)
                    }}
                  >
                    保存
                  </button>
                </div>
              )}
              <Group title="像素网格">
                <Row title="采样">
                  <select
                    aria-label="采样"
                    value={p.grid}
                    onChange={(e) => change({ grid: e.target.value as Preset['grid'] }, true)}
                  >
                    <option value="auto">自动识别</option>
                    <option value="original">保留原格</option>
                    <option value="recover">恢复格线</option>
                    <option value="size">指定尺寸</option>
                  </select>
                </Row>
                {p.grid === 'size' && (
                  <Row title="画布">
                    <div className="pair">
                      <NumberField
                        value={p.width}
                        min={1}
                        max={2048}
                        title="宽"
                        change={(width) => change({ width }, true)}
                      />
                      ×
                      <NumberField
                        value={p.height}
                        min={1}
                        max={2048}
                        title="高"
                        change={(height) => change({ height }, true)}
                      />
                    </div>
                  </Row>
                )}
                <Row title="背景">
                  <Modes
                    value={p.background}
                    items={[
                      ['keep', '保留'],
                      ['edge', '边缘去底'],
                    ]}
                    change={(s) => change({ background: s as Preset['background'] })}
                  />
                </Row>
              </Group>
              <Group title="类别色卡">
                <Row title="色数上限">
                  <div className="range">
                    <input
                      key={p.maxColors}
                      aria-label="色数上限"
                      type="range"
                      min={2}
                      max={20}
                      defaultValue={p.maxColors}
                      onInput={(e) => {
                        e.currentTarget.nextElementSibling!.textContent = e.currentTarget.value
                      }}
                      onPointerUp={(e) => change({ maxColors: +e.currentTarget.value })}
                      onKeyUp={(e) => change({ maxColors: +e.currentTarget.value })}
                    />
                    <b>{p.maxColors}</b>
                  </div>
                </Row>
                <div className="swatches">
                  {colors.map((c) => (
                    <button
                      key={c}
                      aria-label={c}
                      className={c === color ? 'current' : ''}
                      title={c}
                      onClick={() => setColor(c)}
                      style={{ background: c, color: parseInt(c.slice(3, 5), 16) > 140 ? 'black' : 'white' }}
                    >
                      {p.locked.includes(c) ? <LockKeyhole /> : c === color ? <Check /> : null}
                    </button>
                  ))}
                </div>
                {colors.length > 0 && (
                  <div className="swatchEdit">
                    <label title="修改色值">
                      <span style={{ background: color }} />
                      {color}
                      <input
                        type="color"
                        value={color}
                        onChange={(e) => {
                          const n = e.target.value.toUpperCase()
                          change({
                            palette: colors.map((c) => (c === color ? n : c)),
                            locked: p.locked.map((c) => (c === color ? n : c)),
                          })
                        }}
                      />
                    </label>
                    <button
                      aria-label="锁定选中色"
                      title="锁定选中色"
                      className={locked ? 'active' : ''}
                      onClick={() =>
                        change({
                          locked: locked ? p.locked.filter((c) => c !== color) : [...p.locked, color],
                        })
                      }
                    >
                      {locked ? <LockKeyhole /> : <LockKeyholeOpen />}
                    </button>
                    <button
                      aria-label="移除选中色"
                      title="移除选中色"
                      disabled={colors.length < 3 || locked || (color === '#000000' && p.outline !== 'keep')}
                      onClick={() => change({ palette: colors.filter((c) => c !== color) })}
                    >
                      <Minus />
                    </button>
                    <button
                      aria-label="添加颜色"
                      title="添加颜色"
                      disabled={colors.length >= 20}
                      onClick={() => custom.current?.click()}
                    >
                      <Plus />
                    </button>
                    <input
                      ref={custom}
                      hidden
                      type="color"
                      defaultValue="#ffffff"
                      onChange={(e) => {
                        const n = e.target.value.toUpperCase()
                        change({
                          palette: [...colors, n],
                          maxColors: Math.max(colors.length + 1, p.maxColors),
                        })
                      }}
                    />
                  </div>
                )}
                <Row title="每面色阶">
                  <Modes
                    value={String(p.tones)}
                    items={[
                      ['1', '1'],
                      ['2', '2'],
                      ['3', '3'],
                    ]}
                    change={(v) => change({ tones: +v })}
                  />
                </Row>
              </Group>
              <Group title="轮廓与杂点">
                <Row title="描边">
                  <select
                    aria-label="描边"
                    value={p.outline}
                    onChange={(e) => change({ outline: e.target.value as Preset['outline'] })}
                  >
                    <option value="parts">外缘与接缝 · 1 px</option>
                    <option value="outer">仅外缘 · 1 px</option>
                    <option value="keep">保留原线</option>
                  </select>
                </Row>
                <Row title="去重描边">
                  <input
                    aria-label="去重描边"
                    type="checkbox"
                    checked={p.trimDouble}
                    disabled={p.outline === 'keep'}
                    onChange={(e) => change({ trimDouble: e.target.checked })}
                  />
                </Row>
                <Row title="孤立杂点">
                  <Modes
                    value={p.noise}
                    items={[
                      ['off', '关'],
                      ['review', '标记'],
                      ['clean', '清理'],
                    ]}
                    change={(s) => change({ noise: s as Preset['noise'] })}
                  />
                </Row>
                <details>
                  <summary>高级设置</summary>
                  <Row title="候选面积上限">
                    <NumberField
                      value={p.island}
                      min={1}
                      max={48}
                      title="面积"
                      change={(island) => change({ island })}
                    />
                  </Row>
                  <Row title="不透明阈值">
                    <NumberField
                      value={p.alpha}
                      min={1}
                      max={255}
                      title="不透明阈值"
                      change={(alpha) => change({ alpha })}
                    />
                  </Row>
                  {state.edits.length > 0 && (
                    <button className="outline" onClick={() => change({}, true)}>
                      清除 {state.edits.length} 格单图修正
                    </button>
                  )}
                </details>
              </Group>
            </fieldset>
          ))}
        {tab === 'check' &&
          (report ? (
            <>
              <Group title={report.grid}>
                <Row title="可见颜色">
                  <b>
                    {report.input.colors.toLocaleString()} → {report.output.colors}
                  </b>
                </Row>
                <Row title="半透明">
                  <b>{report.output.soft}</b>
                </Row>
                <Row title="外缘缺黑">
                  <b>
                    {report.output.missed} / {report.output.edge}
                  </b>
                </Row>
                <Row title="2 × 2 纯黑块">
                  <b>{report.output.solidBlack}</b>
                </Row>
                <Row title="去重描边">
                  <b>{report.trimmed} px</b>
                </Row>
                {report.steps.map((x) => (
                  <p key={x}>{x}</p>
                ))}
              </Group>
              {report.comparison && (
                <Group title={'对照 · ' + report.comparison.name}>
                  {report.comparison.sameSize ? (
                    <>
                      <Row title="轮廓差异">
                        <b>{report.comparison.mask} px</b>
                      </Row>
                      <Row title="重叠区异色">
                        <b>
                          {report.comparison.colors} / {report.comparison.overlap}
                        </b>
                      </Row>
                    </>
                  ) : (
                    <p>尺寸不同，仅供目视对比。</p>
                  )}
                </Group>
              )}
              <Group title={'疑点 ' + report.candidates + ' · 清理 ' + report.replaced}>
                <select aria-label="疑点筛选" value={filter} onChange={(e) => refine(e.target.value)}>
                  <option value="all">全部位置</option>
                  <option value="outlier">异色孤点</option>
                  <option value="detail">细节</option>
                  <option value="diagonal">斜接</option>
                  <option value="protected">受保护</option>
                </select>
                {items.map((s, i) => (
                  <button className="spot" key={i} onClick={() => focus({ x: s.x, y: s.y })}>
                    <i style={{ background: s.color }} />
                    {s.x}, {s.y}
                    <span>
                      {s.change
                        ? '已改'
                        : { outlier: '异色', diagonal: '斜接', protected: '保护', detail: '细节' }[
                            s.kind
                          ]}{' '}
                      · {s.area} px
                    </span>
                    <LocateFixed />
                  </button>
                ))}
                {!items.length && <p>没有匹配的疑点</p>}
              </Group>
            </>
          ) : (
            <p className="group">请先选择图片</p>
          ))}
        {tab === 'api' && (
          <>
            <section className="group preview-box">{preview}</section>
            <Group title="模型生成">
              {state.warning && <p>{state.warning}</p>}
              <div className={profile ? 'provider-line' : ''}>
                {profile && (
                  <select
                    aria-label="选择模型"
                    value={profile.name}
                    onChange={(e) => setChoice(e.target.value)}
                  >
                    {state.profiles.map((p) => (
                      <option key={p.name}>{p.name}</option>
                    ))}
                  </select>
                )}
                <button
                  className={profile ? '' : 'outline manage'}
                  title={profile ? '管理提供商' : '添加提供商'}
                  aria-label={profile ? '管理提供商' : '添加提供商'}
                  disabled={busy}
                  onClick={() => {
                    setConfirm(false)
                    settings()
                  }}
                >
                  <Settings2 />
                  {profile ? '管理' : '添加提供商'}
                </button>
              </div>
              {profile && (
                <>
                  <p className="model-id" title={profile.endpoint}>
                    {profile.model || profile.type} · {new URL(profile.endpoint).host}
                  </p>
                  <textarea
                    aria-label="提示词"
                    value={prompt}
                    maxLength={4000}
                    onChange={(e) => promptChange(e.target.value)}
                  />
                  {!profile.ready && <p>凭据不可用，请打开提供商设置。</p>}
                  {confirm ? (
                    <div className="confirm">
                      <p>
                        将发送 {state.source?.name} 和提示词至 {profile.endpoint}。服务商可能收费。
                      </p>
                      <div className="pair">
                        <button onClick={() => setConfirm(false)}>
                          <X />
                          取消
                        </button>
                        <button
                          className="primary"
                          disabled={busy}
                          onClick={() => {
                            setConfirm(false)
                            compare(profile, prompt)
                          }}
                        >
                          确认发送
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="primary wide"
                      disabled={
                        !state.source ||
                        !profile.ready ||
                        !prompt.trim() ||
                        busy ||
                        state.branches.length >= 5
                      }
                      onClick={() => setConfirm(true)}
                    >
                      {state.branches.length >= 5 ? '本轮已生成 5 份' : '生成对比图'}
                      <ArrowUpRight />
                    </button>
                  )}
                </>
              )}
              {state.branches.length > 0 && <p>修改原图、笔触或预设前请先导出。</p>}
            </Group>
          </>
        )}
      </div>
    </aside>
  )
}
