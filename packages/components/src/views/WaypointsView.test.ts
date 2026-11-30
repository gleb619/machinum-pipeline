import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type WaypointInfo, listWaypoints } from '../lib/api'
import { TEXT } from '../lib/contract'
import WaypointsView from './WaypointsView.vue'

vi.mock('../lib/api', () => ({ listWaypoints: vi.fn() }))

const listWaypointsMock = vi.mocked(listWaypoints)

function waypoint(overrides: Partial<WaypointInfo> = {}): WaypointInfo {
  return {
    scheme: 'jsonl',
    id: 'WT001',
    category: 'storage',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description: 'JSONL file source and target.',
    example: 'jsonl://./input/*.jsonl',
    docs: ['docs/steering/waypoint/reference.md'],
    samples: ['samples/sample1-tutorial/pipelines/pipe01-beginning.ts'],
    ...overrides,
  }
}

const ROWS = [
  waypoint(),
  waypoint({
    scheme: 'hs',
    id: 'WT003',
    category: 'transport',
    lifestyle: 'long-lived',
    target: false,
    description: 'Long-lived HTTP POST endpoint.',
    example: 'hs://localhost:9877/',
    docs: ['docs/steering/waypoint/reference.md'],
    samples: ['samples/sample1-tutorial/pipelines/pipe02-waypoints.ts'],
  }),
  waypoint({
    scheme: 'void',
    id: 'WT008',
    category: 'sink',
    lifestyle: null,
    source: false,
    description: 'Discards everything.',
    example: 'void://',
    docs: ['docs/steering/waypoint/reference.md'],
    samples: [],
  }),
]

beforeEach(() => {
  listWaypointsMock.mockResolvedValue(ROWS)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('WaypointsView', () => {
  it('shows the §6 loading string until the registry arrives', () => {
    listWaypointsMock.mockReturnValue(new Promise<WaypointInfo[]>(() => {}))
    const wrapper = mount(WaypointsView)
    expect(wrapper.find('[data-testid="waypoints-view"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="waypoints-loading"]').text()).toContain(TEXT.loadingWaypoints)
    wrapper.unmount()
  })

  it('shows the §6 empty string when no scheme is registered', async () => {
    listWaypointsMock.mockResolvedValue([])
    const wrapper = mount(WaypointsView)
    await flushPromises()
    expect(wrapper.get('[data-testid="waypoints-empty"]').text()).toContain(TEXT.noWaypoints)
    wrapper.unmount()
  })

  it('renders every scheme once with capability and lifestyle', async () => {
    const wrapper = mount(WaypointsView)
    await flushPromises()

    const rows = wrapper.findAll('[data-testid^="waypoint-row-"]')
    expect(rows).toHaveLength(3)
    expect(rows.map((row) => row.get('code').text())).toEqual(['jsonl://', 'hs://', 'void://'])
    expect(wrapper.get('[data-testid="waypoint-row-jsonl"]').text()).toContain('S')
    expect(wrapper.get('[data-testid="waypoint-row-jsonl"]').text()).toContain('T')
    expect(wrapper.get('[data-testid="waypoint-row-hs"]').text()).toContain('long-lived')
    expect(wrapper.get('[data-testid="waypoint-row-void"]').text()).toContain('target only')
    expect(wrapper.get('[data-testid="waypoints-count"]').text()).toBe('3 schemes')
    wrapper.unmount()
  })

  it('shows the first scheme in the detail pane and switches on selection', async () => {
    const wrapper = mount(WaypointsView)
    await flushPromises()

    const detail = wrapper.get('[data-testid="waypoint-detail"]')
    expect(wrapper.get('[data-testid="waypoint-detail-scheme"]').text()).toBe('jsonl://')
    expect(detail.get('[data-testid="waypoint-example"]').text()).toBe('jsonl://./input/*.jsonl')
    expect(detail.get('[data-testid="waypoint-detail-capability"]').text()).toBe('Source + target')

    await wrapper.get('[data-testid="waypoint-row-void"]').trigger('click')
    expect(wrapper.get('[data-testid="waypoint-detail-scheme"]').text()).toBe('void://')
    expect(wrapper.get('[data-testid="waypoint-detail-capability"]').text()).toBe('Target')
    expect(wrapper.get('[data-testid="waypoint-example"]').text()).toBe('void://')
    wrapper.unmount()
  })

  it('narrows the list by query and capability, and empties cleanly', async () => {
    const wrapper = mount(WaypointsView)
    await flushPromises()

    await wrapper.get('[data-testid="waypoints-search"]').setValue('transport')
    expect(wrapper.findAll('[data-testid^="waypoint-row-"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="waypoints-count"]').text()).toBe('1 of 3 schemes')

    await wrapper.get('[data-testid="waypoints-search"]').setValue('')
    await wrapper.get('[data-testid="waypoint-filter-target"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="waypoint-row-"]')).toHaveLength(2)

    await wrapper.get('[data-testid="waypoints-search"]').setValue('no-such-scheme')
    expect(wrapper.find('[data-testid="waypoints-list"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="waypoints-empty-filter"]').text()).toContain(
      'No schemes match',
    )
    expect(wrapper.find('[data-testid="waypoint-detail"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
