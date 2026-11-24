import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { VIEW_TITLES } from './workspace/routes'

vi.mock('./lib/api', () => ({
  listPipelines: vi.fn().mockResolvedValue([]),
  listRuns: vi.fn().mockResolvedValue([]),
  listWorkers: vi.fn().mockResolvedValue([]),
  fetchRouterPanel: vi.fn().mockResolvedValue({
    dashboard: {
      today: { calls: 0, totalCost: 0 },
      month: { calls: 0, totalCost: 0 },
      budgetRemaining: 0,
      budgetLimit: 0,
      clientBudgetLimit: null,
    },
    pool: {
      mockMode: false,
      totalKeys: 0,
      activeKeys: 0,
      rateLimitedKeys: 0,
      blockedKeys: 0,
      upstreams: [],
    },
    logs: [],
  }),
}))

afterEach(() => {
  vi.clearAllMocks()
})

const screens = ['pipelines', 'runs', 'router', 'workers'] as const

describe('App', () => {
  it('shows the §2 header tabs in fixed order, Pipelines active', async () => {
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.findAll('nav button').map((tab) => tab.text())).toEqual(
      screens.map((screen) => VIEW_TITLES[screen]),
    )
    expect(wrapper.text()).toContain('Mt — Pipeline Admin')
    wrapper.unmount()
  })

  it('switches screens without remounting another view', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const tabs = wrapper.findAll('nav button')
    await tabs[2]?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Router token')

    await tabs[3]?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('No workers registered.')
    wrapper.unmount()
  })
})
