// Assemble the publishable `mt` package: copy built @mt/{common,core,tools,waypoint,filters,plugins,
// webui,router,mcp,cli} into dist/<name>/ (no maps/tests), rewrite `@mt/<name>[/sub]` specifiers to
// relative paths so the tarball is standalone. Third-party deps are declared in package.json
// `dependencies`. Also copies the built admin UI (packages/components/dist) to dist/ui for `mt serve`.
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const pkgs = [
  'common',
  'core',
  'tools',
  'waypoint',
  'filters',
  'plugins',
  'webui',
  'router',
  'mcp',
  'integrations',
  'cli',
]

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p)
    else yield p
  }
}

for (const name of pkgs) {
  const from = resolve(root, '..', name, 'dist')
  const to = join(dist, name)
  rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  cpSync(from, to, {
    recursive: true,
    filter: (src) => !/\.(map|tsbuildinfo)$/.test(src) && !/\.test\.(js|d\.ts)$/.test(src),
  })
}

const uiSrc = resolve(root, '..', 'components', 'dist')
rmSync(join(dist, 'ui'), { recursive: true, force: true })
try {
  cpSync(uiSrc, join(dist, 'ui'), { recursive: true })
} catch {
  console.warn('mt: packages/components/dist missing; admin UI not included (run pnpm build)')
}

// Only import/export-from contexts, so plain string literals (e.g. secrets.ts keys) stay intact.
const re =
  /\b(from\s*|import\s*\(\s*|import\s+)(['"])@mt\/(common|core|tools|waypoint|filters|plugins|webui|router|mcp|integrations|cli)(\/[^'"]*)?\2/g
// The generated skill text is documentation prose: an `import '@mt/…'` inside it is advice for the
// reader (and looks exactly like a side-effect import to `re`), never a specifier to resolve.
const skip = /(^|\/)generated\/skill-content\.(js|d\.ts)$/
let rewritten = 0
for (const file of walk(dist)) {
  if (!/\.(js|d\.ts)$/.test(file)) continue
  if (skip.test(file)) continue
  const src = readFileSync(file, 'utf8')
  const out = src.replace(re, (_m, kw, q, name, sub) => {
    let target = join(dist, name, sub ? sub.slice(1) : 'index.js')
    if (sub && !/\.[cm]?js$/.test(target)) target += '.js'
    let rel = relative(dirname(file), target)
    if (!rel.startsWith('.')) rel = `./${rel}`
    return `${kw}${q}${rel}${q}`
  })
  if (out !== src) {
    writeFileSync(file, out)
    rewritten++
  }
}
console.log(`mt: assembled ${pkgs.join(', ')} (${rewritten} files rewritten)`)
