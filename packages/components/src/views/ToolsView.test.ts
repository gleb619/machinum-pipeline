import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ToolRegistry, type ToolRegistryEntry, listTools } from '../lib/api'
import { TEXT } from '../lib/contract'
import ToolsView from './ToolsView.vue'

vi.mock('../lib/api', () => ({ listTools: vi.fn() }))

const listToolsMock = vi.mocked(listTools)

function tool(overrides: Partial<ToolRegistryEntry> = {}): ToolRegistryEntry {
  return {
    name: 'chapter-validator',
    source: 'pipelines/books.ts',
    version: '2.1.0',
    categories: ['validator', 'markdown'],
    description: 'Validates a chapter against the ladder.',
    cacheable: true,
    idempotent: true,
    args: [
      {
        name: 'minScore',
        target: 'variable',
        direction: 'in',
        type: 'number',
        required: true,
        default: '0.7',
        description: 'Pass mark for a chapter',
      },
      {
        name: 'validationReport',
        target: 'variable',
        direction: 'out',
        type: null,
        required: false,
        default: null,
        description: 'Report the tool writes back',
      },
    ],
    usedBy: ['pipelines/books.ts', 'pipelines/notes.ts'],
    ...overrides,
  }
}

function registry(tools: ToolRegistryEntry[], warnings: string[] = []): ToolRegistry {
  return { schemaVersion: 1, tools, warnings }
}

