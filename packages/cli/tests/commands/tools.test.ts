import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { itemOf, withItem } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toolsCommand } from '../../src/commands/tools.js'

const stdin = vi.hoisted(() => ({ data: '' }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    // tools.ts reads the envelope from fd 0; the tests feed it via `stdin.data`
    readFileSync: vi.fn((fd: unknown, ...rest: unknown[]) => {
      if (fd === 0) return stdin.data
      return (actual.readFileSync as (...args: unknown[]) => unknown)(fd, ...rest)
    }),
  }
})

vi.mock('@mt/tools', async () => {
  const { category, defineTool, tool, variableArg } = await import('@mt/core')
  const builtinTool = defineTool({
    name: 'builtin-echo',
    version: '1.0.0',
    description: 'Builtin echo fixture tool',
    annotations: [
      tool('TL999', { name: 'builtin-echo', description: 'Builtin echo (fixture).' }),
      category(['stub']),
    ],
    async invoke(env) {
      return withItem(env, `builtin:${String(itemOf(env))}`)
    },
  })
  const builtinOnlyTool = defineTool({
    name: 'builtin-only',
    version: '1.0.0',
    description: 'Built-in fixture tool no pipeline declares',
    args: [
      {
        name: 'item',
        target: 'item',
        type: 'string',
        required: true,
        description: 'Input text to echo',
      },
      variableArg({
        name: 'wordCount',
        type: 'number',
        direction: 'out',
        description: 'Word count output',
      }),
    ],
    annotations: [tool('TL998', { name: 'builtin-only', description: 'Built-in only (fixture).' })],
    async invoke(env) {
      return withItem(env, `builtin:${String(itemOf(env))}`)
    },
  })
  return { builtinTool, builtinOnlyTool }
})

const ECHO_PIPELINE = `
import { itemOf, withItem } from '@mt/core'
const echo = {
  name: 'echo',
  version: '1.0.0',
  description: 'Echo fixture tool',
  invoke: async (env) => withItem(env, 'echo:' + itemOf(env)),
}
export default {
  id: 'fixture-pipeline',
  retry: { max: 0, backoffMs: 0 },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'fixture://in' } },
    { type: 'tool', config: { tool: echo } },
  ],
}
`

/** Uses the same tool name as the built-in fixture — the catalogue must not duplicate it. */
const REUSE_PIPELINE = `
import { itemOf, withItem } from '@mt/core'
const reuse = {
  name: 'builtin-echo',
  version: '1.0.0',
  description: 'Pipeline-local tool with a built-in name',
  invoke: async (env) => withItem(env, 'pipeline:' + itemOf(env)),
}
export default {
  id: 'reuse-pipeline',
  retry: { max: 0, backoffMs: 0 },
  onError: 'fail-run',
  steps: [{ type: 'tool', config: { tool: reuse } }],
}
`

interface CatalogueTool {
  name: string
  source: string
  category: string | null
  description: string | null
  args?: Array<{
    name: string
    target: string
    direction?: string
    type?: string
    required?: boolean
    description?: string
  }> | null
  usedBy: string[]
}

function stdout(): string {
  return vi
    .mocked(console.log)
    .mock.calls.map((call) => call[0])
    .join('\n')
}

