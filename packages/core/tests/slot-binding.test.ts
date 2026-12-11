import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { definePipeline, isPipeline } from '../src/dsl.js'
import { collectPipelines, loadRunnable } from '../src/runnable-loader.js'
import {
  applySlotBinding,
  applySlotBindings,
  loadSlotBindings,
  parseSlotName,
  parseSlotsConfig,
} from '../src/slot-binding.js'
import type { LoadedSlotBinding, SlotBindingSettings, SlotBindings } from '../src/slot-binding.js'
import type { Pipeline, RetryPolicy } from '../src/types.js'

const RETRY: RetryPolicy = { max: 3, backoffMs: 1000, strategy: 'exp' }

function pipeline(id: string, source = '@book2', target = '@chapters'): Pipeline {
  return {
    id,
    retry: RETRY,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: source } },
      { type: 'target', config: { uri: target } },
    ],
  }
}

function template(id: string, tag: string, slot = 'main'): Pipeline {
  return {
    id,
    retry: RETRY,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: `git://?tag=${tag}&slot=${slot}` } },
      { type: 'tool', config: { name: `${tag}-tool` } },
      { type: 'target', config: { uri: `git://?tag=${tag}-out&slot=${slot}` } },
    ],
  }
}

function loaded(
  name: string,
  tpl: Pipeline,
  overrides: Partial<SlotBindingSettings> = {},
): LoadedSlotBinding {
  return {
    name,
    from: `./slots/${name}.ts`,
    pipelines: ['*'],
    exclude: [],
    enabled: true,
    template: tpl,
    ...overrides,
  }
}

function bindingsOf(...items: LoadedSlotBinding[]): SlotBindings {
  return { defaultSlot: 'main', bindings: items }
}

const sourceUri = (value: Pipeline): string => String(value.steps[0]?.config.uri)
const targetUri = (value: Pipeline): string => String(value.steps.at(-1)?.config.uri)
const decodeInner = (uri: string): string => decodeURIComponent(uri.split('inner=')[1] ?? '')

describe('parseSlotsConfig', () => {
  it('treats a string as a default binding', () => {
    expect(parseSlotsConfig({ git: './slots/git.ts' })).toEqual([
      {
        name: 'git',
        from: './slots/git.ts',
        pipelines: ['*'],
        exclude: [],
        enabled: true,
      },
    ])
  })

  it('accepts the object form with defaults', () => {
    expect(parseSlotsConfig({ metrics: { from: './slots/metrics.ts' } })[0]).toMatchObject({
      pipelines: ['*'],
      exclude: [],
      enabled: true,
    })
    expect(
      parseSlotsConfig({
        git: { from: './slots/git.ts', pipelines: ['trans*'], exclude: ['x'], enabled: false },
      })[0],
    ).toMatchObject({
      pipelines: ['trans*'],
      exclude: ['x'],
      enabled: false,
    })
  })

  it('returns no bindings for an absent block', () => {
    expect(parseSlotsConfig(undefined)).toEqual([])
  })

  it('rejects invalid shapes with an Invalid mt.json error', () => {
    expect(() => parseSlotsConfig([])).toThrow(/Invalid mt\.json: slots must be an object/)
    expect(() => parseSlotsConfig({ git: 42 })).toThrow(
      /Invalid mt\.json: slots\.git must be a path string or an object/,
    )
    expect(() => parseSlotsConfig({ git: {} })).toThrow(
      /slots\.git\.from must be a non-empty string/,
    )
    expect(() => parseSlotsConfig({ git: { from: './x.ts', pipelines: '*' } })).toThrow(
      /slots\.git\.pipelines must be an array of glob strings/,
    )
    expect(() => parseSlotsConfig({ git: { from: './x.ts', exclude: ['ok', 1] } })).toThrow(
      /slots\.git\.exclude\[1\] must be a non-empty glob string/,
    )
    expect(() => parseSlotsConfig({ git: { from: './x.ts', enabled: 'yes' } })).toThrow(
      /slots\.git\.enabled must be a boolean/,
    )
    expect(() => parseSlotsConfig({ git: { from: './x.ts', bogus: true } })).toThrow(
      /slots\.git\.bogus is not valid/,
    )
  })
})

describe('parseSlotName', () => {
  it('defaults to main', () => {
    expect(parseSlotName(undefined)).toBe('main')
    expect(parseSlotName({})).toBe('main')
    expect(parseSlotName({ slot: 'review' })).toBe('review')
  })

  it('rejects a malformed meta block', () => {
    expect(() => parseSlotName([])).toThrow(/meta must be an object/)
    expect(() => parseSlotName({ slot: '' })).toThrow(/meta\.slot must be a non-empty string/)
  })
})

