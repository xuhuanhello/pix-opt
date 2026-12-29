import { distance, family, lab } from './colors'
import { around } from './paint'
import type { Preset } from './style'

// Clockwise 8-neighbor patterns (NW bit 0). Phase membership adapted from scikit-image
// v0.25.2, _skeletonize_various_cy.pyx. See plugins/pix-opt/licenses/scikit-image-BSD.txt.
const passes = [
  [
    3, 6, 7, 10, 11, 12, 14, 15, 28, 30, 31, 40, 60, 112, 120, 124, 130, 131, 134, 135, 143, 159, 160, 161,
    193, 194, 195, 198, 199, 207, 225, 227, 231, 240, 241, 243,
  ],
  [
    7, 10, 15, 24, 26, 28, 30, 31, 40, 56, 60, 62, 63, 96, 104, 108, 112, 120, 124, 126, 130, 135, 160, 176,
    192, 193, 195, 199, 224, 225, 240, 241, 248, 249, 252,
  ],
].map((list) => Uint8Array.from({ length: 256 }, (_, k) => Number(list.includes(k))))
// Two alternating Zhang–Suen thinning passes. Keep endpoints and connected strokes.
function centerlines(ink: Uint8Array, w: number, pins?: Uint8Array) {
  const line = ink.slice()
  const drop = new Int32Array(line.length)
  for (let round = 0; round < 12; round++) {
    let changed = false
    for (const phase of passes) {
      let count = 0
      for (let i = w + 1; i < line.length - w - 1; i++) {
        if (!line[i] || pins?.[i] || i % w === 0 || i % w === w - 1) continue
        const n = line[i - w],
          e = line[i + 1],
          s = line[i + w],
          a = line[i - 1]
        const ne = line[i - w + 1],
          se = line[i + w + 1],
          sw = line[i + w - 1],
          nw = line[i - w - 1]
        if (phase[nw + 2 * n + 4 * ne + 8 * e + 16 * se + 32 * s + 64 * sw + 128 * a]) drop[count++] = i
      }
      for (let j = 0; j < count; j++) line[drop[j]] = 0
      if (count) changed = true
    }
    if (!changed) break
  }
  return line
}

// The two ramps in MECH are ordered from shadow to highlight. Only polish the
// completed palette, before manual paint. A review simulates the same decisions.
const bronze = 0x914e22
const glow = 0xfff2a8
const warm = (c: number) => family(c) >= 3

// A uniform ribbon has an exact answer. Skeletonizing it can shorten vertical
// strokes or leave the middle of a long diagonal two cells wide.
function pairedStroke(group: Int32Array, w: number, alongX: boolean, line: Uint8Array) {
  const slices = new Map<number, number[]>()
  const step = alongX ? w : 1
  for (const i of group) {
    const key = alongX ? i % w : Math.floor(i / w)
    const pair = slices.get(key)
    if (pair) pair.push(i)
    else slices.set(key, [i])
  }
  for (const [key, pair] of slices) {
    if (pair.length !== 2 || Math.abs(pair[0] - pair[1]) !== step) return
    const prev = slices.get(key - 1)
    if (prev && Math.abs(Math.min(...pair) - Math.min(...prev) - (alongX ? 1 : w)) > step) return
  }
  for (const pair of slices.values()) {
    line[Math.min(...pair)] = 1
    line[Math.max(...pair)] = 0
  }
}

