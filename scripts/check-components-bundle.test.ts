import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COMPONENTS_BUNDLE,
  COMPONENTS_SRC,
  formatDuration,
  inspectBundle,
  main,
} from './check-components-bundle'

const roots: string[] = []

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'mt-components-bundle-'))
  mkdirSync(join(root, COMPONENTS_SRC), { recursive: true })
  roots.push(root)
  return root
}

/** Write `relative` under `root` and pin its mtime to `seconds` since the epoch. */
function file(root: string, relative: string, seconds: number): string {
  const path = join(root, relative)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'x')
  const at = new Date(seconds * 1000)
  utimesSync(path, at, at)
  return path
}

function bundle(root: string, seconds: number): string {
  return file(root, COMPONENTS_BUNDLE, seconds)
}

function source(root: string, relative: string, seconds: number): string {
  return file(root, join(COMPONENTS_SRC, relative), seconds)
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('inspectBundle', () => {
  it('is fresh when the bundle is newer than every source file', () => {
    const root = project()
    source(root, 'App.vue', 1000)
    source(root, 'lib/api.ts', 1010)
    bundle(root, 2000)

    const state = inspectBundle(root, 2000 * 1000)
    expect(state.reason).toBe('fresh')
    expect(state.stale).toBe(false)
    expect(state.sourceLeadMs).toBe(1010_000 - 2000_000)
    expect(state.newestSourcePath).toBe(`${COMPONENTS_SRC}/lib/api.ts`)
    expect(state.buildAgeMs).toBe(0)
  })

  it('is stale when a source file changed after the bundle build', () => {
    const root = project()
    source(root, 'App.vue', 3000)
    bundle(root, 2000)

    const state = inspectBundle(root, 3000 * 1000)
    expect(state.reason).toBe('stale')
    expect(state.stale).toBe(true)
    expect(state.sourceLeadMs).toBe(1000_000)
    expect(state.buildAgeMs).toBe(1000_000)
  })

  it('reports a missing bundle without failing', () => {
    const root = project()
    source(root, 'App.vue', 3000)

    const state = inspectBundle(root)
    expect(state.reason).toBe('no-bundle')
    expect(state.stale).toBe(false)
    expect(state.buildAgeMs).toBeNull()
  })

  it('reports a bundle with no bundled source', () => {
    const root = project()
    bundle(root, 2000)

    const state = inspectBundle(root)
    expect(state.reason).toBe('no-source')
    expect(state.stale).toBe(false)
  })

  it('ignores test, spec and declaration files that never reach the bundle', () => {
    const root = project()
    source(root, 'App.vue', 1000)
    source(root, 'App.test.ts', 3000)
    source(root, 'shell/Sidebar.spec.ts', 3000)
    source(root, 'env.d.ts', 3000)
    bundle(root, 2000)

    const state = inspectBundle(root)
    expect(state.reason).toBe('fresh')
    expect(state.newestSourcePath).toBe(`${COMPONENTS_SRC}/App.vue`)
  })
})

describe('main', () => {
  it('warns (exit 0) on a stale bundle in the default mode', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const root = project()
    source(root, 'App.vue', 3000)
    bundle(root, 2000)

    expect(main([], root)).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('stale bundle'))
  })

  it('fails (exit 1) on a stale bundle in strict mode', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const root = project()
    source(root, 'App.vue', 3000)
    bundle(root, 2000)

    expect(main(['--strict'], root)).toBe(1)
  })

  it('passes strict mode when the bundle is fresh or missing', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fresh = project()
    source(fresh, 'App.vue', 1000)
    bundle(fresh, 2000)
    expect(main(['--strict'], fresh)).toBe(0)

    const missing = project()
    source(missing, 'App.vue', 1000)
    expect(main(['--strict'], missing)).toBe(0)
  })

  it('rejects an unknown arg', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(main(['--nope'], project())).toBe(2)
  })
})

describe('formatDuration', () => {
  it('scales from seconds to days', () => {
    expect(formatDuration(0)).toBe('0s')
    expect(formatDuration(45_000)).toBe('45s')
    expect(formatDuration(90_000)).toBe('1m 30s')
    expect(formatDuration(2 * 3_600_000 + 3 * 60_000)).toBe('2h 3m')
    expect(formatDuration(25 * 3_600_000)).toBe('1d 1h')
  })
})