describe('applySlotBinding — matching', () => {
  it('applies a binding whose glob matches the pipeline id', () => {
    const host = pipeline('translate')
    const result = applySlotBinding(
      host,
      bindingsOf(loaded('git', template('tpl', 'outer'), { pipelines: ['trans*'] })),
    )
    expect(sourceUri(result)).toMatch(/^git:\/\/\?tag=outer&slot=main&inner=/)
    expect(decodeInner(sourceUri(result))).toBe('@book2')
    expect(targetUri(result)).toMatch(/^git:\/\/\?tag=outer-out&slot=main&inner=/)
  })

  it('leaves unmatched pipelines untouched (same object)', () => {
    const host = pipeline('translate')
    const set = bindingsOf(loaded('git', template('tpl', 'outer'), { pipelines: ['filter*'] }))
    expect(applySlotBinding(host, set)).toBe(host)
  })

  it('exclude wins over pipelines', () => {
    const host = pipeline('translate')
    const set = bindingsOf(
      loaded('git', template('tpl', 'outer'), { pipelines: ['*'], exclude: ['trans*'] }),
    )
    expect(applySlotBinding(host, set)).toBe(host)
  })

  it('skips disabled bindings', () => {
    const host = pipeline('translate')
    const set = bindingsOf(loaded('git', template('tpl', 'outer'), { enabled: false }))
    expect(applySlotBinding(host, set)).toBe(host)
  })

  it('applies bindings outermost-first (declaration order)', () => {
    const host = pipeline('translate')
    const set = bindingsOf(
      loaded('outer', template('outer-tpl', 'outer')),
      loaded('inner', template('inner-tpl', 'inner')),
    )
    const result = applySlotBinding(host, set)
    expect(sourceUri(result)).toMatch(/^git:\/\/\?tag=outer&slot=main&inner=/)
    expect(decodeInner(sourceUri(result))).toContain('tag=inner')
    expect(result.steps.map((step) => step.type)).toEqual(['source', 'tool', 'tool', 'target'])
    expect(result.steps[1]?.config.name).toBe('inner-tool')
    expect(result.steps[2]?.config.name).toBe('outer-tool')
  })

  it('binds a list of pipelines', () => {
    const set = bindingsOf(loaded('git', template('tpl', 'outer')))
    const [first, second] = applySlotBindings([pipeline('a'), pipeline('b')], set)
    expect(sourceUri(first as Pipeline)).toContain('tag=outer')
    expect(sourceUri(second as Pipeline)).toContain('tag=outer')
  })
})

describe('applySlotBinding — slots', () => {
  it('uses meta.slot as the default slot for host endpoints and holes', () => {
    const host = pipeline('translate')
    const set: SlotBindings = {
      defaultSlot: 'review',
      bindings: [loaded('git', template('tpl', 'outer', 'review'))],
    }
    const result = applySlotBinding(host, set)
    expect(sourceUri(result)).toMatch(/^git:\/\/\?tag=outer&slot=review&inner=/)
    expect(decodeInner(sourceUri(result))).toBe('@book2')
  })

  it('strips a ?slot= selector from the host endpoint', () => {
    const host = pipeline('translate', '@book2?slot=review', '@chapters?slot=review')
    const result = applySlotBinding(host, bindingsOf(loaded('git', template('tpl', 'w', 'review'))))
    expect(decodeInner(sourceUri(result))).toBe('@book2')
    expect(decodeInner(targetUri(result))).toBe('@chapters')
  })

  it('leaves a host without an endpoint for the declared slot untouched', () => {
    const host = pipeline('translate')
    const set = bindingsOf(loaded('git', template('tpl', 'outer', 'review')))
    expect(applySlotBinding(host, set)).toBe(host)
  })

  it('matches the explicit definePipeline(host, template) form', () => {
    const tpl = template('tpl', 'w')
    const host = pipeline('translate')
    const bound = applySlotBinding(host, bindingsOf(loaded('git', tpl)))
    const explicit = definePipeline({ id: 'translate' }, tpl).from('@book2').to('@chapters').build()
    expect(bound.steps).toEqual(explicit.steps)
    expect(bound.interceptors).toEqual(explicit.interceptors)
    expect(sourceUri(bound)).toBe(`git://?tag=w&slot=main&inner=${encodeURIComponent('@book2')}`)
  })
})

