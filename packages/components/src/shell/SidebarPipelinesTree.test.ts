import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FsTreeResult, PipelineInfo } from '../lib/api'
import type { TabRef } from '../workspace/routes'
import SidebarPipelinesTree from './SidebarPipelinesTree.vue'

const PIPELINES: PipelineInfo[] = [{ path: 'pipelines/books.ts', declared: 'pipelines/books.ts' }]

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
    entries: [
      { name: 'intro.md', path: 'chapters/intro.md', type: 'file' },
      { name: 'sub', path: 'chapters/sub', type: 'dir' },
    ],
    truncated: false,
  },
  'chapters/sub': {
    path: 'chapters/sub',
    entries: [{ name: 'deep.md', path: 'chapters/sub/deep.md', type: 'file' }],
    truncated: false,
  },
  pipelines: {
    path: 'pipelines',
    entries: [{ name: 'books.ts', path: 'pipelines/books.ts', type: 'file' }],
    truncated: false,
  },
}

const mounted: { unmount(): void }[] = []

function stubFetch() {
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input, 'http://localhost')
    const path = url.searchParams.get('path') ?? ''
    const body = TREES[path]
    if (!body) {
      return { ok: false, status: 404, json: async () => ({ error: `Not found: ${path}` }) }
    }
    return { ok: true, status: 200, json: async () => body }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function fetchedPaths(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls.map(
    ([input]) => new URL(String(input), 'http://localhost').searchParams.get('path') ?? '',
  )
}

function mountTree(
  overrides: Partial<{
    pipelines: PipelineInfo[]
    activeDoc: string | null
    activeFile: string | null
  }> = {},
) {
  const wrapper = mount(SidebarPipelinesTree, {
    props: {
      pipelines: overrides.pipelines ?? PIPELINES,
      activeDoc: overrides.activeDoc ?? null,
      activeFile: overrides.activeFile ?? null,
    },
  })
  mounted.push(wrapper)
  return wrapper
}

function openedIds(wrapper: ReturnType<typeof mountTree>): string[] {
  return (wrapper.emitted('open-doc') ?? []).map(([ref]) => (ref as TabRef).id)
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.unstubAllGlobals()
})

describe('SidebarPipelinesTree', () => {
  it('auto-expands chapters and pipelines after the root loads', async () => {
    stubFetch()
    const wrapper = mountTree()
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-pipelines-row-chapters/intro.md"]').exists()).toBe(
      true,
    )
    expect(wrapper.find('[data-testid="sidebar-pipelines-row-pipelines/books.ts"]').exists()).toBe(
      true,
    )
    expect(wrapper.find('[data-testid="sidebar-pipelines-row-chapters/sub"]').exists()).toBe(true)
    expect(
      wrapper.find('[data-testid="sidebar-pipelines-row-chapters/sub/deep.md"]').exists(),
    ).toBe(false)
  })

  it('loads a nested folder only when it expands', async () => {
    const fetchMock = stubFetch()
    const wrapper = mountTree()
    await flushPromises()

    expect(fetchedPaths(fetchMock)).not.toContain('chapters/sub')
    expect(
      wrapper.find('[data-testid="sidebar-pipelines-row-chapters/sub/deep.md"]').exists(),
    ).toBe(false)

    await wrapper.get('[data-testid="sidebar-pipelines-row-chapters/sub"]').trigger('click')
    await flushPromises()

    expect(fetchedPaths(fetchMock)).toContain('chapters/sub')
    expect(
      wrapper.find('[data-testid="sidebar-pipelines-row-chapters/sub/deep.md"]').exists(),
    ).toBe(true)
  })

  it('opens declared pipelines and plain files as preview tabs', async () => {
    stubFetch()
    const wrapper = mountTree()
    await flushPromises()

    await wrapper.get('[data-testid="sidebar-pipelines-row-pipelines/books.ts"]').trigger('click')
    await wrapper.get('[data-testid="sidebar-pipelines-row-mt.json"]').trigger('click')

    expect(wrapper.emitted('open-doc')).toEqual([
      [{ id: 'pipeline:pipelines/books.ts', kind: 'doc', title: 'books.ts', preview: true }],
      [{ id: 'file:mt.json', kind: 'doc', title: 'mt.json', preview: true }],
    ])
  })

  it('filters flat by path and basename and reports the file count', async () => {
    stubFetch()
    const wrapper = mountTree()
    await flushPromises()

    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe(
      '1 pipeline · 3 files',
    )

    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('BOOKS')
    const list = wrapper.get('[data-testid="sidebar-pipelines-list"]')
    expect(list.text()).toContain('books.ts')
    expect(list.text()).not.toContain('intro.md')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('1 of 3 files')

    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('zzz')
    expect(list.text()).toContain('No matching files.')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('0 of 3 files')
  })

  it('highlights the active pipeline and file rows', async () => {
    stubFetch()
    const pipeline = mountTree({ activeDoc: 'pipelines/books.ts' })
    const file = mountTree({ activeFile: 'mt.json' })
    await flushPromises()

    const pipelineRow = pipeline.get('[data-testid="sidebar-pipelines-row-pipelines/books.ts"]')
    expect(pipelineRow.classes()).toEqual(
      expect.arrayContaining([
        'border-l-2',
        'border-blue-400',
        'bg-blue-50/70',
        'text-blue-700',
        'font-medium',
        'hover:bg-gray-100',
      ]),
    )
    expect(pipelineRow.attributes('aria-current')).toBe('page')
    expect(file.get('[data-testid="sidebar-pipelines-row-mt.json"]').classes()).toContain(
      'text-blue-700',
    )
  })

  it('navigates with arrow keys and opens a file with Enter', async () => {
    stubFetch()
    const wrapper = mountTree()
    await flushPromises()
    const tree = wrapper.get('[data-testid="sidebar-pipelines-tree"]')

    await tree.trigger('keydown', { key: 'ArrowDown' })
    await tree.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.find('[data-testid="sidebar-pipelines-row-chapters/intro.md"]').exists()).toBe(
      false,
    )

    await tree.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(wrapper.find('[data-testid="sidebar-pipelines-row-chapters/intro.md"]').exists()).toBe(
      true,
    )

    await tree.trigger('keydown', { key: 'ArrowDown' })
    await tree.trigger('keydown', { key: 'ArrowDown' })
    await tree.trigger('keydown', { key: 'Enter' })
    expect(openedIds(wrapper)).toEqual(['file:chapters/intro.md'])
  })
})
