import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyTemplate,
  definePipeline,
  defineTool,
  parseSlotName,
  parseSlotsConfig,
  readMtConfig,
} from '@mt/core'
import type { Pipeline } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initCommand } from '../../src/commands/init.js'
import { ensureSlotScaffold } from '../../src/commands/utils/slot-scaffold.js'

// Register built-in schemes (`git://` slot-hole mode included) for the template import.
import '@mt/waypoint'

/**
 * The generated file imports `@mt/core` and `@mt/tools`; a temp project has no dependencies of
 * its own, so point it at the same core module the test uses and a stub for the tools (the
 * template's structure is what matters here).
 */
const CORE_ENTRY = new URL('../../../core/src/index.ts', import.meta.url).href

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

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

describe('slot scaffolding (T5)', () => {
  let dir: string
  let originalCwd: string
  let logs: string[]
  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-slot-scaffold-'))
    originalCwd = process.cwd()
    process.chdir(dir)
    logs = []
    for (const key of ['MT_HOME', 'MT_PROJECT_ROOT']) {
      savedEnv[key] = process.env[key]
      Reflect.deleteProperty(process.env, key)
    }
    process.env.MT_HOME = join(dir, 'home')
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.join(' '))
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
      throw new Error(`exit ${code}`)
    }) as () => never)
  })

  afterEach(async () => {
    process.chdir(originalCwd)
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('init writes both slot templates and the mt.json block', async () => {
    await initCommand({ noMasterKey: true })

    expect(await exists(join(dir, 'slots', 'git.ts'))).toBe(true)
    expect(await exists(join(dir, 'slots', 'metrics.ts'))).toBe(true)
    expect(logs).toContain('Created slots/git.ts')
    expect(logs).toContain('Created slots/metrics.ts')

    const config = JSON.parse(await readFile(join(dir, 'mt.json'), 'utf-8'))
    expect(config.meta).toEqual({ slot: 'main' })
    // Outermost first: metrics wraps every pipe, the git wrapper is opt-in
    expect(Object.keys(config.slots)).toEqual(['metrics', 'git'])
    expect(config.slots.metrics).toEqual({
      from: './slots/metrics.ts',
      pipelines: ['*'],
      exclude: [],
      enabled: true,
    })
    expect(config.slots.git).toEqual({
      from: './slots/git.ts',
      pipelines: ['*'],
      exclude: [],
      enabled: false,
    })
  })

  it('init skips an edited slot file, even with --force', async () => {
    await initCommand({ noMasterKey: true })
    const gitPath = join(dir, 'slots', 'git.ts')
    const edited = '// operator edit\n'
    await writeFile(gitPath, edited, 'utf-8')

    await initCommand({ noMasterKey: true, force: true })

    expect(await readFile(gitPath, 'utf-8')).toBe(edited)
    expect(logs).toContain('Skipped slots/git.ts (already exists; edit freely)')
  })

  it('init --force keeps an operator-edited slots block and slot name', async () => {
    await initCommand({ noMasterKey: true })
    const configPath = join(dir, 'mt.json')
    const edited = {
      ...JSON.parse(await readFile(configPath, 'utf-8')),
      meta: { slot: 'review' },
      slots: { mine: { from: './slots/mine.ts' } },
    }
    await writeFile(configPath, `${JSON.stringify(edited, null, 2)}\n`, 'utf-8')

    await initCommand({ noMasterKey: true, force: true })

    const config = JSON.parse(await readFile(configPath, 'utf-8'))
    expect(config.meta).toEqual({ slot: 'review' })
    expect(config.slots).toEqual({ mine: { from: './slots/mine.ts' } })
  })

  it('generated mt.json passes the core slot validation', async () => {
    await initCommand({ noMasterKey: true })

    const config = await readMtConfig(dir)
    expect(parseSlotName(config.meta)).toBe('main')
    const bindings = parseSlotsConfig(config.slots)
    expect(bindings.map((binding) => binding.name)).toEqual(['metrics', 'git'])
    expect(bindings.map((binding) => binding.pipelines)).toEqual([['*'], ['*']])
    expect(bindings.map((binding) => binding.enabled)).toEqual([true, false])
  })

  it('the generated git template loads and wraps a plain host', async () => {
    await initCommand({ noMasterKey: true })

    const filePath = join(dir, 'slots', 'git.ts')
    await writeFile(filePath, projectSource(await readFile(filePath, 'utf-8')), 'utf-8')
    await writeFile(join(dir, 'slots', 'tools-stub.ts'), TOOLS_STUB, 'utf-8')
    const mod = (await import(filePath)) as { slotPipe: Pipeline }
    const result = applyTemplate(hostPipeline(), mod.slotPipe)

    expect(result.id).toBe('translate')
    expect(result.steps[0]?.config.uri).toBe(
      `git://?slot=main&inner=${encodeURIComponent('@book2')}`,
    )
    expect(result.steps.at(-1)?.config.uri).toContain('commit=on-close')
    expect(result.interceptors?.map((interceptor) => interceptor.kind)).toEqual(['around'])
  })

  it('ensureSlotScaffold adds a missing block idempotently', async () => {
    const configPath = join(dir, 'mt.json')
    await writeFile(configPath, JSON.stringify({ project: { name: 'p' } }), 'utf-8')

    const first = await ensureSlotScaffold(dir)
    expect(first.created).toEqual(['slots/metrics.ts', 'slots/git.ts'])
    expect(first.skipped).toEqual([])
    expect(first.configChanged).toBe(true)
    const afterFirst = await readFile(configPath, 'utf-8')

    const second = await ensureSlotScaffold(dir)
    expect(second.created).toEqual([])
    expect(second.skipped).toEqual(['slots/metrics.ts', 'slots/git.ts'])
    expect(second.configChanged).toBe(false)
    expect(await readFile(configPath, 'utf-8')).toBe(afterFirst)

    const config = JSON.parse(afterFirst)
    expect(config.meta).toEqual({ slot: 'main' })
    expect(Object.keys(config.slots)).toEqual(['metrics', 'git'])
  })

  it('ensureSlotScaffold leaves an existing user slots block alone', async () => {
    const configPath = join(dir, 'mt.json')
    await writeFile(
      configPath,
      JSON.stringify({ project: { name: 'p' }, slots: { mine: './slots/mine.ts' } }),
      'utf-8',
    )

    await ensureSlotScaffold(dir)

    const config = JSON.parse(await readFile(configPath, 'utf-8'))
    expect(config.slots).toEqual({ mine: './slots/mine.ts' })
    expect(config.meta).toEqual({ slot: 'main' })
  })
})