describe('applySlotBinding — subflow targets', () => {
  const gitTemplate = (): Pipeline => ({
    id: 'git-tpl',
    retry: RETRY,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: 'git://?tag=outer&slot=main' } },
      { type: 'tool', config: { name: 'outer-tool' } },
      { type: 'target', config: { uri: 'git://?commit=on-close&slot=main' } },
    ],
    interceptors: [{ kind: 'before', fn: async (ex) => ex }],
  })

  const batchHost = (child: Pipeline): Pipeline =>
    definePipeline({ id: 'summary' }).from('@normalized').subflow('batch://', child).build()

  it('binds the child target, keeping the host source and root step count', () => {
    const child = definePipeline({ id: 'summary-child' })
      .after(async (ex) => ex)
      .tap(async () => {})
      .to('@chapters')
      .build()
    const host = batchHost(child)

    const result = applySlotBinding(host, bindingsOf(loaded('git', gitTemplate())))

    expect(result.steps).toHaveLength(host.steps.length)
    expect(sourceUri(result)).toBe('@normalized')
    const batch = result.steps.at(-1)
    expect(batch?.type).toBe('batch')
    const boundChild = batch?.config.pipeline as Pipeline
    expect(targetUri(boundChild)).toBe('git://?commit=on-close&slot=main&inner=%40chapters')
    expect(decodeInner(targetUri(boundChild))).toBe('@chapters')
    expect(boundChild.steps.map((step) => step.type)).toEqual(['tap', 'tool', 'target'])
    expect(boundChild.steps[1]?.config.name).toBe('outer-tool')
    expect(boundChild.interceptors?.map((interceptor) => interceptor.kind)).toEqual([
      'before',
      'after',
    ])
  })

  it('leaves the host plain when the child target selects another slot', () => {
    const child = definePipeline({ id: 'summary-child' }).to('@chapters?slot=review').build()
    const host = batchHost(child)
    expect(applySlotBinding(host, bindingsOf(loaded('git', gitTemplate())))).toBe(host)
  })

  it('leaves a host whose last root step is a tool plain', () => {
    const host: Pipeline = {
      id: 'summary',
      retry: RETRY,
      onError: 'fail-run',
      steps: [
        { type: 'source', config: { uri: '@normalized' } },
        { type: 'tool', config: { name: 'writer' } },
      ],
    }
    expect(applySlotBinding(host, bindingsOf(loaded('git', gitTemplate())))).toBe(host)
  })

  it('leaves a URI-only subflow (no child pipeline) plain', () => {
    const host = definePipeline({ id: 'summary' })
      .from('@normalized')
      .subflow('filter://gate/summary')
      .build()
    expect(applySlotBinding(host, bindingsOf(loaded('git', gitTemplate())))).toBe(host)
  })

  it('still binds a host with a root target as before', () => {
    const host = pipeline('translate')
    const result = applySlotBinding(host, bindingsOf(loaded('git', gitTemplate())))
    expect(sourceUri(result)).toBe('git://?tag=outer&slot=main&inner=%40book2')
    expect(targetUri(result)).toBe('git://?commit=on-close&slot=main&inner=%40chapters')
  })
})

