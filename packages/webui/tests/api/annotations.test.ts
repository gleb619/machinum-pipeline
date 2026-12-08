import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import {
  ANNOTATION_REGISTRY_KINDS,
  type AnnotationRegistry,
  type AnnotationRegistryRow,
  loadAnnotationRegistry,
} from '../../server/utils/annotation-registry.js'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../')
const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(): Promise<BackendHandle> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-annotations-'))
  await writeFile(join(root, 'mt.json'), JSON.stringify({ project: { name: 'annotations' } }))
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
  return handle
}

async function fetchRegistry(): Promise<AnnotationRegistry> {
  const handle = await startProject()
  const response = await fetch(`${handle.url}/api/annotations`)
  expect(response.status).toBe(200)
  return (await response.json()) as AnnotationRegistry
}

async function tempManifest(contents: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-annotation-manifest-'))
  const path = join(root, 'annotation-manifest.json')
  await writeFile(path, contents)
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  return path
}

function expectValidRow(row: AnnotationRegistryRow): void {
  expect(row.id.length).toBeGreaterThan(0)
  expect(ANNOTATION_REGISTRY_KINDS).toContain(row.kind)
  expect(Array.isArray(row.categories)).toBe(true)
  expect(Array.isArray(row.refs)).toBe(true)
  expect(typeof row.target).toBe('string')
}

describe('GET /api/annotations', () => {
  it('serves the checked-in manifest with every annotation kind', async () => {
    const registry = await fetchRegistry()
    expect(registry.schemaVersion).toBe(1)
    expect(registry.available).toBe(true)
    expect(registry.warnings).toEqual([])
    expect(registry.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(registry.rows.length).toBeGreaterThan(0)
    for (const row of registry.rows) expectValidRow(row)
    for (const kind of ANNOTATION_REGISTRY_KINDS) {
      expect(registry.rows.some((row) => row.kind === kind)).toBe(true)
    }
  })

  it('gives every row a unique stable id and keeps the id namespaces searchable', async () => {
    const registry = await fetchRegistry()
    const ids = registry.rows.map((row) => row.id)
    expect(new Set(ids).size).toBe(ids.length)
    const annotationIds = new Set(
      registry.rows.map((row) => row.annotationId).filter((id) => id.length > 0),
    )
    for (const prefix of ['TL', 'WT', 'UC', 'FT']) {
      expect([...annotationIds].some((id) => id.startsWith(prefix))).toBe(true)
    }
  })
})

describe('loadAnnotationRegistry', () => {
  it('reports a missing manifest instead of failing', async () => {
    const registry = await loadAnnotationRegistry(join(tmpdir(), 'mt-absent-annotation.json'))
    expect(registry).toEqual({
      schemaVersion: 1,
      available: false,
      generatedAt: null,
      rows: [],
      warnings: [expect.stringContaining('Run `pnpm annotations:manifest`')],
    })
  })

  it('reports invalid JSON', async () => {
    const registry = await loadAnnotationRegistry(await tempManifest('{ not json'))
    expect(registry.available).toBe(false)
    expect(registry.warnings[0]).toContain('not valid JSON')
  })

  it('rejects an unknown schema version', async () => {
    const registry = await loadAnnotationRegistry(
      await tempManifest(JSON.stringify({ schemaVersion: 2, generatedAt: 'x', rows: [] })),
    )
    expect(registry.available).toBe(false)
    expect(registry.warnings[0]).toContain('schemaVersion 2')
  })

  it('rejects malformed rows', async () => {
    const registry = await loadAnnotationRegistry(
      await tempManifest(
        JSON.stringify({ schemaVersion: 1, generatedAt: '2026-01-01T00:00:00.000Z', rows: [{}] }),
      ),
    )
    expect(registry.available).toBe(false)
    expect(registry.warnings[0]).toContain('malformed rows')
  })

  it('accepts a manifest with no rows', async () => {
    const registry = await loadAnnotationRegistry(
      await tempManifest(
        JSON.stringify({
          schemaVersion: 1,
          generatedAt: '2026-01-01T00:00:00.000Z',
          rows: [],
        }),
      ),
    )
    expect(registry.available).toBe(true)
    expect(registry.rows).toEqual([])
  })
})

/** Built modules needed to replay the generator's side-effect imports. */
const DISTS = ['core', 'waypoint', 'tools', 'filters', 'cli'].map((name) =>
  join(repoRoot, 'packages', name, 'dist'),
)
const hasDist = DISTS.every((dist) => existsSync(dist))

async function walkJsModules(dir: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...(await walkJsModules(path)))
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue
    if (entry.name.endsWith('.test.js') || entry.name.endsWith('.d.ts')) continue
    found.push(path)
  }
  return found.sort()
}

interface LiveRecord {
  annotation: {
    kind: string
    id?: string
    categories?: readonly string[]
    name?: string
  }
  targetName: string
}

describe.runIf(hasDist)('annotation manifest drift', () => {
  it('matches the registry generated from the built packages', async () => {
    const { listAnnotations } = (await import(
      pathToFileURL(join(repoRoot, 'packages/core/dist/index.js')).href
    )) as { listAnnotations: () => readonly LiveRecord[] }
    for (const name of ['waypoint', 'tools', 'filters']) {
      await import(pathToFileURL(join(repoRoot, `packages/${name}/dist/index.js`)).href)
    }
    for (const modulePath of await walkJsModules(join(repoRoot, 'packages/cli/dist/commands'))) {
      await import(pathToFileURL(modulePath).href)
    }

    // The registry keeps one record per attachment; the generator dedupes by row key, so compare
    // unique keys (a module reached through two specifiers registers the same key twice).
    const live = new Set(
      listAnnotations().map(({ annotation, targetName }) => {
        const label = annotation.id || (annotation.categories ?? []).join('|')
        return `${annotation.kind}:${label}:${targetName}`
      }),
    )
    const manifest = await fetchRegistry()
    expect([...manifest.rows.map((row) => row.id)].sort()).toEqual([...live].sort())
  }, 30_000)
})
