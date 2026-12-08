import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AnnotationRegistry, type AnnotationRegistryRow, listAnnotations } from '../lib/api'
import { TEXT } from '../lib/contract'
import AnnotationRegistryView from './AnnotationRegistryView.vue'

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return { ...actual, listAnnotations: vi.fn() }
})

const listAnnotationsMock = vi.mocked(listAnnotations)

function row(overrides: Partial<AnnotationRegistryRow> = {}): AnnotationRegistryRow {
  return {
    id: 'tool:TL001:run-tool',
    kind: 'tool',
    annotationId: 'TL001',
    categories: ['validator'],
    name: 'run-tool',
    description: 'Runs a tool with the given input.',
    refs: ['docs/steering/tools.md'],
    target: 'run-tool',
    ...overrides,
  }
}

const ROWS: AnnotationRegistryRow[] = [
  row(),
  row({
    id: 'waypoint:WT001:createJsonlSource',
    kind: 'waypoint',
    annotationId: 'WT001',
    categories: ['storage'],
    name: 'jsonl',
    description: 'JSONL file source.',
    refs: ['docs/steering/waypoint.md'],
    target: 'createJsonlSource',
  }),
  row({
    id: 'useCase:UC006:ResumeFlow',
    kind: 'useCase',
    annotationId: 'UC006',
    categories: [],
    name: 'Resume a run',
    description: null,
    refs: [],
    target: 'ResumeFlow',
  }),
  row({
    id: 'category:validator:chapter-validator',
    kind: 'category',
    annotationId: '',
    categories: ['validator'],
    name: 'chapter-validator',
    description: null,
    refs: [],
    target: 'chapter-validator',
  }),
  row({
    id: 'filter:FT001:longEnough',
    kind: 'filter',
    annotationId: 'FT001',
    categories: ['text'],
    name: 'long-enough',
    description: 'Keeps strings long enough.',
    refs: [],
    target: 'longEnough',
  }),
]

function registry(overrides: Partial<AnnotationRegistry> = {}): AnnotationRegistry {
  return {
    schemaVersion: 1,
    available: true,
    generatedAt: '2026-12-07T14:15:53.025Z',
    rows: ROWS,
    warnings: [],
    ...overrides,
  }
}

function mountView() {
  const wrapper = mount(AnnotationRegistryView)
  return wrapper
}

beforeEach(() => {
  listAnnotationsMock.mockResolvedValue(registry())
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('AnnotationRegistryView', () => {
  it('shows the loading string, then the generated timestamp and counts', async () => {
    listAnnotationsMock.mockReturnValue(new Promise<AnnotationRegistry>(() => {}))
    const wrapper = mountView()
    expect(wrapper.get('[data-testid="annotation-loading"]').text()).toContain(
      TEXT.loadingAnnotations,
    )
    wrapper.unmount()

    listAnnotationsMock.mockResolvedValue(registry())
    const loaded = mountView()
    await flushPromises()
    expect(loaded.get('[data-testid="annotation-count"]').text()).toBe('5 annotations')
    expect(loaded.get('[data-testid="annotation-generated"]').text()).toContain(
      '2026-12-07T14:15:53.025Z',
    )
    loaded.unmount()
  })

  it('groups rows by every annotation kind with counts on the chips', async () => {
    const wrapper = mountView()
    await flushPromises()

    const chips = wrapper.findAll('[aria-label="Annotation kinds"] button')
    expect(chips.map((chip) => chip.text())).toEqual([
      'Tools 1',
      'Waypoints 1',
      'Use cases 1',
      'Categories 1',
      'Filters 1',
    ])
    for (const slug of ['tool', 'waypoint', 'useCase', 'category', 'filter']) {
      expect(wrapper.find(`[data-testid="annotation-group-${slug}"]`).exists()).toBe(true)
    }
    expect(wrapper.get('[data-testid="annotation-group-useCase"]').text()).toContain('Resume a run')
    wrapper.unmount()
  })

  it('searches over id, name, category and reference', async () => {
    const wrapper = mountView()
    await flushPromises()
    const search = wrapper.get('[data-testid="annotation-search"]')

    await search.setValue('UC006')
    expect(wrapper.find('[data-testid="annotation-group-useCase"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="annotation-group-tool"]').exists()).toBe(false)

    await search.setValue('validator')
    expect(wrapper.find('[data-testid="annotation-group-tool"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="annotation-group-category"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="annotation-group-waypoint"]').exists()).toBe(false)

    await search.setValue('waypoint.md')
    expect(wrapper.find('[data-testid="annotation-group-waypoint"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="annotation-group-tool"]').exists()).toBe(false)

    await search.setValue('long-enough')
    expect(wrapper.get('[data-testid="annotation-group-filter"]').text()).toContain('long-enough')
    wrapper.unmount()
  })

  it('narrows to one kind through a chip and clears back to every group', async () => {
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="annotation-kind-useCase"]').trigger('click')
    expect(wrapper.get('[data-testid="annotation-kind-useCase"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.find('[data-testid="annotation-group-useCase"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="annotation-group-tool"]').exists()).toBe(false)

    await wrapper.get('[data-testid="annotation-kind-useCase"]').trigger('click')
    expect(wrapper.get('[data-testid="annotation-kind-useCase"]').attributes('aria-pressed')).toBe(
      'false',
    )
    expect(wrapper.find('[data-testid="annotation-group-tool"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows the clear button and a no-match state', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('[data-testid="annotation-clear"]').exists()).toBe(false)

    await wrapper.get('[data-testid="annotation-search"]').setValue('nothing-matches')
    expect(wrapper.get('[data-testid="annotation-no-matches"]').text()).toContain('No annotations')
    expect(wrapper.get('[data-testid="annotation-count"]').text()).toBe('0 of 5 annotations')

    await wrapper.get('[data-testid="annotation-clear"]').trigger('click')
    expect(wrapper.find('[data-testid="annotation-clear"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="annotation-group-tool"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders the empty manifest state', async () => {
    listAnnotationsMock.mockResolvedValue(registry({ rows: [] }))
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.get('[data-testid="annotation-empty"]').text()).toContain(
      'pnpm annotations:manifest',
    )
    wrapper.unmount()
  })

  it('renders the unavailable manifest warnings', async () => {
    listAnnotationsMock.mockResolvedValue(
      registry({ available: false, generatedAt: null, rows: [], warnings: ['manifest missing'] }),
    )
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.get('[data-testid="annotation-unavailable"]').text()).toContain(
      'manifest is not available',
    )
    expect(wrapper.get('[data-testid="annotation-warnings"]').text()).toContain('manifest missing')
    wrapper.unmount()
  })

  it('shows the error with a retry that refetches', async () => {
    listAnnotationsMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.get('[data-testid="annotation-error"]').text()).toContain('HTTP 503')

    await wrapper.get('[data-testid="annotation-retry"]').trigger('click')
    await flushPromises()
    expect(listAnnotationsMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="annotation-group-tool"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
