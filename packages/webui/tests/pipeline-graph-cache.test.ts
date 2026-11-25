import { utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pipelineGraphFor } from '../server/utils/pipeline-graph-cache.js'

const PROJECT = join(import.meta.dirname, 'fixtures', 'graph-project')
const PATH = join(PROJECT, 'pipelines', 'basic.ts')

describe('pipeline graph cache', () => {
  it('reuses one graph for an unchanged file and rebuilds after its mtime moves', async () => {
    const args = { projectRoot: PROJECT, declared: 'pipelines/basic.ts', path: PATH }
    const first = await pipelineGraphFor(args)
    const second = await pipelineGraphFor(args)
    expect(second).toBe(first)
    expect(second.nodes[0]?.description).toContain('read from `mock://in`')

    const future = new Date(Date.now() + 5000)
    await utimes(PATH, future, future)
    try {
      const rebuilt = await pipelineGraphFor(args)
      expect(rebuilt).not.toBe(first)
      expect(rebuilt.nodes.map((node) => node.kind)).toEqual(first.nodes.map((node) => node.kind))
      expect(rebuilt.nodes[0]?.description).toBe(first.nodes[0]?.description)
    } finally {
      const now = new Date()
      await utimes(PATH, now, now)
    }
  })

  it('shares one build between simultaneous requests', async () => {
    const args = { projectRoot: PROJECT, declared: 'pipelines/basic.ts', path: PATH }
    const [a, b] = await Promise.all([pipelineGraphFor(args), pipelineGraphFor(args)])
    expect(b).toBe(a)
  })
})
