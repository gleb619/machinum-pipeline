import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { PipelineInfo, RunInfo } from '../lib/api'
import type { ViewName } from '../workspace/routes'
import Sidebar from './Sidebar.vue'

const PIPELINES = [
  { path: 'samples/demo.ts', declared: 'samples/demo.ts' },
  { path: 'samples/other.ts', declared: 'samples/other.ts' },
]

const RUNS = [{ id: 'abcdef12-3456', state: 'running' }]

const MANY_RUNS = [
  { id: 'abcdef12-3456', state: 'running' },
  { id: 'beef9999-0001', state: 'done' },
  { id: 'cafe0000-0002', state: 'failed' },
]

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
    attachTo: document.body,
    props: {
      collapsed: overrides.collapsed ?? false,
      panel: overrides.panel ?? 'runs',
      activeView: overrides.activeView ?? 'runs',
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
})

describe('Sidebar runs panel', () => {
  it('renders a compact runs filter and an unfiltered footer count', () => {
    const wrapper = mountSidebar({ panel: 'runs' })
    const filter = wrapper.get('[data-testid="sidebar-runs-filter"]')
    expect(filter.attributes('placeholder')).toBe('Filter runs…')
    expect(filter.attributes('aria-label')).toBe('Filter runs')
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('1 run')
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').classes()).toContain('h-6')
    expect(wrapper.find('[data-testid="sidebar-runs-clear"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="sidebar-runs-list"] button').classes()).toContain('h-6')
  })

  it('filters runs by id or state and reports M of N', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: MANY_RUNS })
    await wrapper.get('[data-testid="sidebar-runs-filter"]').setValue('BEEF')

    const list = wrapper.get('[data-testid="sidebar-runs-list"]')
    expect(list.text()).toContain('beef9999-0001')
    expect(list.text()).not.toContain('abcdef12-3456')
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('1 of 3 runs')

    await wrapper.get('[data-testid="sidebar-runs-filter"]').setValue('failed')
    expect(wrapper.get('[data-testid="sidebar-runs-list"]').text()).toContain('cafe0000-0002')
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('1 of 3 runs')
  })

  it('shows the runs empty state and zero count when nothing matches', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: MANY_RUNS })
    await wrapper.get('[data-testid="sidebar-runs-filter"]').setValue('zzz')

    expect(wrapper.get('[data-testid="sidebar-runs-empty"]').text()).toBe('No matching runs.')
    expect(wrapper.get('[data-testid="sidebar-runs-list"]').text()).not.toContain('No runs yet.')
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('0 of 3 runs')
  })

  it('clears the runs filter and opens the first match with Enter', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: MANY_RUNS })
    const filter = wrapper.get('[data-testid="sidebar-runs-filter"]')

    await filter.setValue('beef')
    await filter.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('open-doc')).toEqual([
      [{ id: 'run:beef9999-0001', kind: 'doc', title: 'run beef', preview: true }],
    ])

    await wrapper.get('[data-testid="sidebar-runs-clear"]').trigger('click')
    expect((filter.element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('3 runs')
  })

  const runRows = (wrapper: ReturnType<typeof mountSidebar>) =>
    wrapper.findAll('[data-testid="sidebar-runs-list"] button').map((row) => row.text())

  it('cycles the runs sort newest → oldest → state and exposes the current one', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: MANY_RUNS })
    const button = wrapper.get('[data-testid="sidebar-runs-sort"]')
    expect(button.attributes('data-sort')).toBe('newest')
    expect(button.attributes('title')).toBe('Sort: newest')
    expect(button.attributes('aria-label')).toBe('Sort: newest')
    expect(button.find('svg').exists()).toBe(true)

    await button.trigger('click')
    expect(button.attributes('data-sort')).toBe('oldest')
    expect(button.attributes('title')).toBe('Sort: oldest')

    await button.trigger('click')
    expect(button.attributes('data-sort')).toBe('state')
    expect(button.attributes('aria-label')).toBe('Sort: state')

    await button.trigger('click')
    expect(button.attributes('data-sort')).toBe('newest')
    expect(button.attributes('title')).toBe('Sort: newest')
  })

  it('sorts rows by newest, oldest and state', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: MANY_RUNS })
    expect(runRows(wrapper)).toEqual(['cafe0000-0002', 'beef9999-0001', 'abcdef12-3456'])

    await wrapper.get('[data-testid="sidebar-runs-sort"]').trigger('click')
    expect(runRows(wrapper)).toEqual(['abcdef12-3456', 'beef9999-0001', 'cafe0000-0002'])

    await wrapper.get('[data-testid="sidebar-runs-sort"]').trigger('click')
    expect(runRows(wrapper)).toEqual(['beef9999-0001', 'cafe0000-0002', 'abcdef12-3456'])
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('3 runs')
  })

  it('orders by started when the run has one', async () => {
    const runs = [
      { id: 'run-b', state: 'done', started: '2026-01-02T00:00:00.000Z' },
      { id: 'run-a', state: 'done', started: '2026-01-01T00:00:00.000Z' },
    ]
    const wrapper = mountSidebar({ panel: 'runs', runs })
    expect(runRows(wrapper)).toEqual(['run-b', 'run-a'])

    await wrapper.get('[data-testid="sidebar-runs-sort"]').trigger('click')
    expect(runRows(wrapper)).toEqual(['run-a', 'run-b'])
  })

  it('composes the runs filter with the sort order and keeps the count accurate', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: MANY_RUNS })
    await wrapper.get('[data-testid="sidebar-runs-filter"]').setValue('a')
    expect(runRows(wrapper)).toEqual(['cafe0000-0002', 'abcdef12-3456'])
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('2 of 3 runs')

    await wrapper.get('[data-testid="sidebar-runs-sort"]').trigger('click')
    expect(runRows(wrapper)).toEqual(['abcdef12-3456', 'cafe0000-0002'])
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('2 of 3 runs')
  })

  it('gives pipeline and run rows the same height and vertical rhythm', () => {
    const shared = ['h-6', 'pr-3', 'pl-[10px]', 'font-mono', 'text-xs', 'border-l-2', 'flex']
    const pipeline = mountSidebar({ panel: 'pipelines' }).get(
      '[data-testid="sidebar-pipelines-list"] button',
    )
    const run = mountSidebar({ panel: 'runs' }).get('[data-testid="sidebar-runs-list"] button')

    expect(pipeline.classes()).toEqual(expect.arrayContaining(shared))
    expect(run.classes()).toEqual(expect.arrayContaining(shared))
    expect(run.classes()).not.toContain('py-0.5')
    expect(run.classes()).not.toContain('text-[11px]')
  })

  it('highlights the active run like the active pipeline and marks it aria-current', () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: MANY_RUNS, activeRun: 'beef9999-0001' })
    const active = wrapper.get('[data-testid="sidebar-run-beef9999-0001"]')
    const inactive = wrapper.get('[data-testid="sidebar-run-abcdef12-3456"]')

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
    expect(inactive.classes()).not.toContain('font-medium')
  })

  it('windows a long run list and exposes the last sorted row at the end', async () => {
    const many: RunInfo[] = Array.from({ length: 400 }, (_, index) => ({
      id: `run-${String(index).padStart(4, '0')}`,
      state: 'done',
    }))
    const wrapper = mountSidebar({ panel: 'runs', runs: many })
    const rows = () => wrapper.findAll('[data-testid="sidebar-runs-list"] button')
    expect(rows().length).toBeLessThan(many.length)

    const list = wrapper.get('[data-testid="sidebar-runs-list"]')
    ;(list.element as HTMLElement).scrollTop = (many.length - 1) * 24
    await list.trigger('scroll')

    // Newest sorts descending, so run-0000 is the final row.
    expect(rows().length).toBeLessThan(many.length)
    expect(rows().at(-1)?.text()).toContain('run-0000')
  })

  it('keeps the run state visible as a dot without growing the row', () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: MANY_RUNS })
    const row = wrapper.get('[data-testid="sidebar-run-abcdef12-3456"]')
    expect(row.attributes('title')).toBe('abcdef12-3456 · running')
    expect(row.classes()).toContain('h-6')

    const dot = row.get('span')
    expect(dot.attributes('aria-hidden')).toBe('true')
    expect(dot.classes()).toEqual(expect.arrayContaining(['h-1.5', 'w-1.5', 'rounded-full']))
    expect(dot.classes()).toContain('bg-green-400')
    expect(wrapper.get('[data-testid="sidebar-run-cafe0000-0002"] span').classes()).toContain(
      'bg-red-400',
    )
  })
})
