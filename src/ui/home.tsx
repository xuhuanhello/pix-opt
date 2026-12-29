import { useEffect, useRef, useState } from 'react'
import {
  Plus,
  Search,
  Copy,
  Pencil,
  Workflow,
  Settings2,
  ImagePlus,
  Play,
  ChevronRight,
  Archive,
  ArchiveRestore,
} from 'lucide-react'
import type { FlowItem } from '../flows'
import { rpc, url } from './bridge'

type Props = {
  change: (action: string, id?: string, title?: string) => Promise<void>
  pick: () => void
  sample: () => void
  settings: () => void
  notify: (msg: string) => void
}
type Intent = { action: 'new' | 'copy' | 'rename'; id?: string; name: string }
const titles = { new: '新建流程', copy: '复制流程', rename: '重命名' }
const colors = {
  image: 'var(--blue)',
  tidy: 'var(--gold)',
  model: 'var(--violet)',
  pixelize: 'var(--mint)',
  compare: 'var(--mint)',
}
function MiniMap({ nodes }: { nodes: FlowItem['layout'] }) {
  if (nodes.length < 2) return null
  const positions = new Map(nodes.map((n) => [n.id, n]))
  const xs = nodes.map((n) => n.x),
    ys = nodes.map((n) => n.y)
  const x = Math.min(...xs),
    y = Math.min(...ys)
  return (
    <svg
      className="flow-map"
      aria-hidden="true"
      viewBox={[x - 80, y - 80, Math.max(...xs) - x + 160, Math.max(...ys) - y + 160].join(' ')}
    >
      {nodes.flatMap((n) =>
        n.from.map((id, index) => {
          const p = positions.get(id)
          if (!p) return null
          const mid = (p.x + n.x) / 2
          return (
            <path
              key={n.id + '-' + index}
              d={`M${p.x} ${p.y} C${mid} ${p.y} ${mid} ${n.y} ${n.x} ${n.y}`}
              fill="none"
              stroke="#aeb6c6"
              strokeWidth={18}
            />
          )
        }),
      )}
      {nodes.map((n) => (
        <rect key={n.id} x={n.x - 60} y={n.y - 70} width="120" height="140" rx="24" fill={colors[n.kind]} />
      ))}
    </svg>
  )
}
export function Home({ change, pick, sample, settings, notify }: Props) {
  const [list, setList] = useState<FlowItem[]>(),
    [query, search] = useState(''),
    [intent, ask] = useState<Intent>(),
    [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [archived, showArchived] = useState(false)
  const refresh = () =>
    rpc({ op: 'flows', action: 'list', covers: true })
      .then((r) => setList(r.flows))
      .catch((e) => notify(e.message))
  useEffect(() => {
    void refresh()
  }, [])
  useEffect(() => {
    if (intent) {
      dialog.current?.showModal()
      dialog.current?.querySelector('input')?.select()
    }
  }, [intent])
  async function run(action: string, id?: string, title?: string) {
    if (busy) return
    setBusy(true)
    try {
      await change(action, id, title)
      ask(undefined)
      if (action !== 'new' && action !== 'open') {
        if (action === 'copy') {
          search('')
          showArchived(false)
        }
        await refresh()
      }
    } catch (e: any) {
      notify(e.message)
    } finally {
      setBusy(false)
    }
  }
  const results = list?.filter(
    (f) => !!f.archived === archived && f.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <div className="flow-home">
      <header>
        <div className="logo" />
        <strong>Pix Opt</strong>
        <span className="spacer" />
        <button onClick={settings}>
          <Settings2 />
          设置
        </button>
      </header>
      <div className="library">
        <div className="library-title">
          <h1>我的流程</h1>
          <span className="spacer" />
          <button onClick={pick}>
            <ImagePlus />
            从图片开始
          </button>
          <button className="primary" onClick={() => ask({ action: 'new', name: '未命名流程' })}>
            <Plus />
            新建流程
          </button>
        </div>
        {list?.length ? (
          <div className="library-tools">
            <button aria-pressed={!archived} onClick={() => showArchived(false)}>
              最近编辑
            </button>
            <button aria-pressed={archived} onClick={() => showArchived(true)}>
              已归档
            </button>
            <span className="spacer" />
            <label>
              <Search />
              <input
                aria-label="搜索流程"
                placeholder="搜索流程"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
          </div>
        ) : null}
        {!list ? (
          <div className="empty-flows">读取流程中…</div>
        ) : !list.length ? (
          <div className="empty-flows">
            <button onClick={pick}>
              <ImagePlus />
              <b>拖入图片，开始第一个流程</b>
              <small>PNG / JPEG</small>
            </button>
            <button className="text" onClick={sample}>
              <Play />
              试用示例
              <ChevronRight />
            </button>
          </div>
        ) : !results?.length ? (
          <div className="empty-flows">
            {query ? (
              <>
                <span>找不到匹配的流程</span>
                <button className="text" onClick={() => search('')}>
                  清除搜索
                </button>
              </>
            ) : archived ? (
              '还没有归档的流程'
            ) : (
              '暂无最近流程'
            )}
          </div>
        ) : (
          <div className="flow-cards">
            {results.map((f) => (
              <article key={f.id}>
                <button
                  className="flow-open"
                  disabled={busy}
                  onClick={() => void run('open', f.id)}
                  title={f.title}
                >
                  <span className="flow-cover">
                    {f.cover ? (
                      <img loading="lazy" className="sharp" alt="" src={url(f.cover)} />
                    ) : (
                      <Workflow />
                    )}
                    <span>{f.count} 个节点</span>
                    <MiniMap nodes={f.layout} />
                  </span>
                  <strong>{f.title}</strong>
                  <time>
                    {new Date(f.updated).toLocaleString('zh-CN', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                </button>
                <div className="flow-actions">
                  <button
                    className="icon"
                    title="重命名"
                    aria-label={'重命名 ' + f.title}
                    onClick={() => ask({ action: 'rename', id: f.id, name: f.title })}
                  >
                    <Pencil />
                  </button>
                  <button
                    className="icon"
                    title="复制流程"
                    aria-label={'复制 ' + f.title}
                    onClick={() => ask({ action: 'copy', id: f.id, name: f.title.slice(0, 59) + ' 的副本' })}
                  >
                    <Copy />
                  </button>
                  <button
                    className="icon"
                    title={archived ? '恢复' : '归档'}
                    aria-label={(archived ? '恢复 ' : '归档 ') + f.title}
                    onClick={() => void run(archived ? 'restore' : 'archive', f.id)}
                  >
                    {archived ? <ArchiveRestore /> : <Archive />}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
      {intent && (
        <dialog className="flow-name" ref={dialog} onCancel={() => ask(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const title = String(new FormData(e.currentTarget).get('title')).trim()
              if (title) void run(intent.action, intent.id, title)
            }}
          >
            <strong>{titles[intent.action]}</strong>
            <input
              autoFocus
              aria-label="流程名称"
              required
              maxLength={64}
              name="title"
              placeholder="流程名称"
              defaultValue={intent.name}
            />
            <div>
              <button type="button" onClick={() => ask(undefined)}>
                取消
              </button>
              <button disabled={busy} type="submit" className="primary">
                {intent.action === 'new' ? '创建' : '确定'}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  )
}
