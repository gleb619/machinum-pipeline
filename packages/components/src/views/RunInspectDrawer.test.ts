import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InspectDocument } from '../lib/chrome-api'
import type { PipelineExplanation } from '../lib/explain-api'
import RunInspectDrawer from './RunInspectDrawer.vue'

const DOC: InspectDocument = {
  runId: 'abcdef12-3456-7890',
  pipelineId: 'demo-pipe',
  pipelineFile: 'pipelines/demo.ts',
  state: 'paused',
  startedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:08.000Z',
  checkpoint: {
    stepId: 'demo#1',
    state: 'done',
    children: [{ stepId: 'demo#2', state: 'paused' }],
  },
  logTail: ['[INFO] start', '[ERROR] boom'],
  deadLetters: [],
  files: ['run.log'],
  debug: {
    runId: 'abcdef12-3456-7890',
    pipelineId: 'demo-pipe',
    stepIndex: 2,
    step: 'tool',
    before: { id: 'before', item: { text: 'in' }, meta: {}, variables: [] },
    after: { id: 'after', item: { text: 'out' }, meta: {}, variables: [] },
    at: '2026-01-01T00:00:07.000Z',
  },
}

const EXPLANATION: PipelineExplanation = {
  schemaVersion: 1,
  command: 'explain',
  file: 'pipelines/demo.ts',
  project: { name: 'demo', root: '/demo' },
  runnable: {
    kind: 'pipeline',
    id: 'demo',
    pipelineCount: 1,
    pipelines: [
      {
        id: 'demo',
        retry: { max: 3, backoffMs: 100, strategy: 'exponential' },
        onError: 'fail',
        stepCount: 1,
        steps: [
          {
            index: 1,
            type: 'tool',
            name: 'wordCounter',
            stepIdName: 'word-counter',
            stepIdPattern: 'tool-word-counter-1',
            description: 'Counts words per chapter.',
            cardinality: '1 → 1',
          },
        ],
      },
    ],
  },
  defaults: {
    retry: { max: 3, backoffMs: 100, strategy: 'exponential' },
    onError: 'fail',
    concurrency: 4,
  },
  defaultsNote: 'Defaults come from mt.json.',
  warnings: [],
}

function stubExplain(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ declared: 'pipelines/demo.ts', explanation: EXPLANATION }),
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  stubExplain()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
})

function mountDrawer(overrides: Record<string, unknown> = {}) {
  return mount(RunInspectDrawer, {
    props: { doc: DOC, ...overrides },
  })
}

describe('RunInspectDrawer', () => {
  it('titles the drawer Inspect and renders explain plus runtime', async () => {
    const wrapper = mountDrawer()
    await flushPromises()

    expect(wrapper.get('[data-testid="run-inspect-title"]').text()).toBe('Inspect')
    const markdown = wrapper.get('[data-testid="markdown-log"]').text()
    expect(markdown).toContain('Run explain & inspect — abcdef12')
    expect(markdown).toContain('Pipeline: demo-pipe')
    expect(markdown).toContain('Pipeline explanation')
    expect(markdown).toContain('Counts words per chapter.')
    expect(markdown).toContain('Step 1 — demo#1')
    expect(markdown).toContain('Input (before)')
    expect(markdown).toContain('before')
    expect(markdown).toContain('after')
    wrapper.unmount()
  })

  it('keeps dead letters and the merged log tail out of the report', async () => {
    const wrapper = mountDrawer()
    await flushPromises()

    const markdown = wrapper.get('[data-testid="markdown-log"]').text()
    expect(markdown).not.toContain('Dead letters')
    expect(markdown).not.toContain('Log tail')
    expect(markdown).not.toContain('[ERROR] boom')
    wrapper.unmount()
  })

  it('degrades to runtime only when the explanation fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('HTTP 500')))
    const wrapper = mountDrawer()
    await flushPromises()

    const markdown = wrapper.get('[data-testid="markdown-log"]').text()
    expect(markdown).toContain('Pipeline explanation unavailable: HTTP 500')
    expect(markdown).toContain('Step 1 — demo#1')
    expect(wrapper.find('[data-testid="run-inspect-empty"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('fetches the explanation for the run pipeline file', async () => {
    const fetchMock = stubExplain()
    const wrapper = mountDrawer()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/api/pipelines/explain?declared=pipelines%2Fdemo.ts')
    wrapper.unmount()
  })

  it('mounting is opening: a remount renders again and loads the explanation afresh', async () => {
    const wrapper = mountDrawer()
    await flushPromises()
    expect(wrapper.find('[data-testid="run-inspect-drawer"]').exists()).toBe(true)

    // RunDetailView keeps the drawer behind `v-if` and keys it (T469): closing is an unmount, so a
    // reopen is a new instance that fetches its own model.
    wrapper.unmount()
    const fetchMock = stubExplain()
    const reopened = mountDrawer()
    await flushPromises()

    expect(reopened.find('[data-testid="run-inspect-drawer"]').exists()).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    reopened.unmount()
  })

  it('closes through the button, the backdrop and Escape', async () => {
    const wrapper = mountDrawer()
    await flushPromises()

    await wrapper.get('[data-testid="run-inspect-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)

    const backdrop = wrapper.get('[data-testid="run-inspect-drawer"] > div')
    await backdrop.trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(2)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(3)
    wrapper.unmount()
  })

  it('copies the inspect Markdown and reports the acknowledgement', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const wrapper = mountDrawer()
    await flushPromises()

    await wrapper.get('[data-testid="run-inspect-copy"]').trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledTimes(1)
    const text = String(writeText.mock.calls[0]?.[0])
    expect(text).toContain('# Run explain')
    expect(wrapper.text()).toContain('Copied')
    wrapper.unmount()
  })

  it('shows an empty state before the run document loads', async () => {
    const wrapper = mountDrawer({ doc: null })
    await flushPromises()
    expect(wrapper.get('[data-testid="run-inspect-empty"]').text()).toContain('not loaded')
    expect(wrapper.find('[data-testid="markdown-log"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
