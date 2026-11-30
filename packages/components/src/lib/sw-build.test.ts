import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { type ViteManifest, cacheVersion, collectPrecache, renderServiceWorker } from './sw-build'

const TEMPLATE = readFileSync(new URL('../../sw/service-worker.js', import.meta.url), 'utf8')

const MANIFEST: ViteManifest = {
  'index.html': {
    file: 'assets/index-abc.js',
    css: ['assets/index-abc.css'],
    assets: ['assets/codicon-abc.ttf', 'assets/index-abc.js.map'],
  },
  'src/panes/PipelineCodeEditor.ts': { file: 'assets/PipelineCodeEditor-def.js' },
}

describe('collectPrecache', () => {
  it('covers the shell, manifest chunks, fonts and worker chunks', () => {
    const files = [
      'index.html',
      'assets/index-abc.js',
      'assets/index-abc.css',
      'assets/codicon-abc.ttf',
      'assets/PipelineCodeEditor-def.js',
      'assets/editor.worker-ghi.js',
      'assets/ts.worker-jkl.js',
      'assets/index-abc.js.map',
      '.vite/manifest.json',
      'sw.js',
    ]
    expect(collectPrecache(MANIFEST, files)).toEqual([
      '',
      'index.html',
      'assets/PipelineCodeEditor-def.js',
      'assets/codicon-abc.ttf',
      'assets/editor.worker-ghi.js',
      'assets/index-abc.css',
      'assets/index-abc.js',
      'assets/ts.worker-jkl.js',
    ])
  })

  it('drops manifest entries that the build did not emit', () => {
    const files = ['index.html', 'assets/index-abc.js']
    expect(collectPrecache(MANIFEST, files)).toEqual(['', 'index.html', 'assets/index-abc.js'])
  })
})

describe('cacheVersion', () => {
  it('is stable for the same build and changes with the content', () => {
    const a = cacheVersion(['manifest', 'index', 'assets/index-abc.js'])
    expect(a).toMatch(/^[0-9a-f]{12}$/)
    expect(cacheVersion(['manifest', 'index', 'assets/index-abc.js'])).toBe(a)
    expect(cacheVersion(['manifest', 'index', 'assets/index-def.js'])).not.toBe(a)
  })
})

describe('renderServiceWorker', () => {
  it('injects the versioned cache name and the precache list', () => {
    const rendered = renderServiceWorker(TEMPLATE, {
      version: '0123456789ab',
      precache: ['', 'index.html', 'assets/index-abc.js'],
    })
    expect(rendered).toContain('const VERSION = "0123456789ab"')
    expect(rendered).toContain("const CACHE_PREFIX = 'mt-shell-'")
    expect(rendered).toContain('const PRECACHE = ["","index.html","assets/index-abc.js"]')
    expect(rendered).not.toContain('__MT_SW_')
  })

  it('rejects a template whose markers drifted', () => {
    expect(() =>
      renderServiceWorker("const VERSION = '__MT_SW_VERSION__'", {
        version: '0123456789ab',
        precache: [],
      }),
    ).toThrow(/markers/)
  })

  it('rejects a non-hex version', () => {
    expect(() => renderServiceWorker(TEMPLATE, { version: 'not-a-hash', precache: [] })).toThrow(
      /hex hash/,
    )
  })
})