beforeEach(() => {
  listToolsMock.mockResolvedValue(registry([]))
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('ToolsView', () => {
  it('shows the §6 loading string', () => {
    listToolsMock.mockReturnValue(new Promise<ToolRegistry>(() => {}))
    const wrapper = mount(ToolsView)
    expect(wrapper.get('[data-testid="tools-loading"]').text()).toContain(TEXT.loadingTools)
    wrapper.unmount()
  })

  it('shows the §6 empty string when the project declares no tools', async () => {
    const wrapper = mount(ToolsView)
    await flushPromises()
    expect(wrapper.get('[data-testid="tools-empty"]').text()).toContain(TEXT.noTools)
    wrapper.unmount()
  })

  it('shows the error with a Retry link that refetches', async () => {
    listToolsMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(ToolsView)
    await flushPromises()
    expect(wrapper.get('[data-testid="tools-error"]').text()).toContain('HTTP 503')

    listToolsMock.mockResolvedValue(registry([tool()]))
    await wrapper.get('[data-testid="tools-retry"]').trigger('click')
    await flushPromises()
    expect(listToolsMock).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('[data-testid^="tool-row-"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('lists catalogue rows and opens the first tool in the detail pane', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool(), tool({ name: 'upper', source: 'pipelines/books.ts', categories: [] })]),
    )
    const wrapper = mount(ToolsView)
    await flushPromises()

    expect(wrapper.get('[data-testid="tools-count"]').text()).toBe('2 tools')
    const row = wrapper.get('[data-testid="tool-row-chapter-validator"]')
    expect(row.text()).toContain('chapter-validator')
    expect(row.text()).toContain('2.1.0')
    expect(row.text()).toContain('Validates a chapter against the ladder.')
    expect(row.text()).toContain('pipelines/books.ts')
    expect(wrapper.get('[data-testid="tool-row-upper"]').text()).toContain('upper')

    // The first catalogue row is selected so the pane is never blank on load.
    const detail = wrapper.get('[data-testid="tool-detail-chapter-validator"]')
    expect(detail.get('[data-testid="tool-detail-name"]').text()).toBe('chapter-validator')
    expect(detail.get('[data-testid="tool-detail-source"]').text()).toBe('pipelines/books.ts')
    expect(detail.get('[data-testid="tool-detail-flags"]').text()).toContain('cacheable')
    expect(detail.get('[data-testid="tool-detail-category-validator"]').text()).toBe('validator')
    expect(detail.get('[data-testid="tool-arg-minScore"]').text()).toContain(
      'Pass mark for a chapter',
    )
    expect(detail.get('[data-testid="tool-arg-required"]').text()).toBe('required')
    expect(detail.get('[data-testid="tool-required-config"]').text()).toContain('minScore')
    wrapper.unmount()
  })

  it('selects a clicked row', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool(), tool({ name: 'upper', categories: [], args: [], usedBy: ['x.ts'] })]),
    )
    const wrapper = mount(ToolsView)
    await flushPromises()
    expect(wrapper.find('[data-testid="tool-detail-upper"]').exists()).toBe(false)

    await wrapper.get('[data-testid="tool-row-upper"]').trigger('click')
    expect(wrapper.find('[data-testid="tool-detail-upper"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="tool-no-args"]').text()).toContain('No args declared.')
    wrapper.unmount()
  })

  it('filters by name, description or pipeline through the search field', async () => {
    listToolsMock.mockResolvedValue(
      registry([
        tool({ usedBy: ['pipelines/books.ts', 'pipelines/shared.ts'] }),
        tool({
          name: 'upper',
          description: 'Uppercases the item',
          categories: ['text'],
          args: [],
          usedBy: ['pipelines/notes.ts'],
        }),
      ]),
    )
    const wrapper = mount(ToolsView)
    await flushPromises()

    await wrapper.get('[data-testid="tools-search"]').setValue('upper')
    expect(wrapper.get('[data-testid="tools-count"]').text()).toBe('1 of 2 tools')
    expect(wrapper.findAll('[data-testid^="tool-row-"]')).toHaveLength(1)

    // The detail pane keeps the selected tool even when the filter hides its row.
    expect(wrapper.find('[data-testid="tool-detail-chapter-validator"]').exists()).toBe(true)

    // A pipeline path is searchable too, and only the tool that uses it remains.
    await wrapper.get('[data-testid="tools-search"]').setValue('notes')
    expect(wrapper.findAll('[data-testid^="tool-row-"]')).toHaveLength(1)

    // So is a word from the description.
    await wrapper.get('[data-testid="tools-search"]').setValue('ladder')
    expect(wrapper.find('[data-testid="tool-row-chapter-validator"]').exists()).toBe(true)

    await wrapper.get('[data-testid="tools-search"]').setValue('nothing-matches')
    expect(wrapper.find('[data-testid="tools-no-matches"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid^="tool-row-"]')).toHaveLength(0)

    await wrapper.get('[data-testid="tools-clear"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="tool-row-"]')).toHaveLength(2)
    wrapper.unmount()
  })

  it('narrows the list with a category chip and toggles it off', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool(), tool({ name: 'upper', categories: ['text'], args: [] })]),
    )
    const wrapper = mount(ToolsView)
    await flushPromises()

    expect(wrapper.find('[data-testid="tools-category-markdown"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tools-category-text"]').exists()).toBe(true)

    await wrapper.get('[data-testid="tools-category-text"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="tool-row-"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="tool-row-upper"]').exists()).toBe(true)

    await wrapper.get('[data-testid="tools-category-text"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="tool-row-"]')).toHaveLength(2)
    wrapper.unmount()
  })

  it('links a tool to a pipeline through open-pipeline', async () => {
    listToolsMock.mockResolvedValue(registry([tool()]))
    const wrapper = mount(ToolsView)
    await flushPromises()

    await wrapper.get('[data-testid="tool-pipeline-pipelines-notes-ts"]').trigger('click')
    expect(wrapper.emitted('open-pipeline')).toEqual([['pipelines/notes.ts']])
    wrapper.unmount()
  })

  it('surfaces the server warnings for modules that failed to import', async () => {
    listToolsMock.mockResolvedValue(
      registry([tool()], ['pipelines/broken.ts: fixture module deliberately fails to load']),
    )
    const wrapper = mount(ToolsView)
    await flushPromises()
    expect(wrapper.get('[data-testid="tools-warnings"]').text()).toContain('pipelines/broken.ts')
    wrapper.unmount()
  })
})