export function polishArmor(buf: Int32Array, w: number, hold: Uint8Array, p: Preset, steps: string[]) {
  const h = buf.length / w
  const limit = Math.min(p.island, 6)
  const seen = new Uint8Array(buf.length),
    q = new Int32Array(buf.length)
  let shards = 0,
    burrs = 0,
    seams = 0
  // Flood in eight directions. A disconnected midtone may be a piece of a fine
  // line. Join it to the nearer shade only if every cell touches that shade.
  for (let start = 0; start < buf.length; start++) {
    const c = buf[start]
    if (seen[start] || c <= 0 || c === glow || c === 0x46200d || c === 0x16161c) continue
    q[0] = start
    seen[start] = 1
    let end = 1
    const rim = new Set<number>()
    for (let t = 0; t < end; t++) {
      for (const j of around(q[t], w, h, true)) {
        if (buf[j] !== c) {
          if (end <= limit) rim.add(j)
        } else if (!seen[j]) {
          q[end++] = j
          seen[j] = 1
        }
      }
    }
    if (end > limit) continue
    const group = q.subarray(0, end)
    if (group.some((i) => hold[i] || i < w || i >= buf.length - w || i % w === 0 || i % w === w - 1)) continue
    const ring = [...rim].map((i) => buf[i])
    if (ring.some((v) => v <= 0 || v === glow)) continue
    let fill: number
    if (
      end === 1 &&
      ring.every((v) => v === ring[0]) &&
      c < ring[0] &&
      distance(lab(c), lab(ring[0])) > 0.042
    ) {
      fill = ring[0]
    } else if (c === 0x282931 && ring.includes(0x46200d) && ring.every(warm)) {
      // A steel fleck continuing a recessed bronze contour keeps its shape.
      fill = 0x46200d
    } else {
      const colors = [...new Set(ring)].sort((a, b) => a - b)
      if (colors.length !== 2 || colors.some((v) => warm(v) !== warm(c))) continue
      const [lo, hi] = colors
      if (c <= lo || c >= hi || colors.some((v) => ring.filter((k) => k === v).length < 2)) continue
      fill = distance(lab(c), lab(lo)) <= distance(lab(c), lab(hi)) ? lo : hi
      if (!group.some((i) => around(i, w, h).some((j) => buf[j] === c))) continue
      if (!group.every((i) => around(i, w, h, true).some((j) => buf[j] === fill))) continue
    }
    for (const i of group) buf[i] = fill
    shards++
  }

  // Anchor broad shadows, light fittings and endpoints before thinning the
  // material-colored creases. Removing their tips afterwards can break diagonals.
  const ink = Uint8Array.from(buf, (c) => Number(c === bronze)),
    pins = new Uint8Array(buf.length)
  seen.fill(0)
  const strokes: Int32Array[] = []
  const ribbons: { group: Int32Array; alongX: boolean }[] = []
  let end = 0
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue
    let left = w,
      right = -1,
      top = h,
      bottom = -1,
      free = true
    const begin = end
    q[end++] = start
    seen[start] = 1
    for (let t = begin; t < end; t++) {
      const i = q[t],
        x = i % w,
        y = (i - x) / w,
        ns = around(i, w, h, true)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      let count = 0
      for (const j of ns) {
        if (!ink[j]) {
          if (!warm(buf[j]) || buf[j] === 0x46200d || buf[j] === glow) pins[i] = 1
        } else {
          count++
          if (!seen[j]) {
            q[end++] = j
            seen[j] = 1
          }
        }
      }
      if (hold[i] || ns.length < 8) pins[i] = 1
      if (pins[i]) free = false
      if (count <= 2 || count === 8) pins[i] = 1
      if (count === 8) for (const j of ns) pins[j] = 1
    }
    const width = right - left + 1,
      height = bottom - top + 1,
      span = Math.max(width, height)
    if (span < 10 || end - begin > 4 * span) continue
    const group = q.subarray(begin, end)
    strokes.push(group)
    if (free && (group.length === 2 * width || group.length === 2 * height))
      ribbons.push({ group, alongX: group.length === 2 * width })
  }
  if (strokes.length) {
    const line = centerlines(ink, w, pins)
    for (const { group, alongX } of ribbons) pairedStroke(group, w, alongX, line)
    for (const group of strokes) {
      let changed = false
      for (const i of group) {
        if (line[i]) continue
        const j = around(i, w, h, true).find((j) => !ink[j])
        if (j === undefined) continue
        buf[i] = buf[j]
        changed = true
      }
      if (changed) seams++
    }
  }

  // A flat five-cell run with a single tooth. Require a solid backing strip
  // so a pointed corner, a narrow stroke or the center of a sight survives.
  for (let i = 2 * w; i < buf.length - 2 * w; i++) {
    const c = buf[i]
    if (hold[i] || c <= 0 || c === glow || i % w < 2 || i % w >= w - 2) continue
    for (const across of [1, w]) {
      const b = buf[i - across],
        step = across === 1 ? w : 1
      if (
        b <= 0 ||
        b === c ||
        b === glow ||
        buf[i + across] !== b ||
        buf[i + 2 * across] !== b ||
        buf[i - 2 * across] !== b
      )
        continue
      const back = buf[i + step] === c ? step : -step
      if (buf[i + back] !== c || buf[i - back] !== b || warm(c) !== warm(b)) continue
      if (distance(lab(c), lab(b)) > 0.08) continue
      if (
        buf[i + back - across] !== c ||
        buf[i + back + across] !== c ||
        buf[i - back - across] !== b ||
        buf[i - back + across] !== b
      )
        continue
      if (buf[i + back - 2 * across] !== c && buf[i + back + 2 * across] !== c) continue
      buf[i] = b
      burrs++
      break
    }
  }
  if (p.noise === 'clean' && (shards || seams || burrs))
    steps.push('已整理碎色 ' + shards + ' 处、装甲接缝 ' + seams + ' 处、边缘毛刺 ' + burrs + ' 格')
}

const offsets: { dx: number; dy: number; d: number }[] = []
for (let dx = -6; dx <= 6; dx++)
  for (let dy = -6; dy <= 6; dy++) {
    const d = dx * dx + dy * dy
    if (d <= 36) offsets.push({ dx, dy, d })
  }
offsets.sort((a, b) => a.d - b.d)
const nativeDisk = offsets.filter((o) => o.d <= 10)
// At reduced resolution the dark recesses separating neighboring parts are
// narrower. Keep their cores instead of thinning them to one-pixel spokes.
const reducedDisk = offsets.filter((o) => o.d <= 5)

