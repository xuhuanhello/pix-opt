import { createRoot } from 'react-dom/client'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  CircleHelp,
  Columns2,
  Copy,
  Download,
  Ellipsis,
  ImagePlus,
  Layers,
  Maximize,
  Minus,
  Pencil,
  Plus,
  Redo2,
  RefreshCcw,
  Replace,
  Settings2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import {
  MAX_NODES,
  PROMPT,
  add,
  addPicture,
  addRedraw,
  addTidy,
  connect,
  disconnect,
  find,
  hasOutput,
  newId,
  freeSpot,
  parents,
  remove,
  retune,
  rootOf,
  type Kind,
  type Node,
  type Of,
  type Port,
} from '../graph'
import { fileData, rpc, type Profile } from './bridge'
import { Canvas, type CanvasApi, type Spot, type Wire } from './canvas'
import { Background, Menu, type Item } from './controls'
import { PixelEditor } from './editor'
import { kinds, type NodeActions } from './node'
import { ModelPanel, Panel, TidyPanel } from './panel'
import { remember } from './pictures'
import { sampleFile } from './sample'
import ProviderSettings from './settings'
import type { Inset, Point } from './viewport'
import { useWorkspace } from './workspace'

const typing = (at: EventTarget | null) => at instanceof Element && !!at.closest('input,textarea,select')
type Popup = { x: number; y: number; title?: string; items: Item[] }

