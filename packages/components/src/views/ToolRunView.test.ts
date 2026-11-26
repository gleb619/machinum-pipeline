import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolRunResult } from '../lib/api'
import ToolRunView from './ToolRunView.vue'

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

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ToolRunView', () => {
  it('renders the tool, pipeline, duration, metrics, input and output JSON', () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })

    const view = wrapper.get('[data-testid="tool-run-view"]')
    expect(view.text()).toContain('upper')
    expect(view.text()).toContain('tools-pipeline')
    expect(wrapper.get('[data-testid="tool-run-duration"]').text()).toBe('12ms')
    expect(wrapper.get('[data-testid="tool-run-version"]').text()).toBe('v1.2.3')
    expect(wrapper.get('[data-testid="tool-run-bytes"]').text()).toBe('41 B in · 64 B out')
    expect(wrapper.get('[data-testid="tool-run-log-count"]').text()).toBe('1 logs')

    const input = JSON.parse(wrapper.get('[data-testid="tool-run-input"]').text()) as unknown
    expect(input).toEqual(INPUT)
    const output = JSON.parse(wrapper.get('[data-testid="tool-run-output"]').text()) as unknown
    expect(output).toEqual(RESULT.output)
    expect(wrapper.get('[data-testid="tool-run-logs"]').text()).toContain('upper invoked')
  })

  it('starts in raw mode and switches to the semantic Pretty and Tree views', async () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })

    const output = () => wrapper.get('[data-testid="tool-run-output"]')
    expect(output().attributes('data-mode')).toBe('raw')
    expect(output().find('[data-testid="json-tree"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="tool-run-mode-raw"]').attributes('aria-pressed')).toBe('true')

    await wrapper.get('[data-testid="tool-run-mode-pretty"]').trigger('click')
    expect(output().attributes('data-mode')).toBe('pretty')
    expect(wrapper.get('[data-testid="tool-run-mode-pretty"]').attributes('aria-pressed')).toBe(
      'true',
    )
    // Pretty is a semantic view: <dl> for objects, <ol> for arrays, typed leaves.
    const pretty = output().get('[data-testid="json-pretty"]')
    expect(pretty.text()).toContain('ex-1')
    expect(pretty.find('[data-testid="json-pretty-object"]').exists()).toBe(true)
    expect(pretty.findAll('[data-testid="json-pretty-key"]').length).toBeGreaterThanOrEqual(2)
    const leaves = pretty.findAll('[data-testid="json-pretty-value"]')
    expect(leaves.some((leaf) => leaf.classes().includes('text-emerald-700'))).toBe(true)
    expect(leaves.some((leaf) => leaf.attributes('data-kind') === 'string')).toBe(true)

    await wrapper.get('[data-testid="tool-run-mode-tree"]').trigger('click')
    expect(output().attributes('data-mode')).toBe('tree')
    const tree = output().get('[data-testid="json-tree"]')
    expect(tree.text()).toContain('ex-1')
    expect(tree.text()).toContain('variables')
    expect(output().find('[data-testid="json-tree-row"]').exists()).toBe(true)
  })

  it('keeps the input pane in step with the selected mode', async () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })
    await wrapper.get('[data-testid="tool-run-mode-tree"]').trigger('click')

    const input = wrapper.get('[data-testid="tool-run-input"]')
    expect(input.attributes('data-mode')).toBe('tree')
    expect(input.text()).toContain('chapterId')
    expect(input.text()).toContain('c1')
  })

  it('drops the page header in compact mode but keeps panes and modes', () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT, compact: true } })

    expect(wrapper.find('[data-testid="tool-run-duration"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tool-run-version"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tool-run-output"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tool-run-modes"]').exists()).toBe(true)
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

  it('renders no literal \\u escape in any label or title', () => {
    const wrapper = mount(ToolRunView, { props: { result: RESULT, input: INPUT } })
    const html = wrapper.html()
    expect(html).not.toMatch(/\\u[0-9a-fA-F]{4}/)
  })
})