describe('toolsCommand', () => {
  let testDir: string
  let originalCwd: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-tools-test-'))
    originalCwd = process.cwd()
    process.chdir(testDir)

    await writeFile(
      join(testDir, 'mt.json'),
      JSON.stringify({
        project: { name: 'tools-fixture' },
        pipelines: ['pipeline.ts', 'reuse.ts'],
      }),
    )
    await writeFile(join(testDir, 'pipeline.ts'), ECHO_PIPELINE)
    await writeFile(join(testDir, 'reuse.ts'), REUSE_PIPELINE)

    stdin.data = ''

    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`EXIT ${code}`)
    })
  })

  afterEach(async () => {
    process.chdir(originalCwd)
    await rm(testDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  describe('list', () => {
    it('prints usage and exits 1 for an unknown subcommand', async () => {
      await expect(toolsCommand(['nope'])).rejects.toThrow('EXIT 1')
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Usage: mt tools'))
    })

    it('prints usage and exits 1 without a subcommand', async () => {
      await expect(toolsCommand([])).rejects.toThrow('EXIT 1')
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Usage: mt tools'))
    })

    it('lists built-in and pipeline tools in the JSON document, sorted by name', async () => {
      await toolsCommand(['list', '--json'])

      const doc = JSON.parse(stdout()) as { schemaVersion: number; tools: CatalogueTool[] }
      expect(doc.schemaVersion).toBe(1)
      expect(doc.tools.map((entry) => entry.name)).toEqual(['builtin-echo', 'builtin-only', 'echo'])

      const builtin = doc.tools.find((entry) => entry.name === 'builtin-echo') as CatalogueTool
      expect(builtin.source).toBe('builtin')
      expect(builtin.category).toBe('stub')
      expect(builtin.description).toBe('Builtin echo (fixture).')
      expect(builtin.args).toBeNull()

      const builtinOnly = doc.tools.find((entry) => entry.name === 'builtin-only') as CatalogueTool
      expect(builtinOnly.args).toEqual([
        {
          name: 'item',
          target: 'item',
          type: 'string',
          required: true,
          description: 'Input text to echo',
        },
        {
          name: 'wordCount',
          target: 'variable',
          direction: 'out',
          type: 'number',
          required: false,
          description: 'Word count output',
        },
      ])

      const pipelineTool = doc.tools.find((entry) => entry.name === 'echo') as CatalogueTool
      expect(pipelineTool.source).toBe('fixture-pipeline')
      expect(pipelineTool.usedBy).toEqual(['fixture-pipeline'])
      expect(pipelineTool.args).toBeNull()
    })

    it('does not duplicate a built-in used by a pipeline and records the pipeline in usedBy', async () => {
      await toolsCommand(['list', '--json'])

      const doc = JSON.parse(stdout()) as { tools: CatalogueTool[] }
      const rows = doc.tools.filter((entry) => entry.name === 'builtin-echo')
      expect(rows).toHaveLength(1)
      expect((rows[0] as CatalogueTool).source).toBe('builtin')
      expect((rows[0] as CatalogueTool).usedBy).toEqual(['reuse-pipeline'])
    })

    it('prints a markdown table by default', async () => {
      await toolsCommand(['list'])

      const printed = stdout()
      expect(printed).toContain('| Name | Source | Category | Description |')
      expect(printed).toContain('builtin-echo')
      expect(printed).toContain('echo')
    })

    it('restricts the pipeline scan to --pipeline', async () => {
      await toolsCommand(['list', '--json', '--pipeline', 'pipeline.ts'])

      const doc = JSON.parse(stdout()) as { tools: CatalogueTool[] }
      const pipelineTool = doc.tools.find((entry) => entry.name === 'echo')
      expect(pipelineTool).toBeDefined()
      expect(doc.tools.find((entry) => entry.name === 'builtin-echo')?.usedBy).toEqual([])
    })
  })

  describe('call', () => {
    it('invokes a pipeline tool with --item and prints the output item', async () => {
      await toolsCommand(['call', 'echo', '--item', 'hello'])

      expect(stdout()).toBe('echo:hello')
    })

    it('parses --item as JSON when it parses', async () => {
      await toolsCommand(['call', 'echo', '--item', '{"a":1}'])

      // an object payload, not the raw '{"a":1}' string
      expect(stdout()).toBe('echo:[object Object]')
    })

    it('prefers a piped exchange over --item', async () => {
      stdin.data = '{"item":"from-stdin"}'

      await toolsCommand(['call', 'echo', '--item', 'from-flag'])

      expect(stdout()).toBe('echo:from-stdin')
    })

    it('passes --meta to the tool', async () => {
      await toolsCommand(['call', 'echo', '--item', 'x', '--meta', '{"chapterId":"c1"}', '--json'])

      const doc = JSON.parse(stdout()) as {
        meta: Record<string, unknown>
        variables: { name: string; value: unknown }[]
      }
      expect(doc.variables.filter((entry) => entry.name === 'item').at(-1)?.value).toBe('echo:x')
      expect(doc.meta.chapterId).toBe('c1')
    })

    it('merges --var into the exchange variables', async () => {
      await toolsCommand(['call', 'echo', '--item', 'x', '--var', 'greeting=hi', '--json'])

      const doc = JSON.parse(stdout()) as { variables: { name: string; value: unknown }[] }
      const greeting = doc.variables.find((entry) => entry.name === 'greeting')
      expect(greeting?.value).toBe('hi')
    })

    it('falls back to the built-in tool when no pipeline declares it', async () => {
      await toolsCommand(['call', 'builtin-only', '--item', 'x'])

      expect(stdout()).toBe('builtin:x')
    })

    it('prefers the pipeline tool over the built-in one with the same name', async () => {
      await toolsCommand(['call', 'builtin-echo', '--item', 'x'])

      expect(stdout()).toBe('pipeline:x')
    })

    it('prints the full exchange with --json', async () => {
      await toolsCommand(['call', 'echo', '--item', 'hello', '--json'])

      const doc = JSON.parse(stdout()) as { variables: { name: string; value: unknown }[] }
      expect(doc.variables.filter((entry) => entry.name === 'item').at(-1)?.value).toBe(
        'echo:hello',
      )
    })

    it('exits 1 and lists the available tools for an unknown tool', async () => {
      await expect(toolsCommand(['call', 'nope', '--item', 'x'])).rejects.toThrow('EXIT 1')
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Unknown tool: nope'))
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('echo'))
    })

    it('prints a usage hint instead of hanging when there is no input', async () => {
      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true })
      try {
        await expect(toolsCommand(['call', 'echo'])).rejects.toThrow('EXIT 1')
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Pipe a JSON exchange'))
        expect(vi.mocked(console.log).mock.calls.length).toBe(0)
      } finally {
        Reflect.deleteProperty(process.stdin, 'isTTY')
      }
    })

    it('exits 1 with a clear message for an invalid --meta', async () => {
      await expect(toolsCommand(['call', 'echo', '--item', 'x', '--meta', 'nope'])).rejects.toThrow(
        'EXIT 1',
      )
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('--meta'))
    })

    it('exits 1 with a clear message for an invalid --var', async () => {
      await expect(toolsCommand(['call', 'echo', '--item', 'x', '--var', 'oops'])).rejects.toThrow(
        'EXIT 1',
      )
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining('--var expects name=value'),
      )
    })

    it('--info prints declared args for a stub tool with args without reading stdin or invoking', async () => {
      // builtin-only has args declared and is not overridden by a pipeline
      await toolsCommand(['call', 'builtin-only', '--info'])

      const printed = stdout()
      expect(printed).toContain('Tool: builtin-only')
      expect(printed).toContain('Built-in only (fixture).')
      expect(printed).toContain('Cacheable: no | Idempotent: no')
      expect(printed).toContain('NAME')
      expect(printed).toContain('TARGET')
      expect(printed).toContain('TYPE')
      expect(printed).toContain('REQUIRED')
      expect(printed).toContain('DEFAULT')
      expect(printed).toContain('DESCRIPTION')
      expect(printed).toContain('DIRECTION')
      expect(printed).toContain('item')
      expect(printed).toContain('Input text to echo')
      expect(printed).toMatch(/wordCount\s+variable\s+out\s+number\s+no/)
      // Ensure invoke was not called (which would output 'builtin:...')
      expect(printed).not.toContain('builtin:')
    })

    it('--info prints "No args declared for this tool." when a tool has no args', async () => {
      // echo pipeline tool declares no args
      await toolsCommand(['call', 'echo', '--info'])

      const printed = stdout()
      expect(printed).toContain('Tool: echo')
      expect(printed).toContain('Echo fixture tool')
      expect(printed).toContain('No args declared for this tool.')
      expect(printed).not.toContain('echo:')
    })
  })
})
