import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Build-output guard (plan T267): Monaco must stay out of the entry chunk, and Vite must emit the
 * worker assets next to it. The test never triggers a build — it skips with a clear message when
 * `dist/` is absent (`pnpm --filter @mt/components build` produces it).
 */
const packageRoot = resolve(process.cwd())
const distDir = join(packageRoot, 'dist')
const indexPath = join(distDir, 'index.html')
const assetsDir = join(distDir, 'assets')
const hasBuild = existsSync(indexPath) && existsSync(assetsDir)

const suite = hasBuild ? describe : describe.skip
const suiteName = hasBuild
  ? 'build output'
  : 'build output (skipped: no dist/ — run pnpm --filter @mt/components build first)'

/** Runtime marker present in the Monaco chunk but not in the entry chunk. */
const MONACO_MARKER = 'createMonacoBaseAPI'

function entryScriptSrc(): string | undefined {
  const html = readFileSync(indexPath, 'utf8')
  const sources = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((src): src is string => typeof src === 'string')
  return (
    sources.find((src) => /assets\/index-.*\.js$/.test(src)) ??
    sources.find((src) => src.endsWith('.js'))
  )
}

function emittedAssets(): string[] {
  return readdirSync(assetsDir).filter((name) => name.endsWith('.js'))
}

suite(suiteName, () => {
  it('keeps Monaco out of the entry chunk', () => {
    const src = entryScriptSrc()
    expect(src).toBeDefined()
    const entry = readFileSync(join(distDir, (src ?? '').replace(/^\//, '')), 'utf8')
    expect(entry.toLowerCase()).not.toContain('monaco')
    expect(entry).not.toContain(MONACO_MARKER)
  })

  it('emits worker assets for the Monaco chunk', (context) => {
    const assets = emittedAssets()
    const includesMonaco = assets.some((name) =>
      readFileSync(join(assetsDir, name), 'utf8').includes(MONACO_MARKER),
    )
    if (!includesMonaco) {
      // Monaco is not part of this build yet — the shell owns mounting the editor pane (T266).
      context.skip()
      return
    }
    const workers = assets.filter((name) => name.includes('worker'))
    expect(workers.length).toBeGreaterThan(0)
  })
})
