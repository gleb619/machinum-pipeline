import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearHistoryCache } from '../lib/history-api'
import { toggleHistoryDrawer } from '../lib/history-drawer-bus'
import { useNotifications } from '../lib/notifications'
import HistoryDrawer from './HistoryDrawer.vue'

const DECLARED = 'pipelines/a.ts'

const GIT_STATUS = {
  available: true,
  mode: 'git',
  repoRoot: '/repo',
  projectPrefix: '',
  shallow: false,
  branch: 'main',
  detached: false,
  head: 'aaa111',
  unborn: false,
  upstream: 'origin/main',
  ahead: 1,
  behind: 0,
  dirty: { staged: 0, modified: 1, untracked: 0, conflicted: 0, submodules: 0 },
  branches: [{ name: 'main', current: true, sha: 'aaa111', upstream: 'origin/main' }],
}

const SNAPSHOT_STATUS = {
  ...GIT_STATUS,
  mode: 'snapshot',
  branch: null,
  head: null,
  upstream: null,
  ahead: null,
  behind: null,
  dirty: { staged: 0, modified: 0, untracked: 0, conflicted: 0, submodules: 0 },
  branches: [],
}

const COMMITS = {
  available: true,
  head: 'aaa111',
  unborn: false,
  hasMore: false,
  commits: [
    {
      sha: 'aaa111',
      shortSha: 'aaa111',
      subject: 'first',
      author: 'A',
      email: 'a@x',
      date: '2026-11-29T10:00:00.000Z',
      parents: [],
      refs: [],
    },
    {
      sha: 'bbb222',
      shortSha: 'bbb222',
      subject: 'second',
      author: 'B',
      email: 'b@x',
      date: '2026-11-30T10:00:00.000Z',
      parents: ['aaa111'],
      refs: [],
    },
  ],
}

const DIFF = {
  available: true,
  path: DECLARED,
  from: null,
  to: 'aaa111',
  binary: false,
  empty: false,
  truncated: false,
  tooLarge: false,
  stats: { added: 1, removed: 1 },
  hunks: [
    {
      header: '@@ -1,2 +1,2 @@',
      lines: [
        { kind: 'ctx', text: 'same', oldLine: 1, newLine: 1 },
        { kind: 'del', text: 'old', oldLine: 2 },
        { kind: 'add', text: 'new', newLine: 2 },
      ],
    },
  ],
}

const EVENTS = {
  available: true,
  events: [
    {
      id: 'snap1',
      ts: '2026-11-30T10:00:00.000Z',
      path: DECLARED,
      bytes: 128,
      source: 'save',
    },
  ],
  hasMore: false,
}

const SNAPSHOT_DIFF = {
  available: true,
  path: DECLARED,
  truncated: false,
  stats: { added: 1, removed: 0 },
  hunks: [{ header: '@@ -1 +1 @@', lines: [{ kind: 'add', text: 'x', newLine: 1 }] }],
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: { get: () => null },
  } as unknown as Response
}

type Route = unknown | ((url: string) => Response | Promise<Response>)

/** Dispatch on the URL pathname; unmatched routes answer 404 like a server without T452/T454. */
function stubFetch(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const pathname = new URL(String(input), 'http://test').pathname
    const route = routes[pathname]
    if (route === undefined) return jsonResponse({ error: 'not found' }, 404)
    if (typeof route === 'function') return (route as (url: string) => Response)(String(input))
    return jsonResponse(route)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function mountDrawer(props: Record<string, unknown> = { declared: DECLARED }) {
  return mount(HistoryDrawer, { props, attachTo: document.body })
}

const mounted: Array<ReturnType<typeof mountDrawer>> = []

function track(wrapper: ReturnType<typeof mountDrawer>): ReturnType<typeof mountDrawer> {
  mounted.push(wrapper)
  return wrapper
}

beforeEach(() => {
  localStorage.clear()
  clearHistoryCache()
  useNotifications().clear()
})

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('HistoryDrawer shell', () => {
  it('renders a closed trigger and makes no network request before the first open', () => {
    const fetchMock = stubFetch({})
    const wrapper = track(mountDrawer())
    const button = wrapper.get('[data-testid="history-button"]')
    expect(button.attributes('aria-label')).toBe('Project history')
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('opens the drawer and closes it from the button, backdrop and Escape', async () => {
    stubFetch({ '/api/history/status': GIT_STATUS })
    const wrapper = track(mountDrawer())
    const button = wrapper.get('[data-testid="history-button"]')

    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-expanded')).toBe('true')
    const drawer = wrapper.get('[data-testid="history-drawer"]')
    expect(drawer.attributes('role')).toBe('dialog')
    expect(drawer.attributes('aria-modal')).toBe('false')

    await wrapper.get('[data-testid="history-drawer-close"]').trigger('click')
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)

    await button.trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="history-drawer-backdrop"]').trigger('click')
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)

    await button.trigger('click')
    await flushPromises()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)
  })

  it('toggles from the Alt+H bus', async () => {
    stubFetch({ '/api/history/status': GIT_STATUS })
    const wrapper = track(mountDrawer())

    toggleHistoryDrawer()
    await flushPromises()
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(true)

    toggleHistoryDrawer()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)
  })

  it('aborts the in-flight status request when the drawer closes', async () => {
    let seen: AbortSignal | null = null
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        seen = init?.signal ?? null
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        })
      }),
    )
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    expect(seen).not.toBeNull()

    await wrapper.get('[data-testid="history-drawer-close"]').trigger('click')
    expect((seen as unknown as AbortSignal).aborted).toBe(true)
  })

  it('cycles the drawer width sm → md → xl from the header toggle', async () => {
    stubFetch({ '/api/history/status': GIT_STATUS })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    const drawer = wrapper.get('[data-testid="history-drawer"]')
    const toggle = wrapper.get('[data-testid="drawer-size-toggle"]')
    expect(drawer.classes()).toContain('w-[480px]')

    await toggle.trigger('click')
    expect(drawer.classes()).toContain('w-1/2')

    await toggle.trigger('click')
    expect(drawer.classes()).toContain('w-[360px]')

    await toggle.trigger('click')
    expect(drawer.classes()).toContain('w-[480px]')
  })
})

