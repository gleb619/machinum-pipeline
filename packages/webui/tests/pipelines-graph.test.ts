import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../server/standalone.js'

const PROJECT = join(import.meta.dirname, 'fixtures', 'graph-project')

describe('GET /api/pipelines/graph and /source', () => {
  let handle: BackendHandle

  beforeAll(async () => {
    handle = await startBackend({ port: 0, host: '127.0.0.1', projectRoot: PROJECT })
  })

  afterAll(async () => {
    await handle.close()
  })

  it('returns the source text of a declared pipeline without importing it', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/source?declared=${encodeURIComponent('pipelines/basic.ts')}`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { declared: string; path: string; text: string }
    expect(body.declared).toBe('pipelines/basic.ts')
    expect(body.path).toBe(join(PROJECT, 'pipelines/basic.ts'))
    expect(body.text).toContain('definePipeline')
  })

  it('echoes the canonical declared string for a non-canonical spelling', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/source?declared=${encodeURIComponent('./pipelines/basic.ts')}`,
    )
    expect(response.status).toBe(200)
    expect(((await response.json()) as { declared: string }).declared).toBe('pipelines/basic.ts')
  })

  it('returns a linear graph of the declared pipeline', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/graph?declared=${encodeURIComponent('pipelines/basic.ts')}`,
    )
    const body = (await response.json()) as {
      declared: string
      pipelines: Array<{
        name: string
        nodes: Array<{
          id: string
          kind: string
          name: string
          step: string
          description?: string
          uri?: string
        }>
        edges: Array<{ source: string; target: string }>
      }>
    }
    expect(response.status).toBe(200)
    expect(body.declared).toBe('pipelines/basic.ts')
    expect(body.pipelines).toHaveLength(1)
    const graph = body.pipelines[0]
    expect(graph?.name).toBe('basic')
    expect(graph?.nodes.map((node) => node.kind)).toEqual(['source', 'flatMap', 'tap', 'target'])
    expect(graph?.nodes.map((node) => node.step)).toEqual(['source', 'flatmap', 'tap', 'target'])
    expect(graph?.nodes.map((node) => node.id)).toEqual([
      'basic#1',
      'basic#2',
      'basic#3',
      'basic#4',
    ])
    expect(graph?.edges).toEqual([
      { source: 'basic#1', target: 'basic#2' },
      { source: 'basic#2', target: 'basic#3' },
      { source: 'basic#3', target: 'basic#4' },
    ])
    // Node details for the UI panel: description always, uri on endpoints.
    expect(graph?.nodes[0]?.description).toContain('read from `mock://in`')
    expect(graph?.nodes[0]?.uri).toBe('mock://in')
    expect(graph?.nodes[3]?.description).toContain('mock://out')
    expect(graph?.nodes[3]?.uri).toBe('mock://out')
    expect(graph?.nodes[1]?.description).toContain('fan out 1 → N')
  })

  it('returns every pipeline graph in a declared process, in declaration order', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/graph?declared=${encodeURIComponent('pipelines/process.ts')}`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      declared: string
      pipelines: Array<{
        name: string
        nodes: Array<{
          id: string
          kind: string
          name: string
          step: string
          description?: string
        }>
        edges: Array<{ source: string; target: string }>
      }>
    }
    expect(body.declared).toBe('pipelines/process.ts')
    expect(body.pipelines.map((graph) => graph.name)).toEqual(['proc-pass', 'proc-work'])

    const [pass, work] = body.pipelines
    expect(pass?.nodes.map((node) => node.kind)).toEqual(['source', 'target'])
    expect(pass?.edges).toEqual([{ source: 'proc-pass#1', target: 'proc-pass#2' }])

    expect(work?.nodes.map((node) => node.kind)).toEqual(['source', 'tool', 'tap', 'target'])
    expect(work?.nodes.map((node) => node.step)).toEqual(['source', 'tool', 'tap', 'target'])
    expect(work?.nodes.map((node) => node.name)).toEqual(['mock://in', 'noop', 'tap', 'mock://out'])
    expect(work?.edges).toEqual([
      { source: 'proc-work#1', target: 'proc-work#2' },
      { source: 'proc-work#2', target: 'proc-work#3' },
      { source: 'proc-work#3', target: 'proc-work#4' },
    ])
    expect(work?.nodes[1]?.description).toContain('Pass-through fixture tool')
    expect(work?.nodes[2]?.description).toContain('observe each Exchange')
  })

  it('rejects a missing declared parameter with 400', async () => {
    for (const path of ['graph', 'source']) {
      const response = await fetch(`${handle.url}/api/pipelines/${path}`)
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'declared is required' })
    }
  })

  it('rejects a path escaping the project root with 400', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/source?declared=${encodeURIComponent('../outside.ts')}`,
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Path outside project' })
  })

  it('answers 404 for a readable file that mt.json does not declare', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/source?declared=${encodeURIComponent('mt.json')}`,
    )
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Pipeline not declared: mt.json' })
  })

  it('answers 404 for a declared pipeline whose file is missing', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/graph?declared=${encodeURIComponent('pipelines/gone.ts')}`,
    )
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Pipeline not found: pipelines/gone.ts' })
  })

  it('never serves a path outside mt.json, even when it exists', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/graph?declared=${encodeURIComponent('pipelines/basic.ts/../../mt.json')}`,
    )
    expect(response.status).toBe(404)
  })

  it('answers conditional graph requests with an ETag and a bodyless 304', async () => {
    const url = `${handle.url}/api/pipelines/graph?declared=${encodeURIComponent('pipelines/basic.ts')}`
    const first = await fetch(url)
    expect(first.status).toBe(200)
    const etag = first.headers.get('etag')
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/)
    expect(first.headers.get('cache-control')).toBe('private, max-age=0, must-revalidate')
    // A second unconditional request is a cache hit with the same validator.
    const second = await fetch(url)
    expect(second.headers.get('etag')).toBe(etag)

    const revalidated = await fetch(url, { headers: { 'If-None-Match': etag ?? '' } })
    expect(revalidated.status).toBe(304)
    expect(await revalidated.text()).toBe('')
    expect(revalidated.headers.get('etag')).toBe(etag)

    const weak = await fetch(url, { headers: { 'If-None-Match': `W/${etag}` } })
    expect(weak.status).toBe(304)

    const stale = await fetch(url, { headers: { 'If-None-Match': '"something-else"' } })
    expect(stale.status).toBe(200)
    expect(((await stale.json()) as { declared: string }).declared).toBe('pipelines/basic.ts')
  })
})
