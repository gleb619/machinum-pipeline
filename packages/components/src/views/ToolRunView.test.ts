import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolRunResult } from '../lib/api'
import ToolRunView from './ToolRunView.vue'

const RESULT: ToolRunResult = {
  id: 'tool-1234',
  toolName: 'upper',
  pipelineId: 'tools-pipeline',
  output: { id: 'ex-1', variables: [{ name: 'item', value: 'HELLO' }] },
  durationMs: 12,
  logs: ['2026-01-01T00:00:00.000Z [INFO] upper invoked'],
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ToolRunView', () => {
  it('renders the tool, pipeline, duration, input and output JSON', () => {
    const wrapper = mount(ToolRunView, {
      props: { result: RESULT, input: { item: 'hello', meta: { chapterId: 'c1' } } },
    })

    const view = wrapper.get('[data-testid="tool-run-view"]')
    expect(view.text()).toContain('upper')
    expect(view.text()).toContain('tools-pipeline')
    expect(wrapper.get('[data-testid="tool-run-duration"]').text()).toBe('12ms')

    const input = JSON.parse(wrapper.get('[data-testid="tool-run-input"]').text()) as unknown
    expect(input).toEqual({ item: 'hello', meta: { chapterId: 'c1' } })
    const output = JSON.parse(wrapper.get('[data-testid="tool-run-output"]').text()) as unknown
    expect(output).toEqual(RESULT.output)
    expect(wrapper.get('[data-testid="tool-run-logs"]').text()).toContain('upper invoked')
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
})
