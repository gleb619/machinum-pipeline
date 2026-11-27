import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FsTreeResult, PipelineInfo } from '../lib/api'
import type { TabRef, ViewName } from '../workspace/routes'
import Sidebar from './Sidebar.vue'

const PIPELINES: PipelineInfo[] = [
  { path: '/root/pipelines/books.ts', declared: 'pipelines/books.ts' },
]

const TREES: Record<string, FsTreeResult> = {
  '': {
    path: '',
    entries: [
      { name: 'chapters', path: 'chapters', type: 'dir' },
      { name: 'pipelines', path: 'pipelines', type: 'dir' },
      { name: 'mt.json', path: 'mt.json', type: 'file' },
    ],
    truncated: false,
  },
  chapters: {
    path: 'chapters',
    entries: [{ name: 'intro.md', path: 'chapters/intro.md', type: 'file' }],
    truncated: false,
  },
  pipelines: {
    path: 'pipelines',
    entries: [{ name: 'books.ts', path: 'pipelines/books.ts', type: 'file' }],
    truncated: false,
  },
}

const mounted: { unmount(): void }[] = []

function stubFetch(): void {
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'http://localhost')
    const path = url.searchParams.get('path') ?? ''
    const body = TREES[path]
    if (!body) {
      return { ok: false, status: 404, json: async () => ({ error: `Not found: ${path}` }) }
    }
    return { ok: true, status: 200, json: async () => body }
  })
}

function mountSidebar(
  overrides: Partial<{ expanded: string[]; activeFile: string | null }> = {},
): ReturnType<typeof mount> {
  const wrapper = mount(Sidebar, {
    attachTo: document.body,
    props: {
      collapsed: false,
      panel: 'explorer' as ViewName,
      activeView: 'explorer' as ViewName,
      pipelines: PIPELINES,
      runs: [],
      explorerExpanded: overrides.expanded ?? [],
      activeFile: overrides.activeFile ?? null,
    },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.unstubAllGlobals()
})

describe('Sidebar explorer panel', () => {
  it('loads the root lazily and fetches children only on expand', async () => {
    stubFetch()
    const wrapper = mountSidebar()
    await flushPromises()

    expect(wrapper.get('[data-testid="explorer-row-chapters"]')).toBeTruthy()
    expect(wrapper.find('[data-testid="explorer-row-chapters/intro.md"]').exists()).toBe(false)

    await wrapper.get('[data-testid="explorer-row-chapters"]').trigger('click')
    expect(wrapper.emitted('update:explorerExpanded')?.at(-1)).toEqual([['chapters']])

    await wrapper.setProps({ explorerExpanded: ['chapters'] })
    await flushPromises()
    expect(wrapper.get('[data-testid="explorer-row-chapters/intro.md"]')).toBeTruthy()
  })

  it('restores persisted expanded directories on mount', async () => {
    stubFetch()
    const wrapper = mountSidebar({ expanded: ['pipelines'] })
    await flushPromises()
    expect(wrapper.get('[data-testid="explorer-row-pipelines/books.ts"]')).toBeTruthy()
  })

  it('emits a file tab for plain files and a pipeline tab for declared pipelines', async () => {
    stubFetch()
    const wrapper = mountSidebar({ expanded: ['chapters', 'pipelines'] })
    await flushPromises()

    await wrapper.get('[data-testid="explorer-row-chapters/intro.md"]').trigger('click')
    await wrapper.get('[data-testid="explorer-row-pipelines/books.ts"]').trigger('click')

    const opened = (wrapper.emitted('open-doc') ?? []).map(([ref]) => (ref as TabRef).id)
    expect(opened).toEqual(['file:chapters/intro.md', 'pipeline:pipelines/books.ts'])
  })

  it('filters loaded nodes by name and updates the footer count', async () => {
    stubFetch()
    const wrapper = mountSidebar({ expanded: ['chapters'] })
    await flushPromises()

    expect(wrapper.get('[data-testid="sidebar-explorer-count"]').text()).toBe('2 files')

    await wrapper.get('[data-testid="sidebar-explorer-filter"]').setValue('intro')
    expect(wrapper.get('[data-testid="explorer-row-chapters/intro.md"]')).toBeTruthy()
    expect(wrapper.find('[data-testid="explorer-row-mt.json"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="sidebar-explorer-count"]').text()).toBe('1 of 2 files')
  })

  it('navigates with arrow keys and opens with Enter', async () => {
    stubFetch()
    const wrapper = mountSidebar()
    await flushPromises()

    const tree = wrapper.get('[data-testid="explorer-tree"]')
    await tree.trigger('keydown', { key: 'ArrowDown' })
    await tree.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:explorerExpanded')?.at(-1)).toEqual([['chapters']])
  })

  it('marks the active file row', async () => {
    stubFetch()
    const wrapper = mountSidebar({ expanded: ['chapters'], activeFile: 'chapters/intro.md' })
    await flushPromises()
    const row = wrapper.get('[data-testid="explorer-row-chapters/intro.md"]')
    expect(row.classes()).toContain('text-blue-700')
  })
})
