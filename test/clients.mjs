import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

export const dist = resolve(process.env.PIX_OPT_DIST || 'plugins/pix-opt/dist')

export async function cli(cwd, env, ...args) {
  const { stdout } = await promisify(execFile)(process.execPath, [join(dist, 'cli.mjs'), ...args], {
    env,
    cwd,
    windowsHide: true,
    timeout: 10_000,
  })
  return stdout
}

export async function mcp(t, cwd, env) {
  const client = new Client({ name: 'pix-test', version: '1' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(dist, 'mcp.mjs')],
      env,
      cwd,
      stderr: 'pipe',
    }),
  )
  t.after(() => client.close())
  const call = (name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 10_000 })
  const invoke = async (...args) => {
    const r = await call(...args)
    assert.ok(!r.isError, r.content[0]?.text)
    return JSON.parse(r.content[0].text)
  }
  return { client, call, invoke }
}
