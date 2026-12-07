import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ToolRegistry,
  type ToolRegistryArg,
  type ToolRegistryEntry,
  listTools,
} from '../lib/api'
import { TEXT } from '../lib/contract'
import {
  type ExplainResponse,
  type ExplainedPipeline,
  type ExplainedStep,
  fetchExplanation,
} from '../lib/explain-api'
import LabView from './LabView.vue'

vi.mock('../lib/api', () => ({ listTools: vi.fn() }))
vi.mock('../lib/explain-api', () => ({ fetchExplanation: vi.fn() }))

const listToolsMock = vi.mocked(listTools)
const fetchExplanationMock = vi.mocked(fetchExplanation)

function arg(overrides: Partial<ToolRegistryArg> = {}): ToolRegistryArg {
  return {
    name: 'minScore',
    target: 'variable',
    direction: 'in',
    type: 'number',
    required: true,
    default: '0.7',
    description: 'Pass mark for a chapter',
    ...overrides,
  }
}

function tool(overrides: Partial<ToolRegistryEntry> = {}): ToolRegistryEntry {
  return {
    name: 'chapter-validator',
    source: 'pipelines/books.ts',
    version: '2.1.0',
    categories: ['validator', 'markdown'],
    description: 'Validates a chapter against the ladder.',
    cacheable: true,
    idempotent: true,
    args: [arg()],
    usedBy: ['pipelines/books.ts', 'pipelines/notes.ts'],
    ...overrides,
  }
}

function registry(tools: ToolRegistryEntry[], warnings: string[] = []): ToolRegistry {
  return { schemaVersion: 1, tools, warnings }
}

function step(overrides: Partial<ExplainedStep> = {}): ExplainedStep {
  return {
    index: 1,
    type: 'tool',
    stepIdName: 'tool',
    stepIdPattern: 'tool',
    description: 'Runs a tool',
    cardinality: '1:1',
    ...overrides,
  }
}

function response(declared: string, steps: ExplainedStep[]): ExplainResponse {
  return {
    declared,
    explanation: {
      schemaVersion: 1,
      command: 'mt explain',
      file: declared,
      project: { name: 'demo', root: '/tmp/demo' },
      runnable: {
        kind: 'pipeline',
        id: 'main',
        pipelineCount: 1,
        pipelines: [
          {
            id: 'main',
            retry: { max: 0, backoffMs: 0, strategy: 'none' },
            onError: 'fail',
            stepCount: steps.length,
            steps,
          },
        ],
      },
      defaults: {
        retry: { max: 0, backoffMs: 0, strategy: 'none' },
        onError: 'fail',
        concurrency: 1,
      },
      defaultsNote: '',
      warnings: [],
    },
  }
}

function pipe(
  id: string,
  steps: ExplainedStep[],
  overrides: Partial<ExplainedPipeline> = {},
): ExplainedPipeline {
  return {
    id,
    retry: { max: 0, backoffMs: 0, strategy: 'none' },
    onError: 'fail',
    stepCount: steps.length,
    steps,
    ...overrides,
  }
}

/** Explanation of one file; `runnable` defaults to a single `pipeline` named after the file. */
function explained(
  declared: string,
  runnable: Partial<ExplainResponse['explanation']['runnable']> & {
    pipelines: ExplainedPipeline[]
  },
): ExplainResponse {
  return {
    declared,
    explanation: {
      schemaVersion: 1,
      command: 'mt explain',
      file: declared,
      project: { name: 'demo', root: '/tmp/demo' },
      runnable: {
        kind: 'pipeline',
        id: runnable.pipelines[0]?.id ?? 'main',
        pipelineCount: runnable.pipelines.length,
        ...runnable,
      },
      defaults: {
        retry: { max: 0, backoffMs: 0, strategy: 'none' },
        onError: 'fail',
        concurrency: 1,
      },
      defaultsNote: '',
      warnings: [],
    },
  }
}

