import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type FilterRegistry, type FilterRegistryEntry, listFilters } from '../lib/api'
import { TEXT } from '../lib/contract'
import FiltersView from './FiltersView.vue'

vi.mock('../lib/api', () => ({ listFilters: vi.fn() }))

const listFiltersMock = vi.mocked(listFilters)

/** A code row with the parameter shape of `filter://long-enough/<n>`. */
function filter(overrides: Partial<FilterRegistryEntry> = {}): FilterRegistryEntry {
  return {
    name: 'long-enough',
    uri: 'filter://long-enough',
    usage: 'filter://long-enough/<n>',
    kind: 'code',
    binding: null,
    target: null,
    description: 'Keeps strings at least <n> characters long',
    appliesTo: 'string',
    stateful: false,
    params: [
      {
        name: 'n',
        in: 'path',
        type: 'number',
        required: true,
        default: null,
        min: 0,
        max: 100,
      },
    ],
    examples: ['filter://long-enough/20', 'filter://long-enough/1'],
    usedBy: ['pipelines/books.ts', 'pipelines/quiet.ts'],
    ...overrides,
  }
}

function registry(filters: FilterRegistryEntry[], warnings: string[] = []): FilterRegistry {
  return { schemaVersion: 1, filters, warnings }
}

beforeEach(() => {
  listFiltersMock.mockResolvedValue(registry([]))
})

