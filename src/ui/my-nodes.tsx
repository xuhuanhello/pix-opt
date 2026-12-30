import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CodeXml,
  Library as Book,
  Plus,
  RefreshCcw,
  Search,
  X,
} from 'lucide-react'
import { type add, newId, hasOutput } from '../graph'
import { expand } from '../templates'
import type { Library } from '../library'
import { rpc, type Workspace } from './bridge'
import { kinds } from './node'
import { AlgorithmPanel } from './algorithm-panel'
import type { Point } from './viewport'
import type { NodeLabel } from './labels'

export type LibraryIntent = { ids: string[]; at?: Point; save?: string }
type Entry = Library['entries'][number]
export type LibraryProps = {
  intent: LibraryIntent
  ws: Workspace
  labels: Map<string, NodeLabel>
  saved: () => Promise<Workspace>
  refresh: (value: Library) => void
  close: () => void
  settings: () => void
  notify: (message: string) => void
  addNode: (draft: Parameters<typeof add>[1], at?: Point) => void
}
export function MyNodes(props: LibraryProps) {
  const { ws, intent, refresh, close, settings, saved, notify, addNode } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, filter] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const [entry, choose] = useState<Entry>()
  const [name, rename] = useState(''),
    [id, setId] = useState(() => 'node-' + newId())
  const [provider, pick] = useState('')
  const data = ws.library
  const input = intent.ids.find((id) => ws.nodes.some((n) => n.id === id && hasOutput(n.kind))) ?? ''
  const results = data.entries.filter((e) =>
    [e.id, e.name, e.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const insert = (t: Entry, selected?: string) => {
    warn('')
    if ('node' in t)
      try {
        const node = expand(t, ws.profiles, input, selected)
        addNode(node, intent.at)
        return
      } catch (e: any) {
        warn(e.message)
      }
    choose(t)
  }
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  async function perform(act: () => Promise<void>) {
    wait(true)
    warn('')
    try {
      await act()
    } catch (e: any) {
      warn(e.message)
    } finally {
      wait(false)
    }
  }
  const title = intent.save ? '存为我的节点' : entry?.name || '我的节点'
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className={'node-library' + (entry && !('node' in entry) ? ' algorithm' : '')}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !busy) close()
      }}
    >
      <div className="library-shell">
        <header>
          {entry ? (
            <button
              className="icon"
              aria-label="返回我的节点"
              disabled={busy}
              onClick={() => {
                choose(undefined)
                warn('')
                pick('')
              }}
            >
              <ArrowLeft />
            </button>
          ) : (
            <Book />
          )}
          <strong>{title}</strong>
          {!entry && !intent.save && (
            <button
              onClick={() =>
                perform(async () => {
                  refresh(await rpc({ op: 'library' }))
                })
              }
              disabled={busy}
            >
              <RefreshCcw />
              刷新
            </button>
          )}
          <button className="icon" aria-label="关闭我的节点" onClick={close} disabled={busy}>
            <X />
          </button>
        </header>
        {intent.save ? (
          <form
            className="lib-form"
            onSubmit={(e) => {
              e.preventDefault()
              void perform(async () => {
                const { revision } = await saved()
                const result = await rpc({ op: 'saveTemplate', revision, node: intent.save, id, name })
                refresh(result.library)
                close()
                notify('已保存 · ' + result.path)
              })
            }}
          >
            <label>
              节点名称
              <input
                autoFocus
                required
                maxLength={64}
                value={name}
                placeholder="例如 深海角色精修"
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            <label>
              目录 ID
              <input
                value={id}
                required
                maxLength={48}
                pattern="[a-z0-9]([a-z0-9]|-)*"
                title="小写字母、数字和短横线"
                onChange={(e) => setId(e.target.value)}
              />
            </label>
            <small>目录 ID 是保存时的文件夹名，用小写字母、数字和短横线。</small>
            <small>只保存能重复用的参数，不包含图片、笔触和密钥。</small>
            <footer>
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="primary" disabled={busy || !name.trim()}>
                <Check />
                保存节点
              </button>
            </footer>
          </form>
        ) : entry ? (
          'node' in entry ? (
            <div className="lib-form">
              <label>
                {(entry.node.kind !== 'tidy' && entry.node.params?.model) || '模板需要模型服务'}
                <select value={provider} aria-label="本机模型服务" onChange={(e) => pick(e.target.value)}>
                  <option value="" disabled>
                    选择本机服务
                  </option>
                  {ws.profiles.map((p) => (
                    <option key={p.name} disabled={!p.ready} value={p.name}>
                      {p.name} {p.model}
                    </option>
                  ))}
                </select>
              </label>
              <footer>
                <button onClick={settings}>设置服务</button>
                {entry.node.kind === 'pixelize' && (
                  <button onClick={() => insert(entry, '')}>改用本地</button>
                )}
                <button className="primary" disabled={!provider} onClick={() => insert(entry, provider)}>
                  添加到画布
                </button>
              </footer>
            </div>
          ) : (
            <AlgorithmPanel {...props} entry={entry} busy={busy} perform={perform} />
          )
        ) : (
          <>
            <label className="lib-search">
              <Search />
              <input
                autoFocus
                placeholder="搜索节点或 ID"
                aria-label="搜索节点"
                value={query}
                onChange={(e) => filter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && results.length === 1)
                    insert(results[0])
                }}
              />
            </label>
            <div className="lib-results">
              {results.map((t) => {
                const Icon = 'node' in t ? kinds[t.node.kind].icon : CodeXml
                const ai = 'node' in t && t.node.kind !== 'tidy' && (t.protocol || t.node.params?.model)
                const local = 'node' in t && (t.node.kind === 'tidy' || (!ai && t.node.kind === 'pixelize'))
                const info =
                  'node' in t
                    ? local
                      ? '本地'
                      : (t.node.kind !== 'tidy' &&
                          t.node.params?.model?.replace(/^gemini-nano-banana-/, 'Nano Banana ')) ||
                        '模型'
                    : 'Python'
                const palette = 'node' in t && t.node.kind !== 'model' ? t.node.settings.palette : []
                return (
                  <button
                    key={t.id}
                    className="lib-item"
                    onClick={() => insert(t)}
                    aria-label={t.name}
                    title={t.id + ' · ' + t.version}
                  >
                    <span className={'lib-symbol ' + (!('node' in t) ? 'script' : local ? 'local' : 'gen')}>
                      <Icon />
                    </span>
                    <span className="lib-name">
                      <strong>{t.name}</strong>
                      <small>{t.description || t.id}</small>
                    </span>
                    <span className="lib-type">
                      {info}
                      {palette.length > 0 && (
                        <span>
                          {palette.map((c) => (
                            <i key={c} style={{ background: c }} />
                          ))}
                        </span>
                      )}
                    </span>
                    {'node' in t ? <Plus /> : <ChevronRight />}
                  </button>
                )
              })}
              {!results.length && <p>没有匹配的节点</p>}
              {data.errors.map((e) => (
                <div className="lib-error" key={e.path}>
                  {e.path} · {e.error}
                </div>
              ))}
            </div>
            <div className="lib-path">
              <span>把节点文件夹放到这里，再点刷新</span>
              <code title={data.folder}>{data.folder}</code>
            </div>
          </>
        )}
        {error && (
          <div role="alert" className="lib-error">
            {error}
          </div>
        )}
      </div>
    </dialog>
  )
}
