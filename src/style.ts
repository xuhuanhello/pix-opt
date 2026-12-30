import { z } from 'zod'

export const VERSION = '0.3.2'
export const MECH = [
  '#000000',
  '#16161C',
  '#282931',
  '#3A3B44',
  '#60616B',
  '#7E7F89',
  '#A2A3AD',
  '#C2C3CA',
  '#46200D',
  '#914E22',
  '#C26E28',
  '#FFB633',
  '#FFD862',
  '#FFF2A8',
]
const color = z
  .string()
  .regex(/^#[a-f\d]{6}$/i, '色值应为 #RRGGBB')
  .transform((s) => s.toUpperCase())
export const presetSchema = z
  .object({
    schema: z.literal(1).default(1),
    name: z.string().trim().min(1).max(64).default('机甲'),
    grid: z.enum(['auto', 'original', 'recover', 'size']).default('auto'),
    width: z.number().int().min(1).max(2048).default(128),
    height: z.number().int().min(1).max(2048).default(128),
    background: z.enum(['keep', 'edge']).default('keep'),
    alpha: z.number().int().min(1).max(255).default(128),
    maxColors: z.number().int().min(2).max(20).default(20),
    palette: z.array(color).max(20).default(MECH),
    locked: z.array(color).max(20).default([]),
    outline: z.enum(['parts', 'outer', 'keep']).default('parts'),
    refine: z.boolean().default(false),
    blackSeams: z.boolean().default(false),
    tones: z.number().int().min(1).max(3).default(3),
    noise: z.enum(['off', 'review', 'clean']).default('clean'),
    island: z.number().int().min(1).max(48).default(12),
    trimDouble: z.boolean().default(true),
  })
  .strict()
  .superRefine((p, ctx) => {
    const locked = new Set([...p.locked, ...(p.outline === 'keep' ? [] : ['#000000'])])
    if (locked.size > p.maxColors) ctx.addIssue({ code: 'custom', message: '锁定色和描边色超出色数限制' })
    if (new Set(p.palette).size !== p.palette.length)
      ctx.addIssue({ code: 'custom', message: '色卡含重复颜色' })
    if (p.palette.length && new Set([...p.palette, ...locked]).size > 20)
      ctx.addIssue({ code: 'custom', message: '请先给黑边或锁定色留出位置' })
  })
export type Preset = z.output<typeof presetSchema>
export const defaults = presetSchema.parse({})
export const refined = presetSchema.parse({ name: '机甲精修', refine: true })
export const editSchema = z
  .object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    op: z.enum(['protect', 'paint', 'erase', 'fill', 'cut']),
    color: color.optional(),
  })
  .strict()
export type Edit = z.infer<typeof editSchema>
export type Spot = {
  x: number
  y: number
  area: number
  color: string
  kind: 'diagonal' | 'detail' | 'outlier' | 'protected'
  change?: string
}
export type Info = {
  width: number
  height: number
  colors: number
  soft: number
  visible: number
  black: number
  edge: number
  solidBlack: number
  isolated: number
  missed: number
}
export type Report = {
  version: string
  input: Info
  output: Info
  palette: string[]
  grid: string
  steps: string[]
  spots: Spot[]
  candidates: number
  replaced: number
  trimmed: number
  ms: number
  comparison?: { name: string; sameSize: boolean; mask?: number; colors?: number; overlap?: number }
}
export type Result = { png: string; report: Report }
export const hex = (n: number) => '#' + n.toString(16).padStart(6, '0').toUpperCase()
export const num = (s: string) => parseInt(s.slice(1), 16)
export function parsePalette(text: string) {
  const lines = text.trim().split(/\r?\n/)
  const entries: string[] = []
  for (const line of lines) {
    const s = line.trim()
    if (!s || s.startsWith(';') || /^(GIMP Palette|Name:|Columns:)/i.test(s)) continue
    const g = s.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s|$)/)
    if (g && g.slice(1).every((x) => Number(x) < 256)) {
      entries.push(hex((+g[1] << 16) + (+g[2] << 8) + +g[3]))
      continue
    }
    if (s.startsWith('#') && !/^#[a-f\d]{6}(\s|$|,)/i.test(s)) continue
    for (const part of s.split(/[,\s]+/).filter(Boolean))
      entries.push(color.parse(part.startsWith('#') ? part : '#' + part))
  }
  const distinct = [...new Set(entries)]
  if (!distinct.length || distinct.length > 20) throw Error('色卡需包含 1–20 色')
  return distinct
}
export function parseStyle(text: string): Preset {
  return text.trim().startsWith('{')
    ? presetSchema.parse(JSON.parse(text))
    : presetSchema.parse({ name: '导入色卡', palette: parsePalette(text) })
}
