import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'smol-toml'
import { z } from 'zod'
import { workdir } from './jobs'

export const configPath = () => join(workdir(), 'config.toml')
export const interval = z.number().int().min(0).max(3600)
const schema = z
  .object({
    autosave_seconds: interval.default(60),
    providers: z.array(z.unknown()).max(30).default([]),
  })
  .strict()
type Config = z.output<typeof schema>

export async function readConfig(): Promise<Config> {
  try {
    return schema.parse(parse(await readFile(configPath(), 'utf8')))
  } catch (error: any) {
    if (error.code === 'ENOENT') return schema.parse({})
    // TOML diagnostics can contain the line with the API key.
    throw Error('无法读取 ~/.pixopt/config.toml，请检查文件格式和权限')
  }
}

// Always read under the same lock so changing one preference cannot overwrite a new provider.
export async function updateConfig(change: (data: Config) => void) {
  await mkdir(workdir(), { recursive: true, mode: 0o700 })
  const path = configPath(),
    lock = path + '.lock',
    tmp = path + '.' + randomUUID() + '.tmp'
  await writeFile(lock, '', { flag: 'wx', mode: 0o600 }).catch(() => {
    throw Error('配置正在写入或目录不可写')
  })
  try {
    const data = await readConfig()
    change(data)
    await writeFile(tmp, stringify(schema.parse(data)) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(tmp, path)
  } finally {
    await unlink(tmp).catch(() => {})
    await unlink(lock).catch(() => {})
  }
}