// A dark mass can be a shadow, a structural line, or a recess. Preserve the cores of
// broad shadows and tight halos around lights, then let adjacent faces meet the line.
export function refine(
  buf: Int32Array,
  raw: Int32Array,
  w: number,
  edge: Uint8Array,
  hold: Uint8Array,
  beforeBlack: Int32Array | undefined,
  mech: boolean,
  noise: Preset['noise'],
  reduced: boolean,
) {
  const h = buf.length / w
  const disk = reduced ? reducedDisk : nativeDisk
  const ink = Uint8Array.from(raw, (c) => Number(family(c) === 1))
  const line = centerlines(ink, w),
    protectedInk = new Uint8Array(buf.length)
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h
  for (let i = 0; i < buf.length; i++) {
    const x = i % w,
      y = Math.floor(i / w),
      c = raw[i]
    const light = c >> 16 >= 246 && ((c >> 8) & 255) >= 236 && (c & 255) >= 170
    const shadow =
      ink[i] && !edge[i] && disk.every(({ dx, dy }) => inside(x + dx, y + dy) && ink[i + dx + dy * w])
    if (light || shadow)
      for (const { dx, dy, d } of disk)
        if ((light || d <= 9) && inside(x + dx, y + dy)) protectedInk[i + dx + dy * w] = 1
  }
  const source = buf.slice()
  let changed = 0
  for (let i = 0; i < buf.length; i++) {
    if (!ink[i] || hold[i] || edge[i] || protectedInk[i]) continue
    const x = i % w,
      y = Math.floor(i / w)
    if (
      line[i] &&
      disk.every(({ dx, dy, d }) => d > 4 || (inside(x + dx, y + dy) && raw[i + dx + dy * w] >= 0))
    ) {
      if (beforeBlack) buf[i] = 0
      continue
    }
    for (const { dx, dy } of offsets) {
      if (!inside(x + dx, y + dy)) continue
      const j = i + dx + dy * w
      if (raw[j] < 0 || ink[j] || edge[j]) continue
      if (source[j] > 0 && source[j] !== 0xfff2a8 && source[j] !== source[i]) {
        buf[i] = source[j]
        changed++
      }
      break
    }
  }
  if (beforeBlack) {
    // Detected material boundaries may overlap existing ink. Merge both sets once,
    // keeping junctions and reverting isolated marks to the underlying face.
    const thin = centerlines(
      Uint8Array.from(buf, (c) => Number(c === 0)),
      w,
    )
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] !== 0 || edge[i] || hold[i]) continue
      if (!thin[i] || around(i, w, h, true).every((j) => !thin[j])) buf[i] = beforeBlack[i]
    }
  } else if (mech) tintRecesses(buf, w, hold)
  let isolated = 0
  const before = noise !== 'off' ? buf.slice() : undefined
  if (before) {
    for (let i = 0; i < buf.length; i++) {
      if (before[i] <= 0 || hold[i] || protectedInk[i] || edge[i] || before[i] === 0xfff2a8) continue
      const near = around(i, w, h, true).map((j) => before[j])
      if (near.includes(before[i])) continue
      const votes = new Map<number, number>()
      for (const c of near) if (c > 0) votes.set(c, (votes.get(c) ?? 0) + 1)
      const top = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]
      if (top && top[1] >= 3) {
        buf[i] = top[0]
        isolated++
      }
    }
  }
  return { changed, isolated, preview: noise === 'review' ? before : undefined }
}

// In the yellow armor palette, shade small metal insets with the surrounding warm ramp.
// Leave edge hardware, bright bolts and larger steel parts alone.
function tintRecesses(buf: Int32Array, w: number, hold: Uint8Array) {
  const h = buf.length / w,
    seen = new Uint8Array(buf.length)
  const steel = (i: number) => buf[i] > 0 && family(buf[i]) <= 2
  for (let start = 0; start < buf.length; start++) {
    if (seen[start] || !steel(start)) continue
    const group = [start],
      ring = new Set<number>()
    seen[start] = 1
    let bright = 0
    for (let k = 0; k < group.length; k++) {
      const i = group[k]
      if (buf[i] >= 0x60616b) bright++
      for (const j of around(i, w, h)) {
        if (!steel(j)) ring.add(j)
        else if (!seen[j]) {
          group.push(j)
          seen[j] = 1
        }
      }
    }
    if (group.length > 360 || bright > group.length * 0.55 || group.some((i) => hold[i])) continue
    // Small shaded bits of steel near a silhouette are often exposed moving parts.
    const touchesRim = [...ring].some((i) => buf[i] === 0)
    if (group.length <= 200 && (!touchesRim || bright > 0) && group.some((i) => buf[i] !== buf[start])) {
      const rim = new Set<number>()
      for (const i of group) {
        const x = i % w
        for (let dy = -4; dy <= 4; dy++)
          for (let dx = -4; dx <= 4; dx++) {
            const j = i + dy * w + dx
            if (x + dx >= 0 && x + dx < w && buf[j] === 0) rim.add(j)
          }
        if (rim.size >= 4) break
      }
      if (rim.size >= 4) continue
    }
    let warm = 0
    for (const i of ring) if (family(buf[i]) >= 3) warm++
    if (warm < 2 || warm < ring.size * 0.45) continue
    for (const i of group) buf[i] = buf[i] <= 0x3a3b44 ? 0x46200d : buf[i] === 0x60616b ? 0x914e22 : 0xc26e28
  }
}
