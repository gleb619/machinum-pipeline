import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FsTreeEntry, PipelineInfo, RunInfo } from '../lib/api'
import type { ViewName } from '../workspace/routes'
import Sidebar from './Sidebar.vue'

const PIPELINES: PipelineInfo[] = [
  { path: 'pipelines/demo.ts', declared: 'pipelines/demo.ts' },
  { path: 'pipelines/other.ts', declared: 'pipelines/other.ts' },
]

const DEFAULT_ROOT: FsTreeEntry[] = [
  { name: 'pipelines', path: 'pipelines', type: 'dir' },
  { name: 'mt.json', path: 'mt.json', type: 'file' },
]

function stubFetch(rootEntries: FsTreeEntry[] = DEFAULT_ROOT): void {
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'http://localhost')
    if (url.pathname === '/api/scripts') {
      return { ok: true, status: 200, json: async () => ({ scripts: [] }) }
    }
    if (url.pathname === '/api/secrets') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ schemaVersion: 1, backends: [], plaintext: [], warnings: [] }),
      }
    }
    const path = url.searchParams.get('path') ?? ''
    if (path === '') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ path: '', entries: rootEntries, truncated: false }),
      }
    }
    if (path === 'pipelines') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ path, entries: [], truncated: false }),
      }
    }
    return { ok: false, status: 404, json: async () => ({ error: `Not found: ${path}` }) }
  })
}

const RUNS = [{ id: 'abcdef12-3456', state: 'running' }]

/** Attached wrappers must be unmounted or their window keydown listeners outlive the test. */
const mounted: { unmount(): void }[] = []

