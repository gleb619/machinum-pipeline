import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { findTool, listToolMatches, listToolNames, toolsOf } from '../src/index.js'
import { nestedPipeline, topPipeline } from './fixtures/tool-resolution-pipelines.js'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))
const fixturePath = fileURLToPath(
  new URL('./fixtures/tool-resolution-pipelines.ts', import.meta.url),
)

describe('toolsOf', () => {
  it('lists the top-level tool steps of a pipeline', () => {
    expect(toolsOf(topPipeline).map((tool) => tool.name)).toEqual(['alphaTool'])
  })

  it('walks into a nested subflow child', () => {
    expect(toolsOf(nestedPipeline).map((tool) => tool.name)).toEqual(['betaTool'])
  })
})

describe('listToolMatches', () => {
  it('returns one match per (pipeline, tool) pair sorted by name then pipeline id', async () => {
    const matches = await listToolMatches(projectRoot, fixturePath)
    expect(matches.map((match) => `${match.tool.name}:${match.pipelineId}`)).toEqual([
      'alphaTool:top',
      'betaTool:nested',
      'gammaTool:dup-a',
      'gammaTool:dup-b',
    ])
  })

  it('includes tools reachable only through a nested subflow', async () => {
    const names = await listToolNames(projectRoot, fixturePath)
    expect(names).toContain('betaTool')
  })
})

describe('findTool', () => {
  it('finds a tool used by exactly one pipeline', async () => {
    const match = await findTool(projectRoot, 'betaTool', fixturePath)
    expect(match?.pipelineId).toBe('nested')
  })

  it('throws when the name is used by more than one pipeline', async () => {
    await expect(findTool(projectRoot, 'gammaTool', fixturePath)).rejects.toThrow(/ambiguous/)
  })
})
