import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MT_AGENT_TOOL_NAMES, createAgentTools, runAgentTool } from './tools.js'
import type { AgentToolContext, PiCodingAgentModule, PiToolSpec } from './types.js'

let dir: string
let previousVault: string | undefined
const ctx: AgentToolContext = { cwd: '', mode: 'book' }

async function writeProject(pipelines: string[] = []): Promise<void> {
  await writeFile(
    join(dir, 'mt.json'),
    JSON.stringify({
      project: { name: 'proj' },
      pipelines,
      storage: { root: '.mt' },
    }),
    'utf-8',
  )
}

describe('mt agent tools', () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-tools-'))
    ctx.cwd = dir
    previousVault = process.env.MT_VAULT
    process.env.MT_VAULT = join(dir, '.mt', 'vault.json')
  })

  afterEach(async () => {
    if (previousVault === undefined) process.env.MT_VAULT = undefined
    else process.env.MT_VAULT = previousVault
    await rm(dir, { recursive: true, force: true })
  })

  it('mt_init scaffolds mt.json and the state directories', async () => {
    const text = await runAgentTool('mt_init', { name: 'book' }, ctx)
    expect(text).toContain('Created')
    const config = JSON.parse(await readFile(join(dir, 'mt.json'), 'utf-8')) as {
      project: { name: string }
    }
    expect(config.project.name).toBe('book')
    const again = await runAgentTool('mt_init', {}, ctx)
    expect(again).toContain('already exists')
  })

  it('mt_list lists declared pipelines and runs', async () => {
    await writeProject(['./pipelines/a.ts'])
    await mkdir(join(dir, 'pipelines'), { recursive: true })
    await writeFile(join(dir, 'pipelines', 'a.ts'), '', 'utf-8')
    await mkdir(join(dir, '.mt', 'runs', 'r1'), { recursive: true })
    await writeFile(
      join(dir, '.mt', 'runs', 'r1', 'state.json'),
      JSON.stringify({ pipelineId: 'p1', state: 'done', startedAt: '2026-01-01T00:00:00.000Z' }),
      'utf-8',
    )
    const text = await runAgentTool('mt_list', {}, ctx)
    expect(text).toContain('./pipelines/a.ts')
    expect(text).toContain('r1  p1  done')
  })

  it('mt_info reports the project and masks vault secrets', async () => {
    await writeProject()
    await mkdir(join(dir, '.mt'), { recursive: true })
    await writeFile(
      join(dir, '.mt', 'vault.json'),
      JSON.stringify({
        version: 1,
        entries: { agent: { provider: 'ollama', apiKey: 'vlt:secret-ref', defaultModel: 'm1' } },
      }),
      'utf-8',
    )
    const text = await runAgentTool('mt_info', { runs: 1 }, ctx)
    expect(text).toContain('Project: proj')
    expect(text).toContain('agent: ollama m1')
    expect(text).not.toContain('secret-ref')
  })

  it('mt_explain summarizes a pipeline without running it', async () => {
    await writeProject(['./pipelines/legacy.ts'])
    await mkdir(join(dir, 'pipelines'), { recursive: true })
    await writeFile(
      join(dir, 'pipelines', 'legacy.ts'),
      "export default { id: 'legacy', steps: [] }\n",
      'utf-8',
    )
    const text = await runAgentTool('mt_explain', { pipeline: './pipelines/legacy.ts' }, ctx)
    expect(text).toContain('pipeline legacy')
    expect(text).toContain('0 steps')
  })

  it('mt_run fails loudly for a missing pipeline file', async () => {
    await writeProject()
    await expect(runAgentTool('mt_run', { pipeline: './pipelines/nope.ts' }, ctx)).rejects.toThrow()
  })

  it('refuses pipeline paths outside the project root', async () => {
    await writeProject()
    await expect(runAgentTool('mt_run', { pipeline: '../outside.ts' }, ctx)).rejects.toThrow(
      /escapes the project root/,
    )
    await expect(runAgentTool('mt_explain', { pipeline: '../outside.ts' }, ctx)).rejects.toThrow(
      /escapes the project root/,
    )
  })

  it('rejects unknown tools', async () => {
    await expect(runAgentTool('mt_nope', {}, ctx)).rejects.toThrow(/Unknown mt agent tool/)
  })
})

describe('createAgentTools', () => {
  it('registers the five mt tools with TypeBox parameters', async () => {
    const specs: PiToolSpec[] = []
    const agent = {
      defineTool: (spec: PiToolSpec) => {
        specs.push(spec)
        return spec
      },
    } as unknown as PiCodingAgentModule
    const ai = {
      Type: {
        Object: (properties: Record<string, unknown>) => ({ type: 'object', properties }),
        Optional: (schema: unknown) => schema,
        String: () => ({ type: 'string' }),
        Boolean: () => ({ type: 'boolean' }),
        Number: () => ({ type: 'number' }),
        Array: (items: unknown) => ({ type: 'array', items }),
      },
    }
    const tools = createAgentTools(agent, ai, { cwd: '/tmp', mode: 'book' })
    expect(tools).toHaveLength(MT_AGENT_TOOL_NAMES.length)
    expect(specs.map((spec) => spec.name)).toEqual([...MT_AGENT_TOOL_NAMES])
    const list = specs.find((spec) => spec.name === 'mt_list')
    const result = await list?.execute('call-1', { runs: false }, undefined, undefined, undefined)
    expect(result?.content[0]?.text).toContain('Pipelines:')
  })
})