function mountSidebar(
  overrides: Partial<{
    collapsed: boolean
    panel: ViewName | null
    activeView: ViewName | null
    activeRoute: ViewName | null
    pipelines: PipelineInfo[]
    runs: RunInfo[]
    activeDoc: string | null
    activeRun: string | null
    rootEntries: FsTreeEntry[]
  }> = {},
) {
  stubFetch(overrides.rootEntries)
  const wrapper = mount(Sidebar, {
    // Ctrl+B is a window-level shortcut (§10.3); a detached wrapper can never bubble a keydown
    // to it, so the sidebar has to live in the document.
    attachTo: document.body,
    props: {
      collapsed: overrides.collapsed ?? false,
      panel: overrides.panel ?? 'pipelines',
      // T467: the body follows the route, so mirror the panel unless a test pins the screen.
      activeView:
        overrides.activeView === undefined
          ? (overrides.panel ?? 'pipelines')
          : overrides.activeView,
      activeRoute: overrides.activeRoute,
      pipelines: overrides.pipelines ?? PIPELINES,
      runs: overrides.runs ?? RUNS,
      activeDoc: overrides.activeDoc ?? null,
      activeRun: overrides.activeRun ?? null,
    },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.clearAllMocks()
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
    expect(labels).toEqual([
      'Explorer',
      'Info',
      'Pipelines',
      'Runs',
      'Scripts',
      'Router',
      'Workers',
      'Lab',
      'Tools',
      'Waypoints',
      'Filters',
      'Annotations',
      'Vault',
      'Skill',
      'MCP',
      'Settings',
    ])
  })

  it('marks the active rail screen with the blue accent and leaves others neutral', () => {
    const wrapper = mountSidebar({ activeView: 'pipelines' })
    const active = wrapper.get('button[aria-label="Pipelines"]')
    const inactive = wrapper.get('button[aria-label="Runs"]')

    expect(active.classes()).toEqual(
      expect.arrayContaining(['border-blue-400', 'bg-blue-50/60', 'text-blue-600', 'font-medium']),
    )
    expect(inactive.classes()).toEqual(
      expect.arrayContaining(['border-transparent', 'text-gray-500', 'hover:text-gray-900']),
    )
    expect(inactive.classes()).not.toContain('bg-blue-50/60')
    expect(inactive.classes()).not.toContain('text-blue-600')
    expect(inactive.classes()).not.toContain('font-medium')
  })

  it('applies the active rail accent to the pinned Settings button', () => {
    const wrapper = mountSidebar({ activeView: 'settings' })
    expect(wrapper.get('button[aria-label="Settings"]').classes()).toEqual(
      expect.arrayContaining(['border-blue-400', 'bg-blue-50/60', 'text-blue-600', 'font-medium']),
    )
  })

  it('keeps Pipelines lit while a pipeline document tab is active', () => {
    const wrapper = mountSidebar({ activeView: null, activeDoc: 'samples/demo.ts' })
    const pipelines = wrapper.get('button[aria-label="Pipelines"]')
    const runs = wrapper.get('button[aria-label="Runs"]')
    expect(pipelines.classes()).toEqual(
      expect.arrayContaining(['text-blue-600', 'border-blue-400', 'bg-blue-50/60']),
    )
    expect(pipelines.attributes('aria-selected')).toBe('true')
    expect(runs.classes()).not.toContain('text-blue-600')
    expect(runs.attributes('aria-selected')).toBe('false')
  })

  it('keeps Runs lit while a run document tab is active', () => {
    const wrapper = mountSidebar({ activeView: null, activeRoute: 'runs' })
    const runs = wrapper.get('button[aria-label="Runs"]')
    const pipelines = wrapper.get('button[aria-label="Pipelines"]')
    expect(runs.classes()).toEqual(
      expect.arrayContaining(['text-blue-600', 'border-blue-400', 'bg-blue-50/60']),
    )
    expect(runs.attributes('aria-selected')).toBe('true')
    expect(pipelines.classes()).not.toContain('text-blue-600')
  })

  it('keeps Scripts lit and its body mounted for a script document route', () => {
    const wrapper = mountSidebar({ panel: 'pipelines', activeView: null, activeRoute: 'scripts' })
    const scripts = wrapper.get('button[aria-label="Scripts"]')
    expect(scripts.classes()).toEqual(
      expect.arrayContaining(['text-blue-600', 'border-blue-400', 'bg-blue-50/60']),
    )
    expect(scripts.attributes('aria-selected')).toBe('true')
    expect(wrapper.find('[data-testid="sidebar-scripts-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(false)
  })

  it('prefers activeRoute over activeView for the rail marker', () => {
    const wrapper = mountSidebar({ activeView: 'pipelines', activeRoute: 'runs' })
    expect(wrapper.get('button[aria-label="Runs"]').classes()).toContain('text-blue-600')
    expect(wrapper.get('button[aria-label="Pipelines"]').classes()).not.toContain('text-blue-600')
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

  it('keeps the pipeline count on the same h-6 line as the status bar', () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    const count = wrapper.get('[data-testid="sidebar-pipelines-count"]')
    expect(count.classes()).toContain('h-6')
    expect(count.classes()).toContain('items-center')
    expect(count.classes()).not.toContain('py-1.5')
  })

  it('uses a 48 px rail and a 240 px panel', () => {
    const expanded = mountSidebar({ collapsed: false })
    expect(expanded.get('aside').classes()).toContain('w-72')
    expect(expanded.get('[role="tablist"]').classes()).toContain('w-12')
    expect(expanded.get('#mt-sidebar-panel').classes()).toContain('w-60')

    const collapsed = mountSidebar({ collapsed: true })
    expect(collapsed.get('aside').classes()).toContain('w-12')
  })

  it('places Explorer first in the rail and exposes stable test ids', () => {
    const wrapper = mountSidebar()
    const tabs = wrapper.findAll('[role="tablist"] [role="tab"]')
    expect(tabs[0]?.attributes('aria-label')).toBe('Explorer')
    expect(wrapper.get('[data-testid="sidebar-explorer"]').attributes('aria-label')).toBe(
      'Explorer',
    )
    expect(wrapper.get('[data-testid="sidebar-info"]').attributes('aria-label')).toBe('Info')
  })

  it('renders a project-overview hint for the info panel instead of documents', async () => {
    const wrapper = mountSidebar({ panel: 'info' })
    const panel = wrapper.get('[data-testid="sidebar-info-panel"]')
    expect(panel.text()).toContain('Project overview')
    expect(panel.text()).not.toContain('No documents.')
    await wrapper.get('[data-testid="sidebar-info-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['info']])
  })

  it('separates workers and filters with thin rules', () => {
    const wrapper = mountSidebar()
    const separators = wrapper.findAll('[role="separator"]')
    expect(separators).toHaveLength(2)
    for (const separator of separators) {
      expect(separator.classes()).toEqual(
        expect.arrayContaining(['my-1', 'h-px', 'w-6', 'bg-gray-300']),
      )
    }
  })

  it('opens a screen from the rail', async () => {
    const wrapper = mountSidebar()
    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['runs']])
  })

  it('renders the body from the rail screen, not the persisted panel', () => {
    const wrapper = mountSidebar({ panel: 'runs', activeView: 'pipelines' })
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(false)
  })

  it('mounts the Scripts body from the route while the persisted panel is Explorer', () => {
    const wrapper = mountSidebar({ panel: 'explorer', activeView: 'scripts' })
    expect(wrapper.find('[data-testid="sidebar-scripts-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-explorer-panel"]').exists()).toBe(false)
    expect(wrapper.get('#mt-sidebar-panel').classes()).toEqual(
      expect.arrayContaining(['flex', 'flex-col', 'overflow-hidden']),
    )
  })

  it('mounts the Explorer body from the route while the persisted panel is Runs', () => {
    const wrapper = mountSidebar({ panel: 'runs', activeView: 'explorer' })
    expect(wrapper.find('[data-testid="sidebar-explorer-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(false)
    expect(wrapper.get('#mt-sidebar-panel').classes()).toEqual(
      expect.arrayContaining(['flex', 'flex-col', 'overflow-hidden']),
    )
  })

  it('falls back to the persisted panel when the route has no screen', () => {
    const wrapper = mountSidebar({ panel: 'runs', activeView: null, activeRoute: null })
    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(false)
  })

  it('collapses on an active click and reopens on the route screen', async () => {
    // The persisted panel was Runs; the rail marks Pipelines as the active screen.
    const wrapper = mountSidebar({ panel: 'runs', activeView: 'pipelines' })
    const rail = wrapper.get('button[aria-label="Pipelines"]')

    await rail.trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['pipelines']])
    expect(wrapper.emitted('select-panel')).toEqual([['pipelines']])
    expect(wrapper.emitted('toggle')).toEqual([[true]])

    // The shell answers with `collapsed: true`; reopening the drawer must restore this panel.
    await wrapper.setProps({ collapsed: true })
    await rail.trigger('click')
    expect(wrapper.emitted('select-panel')).toEqual([['pipelines'], ['pipelines']])
    expect(wrapper.emitted('toggle')).toEqual([[true], [false]])
  })

  it('expands to another screen panel', async () => {
    const wrapper = mountSidebar({ collapsed: true, activeView: 'pipelines' })
    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    expect(wrapper.emitted('select-panel')).toEqual([['runs']])
    expect(wrapper.emitted('toggle')).toEqual([[false]])
  })

  it('lists the panel documents of the selected screen', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    expect(wrapper.get('#mt-sidebar-panel').text()).toContain('demo.ts')
    expect(wrapper.get('#mt-sidebar-panel').text()).not.toContain('abcdef12-3456')
  })

  it('exposes stable test ids for the shell, rail, panel and pipeline list', () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    expect(wrapper.find('[data-testid="sidebar"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-rail"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines-list"]').exists()).toBe(true)
  })

  it('renders a filter and an unfiltered count above/below the pipeline list', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    const filter = wrapper.get('[data-testid="sidebar-pipelines-filter"]')
    expect(filter.attributes('placeholder')).toBe('Filter pipelines…')
    expect(filter.attributes('aria-label')).toBe('Filter pipelines')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe(
      '2 pipelines · 3 files',
    )
    expect(wrapper.find('[data-testid="sidebar-pipelines-clear"]').exists()).toBe(false)
  })

  it('filters pipeline rows case-insensitively and reports M of N', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('DEMO')

    const list = wrapper.get('[data-testid="sidebar-pipelines-list"]')
    expect(list.text()).toContain('demo.ts')
    expect(list.text()).not.toContain('other.ts')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('1 of 3 files')
    expect(wrapper.find('[data-testid="sidebar-pipelines-clear"]').exists()).toBe(true)
  })

  it('filters by basename as well as the declared path', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('other')
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain('other.ts')
  })

  it('clears the filter with the clear button', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    const filter = wrapper.get('[data-testid="sidebar-pipelines-filter"]')
    await filter.setValue('demo')
    await wrapper.get('[data-testid="sidebar-pipelines-clear"]').trigger('click')

    expect((filter.element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe(
      '2 pipelines · 3 files',
    )
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain('other.ts')
  })

  it('clears the filter with Escape', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    const filter = wrapper.get('[data-testid="sidebar-pipelines-filter"]')
    await filter.setValue('demo')
    await filter.trigger('keydown', { key: 'Escape' })

    expect((filter.element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe(
      '2 pipelines · 3 files',
    )
  })

  it('opens the first match with Enter in the filter', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    const filter = wrapper.get('[data-testid="sidebar-pipelines-filter"]')
    await filter.setValue('other')
    await filter.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('open-doc')).toEqual([
      [{ id: 'pipeline:pipelines/other.ts', kind: 'doc', title: 'other.ts', preview: true }],
    ])
  })

  it('does not fire tab shortcuts while the filter has focus', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await wrapper
      .get('[data-testid="sidebar-pipelines-filter"]')
      .trigger('keydown', { key: 'b', ctrlKey: true })
    expect(wrapper.emitted('toggle')).toBeUndefined()
  })

  it('shows a quiet no-match message when the filter yields nothing', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('zzz')

    const list = wrapper.get('[data-testid="sidebar-pipelines-list"]')
    expect(list.text()).toContain('No matching files.')
    expect(list.text()).not.toContain('No pipelines registered.')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('0 of 3 files')
  })

  it('keeps the empty-registry message when there are no pipelines or files', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines', pipelines: [], rootEntries: [] })
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain(
      'No pipelines registered.',
    )
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe(
      '0 pipelines · 0 files',
    )
  })

  it('renders every pipeline row without windowing', async () => {
    const many: PipelineInfo[] = Array.from({ length: 400 }, (_, index) => ({
      path: `pipelines/p${index}.ts`,
      declared: `pipelines/p${index}.ts`,
    }))
    const wrapper = mountSidebar({ panel: 'pipelines', pipelines: many })
    await flushPromises()
    const rows = wrapper.findAll('[data-testid^="sidebar-pipelines-row-pipelines/p"]')
    expect(rows).toHaveLength(many.length)
    expect(wrapper.find('[data-testid="sidebar-pipelines-row-pipelines/p399.ts"]').exists()).toBe(
      true,
    )
  })

  it('uses the singular noun for a single pipeline', async () => {
    const wrapper = mountSidebar({
      panel: 'pipelines',
      pipelines: [{ path: 'pipelines/demo.ts', declared: 'pipelines/demo.ts' }],
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe(
      '1 pipeline · 2 files',
    )
  })

  it('leaves the runs panel free of the pipeline filter and count', () => {
    const wrapper = mountSidebar({ panel: 'runs' })
    expect(wrapper.find('[data-testid="sidebar-pipelines-filter"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="sidebar-pipelines-count"]').exists()).toBe(false)
    expect(wrapper.get('#mt-sidebar-panel').text()).toContain('abcdef12-3456')
  })

  it('highlights the active pipeline row and marks it aria-current', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines', activeDoc: 'pipelines/other.ts' })
    await flushPromises()
    const active = wrapper.get('[data-testid="sidebar-pipelines-row-pipelines/other.ts"]')
    const inactive = wrapper.get('[data-testid="sidebar-pipelines-row-pipelines/demo.ts"]')

    expect(active.classes()).toEqual(
      expect.arrayContaining([
        'border-blue-400',
        'bg-blue-50/70',
        'text-blue-700',
        'font-medium',
        'border-l-2',
        'hover:bg-gray-100',
      ]),
    )
    expect(active.attributes('aria-current')).toBe('page')
    expect(inactive.attributes('aria-current')).toBeUndefined()
    expect(inactive.classes()).not.toContain('bg-blue-50/70')
  })

  it('opens a pipeline as a preview tab', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await flushPromises()
    await wrapper.get('[data-testid="sidebar-pipelines-row-pipelines/demo.ts"]').trigger('click')
    expect(wrapper.emitted('open-doc')).toEqual([
      [{ id: 'pipeline:pipelines/demo.ts', kind: 'doc', title: 'demo.ts', preview: true }],
    ])
  })

  it('opens a run as a preview tab', async () => {
    const wrapper = mountSidebar({ panel: 'runs' })
    const rows = wrapper.findAll('[data-testid="sidebar-runs-list"] button')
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

describe('Sidebar panel body follows the route', () => {
  it('renders the MCP panel for the MCP screen even when the boot panel is Pipelines', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines', activeView: 'mcp' })
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-mcp-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('No documents.')
  })

  it('renders the Skill panel for the Skill screen even when the boot panel is Pipelines', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines', activeView: 'skill' })
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-skill-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('No documents.')
  })

  it('renders the Vault panel for the Vault screen even when the boot panel is Pipelines', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines', activeView: 'vault' })
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-vault-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('No documents.')
  })
})