function Workbench() {
  const [selection, setSelection] = useState(new Set<string>()),
    [wire, setWire] = useState<Wire>()
  const [toast, notify] = useState(''),
    [busy, setBusy] = useState(''),
    [popup, setPopup] = useState<Popup>(),
    [help, showHelp] = useState(false),
    [servicesOpen, showServices] = useState(false)
  const [editing, edit] = useState<{ id: string; spot?: number }>(),
    [bg, setBg] = useState(0),
    [folded, fold] = useState(false),
    [scale, setScale] = useState(1),
    [narrow, setNarrow] = useState(innerWidth < 640),
    [over, hover] = useState(false)
  const canvas = useRef<CanvasApi>(null),
    picker = useRef<HTMLInputElement>(null)
  // What the file dialog was opened for: a place on the canvas, a card to feed, or a picture to swap.
  const purpose = useRef<{ at?: Point; feed?: string; replace?: string }>({})
  // Cards that were just added get framed once they are on screen.
  const frame = useRef<{ ids?: string[]; reveal?: string }>(undefined)
  const desk = useWorkspace({
    notify,
    arrive(active, first) {
      setSelection(new Set(active ? [active] : []))
      setWire(undefined)
      frame.current = first ? {} : { reveal: active }
    },
  })
  const { ws, mutate, saved } = desk
  const nodes = ws?.nodes ?? [],
    views = ws?.views ?? {}
  const chosen = nodes.filter((n) => selection.has(n.id)),
    only = chosen.length === 1 ? chosen[0] : undefined
  const panelOf = only && (only.kind === 'tidy' || only.kind === 'model') ? only : undefined
  const edited = editing && find(nodes, editing.id, 'tidy')

  useEffect(() => {
    const size = () => setNarrow(innerWidth < 640)
    addEventListener('resize', size)
    return () => removeEventListener('resize', size)
  }, [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => notify(''), 9000)
    return () => clearTimeout(t)
  }, [toast])
  const inset: Inset = narrow
    ? { top: 112, left: 14, right: 14, bottom: panelOf && !folded ? Math.round(innerHeight * 0.42) + 74 : 74 }
    : { top: 120, left: 24, bottom: 82, right: panelOf && !folded ? 316 : 24 }
  useEffect(() => {
    const todo = frame.current
    if (!todo || !canvas.current || !nodes.length) return
    frame.current = undefined
    if (todo.reveal) canvas.current.reveal(todo.reveal)
    else canvas.current.fit(todo.ids)
  })

  function select(ids: Set<string>, next?: Wire) {
    setSelection(ids)
    setWire(next)
    const list = nodes.filter((n) => ids.has(n.id) && n.kind === 'tidy')
    if (list.length === 1) desk.focusOn(list[0].id)
  }
  function show(id: string) {
    setSelection(new Set([id]))
    setWire(undefined)
    frame.current = { reveal: id }
    desk.focusOn(find(nodes, id, 'tidy')?.id ?? '')
  }
  async function task(label: string, run: () => Promise<void>) {
    if (busy) return
    setBusy(label)
    try {
      await run()
    } catch (e: any) {
      notify(e.message || '操作失败')
    } finally {
      setBusy('')
    }
  }
  const room = (count: number) => {
    if (nodes.length + count <= MAX_NODES) return true
    notify('画布最多放 ' + MAX_NODES + ' 个节点，请先删掉一些')
    return false
  }
  /** Runs an adding change and moves the selection to what it made. */
  function put(count: number, build: (list: Node[]) => { nodes: Node[]; id: string; also?: string }) {
    if (!room(count)) return
    const made = build(nodes)
    const fresh = made.nodes.filter((n) => !nodes.includes(n))
    // Replaying on a changed canvas adds the same cards, keeping their ids and places.
    mutate((list) => (list === nodes ? made.nodes : [...list, ...fresh]))
    show(made.id)
    if (fresh.length > 1) frame.current = { ids: [...fresh.map((n) => n.id), ...parents(fresh[0])] }
  }

  const choose = (why: typeof purpose.current = {}) => {
    purpose.current = why
    if (picker.current) {
      picker.current.multiple = !why.replace && !why.feed
      picker.current.click()
    }
  }
  function open(files: File[], why: typeof purpose.current = {}) {
    if (!files.length) return
    void task('读取图片', async () => {
      const assets: string[] = [],
        errors: string[] = []
      for (const file of files) {
        try {
          const data = await fileData(file),
            { id } = await rpc({ op: 'asset', file: data })
          remember(id, data.data)
          assets.push(id)
        } catch (e: any) {
          errors.push(file.name + '：' + e.message)
        }
      }
      if (errors.length) notify(errors.join('。'))
      if (!assets.length) return
      const list = (await saved()).nodes,
        { replace, feed, at } = why
      if (replace) {
        mutate((all) =>
          all.map((n) => (n.id === replace && n.kind === 'image' ? { ...n, asset: assets[0] } : n)),
        )
        return
      }
      if (feed) {
        const target = list.find((n) => n.id === feed)
        if (!target || !room(1)) return
        const image = add(
          list,
          { kind: 'image', asset: assets[0] },
          { x: target.x - target.w - 84, y: target.y },
        )
        const node = image.nodes.at(-1)!
        mutate((all) => connect([...all, node], node.id, feed, 'input'))
        show(feed)
        return
      }
      if (!room(assets.length * 2)) return
      const base = find(list, ws!.active, 'tidy')?.settings ?? ws!.base
      let next = list,
        last = ''
      for (const asset of assets) {
        const made = addPicture(next, asset, base, at)
        next = made.nodes
        last ||= made.id
      }
      const fresh = next.slice(list.length)
      mutate((all) => [...all, ...fresh])
      show(last)
      frame.current = list.length ? { ids: fresh.map((n) => n.id) } : {}
    })
  }
  const example = () => void sampleFile().then((file) => open([file]))

  // One list of things that can be done, shared by the toolbar, the context menu and the shortcuts.
  const latestReport = (id: string) => (views[id]?.state === 'ready' ? views[id].report : undefined)
  function redraw(node: Node) {
    if (node.kind === 'tidy') {
      const report = latestReport(node.id)
      if (!node.input || !report) return notify('先等这一步整理完成')
      put(2, (list) => {
        const made = addRedraw(list, node, report, ws!.profiles[0]?.name)
        return { nodes: made.nodes, id: made.model }
      })
    } else
      put(2, (list) => {
        const model = add(list, {
          kind: 'model',
          input: node.id,
          provider: ws!.profiles[0]?.name ?? '',
          prompt: defaultPrompt(list),
          pick: '',
        })
        return { nodes: addTidy(model.nodes, model.id, ws!.base).nodes, id: model.id }
      })
  }
  const defaultPrompt = (list: Node[]) => list.findLast((n) => n.kind === 'model')?.prompt ?? PROMPT
  function compare(a: string, b: string) {
    const same = nodes.find((n) => n.kind === 'compare' && n.a === a && n.b === b)
    if (same) show(same.id)
    else put(1, (list) => add(list, { kind: 'compare', a, b }))
  }
  function shareStyle(node: Node) {
    const report = latestReport(node.id)
    if (node.kind !== 'tidy' || !report) return
    const mine = rootOf(nodes, node.id)?.id,
      others = nodes.filter((n) => n.kind === 'image' && n.id !== mine)
    const fed = (list: Node[], id: string) => list.find((n) => n.kind === 'tidy' && n.input === id)
    const missing = others.filter((n) => !fed(nodes, n.id))
    if (!room(missing.length)) return
    // The palette is pinned to what this picture ended up with, so a batch shares exact colors.
    const settings = { ...node.settings, palette: report.palette }
    let next = nodes.map((n) =>
      n.kind === 'tidy' && n.id !== node.id && others.some((o) => o.id === n.input) ? retune(n, settings) : n,
    )
    for (const image of missing) next = addTidy(next, image.id, settings).nodes
    mutate(() => next)
    frame.current = {}
    notify('已套用到其他 ' + others.length + ' 张图片')
  }
  function duplicate(list: Node[]) {
    if (!room(list.length)) return
    let next = nodes
    const ids: string[] = []
    for (const n of list) {
      const id = newId()
      ids.push(id)
      next = [...next, { ...n, id, ...freeSpot(next, n.x, n.y, n.w) }]
    }
    const fresh = next.slice(nodes.length)
    mutate((all) => [...all, ...fresh])
    setSelection(new Set(ids))
    frame.current = { reveal: ids[0] }
  }
  function drop(list: Node[]) {
    const ids = new Set(list.map((n) => n.id))
    mutate((all) => remove(all, ids))
    setSelection(new Set())
  }
  function save(list: Node[]) {
    void task('导出中', async () => {
      const { revision, output } = await saved()
      const ids = list.filter((n) => n.kind === 'tidy').map((n) => n.id)
      const { files } = await rpc({ op: 'save', revision, nodes: ids })
      const bad = files.filter((f: any) => f.error),
        good = files.filter((f: any) => f.path)
      const done = good.length === 1 ? '已导出 ' + good[0].path : '已导出 ' + good.length + ' 张到 ' + output
      notify(
        [good.length ? done : '', bad.length ? '失败 ' + bad.length + ' 张：' + bad[0].error : '']
          .filter(Boolean)
          .join('。'),
      )
    })
  }
  function actions(list: Node[]): { main: Item[]; more: Item[] } {
    const trash: Item = { id: 'delete', label: '删除', icon: Trash2, danger: true, run: () => drop(list) }
    const copy: Item = { id: 'copy', label: '复制一份', icon: Copy, run: () => duplicate(list) }
    const [node] = list
    if (list.length > 1) {
      const tidy = list.filter((n) => n.kind === 'tidy'),
        pair = list.filter((n) => hasOutput(n.kind)).sort((a, b) => a.x - b.x)
      return {
        main: [
          ...(list.length === 2 && pair.length === 2
            ? [
                {
                  id: 'compare',
                  label: '对比这两张',
                  icon: Columns2,
                  run: () => compare(pair[0].id, pair[1].id),
                },
              ]
            : []),
          ...(tidy.length
            ? [{ id: 'export', label: '导出 ' + tidy.length + ' 张', icon: Download, run: () => save(tidy) }]
            : []),
          trash,
        ],
        more: [copy],
      }
    }
    if (!node) return { main: [], more: [] }
    const image = !!views[node.id]?.image
    if (node.kind === 'image')
      return {
        main: [
          {
            id: 'tidy',
            label: '像素整理',
            icon: kinds.tidy.icon,
            run: () => put(1, (all) => addTidy(all, node.id, ws!.base)),
          },
          { id: 'model', label: '模型重画', icon: kinds.model.icon, run: () => redraw(node) },
        ],
        more: [
          { id: 'replace', label: '换一张图片', icon: Replace, run: () => choose({ replace: node.id }) },
          copy,
          trash,
        ],
      }
    if (node.kind === 'tidy') {
      const root = rootOf(nodes, node.id),
        others = nodes.filter((n) => n.kind === 'image' && n.id !== root?.id).length
      return {
        main: [
          { id: 'edit', label: '修像素', icon: Pencil, disabled: !image, run: () => edit({ id: node.id }) },
          {
            id: 'compare',
            label: '对比原图',
            icon: Columns2,
            disabled: !root,
            run: () => compare(root!.id, node.id),
          },
          { id: 'export', label: '导出', icon: Download, disabled: !image, run: () => save([node]) },
        ],
        more: [
          {
            id: 'model',
            label: '用模型重画',
            icon: kinds.model.icon,
            disabled: !image,
            run: () => redraw(node),
          },
          ...(others
            ? [
                {
                  id: 'share',
                  label: '套用到其他图片',
                  hint: '用同一套设置和色卡整理另外 ' + others + ' 张',
                  icon: Layers,
                  disabled: !latestReport(node.id),
                  run: () => shareStyle(node),
                },
              ]
            : []),
          copy,
          trash,
        ],
      }
    }
    if (node.kind === 'model') {
      const root = rootOf(nodes, node.id),
        next = nodes.find((n) => n.kind === 'tidy' && n.input === node.id)
      return {
        main: [
          ...(next
            ? []
            : [
                {
                  id: 'tidy',
                  label: '像素整理',
                  icon: kinds.tidy.icon,
                  run: () => put(1, (all) => addTidy(all, node.id, ws!.base)),
                },
              ]),
          {
            id: 'compare',
            label: '对比原图',
            icon: Columns2,
            disabled: !root || !image,
            run: () => compare(root!.id, node.id),
          },
          trash,
        ],
        more: [
          {
            id: 'discard',
            label: '删掉这张结果',
            icon: X,
            disabled: !image,
            danger: true,
            run: () =>
              void task('删除结果', async () => {
                const { revision } = await saved()
                await rpc({ op: 'discard', revision, node: node.id, asset: views[node.id].image })
              }),
          },
          copy,
        ],
      }
    }
    return {
      main: [
        {
          id: 'swap',
          label: '交换左右',
          icon: ArrowLeftRight,
          run: () =>
            mutate((all) =>
              all.map((n) => (n.id === node.id && n.kind === 'compare' ? { ...n, a: n.b, b: n.a } : n)),
            ),
        },
        trash,
      ],
      more: [],
    }
  }
  /** Everything that can be created, either loose or fed by a card. */
  function creations(at?: Point, from?: string): Item[] {
    const make = (kind: Kind) => () => {
      if (kind === 'image') return choose({ at })
      put(1, (list) => {
        if (kind === 'tidy') return addTidy(list, from ?? '', ws!.base, at)
        if (kind === 'compare') return add(list, { kind, a: from ?? '', b: '' }, at)
        const provider = ws!.profiles[0]?.name ?? ''
        return add(
          list,
          { kind: 'model', input: from ?? '', provider, prompt: defaultPrompt(list), pick: '' },
          at,
        )
      })
    }
    return (Object.keys(kinds) as Kind[])
      .filter((kind) => !from || kind !== 'image')
      .map((kind) => ({ id: kind, ...kinds[kind], run: make(kind) }))
  }
  function menu({ screen, world, node, from }: Spot) {
    if (node) {
      const list = selection.has(node) && selection.size > 1 ? chosen : nodes.filter((n) => n.id === node)
      const { main, more } = actions(list)
      setPopup({
        ...screen,
        items: [...main.filter((a) => !a.danger), ...more, ...main.filter((a) => a.danger)],
      })
    } else setPopup({ ...screen, title: from ? '接着做' : '添加', items: creations(world, from) })
  }
  /** A dock button continues from the selected card when it can. */
  function dock(kind: Kind) {
    const from = only && hasOutput(only.kind) ? only.id : undefined
    if (kind === 'image') return choose()
    if (kind === 'compare' && chosen.length === 2 && chosen.every((n) => hasOutput(n.kind)))
      return compare(chosen[0].id, chosen[1].id)
    if (kind === 'compare' && only?.kind === 'tidy') return compare(rootOf(nodes, only.id)?.id ?? '', only.id)
    if (kind === 'model' && only && hasOutput(only.kind)) return redraw(only)
    const at = from || !canvas.current ? undefined : canvas.current.center()
    creations(at && { x: at.x - 120, y: at.y - 150 }, from)
      .find((c) => c.id === kind)
      ?.run()
  }

  const latest = useRef({
    select,
    open,
    actions,
    chosen,
    only,
    wire,
    drop,
    duplicate,
    nodes,
    desk,
    editing,
    views,
  })
  latest.current = { select, open, actions, chosen, only, wire, drop, duplicate, nodes, desk, editing, views }
  const act = useMemo<NodeActions>(
    () => ({
      load: (id) => choose({ feed: id }),
      edit: (id) => edit({ id, spot: 0 }),
      pick: (id, asset) =>
        latest.current.desk.mutate((all) =>
          all.map((n) => (n.id === id && n.kind === 'model' ? { ...n, pick: asset } : n)),
        ),
    }),
    [],
  )
  useEffect(() => {
    const blocked = (at: EventTarget | null) =>
      !!latest.current.editing || typing(at) || !!document.querySelector('dialog[open],.menu')
    const key = (e: KeyboardEvent) => {
      const { chosen, wire, nodes, desk, drop, duplicate, select, only, views } = latest.current
      if (blocked(e.target)) return
      const command = e.metaKey || e.ctrlKey,
        k = e.key.toLowerCase()
      const run = (fn: () => void) => {
        e.preventDefault()
        fn()
      }
      if (command && k === 'z') run(() => (e.shiftKey ? desk.redo() : desk.undo()))
      else if (command && k === 'y') run(desk.redo)
      else if (command && k === 'a') run(() => select(new Set(nodes.map((n) => n.id))))
      else if (command && k === 'd') run(() => chosen.length && duplicate(chosen))
      else if (command || e.altKey) return
      else if (k === 'delete' || k === 'backspace')
        run(() => {
          if (wire) cut(wire)
          else if (chosen.length) drop(chosen)
        })
      else if (k === 'escape') run(() => select(new Set()))
      else if (k === 'f') run(() => canvas.current?.fit(chosen.length ? chosen.map((n) => n.id) : undefined))
      else if (k === 'enter' && only?.kind === 'tidy' && !(e.target as Element).closest?.('button'))
        run(() => views[only.id]?.image && edit({ id: only.id }))
    }
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => /^image\/(png|jpeg)$/.test(f.type))
      if (files.length && !blocked(e.target)) latest.current.open(files)
    }
    addEventListener('keydown', key)
    addEventListener('paste', paste)
    return () => {
      removeEventListener('keydown', key)
      removeEventListener('paste', paste)
    }
  }, [])
  function cut({ to, port }: Wire) {
    latest.current.desk.mutate((all) => disconnect(all, to, port))
    setWire(undefined)
  }

  if (!ws)
    return (
      <main className="boot">
        <div className="logo" />
        <strong>Pix Opt</strong>
        <span>{desk.failure || '正在打开画布'}</span>
        {desk.failure && (
          <button onClick={() => void desk.load()}>
            <RefreshCcw />
            重新连接
          </button>
        )}
      </main>
    )
  const tune = (id: string, edit: (node: Of<'tidy'>) => Of<'tidy'>, label?: string) =>
    mutate((all) => all.map((n) => (n.id === id && n.kind === 'tidy' ? edit(n) : n)), label)
  const brief = (id: string, patch: Partial<Of<'model'>>, label?: string) =>
    mutate((all) => all.map((n) => (n.id === id && n.kind === 'model' ? { ...n, ...patch } : n)), label)
  const results = nodes.filter((n) => n.kind === 'tidy' && views[n.id]?.image),
    marked = chosen.filter((n) => results.includes(n))
  const exporting = marked.length ? marked : results
  const { main, more } = actions(chosen)
  const working = nodes.filter((n) => views[n.id]?.state === 'busy' && n.kind === 'tidy').length
  return (
    <main
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        hover(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Element)) hover(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        hover(false)
        if (editing || document.querySelector('dialog[open]')) return
        const at = nodes.length ? canvas.current?.world(e.clientX, e.clientY) : undefined
        open([...e.dataTransfer.files], { at: at && { x: at.x - 120, y: at.y - 80 } })
      }}
    >
      <input
        hidden
        type="file"
        accept="image/png,image/jpeg"
        ref={picker}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          open(files, purpose.current)
        }}
      />
      <Canvas
        api={canvas}
        nodes={nodes}
        views={views}
        bg={bg}
        selection={selection}
        wire={wire}
        inset={inset}
        act={act}
        scaled={setScale}
        select={select}
        tapped={(id) => canvas.current?.reveal(id)}
        open={(id) => {
          const node = nodes.find((n) => n.id === id)
          if (node?.kind === 'tidy' && views[id]?.image) edit({ id })
          else canvas.current?.fit([id])
        }}
        move={(ids, by) =>
          mutate((all) => all.map((n) => (ids.includes(n.id) ? { ...n, x: n.x + by.x, y: n.y + by.y } : n)))
        }
        resize={(id, w) => mutate((all) => all.map((n) => (n.id === id ? { ...n, w } : n)))}
        link={(from, to, port: Port) => mutate((all) => connect(all, from, to, port))}
        unlink={cut}
        menu={menu}
        toolbar={
          main.length > 0 && (
            <>
              {main.map(({ id, label, icon: Icon, run, disabled, danger }) => (
                <button key={id} disabled={disabled} className={danger ? 'danger' : ''} onClick={run}>
                  <Icon />
                  {label}
                </button>
              ))}
              {more.length > 0 && (
                <button
                  className="icon"
                  title="更多"
                  aria-label="更多"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    setPopup({ x: r.left, y: r.bottom + 6, items: more })
                  }}
                >
                  <Ellipsis />
                </button>
              )}
            </>
          )
        }
      />
      <div className="bar brand">
        <div className="logo" />
        <strong>Pix Opt</strong>
        <em />
        <button className="icon" title="撤销" aria-label="撤销" disabled={!desk.canUndo} onClick={desk.undo}>
          <Undo2 />
        </button>
        <button className="icon" title="重做" aria-label="重做" disabled={!desk.canRedo} onClick={desk.redo}>
          <Redo2 />
        </button>
      </div>
      <div className="bar top-right">
        <button title="管理图像模型服务" onClick={() => showServices(true)}>
          <Settings2 />
          <span>模型服务</span>
        </button>
        <button
          className="primary"
          disabled={!!busy || !exporting.length}
          title={'保存 PNG 和报告到 ' + ws.output}
          onClick={() => save(exporting)}
        >
          <Download />
          {marked.length
            ? '导出选中' + (marked.length > 1 ? ' ' + marked.length + ' 张' : '')
            : results.length > 1
              ? '导出全部 ' + results.length + ' 张'
              : '导出'}
        </button>
      </div>
      {!nodes.length && (
        <section className="welcome">
          <button className="dropzone" onClick={() => choose()} disabled={!!busy}>
            <ImagePlus />
            <strong>拖入图片，或点这里选择</strong>
            <span>PNG / JPEG，可以一次选多张，也可以直接粘贴</span>
          </button>
          <ol>
            <li>
              <b>1</b>导入后自动整理成像素图
            </li>
            <li>
              <b>2</b>点节点调参数，双击修像素
            </li>
            <li>
              <b>3</b>满意了点右上角导出
            </li>
          </ol>
          <button className="text" onClick={example} disabled={!!busy}>
            没有图？用示例试试
          </button>
        </section>
      )}
      {panelOf && !editing && (
        <Panel
          title={kinds[panelOf.kind].label}
          icon={panelOf.kind === 'tidy' ? <kinds.tidy.icon /> : <kinds.model.icon />}
          folded={folded}
          fold={fold}
        >
          {panelOf.kind === 'tidy' ? (
            <TidyPanel
              key={panelOf.id}
              node={panelOf}
              view={views[panelOf.id]}
              presets={ws.presets}
              change={(edit, label) => tune(panelOf.id, edit, label)}
              edit={(spot) => edit({ id: panelOf.id, spot })}
              notify={notify}
              saveStyle={(name) =>
                void task('保存预设', async () => {
                  const { revision } = await saved()
                  const { path, presets } = await rpc({ op: 'preset', revision, node: panelOf.id, name })
                  desk.adopt({ presets })
                  notify('预设已保存 ' + path)
                })
              }
            />
          ) : (
            <ModelPanel
              key={panelOf.id}
              node={panelOf}
              view={views[panelOf.id]}
              source={views[panelOf.input]}
              profiles={ws.profiles}
              warning={ws.warning}
              change={(patch, label) => brief(panelOf.id, patch, label)}
              settings={() => showServices(true)}
              draw={(profile, prompt) => {
                // Runs beside everything else. The card shows the wait and polling brings the picture.
                void (async () => {
                  if (panelOf.pick) brief(panelOf.id, { pick: '' })
                  const { revision } = await saved()
                  await rpc({
                    op: 'draw',
                    revision,
                    node: panelOf.id,
                    provider: profile.name,
                    endpoint: profile.endpoint,
                    profileVersion: profile.version,
                    prompt,
                    consent: true,
                  })
                })().catch((e) => notify('生成失败：' + e.message))
              }}
            />
          )}
        </Panel>
      )}
      <nav className="bar dock" aria-label="添加节点">
        {(Object.keys(kinds) as Kind[]).map((kind) => {
          const { label, icon: Icon, hint } = kinds[kind]
          return (
            <button key={kind} title={hint} onClick={() => dock(kind)} disabled={!!busy}>
              {kind === 'image' ? <ImagePlus /> : <Icon />}
              {label}
            </button>
          )
        })}
      </nav>
      <div className="bar view-tools">
        <button
          className="icon"
          title="缩小"
          aria-label="缩小"
          onClick={() => canvas.current?.zoom(1 / 1.25)}
        >
          <Minus />
        </button>
        <span>{Math.round(scale * 100)}%</span>
        <button className="icon" title="放大" aria-label="放大" onClick={() => canvas.current?.zoom(1.25)}>
          <Plus />
        </button>
        <button className="icon" title="看全部 · F" aria-label="看全部" onClick={() => canvas.current?.fit()}>
          <Maximize />
        </button>
        <Background bg={bg} setBg={setBg} />
        <button className="icon" title="操作说明" aria-label="操作说明" onClick={() => showHelp(true)}>
          <CircleHelp />
        </button>
      </div>
      {(busy || working > 1) && (
        <div className="bar progress" role="status">
          {busy || '还有 ' + working + ' 张在整理'}
        </div>
      )}
      {edited && (
        <PixelEditor
          node={edited}
          view={views[edited.id]}
          before={views[parents(edited)[0]]}
          spot={editing.spot}
          bg={bg}
          setBg={setBg}
          paint={(strokes) => tune(edited.id, (n) => ({ ...n, edits: [...n.edits, ...strokes] }))}
          undo={desk.canUndo ? desk.undo : undefined}
          redo={desk.canRedo ? desk.redo : undefined}
          close={() => edit(undefined)}
        />
      )}
      {servicesOpen && (
        <ProviderSettings
          selected={panelOf?.kind === 'model' ? panelOf.provider : ''}
          close={() => showServices(false)}
          onChange={(profiles: Profile[], name) => {
            desk.adopt({ profiles, warning: '' })
            if (panelOf?.kind === 'model') brief(panelOf.id, { provider: name })
          }}
        />
      )}
      {popup && <Menu {...popup} close={() => setPopup(undefined)} />}
      {help && <Help close={() => showHelp(false)} />}
      {over && <div className="drop">松开以导入图片</div>}
      {toast && (
        <div role="status" className="toast">
          {toast}
          <button className="icon" aria-label="关闭提示" onClick={() => notify('')}>
            <X />
          </button>
        </div>
      )}
    </main>
  )
}
const mac = /Mac/.test(navigator.platform),
  mod = mac ? '⌘ ' : 'Ctrl '
const shortcuts = [
  ['移动画布', '拖空白处，或按住空格拖'],
  ['缩放', mac ? '滚轮，或触控板双指捏合' : '滚轮'],
  ['接下一步', '从节点右边的圆点拖出来，松在空白处可选'],
  ['断开连线', '点连线，再点中间的叉'],
  ['添加节点', '双击空白处'],
  ['修像素', '双击像素整理节点'],
  ['多选', '按住 Shift 点选或框选'],
  ['看选中的或全部', 'F'],
  ['撤销 / 重做', mod + 'Z / ' + mod + 'Shift Z'],
  ['复制 / 删除节点', mod + 'D / Delete'],
]
function Help({ close }: { close: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => box.current!.showModal(), [])
  return (
    <dialog
      ref={box}
      className="help"
      aria-label="操作说明"
      onClose={close}
      onClick={(e) => e.target === box.current && close()}
    >
      <h2>操作说明</h2>
      <dl>
        {shortcuts.map(([what, how]) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>{how}</dd>
          </div>
        ))}
      </dl>
      <button className="primary wide" onClick={close}>
        知道了
      </button>
    </dialog>
  )
}
createRoot(document.getElementById('root')!).render(<Workbench />)
