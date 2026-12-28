import { useEffect, useRef, useState } from 'react'
import { rpc, start, context, type Snapshot, type Workspace } from './bridge'
import type { Node } from '../graph'

export type Change = (nodes: Node[]) => Node[]
type Host = {
  notify: (message: string) => void
  /** The canvas was opened, or something outside this window moved the focus. */
  arrive: (active: string, first: boolean) => void
}
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
const unfinished = (w?: Workspace) =>
  !!w && Object.values(w.views).some((v) => v.state === 'busy' || v.working)

/**
 * The canvas as this window sees it. Changes apply at once and are sent in the background as
 * functions, so they can be replayed when Codex changed the same canvas in the meantime.
 */
export function useWorkspace(host: Host) {
  const [ws, publish] = useState<Workspace>(),
    [failure, fail] = useState('')
  const live = useRef<Workspace>(undefined),
    calls = useRef(host)
  calls.current = host
  const queue = useRef<Change[]>([]),
    sending = useRef(false),
    focus = useRef('')
  const past = useRef<Node[][]>([]),
    future = useRef<Node[][]>([]),
    lastEdit = useRef({ label: '', at: 0 })

  function adopt(next: Partial<Workspace>) {
    const old = live.current!
    live.current = { ...old, ...next, views: { ...old.views, ...next.views } }
    publish(live.current)
  }
  function forget() {
    past.current = []
    future.current = []
  }
  async function load() {
    fail('')
    try {
      const first = !live.current,
        w = (await rpc({ op: 'init' })) as Workspace
      queue.current = []
      forget()
      live.current = w
      focus.current = w.active
      publish(w)
      calls.current.arrive(w.active, first)
    } catch (e: any) {
      if (live.current) calls.current.notify(e.message)
      else fail(e.message || '连接失败')
    }
  }
  /** Takes news from the server unless a newer local change is on its way out. */
  function receive(r: Snapshot) {
    const w = live.current!
    if (r.tick < w.tick || sending.current || queue.current.length) return
    if (r.nodes) forget()
    adopt(r)
    if (r.nodes && r.active !== focus.current) {
      focus.current = r.active
      calls.current.arrive(r.active, false)
    }
  }
  async function flush() {
    if (sending.current) return
    sending.current = true
    try {
      while (queue.current.length) {
        // Let a moving slider or a run of strokes settle into one request.
        await wait(90)
        const batch = queue.current
        queue.current = []
        const { revision, nodes, tick } = live.current!
        const reply = (await rpc({
          op: 'graph',
          revision,
          nodes,
          active: focus.current,
          since: tick,
        })) as Snapshot
        if (reply.conflict) {
          queue.current = [...batch, ...queue.current]
          forget()
          adopt({ ...reply, nodes: queue.current.reduce((list, change) => change(list), reply.nodes!) })
        } else adopt({ ...reply, nodes: live.current!.nodes })
      }
    } catch (e: any) {
      queue.current = []
      calls.current.notify(e.message || '操作失败')
      sending.current = false
      await load()
    } finally {
      sending.current = false
    }
  }
  function apply(change: Change) {
    const nodes = change(live.current!.nodes)
    if (nodes === live.current!.nodes) return
    queue.current.push(change)
    adopt({ nodes })
    void flush()
  }
  /** Edits with the same label in quick succession undo as one step. */
  function mutate(change: Change, label = '') {
    const before = live.current!.nodes
    apply(change)
    if (live.current!.nodes === before) return
    const { label: last, at } = lastEdit.current
    if (!label || label !== last || Date.now() - at > 900) past.current.push(before)
    if (past.current.length > 60) past.current.shift()
    lastEdit.current = { label, at: Date.now() }
    future.current = []
  }
  function travel(from: Node[][], to: Node[][]) {
    const nodes = from.pop()
    if (!nodes) return
    to.push(live.current!.nodes)
    lastEdit.current = { label: '', at: 0 }
    apply(() => nodes)
  }
  function focusOn(id: string) {
    if (!id || id === focus.current) return
    focus.current = id
    queue.current.push((nodes) => nodes)
    void flush()
  }
  /** Resolves once every local change has reached the server. */
  async function saved() {
    while (sending.current || queue.current.length) await wait(30)
    return live.current!
  }
  useEffect(() => {
    let timer = 0,
      stopped = false
    start(() => void load(), fail)
    let asked = 0
    const tick = async () => {
      // Quick while something is being worked on, slow while only watching for Codex.
      const due = unfinished(live.current) || (!document.hidden && Date.now() - asked > 2300)
      if (live.current && !sending.current && due) {
        asked = Date.now()
        try {
          receive(await rpc({ op: 'poll', since: live.current.tick }))
        } catch {}
      }
      if (!stopped) timer = window.setTimeout(tick, 300)
    }
    timer = window.setTimeout(tick, 300)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])
  useEffect(() => {
    if (!ws) return
    const t = setTimeout(() => context(ws), 250)
    return () => clearTimeout(t)
  }, [ws?.revision, ws?.tick])
  return {
    ws,
    failure,
    load,
    adopt,
    receive,
    mutate,
    focusOn,
    saved,
    undo: () => travel(past.current, future.current),
    redo: () => travel(future.current, past.current),
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  }
}
