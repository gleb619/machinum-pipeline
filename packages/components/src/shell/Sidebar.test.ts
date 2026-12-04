import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PipelineInfo, RunInfo } from '../lib/api'
import type { ViewName } from '../workspace/routes'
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
    panel: ViewName | null
    activeView: ViewName | null
    activeRoute: ViewName | null
    pipelines: PipelineInfo[]
    runs: RunInfo[]
    activeDoc: string | null
    activeRun: string | null
  }> = {},
) {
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

  it('exposes stable rail ids for the registry stubs', () => {
    const wrapper = mountSidebar()
    for (const name of ['tools', 'waypoints', 'filters', 'annotations', 'vault', 'skill', 'mcp']) {
      expect(wrapper.find(`[data-testid="sidebar-${name}"]`).exists()).toBe(true)
    }
  })

  it('renders a registry panel and opens its screen', async () => {
    const wrapper = mountSidebar({ panel: 'tools' })
    const panel = wrapper.get('[data-testid="sidebar-tools-panel"]')
    expect(panel.text()).toContain('Tool catalogue')
    // The Tools screen is real (T376), so the panel no longer points at a stub task.
    expect(panel.text()).toContain('Live on the Tools screen')
    expect(panel.text()).not.toContain('Tracked as T376')
    expect(panel.text()).not.toContain('No documents.')

    await wrapper.get('[data-testid="sidebar-tools-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['tools']])
  })

  it('marks the filters panel live (T378)', () => {
    const wrapper = mountSidebar({ panel: 'filters' })
    const panel = wrapper.get('[data-testid="sidebar-filters-panel"]')
    expect(panel.text()).toContain('Catalogue of filter:// names')
    expect(panel.text()).toContain('Live on the Filters screen')
    expect(panel.text()).not.toContain('Tracked as T378')
  })

  it('marks the vault panel live (T379)', () => {
    const wrapper = mountSidebar({ panel: 'vault' })
    const panel = wrapper.get('[data-testid="sidebar-vault-panel"]')
    expect(panel.text()).toContain('Read-only secret inventory')
    expect(panel.text()).toContain('Live on the Vault screen')
    expect(panel.text()).not.toContain('Tracked as T379')
  })

  it('renders the real waypoints panel without a stub task', async () => {
    const wrapper = mountSidebar({ panel: 'waypoints' })
    const panel = wrapper.get('[data-testid="sidebar-waypoints-panel"]')
    expect(panel.text()).toContain('Every URI scheme registered')
    expect(panel.text()).not.toContain('Tracked as')

    await wrapper.get('[data-testid="sidebar-waypoints-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['waypoints']])
  })

  it('marks the skill panel live (T380)', () => {
    const wrapper = mountSidebar({ panel: 'skill' })
    expect(wrapper.get('[data-testid="sidebar-skill-open"]').text()).toBe('Open Skill')
    const panel = wrapper.get('[data-testid="sidebar-skill-panel"]')
    expect(panel.text()).toContain('Rendered docs/SKILL.md')
    expect(panel.text()).toContain('Live on the Skill screen')
    expect(panel.text()).not.toContain('Tracked as T380')
  })

  it('marks the mcp panel live (T381)', () => {
    const wrapper = mountSidebar({ panel: 'mcp' })
    expect(wrapper.get('[data-testid="sidebar-mcp-open"]').text()).toBe('Open MCP')
    const panel = wrapper.get('[data-testid="sidebar-mcp-panel"]')
    expect(panel.text()).toContain('MCP transports')
    expect(panel.text()).toContain('Live on the MCP screen')
    expect(panel.text()).not.toContain('Tracked as T381')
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

  it('lists the panel documents of the selected screen', () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    expect(wrapper.get('#mt-sidebar-panel').text()).toContain('samples/demo.ts')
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

  it('renders a filter and an unfiltered count above/below the pipeline list', () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    const filter = wrapper.get('[data-testid="sidebar-pipelines-filter"]')
    expect(filter.attributes('placeholder')).toBe('Filter pipelines…')
    expect(filter.attributes('aria-label')).toBe('Filter pipelines')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('2 pipelines')
    expect(wrapper.find('[data-testid="sidebar-pipelines-clear"]').exists()).toBe(false)
  })

  it('filters pipeline rows case-insensitively and reports M of N', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('DEMO')

    const list = wrapper.get('[data-testid="sidebar-pipelines-list"]')
    expect(list.text()).toContain('samples/demo.ts')
    expect(list.text()).not.toContain('samples/other.ts')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('1 of 2 pipelines')
    expect(wrapper.find('[data-testid="sidebar-pipelines-clear"]').exists()).toBe(true)
  })

  it('filters by basename as well as the declared path', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('other')
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain(
      'samples/other.ts',
    )
  })

  it('clears the filter with the clear button', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    const filter = wrapper.get('[data-testid="sidebar-pipelines-filter"]')
    await filter.setValue('demo')
    await wrapper.get('[data-testid="sidebar-pipelines-clear"]').trigger('click')

    expect((filter.element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('2 pipelines')
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain(
      'samples/other.ts',
    )
  })

  it('clears the filter with Escape', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    const filter = wrapper.get('[data-testid="sidebar-pipelines-filter"]')
    await filter.setValue('demo')
    await filter.trigger('keydown', { key: 'Escape' })

    expect((filter.element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('2 pipelines')
  })

  it('opens the first match with Enter in the filter', async () => {
    const wrapper = mountSidebar({ panel: 'pipelines' })
    const filter = wrapper.get('[data-testid="sidebar-pipelines-filter"]')
    await filter.setValue('other')
    await filter.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('open-doc')).toEqual([
      [{ id: 'pipeline:samples/other.ts', kind: 'doc', title: 'other.ts', preview: true }],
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
    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('zzz')

    const list = wrapper.get('[data-testid="sidebar-pipelines-list"]')
    expect(list.text()).toContain('No matching pipelines.')
    expect(list.text()).not.toContain('No pipelines registered.')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('0 of 2 pipelines')
  })

  it('keeps the empty-registry message when there are no pipelines at all', () => {
    const wrapper = mountSidebar({ panel: 'pipelines', pipelines: [] })
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain(
      'No pipelines registered.',
    )
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('0 pipelines')
  })

  it('windows a long pipeline list and exposes the last row at the end', async () => {
    const many: PipelineInfo[] = Array.from({ length: 400 }, (_, index) => ({
      path: `pipelines/p${index}.ts`,
      declared: `pipelines/p${index}.ts`,
    }))
    const wrapper = mountSidebar({ panel: 'pipelines', pipelines: many })
    const rows = () => wrapper.findAll('[data-testid="sidebar-pipelines-list"] li')
    expect(rows().length).toBeLessThan(many.length)

    const list = wrapper.get('[data-testid="sidebar-pipelines-list"]')
    ;(list.element as HTMLElement).scrollTop = (many.length - 1) * 24
    await list.trigger('scroll')

    expect(rows().length).toBeLessThan(many.length)
    expect(rows().at(-1)?.text()).toBe('pipelines/p399.ts')
  })

  it('uses the singular noun for a single pipeline', () => {
    const wrapper = mountSidebar({
      panel: 'pipelines',
      pipelines: [{ path: 'samples/demo.ts', declared: 'samples/demo.ts' }],
    })
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('1 pipeline')
  })

  it('leaves the runs panel free of the pipeline filter and count', () => {
    const wrapper = mountSidebar({ panel: 'runs' })
    expect(wrapper.find('[data-testid="sidebar-pipelines-filter"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="sidebar-pipelines-count"]').exists()).toBe(false)
    expect(wrapper.get('#mt-sidebar-panel').text()).toContain('abcdef12-3456')
  })

  it('highlights the active pipeline row and marks it aria-current', () => {
    const wrapper = mountSidebar({ panel: 'pipelines', activeDoc: 'samples/other.ts' })
    const rows = wrapper.findAll('[data-testid="sidebar-pipelines-list"] button')
    const active = rows.find((row) => row.text() === 'samples/other.ts')
    const inactive = rows.find((row) => row.text() === 'samples/demo.ts')

    expect(active?.classes()).toEqual(
      expect.arrayContaining([
        'border-blue-400',
        'bg-blue-50/70',
        'text-blue-700',
        'font-medium',
        'border-l-2',
        'hover:bg-gray-100',
      ]),
    )
    expect(active?.attributes('aria-current')).toBe('page')
    expect(inactive?.attributes('aria-current')).toBeUndefined()
    expect(inactive?.classes()).not.toContain('bg-blue-50/70')
  })

  it('renders the annotation registry stub panel and opens its screen', async () => {
    const wrapper = mountSidebar({ panel: 'annotations' })
    const panel = wrapper.get('[data-testid="sidebar-annotations-panel"]')
    expect(panel.text()).toContain('Cross-object annotation registry')
    expect(panel.text()).toContain('Tracked as T404')

    await wrapper.get('[data-testid="sidebar-annotations-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['annotations']])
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

  it('places the Lab rail entry before Tools, right after a separator', () => {
    const wrapper = mountSidebar()
    const children = Array.from(wrapper.get('[data-testid="sidebar-rail"]').element.children)
    const labIndex = children.findIndex((el) => el.getAttribute('data-testid') === 'sidebar-lab')
    const toolsIndex = children.findIndex(
      (el) => el.getAttribute('data-testid') === 'sidebar-tools',
    )
    expect(labIndex).toBeGreaterThan(-1)
    expect(labIndex).toBeLessThan(toolsIndex)
    expect(children[labIndex - 1]?.getAttribute('role')).toBe('separator')
    expect(wrapper.find('[data-testid="sidebar-lab"] svg').exists()).toBe(true)
  })

  it('renders the Lab stub panel with a search and sample tools', async () => {
    const wrapper = mountSidebar({ panel: 'lab' })
    const panel = wrapper.get('[data-testid="sidebar-lab-panel"]')
    expect(panel.text()).toContain('Tool arena')
    expect(wrapper.get('[data-testid="lab-tool-search"]').attributes('aria-label')).toBe(
      'Find a tool',
    )
    expect(panel.text()).toContain('word-counter')
    expect(panel.text()).toContain('T412')
    expect(panel.text()).not.toContain('No documents.')

    await wrapper.get('[data-testid="lab-tool-search"]').setValue('grammar')
    const list = wrapper.get('[data-testid="lab-tool-list"]')
    expect(list.text()).toContain('ru-grammar')
    expect(list.text()).not.toContain('word-counter')
  })
})
