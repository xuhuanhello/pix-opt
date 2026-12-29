import { build } from 'esbuild'
import { mkdir, readFile, copyFile, readdir, writeFile, cp } from 'node:fs/promises'
import { join } from 'node:path'
const root = 'plugins/pix-opt',
  out = root + '/dist'
const read = (p) => readFile(p, 'utf8')
const pkg = JSON.parse(await read('package.json'))
for (const meta of ['plugin.json', '.codex-plugin/plugin.json']) {
  const manifest = JSON.parse(await read(root + '/' + meta))
  if (manifest.version !== pkg.version) throw Error('version mismatch: ' + meta)
}
await mkdir(out, { recursive: true })
await mkdir(root + '/wasm', { recursive: true })
for (const f of ['pixelfixer_detect_bg.wasm', 'pixelfixer_detect.js', 'ac-rl-detect-worker.mjs'])
  await copyFile('node_modules/@xprite/pixelate/wasm/' + f, root + '/wasm/' + f)
await writeFile(root + '/wasm/package.json', '{"type":"module"}\n')
const common = {
  bundle: true,
  minify: true,
  legalComments: 'inline',
  metafile: true,
  charset: 'utf8',
  define: { 'process.env.NODE_ENV': '"production"' },
}
const backend = await build({
  ...common,
  entryPoints: process.argv.includes('--core')
    ? ['src/engine.ts']
    : ['src/engine.ts', 'src/cli.ts', 'src/mcp.ts'],
  outdir: out,
  outExtension: { '.js': '.mjs' },
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: {
    js: "import {createRequire as _require} from 'node:module'; const require=_require(import.meta.url);",
  },
  plugins: [
    {
      name: 'xprite-file-url',
      setup(ctx) {
        ctx.onLoad({ filter: /grid-ac-rl-consensus\.js$/ }, async ({ path }) => {
          const code = await read(path)
          return {
            contents:
              "import {fileURLToPath} from 'node:url';\n" +
              code.replace('decodeURIComponent(url.pathname)', 'fileURLToPath(url)'),
          }
        })
        ctx.onResolve({ filter: /^\.\.\/wasm\/pixelfixer_detect\.js$/ }, () => ({
          path: '../wasm/pixelfixer_detect.js',
          external: true,
        }))
      },
    },
  ],
})
if (!process.argv.includes('--core') && !process.argv.includes('--backend')) {
  const ui = await build({
    ...common,
    entryPoints: ['src/ui/app.tsx'],
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
  })
  const js = ui.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  const css =
    (await read('src/ui/font.css')) + (await read('src/ui/style.css')) + (await read('src/ui/my-nodes.css'))
  const html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Pix Opt</title><style>' +
    css +
    '</style></head><body><div id="root"></div><script>' +
    js +
    '</script></body></html>'
  await writeFile(out + '/ui.html', html)
  const modules = new Set(
    [backend, ui].flatMap((m) =>
      Object.keys(m.metafile.inputs)
        .map((p) => p.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1])
        .filter(Boolean),
    ),
  )
  let notices =
    'Third party licenses\nXprite grid-ac-rl-consensus.js is adapted for Node file URL handling on Windows.\n'
  notices +=
    'Provider controls adapted from github.com/tombcato/ai-selector. See licenses/ai-selector-MIT.txt.\n'
  notices += 'Thinning patterns adapted from scikit-image v0.25.2. See licenses/scikit-image-BSD.txt.\n'
  for (const mod of [...modules].sort()) {
    const meta = JSON.parse(await read(mod + '/package.json'))
    const files = (await readdir(mod)).filter((x) => /^licen[cs]e(?:\.(?:txt|md))?$/i.test(x))
    if (!files.length) throw Error('Missing license for ' + mod)
    notices += '\n\n' + meta.name + ' ' + meta.version + '\n' + (await read(join(mod, files[0])))
  }
  await writeFile(root + '/THIRD_PARTY.txt', notices.replace(/[ \t]+$/gm, '').trimEnd() + '\n')
  await copyFile('src/ui/OFL.txt', root + '/OFL.txt')
  await copyFile('node_modules/@xprite/pixelate/NOTICE.md', root + '/NOTICE.md')
  await cp('node_modules/@xprite/pixelate/licenses', root + '/licenses', { recursive: true })
}