describe('HistoryDrawer git tab', () => {
  it('defaults to the Git tab and lists commits with branch status', async () => {
    stubFetch({ '/api/history/status': GIT_STATUS, '/api/history/commits': COMMITS })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="history-tab-git"]').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('[data-testid="history-git-status"]').text()).toContain('main')
    expect(wrapper.find('[data-testid="history-dirty"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="history-branches"]').text()).toContain('main')
    const commits = wrapper.get('[data-testid="history-commits"]')
    expect(commits.text()).toContain('first')
    expect(wrapper.find('[data-testid="history-commit-bbb222"]').exists()).toBe(true)
  })

  it('loads the diff for a selected commit and renders hunk line kinds', async () => {
    const fetchMock = stubFetch({
      '/api/history/status': GIT_STATUS,
      '/api/history/commits': COMMITS,
      '/api/history/diff': DIFF,
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="history-commit-aaa111"]').trigger('click')
    await flushPromises()

    const diffCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).startsWith('/api/history/diff'),
    )
    expect(diffCalls).toHaveLength(1)
    expect(String(diffCalls[0]?.[0])).toContain('to=aaa111')
    expect(String(diffCalls[0]?.[0])).toContain(`declared=${encodeURIComponent(DECLARED)}`)

    const diff = wrapper.get('[data-testid="history-diff"]')
    expect(diff.find('.diff-ctx').exists()).toBe(true)
    expect(diff.find('.diff-del').exists()).toBe(true)
    expect(diff.find('.diff-add').exists()).toBe(true)
    expect(diff.text()).toContain('@@ -1,2 +1,2 @@')
  })

  it('switches tabs without refetching the visited tab', async () => {
    const fetchMock = stubFetch({
      '/api/history/status': GIT_STATUS,
      '/api/history/commits': COMMITS,
      '/api/history/snapshots': EVENTS,
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="history-tab-snapshots"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="history-tab-git"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="history-tab-snapshots"]').trigger('click')
    await flushPromises()

    const calls = (path: string) =>
      fetchMock.mock.calls.filter(([input]) => String(input).startsWith(path)).length
    expect(calls('/api/history/status')).toBe(1)
    expect(calls('/api/history/commits')).toBe(1)
    expect(calls('/api/history/snapshots?')).toBe(1)
  })

  it('shows "No commits yet" for an unborn HEAD', async () => {
    stubFetch({
      '/api/history/status': { ...GIT_STATUS, unborn: true, head: null },
      '/api/history/commits': {
        available: true,
        head: null,
        unborn: true,
        hasMore: false,
        commits: [],
      },
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="history-no-commits"]').text()).toContain('No commits yet')
  })

  it('says when a commit does not touch the file', async () => {
    stubFetch({
      '/api/history/status': GIT_STATUS,
      '/api/history/commits': COMMITS,
      '/api/history/diff': { ...DIFF, empty: true, hunks: [], stats: { added: 0, removed: 0 } },
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="history-commit-aaa111"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="history-diff-empty"]').text()).toContain(
      'This commit does not touch this file',
    )
  })

  it('explains a binary diff instead of rendering hunks', async () => {
    stubFetch({
      '/api/history/status': GIT_STATUS,
      '/api/history/commits': COMMITS,
      '/api/history/diff': { ...DIFF, binary: true, hunks: [] },
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="history-commit-aaa111"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="history-diff"]').text()).toContain('Binary file')
  })

  it('shows an inline error row with retry when the commits request fails', async () => {
    let failures = 1
    const fetchMock = stubFetch({
      '/api/history/status': GIT_STATUS,
      '/api/history/commits': () =>
        failures-- > 0 ? jsonResponse({ error: 'boom' }, 500) : jsonResponse(COMMITS),
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    const error = wrapper.get('[data-testid="history-error"]')
    expect(error.text()).toContain('boom')

    await wrapper.get('[data-testid="history-retry"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="history-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="history-commits"]').text()).toContain('first')
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).startsWith('/api/history/commits')),
    ).toHaveLength(2)
  })
})

