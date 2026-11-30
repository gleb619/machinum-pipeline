import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Build-output guard (plans T267, T371): Monaco must stay out of the entry chunk, Vite must emit
 * the worker assets next to it, and the narrow Monaco build (`./monaco.ts`) must not drag every
 * bundled language back in.
 *
 * The test never triggers a build — it skips with a clear message when `dist/` is absent
 * (`pnpm --filter @mt/components build` produces it).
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

/**
 * Runtime marker present in Monaco's core chunk and stable under minification (CSS class names
 * survive). `createMonacoBaseAPI` does not: esbuild renames identifiers, so the old marker never
 * matched a production build.
 */
const MONACO_MARKER = 'codicon'

/**
 * Ceiling for the chunk that carries the Monaco runtime. Monaco's standalone core alone is
 * ~2.8 MB minified (editor, view, platform); this bound catches the editor being inlined into the
 * admin entry or a second Monaco copy creeping in, and is lowered if the dependency shrinks.
 */
const MAX_MONACO_CHUNK_BYTES = 4.5 * 1024 * 1024

/** The lazy pane chunk (layout.md §10.4) must stay tiny; the runtime lives in its own chunk. */
const MAX_EDITOR_CHUNK_BYTES = 3 * 1024 * 1024

/**
 * Languages the UI never edits: the packaged `monaco-editor` entry registers all of them, the
 * narrow build in `./monaco.ts` deliberately does not.
 */
const UNUSED_LANGUAGES = ['abap', 'freemarker2', 'powerquery', 'solidity']

/**
 * Languages `PipelineCodeEditor` / `FileView`'s extension map actually use. JSON has no
 * basic-language tokenizer (the JSON service supplies it), so it emits no `<lang>-*.js` chunk.
 */
const USED_LANGUAGES = [
  'typescript',
  'javascript',
  'css',
  'html',
  'markdown',
  'yaml',
  'xml',
  'python',
  'shell',
  'ini',
]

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

/** Largest non-worker chunk — the shared Monaco runtime. */
function monacoChunk(): string | undefined {
  const chunks = emittedAssets().filter((name) => !name.includes('worker'))
  const bySize = chunks.sort(
    (a, b) => statSync(join(assetsDir, b)).size - statSync(join(assetsDir, a)).size,
  )
  return bySize.find((name) => readFileSync(join(assetsDir, name), 'utf8').includes(MONACO_MARKER))
}

suite(suiteName, () => {
  it('keeps Monaco out of the entry chunk', () => {
    const src = entryScriptSrc()
    expect(src).toBeDefined()
    const entry = readFileSync(join(distDir, (src ?? '').replace(/^\//, '')), 'utf8')
    expect(entry.toLowerCase()).not.toContain('monaco')
    expect(entry).not.toContain(MONACO_MARKER)
  })

  it('emits the Monaco runtime chunk and both workers', () => {
    expect(monacoChunk()).toBeDefined()
    const workers = emittedAssets().filter((name) => /(editor|ts)\.worker-.*\.js$/.test(name))
    expect(workers.length).toBeGreaterThanOrEqual(2)
  })

  it('keeps worker and font asset URLs relative so /mt stays in scope', () => {
    // Absolute `/assets/...` in a chunk or stylesheet escapes the `/mt/` service-worker scope and
    // loads from the wrong origin path when the gateway does not rewrite JS/CSS.
    for (const name of emittedAssets()) {
      const code = readFileSync(join(assetsDir, name), 'utf8')
      expect(code, name).not.toMatch(/new Worker\(\s*["']\/assets\//)
    }
    const styles = readdirSync(assetsDir).filter((name) => name.endsWith('.css'))
    for (const name of styles) {
      expect(readFileSync(join(assetsDir, name), 'utf8'), name).not.toContain('url(/assets/')
    }
  })

  it('generates the offline service worker with the whole shell precache', () => {
    const swPath = join(distDir, 'sw.js')
    expect(existsSync(swPath)).toBe(true)
    const sw = readFileSync(swPath, 'utf8')
    expect(sw).toMatch(/const VERSION = "[0-9a-f]{12}"/)
    expect(sw).toContain('mt-shell-')
    for (const name of emittedAssets()) {
      if (/(editor|ts)\.worker-.*\.js$/.test(name)) expect(sw).toContain(name)
    }
    expect(sw).toContain('index.html')
  })

  it('keeps the editor pane chunk small and the runtime below the ceiling', () => {
    const pane = emittedAssets().find((name) => /^PipelineCodeEditor-.*\.js$/.test(name))
    expect(pane).toBeDefined()
    expect(statSync(join(assetsDir, pane ?? '')).size).toBeLessThan(MAX_EDITOR_CHUNK_BYTES)

    const runtime = monacoChunk()
    expect(runtime).toBeDefined()
    expect(statSync(join(assetsDir, runtime ?? '')).size).toBeLessThan(MAX_MONACO_CHUNK_BYTES)
  })

  it('does not emit unused language assets', () => {
    const names = emittedAssets()
    for (const language of UNUSED_LANGUAGES) {
      expect(
        names.some((name) => name.startsWith(`${language}-`)),
        language,
      ).toBe(false)
    }
  })

  it('still emits the languages the UI uses', () => {
    const names = emittedAssets()
    for (const language of USED_LANGUAGES) {
      expect(
        names.some((name) => name.startsWith(`${language}-`)),
        language,
      ).toBe(true)
    }
  })
})