beforeEach(() => {
  listToolsMock.mockResolvedValue(registry([]))
  fetchExplanationMock.mockResolvedValue(response('pipelines/books.ts', []))
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('LabView', () => {
  it('shows the loading state while the catalogue is pending', () => {
    listToolsMock.mockReturnValue(new Promise<ToolRegistry>(() => {}))
    const wrapper = mount(LabView)
    expect(wrapper.get('[data-testid="lab-view"]').text()).toContain('Lab')
    expect(wrapper.get('[data-testid="lab-loading"]').text()).toContain(TEXT.loadingTools)
    expect(wrapper.find('[data-testid="lab-tool-list"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the error with a Retry button that refetches', async () => {
    listToolsMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(LabView)
    await flushPromises()
    expect(wrapper.get('[data-testid="lab-error"]').text()).toContain('HTTP 503')

    listToolsMock.mockResolvedValue(registry([tool()]))
    await wrapper.get('[data-testid="lab-retry"]').trigger('click')
    await flushPromises()
    expect(listToolsMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="lab-error"]').exists()).toBe(false)
    expect(wrapper.findAll('li[data-testid^="lab-tool-"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('shows the empty state when the project declares no tools', async () => {
    const wrapper = mount(LabView)
    await flushPromises()
    expect(wrapper.get('[data-testid="lab-empty"]').text()).toBe(TEXT.noTools)
    wrapper.unmount()
  })

  it('lists the real catalogue and selects the first tool', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool(), tool({ name: 'upper', version: '1.0.0', categories: [] })], ['bad.ts']),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    const list = wrapper.get('[data-testid="lab-tool-list"]')
    expect(list.text()).toContain('chapter-validator')
    expect(list.text()).toContain('Validates a chapter against the ladder.')
    expect(list.text()).toContain('upper')
    expect(wrapper.get('[data-testid="lab-warnings"]').text()).toContain('bad.ts')
    expect(wrapper.get('[data-testid="lab-structure-name"]').text()).toBe('chapter-validator')
    wrapper.unmount()
  })

  it('searches the catalogue by name, description, category and usedBy', async () => {
    listToolsMock.mockResolvedValue(
      registry([
        tool(),
        tool({
          name: 'upper',
          version: '1.0.0',
          categories: [],
          description: 'Uppercases a text item.',
          usedBy: ['pipelines/text.ts'],
        }),
      ]),
    )
    const wrapper = mount(LabView)
    await flushPromises()
    const search = wrapper.get('[data-testid="lab-tool-search"]')

    await search.setValue('UPPER')
    expect(wrapper.get('[data-testid="lab-tool-list"]').text()).toContain('upper')
    expect(wrapper.find('[data-testid="lab-tool-chapter-validator"]').exists()).toBe(false)

    await search.setValue('ladder')
    expect(wrapper.find('[data-testid="lab-tool-chapter-validator"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="lab-tool-upper"]').exists()).toBe(false)

    await search.setValue('markdown')
    expect(wrapper.find('[data-testid="lab-tool-chapter-validator"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="lab-tool-upper"]').exists()).toBe(false)

    await search.setValue('notes.ts')
    expect(wrapper.find('[data-testid="lab-tool-chapter-validator"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="lab-tool-upper"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('selects a clicked tool and shows its structure', async () => {
    listToolsMock.mockResolvedValue(
      registry([
        tool(),
        tool({
          name: 'upper',
          version: '1.0.0',
          source: 'pipelines/text.ts',
          categories: [],
          description: 'Uppercases a text item.',
          cacheable: false,
          idempotent: true,
          args: [],
          usedBy: [],
        }),
      ]),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-tool-upper"]').trigger('click')
    expect(wrapper.get('[data-testid="lab-structure-name"]').text()).toBe('upper')
    expect(wrapper.get('[data-testid="lab-structure-version"]').text()).toBe('v1.0.0')
    expect(wrapper.get('[data-testid="lab-structure-source"]').text()).toBe('pipelines/text.ts')
    expect(wrapper.get('[data-testid="lab-structure-flags"]').text()).toContain('not cacheable')
    expect(wrapper.get('[data-testid="lab-structure-flags"]').text()).toContain('idempotent')
    expect(wrapper.get('[data-testid="lab-structure-no-args"]').text()).toBe('No args declared.')
    expect(wrapper.get('[data-testid="lab-structure-unused"]').text()).toBe(
      'No pipeline uses this tool.',
    )
    expect(wrapper.get('[data-testid="lab-structure-no-categories"]').text()).toBe('No categories.')
    wrapper.unmount()
  })

  it('renders args and usedBy of the selected tool', async () => {
    listToolsMock.mockResolvedValue(registry([tool()]))
    const wrapper = mount(LabView)
    await flushPromises()

    expect(wrapper.get('[data-testid="lab-structure-source"]').text()).toBe('pipelines/books.ts')
    expect(wrapper.get('[data-testid="lab-structure-flags"]').text()).toContain('cacheable')
    expect(wrapper.get('[data-testid="lab-structure-flags"]').text()).toContain('idempotent')
    expect(wrapper.get('[data-testid="lab-structure-category-validator"]').text()).toBe('validator')
    expect(wrapper.get('[data-testid="lab-structure-category-markdown"]').text()).toBe('markdown')
    expect(wrapper.get('[data-testid="lab-structure-arg-minScore"]').text()).toContain(
      'Pass mark for a chapter',
    )
    expect(wrapper.get('[data-testid="lab-structure-arg-minScore"]').text()).toContain('0.7')
    expect(wrapper.get('[data-testid="lab-structure-used-by"]').text()).toContain(
      'pipelines/books.ts',
    )
    expect(wrapper.get('[data-testid="lab-structure-used-by"]').text()).toContain(
      'pipelines/notes.ts',
    )
    wrapper.unmount()
  })

  it('explains the first usedBy pipeline and renders ordered flow steps', async () => {
    listToolsMock.mockResolvedValue(registry([tool()]))
    let resolveFlow: (value: ExplainResponse) => void = () => {}
    fetchExplanationMock.mockReturnValue(
      new Promise<ExplainResponse>((resolve) => {
        resolveFlow = resolve
      }),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-view-mode-flow"]').trigger('click')
    expect(wrapper.get('[data-testid="lab-view-mode-flow"]').attributes('aria-selected')).toBe(
      'true',
    )
    expect(wrapper.get('[data-testid="lab-flow-loading"]').text()).toContain('Loading flow')
    expect(fetchExplanationMock).toHaveBeenCalledWith('pipelines/books.ts')

    resolveFlow(
      response('pipelines/books.ts', [
        step({ index: 1, type: 'tool', name: 'chapter-validator', cardinality: '1:1' }),
        step({
          index: 2,
          type: 'tool',
          name: 'chapter-summary',
          cardinality: '1:N',
          retry: { max: 2, backoffMs: 250, strategy: 'exponential' },
          onError: 'skip',
        }),
      ]),
    )
    await flushPromises()
    expect(wrapper.get('[data-testid="lab-flow-pipeline"]').text()).toBe('pipelines/books.ts')
    expect(wrapper.get('[data-testid="lab-flow-step-main-1"]').text()).toContain(
      'tool · chapter-validator',
    )
    expect(wrapper.get('[data-testid="lab-flow-step-cardinality-main-1"]').text()).toBe('1:1')
    expect(wrapper.get('[data-testid="lab-flow-step-main-2"]').text()).toContain('chapter-summary')
    expect(wrapper.get('[data-testid="lab-flow-step-cardinality-main-2"]').text()).toBe('1:N')
    expect(wrapper.get('[data-testid="lab-flow-step-policy-main-2"]').text()).toContain(
      'exponential retry ×2',
    )
    expect(wrapper.get('[data-testid="lab-flow-step-policy-main-2"]').text()).toContain('250')
    expect(wrapper.get('[data-testid="lab-flow-step-policy-main-2"]').text()).toContain(
      'onError: skip',
    )
    wrapper.unmount()
  })

  it('shows no flow and skips the explain call when no pipeline uses the tool', async () => {
    listToolsMock.mockResolvedValue(registry([tool({ usedBy: [] })]))
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-view-mode-flow"]').trigger('click')
    await flushPromises()
    expect(fetchExplanationMock).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="lab-flow-empty"]').text()).toBe('No pipeline uses this tool.')
    wrapper.unmount()
  })

  it('shows the no-match state and an empty list when the search has no hits', async () => {
    listToolsMock.mockResolvedValue(registry([tool()]))
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-tool-search"]').setValue('zzz')
    expect(wrapper.get('[data-testid="lab-no-matches"]').text()).toBe('No matching tools.')
    expect(wrapper.findAll('li[data-testid^="lab-tool-"]')).toHaveLength(0)
    wrapper.unmount()
  })

  it('finds the tool in the second process pipeline and names the runnable', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool({ source: 'pipelines/process.ts', usedBy: ['pipelines/process.ts'] })]),
    )
    fetchExplanationMock.mockResolvedValue(
      explained('pipelines/process.ts', {
        kind: 'process',
        id: 'books',
        mode: 'parallel',
        pipelines: [
          pipe('first', [step({ index: 1, type: 'tool', name: 'other-tool' })]),
          pipe('second', [
            step({ index: 1, type: 'source', name: 'books' }),
            step({ index: 2, type: 'tool', name: 'chapter-validator' }),
          ]),
        ],
      }),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-view-mode-flow"]').trigger('click')
    await flushPromises()

    expect(fetchExplanationMock).toHaveBeenCalledWith('pipelines/process.ts')
    const summary = wrapper.get('[data-testid="lab-flow-summary"]').text()
    expect(summary).toContain('process')
    expect(summary).toContain('books')
    expect(summary).toContain('2 pipelines')
    expect(summary).toContain('3 steps')
    expect(summary).toContain('parallel mode')
    expect(wrapper.find('[data-testid="lab-flow-step-first-1"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="lab-flow-step-second-2"]').text()).toContain(
      'chapter-validator',
    )
    expect(wrapper.get('[data-testid="lab-flow-match-second-2"]').text()).toBe('selected tool')
    wrapper.unmount()
  })

  it('finds a tool inside a nested pipeline and marks it nested', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool({ source: 'pipelines/ladder.ts', usedBy: ['pipelines/ladder.ts'] })]),
    )
    fetchExplanationMock.mockResolvedValue(
      explained('pipelines/ladder.ts', {
        pipelines: [
          pipe('ladder', [
            step({
              index: 1,
              type: 'subflow',
              name: 'stage',
              nested: [
                pipe('stage-pipe', [step({ index: 1, type: 'tool', name: 'chapter-validator' })]),
              ],
            }),
          ]),
        ],
      }),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-view-mode-flow"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="lab-flow-nested-ladder-1-stage-pipe"]').text()).toBe('nested')
    expect(wrapper.get('[data-testid="lab-flow-step-ladder-1-stage-pipe-1"]').text()).toContain(
      'chapter-validator',
    )
    expect(wrapper.get('[data-testid="lab-flow-match-ladder-1-stage-pipe-1"]').text()).toBe(
      'selected tool',
    )
    wrapper.unmount()
  })

  it('defaults to the tool source and refetches when another usedBy file is chosen', async () => {
    listToolsMock.mockResolvedValue(registry([tool()]))
    fetchExplanationMock.mockImplementation(async (declared) =>
      explained(declared, {
        pipelines: [pipe('main', [step({ index: 1, type: 'tool', name: 'chapter-validator' })])],
      }),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-view-mode-flow"]').trigger('click')
    await flushPromises()

    const select = wrapper.get('[data-testid="lab-flow-file-select"]')
    expect((select.element as HTMLSelectElement).value).toBe('pipelines/books.ts')
    expect(fetchExplanationMock).toHaveBeenLastCalledWith('pipelines/books.ts')

    await select.setValue('pipelines/notes.ts')
    await flushPromises()

    expect(fetchExplanationMock).toHaveBeenLastCalledWith('pipelines/notes.ts')
    expect(wrapper.get('[data-testid="lab-flow-pipeline"]').text()).toBe('pipelines/notes.ts')
    wrapper.unmount()
  })

  it('highlights every match and switches between matching pipelines', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool({ source: 'pipelines/multi.ts', usedBy: ['pipelines/multi.ts'] })]),
    )
    fetchExplanationMock.mockResolvedValue(
      explained('pipelines/multi.ts', {
        kind: 'process',
        id: 'multi',
        pipelines: [
          pipe('alpha', [
            step({ index: 1, type: 'tool', name: 'chapter-validator' }),
            step({ index: 2, type: 'tool', name: 'chapter-validator' }),
          ]),
          pipe('beta', [step({ index: 1, type: 'tool', name: 'chapter-validator' })]),
        ],
      }),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-view-mode-flow"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="lab-flow-match-alpha-1"]').text()).toBe('selected tool')
    expect(wrapper.get('[data-testid="lab-flow-match-alpha-2"]').text()).toBe('selected tool')

    const select = wrapper.get('[data-testid="lab-flow-pipeline-select"]')
    expect(select.findAll('option')).toHaveLength(2)

    await select.setValue('beta')
    expect(wrapper.find('[data-testid="lab-flow-match-beta-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="lab-flow-step-alpha-1"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the tool-missing state instead of unrelated steps', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool({ source: 'pipelines/other.ts', usedBy: ['pipelines/other.ts'] })]),
    )
    fetchExplanationMock.mockResolvedValue(
      explained('pipelines/other.ts', {
        pipelines: [pipe('main', [step({ index: 1, type: 'tool', name: 'different-tool' })])],
      }),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-view-mode-flow"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="lab-flow-tool-missing"]').text()).toContain(
      'chapter-validator',
    )
    expect(wrapper.find('[data-testid="lab-flow-list"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="lab-flow-step-main-1"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ignores a stale explanation after the file selector changes', async () => {
    listToolsMock.mockResolvedValue(registry([tool()]))
    const pending = new Map<string, (value: ExplainResponse) => void>()
    fetchExplanationMock.mockImplementation(
      (declared) =>
        new Promise<ExplainResponse>((resolve) => {
          pending.set(declared, resolve)
        }),
    )
    const wrapper = mount(LabView)
    await flushPromises()

    await wrapper.get('[data-testid="lab-view-mode-flow"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="lab-flow-file-select"]').setValue('pipelines/notes.ts')
    await flushPromises()

    pending.get('pipelines/notes.ts')?.(
      explained('pipelines/notes.ts', {
        pipelines: [
          pipe('notes-main', [step({ index: 1, type: 'tool', name: 'chapter-validator' })]),
        ],
      }),
    )
    await flushPromises()
    pending.get('pipelines/books.ts')?.(
      explained('pipelines/books.ts', {
        pipelines: [
          pipe('books-main', [step({ index: 1, type: 'tool', name: 'chapter-validator' })]),
        ],
      }),
    )
    await flushPromises()

    expect(wrapper.get('[data-testid="lab-flow-pipeline"]').text()).toBe('pipelines/notes.ts')
    expect(wrapper.find('[data-testid="lab-flow-step-notes-main-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="lab-flow-step-books-main-1"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
