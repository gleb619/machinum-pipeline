import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FsTreeResult, PipelineInfo } from '../lib/api'
import { activeProjectId, setActiveProject } from '../lib/project'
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

function stubFetch(trees: Record<string, FsTreeResult> = TREES) {
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input, 'http://localhost')
    const path = url.searchParams.get('path') ?? ''
    const body = trees[path]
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
  setActiveProject(null)
  localStorage.clear()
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
    await flushPromises()
    const list = wrapper.get('[data-testid="sidebar-pipelines-list"]')
    expect(list.text()).toContain('books.ts')
    expect(list.text()).not.toContain('intro.md')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('1 of 4 files')

    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('zzz')
    await flushPromises()
    expect(list.text()).toContain('No matching files.')
    expect(wrapper.get('[data-testid="sidebar-pipelines-count"]').text()).toBe('0 of 4 files')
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

  it('restores expanded folders after a remount', async () => {
    stubFetch()
    const first = mountTree()
    await flushPromises()

    await first.get('[data-testid="sidebar-pipelines-row-chapters/sub"]').trigger('click')
    await flushPromises()

    expect(JSON.parse(localStorage.getItem('mt-pipelines-tree:default') ?? '[]')).toContain(
      'chapters/sub',
    )

    const second = mountTree()
    await flushPromises()

    expect(second.find('[data-testid="sidebar-pipelines-row-chapters/sub/deep.md"]').exists()).toBe(
      true,
    )
  })

  it('drops the old project rows and expansion when the project changes', async () => {
    setActiveProject('alpha')
    localStorage.setItem('mt-pipelines-tree:alpha', JSON.stringify(['alpha-only']))
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost')
        const path = url.searchParams.get('path') ?? ''
        const project = activeProjectId()
        const body =
          project === 'alpha'
            ? path === ''
              ? { path: '', entries: [dir('alpha-only')], truncated: false }
              : path === 'alpha-only'
                ? { path, entries: [file('alpha-only/alpha.md')], truncated: false }
                : undefined
            : path === ''
              ? { path: '', entries: [dir('beta-only')], truncated: false }
              : path === 'beta-only'
                ? { path, entries: [file('beta-only/beta.md')], truncated: false }
                : undefined
        if (!body) return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) }
        return { ok: true, status: 200, json: async () => body }
      }),
    )
    const wrapper = mountTree({ pipelines: [] })
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-pipelines-row-alpha-only/alpha.md"]').exists()).toBe(
      true,
    )

    setActiveProject('beta')
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-pipelines-row-beta-only"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines-row-alpha-only"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="sidebar-pipelines-row-alpha-only/alpha.md"]').exists()).toBe(
      false,
    )
  })

  it('discovers matching children in unloaded folders without expanding them', async () => {
    const fetchMock = stubFetch(DEEP_TREES)
    const wrapper = mountTree({ pipelines: [] })
    await flushPromises()

    expect(fetchedPaths(fetchMock)).not.toContain('chapters/normalized')
    expect(
      wrapper
        .find('[data-testid="sidebar-pipelines-row-chapters/normalized/chapter3.md"]')
        .exists(),
    ).toBe(false)

    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('chapter3')
    await flushPromises()

    expect(fetchedPaths(fetchMock)).toContain('chapters/normalized')
    expect(fetchedPaths(fetchMock)).toContain('chapters/ru')
    const list = wrapper.get('[data-testid="sidebar-pipelines-list"]')
    expect(
      wrapper
        .find('[data-testid="sidebar-pipelines-row-chapters/normalized/chapter3.md"]')
        .exists(),
    ).toBe(true)
    expect(
      wrapper.find('[data-testid="sidebar-pipelines-row-chapters/ru/chapter3.md"]').exists(),
    ).toBe(true)
    expect(list.text()).not.toContain('intro.md')
    await wrapper.get('[data-testid="sidebar-pipelines-clear"]').trigger('click')
    await flushPromises()
    expect(
      wrapper
        .find('[data-testid="sidebar-pipelines-row-chapters/normalized/chapter3.md"]')
        .exists(),
    ).toBe(false)
    expect(
      wrapper.find('[data-testid="sidebar-pipelines-row-chapters/sub/deep.md"]').exists(),
    ).toBe(false)
  })

  it('stops discovery at 50 folders and says so', async () => {
    const trees: Record<string, FsTreeResult> = {
      '': {
        path: '',
        entries: Array.from({ length: 60 }, (_, index) => dir(`folder-${index}`)),
        truncated: false,
      },
    }
    for (let index = 0; index < 60; index += 1) {
      trees[`folder-${index}`] = {
        path: `folder-${index}`,
        entries: [file(`folder-${index}/nothing.md`)],
        truncated: false,
      }
    }
    const fetchMock = stubFetch(trees)
    const wrapper = mountTree({ pipelines: [] })
    await flushPromises()

    await wrapper.get('[data-testid="sidebar-pipelines-filter"]').setValue('no-such-file')
    await flushPromises()

    expect(fetchedPaths(fetchMock)).toHaveLength(51)
    expect(wrapper.get('[data-testid="sidebar-pipelines-discovery-capped"]').text()).toContain(
      '50 folders',
    )
  })
})

const DEEP_TREES: Record<string, FsTreeResult> = {
  '': {
    path: '',
    entries: [dir('chapters'), dir('pipelines')],
    truncated: false,
  },
  chapters: {
    path: 'chapters',
    entries: [
      dir('chapters/normalized'),
      dir('chapters/ru'),
      dir('chapters/sub'),
      file('chapters/intro.md'),
    ],
    truncated: false,
  },
  'chapters/normalized': {
    path: 'chapters/normalized',
    entries: [file('chapters/normalized/chapter3.md')],
    truncated: false,
  },
  'chapters/ru': {
    path: 'chapters/ru',
    entries: [file('chapters/ru/chapter3.md'), file('chapters/ru/note.md')],
    truncated: false,
  },
  'chapters/sub': {
    path: 'chapters/sub',
    entries: [file('chapters/sub/deep.md')],
    truncated: false,
  },
  pipelines: {
    path: 'pipelines',
    entries: [file('pipelines/books.ts')],
    truncated: false,
  },
}

function dir(path: string) {
  return { name: path.split('/').at(-1) ?? path, path, type: 'dir' as const }
}

function file(path: string) {
  return { name: path.split('/').at(-1) ?? path, path, type: 'file' as const }
}
