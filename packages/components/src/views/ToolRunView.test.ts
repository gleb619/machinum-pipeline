import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolRunRequest, ToolRunResult } from '../lib/api'
import { readCachedToolRun, readToolRunRequest, rememberToolRun } from '../lib/tool-run-cache'
import ToolRunView from './ToolRunView.vue'

const runToolMock = vi.hoisted(() => vi.fn())

// The view only needs `runTool` at runtime; `ToolRunResult` above is a type-only import.
vi.mock('../lib/api', () => ({ runTool: runToolMock }))

const RESULT: ToolRunResult = {
  id: 'tool-1234',
  toolName: 'upper',
  pipelineId: 'tools-pipeline',
  toolVersion: '1.2.3',
  output: { id: 'ex-1', variables: [{ name: 'item', value: 'HELLO' }] },
  durationMs: 12,
  inputBytes: 41,
  outputBytes: 64,
  logCount: 1,
  logs: ['2026-01-01T00:00:00.000Z [INFO] upper invoked'],
}

const INPUT = { item: 'hello', meta: { chapterId: 'c1' } }

const REQUEST: ToolRunRequest = {
  declared: 'samples/demo.ts',
  toolName: 'upper',
  input: INPUT,
}

const FRESH: ToolRunResult = {
  ...RESULT,
  id: 'tool-fresh',
  output: { id: 'ex-2', variables: [{ name: 'item', value: 'FRESH' }] },
  durationMs: 7,
}

const OLD: ToolRunResult = {
  ...RESULT,
  id: 'tool-old',
  durationMs: 5,
  output: { id: 'ex-0b', variables: [{ name: 'item', value: 'OLD' }] },
}

const OLDER: ToolRunResult = {
  ...RESULT,
  id: 'tool-older',
  durationMs: 4,
  output: { id: 'ex-0a', variables: [{ name: 'item', value: 'OLDER' }] },
}