afterEach(() => {
  vi.clearAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('FiltersView', () => {
  it('shows the §6 loading string', () => {
    listFiltersMock.mockReturnValue(new Promise<FilterRegistry>(() => {}))
    const wrapper = mount(FiltersView)
    expect(wrapper.get('[data-testid="filters-loading"]').text()).toContain(TEXT.loadingFilters)
    wrapper.unmount()
  })

  it('shows the §6 empty string when nothing is registered', async () => {
    const wrapper = mount(FiltersView)
    await flushPromises()
    expect(wrapper.get('[data-testid="filters-empty"]').text()).toContain(TEXT.noFilters)
    wrapper.unmount()
  })

  it('shows the error with a Retry link that refetches', async () => {
    listFiltersMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(FiltersView)
    await flushPromises()
    expect(wrapper.get('[data-testid="filters-error"]').text()).toContain('HTTP 503')

    listFiltersMock.mockResolvedValue(registry([filter()]))
    await wrapper.get('[data-testid="filters-retry"]').trigger('click')
    await flushPromises()
    expect(listFiltersMock).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('lists catalogue rows and opens the first filter in the detail pane', async () => {
    listFiltersMock.mockResolvedValue(
      registry([
        filter(),
        filter({
          name: 'no-noise',
          uri: 'filter://no-noise',
          usage: 'filter://no-noise',
          kind: 'alias',
          target: 'filter://loud?min=12',
          description: 'Readable name for the anti-spam pass',
          params: [],
          examples: ['filter://no-noise'],
          usedBy: ['pipelines/books.ts'],
        }),
      ]),
    )
    const wrapper = mount(FiltersView)
    await flushPromises()

    expect(wrapper.get('[data-testid="filters-count"]').text()).toBe('2 filters')
    const row = wrapper.get('[data-testid="filter-row-long-enough"]')
    expect(row.text()).toContain('long-enough')
    expect(row.text()).toContain('Keeps strings at least <n> characters long')
    expect(row.text()).toContain('filter://long-enough/<n>')
    expect(row.get('[data-testid="filter-origin-long-enough"]').text()).toBe('code')
    expect(wrapper.get('[data-testid="filter-row-no-noise"]').text()).toContain('alias')

    // The first catalogue row is selected so the pane is never blank on load.
    const detail = wrapper.get('[data-testid="filter-detail-long-enough"]')
    expect(detail.get('[data-testid="filter-detail-name"]').text()).toBe('long-enough')
    expect(detail.get('[data-testid="filter-detail-kind"]').text()).toBe('code')
    expect(detail.get('[data-testid="filter-detail-usage"]').text()).toBe(
      'filter://long-enough/<n>',
    )
    expect(detail.get('[data-testid="filter-detail-applies-to"]').text()).toBe('string')
    expect(detail.find('[data-testid="filter-detail-stateful"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders the parameter table with its required, default and range columns', async () => {
    listFiltersMock.mockResolvedValue(registry([filter()]))
    const wrapper = mount(FiltersView)
    await flushPromises()

    const table = wrapper.get('[data-testid="filter-params"]')
    expect(table.text()).toContain('Name')
    expect(table.text()).toContain('Type')
    const param = wrapper.get('[data-testid="filter-param-n"]')
    expect(param.text()).toContain('n')
    expect(param.text()).toContain('path')
    expect(param.text()).toContain('number')
    expect(param.get('[data-testid="filter-param-required"]').text()).toBe('*')
    expect(param.get('[data-testid="filter-param-default"]').text()).toBe('—')
    expect(param.text()).toContain('0…100')
    expect(wrapper.get('[data-testid="filter-required-params"]').text()).toContain('Required: n')
    wrapper.unmount()
  })

  it('marks a prepare filter stateful and names an alias target', async () => {
    listFiltersMock.mockResolvedValue(
      registry([
        filter({
          name: 'loud',
          uri: 'filter://loud',
          usage: 'filter://loud?min=<number>',
          stateful: true,
          params: [
            {
              name: 'min',
              in: 'query',
              type: 'number',
              required: false,
              default: '8',
              min: 1,
              max: null,
            },
          ],
        }),
        filter({
          name: 'no-noise',
          uri: 'filter://no-noise',
          usage: 'filter://no-noise',
          kind: 'alias',
          target: 'filter://loud?min=12',
          params: [],
          examples: ['filter://no-noise'],
        }),
      ]),
    )
    const wrapper = mount(FiltersView)
    await flushPromises()

    expect(wrapper.get('[data-testid="filter-detail-stateful"]').text()).toBe('stateful')
    const param = wrapper.get('[data-testid="filter-param-min"]')
    expect(param.text()).toContain('query')
    expect(param.get('[data-testid="filter-param-default"]').text()).toBe('8')
    expect(param.text()).toContain('1…∞')
    expect(wrapper.find('[data-testid="filter-required-params"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="filter-row-no-noise"]').text()).toContain('alias')
    wrapper.unmount()
  })

  it('selects a clicked row and shows the no-parameters state', async () => {
    listFiltersMock.mockResolvedValue(
      registry([
        filter(),
        filter({
          name: 'no-noise',
          uri: 'filter://no-noise',
          usage: 'filter://no-noise',
          kind: 'alias',
          target: 'filter://loud?min=12',
          params: [],
          examples: ['filter://no-noise'],
          usedBy: [],
        }),
      ]),
    )
    const wrapper = mount(FiltersView)
    await flushPromises()
    expect(wrapper.find('[data-testid="filter-detail-no-noise"]').exists()).toBe(false)

    await wrapper.get('[data-testid="filter-row-no-noise"]').trigger('click')
    const detail = wrapper.get('[data-testid="filter-detail-no-noise"]')
    expect(detail.get('[data-testid="filter-no-params"]').text()).toContain(
      'plain `filter://no-noise`',
    )
    expect(detail.get('[data-testid="filter-detail-target"]').text()).toBe('filter://loud?min=12')
    expect(detail.text()).toContain('Unused in this project.')
    wrapper.unmount()
  })

  it('copies an example URI and reports it through the toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    listFiltersMock.mockResolvedValue(registry([filter()]))
    const wrapper = mount(FiltersView)
    await flushPromises()

    expect(wrapper.get('[data-testid="filter-example-0"]').text()).toBe('filter://long-enough/20')
    await wrapper.get('[data-testid="filter-copy-example-0"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('filter://long-enough/20')
    expect(wrapper.emitted('toast')).toEqual([['Copied to clipboard']])
    wrapper.unmount()
  })

  it('reports a clipboard rejection instead of failing silently', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    listFiltersMock.mockResolvedValue(registry([filter()]))
    const wrapper = mount(FiltersView)
    await flushPromises()

    await wrapper.get('[data-testid="filter-copy-example-1"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('filter://long-enough/1')
    expect(wrapper.emitted('toast')).toEqual([['Clipboard unavailable']])
    wrapper.unmount()
  })

  it('filters by name, description, parameter or pipeline through the search field', async () => {
    listFiltersMock.mockResolvedValue(
      registry([
        filter(),
        filter({
          name: 'gt',
          usage: 'filter://gt/<n>',
          description: 'Keeps items above a bound',
          params: [
            {
              name: 'n',
              in: 'path',
              type: 'number',
              required: true,
              default: null,
              min: null,
              max: null,
            },
          ],
          examples: ['filter://gt/1'],
          usedBy: ['pipelines/notes.ts'],
        }),
      ]),
    )
    const wrapper = mount(FiltersView)
    await flushPromises()

    await wrapper.get('[data-testid="filters-search"]').setValue('gt')
    expect(wrapper.get('[data-testid="filters-count"]').text()).toBe('1 of 2 filters')
    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(1)

    // The detail pane keeps the selected filter even when the filter hides its row.
    expect(wrapper.find('[data-testid="filter-detail-long-enough"]').exists()).toBe(true)

    await wrapper.get('[data-testid="filters-search"]').setValue('notes')
    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(1)

    await wrapper.get('[data-testid="filters-search"]').setValue('characters')
    expect(wrapper.find('[data-testid="filter-row-long-enough"]').exists()).toBe(true)

    await wrapper.get('[data-testid="filters-search"]').setValue('nothing-matches')
    expect(wrapper.find('[data-testid="filters-no-matches"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(0)

    await wrapper.get('[data-testid="filters-clear"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(2)
    wrapper.unmount()
  })

  it('narrows the list with an origin chip and toggles it off', async () => {
    listFiltersMock.mockResolvedValue(
      registry([
        filter(),
        filter({ name: 'no-noise', kind: 'alias', params: [] }),
        filter({ name: 'short', kind: 'project', binding: 'builtin', params: [] }),
      ]),
    )
    const wrapper = mount(FiltersView)
    await flushPromises()

    expect(wrapper.find('[data-testid="filters-kind-code"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="filters-kind-project"]').exists()).toBe(true)

    await wrapper.get('[data-testid="filters-kind-project"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="filter-row-short"]').exists()).toBe(true)

    await wrapper.get('[data-testid="filters-kind-project"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(3)
    wrapper.unmount()
  })

  it('links a filter to a pipeline through open-pipeline', async () => {
    listFiltersMock.mockResolvedValue(registry([filter()]))
    const wrapper = mount(FiltersView)
    await flushPromises()

    await wrapper.get('[data-testid="filter-pipeline-pipelines-quiet-ts"]').trigger('click')
    expect(wrapper.emitted('open-pipeline')).toEqual([['pipelines/quiet.ts']])
    wrapper.unmount()
  })

  it('surfaces the server warnings for declarations that failed to resolve', async () => {
    listFiltersMock.mockResolvedValue(
      registry([filter()], ['pipelines/broken.ts: fixture module deliberately fails to load']),
    )
    const wrapper = mount(FiltersView)
    await flushPromises()
    expect(wrapper.get('[data-testid="filters-warnings"]').text()).toContain('pipelines/broken.ts')
    wrapper.unmount()
  })

  it('pages the list with the show-more footer', async () => {
    const many = Array.from({ length: 60 }, (_, index) =>
      filter({ name: `f${index}`, uri: `filter://f${index}`, usage: `filter://f${index}` }),
    )
    listFiltersMock.mockResolvedValue(registry(many))
    const wrapper = mount(FiltersView)
    await flushPromises()

    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(50)
    expect(wrapper.get('[data-testid="filters-show-more"]').text()).toContain('10 hidden')

    await wrapper.get('[data-testid="filters-show-more"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="filter-row-"]')).toHaveLength(60)
    expect(wrapper.find('[data-testid="filters-show-more"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
