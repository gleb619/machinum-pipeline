import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type PipelineInfo, listPipelines, startRun } from '../lib/api'
import { BUTTONS, TEXT } from '../lib/contract'
import { noteApiDown, resetOnlineState } from '../lib/online'
import PipelinesView from './PipelinesView.vue'

vi.mock('../lib/api', () => ({
  listPipelines: vi.fn(),
  startRun: vi.fn(),
}))

const listPipelinesMock = vi.mocked(listPipelines)
const startRunMock = vi.mocked(startRun)

const pipelines: PipelineInfo[] = [
  { declared: 'book-translate', path: 'pipelines/book.ts' },
  { declared: 'glossary', path: 'pipelines/glossary.ts' },
]

beforeEach(() => {
  localStorage.clear()
  listPipelinesMock.mockResolvedValue(pipelines)
  startRunMock.mockResolvedValue({ runId: 'run-1' })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('PipelinesView', () => {
  it('shows the §6 loading string until the list arrives', () => {
    listPipelinesMock.mockReturnValue(new Promise<PipelineInfo[]>(() => {}))
    const wrapper = mount(PipelinesView)
    expect(wrapper.find('[data-testid="pipelines-view"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="pipelines-loading"]').text()).toContain(TEXT.loadingPipelines)
    wrapper.unmount()
  })

  it('shows the §6 empty string when nothing is registered', async () => {
    listPipelinesMock.mockResolvedValue([])
    const wrapper = mount(PipelinesView)
    await flushPromises()
    expect(wrapper.get('[data-testid="pipelines-empty"]').text()).toContain(TEXT.noPipelines)
    wrapper.unmount()
  })

  it('renders declared over path with ▶ Run at the row edge', async () => {
    const wrapper = mount(PipelinesView)
    await flushPromises()

    const rows = wrapper.findAll('li')
    expect(rows.map((row) => row.get('code').text())).toEqual(['book-translate', 'glossary'])
    expect(rows[1]?.text()).toContain('pipelines/glossary.ts')
    expect(rows[0]?.get('button').text()).toBe(BUTTONS.run)
    expect(wrapper.get('[data-testid="pipelines-list"]').findAll('li')).toHaveLength(2)
    expect(wrapper.find('[data-testid="pipeline-row-book-translate"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="pipeline-run-glossary"]').text()).toBe(BUTTONS.run)
    wrapper.unmount()
  })

  it('renders dense single-line rows with a compact Run button', async () => {
    const wrapper = mount(PipelinesView)
    await flushPromises()

    const list = wrapper.get('[data-testid="pipelines-list"]')
    expect(list.classes()).toContain('space-y-1')

    const row = wrapper.get('[data-testid="pipeline-row-book-translate"]')
    expect(row.classes()).toEqual(expect.arrayContaining(['h-9', 'px-2.5', 'py-1.5', 'rounded-md']))
    expect(row.classes()).not.toContain('py-3')

    expect(row.get('code').classes()).toEqual(expect.arrayContaining(['text-xs', 'truncate']))
    expect(row.get('span').classes()).toEqual(expect.arrayContaining(['text-[10px]', 'truncate']))

    const button = wrapper.get('[data-testid="pipeline-run-book-translate"]')
    expect(button.classes()).toEqual(expect.arrayContaining(['px-2', 'py-1', 'text-xs']))
    expect(button.classes()).not.toContain('px-4')
    wrapper.unmount()
  })

  it('shows the error with a Retry link that refetches', async () => {
    listPipelinesMock.mockRejectedValueOnce(new Error('HTTP 500'))
    const wrapper = mount(PipelinesView)
    await flushPromises()
    expect(wrapper.get('[data-testid="pipelines-error"]').text()).toContain('HTTP 500')

    await wrapper.get('[data-testid="pipelines-retry"]').trigger('click')
    await flushPromises()
    expect(listPipelinesMock).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('li')).toHaveLength(2)
    wrapper.unmount()
  })

  it('starts a run and emits the §6 toast strings', async () => {
    const wrapper = mount(PipelinesView)
    await flushPromises()

    await wrapper.findAll('li')[1]?.get('button').trigger('click')
    await flushPromises()
    expect(startRunMock).toHaveBeenCalledWith('glossary')
    expect(wrapper.emitted('toast')?.[0]).toEqual(['Run started: run-1'])

    startRunMock.mockRejectedValueOnce(new Error('boom'))
    await wrapper.get('li').get('button').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('toast')?.[1]).toEqual(['Error: boom'])
    wrapper.unmount()
  })

  it('emits open-pipeline from the row without the button re-clicking it', async () => {
    const wrapper = mount(PipelinesView)
    await flushPromises()

    await wrapper.get('li').trigger('click')
    expect(wrapper.emitted('open-pipeline')?.[0]).toEqual(['book-translate'])

    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('open-pipeline')).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('PipelinesView row cap', () => {
  it('caps the rendered rows and reveals the rest with Show more', async () => {
    listPipelinesMock.mockResolvedValue(
      Array.from({ length: 120 }, (_, index) => ({
        declared: `pipe-${index}`,
        path: `pipelines/pipe-${index}.ts`,
      })),
    )
    const wrapper = mount(PipelinesView)
    await flushPromises()

    const rowCount = () => wrapper.findAll('[data-testid="pipelines-list"] li').length
    expect(rowCount()).toBe(50)
    const more = wrapper.get('[data-testid="pipelines-show-more"]')
    expect(more.text()).toContain('Show 50 more')
    expect(more.text()).toContain('70 hidden')

    await more.trigger('click')
    expect(rowCount()).toBe(100)
    expect(wrapper.get('[data-testid="pipelines-show-more"]').text()).toContain('Show 20 more')

    await wrapper.get('[data-testid="pipelines-show-more"]').trigger('click')
    expect(rowCount()).toBe(120)
    expect(wrapper.find('[data-testid="pipelines-show-more"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('PipelinesView test ids', () => {
  it('sanitizes slashes and dots in pipeline row ids', async () => {
    listPipelinesMock.mockResolvedValue([
      { declared: 'pipelines/normalization.ts', path: 'pipelines/normalization.ts' },
    ])
    const wrapper = mount(PipelinesView)
    await flushPromises()

    expect(wrapper.find('[data-testid="pipeline-row-pipelines-normalization-ts"]').exists()).toBe(
      true,
    )
    expect(wrapper.find('[data-testid="pipeline-run-pipelines-normalization-ts"]').exists()).toBe(
      true,
    )
    wrapper.unmount()
  })
})

describe('PipelinesView offline (T401)', () => {
  beforeEach(() => {
    localStorage.clear()
    resetOnlineState()
  })

  afterEach(() => {
    resetOnlineState()
    localStorage.clear()
  })

  it('falls back to the cached list with a stale note instead of an error', async () => {
    localStorage.setItem(
      'mt-list-cache:pipelines',
      JSON.stringify({
        at: '2026-11-30T08:00:00.000Z',
        data: [{ declared: 'cached-pipe', path: 'pipelines/cached.ts' }],
      }),
    )
    listPipelinesMock.mockRejectedValue(new Error('HTTP 500'))
    const wrapper = mount(PipelinesView)
    await flushPromises()

    expect(wrapper.find('[data-testid="pipelines-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="pipelines-list"]').text()).toContain('cached-pipe')
    expect(wrapper.get('[data-testid="pipelines-stale"]').text()).toContain('cached data')
    wrapper.unmount()
  })

  it('disables Run while offline and never posts', async () => {
    noteApiDown()
    const wrapper = mount(PipelinesView)
    await flushPromises()

    const button = wrapper.get('[data-testid="pipeline-run-glossary"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('title')).toContain('Offline')

    await button.trigger('click')
    expect(startRunMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