beforeEach(() => {
  localStorage.clear()
  runToolMock.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ToolRunView', () => {
  it('renders the tool, pipeline, duration, metrics, input and the merged result JSON', async () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })

    const view = wrapper.get('[data-testid="tool-run-view"]')
    expect(view.text()).toContain('upper')
    expect(view.text()).toContain('tools-pipeline')
    expect(wrapper.get('[data-testid="tool-run-duration"]').text()).toBe('12ms')
    expect(wrapper.get('[data-testid="tool-run-version"]').text()).toBe('v1.2.3')
    expect(wrapper.get('[data-testid="tool-run-bytes"]').text()).toBe('41 B in · 64 B out')
    expect(wrapper.get('[data-testid="tool-run-log-count"]').text()).toBe('1 logs')

    // The input stays available as raw JSON (copy source) in every mode.
    const input = JSON.parse(wrapper.get('[data-testid="tool-run-input"]').text()) as unknown
    expect(input).toEqual(INPUT)

    await wrapper.get('[data-testid="tool-run-mode-raw"]').trigger('click')
    const merged = JSON.parse(wrapper.get('[data-testid="tool-run-value-content"]').text()) as {
      input: unknown
      output: unknown
    }
    expect(merged.input).toEqual(INPUT)
    expect(merged.output).toEqual(RESULT.output)
    expect(wrapper.get('[data-testid="tool-run-logs"]').text()).toContain('upper invoked')
  })

  it('defaults to Diff and switches to the shared Pretty and Raw modes', async () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })

    expect(wrapper.get('[data-testid="tool-run-mode-diff"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.find('[data-testid="tool-run-mode-tree"]').exists()).toBe(false)
    // No previous call yet: diff marks the whole run as added.
    const rows = wrapper.findAll('[data-testid="tool-run-value-diff-row"]')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.attributes('data-diff-kind') === 'added')).toBe(true)
    expect(wrapper.get('[data-testid="tool-run-output"]').text()).toContain('ex-1')

    await wrapper.get('[data-testid="tool-run-mode-pretty"]').trigger('click')
    expect(wrapper.get('[data-testid="tool-run-mode-pretty"]').attributes('aria-pressed')).toBe(
      'true',
    )
    const tree = wrapper.get('[data-testid="tool-run-output"]').get('[data-testid="json-tree"]')
    expect(tree.text()).toContain('input')
    expect(tree.text()).toContain('output')
    expect(tree.text()).toContain('ex-1')

    await wrapper.get('[data-testid="tool-run-mode-raw"]').trigger('click')
    expect(wrapper.get('[data-testid="tool-run-mode-raw"]').attributes('aria-pressed')).toBe('true')
    expect(
      wrapper
        .get('[data-testid="tool-run-output"]')
        .find('[data-testid="value-view-raw"]')
        .exists(),
    ).toBe(true)
  })

  it('keeps the raw input mirror available regardless of the selected mode', async () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })
    await wrapper.get('[data-testid="tool-run-mode-raw"]').trigger('click')

    const input = wrapper.get('[data-testid="tool-run-input"]')
    expect(input.attributes('data-mode')).toBe('raw')
    expect(JSON.parse(input.text())).toEqual(INPUT)
    expect(wrapper.get('[data-testid="tool-run-input-details"]').text()).toContain('Input exchange')
  })

  it('drops the page header in compact mode but keeps the viewer and modes', () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT, compact: true } })

    expect(wrapper.find('[data-testid="tool-run-duration"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tool-run-version"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tool-run-output"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tool-run-mode-diff"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="tool-run-view"]').text()).toContain('Output exchange')
  })

  it('copies the output JSON through the clipboard and acks with a toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: { item: 'hello' } } })

    await wrapper.get('[data-testid="tool-run-copy"]').trigger('click')

    expect(writeText).toHaveBeenCalledWith(JSON.stringify(RESULT.output, null, 2))
    expect(wrapper.emitted('toast')).toEqual([['Copied to clipboard']])
  })

  it('reports an unavailable clipboard instead of throwing', async () => {
    vi.stubGlobal('navigator', {})
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: null } })

    await wrapper.get('[data-testid="tool-run-copy-input"]').trigger('click')

    expect(wrapper.emitted('toast')).toEqual([['Clipboard unavailable']])
  })

  it('renders an empty state when the in-memory result is gone', () => {
    const wrapper = mount(ToolRunView, { props: { result: null } })

    expect(wrapper.get('[data-testid="tool-run-view"]').text()).toContain('no longer in memory')
    expect(wrapper.find('[data-testid="tool-run-output"]').exists()).toBe(false)
  })

  it('offers Again at the very end, which asks the parent to reopen the form', async () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })
    const view = wrapper.get('[data-testid="tool-run-view"]')
    const last = [...(view.element as HTMLElement).children].at(-1) as HTMLElement
    expect(last.querySelector('[data-testid="tool-run-again"]')).not.toBeNull()

    await wrapper.get('[data-testid="tool-run-again"]').trigger('click')
    expect(wrapper.emitted('again')).toEqual([[]])
    // Again never re-runs by itself: no API call, no result mutation.
    expect(wrapper.find('[data-testid="tool-run-output"]').exists()).toBe(true)
  })

  it('lets the output pane own the remaining height instead of a fixed max-height', () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT, compact: true } })
    const output = wrapper.get('[data-testid="tool-run-output"]')

    expect(output.classes()).toEqual(expect.arrayContaining(['flex-1', 'min-h-0', 'overflow-auto']))
    expect(output.classes()).not.toContain('max-h-64')
    expect(wrapper.get('[data-testid="tool-run-view"]').classes()).toEqual(
      expect.arrayContaining(['h-full', 'min-h-0', 'flex-col']),
    )
  })

  it('recovers a stale run from the local cache without a request prop', () => {
    rememberToolRun(REQUEST, RESULT)
    const wrapper = mount(ToolRunView, { props: { result: null, toolRunId: RESULT.id } })

    expect(wrapper.find('[data-testid="tool-run-empty"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="tool-run-output"]').text()).toContain('ex-1')
    expect(wrapper.get('[data-testid="tool-run-input"]').text()).toContain('hello')
  })

  it('offers a Refresh button for a stale run and aliases the fresh result onto the old id', async () => {
    runToolMock.mockResolvedValue(FRESH)
    const wrapper = mount(ToolRunView, {
      props: { result: null, toolRunId: 'tool-stale', request: REQUEST },
    })

    expect(wrapper.get('[data-testid="tool-run-empty"]').text()).toContain('no longer in memory')
    const button = wrapper.get('[data-testid="tool-run-refresh"]')
    expect(button.attributes('disabled')).toBeUndefined()

    await button.trigger('click')
    await flushPromises()

    expect(runToolMock).toHaveBeenCalledWith(REQUEST)
    expect(wrapper.find('[data-testid="tool-run-empty"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="tool-run-output"]').text()).toContain('ex-2')
    expect(wrapper.emitted('toast')?.at(-1)).toEqual(['Tool upper ran in 7ms'])
    // The fresh run is persisted by its own id, so a later reload can reuse it.
    expect(readToolRunRequest(FRESH.id)).toEqual(REQUEST)
    expect(readCachedToolRun(FRESH.id)?.result.output).toEqual(FRESH.output)
    // ...and the stale tab id now resolves the fresh result instead of the empty state.
    expect(readCachedToolRun('tool-stale')?.id).toBe(FRESH.id)
  })

  it('surfaces a refresh failure inline and leaves the empty state usable', async () => {
    runToolMock.mockRejectedValue(new Error('kaboom'))
    const wrapper = mount(ToolRunView, {
      props: { result: null, toolRunId: 'tool-stale', request: REQUEST },
    })

    await wrapper.get('[data-testid="tool-run-refresh"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="tool-run-refresh-error"]').text()).toBe('kaboom')
    expect(wrapper.get('[data-testid="tool-run-empty"]').text()).toContain('no longer in memory')
    expect(wrapper.get('[data-testid="tool-run-refresh"]').attributes('disabled')).toBeUndefined()
  })

  it('spins and disables the Refresh button while the tool runs', async () => {
    let resolve: (value: ToolRunResult) => void = () => {}
    runToolMock.mockReturnValue(
      new Promise<ToolRunResult>((done) => {
        resolve = done
      }),
    )
    const wrapper = mount(ToolRunView, {
      props: { result: null, toolRunId: 'tool-stale', request: REQUEST },
    })

    await wrapper.get('[data-testid="tool-run-refresh"]').trigger('click')
    const button = wrapper.get('[data-testid="tool-run-refresh"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.text()).toContain('Refreshing')

    resolve(FRESH)
    await flushPromises()
    expect(wrapper.get('[data-testid="tool-run-output"]').text()).toContain('ex-2')
  })

  it('says the request was not saved when no request is recoverable', () => {
    const wrapper = mount(ToolRunView, { props: { result: null, toolRunId: 'tool-unknown' } })

    expect(wrapper.find('[data-testid="tool-run-refresh"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="tool-run-empty"]').text()).toContain('cannot be refreshed')
  })

  it('hides Again in compact mode but keeps the footer action in the standalone tab', () => {
    const drawer = mount(ToolRunView, {
      props: { result: RESULT, input: INPUT, compact: true },
    })
    const tab = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })

    expect(drawer.find('[data-testid="tool-run-again"]').exists()).toBe(false)
    expect(tab.find('[data-testid="tool-run-again"]').exists()).toBe(true)
  })

  it('lists cached calls newest-first, marks the current run and picks a baseline', async () => {
    rememberToolRun(REQUEST, OLDER)
    rememberToolRun(REQUEST, OLD)
    rememberToolRun(REQUEST, RESULT)

    const wrapper = mount(ToolRunView, {
      props: { result: RESULT, input: INPUT, request: REQUEST },
    })

    expect(wrapper.get('[data-testid="tool-run-history-summary"]').text()).toContain('3 calls')
    const current = wrapper.get(`[data-testid="tool-run-history-${RESULT.id}"]`)
    expect(current.attributes('disabled')).toBeDefined()
    expect(current.find('[data-testid="tool-run-history-current"]').exists()).toBe(true)

    // Default baseline = the newest call that is not the current one.
    expect(
      wrapper.get(`[data-testid="tool-run-history-${OLD.id}"]`).attributes('aria-pressed'),
    ).toBe('true')
    expect(
      wrapper
        .get(`[data-testid="tool-run-history-${OLD.id}"]`)
        .find('[data-testid="tool-run-history-base"]')
        .exists(),
    ).toBe(true)
    // Diff compares output.id ex-0b -> ex-1 and hides the unchanged input.
    const output = wrapper.get('[data-testid="tool-run-output"]')
    expect(output.text()).toContain('ex-1')
    expect(output.text()).toContain('ex-0b')
    expect(output.text()).not.toContain('hello')

    // Pick an older call as the baseline, then pick it again to restore the default.
    await wrapper.get(`[data-testid="tool-run-history-${OLDER.id}"]`).trigger('click')
    const older = wrapper.get(`[data-testid="tool-run-history-${OLDER.id}"]`)
    expect(older.attributes('aria-pressed')).toBe('true')
    expect(older.find('[data-testid="tool-run-history-base"]').exists()).toBe(true)
    expect(
      wrapper.get(`[data-testid="tool-run-history-${OLD.id}"]`).attributes('aria-pressed'),
    ).toBe('false')

    await wrapper.get(`[data-testid="tool-run-history-${OLDER.id}"]`).trigger('click')
    expect(
      wrapper.get(`[data-testid="tool-run-history-${OLD.id}"]`).attributes('aria-pressed'),
    ).toBe('true')
  })

  it('collapses the history list and says when there are no previous calls', async () => {
    const empty = mount(ToolRunView, { props: { result: RESULT, input: INPUT, request: REQUEST } })
    expect(empty.get('[data-testid="tool-run-history-summary"]').text()).toContain('0 calls')
    expect(empty.get('[data-testid="tool-run-history-empty"]').text()).toBe('No previous calls.')

    rememberToolRun(REQUEST, OLD)
    const wrapper = mount(ToolRunView, {
      props: { result: RESULT, input: INPUT, request: REQUEST },
    })
    expect(wrapper.find('[data-testid="tool-run-history-list"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="tool-run-history-toggle"]').attributes('aria-expanded')).toBe(
      'true',
    )

    await wrapper.get('[data-testid="tool-run-history-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="tool-run-history-list"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="tool-run-history-toggle"]').attributes('aria-expanded')).toBe(
      'false',
    )

    await wrapper.get('[data-testid="tool-run-history-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="tool-run-history-list"]').exists()).toBe(true)
  })

  it('persists the selected view mode through the tool-run surface', async () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })
    await wrapper.get('[data-testid="tool-run-mode-raw"]').trigger('click')

    expect(localStorage.getItem('mt-view-mode:tool-run')).toBe('raw')
  })

  it('renders no literal \\u escape in any label or title', () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })
    const html = wrapper.html()
    expect(html).not.toMatch(/\\u[0-9a-fA-F]{4}/)
  })
})
