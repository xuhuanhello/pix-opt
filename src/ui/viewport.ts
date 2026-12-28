import type { State } from './bridge'

export const MAX_ZOOM = 40
// Auto-fit is a command, never an implicit step in the manual zoom ladder.
export function stepZoom(z: number, delta: number) {
  if (!delta || (delta < 0 && z <= 1) || (delta > 0 && z >= MAX_ZOOM)) return z
  return delta > 0 ? Math.min(MAX_ZOOM, Math.floor(z) + 1) : Math.max(1, Math.ceil(z) - 1)
}
export function splitPercent(value: number) {
  return Math.max(0, Math.min(100, value))
}
export function anchoredZoom(z: number, next: number, center: number, offset: number, anchor: number) {
  return offset + (anchor - center - offset) * (1 - next / z)
}
export function splitClip(left: number, width: number, divider: number, reverse: boolean) {
  const x = Math.max(0, Math.min(width, divider - left))
  return reverse ? 'inset(0 0 0 ' + x + 'px)' : 'inset(0 ' + (width - x) + 'px 0 0)'
}

export function layersFor(state: State, source: string, resultKey: string) {
  const results = [
    { key: 'local', label: '本地整理', data: state.png },
    ...state.branches.map((b, i) => ({ key: b.key, label: b.name + ' · ' + (i + 1), data: b.png })),
  ]
  const output = results.find((v) => v.key === resultKey) ?? results[0]
  const alternatives = [
    { key: 'original', label: '原图 · ' + (state.source?.name || ''), data: state.source?.data },
    ...(state.ref ? [{ key: 'ref', label: '参考 · ' + state.ref.name, data: state.ref.data }] : []),
    ...results.filter((b) => b.key !== output.key),
  ]
  return {
    results,
    output,
    alternatives,
    baseline: alternatives.find((v) => v.key === source) ?? alternatives[0],
  }
}
