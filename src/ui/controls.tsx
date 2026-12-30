import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

const mac = /Mac|iPhone|iPad/.test(navigator.platform)
/** A shortcut as this keyboard writes it, from "s", "shift z" or "enter". */
export function keys(combo: string) {
  const [last, shift] = combo.split(' ').reverse(),
    key = last[0].toUpperCase() + last.slice(1)
  return mac ? (shift ? '⇧⌘' : '⌘') + key : 'Ctrl + ' + (shift ? 'Shift + ' : '') + key
}

export function Group({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="group">
      <h3>{title}</h3>
      {children}
    </section>
  )
}
export function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="row" title={hint}>
      <span>{title}</span>
      {children}
    </div>
  )
}
export function Modes<T extends string>({
  label,
  items,
  value,
  change,
}: {
  label: string
  items: readonly (readonly [T, string])[]
  value: T
  change: (v: T) => void
}) {
  return (
    <div className="modes" role="group" aria-label={label}>
      {items.map(([id, name]) => (
        <button key={id} aria-pressed={value === id} onClick={() => change(id)}>
          {name}
        </button>
      ))}
    </div>
  )
}
export function NumberField(props: {
  value: number
  min: number
  max: number
  change: (v: number) => void
  title: string
}) {
  const { value, min, max, change, title } = props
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
/** Reports a color once, when the system picker closes. React's onChange fires on every drag step. */
export function ColorInput({
  value,
  label,
  commit,
}: {
  value: string
  label: string
  commit: (c: string) => void
}) {
  const input = useRef<HTMLInputElement>(null),
    latest = useRef(commit)
  latest.current = commit
  useEffect(() => {
    const node = input.current!
    const done = () => latest.current(node.value.toUpperCase())
    node.addEventListener('change', done)
    return () => node.removeEventListener('change', done)
  }, [])
  useEffect(() => {
    input.current!.value = value
  }, [value])
  return <input ref={input} type="color" aria-label={label} title={label} defaultValue={value} />
}

export type Item = {
  id: string
  label: string
  icon: LucideIcon
  run: () => void
  hint?: string
  disabled?: boolean
  danger?: boolean
  /** Starts a new section of the menu. */
  split?: boolean
}
/** A floating list. Closes on Escape, on a choice, and on a press anywhere else. */
export function Menu({
  x,
  y,
  title,
  items,
  close,
}: {
  x: number
  y: number
  title?: string
  items: Item[]
  close: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [place, settle] = useState<CSSProperties>({ left: x, top: y, visibility: 'hidden' })
  useEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = box.current!
    settle({
      left: Math.max(8, Math.min(x, innerWidth - w - 8)),
      top: Math.max(8, Math.min(y, innerHeight - h - 8)),
    })
  }, [x, y])
  useEffect(() => {
    const buttons = () => [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')]
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Element)) close()
    }
    const key = (e: KeyboardEvent) => {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
      if (e.key !== 'Escape' && !step) return
      e.preventDefault()
      e.stopPropagation()
      if (!step) return close()
      const all = buttons(),
        at = all.indexOf(document.activeElement as HTMLElement)
      all[(at + step + all.length) % all.length]?.focus()
    }
    const opener = document.activeElement as HTMLElement | null
    requestAnimationFrame(() => buttons()[0]?.focus({ preventScroll: true }))
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key, true)
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <div ref={box} className="menu" role="menu" data-ui style={place}>
      {title && <p>{title}</p>}
      {items.map(({ id, label, icon: Icon, hint, disabled, danger, split, run }, i) => (
        <button
          key={id}
          role="menuitem"
          disabled={disabled}
          className={(danger ? 'danger' : '') + (split && i ? ' split-above' : '')}
          onClick={() => {
            close()
            run()
          }}
        >
          <Icon />
          <span>
            {label}
            {hint && <small>{hint}</small>}
          </span>
        </button>
      ))}
    </div>
  )
}
/** Asks for a flow name. The answer is trimmed and never empty. */
export function NameDialog({
  title,
  value,
  confirm,
  busy,
  submit,
  close,
}: {
  title: string
  value: string
  confirm: string
  busy: boolean
  submit: (name: string) => void
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current!.showModal()
    dialog.current!.querySelector('input')!.select()
  }, [])
  return (
    <dialog
      className="flow-name"
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const name = String(new FormData(e.currentTarget).get('title')).trim()
          if (name) submit(name)
        }}
      >
        <strong>{title}</strong>
        <input
          autoFocus
          aria-label="流程名称"
          required
          maxLength={64}
          name="title"
          placeholder="流程名称"
          defaultValue={value}
        />
        <div>
          <button type="button" onClick={close}>
            取消
          </button>
          <button disabled={busy} type="submit" className="primary">
            {confirm}
          </button>
        </div>
      </form>
    </dialog>
  )
}
export const backgrounds = ['棋盘格', '浅色', '深色']
export function Background({ bg, setBg }: { bg: number; setBg: (n: number) => void }) {
  const next = (bg + 1) % backgrounds.length
  return (
    <button
      className="icon"
      title={'透明处显示为' + backgrounds[bg] + '，点击换成' + backgrounds[next]}
      aria-label={'透明底色 · ' + backgrounds[bg]}
      onClick={() => setBg(next)}
    >
      <span className={'chip bg' + bg} />
    </button>
  )
}