describe('HistoryDrawer snapshots tab', () => {
  it('defaults to Snapshots when git is unavailable and lists events with a diff', async () => {
    stubFetch({
      '/api/history/status': SNAPSHOT_STATUS,
      '/api/history/snapshots': EVENTS,
      '/api/history/snapshots/diff': SNAPSHOT_DIFF,
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="history-tab-snapshots"]').attributes('aria-selected')).toBe(
      'true',
    )
    await wrapper.get('[data-testid="history-snapshot-snap1"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="history-diff"]').find('.diff-add').exists()).toBe(true)
  })

  it('explains the git fallback when the project is not a repository', async () => {
    stubFetch({
      '/api/history/status': SNAPSHOT_STATUS,
      '/api/history/snapshots': EVENTS,
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="history-tab-git"]').trigger('click')
    expect(wrapper.get('#history-panel-git').text()).toContain('Git history is not available')
  })

  it('restores a snapshot after confirmation and reports the new snapshot id', async () => {
    window.confirm = vi.fn(() => true)
    const fetchMock = stubFetch({
      '/api/history/status': SNAPSHOT_STATUS,
      '/api/history/snapshots': EVENTS,
      '/api/history/snapshots/restore': { ok: true, path: DECLARED, id: 'snap2', head: 'h2' },
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="history-restore-snap1"]').trigger('click')
    await flushPromises()

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining(DECLARED))
    const restoreCall = fetchMock.mock.calls.find(([input]) =>
      String(input).startsWith('/api/history/snapshots/restore'),
    )
    expect(restoreCall).toBeDefined()
    expect(JSON.parse(String(restoreCall?.[1]?.body))).toEqual({
      id: 'snap1',
      path: DECLARED,
      expectedHead: '',
    })
    const toast = useNotifications().notifications[0]
    expect(toast?.severity).toBe('success')
    expect(toast?.message).toContain('snap2')
  })

  it('shows a restore conflict (409) inline instead of a toast', async () => {
    window.confirm = vi.fn(() => true)
    stubFetch({
      '/api/history/status': SNAPSHOT_STATUS,
      '/api/history/snapshots': EVENTS,
      '/api/history/snapshots/restore': () =>
        jsonResponse({ error: 'head moved', head: 'h9' }, 409),
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="history-restore-snap1"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="history-error"]').text()).toContain('head moved')
    expect(useNotifications().notifications).toHaveLength(0)
  })

  it('names the snapshot limits when the list is empty', async () => {
    stubFetch({
      '/api/history/status': SNAPSHOT_STATUS,
      '/api/history/snapshots': { available: true, events: [], hasMore: false },
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()
    const empty = wrapper.get('[data-testid="history-snapshots-empty"]')
    expect(empty.text()).toContain('external editor')
    expect(empty.text()).toContain('this machine')
  })
})

describe('HistoryDrawer unavailable states', () => {
  it('shows one empty panel when the server has no history endpoints (404)', async () => {
    stubFetch({})
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()

    const empty = wrapper.get('[data-testid="history-empty"]')
    expect(empty.text()).toContain('does not expose the history endpoints')
    expect(wrapper.find('[data-testid="history-tab-git"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="history-error"]').exists()).toBe(false)
  })

  it('shows the reason when history is disabled', async () => {
    stubFetch({ '/api/history/status': { available: true, mode: 'off' } })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="history-empty"]').text()).toContain('MT_HISTORY=off')
  })

  it('shows a retry row when the status request fails', async () => {
    let failures = 1
    stubFetch({
      '/api/history/status': () =>
        failures-- > 0 ? jsonResponse({ error: 'kaboom' }, 500) : jsonResponse(GIT_STATUS),
      '/api/history/commits': COMMITS,
    })
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="history-error"]').text()).toContain('kaboom')

    await wrapper.get('[data-testid="history-retry"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="history-error"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="history-tab-git"]').attributes('aria-selected')).toBe('true')
  })
})
