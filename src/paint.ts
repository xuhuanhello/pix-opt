import { num, type Edit } from './style'

const dirs = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
]
export function around(i: number, w: number, h: number, diagonal = false) {
  const a: number[] = [],
    x = i % w,
    y = (i - x) / w
  for (let k = 0; k < (diagonal ? 8 : 4); k++) {
    const [dx, dy] = dirs[k]
    if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) a.push(i + dy * w + dx)
  }
  return a
}

export function paint(buf: Int32Array, w: number, edits: Edit[], pal: number[]) {
  for (const edit of edits) {
    if (edit.op === 'protect') continue
    const at = edit.y * w + edit.x,
      target = buf[at]
    const color = edit.op === 'erase' || edit.op === 'cut' ? -1 : num(edit.color || '#000000')
    if (color >= 0 && !pal.includes(color)) throw Error('手绘颜色必须在当前色卡中')
    if (target === color) continue
    buf[at] = color
    if (edit.op !== 'fill' && edit.op !== 'cut') continue
    const stack = [at]
    while (stack.length) {
      const i = stack.pop()!
      for (const j of around(i, w, buf.length / w))
        if (buf[j] === target) {
          buf[j] = color
          stack.push(j)
        }
    }
  }
}
