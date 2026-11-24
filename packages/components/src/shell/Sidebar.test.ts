import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Sidebar from './Sidebar.vue'

const PIPELINES = [
  { path: 'samples/demo.ts', declared: 'samples/demo.ts' },
  { path: 'samples/other.ts', declared: 'samples/other.ts' },
]

const RUNS = [{ id: 'abcdef12-3456', state: 'running' }]

/** Attached wrappers must be unmounted or their window keydown listeners outlive the test. */
const mounted: { unmount(): void }[] = []

function mountSidebar(
  overrides: Partial<{
    collapsed: boolean
    panel: 'pipelines' | 'runs' | 'router' | 'workers' | 'settings' | null
    activeView: 'pipelines' | 'runs' | 'router' | 'workers' | 'settings' | null
  }> = {},
) {
  const wrapper = mount(Sidebar, {
    // Ctrl+B is a window-level shortcut (§10.3); a detached wrapper can never bubble a keydown
    // to it, so the sidebar has to live in the document.
    attachTo: document.body,
    props: {
      collapsed: overrides.collapsed ?? false,
      panel: overrides.panel ?? 'pipelines',
      activeView: overrides.activeView ?? 'pipelines',
      pipelines: PIPELINES,
      runs: RUNS,
    },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.unstubAllGlobals()
})

describe('Sidebar', () => {
  it('exposes the rail as a vertical tablist with a screen label', () => {
    const wrapper = mountSidebar()
    const rail = wrapper.get('[role="tablist"]')
    expect(rail.attributes('aria-orientation')).toBe('vertical')
    expect(rail.attributes('aria-label')).toBe('Screens')
  })

  it('lists the rail screens in order with Settings pinned last', () => {
    const wrapper = mountSidebar()
    const labels = wrapper
      .findAll('[role="tablist"] [role="tab"]')
      .map((tab) => tab.attributes('aria-label'))
    expect(labels).toEqual(['Pipelines', 'Runs', 'Router', 'Workers', 'Settings'])
  })

  it('gives the toggle button the expanded and controls attributes', () => {
    const wrapper = mountSidebar({ collapsed: false })
    const toggle = wrapper.get('button[aria-label="Toggle sidebar panel"]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.attributes('aria-controls')).toBe('mt-sidebar-panel')

    const collapsed = mountSidebar({ collapsed: true })
    expect(
      collapsed.get('button[aria-label="Toggle sidebar panel"]').attributes('aria-expanded'),
    ).toBe('false')
  })

  it('uses a 48 px rail and a 240 px panel', () => {
    const expanded = mountSidebar({ collapsed: false })
    expect(expanded.get('aside').classes()).toContain('w-72')
    expect(expanded.get('[role="tablist"]').classes()).toContain('w-12')
    expect(expanded.get('#mt-sidebar-panel').classes()).toContain('w-60')

    const collapsed = mountSidebar({ collapsed: true })
    expect(collapsed.get('aside').classes()).toContain('w-12')
  })

  it('opens a screen from the rail', async () => {
    const wrapper = mountSidebar()
    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['runs']])
  })

  it('collapses the panel when the active screen is clicked again', async () => {
    const wrapper = mountSidebar({ activeView: 'pipelines' })
    await wrapper.find('button[aria-label="Pipelines"]').trigger('click')
    expect(wrapper.emitted('toggle')).toEqual([[true]])
  })

  it('expands to another screen panel', async () => {
    const wrapper = mountSidebar({ collapsed: true, activeView: 'pipelines' })
    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    expect(wrapper.emitted('select-panel')).toEqual([['runs']])
    expect(wrapper.emitted('toggle')).toEqual([[false]])
  })

  it('lists the panel documents of the selected screen', () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    expect(wrapper.get('#mt-sidebar-panel').text()).toContain('samples/demo.ts')
    expect(wrapper.get('#mt-sidebar-panel').text()).not.toContain('abcdef12-3456')
  })

  it('opens a pipeline as a preview tab', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    const rows = wrapper.findAll('#mt-sidebar-panel button')
    await rows[0]?.trigger('click')
    expect(wrapper.emitted('open-doc')).toEqual([
      [{ id: 'pipeline:samples/demo.ts', kind: 'doc', title: 'demo.ts', preview: true }],
    ])
  })

  it('opens a run as a preview tab', async () => {
    const wrapper = mountSidebar({ panel: 'runs' })
    const rows = wrapper.findAll('#mt-sidebar-panel button')
    await rows[0]?.trigger('click')
    expect(wrapper.emitted('open-doc')).toEqual([
      [{ id: 'run:abcdef12-3456', kind: 'doc', title: 'run abcd', preview: true }],
    ])
  })

  it('toggles the panel with Ctrl+B', async () => {
    const wrapper = mountSidebar()
    await wrapper.trigger('keydown', { key: 'b', ctrlKey: true })
    expect(wrapper.emitted('toggle')).toEqual([[true]])
  })

  it('ignores Ctrl+B with another key', async () => {
    const wrapper = mountSidebar()
    await wrapper.trigger('keydown', { key: 'k', ctrlKey: true })
    expect(wrapper.emitted('toggle')).toBeUndefined()
  })

  it('becomes an overlay drawer below 768px, collapsed by default', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )
    const wrapper = mountSidebar({ collapsed: false })
    // The viewport class comes from onMounted, so the first patch is still the desktop one.
    await wrapper.vm.$nextTick()
    const aside = wrapper.get('aside')
    expect(aside.classes()).toContain('hidden')
    expect(wrapper.find('button[aria-label="Open sidebar"]').exists()).toBe(true)

    await wrapper.find('button[aria-label="Open sidebar"]').trigger('click')
    expect(wrapper.get('aside').classes()).toContain('fixed')
    expect(wrapper.get('aside').classes()).toContain('w-72')
    expect(wrapper.find('div[aria-hidden="true"]').exists()).toBe(true)

    await wrapper.find('div[aria-hidden="true"]').trigger('click')
    expect(wrapper.get('aside').classes()).toContain('hidden')
  })

  it('closes the narrow drawer with Escape', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )
    const wrapper = mountSidebar({ collapsed: false })
    await wrapper.vm.$nextTick()

    await wrapper.find('button[aria-label="Open sidebar"]').trigger('click')
    await wrapper.trigger('keydown', { key: 'Escape' })
    expect(wrapper.get('aside').classes()).toContain('hidden')
  })
})
