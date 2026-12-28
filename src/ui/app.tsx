import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import {
  FolderOpen,
  Undo2,
  Redo2,
  Download,
  Settings2,
  X,
  Layers,
  RefreshCcw,
  LoaderCircle,
} from 'lucide-react'
import { type Edit, type Preset, type Result } from '../style'
import { PreviewPanel } from './comparison'
import ProviderSettings from './settings'
import { Stage, type Point, type View } from './stage'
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
  const [view, setView] = useState<View>('after')
  const [bg, setBg] = useState(0),
    [swapped, swap] = useState(false)
  const [settingsOpen, showSettings] = useState(false)
  const [choice, setChoice] = useState('')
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
        source(s.ref ? 'ref' : 'original')
        setView(s.ref ? 'split' : 'after')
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
        !document.querySelector('dialog[open]') &&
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
    if (!['original', 'ref'].includes(side)) source(state!.ref ? 'ref' : 'original')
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
        const data = await rpc({ op: 'reference', revision: state.revision, ref: file })
        assign({
          ...state,
          revision: data.revision,
          report: data.report,
          ref: file,
          branches: state.branches.map((b, i) => ({
            ...b,
            report: { ...b.report, comparison: data.comparisons[i] },
          })),
        })
        source('ref')
        setView('split')
      } else {
        await render({ settings: state.settings, edits: [] }, { source: file, ref: null })
        if (!keep) files(list)
        clear()
        source('original')
        setView('after')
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
        profileVersion: profile.version,
        prompt,
        consent: true,
      })
      set({ ...state!, branches: [...state!.branches, b] })
      switchTo(b.key)
      source('local')
      swap(false)
      setView('split')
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
    if (side === 'local') source(state.ref ? 'ref' : 'original')
    setView('after')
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
        if (!document.querySelector('dialog[open]')) open([...e.dataTransfer.files])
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
        <button
          aria-label="设置"
          title="设置 · 提供商与模型"
          onClick={() => showSettings(true)}
          disabled={!!busy}
        >
          <Settings2 />
          <span>设置</span>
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
          title={'导出' + (current?.name || '本地整理') + '到 ' + state.output}
          disabled={!!busy || !result}
          onClick={save}
        >
          <Download />
          导出<span>结果</span>
        </button>
      </header>
      <div className="desk">
        <div className="working">
          <Stage
            bg={bg}
            setBg={setBg}
            swapped={swapped}
            swap={swap}
            view={view}
            setView={setView}
            chooseSource={source}
            chooseResult={(key) => {
              if (key === side || (!key && side === 'local')) source(branch || 'local')
              switchTo(key)
              if (view === 'before') setView('split')
            }}
            resultKey={branch}
            loadReference={() => refFile.current?.click()}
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
          preview={
            <PreviewPanel
              state={state}
              bg={bg}
              setBg={setBg}
              load={load}
              pair={{ a: side, b: branch || 'local', reverse: swapped }}
              apply={({ a, b, reverse }) => {
                source(a)
                switchTo(b === 'local' ? '' : b)
                swap(reverse)
                setView('split')
              }}
            />
          }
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
          choice={choice}
          setChoice={setChoice}
          settings={() => showSettings(true)}
          notify={notify}
        />
      </div>
      {settingsOpen && (
        <ProviderSettings
          selected={choice}
          close={() => showSettings(false)}
          onChange={(profiles, name) => {
            set((s) => s && { ...s, profiles, warning: '' })
            setChoice(name)
          }}
        />
      )}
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
