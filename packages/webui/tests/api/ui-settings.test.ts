import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(files: Record<string, string>): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-ui-settings-'))
  for (const [path, contents] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, contents)
  }
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
  })
  cleanups.push(async () => {
    await handle.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, handle }
}

function put(handle: BackendHandle, body: unknown): Promise<Response> {
  return fetch(`${handle.url}/api/ui/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function overlayPath(root: string): string {
  return join(root, '.mt', 'ui-settings.json')
}

async function readOverlay(root: string): Promise<{ ui?: unknown }> {
  return JSON.parse(await readFile(overlayPath(root), 'utf-8')) as { ui?: unknown }
}

describe('GET /api/ui/settings', () => {
  it('returns settings.ui with imported files merged in', async () => {
    const { handle } = await startProject({
      'mt.json': JSON.stringify({
        imports: ['./mt.ui.json'],
        settings: { ui: { mode: 'split' }, other: true },
      }),
      'mt.ui.json': JSON.stringify({
        settings: { ui: { split: 35, sidebar: { collapsed: true, panel: 'runs' } } },
      }),
    })

    const response = await fetch(`${handle.url}/api/ui/settings`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ui: { mode: 'split', split: 35, sidebar: { collapsed: true, panel: 'runs' } },
    })
  })

  it('returns an empty ui object when mt.json has no settings.ui', async () => {
    const { handle } = await startProject({ 'mt.json': JSON.stringify({}) })
    const response = await fetch(`${handle.url}/api/ui/settings`)
    expect(await response.json()).toEqual({ ui: {} })
  })

  it('merges the .mt/ui-settings.json overlay over the mt.json base', async () => {
    const { handle } = await startProject({
      'mt.json': JSON.stringify({
        settings: { ui: { mode: 'editor', split: 30, views: { tool: 'raw' } } },
      }),
      '.mt/ui-settings.json': JSON.stringify({ ui: { mode: 'flow' } }),
    })

    const response = await fetch(`${handle.url}/api/ui/settings`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ui: { mode: 'flow', split: 30, views: { tool: 'raw' } },
    })
  })

  it('treats a corrupt overlay as absent', async () => {
    const { handle } = await startProject({
      'mt.json': JSON.stringify({ settings: { ui: { mode: 'editor' } } }),
      '.mt/ui-settings.json': 'not json',
    })

    const response = await fetch(`${handle.url}/api/ui/settings`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ui: { mode: 'editor' } })
  })
})

describe('PUT /api/ui/settings', () => {
  it('deep-merges only the supplied fields into the overlay and leaves mt.json byte-identical', async () => {
    const mtJson = JSON.stringify({
      imports: ['./imported.json'],
      settings: { ui: { mode: 'editor', split: 30 }, theme: 'dark' },
      pipelines: ['pipelines/one.ts'],
    })
    const imported = JSON.stringify({ settings: { ui: { mode: 'flow' } } })
    const { root, handle } = await startProject({
      'mt.json': mtJson,
      'imported.json': imported,
      'pipelines/one.ts': 'export default {}\n',
    })

    const response = await put(handle, {
      ui: { mode: 'split', sidebar: { collapsed: true, panel: 'pipelines' } },
    })
    expect(response.status).toBe(200)
    // The overlay wins over both mt.json and its imports, so the answer and the next GET agree.
    const expected = {
      mode: 'split',
      split: 30,
      sidebar: { collapsed: true, panel: 'pipelines' },
    }
    expect(await response.json()).toEqual({ ui: expected })
    expect(await readFile(join(root, 'mt.json'), 'utf-8')).toBe(mtJson)
    expect(await readFile(join(root, 'imported.json'), 'utf-8')).toBe(imported)
    expect(await readOverlay(root)).toEqual({
      ui: { mode: 'split', sidebar: { collapsed: true, panel: 'pipelines' } },
    })

    const get = await fetch(`${handle.url}/api/ui/settings`)
    expect(await get.json()).toEqual({ ui: expected })
  })

  it('never writes mt.json, not even when the project has none', async () => {
    const { root, handle } = await startProject({})
    await rm(join(root, 'mt.json'), { force: true })

    const response = await put(handle, { ui: { mode: 'flow' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ui: { mode: 'flow' } })
    expect(existsSync(join(root, 'mt.json'))).toBe(false)
    expect(await readOverlay(root)).toEqual({ ui: { mode: 'flow' } })
  })

  it('rewrites a corrupt overlay from the patch instead of failing', async () => {
    const { root, handle } = await startProject({
      'mt.json': JSON.stringify({ settings: { ui: { split: 40 } } }),
      '.mt/ui-settings.json': 'not json',
    })

    const response = await put(handle, { ui: { mode: 'flow' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ui: { mode: 'flow', split: 40 } })
    expect(await readOverlay(root)).toEqual({ ui: { mode: 'flow' } })
  })

  it('clamps the split and rejects malformed fields with 400', async () => {
    const { handle } = await startProject({ 'mt.json': JSON.stringify({}) })

    const clamped = await put(handle, { ui: { split: 95 } })
    expect(clamped.status).toBe(200)
    expect(await clamped.json()).toEqual({ ui: { split: 75 } })

    for (const body of [
      {},
      { ui: 'nope' },
      { ui: { mode: 'diagonal' } },
      { ui: { split: 'wide' } },
      { ui: { sidebar: 'nope' } },
      { ui: { sidebar: { collapsed: 'yes' } } },
      { ui: { sidebar: { panel: 'nowhere' } } },
      { ui: { editor: [] } },
      { ui: { views: 'nope' } },
      { ui: { views: { tool: 'huge' } } },
      { ui: { views: { '': 'raw' } } },
      { ui: { drawerSizes: [] } },
      { ui: { drawerSizes: { run: 'lg' } } },
      { ui: { drawerSizes: { '': 'sm' } } },
      { ui: { memory: 'nope' } },
      { ui: { memory: { keepAliveTabs: 'many' } } },
      { ui: { memory: { maxOpenTabs: 'lots' } } },
      { ui: { memory: { pauseBackground: 'yes' } } },
    ]) {
      const response = await put(handle, body)
      expect(response.status, JSON.stringify(body)).toBe(400)
    }
  })

  it('persists view modes, drawer sizes and memory under one document', async () => {
    const mtJson = JSON.stringify({})
    const { root, handle } = await startProject({ 'mt.json': mtJson })

    const first = await put(handle, {
      ui: {
        views: { 'run-detail-debug': 'diff', tool: 'raw' },
        drawerSizes: { history: 'xl' },
        memory: { keepAliveTabs: 4, maxOpenTabs: 30, pauseBackground: false },
      },
    })
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({
      ui: {
        views: { 'run-detail-debug': 'diff', tool: 'raw' },
        drawerSizes: { history: 'xl' },
        memory: { keepAliveTabs: 4, maxOpenTabs: 30, pauseBackground: false },
      },
    })

    // A later patch deep-merges: other surfaces/drawers/memory fields survive.
    const second = await put(handle, {
      ui: { views: { tool: 'pretty' }, drawerSizes: { run: 'sm' } },
    })
    expect(second.status).toBe(200)
    const merged = {
      views: { 'run-detail-debug': 'diff', tool: 'pretty' },
      drawerSizes: { history: 'xl', run: 'sm' },
      memory: { keepAliveTabs: 4, maxOpenTabs: 30, pauseBackground: false },
    }
    expect(await second.json()).toEqual({ ui: merged })
    expect(await readOverlay(root)).toEqual({ ui: merged })
    expect(await readFile(join(root, 'mt.json'), 'utf-8')).toBe(mtJson)

    const get = await fetch(`${handle.url}/api/ui/settings`)
    expect(await get.json()).toEqual({ ui: merged })
  })

  it('clamps memory limits', async () => {
    const { root, handle } = await startProject({ 'mt.json': JSON.stringify({}) })

    const response = await put(handle, {
      ui: { memory: { keepAliveTabs: 0, maxOpenTabs: 500 } },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ui: { memory: { keepAliveTabs: 1, maxOpenTabs: 100 } },
    })

    const unlimited = await put(handle, { ui: { memory: { maxOpenTabs: 0 } } })
    expect(await unlimited.json()).toEqual({
      ui: { memory: { keepAliveTabs: 1, maxOpenTabs: 0 } },
    })
    expect(await readOverlay(root)).toEqual({
      ui: { memory: { keepAliveTabs: 1, maxOpenTabs: 0 } },
    })
  })

  it('surfaces a malformed existing mt.json as 500 instead of overwriting it', async () => {
    const { root, handle } = await startProject({ 'mt.json': JSON.stringify({}) })
    // Corrupt it after startup: `startBackend` itself reads mt.json for the serve token.
    await writeFile(join(root, 'mt.json'), '{ not json')
    const response = await put(handle, { ui: { mode: 'flow' } })
    expect(response.status).toBe(500)
    expect(await readFile(join(root, 'mt.json'), 'utf-8')).toBe('{ not json')
    expect(existsSync(overlayPath(root))).toBe(false)
  })
})
