import { flushPromises, mount } from '@vue/test-utils'
import { Pane } from 'splitpanes'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { fetchInspect, runInstall } from './lib/chrome-api'
import EditorPane from './panes/EditorPane.vue'

vi.mock('./graph/api', () => ({
  fetchPipelineGraph: vi.fn().mockResolvedValue({
    declared: 'samples/demo.ts',
    pipelines: [
      {
        name: 'demo',
        nodes: [{ id: 'source', kind: 'source', name: 'source', step: '', loc: { line: 1 } }],
        edges: [],
      },
    ],
  }),
}))

vi.mock('./lib/chrome-api', () => ({
  fetchInspect: vi.fn().mockResolvedValue({
    runId: 'abcdef12-3456',
    pipelineId: 'demo',
    state: 'done',
    startedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:05.000Z',
    checkpoint: { stepId: 'source', state: 'done' },
    logTail: ['[INFO] start'],
    deadLetters: [],
    files: ['state.json'],
  }),
  runInstall: vi.fn().mockResolvedValue({ ok: true, message: 'Install script completed' }),
}))

vi.mock('./lib/info-api', () => ({
  fetchInfo: vi.fn().mockResolvedValue({ config: { scripts: { install: 'scripts/install.ts' } } }),
}))

vi.mock('./lib/projects-api', () => ({
  PROJECT_HEADER: 'x-mt-project',
  fetchProjects: vi.fn().mockResolvedValue({
    current: { id: 'sample2', name: 'sample2', root: '/samples/sample2', current: true },
    projects: [
      { id: 'sample1', name: 'sample1', root: '/samples/sample1' },
      { id: 'sample2', name: 'sample2', root: '/samples/sample2', current: true },
    ],
  }),
}))

vi.mock('./lib/api', () => ({
  listPipelines: vi
    .fn()
    .mockResolvedValue([{ path: 'samples/demo.ts', declared: 'samples/demo.ts' }]),
  listRuns: vi.fn().mockResolvedValue([{ id: 'abcdef12-3456', state: 'done' }]),
  listWorkers: vi.fn().mockResolvedValue([]),
  startRun: vi.fn().mockResolvedValue({ runId: 'run-1' }),
  savePipelineSource: vi.fn().mockResolvedValue({
    declared: 'samples/demo.ts',
    path: '/p/samples/demo.ts',
    text: '',
  }),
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

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
}

function tabTitles(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper
    .findAll('[aria-label="Workspace tabs"] [role="tab"]')
    .map((tab) => tab.text().replace('×', '').replace(/\s+/g, ' ').trim())
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('App chrome', () => {
  it('renders the mt wordmark and an optional project selector', async () => {
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('[data-testid="toolbar-logo"]').text()).toBe('mt')
    const select = wrapper.get('[data-testid="project-select"]')
    expect(select.findAll('option')).toHaveLength(2)
    expect((select.element as HTMLSelectElement).value).toBe('sample2')
    wrapper.unmount()
  })

  it('opens the Settings tab and applies a mode change to the toolbar', async () => {
    window.history.replaceState(null, '', '/#/settings')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="settings-view"]').exists()).toBe(true)
    const select = wrapper.get('[data-testid="settings-mode"]')
    await select.setValue('flow')
    await flushPromises()

    expect((wrapper.get('[data-testid="settings-mode"]').element as HTMLSelectElement).value).toBe(
      'flow',
    )
    const stored = JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}')
    expect(stored.mode).toBe('flow')
    wrapper.unmount()
  })

  it('inspects a run from the run detail view', async () => {
    window.history.replaceState(null, '', '/#/runs/abcdef12-3456')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="inspect-button"]').exists()).toBe(false)
    const inspect = wrapper.get('[data-testid="run-detail-inspect"]')
    expect(inspect.attributes('disabled')).toBeUndefined()
    await inspect.trigger('click')
    await flushPromises()

    expect(vi.mocked(fetchInspect)).toHaveBeenCalledWith('abcdef12-3456')
    expect(wrapper.find('[data-testid="run-detail-inspect-panel"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('drops the install action from the workspace header', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="install-button"]').exists()).toBe(false)
    expect(vi.mocked(runInstall)).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('opens the annotation registry view from the Annotations route', async () => {
    window.history.replaceState(null, '', '/#/annotations')
    const wrapper = mount(App)
    await flushPromises()

    expect(
      wrapper.get('[aria-label="Workspace tabs"] [role="tab"][aria-selected="true"]').text(),
    ).toContain('Annotations')
    expect(window.location.hash).toBe('#/annotations')
    expect(wrapper.find('[data-testid="annotation-registry"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('marks a dirty editor tab and guards unload', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    wrapper.findComponent(EditorPane).vm.$emit('dirty-change', true)
    await flushPromises()
    expect(wrapper.find('[data-testid="tabstrip-dirty-pipeline-samples-demo-ts"]').exists()).toBe(
      true,
    )

    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    wrapper.unmount()
  })

  it('closes other tabs from the tab menu', async () => {
    window.history.replaceState(null, '', '/#/runs')
    const wrapper = mount(App)
    await flushPromises()
    await wrapper.get('[data-testid="tabstrip-menu-button"]').trigger('click')
    await wrapper.get('[data-testid="tabstrip-menu-close-others"]').trigger('click')
    await flushPromises()

    expect(tabTitles(wrapper)).toEqual(['Runs'])
    wrapper.unmount()
  })
  it('shows the workspace header only on document tabs, never on screens', async () => {
    window.history.replaceState(null, '', '/#/pipelines')
    const views = mount(App)
    await flushPromises()
    expect(views.find('[data-testid="workspace-header"]').exists()).toBe(false)
    views.unmount()

    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const editor = mount(App)
    await flushPromises()
    expect(editor.find('[data-testid="workspace-header"]').exists()).toBe(true)
    editor.unmount()
  })
})
