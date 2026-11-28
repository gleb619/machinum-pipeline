import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registry } from '@mt/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface GraphBody {
  declared: string
  pipelines: Array<{
    name: string
    nodes: Array<{ kind: string; name: string; uri?: string }>
    edges: Array<{ source: string; target: string }>
  }>
}

/**
 * The graph route must explain every exported runnable, not just the default export:
 * `pipe04-forks.ts` keeps its named `eventsSuite` process beside the default pipeline.
 */
describe('GET /api/pipelines/graph explains every exported runnable', () => {
  let dir: string
  let handle: BackendHandle

  beforeAll(async () => {
    // The pipeline DSL resolves these schemes at definition time; the graph route does not
    // import @mt/waypoint, so the fixture's event endpoints need stubs here.
    registry.registerSource('events', (uri) => ({
      uri: uri.raw,
      lifestyle: 'resumable',
      async *start() {},
    }))
    registry.registerTarget('emit', (uri) => ({
      uri: uri.raw,
      async open() {},
      async write() {},
      async close() {},
    }))

    // Under the package so runtime-imported modules resolve `@mt/core` from the workspace.
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'graph-exports.ignore.'))
    await writeFile(join(dir, 'mt.json'), JSON.stringify({ pipelines: ['module.mjs'] }))
    await writeFile(
      join(dir, 'module.mjs'),
      `import { definePipeline, defineProcess } from '@mt/core'

const input = {
  uri: 'mock://in',
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'one' }
  },
}
const output = {
  uri: 'mock://out',
  async open() {},
  async write() {},
  async close() {},
}

const demo = definePipeline({ id: 'demo' }).from(input).to(output)
const publisher = definePipeline({ id: 'events-publisher' })
  .from(input)
  .to('emit://chapterReady')
const subscriber = definePipeline({ id: 'events-subscriber' })
  .from('events://chapterReady')
  .to(output)

export const eventsSuite = defineProcess([publisher, subscriber], { id: 'events-process' })
// The same pipeline under a second name must not add a duplicate graph.
export const demoAgain = demo
export default demo
`,
    )
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle?.close()
    await rm(dir, { recursive: true, force: true })
  })

  it('returns the default pipeline and both process children once each', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/graph?declared=${encodeURIComponent('module.mjs')}`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as GraphBody

    expect(body.declared).toBe('module.mjs')
    expect(body.pipelines.map((graph) => graph.name)).toEqual([
      'demo',
      'events-publisher',
      'events-subscriber',
    ])

    const byName = new Map(body.pipelines.map((graph) => [graph.name, graph]))
    expect(byName.get('demo')?.nodes.map((node) => node.name)).toEqual(['mock://in', 'mock://out'])
    expect(byName.get('events-publisher')?.nodes.map((node) => node.name)).toEqual([
      'mock://in',
      'emit://chapterReady',
    ])
    expect(byName.get('events-subscriber')?.nodes.map((node) => node.name)).toEqual([
      'events://chapterReady',
      'mock://out',
    ])
    expect(byName.get('events-publisher')?.nodes[1]?.uri).toBe('emit://chapterReady')
    expect(byName.get('events-subscriber')?.nodes[0]?.uri).toBe('events://chapterReady')
  })
})
