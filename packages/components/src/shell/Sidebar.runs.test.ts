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
      // T467: the body follows the route, so mirror the panel unless a test pins the screen.
      activeView:
        overrides.activeView === undefined ? (overrides.panel ?? 'runs') : overrides.activeView,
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

const FAMILY_RUNS: RunInfo[] = [
  { id: 'aaaa1111-20261127-blue-aaaa', state: 'done', family: 'dac5ffcf' },
  { id: 'aaaa1111-20261126-red-bbbb', state: 'failed', family: 'dac5ffcf' },
  { id: 'bbbb2222-20261127-green-cccc', state: 'done', family: '0f0f0f0f' },
  { id: 'cccc3333-20261127-blue-dddd', state: 'running' },
]

const FAMILY_RUN = 'aaaa1111-20261127-blue-aaaa'
const OTHER_FAMILY_RUN = 'bbbb2222-20261127-green-cccc'
const NO_FAMILY_RUN = 'cccc3333-20261127-blue-dddd'

const familyChip = (wrapper: ReturnType<typeof mountSidebar>) =>
  wrapper.find('[data-testid="sidebar-runs-family"]')

function daysAgo(days: number): string {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() - days)
  return date.toISOString()
}

function compactDay(daysAgo: number): string {
  const date = new Date()
  date.setDate(date.getDate() - daysAgo)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}${month}${day}`
}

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

  it('groups runs under date headers from started and the id date fallback', () => {
    const wrapper = mountSidebar({
      panel: 'runs',
      runs: [
        { id: 'run-today', state: 'done', started: daysAgo(0) },
        { id: 'run-yesterday', state: 'done', started: daysAgo(1) },
        { id: 'run-week', state: 'done', started: daysAgo(3) },
        { id: 'run-month', state: 'done', started: daysAgo(14) },
        { id: 'run-old', state: 'done', started: daysAgo(40) },
      ],
    })
    const headers = () =>
      wrapper.findAll('[data-testid="sidebar-runs-section"]').map((header) => header.text())
    expect(headers()).toEqual(['Today', 'Yesterday', 'Last 7 days', 'Last 30 days', 'Earlier'])
  })

  it('falls back to the id date segment when started is missing', () => {
    const wrapper = mountSidebar({
      panel: 'runs',
      runs: [
        { id: `aaaa1111-${compactDay(0)}-blue-aaaa`, state: 'done' },
        { id: `bbbb2222-${compactDay(2)}-green-bbbb`, state: 'done' },
        { id: 'no-date-segment', state: 'done' },
      ],
    })
    const headers = wrapper
      .findAll('[data-testid="sidebar-runs-section"]')
      .map((header) => header.text())
    expect(headers).toEqual(['Today', 'Last 7 days', 'Unknown'])
  })

  it('merges started and id-date runs into one ordered date bucket', () => {
    const wrapper = mountSidebar({
      panel: 'runs',
      runs: [
        { id: `aaaa1111-${compactDay(0)}-blue-aaaa`, state: 'done' },
        { id: 'run-started-today', state: 'done', started: daysAgo(0) },
        { id: 'run-yesterday', state: 'done', started: daysAgo(1) },
      ],
    })
    const headers = () =>
      wrapper.findAll('[data-testid="sidebar-runs-section"]').map((header) => header.text())
    expect(headers()).toEqual(['Today', 'Yesterday'])
    expect(runRows(wrapper)).toEqual([
      'run-started-today',
      `aaaa1111-${compactDay(0)}-blue-aaaa`,
      'run-yesterday',
    ])
  })

  it('keeps date buckets contiguous and unique in state sort', async () => {
    const wrapper = mountSidebar({
      panel: 'runs',
      runs: [
        { id: 'today-running', state: 'running', started: daysAgo(0) },
        { id: 'yesterday-done', state: 'done', started: daysAgo(1) },
        { id: 'today-done', state: 'done', started: daysAgo(0) },
      ],
    })
    const sort = wrapper.get('[data-testid="sidebar-runs-sort"]')
    await sort.trigger('click')
    await sort.trigger('click')

    const headers = wrapper
      .findAll('[data-testid="sidebar-runs-section"]')
      .map((header) => header.text())
    expect(headers).toEqual(['Today', 'Yesterday'])
    expect(runRows(wrapper)).toEqual(['today-done', 'today-running', 'yesterday-done'])
  })

  it('labels undated runs Unknown instead of Earlier', () => {
    const wrapper = mountSidebar({
      panel: 'runs',
      runs: [
        { id: 'undated', state: 'done' },
        { id: 'old-run', state: 'done', started: daysAgo(40) },
      ],
    })
    const headers = wrapper
      .findAll('[data-testid="sidebar-runs-section"]')
      .map((header) => header.text())
    expect(headers).toEqual(['Earlier', 'Unknown'])
  })

  it('opens the top rendered run with Enter, not the unsorted first match', async () => {
    const wrapper = mountSidebar({
      panel: 'runs',
      runs: [
        { id: 'run-a', state: 'done', started: daysAgo(2) },
        { id: 'run-b', state: 'done', started: daysAgo(0) },
      ],
    })
    const filter = wrapper.get('[data-testid="sidebar-runs-filter"]')
    await filter.setValue('done')
    await filter.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('open-doc')?.at(-1)?.[0]).toMatchObject({ id: 'run:run-b' })
  })

  it('resets the visible page when the filter or sort changes', async () => {
    const many: RunInfo[] = Array.from({ length: 120 }, (_, index) => ({
      id: `run-${String(index).padStart(4, '0')}`,
      state: 'done',
    }))
    const wrapper = mountSidebar({ panel: 'runs', runs: many })
    const rows = () => wrapper.findAll('[data-testid="sidebar-runs-list"] button')

    await wrapper.get('[data-testid="sidebar-runs-load-more"]').trigger('click')
    expect(rows()).toHaveLength(100)

    await wrapper.get('[data-testid="sidebar-runs-filter"]').setValue('done')
    expect(rows()).toHaveLength(50)
    expect(wrapper.get('[data-testid="sidebar-runs-load-more"]').text()).toContain('70 remaining')

    await wrapper.get('[data-testid="sidebar-runs-load-more"]').trigger('click')
    expect(rows()).toHaveLength(100)
    await wrapper.get('[data-testid="sidebar-runs-sort"]').trigger('click')
    expect(rows()).toHaveLength(50)
  })

  it('keeps date headers correct when the sort order changes', async () => {
    const wrapper = mountSidebar({
      panel: 'runs',
      runs: [
        { id: 'run-today', state: 'done', started: daysAgo(0) },
        { id: 'run-yesterday', state: 'done', started: daysAgo(1) },
      ],
    })
    const headers = () =>
      wrapper.findAll('[data-testid="sidebar-runs-section"]').map((header) => header.text())
    expect(headers()).toEqual(['Today', 'Yesterday'])

    await wrapper.get('[data-testid="sidebar-runs-sort"]').trigger('click')
    expect(headers()).toEqual(['Yesterday', 'Today'])
  })

  it('renders an initial page of 50 runs and appends a page on Load more', async () => {
    const many: RunInfo[] = Array.from({ length: 120 }, (_, index) => ({
      id: `run-${String(index).padStart(4, '0')}`,
      state: 'done',
    }))
    const wrapper = mountSidebar({ panel: 'runs', runs: many })
    const rows = () => wrapper.findAll('[data-testid="sidebar-runs-list"] button')
    expect(rows()).toHaveLength(50)
    expect(wrapper.get('[data-testid="sidebar-runs-load-more"]').text()).toContain('70 remaining')

    await wrapper.get('[data-testid="sidebar-runs-load-more"]').trigger('click')
    expect(rows()).toHaveLength(100)
    expect(wrapper.get('[data-testid="sidebar-runs-load-more"]').text()).toContain('20 remaining')

    await wrapper.get('[data-testid="sidebar-runs-load-more"]').trigger('click')
    expect(rows()).toHaveLength(120)
    expect(wrapper.find('[data-testid="sidebar-runs-load-more"]').exists()).toBe(false)
  })

  it('keeps date sections correct across page boundaries', async () => {
    const today = new Date()
    today.setHours(12, 0, 0, 0)
    const yesterday = new Date(today)
    yesterday.setDate(yesterday.getDate() - 1)
    const runs: RunInfo[] = [
      ...Array.from({ length: 50 }, (_, index) => ({
        id: `today-${index}`,
        state: 'done',
        started: new Date(today.getTime() - index * 1_000).toISOString(),
      })),
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `yesterday-${index}`,
        state: 'done',
        started: new Date(yesterday.getTime() - index * 1_000).toISOString(),
      })),
    ]
    const wrapper = mountSidebar({ panel: 'runs', runs })
    const headers = () =>
      wrapper.findAll('[data-testid="sidebar-runs-section"]').map((header) => header.text())
    expect(headers()).toEqual(['Today'])

    await wrapper.get('[data-testid="sidebar-runs-load-more"]').trigger('click')
    expect(headers()).toEqual(['Today', 'Yesterday'])
  })

  it('renders the family chip only while the active run carries a family', () => {
    const scoped = mountSidebar({ panel: 'runs', runs: FAMILY_RUNS, activeRun: FAMILY_RUN })
    const chip = scoped.get('[data-testid="sidebar-runs-family"]')
    expect(chip.text()).toBe('dac5ffcf')
    expect(chip.attributes('title')).toBe(
      'Filter runs by family dac5ffcf — reruns of the same pipeline text',
    )
    expect(chip.attributes('aria-pressed')).toBe('true')

    for (const activeRun of [NO_FAMILY_RUN, null]) {
      const wrapper = mountSidebar({ panel: 'runs', runs: FAMILY_RUNS, activeRun })
      expect(familyChip(wrapper).exists()).toBe(false)
    }
  })

  it('scopes the runs list to the active family and toggles the scope off and on', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: FAMILY_RUNS, activeRun: FAMILY_RUN })
    expect(runRows(wrapper)).toEqual(['aaaa1111-20261127-blue-aaaa', 'aaaa1111-20261126-red-bbbb'])
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('2 of 4 runs')

    await wrapper.get('[data-testid="sidebar-runs-family"]').trigger('click')
    expect(wrapper.get('[data-testid="sidebar-runs-family"]').attributes('aria-pressed')).toBe(
      'false',
    )
    expect(wrapper.get('[data-testid="sidebar-runs-family"]').classes()).toContain('text-gray-400')
    expect(runRows(wrapper)).toHaveLength(4)
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('4 runs')

    await wrapper.get('[data-testid="sidebar-runs-family"]').trigger('click')
    expect(wrapper.get('[data-testid="sidebar-runs-family"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(runRows(wrapper)).toHaveLength(2)
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('2 of 4 runs')
  })

  it('composes the family scope with the text filter and keeps the count truthful', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: FAMILY_RUNS, activeRun: FAMILY_RUN })
    await wrapper.get('[data-testid="sidebar-runs-filter"]').setValue('done')
    expect(runRows(wrapper)).toEqual(['aaaa1111-20261127-blue-aaaa'])
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('1 of 4 runs')

    await wrapper.get('[data-testid="sidebar-runs-family"]').trigger('click')
    expect(runRows(wrapper)).toEqual([
      'bbbb2222-20261127-green-cccc',
      'aaaa1111-20261127-blue-aaaa',
    ])
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('2 of 4 runs')

    await wrapper.get('[data-testid="sidebar-runs-filter"]').setValue('zzz')
    expect(wrapper.get('[data-testid="sidebar-runs-empty"]').text()).toBe('No matching runs.')
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('0 of 4 runs')
  })

  it('re-scopes to another family when a row of that family is opened', async () => {
    const wrapper = mountSidebar({ panel: 'runs', runs: FAMILY_RUNS, activeRun: FAMILY_RUN })
    await wrapper.get('[data-testid="sidebar-runs-family"]').trigger('click')
    expect(wrapper.get('[data-testid="sidebar-runs-family"]').attributes('aria-pressed')).toBe(
      'false',
    )

    await wrapper.get(`[data-testid="sidebar-run-${OTHER_FAMILY_RUN}"]`).trigger('click')
    expect(wrapper.emitted('open-doc')?.at(-1)).toEqual([
      { id: `run:${OTHER_FAMILY_RUN}`, kind: 'doc', title: 'run bbbb', preview: true },
    ])
    await wrapper.setProps({ activeRun: OTHER_FAMILY_RUN })

    expect(wrapper.get('[data-testid="sidebar-runs-family"]').text()).toBe('0f0f0f0f')
    expect(wrapper.get('[data-testid="sidebar-runs-family"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(runRows(wrapper)).toEqual(['bbbb2222-20261127-green-cccc'])
    expect(wrapper.get('[data-testid="sidebar-runs-count"]').text()).toBe('1 of 4 runs')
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
