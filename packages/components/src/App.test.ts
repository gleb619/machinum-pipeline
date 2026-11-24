import { flushPromises, mount } from '@vue/test-utils'
import { Pane } from 'splitpanes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { listPipelines } from './lib/api'

vi.mock('./lib/api', () => ({
  listPipelines: vi
    .fn()
    .mockResolvedValue([{ path: 'samples/demo.ts', declared: 'samples/demo.ts' }]),
  listRuns: vi.fn().mockResolvedValue([{ id: 'abcdef12-3456', state: 'running' }]),
  listWorkers: vi.fn().mockResolvedValue([]),
  startRun: vi.fn().mockResolvedValue({ runId: 'run-1' }),
  pauseRun: vi.fn().mockResolvedValue(undefined),
  resumeRun: vi.fn().mockResolvedValue(undefined),
  fetchRouterCost: vi.fn().mockResolvedValue(null),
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

function tabTitles(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper
    .findAll('[aria-label="Workspace tabs"] [role="tab"]')
    .map((tab) => tab.text().replace('×', '').replace(/\s+/g, ' ').trim())
}

function activeTitle(wrapper: ReturnType<typeof mount>): string {
  const active = wrapper.find('[aria-label="Workspace tabs"] [role="tab"][aria-selected="true"]')
  return active.text().replace('×', '').replace(/\s+/g, ' ').trim()
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.clearAllMocks()
  window.history.replaceState(null, '', '/')
})

describe('App shell', () => {
  it('renders the rail, the tab strip, the splitter and the status bar', async () => {
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[role="tablist"][aria-orientation="vertical"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Workspace tabs"]').exists()).toBe(true)
    expect(wrapper.find('.splitpanes').exists()).toBe(true)
    expect(wrapper.find('footer').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps one tab when the Pipelines rail icon is clicked three times', async () => {
    const wrapper = mount(App)
    await flushPromises()
    const callsAfterMount = vi.mocked(listPipelines).mock.calls.length

    const rail = wrapper.find('button[aria-label="Pipelines"]')
    await rail.trigger('click')
    await rail.trigger('click')
    await rail.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[aria-label="Workspace tabs"] [role="tab"]')).toHaveLength(1)
    expect(vi.mocked(listPipelines).mock.calls).toHaveLength(callsAfterMount)
    wrapper.unmount()
  })

  it('appends a second tab and keeps the order', async () => {
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    await flushPromises()

    // View tabs carry the generic view glyph; only doc tabs are typed by their target.
    expect(tabTitles(wrapper)).toEqual(['▤Pipelines', '▤Runs'])
    expect(activeTitle(wrapper)).toBe('▤Runs')
    wrapper.unmount()
  })

  it('disables the toolbar buttons instead of hiding them without an active pipeline', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const buttons = wrapper.findAll('header button')
    expect(buttons).toHaveLength(6)
    for (const button of buttons) {
      expect(button.attributes('disabled')).toBeDefined()
    }
    wrapper.unmount()
  })

  it('carries the rail aria attributes', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const rail = wrapper.get('[role="tablist"][aria-orientation="vertical"]')
    expect(rail.attributes('aria-label')).toBe('Screens')
    expect(rail.find('button[aria-label="Pipelines"]').exists()).toBe(true)
    expect(rail.find('button[aria-label="Settings"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows the empty status text without a run', async () => {
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('footer').text()).toContain('No run selected.')
    wrapper.unmount()
  })

  it('activates the right neighbour when a tab is closed', async () => {
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    await wrapper.find('button[aria-label="Router"]').trigger('click')
    await flushPromises()
    expect(tabTitles(wrapper)).toEqual(['▤Pipelines', '▤Runs', '▤Router'])

    const runsTab = wrapper
      .findAll('[aria-label="Workspace tabs"] [role="tab"]')
      .find((tab) => tab.text().includes('Runs'))
    await runsTab?.trigger('click')
    expect(activeTitle(wrapper)).toBe('▤Runs')

    await wrapper.find('button[aria-label="Close Runs"]').trigger('click')
    await flushPromises()

    expect(tabTitles(wrapper)).toEqual(['▤Pipelines', '▤Router'])
    expect(activeTitle(wrapper)).toBe('▤Router')
    wrapper.unmount()
  })

  it('restores the sidebar and splitter sizes from localStorage', async () => {
    window.localStorage.setItem('mt-sidebar', JSON.stringify({ collapsed: true, panel: 'runs' }))
    window.localStorage.setItem('mt-split', '60')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('aside').classes()).toContain('w-12')
    // The shell hands the stored share to the editor pane; splitpanes normalises the geometry.
    expect(wrapper.findAllComponents(Pane)[0]?.props('size')).toBe(60)
    wrapper.unmount()

    window.localStorage.setItem('mt-split', '90')
    const clamped = mount(App)
    await flushPromises()
    expect(clamped.findAllComponents(Pane)[0]?.props('size')).toBe(75)
    clamped.unmount()
  })

  it('opens the Runs tab from a cold #/runs load', async () => {
    window.history.replaceState(null, '', '/#/runs')
    const wrapper = mount(App)
    await flushPromises()

    expect(activeTitle(wrapper)).toBe('▤Runs')
    expect(window.location.hash).toBe('#/runs')
    wrapper.unmount()
  })

  it('opens a pipeline tab from a cold #/p/<declared> load', async () => {
    window.history.replaceState(null, '', '/#/p/samples%2Fdemo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(tabTitles(wrapper)).toContain('≡demo.ts')
    expect(activeTitle(wrapper)).toBe('≡demo.ts')
    wrapper.unmount()
  })
})
