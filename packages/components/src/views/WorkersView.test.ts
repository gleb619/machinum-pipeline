import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type WorkerInfo, listWorkers } from '../lib/api'
import { TEXT } from '../lib/contract'
import WorkersView from './WorkersView.vue'

vi.mock('../lib/api', () => ({ listWorkers: vi.fn() }))

const listWorkersMock = vi.mocked(listWorkers)

function worker(overrides: Partial<WorkerInfo> = {}): WorkerInfo {
  return {
    id: 'w-1',
    name: 'borispc3',
    tags: ['gpu', 'ollama'],
    status: 'online',
    registeredAt: '2026-11-24T09:00:00Z',
    lastSeen: '2026-11-24T10:00:00Z',
    runs: ['r-1', 'r-2'],
    ...overrides,
  }
}

beforeEach(() => {
  listWorkersMock.mockResolvedValue([])
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('WorkersView', () => {
  it('shows the §6 loading string', () => {
    listWorkersMock.mockReturnValue(new Promise<WorkerInfo[]>(() => {}))
    const wrapper = mount(WorkersView)
    expect(wrapper.find('[data-testid="workers-view"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="workers-loading"]').text()).toContain(TEXT.loadingWorkers)
    wrapper.unmount()
  })

  it('shows the §6 empty string when no worker registered', async () => {
    const wrapper = mount(WorkersView)
    await flushPromises()
    expect(wrapper.get('[data-testid="workers-empty"]').text()).toContain(TEXT.noWorkers)
    wrapper.unmount()
  })

  it('renders name, tags, status badge, lastSeen and mirrored run count', async () => {
    listWorkersMock.mockResolvedValue([
      worker({ runs: ['r-1', 'r-2', 'r-3'] }),
      worker({ id: 'w-2', name: 'laptop', status: 'lost', tags: ['arm'], runs: [] }),
    ])
    const wrapper = mount(WorkersView)
    await flushPromises()

    const rows = wrapper.findAll('li')
    expect(rows.map((row) => row.get('code').text())).toEqual(['borispc3', 'laptop'])
    expect(rows[0]?.text()).toContain('gpu, ollama')
    expect(rows[0]?.text()).toContain('ONLINE')
    expect(rows[0]?.text()).toContain('3 runs')
    expect(rows[1]?.text()).toContain('LOST')
    expect(rows[1]?.text()).toContain('arm')
    expect(rows[1]?.text()).toContain('0 runs')
    expect(rows[1]?.text()).not.toContain('undefined')
    expect(wrapper.get('[data-testid="workers-list"]').findAll('li')).toHaveLength(2)
    expect(wrapper.get('[data-testid="worker-row-w-1"]').text()).toContain('borispc3')
    wrapper.unmount()
  })

  it('colour-codes online green and lost red (layout.md §5)', async () => {
    listWorkersMock.mockResolvedValue([worker(), worker({ id: 'w-2', status: 'lost' })])
    const wrapper = mount(WorkersView)
    await flushPromises()

    const badges = wrapper.findAll('li span.text-xs.uppercase')
    expect(badges[0]?.classes()).toContain('text-green-400')
    expect(badges[1]?.classes()).toContain('text-red-400')
    wrapper.unmount()
  })

  it('shows the error with a Retry link that refetches', async () => {
    listWorkersMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(WorkersView)
    await flushPromises()
    expect(wrapper.get('[data-testid="workers-error"]').text()).toContain('HTTP 503')

    listWorkersMock.mockResolvedValue([worker()])
    await wrapper.get('[data-testid="workers-retry"]').trigger('click')
    await flushPromises()
    expect(listWorkersMock).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('li')).toHaveLength(1)
    wrapper.unmount()
  })
})
