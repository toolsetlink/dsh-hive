import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
const out = (file) => resolve(root, 'lib', file)

await mkdir(resolve(root, 'lib'), { recursive: true })

await build({
  entryPoints: [resolve(root, 'src/host/index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  outfile: out('index.js'),
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
})

await build({
  entryPoints: [resolve(root, 'src/client/index.tsx')],
  bundle: true,
  platform: 'browser',
  minify: true,
  format: 'cjs',
  target: 'es2022',
  jsx: 'transform',
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  external: ['react', 'react-dom'],
  loader: { '.css': 'text' },
  outfile: out('client.js'),
  sourcemap: false,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
})

const raw = await readFile(out('client.js'), 'utf8')
const wrapped = [
  `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {`,
  'var module = { exports: {} }; var exports = module.exports;',
  raw,
  'return module.exports;',
  '} });',
  '',
].join('\n')
await writeFile(out('client.js'), wrapped)
