import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { WAYPOINT_SCHEMES } from '../../server/utils/waypoints.js'

interface WaypointRow {
  scheme: string
  id: string
  category: string
  lifestyle: 'resumable' | 'long-lived' | null
  source: boolean
  target: boolean
  description: string
  example: string
  docs: string[]
  samples: string[]
}

const cleanups: Array<() => Promise<void>> = []
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../')
const waypointDist = join(repoRoot, 'packages/waypoint/dist/index.js')

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(): Promise<BackendHandle> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-waypoints-'))
  await writeFile(join(root, 'mt.json'), JSON.stringify({ project: { name: 'waypoints' } }))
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

async function fetchSchemeRows(): Promise<WaypointRow[]> {
  const handle = await startProject()
  const response = await fetch(`${handle.url}/api/waypoints`)
  expect(response.status).toBe(200)
  return (await response.json()) as WaypointRow[]
}

describe('GET /api/waypoints', () => {
  it('serves every scheme exactly once with capability and lifestyle', async () => {
    const rows = await fetchSchemeRows()
    expect(rows.length).toBe(WAYPOINT_SCHEMES.length)
    expect(new Set(rows.map((row) => row.scheme)).size).toBe(rows.length)

    expect(rows.find((row) => row.scheme === 'jsonl')).toMatchObject({
      lifestyle: 'resumable',
      source: true,
      target: true,
    })
    expect(rows.find((row) => row.scheme === 'void')).toMatchObject({
      lifestyle: null,
      source: false,
      target: true,
    })
    expect(rows.find((row) => row.scheme === 'events')?.lifestyle).toBe('long-lived')
  })

  it('keeps every docs and sample path inside the repository', async () => {
    for (const row of WAYPOINT_SCHEMES) {
      for (const path of [...row.docs, ...row.samples]) {
        expect(existsSync(join(repoRoot, path)), `${row.scheme}: ${path}`).toBe(true)
      }
    }
  })

  it('separates the scope-local batch views from the process-global batches buffer', () => {
    const batch = WAYPOINT_SCHEMES.find((row) => row.scheme === 'batch')
    const batches = WAYPOINT_SCHEMES.find((row) => row.scheme === 'batches')
    expect(batch).toBeDefined()
    expect(batches).toBeDefined()

    expect(batch?.description).not.toBe(batches?.description)
    expect(batch?.example).not.toBe(batches?.example)

    expect(batch?.description.toLowerCase()).toContain('scope-local')
    expect(batch?.description.toLowerCase()).toContain('inside a batch child')
    expect(batch?.example).toBe('batch://group')

    expect(batches?.description.toLowerCase()).toContain('process-global')
    expect(batches?.example).toBe('batches://default')
  })

  it('matches the schemes registered by @mt/waypoint', async () => {
    if (!existsSync(waypointDist)) {
      throw new Error(
        `Missing ${waypointDist}. The drift guard compares the served rows against the live @mt/waypoint registry; build the package first (pnpm --filter @mt/waypoint build).`,
      )
    }
    await import(pathToFileURL(waypointDist).href)
    const { registry } = await import('@mt/core')
    const registered = new Set([...registry.getSourceSchemes(), ...registry.getTargetSchemes()])
    expect(new Set(WAYPOINT_SCHEMES.map((row) => row.scheme))).toEqual(registered)

    for (const row of WAYPOINT_SCHEMES) {
      expect(registry.hasSource(row.scheme), `${row.scheme} source`).toBe(row.source)
      expect(registry.hasTarget(row.scheme), `${row.scheme} target`).toBe(row.target)
      if (!row.source || row.lifestyle === null) continue
      const factory = registry.getSourceFactory(row.scheme)
      expect(factory, `${row.scheme} factory`).toBeDefined()
      const instance = factory?.(registry.parse(row.example))
      expect(instance?.lifestyle, `${row.scheme} lifestyle`).toBe(row.lifestyle)
    }
  })
})
