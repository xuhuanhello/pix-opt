import { useEffect, useMemo, useRef, useState } from 'react'
import { Save } from 'lucide-react'
import { num, type Edit } from '../style'
import { paint } from '../paint'
import type { Of } from '../graph'
import { usePicture } from './pictures'

export type SavePixels = (node: string, image: string, edits: Edit[]) => Promise<string>

// Drawing stays in the browser until Save. One history entry is one pointer stroke.
export function useDraft(
  node: Of<'tidy'> | undefined,
  image: string | undefined,
  seconds: number,
  save: SavePixels,
  exit: () => void,
) {
  const [base] = useState(() => ({ edits: node?.edits ?? [], image }))
  const [strokes, set] = useState<Edit[][]>([]),
    [redo, stash] = useState<Edit[][]>([])
  const [saved, checkpoint] = useState<Edit[]>()
  const [saving, working] = useState(false),
    [error, fail] = useState(''),
    [asking, ask] = useState(false)
  const [savedImage, setImage] = useState(image)
  const dirty = strokes.at(-1) !== saved
  const edits = useMemo(() => strokes.flat(), [strokes])
  const push = (stroke: Edit[]) => {
    set((all) => [...all, stroke])
    stash([])
    fail('')
  }
  const undo = strokes.length
    ? () => {
        stash([...redo, strokes.at(-1)!])
        set(strokes.slice(0, -1))
      }
    : undefined
  const again = redo.length
    ? () => {
        set([...strokes, redo.at(-1)!])
        stash(redo.slice(0, -1))
      }
    : undefined
  async function commit(leave = false) {
    if (!node || !savedImage || saving || !dirty) return
    working(true)
    fail('')
    try {
      setImage(await save(node.id, savedImage, [...base.edits, ...edits]))
      checkpoint(strokes.at(-1))
      if (leave) exit()
    } catch (e: any) {
      fail(e.message)
      ask(false)
    } finally {
      working(false)
    }
  }
  function close() {
    if (saving) return
    if (dirty) ask(true)
    else exit()
  }
  const saveNow = useRef(commit)
  saveNow.current = commit
  useEffect(() => {
    if (!dirty || !seconds || asking || saving || error) return
    const timer = window.setTimeout(() => void saveNow.current(), seconds * 1000)
    return () => clearTimeout(timer)
  }, [dirty, seconds, asking, saving, error])
  useEffect(() => {
    if (!dirty) return
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    addEventListener('beforeunload', guard)
    return () => removeEventListener('beforeunload', guard)
  }, [dirty])
  return {
    base,
    image: savedImage,
    edits,
    dirty,
    saving,
    asking,
    error,
    push,
    undo,
    redo: again,
    commit,
    close,
    cancel: () => ask(false),
  }
}

export function LeaveDialog({
  save,
  discard,
  cancel,
  busy,
}: {
  save: () => void
  discard: () => void
  cancel: () => void
  busy: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className="leave"
      ref={dialog}
      aria-labelledby="leave-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) cancel()
      }}
    >
      <Save />
      <h2 id="leave-title">要保存这些笔触吗？</h2>
      <p>不保存会丢掉上次保存之后画的内容。</p>
      <div>
        <button disabled={busy} onClick={cancel}>
          继续编辑
        </button>
        <span className="spacer" />
        <button className="danger" disabled={busy} onClick={discard}>
          不保存
        </button>
        <button className="primary" disabled={busy} onClick={save}>
          {busy ? '保存中' : '保存'}
        </button>
      </div>
    </dialog>
  )
}

// Apply the same four-connected flood fill and palette checks as the exporter.
export function DraftCanvas({
  image,
  edits,
  colors,
  width,
  height,
}: {
  image: string
  edits: Edit[]
  colors: string[]
  width: number
  height: number
}) {
  const output = useRef<HTMLCanvasElement>(null)
  const src = usePicture(image)
  const [base, cache] = useState<{ pixels: Int32Array; frame: ImageData }>()
  useEffect(() => {
    if (!src) return
    const ctx = output.current!.getContext('2d', { willReadFrequently: true })!
    const origin = new Image()
    origin.onload = () => {
      ctx.drawImage(origin, 0, 0)
      const frame = ctx.getImageData(0, 0, width, height),
        rgba = frame.data
      const pixels = new Int32Array(width * height)
      for (let i = 0, j = 0; i < pixels.length; i++, j += 4)
        pixels[i] = rgba[j + 3] ? (rgba[j] << 16) | (rgba[j + 1] << 8) | rgba[j + 2] : -1
      cache({ pixels, frame })
    }
    origin.src = src
    return () => {
      origin.onload = null
    }
  }, [src, width, height])
  useEffect(() => {
    if (!base) return
    const pixels = base.pixels.slice(),
      rgba = base.frame.data
    paint(pixels, width, edits, colors.map(num))
    for (let i = 0, j = 0; i < pixels.length; i++, j += 4) {
      const p = pixels[i]
      rgba[j] = (p >> 16) & 255
      rgba[j + 1] = (p >> 8) & 255
      rgba[j + 2] = p & 255
      rgba[j + 3] = p === -1 ? 0 : 255
    }
    output.current!.getContext('2d')!.putImageData(base.frame, 0, 0)
  }, [base, edits, colors, width])
  return <canvas className="sharp" width={width} height={height} aria-label="笔触预览" ref={output} />
}