describe('loadRunnable — mt.json auto-binding', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-slot-binding-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function writeProject(config: unknown, files: Record<string, string>): Promise<void> {
    await writeFile(join(dir, 'mt.json'), JSON.stringify(config), 'utf-8')
    for (const [name, source] of Object.entries(files)) {
      const path = join(dir, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, source, 'utf-8')
    }
  }

  const templateSource = (tag: string): string => `
export default {
  id: '${tag}-template',
  retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'git://?tag=${tag}&slot=main' } },
    { type: 'tool', config: { name: '${tag}-tool' } },
    { type: 'target', config: { uri: 'git://?tag=${tag}-out&slot=main' } },
  ],
}
`

  const hostSource = (id: string, source = '@book2', target = '@chapters'): string => `
export default {
  id: '${id}',
  retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: '${source}' } },
    { type: 'target', config: { uri: '${target}' } },
  ],
}
`

  it('binds a pipeline matching the default ["*"] glob', async () => {
    await writeProject(
      { project: { name: 'p' }, meta: { slot: 'main' }, slots: { git: './slots/git.ts' } },
      {
        'slots/git.ts': templateSource('w'),
        'pipelines/translate.ts': hostSource('translate'),
      },
    )
    const runnable = await loadRunnable(join(dir, 'pipelines/translate.ts'), undefined, {
      projectRoot: dir,
    })
    expect(isPipeline(runnable)).toBe(true)
    expect(sourceUri(runnable as Pipeline)).toMatch(/^git:\/\/\?tag=w&slot=main&inner=%40book2$/)
  })

  it('honours pipelines/exclude globs and disabled bindings', async () => {
    await writeProject(
      {
        project: { name: 'p' },
        slots: {
          git: { from: './slots/git.ts', pipelines: ['trans*'], exclude: ['translate'] },
          metrics: { from: './slots/metrics.ts', enabled: false },
        },
      },
      {
        'slots/git.ts': templateSource('w'),
        'slots/metrics.ts': templateSource('m'),
        'pipelines/translate.ts': hostSource('translate'),
        'pipelines/transform.ts': hostSource('transform'),
      },
    )
    const excluded = await loadRunnable(join(dir, 'pipelines/translate.ts'), undefined, {
      projectRoot: dir,
    })
    const included = await loadRunnable(join(dir, 'pipelines/transform.ts'), undefined, {
      projectRoot: dir,
    })
    expect(sourceUri(excluded as Pipeline)).toBe('@book2')
    expect(sourceUri(included as Pipeline)).toMatch(/^git:\/\/\?tag=w&slot=main&inner=/)
    expect(sourceUri(included as Pipeline)).not.toContain('tag=m')
  })

  it('collectPipelines applies the pre-loaded bindings', async () => {
    await writeProject(
      { project: { name: 'p' }, slots: { git: { from: './slots/git.ts', pipelines: ['a*'] } } },
      { 'slots/git.ts': templateSource('w') },
    )
    const bindings = await loadSlotBindings(dir)
    const collected = collectPipelines({ a: pipeline('alpha'), b: pipeline('beta') }, { bindings })
    expect(sourceUri(collected[0] as Pipeline)).toContain('tag=w')
    expect(sourceUri(collected[1] as Pipeline)).toBe('@book2')
  })

  it('binds the target of a subflow-ending host', async () => {
    const subflowHost = `
const child = {
  id: 'summary-child',
  retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
  onError: 'fail-run',
  steps: [{ type: 'target', config: { uri: '@chapters' } }],
}
export default {
  id: 'summary',
  retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: '@normalized' } },
    { type: 'batch', config: { slide: false, pipeline: child } },
  ],
}
`
    await writeProject(
      { project: { name: 'p' }, slots: { git: './slots/git.ts' } },
      { 'slots/git.ts': templateSource('w'), 'pipelines/summary.ts': subflowHost },
    )
    const runnable = await loadRunnable(join(dir, 'pipelines/summary.ts'), undefined, {
      projectRoot: dir,
    })
    const batch = (runnable as Pipeline).steps.find((step) => step.type === 'batch')
    const child = batch?.config.pipeline as Pipeline
    expect(child.steps.at(-1)?.config.uri).toBe('git://?tag=w-out&slot=main&inner=%40chapters')
  })

  it('rejects a malformed slots block', async () => {
    await writeProject(
      { project: { name: 'p' }, slots: { git: { from: './slots/git.ts', pipelines: '*' } } },
      { 'pipelines/a.ts': hostSource('a') },
    )
    await expect(
      loadRunnable(join(dir, 'pipelines/a.ts'), undefined, { projectRoot: dir }),
    ).rejects.toThrow(/Invalid mt\.json: slots\.git\.pipelines must be an array/)
  })

  it('rejects a missing template module', async () => {
    await writeProject(
      { project: { name: 'p' }, slots: { git: './slots/nope.ts' } },
      { 'pipelines/a.ts': hostSource('a') },
    )
    await expect(
      loadRunnable(join(dir, 'pipelines/a.ts'), undefined, { projectRoot: dir }),
    ).rejects.toThrow(/Invalid mt\.json: slots\.git\.from: cannot load '\.\/slots\/nope\.ts'/)
  })

  it('prefers the slotPipe export over the default export', async () => {
    await writeProject(
      { project: { name: 'p' }, slots: { git: './slots/git.ts' } },
      {
        'slots/git.ts': `${templateSource('fallback')}
export const slotPipe = ${templateSource('preferred').replace('export default ', '')}
`,
        'pipelines/a.ts': hostSource('a'),
      },
    )
    const runnable = await loadRunnable(join(dir, 'pipelines/a.ts'), undefined, {
      projectRoot: dir,
    })
    expect(sourceUri(runnable as Pipeline)).toContain('tag=preferred')
  })

  it('falls back to the export named after the file', async () => {
    await writeProject(
      { project: { name: 'p' }, slots: { git: './slots/git.ts' } },
      {
        'slots/git.ts': `export const git = ${templateSource('named').replace('export default ', '')}
export const helper = 1
`,
        'pipelines/a.ts': hostSource('a'),
      },
    )
    const runnable = await loadRunnable(join(dir, 'pipelines/a.ts'), undefined, {
      projectRoot: dir,
    })
    expect(sourceUri(runnable as Pipeline)).toContain('tag=named')
  })

  it('errors when a template module exports no pipeline', async () => {
    await writeProject(
      { project: { name: 'p' }, slots: { git: './slots/git.ts' } },
      { 'slots/git.ts': 'export const notAPipeline = 1\n', 'pipelines/a.ts': hostSource('a') },
    )
    await expect(
      loadRunnable(join(dir, 'pipelines/a.ts'), undefined, { projectRoot: dir }),
    ).rejects.toThrow(/slots\.git\.from: '\.\/slots\/git\.ts' exports no template pipeline/)
  })
})
