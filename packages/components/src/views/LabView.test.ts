import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ToolRegistry,
  type ToolRegistryArg,
  type ToolRegistryEntry,
  listTools,
} from '../lib/api'
import { TEXT } from '../lib/contract'
import { type ExplainResponse, type ExplainedStep, fetchExplanation } from '../lib/explain-api'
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
    expect(wrapper.get('[data-testid="lab-flow-step-1"]').text()).toContain(
      'tool · chapter-validator',
    )
    expect(wrapper.get('[data-testid="lab-flow-step-cardinality-1"]').text()).toBe('1:1')
    expect(wrapper.get('[data-testid="lab-flow-step-2"]').text()).toContain('chapter-summary')
    expect(wrapper.get('[data-testid="lab-flow-step-cardinality-2"]').text()).toBe('1:N')
    expect(wrapper.get('[data-testid="lab-flow-step-policy-2"]').text()).toContain(
      'exponential retry ×2',
    )
    expect(wrapper.get('[data-testid="lab-flow-step-policy-2"]').text()).toContain('250')
    expect(wrapper.get('[data-testid="lab-flow-step-policy-2"]').text()).toContain('onError: skip')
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
})
