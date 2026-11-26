import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { applyTemplate, definePipeline, defineTool, isPipeline } from '@mt/core'
import type { Pipeline } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitSlotTemplateSource, metricsSlotTemplateSource } from '../src/slot-templates.js'

// Register the git:// scheme (including its definition-time slot-hole mode).
import '../src/git-worktree.js'

/**
 * The template sources are project files written by `mt init`; they import `@mt/core` and
 * `@mt/tools`. A test project has no `@mt/tools` dependency (waypoint must not import tools),
 * so the tools import is redirected to a stub with the same named exports. Only the
 * structure matters here — the real tools are covered in `@mt/tools` tests.
 */
const CORE_ENTRY = new URL('../../core/dist/index.js', import.meta.url).href

const TOOLS_STUB = `import { defineTool } from '${CORE_ENTRY}'

export const gitMessageCreator = defineTool({
  name: 'git-message-creator',
  version: '1.0.0',
  description: 'stub',
  invoke: async (env) => env,
})
export const commitTiming = async (ex, _ctx, next) => next(ex)
export const metricsAround = async (ex, _ctx, next) => next(ex)
`

function projectSource(source: string): string {
  return source
    .replace("from '@mt/core'", `from '${CORE_ENTRY}'`)
    .replace("from '@mt/tools'", "from './tools-stub.js'")
}

const hostTool = defineTool({
  name: 'host-tool',
  version: '1.0.0',
  description: 'Host pipeline tool.',
  invoke: async (env) => env,
})

function hostPipeline(): Pipeline {
  return definePipeline({ id: 'translate' })
    .from('@book2')
    .use(hostTool)
    .to('@chapters')
    .build() as Pipeline
}

function stepToolName(step: Pipeline['steps'][number] | undefined): string | undefined {
  const tool = step?.config.tool as { name?: string } | undefined
  return tool?.name
}

describe('slot template sources', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-slot-templates-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function loadTemplate(file: string, source: string): Promise<Pipeline> {
    const filePath = join(dir, 'slots', file)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, projectSource(source), 'utf-8')
    await writeFile(join(dir, 'slots', 'tools-stub.ts'), TOOLS_STUB, 'utf-8')
    // Pass the builder itself, exactly as `loadRunnable` hands the export to applyTemplate.
    const mod = (await import(filePath)) as { slotPipe: Pipeline }
    return mod.slotPipe
  }

  it('git template: imports the public packages and declares git slot holes', () => {
    const source = gitSlotTemplateSource()
    expect(source).toContain("from '@mt/core'")
    expect(source).toContain("from '@mt/tools'")
    expect(source).toContain('git://?slot=main')
    expect(source).toContain('commit=on-close')
    expect(source).toContain('.around(commitTiming)')
    expect(source).toContain("definePipeline({ id: 'pipe-template' }, gitPipe)")
  })

  it('git template wraps a plain host pipe in place', async () => {
    const template = await loadTemplate('git.ts', gitSlotTemplateSource())
    const result = applyTemplate(hostPipeline(), template)
    expect(isPipeline(result)).toBe(true)
    expect(result.id).toBe('translate')

    expect(result.steps[0]).toEqual({
      type: 'source',
      config: { uri: `git://?slot=main&inner=${encodeURIComponent('@book2')}` },
    })
    expect(result.steps.at(-1)).toEqual({
      type: 'target',
      config: { uri: `git://?slot=main&commit=on-close&inner=${encodeURIComponent('@chapters')}` },
    })
    expect(stepToolName(result.steps[1])).toBe('host-tool')
    expect(stepToolName(result.steps.at(-2))).toBe('git-message-creator')
    expect(JSON.stringify(result.steps)).not.toContain('slot://')
    expect(result.interceptors?.map((interceptor) => interceptor.kind)).toEqual(['around'])
  })

  it('metrics template: pass-through slots plus the around interceptor', () => {
    const source = metricsSlotTemplateSource()
    expect(source).toContain("from '@mt/core'")
    expect(source).toContain("from '@mt/tools'")
    expect(source).toContain('slot://?slot=main')
    expect(source).toContain('.around(metricsAround)')
  })

  it('metrics template keeps the host endpoints untouched', async () => {
    const template = await loadTemplate('metrics.ts', metricsSlotTemplateSource())
    const result = applyTemplate(hostPipeline(), template)
    expect(isPipeline(result)).toBe(true)
    expect(result.steps[0]).toEqual({ type: 'source', config: { uri: '@book2' } })
    expect(result.steps.at(-1)).toEqual({ type: 'target', config: { uri: '@chapters' } })
    expect(stepToolName(result.steps[1])).toBe('host-tool')
    expect(result.interceptors?.map((interceptor) => interceptor.kind)).toEqual(['around'])
  })

  it('both templates compose on one host, outermost first', async () => {
    const git = await loadTemplate('git.ts', gitSlotTemplateSource())
    const metrics = await loadTemplate('metrics.ts', metricsSlotTemplateSource())
    const result = applyTemplate(applyTemplate(hostPipeline(), metrics), git)
    expect(result.steps[0]?.config.uri).toBe(
      `git://?slot=main&inner=${encodeURIComponent('@book2')}`,
    )
    expect(result.steps.at(-1)?.config.uri).toContain('commit=on-close')
    expect(result.interceptors?.map((interceptor) => interceptor.kind)).toEqual([
      'around',
      'around',
    ])
  })
})
