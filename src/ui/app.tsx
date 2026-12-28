import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import {
  FolderOpen,
  Undo2,
  Redo2,
  Download,
  ImagePlus,
  X,
  Layers,
  RefreshCcw,
  LoaderCircle,
} from 'lucide-react'
import { type Edit, type Preset, type Result } from '../style'
import { Stage, type Point } from './stage'
import Inspector from './inspector'
import { start, rpc, context, fileData, type Profile, type Source, type State } from './bridge'

type Step = { settings: Preset; edits: Edit[] }
function Workbench() {
  const [state, set] = useState<State>(),
    [busy, pending] = useState('连接中'),
    [toast, notify] = useState('')
  const [point, select] = useState<Point>(),
    [focus, jump] = useState<Point>(),
    [color, pick] = useState('#FFB633')
  const [side, source] = useState('original'),
    [branch, switchTo] = useState(''),
    [queue, files] = useState<File[]>([])
  const [over, hover] = useState(false)
  const picker = useRef<HTMLInputElement>(null),
    refFile = useRef<HTMLInputElement>(null)
  const past = useRef<Step[]>([]),
    future = useRef<Step[]>([])
  const active = useRef(false),
    rev = useRef(-1)
  const current = state?.branches.find((b) => b.key === branch)
  const result =
    current ?? (state?.png && state.report ? { png: state.png, report: state.report } : undefined)
  const r = result?.report
  function assign(s: State) {
    rev.current = s.revision
    set(s)
    context(s)
    const pal = s.report?.palette ?? s.settings.palette
    pick((old) => (pal.includes(old) ? old : pal[0] || '#000000'))
  }
  function clear() {
    past.current = []
    future.current = []
    switchTo('')
  }
  async function task(label: string, fn: () => Promise<void>) {
    if (active.current) return
    active.current = true
    pending(label)
    notify('')
    try {
      await fn()
    } catch (e: any) {
      notify(e.message || '处理失败')
    } finally {
      active.current = false
      pending('')
    }
  }
  const sync = () =>
    task('同步中', async () => {
      const s = (await rpc({ op: 'init' })) as State
      if (rev.current !== s.revision) {
        clear()
        files([])
        source('original')
      }
      assign(s)
    })
  useEffect(() => {
    start(sync, (msg) => {
      notify(msg)
      pending('')
    })
    const t = setInterval(async () => {
      if (document.hidden || active.current || rev.current < 0) return
      try {
        const v = await rpc({ op: 'version' })
        if (v.revision !== rev.current && !active.current) void sync()
      } catch {}
    }, 2300)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (state) {
      const t = setTimeout(() => context(state, point), 220)
      return () => clearTimeout(t)
    }
  }, [point, state?.revision])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'z' &&
        !/INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName)
      ) {
        e.preventDefault()
        undo(e.shiftKey)
      }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })
  const render = async (step: Step, extra?: { source?: Source; ref?: Source | null }) => {
    const d = await rpc({ op: 'render', revision: state!.revision, ...step, ...extra })
    assign({ ...state!, ...d, ...extra, branches: [] })
    switchTo('')
    if (side === 'local') source('original')
  }
  const step = (): Step => ({ settings: state!.settings, edits: state!.edits })
  function edit(p: Partial<Preset>, reset = false, stroke: Edit[] = []) {
    if (!state) return
    const edits = reset ? [] : [...state.edits, ...stroke]
    void task('整理中', async () => {
      await render({ settings: { ...state.settings, ...p }, edits })
      past.current.push(step())
      if (past.current.length > 35) past.current.shift()
      future.current = []
    })
  }
  function undo(redo = false) {
    const from = redo ? future : past,
      to = redo ? past : future
    if (!from.current.length) return
    void task('整理中', async () => {
      await render(from.current.at(-1)!)
      from.current.pop()
      to.current.push(step())
    })
  }
  function open(list: File[], ref = false, keep = false) {
    if (!list.length || !state) return
    void task('读取中', async () => {
      const file = await fileData(list[0])
      if (ref) {
        await render(step(), { ref: file })
        source('ref')
      } else {
        await render({ settings: state.settings, edits: [] }, { source: file, ref: null })
        if (!keep) files(list)
        clear()
        source('original')
      }
    })
  }
  function save() {
    void task('导出中', async () => {
      const out = await rpc({ op: 'save', branch: current?.key, revision: state!.revision })
      notify('已保存 PNG 和报告 · ' + out.path)
    })
  }
  function batch() {
    void task('批量导出', async () => {
      let n = 0
      const errors = []
      for (const f of queue) {
        pending('导出 ' + ++n + ' / ' + queue.length)
        try {
          await rpc({
            op: 'batch',
            revision: state!.revision,
            source: await fileData(f),
            settings: { ...state!.settings, palette: state!.report!.palette },
          })
        } catch (err: any) {
          errors.push(f.name + ' ' + err.message)
        }
      }
      notify(
        '共导出 ' +
          (n - errors.length) +
          ' 张到 ' +
          state!.output +
          (errors.length ? '。失败 ' + errors.length + ' 张，' + errors[0] : ''),
      )
    })
  }
  function compare(profile: Profile, prompt: string) {
    void task('等待模型', async () => {
      const b = await rpc({
        op: 'compare',
        revision: state!.revision,
        provider: profile.name,
        endpoint: profile.endpoint,
        prompt,
        consent: true,
      })
      set({ ...state!, branches: [...state!.branches, b] })
      switchTo(b.key)
      source('local')
    })
  }
  if (!state)
    return (
      <main className="boot">
        <div className="logo" />
        Pix Opt<span>{toast || busy}</span>
        <button onClick={sync}>
          <RefreshCcw />
          重新连接
        </button>
      </main>
    )
  const load = () => picker.current?.click()
  const back = () => {
    switchTo('')
    source('original')
  }
  return (
    <main
      onDragOver={(e) => {
        e.preventDefault()
        hover(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) hover(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        hover(false)
        open([...e.dataTransfer.files])
      }}
    >
      <input
        hidden
        type="file"
        multiple
        accept="image/png,image/jpeg"
        ref={picker}
        onChange={(e) => {
          open([...(e.target.files || [])])
          e.target.value = ''
        }}
      />
      <input
        hidden
        type="file"
        accept="image/png,image/jpeg"
        ref={refFile}
        onChange={(e) => {
          open([...(e.target.files || [])], true)
          e.target.value = ''
        }}
      />
      <header>
        <div className="branding">
          <div className="logo" />
          <strong className="ts-title">Pix Opt</strong>
        </div>
        <em />
        <button title="导入图片，可多选" aria-label="打开图片" onClick={load} disabled={!!busy}>
          <FolderOpen />
          <span>打开</span>
        </button>
        {queue.length > 1 ? (
          <select
            className="file"
            aria-label="当前图片"
            value={state.source?.name}
            disabled={!!busy}
            onChange={(e) => open([queue[e.target.selectedIndex]], false, true)}
          >
            {queue.map((f, i) => (
              <option key={i}>{f.name}</option>
            ))}
          </select>
        ) : (
          <strong className="file" title={state.source?.name}>
            {state.source?.name || ''}
          </strong>
        )}
        <div className="spacer" />
        <button
          title="撤销 Ctrl Z"
          aria-label="撤销"
          onClick={() => undo()}
          disabled={!!busy || !past.current.length}
        >
          <Undo2 />
        </button>
        <button
          title="重做 Ctrl Shift Z"
          aria-label="重做"
          onClick={() => undo(true)}
          disabled={!!busy || !future.current.length}
        >
          <Redo2 />
        </button>
        <em />
        {queue.length > 1 && (
          <button disabled={!!busy || !result} onClick={batch} title="按当前色卡批处理，不含单图修正">
            <Layers />
            {queue.length} 张
          </button>
        )}
        <button
          className="primary ts-button"
          title={'导出到 ' + state.output}
          disabled={!!busy || !result}
          onClick={save}
        >
          <Download />
          导出<span> PNG</span>
        </button>
      </header>
      <div className="desk">
        <div className="working">
          <div className="bar">
            <span>对照</span>
            <select value={side} aria-label="对照图" onChange={(e) => source(e.target.value)}>
              <option value="original">{state.source?.name || '原图'}</option>
              {state.ref && <option value="ref">{state.ref.name}</option>}
              {current && <option value="local">本地整理</option>}
            </select>
            <button
              title="加载参考图"
              aria-label="加载参考图"
              disabled={!result || !!busy}
              onClick={() => refFile.current?.click()}
            >
              <ImagePlus />
            </button>
            <div className="spacer" />
            <i className="dot" />
            {state.branches.length ? (
              <select
                value={branch}
                aria-label="结果版本"
                onChange={(e) => {
                  if (e.target.value) switchTo(e.target.value)
                  else back()
                }}
              >
                <option value="">本地整理</option>
                {state.branches.map((b, i) => (
                  <option key={b.key} value={b.key}>
                    {b.name} · {i + 1}
                  </option>
                ))}
              </select>
            ) : (
              <strong>本地整理</strong>
            )}
          </div>
          <Stage
            state={state}
            result={result}
            source={side}
            readOnly={!!current}
            point={point}
            focus={focus}
            color={color}
            open={load}
            select={select}
            paint={(actions) => edit({}, false, actions)}
            pick={pick}
            busy={!!busy}
          />
          <footer>
            {r ? (
              <>
                <b>
                  {r.output.width} × {r.output.height}
                </b>
                <em />
                {r.output.colors} 色<em />
                <span>{r.output.soft ? '半透明' : '硬边'}</span>
                <div className="spacer" />
                {busy ? (
                  <>
                    <LoaderCircle className="spin" />
                    {busy}
                  </>
                ) : (
                  <>{r.ms} ms</>
                )}
              </>
            ) : (
              busy || '等待导入'
            )}
          </footer>
        </div>
        <Inspector
          state={state}
          report={r}
          color={color}
          setColor={pick}
          change={edit}
          focus={jump}
          saveStyle={(name) =>
            void task('保存中', async () => {
              const out = await rpc({ op: 'preset', revision: state.revision, name })
              notify('预设已保存 · ' + out.path)
            })
          }
          compare={compare}
          busy={!!busy}
          model={!!current}
          resetModel={back}
          refresh={sync}
          notify={notify}
        />
      </div>
      {over && <div className="drop">松开以导入图片</div>}
      {toast && (
        <div role="status" className="toast float">
          {toast}
          <button aria-label="关闭提示" onClick={() => notify('')}>
            <X />
          </button>
        </div>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Workbench />)
