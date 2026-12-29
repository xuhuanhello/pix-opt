import { around, paint } from './paint'
import { polishArmor, refine } from './refine'
import { boundary, decode, encode, info, packed, unpack } from './pixels'
import { resample } from './grid'
import { distance, family, lab, match, paletteFor } from './colors'
import {
  editSchema,
  hex,
  MECH,
  num,
  presetSchema,
  VERSION,
  type Preset,
  type Report,
  type Spot,
} from './style'
import { createHash } from 'node:crypto'
import { parentPort } from 'node:worker_threads'

function trim(raw: Int32Array, w: number, hold: Uint8Array) {
  const h = raw.length / w,
    b = boundary(raw, w)
  let edge = 0,
    dark = 0,
    black = 0
  for (let i = 0; i < raw.length; i++) {
    if (b[i]) edge++
    if (raw[i] !== 0) continue
    black++
    if (around(i, w, h).some((j) => raw[j] > 0 && family(raw[j]) === 1)) dark++
  }
  if (black < 20 || dark / black < 0.74 || black < edge * 0.9) return 0
  let n = 0
  const toRemove: number[] = []
  for (let i = 0; i < raw.length; i++)
    if (
      !hold[i] &&
      raw[i] === 0 &&
      (i < w ||
        i >= raw.length - w ||
        i % w === 0 ||
        i % w === w - 1 ||
        around(i, w, h, true).some((j) => raw[j] < 0))
    )
      toRemove.push(i)
  // A second rim can seal a 1px hole. Remove only nearby black with dark backing.
  const rim = new Set(toRemove)
  for (let i = 0; i < raw.length; i++)
    if (raw[i] === 0 && !hold[i] && !rim.has(i)) {
      const a = around(i, w, h, true)
      if (a.some((j) => rim.has(j)) && a.some((j) => raw[j] > 0 && family(raw[j]) === 1)) toRemove.push(i)
    }
  for (const i of toRemove) {
    raw[i] = -1
    n++
  }
  return n
}
// An edge flood cannot reach negative space enclosed by limbs. Only clear
// elongated, near-white pockets with dark walls on a known white matte.
function clearGaps(raw: Int32Array, w: number, hold: Uint8Array) {
  const seen = new Uint8Array(raw.length),
    q = new Int32Array(raw.length),
    h = raw.length / w
  const white = (c: number) => c >> 16 >= 218 && ((c >> 8) & 255) >= 218 && (c & 255) >= 218
  let cleared = 0
  for (let i = 0; i < raw.length; i++) {
    if (seen[i] || !white(raw[i])) continue
    let n = 1,
      protectedGap = false,
      walls = 0,
      dark = 0,
      lo = w,
      hi = 0,
      top = h,
      bottom = 0
    seen[i] = 1
    q[0] = i
    for (let j = 0; j < n; j++) {
      const k = q[j],
        x = k % w,
        y = (k - x) / w
      lo = Math.min(lo, x)
      hi = Math.max(hi, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      if (hold[k]) protectedGap = true
      for (const a of around(k, w, h)) {
        if (white(raw[a])) {
          if (!seen[a]) {
            seen[a] = 1
            q[n++] = a
          }
        } else {
          walls++
          if (raw[a] >= 0 && Math.max(raw[a] >> 16, (raw[a] >> 8) & 255, raw[a] & 255) < 90) dark++
        }
      }
    }
    const dx = hi - lo + 1,
      dy = bottom - top + 1
    const elongated = Math.max(dx, dy) >= (n >= 256 ? 1.4 : 1.9) * Math.min(dx, dy)
    if (protectedGap || n < 32 || !walls || dark < walls * 0.84 || !elongated) continue
    for (let j = 0; j < n; j++) raw[q[j]] = -1
    cleared += n
  }
  return cleared
}
// Shade reduction is local to a connected material face. Keep both ends of its ramp.
function faces(buf: Int32Array, w: number, p: Preset, hold: Uint8Array) {
  const h = buf.length / w,
    seen = new Uint8Array(buf.length),
    q = new Int32Array(buf.length)
  const keep = new Set(p.locked.map(num))
  for (let start = 0; start < buf.length; start++) {
    if (seen[start] || buf[start] < 0) continue
    const f = family(buf[start])
    if (f < 2) continue
    const freq = new Map<number, number>()
    q[0] = start
    seen[start] = 1
    let end = 1
    for (let t = 0; t < end; t++) {
      const i = q[t],
        c = buf[i]
      freq.set(c, 1 + (freq.get(c) || 0))
      for (const j of around(i, w, h))
        if (!seen[j] && family(buf[j]) === f && Math.abs(((buf[j] >> 8) & 255) - ((c >> 8) & 255)) < 34) {
          seen[j] = 1
          q[end++] = j
        }
    }
    if (freq.size <= p.tones) continue
    const cs = [...freq.keys()].sort((a, b) => lab(a)[0] - lab(b)[0])
    const top = [...cs].sort((a, b) => freq.get(b)! - freq.get(a)!)[0]
    const selected = p.tones === 1 ? [top] : [cs[0], cs.at(-1)!]
    if (p.tones === 3) selected.push(cs.slice(1, -1).sort((a, b) => freq.get(b)! - freq.get(a)!)[0])
    const near = match(selected, false)
    for (let t = 0; t < end; t++) {
      const i = q[t]
      if (!hold[i] && !keep.has(buf[i])) buf[i] = near(buf[i])
    }
  }
}
// Dark emblems and recessed slots embedded in warm armor use its darkest ink.
// Flood entire features so narrow diagonals and holes keep their shape.
function inlays(buf: Int32Array, w: number, edge: Uint8Array, hold: Uint8Array) {
  const seen = new Uint8Array(buf.length),
    h = buf.length / w,
    q = new Int32Array(buf.length)
  const ink = (c: number) => c === 0x16161c || c === 0x282931 || c === 0x3a3b44
  for (let start = 0; start < buf.length; start++) {
    if (seen[start] || !ink(buf[start])) continue
    q[0] = start
    seen[start] = 1
    let n = 1,
      hot = 0,
      total = 0
    for (let t = 0; t < n; t++) {
      for (const j of around(q[t], w, h)) {
        if (ink(buf[j])) {
          if (!seen[j]) {
            seen[j] = 1
            q[n++] = j
          }
        } else {
          total++
          if (!edge[j] && material(buf[j]) === 3) hot++
        }
      }
    }
    if (n > Math.min(2000, buf.length * 0.05) || hot < total * 0.7 || hot < 4) continue
    for (let t = 0; t < n; t++) if (!hold[q[t]]) buf[q[t]] = 0x46200d
  }
}
// Resolve a seam once on one side. Wide dark interiors remain filled.
function seams(
  buf: Int32Array,
  w: number,
  edge: Uint8Array,
  pal: number[],
  hold: Uint8Array,
  mech: boolean,
  black = false,
) {
  const h = buf.length / w,
    out = buf.slice()
  const dark = pal.filter((v) => v !== 0).sort((a, b) => lab(a)[0] - lab(b)[0])[0] ?? 0
  const brown = mech && pal.includes(0x46200d) ? 0x46200d : dark
  const types = Uint8Array.from(buf, family)
  const warm = (v: number) => v === 3 || v === 4
  for (let i = w; i < buf.length - w; i++) {
    const x = i % w
    if (x === 0 || x === w - 1 || edge[i] || hold[i] || buf[i] < 0) continue
    const f = types[i],
      l = types[i - 1],
      r = types[i + 1],
      u = types[i - w],
      d = types[i + w]
    if (!l || !r || !u || !d) continue
    if (f === 1) {
      if (!mech) continue
      // Keep the dark core of a wide shadow. Extend the adjacent face over the
      // outside of a thick stroke only where two dark pixels back that face.
      const adjacent = around(i, w, h, true)
      const interior = adjacent.filter((j) => types[j] === 1 && !edge[j]).length
      const fill = adjacent.filter((j) => types[j] >= 2)
      const direct = [i - w, i + w, i - 1, i + 1].filter((j) => types[j] >= 2)

      // For two opposing faces sharing a two-pixel seam, erode a single side.
      const backed = direct.some((j) => {
        const k = 2 * i - j
        if (types[k] !== 1) return false
        const next = k + (i - j)
        return edge[k] || types[next] === 1 || i < k
      })
      if (
        backed &&
        fill.length >= 2 &&
        interior >= 2 &&
        interior + adjacent.filter((j) => edge[j]).length >= 4
      ) {
        const candidates = direct.map((j) => buf[j])
        const support = (c: number) => fill.filter((j) => buf[j] === c).length
        candidates.sort((a, b) => support(b) - support(a))
        if (support(candidates[0]) >= 2) out[i] = candidates[0]
      }
      continue
    }
    if (f === 2 && mech && warm(l) && warm(r) && warm(u) && warm(d)) out[i] = brown
    // A long interface between unlike materials, not a brightness change.
    if (f < 2 || [l, r, u, d].some((v) => v <= 1) || (f === family(brown) && buf[i] === brown)) continue
    for (const j of [i + 1, i + w]) {
      const g = types[j],
        step = j === i + 1 ? w : 1
      if (g < 2 || f === g || edge[j] || hold[j] || buf[j] === brown || (warm(f) && warm(g))) continue
      if (types[i - step] !== f || types[i + step] !== f || types[j - step] !== g || types[j + step] !== g)
        continue
      if (distance(lab(buf[i]), lab(buf[j])) < 0.019) continue
      const k = lab(buf[i])[0] < lab(buf[j])[0] ? i : j
      out[k] = black ? 0 : warm(types[k]) ? brown : dark
    }
  }
  buf.set(out)
  if (mech && pal.includes(0x46200d)) inlays(buf, w, edge, hold)
}
// Use the original color evidence as well. A tight palette can hide a wrong hue.
function material(c: number) {
  const f = family(c)
  return f === 4 ? 3 : f
}
function clean(buf: Int32Array, raw: Int32Array, w: number, p: Preset, hold: Uint8Array) {
  if (p.noise === 'off') return 0
  const h = buf.length / w,
    q = new Int32Array(buf.length),
    seen = new Uint8Array(buf.length)
  const types = Uint8Array.from(raw, material)
  let replaced = 0
  for (let start = 0; start < buf.length; start++) {
    const f = types[start]
    // A red speck can merge with a gold face in the material flood. Require a
    // completely flat original ring so diagonal strokes and gradients survive.
    const left = start - 1
    if (
      f >= 2 &&
      types[left] === f &&
      !hold[start] &&
      buf[start] > 0 &&
      buf[left] > 0 &&
      buf[start] !== buf[left]
    ) {
      const ring = around(start, w, h, true)
      if (
        ring.length === 8 &&
        ring.every((j) => raw[j] === raw[left] && buf[j] === buf[left]) &&
        lab(raw[start])[0] <= 0.88 &&
        distance(lab(raw[start]), lab(raw[left])) > 0.042
      ) {
        buf[start] = buf[left]
        replaced++
      }
    }
    if (f === 0 || seen[start]) continue
    let n = 1
    seen[start] = 1
    q[0] = start
    for (let t = 0; t < n; t++)
      for (const j of around(q[t], w, h))
        if (!seen[j] && types[j] === f) {
          q[n++] = j
          seen[j] = 1
        }
    if (n > p.island) continue
    const neighbors = new Set<number>()
    let diagonal = false,
      protectedPixel = false
    for (let t = 0; t < n; t++) {
      const i = q[t]
      if (hold[i]) protectedPixel = true
      for (const j of around(i, w, h, true)) {
        if (types[j] === f) {
          if (!seen[j] || !q.subarray(0, n).includes(j)) diagonal = true
        } else neighbors.add(j)
      }
    }
    const counts = new Map<number, number>()
    let other = 0
    for (const j of neighbors)
      if (types[j] >= 2) {
        other++
        counts.set(buf[j], (counts.get(buf[j]) || 0) + 1)
      }
    if (other < 2 || other * 2 < neighbors.size) continue
    const [c, votes] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
    const bright = lab(raw[start])[0] > 0.88 || (buf[start] === 0 && p.outline !== 'keep')
    // Quantization can disguise a blue/green fleck as steel. Only expand removal to
    // compact groups in a uniform field, never to runs, corners of the canvas or diagonals.
    const blob =
      p.refine &&
      f >= 5 &&
      material(c) !== f &&
      n >= 2 &&
      n <= 4 &&
      votes === neighbors.size &&
      q.subarray(0, n).every((i, _, group) => {
        const x = i % w,
          y = (i - x) / w
        return (
          x > 0 &&
          x < w - 1 &&
          y > 0 &&
          y < h - 1 &&
          group.every((j) => Math.abs(x - (j % w)) <= 1 && Math.abs(y - Math.floor(j / w)) <= 1) &&
          lab(raw[i])[0] <= 0.88 &&
          distance(lab(raw[i]), lab(c)) > 0.042
        )
      })
    const obvious =
      buf[start] !== c &&
      (blob ||
        (n === 1 &&
          votes >= 7 &&
          neighbors.size === 8 &&
          !bright &&
          distance(lab(raw[start]), lab(c)) > 0.042))
    if (!obvious || diagonal || protectedPixel) continue
    for (let t = 0; t < n; t++) buf[q[t]] = c
    replaced++
  }
  return replaced
}

// A small region can be deliberate, or two passes may cancel each other.
// Group only actual, adjacent before → after pairs, after applying the user's edits.
function suggestions(before: Int32Array, after: Int32Array, w: number) {
  const spots: Spot[] = [],
    h = before.length / w
  const seen = new Uint8Array(before.length)
  let candidates = 0
  for (let i = 0; i < before.length; i++) {
    if (seen[i] || before[i] < 0 || after[i] < 0 || before[i] === after[i]) continue
    const group = [i]
    seen[i] = 1
    for (const cell of group) {
      for (const j of around(cell, w, h, true)) {
        if (seen[j] || before[j] !== before[i] || after[j] !== after[i]) continue
        seen[j] = 1
        group.push(j)
      }
    }
    candidates++
    if (spots.length < 250)
      spots.push({
        x: i % w,
        y: Math.floor(i / w),
        area: group.length,
        color: hex(before[i]),
        change: hex(after[i]),
        kind: group.length === 1 ? 'outlier' : 'detail',
      })
  }
  return { spots, candidates }
}
// A canvas switches between pictures, so keep the last few sampled grids.
type Sampled = { image: Awaited<ReturnType<typeof resample>>; meta: Report['input'] }
const grids = new Map<string, Sampled>()
export async function processImage(bytes: Buffer, settings: unknown, actions: unknown = []) {
  const p = presetSchema.parse(settings),
    edits = editSchema.array().max(20000).parse(actions)
  const start = performance.now()
  const key = createHash('sha256')
    .update(bytes)
    .update(JSON.stringify([p.background, p.grid, p.width, p.height, p.refine && p.noise !== 'off']))
    .digest('hex')
  let cache = grids.get(key)
  if (!cache) {
    const src = decode(bytes),
      meta = info(src)
    if (!meta.visible) throw Error('图片完全透明')
    cache = { image: await resample(src, meta, p), meta }
  }
  grids.delete(key)
  grids.set(key, cache)
  if (grids.size > 6) grids.delete(grids.keys().next().value!)
  const { im, grid } = cache.image,
    { width: w, height: h } = im,
    steps = [...cache.image.steps]
  const raw = packed(im, p.alpha)
  if (!raw.some((v) => v >= 0)) throw Error('画面为空，请检查透明阈值和背景选项')
  const hold = new Uint8Array(raw.length),
    locked = new Set(p.locked.map(num))
  for (let i = 0; i < raw.length; i++) if (locked.has(raw[i])) hold[i] = 1
  for (const e of edits) {
    if (e.x >= w || e.y >= h) throw Error('修正坐标超出画布，请清除单图修正')
    if (e.op === 'protect') hold[e.x + e.y * w] = 1
  }
  const gaps = cache.image.whiteMatte ? clearGaps(raw, w, hold) : 0
  if (gaps) steps.push('清除了 ' + gaps + ' 格封闭白底。若有白色细节丢失，可在区域内标记保护。')
  const pal = paletteFor(raw, p, []),
    set = new Set(pal),
    map = match(pal, p.outline !== 'keep')
  const matches = raw.every((v) => v < 0 || set.has(v))
  const trimmed = p.trimDouble && p.outline !== 'keep' && !matches ? trim(raw, w, hold) : 0
  const b = boundary(raw, w)
  const mech = p.palette.length === MECH.length && MECH.every((c) => p.palette.includes(c))
  const warm = mech ? pal.filter((c) => [3, 4].includes(family(c))) : []
  // Reserve the darkest armor shade for seams, keep the next shade for faces.
  const shades = warm.filter((c) => c !== 0x46200d)
  const armor = shades.length ? match(shades, false) : undefined
  const buf = raw.map((v, i) =>
    v < 0
      ? -1
      : hold[i] && set.has(v)
        ? v
        : b[i] && p.outline !== 'keep'
          ? 0
          : set.has(v) && v !== 0
            ? v
            : armor && [3, 4].includes(family(v))
              ? armor(v)
              : map(v),
  )
  const pass = matches && p.tones === 3 && p.palette.length > 0 && raw.every((v, i) => !b[i] || v === 0)
  const parts = p.outline === 'parts'
  const beforeBlack = parts && p.blackSeams ? buf.slice() : undefined
  if (beforeBlack) seams(buf, w, b, pal, hold, false, true)
  else if (!pass && parts && !p.refine) seams(buf, w, b, pal, hold, mech)
  if (!pass) faces(buf, w, p, hold)
  const fullArmor = mech && MECH.every((c) => set.has(num(c)))
  let preview: Int32Array<ArrayBuffer> | undefined
  if (parts && (p.blackSeams || (p.refine && !pass))) {
    const detail = refine(buf, raw, w, b, hold, beforeBlack, fullArmor, p.noise, cache.image.crisp)
    preview = detail.preview
    steps.push('收细接缝，邻近色面补入 ' + detail.changed + ' 格')
    if (detail.isolated && !preview) steps.push('合并孤立色点 ' + detail.isolated + ' 格')
  }
  if (!preview && p.noise === 'review') preview = buf.slice()
  const replaced = clean(buf, raw, w, p, hold)
  if (parts && p.refine && !p.blackSeams && p.noise !== 'off' && fullArmor) {
    polishArmor(buf, w, hold, p, steps)
  }
  paint(buf, w, edits, pal)
  if (preview) paint(preview, w, edits, pal)
  const noise = preview ? suggestions(preview, buf, w) : { spots: [], candidates: 0 }
  const result = preview ?? buf
  const frame = unpack(result, w),
    output = info(frame, result)
  if (!output.visible) throw Error('修正后没有可见像素')
  if (output.colors > p.maxColors || output.soft > 0) throw Error('导出校验失败')
  if (output.missed && p.outline !== 'keep') steps.push('保护或手绘覆盖了部分外缘')
  if (output.solidBlack) steps.push('请检查纯黑区域与细小连接处')
  if (!output.edge) steps.push('没有透明边界，可尝试去底')
  if (noise.candidates > noise.spots.length) steps.push('仅列出前 250 处建议')
  const png = encode(frame)
  const report: Report = {
    version: VERSION,
    input: cache.meta,
    output,
    palette: pal.map(hex),
    grid,
    steps,
    ...noise,
    replaced: preview ? 0 : replaced,
    trimmed,
    ms: Math.round(performance.now() - start),
  }
  return { png: png.toString('base64'), report }
}
if (parentPort)
  parentPort.on('message', async ({ bytes, settings, actions }) => {
    try {
      parentPort!.postMessage({ value: await processImage(Buffer.from(bytes), settings, actions) })
    } catch (err) {
      parentPort!.postMessage({ error: (err as Error).message })
    }
  })
