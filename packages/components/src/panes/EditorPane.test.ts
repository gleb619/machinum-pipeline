import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import EditorPane from './EditorPane.vue'
import { EDITOR_TEXT } from './editor-text'
import { THEME_ATTRIBUTE } from './editor-theme'
import { fetchSource } from './source'
import type { EditorPaneHandle } from './types'

const mocks = vi.hoisted(() => ({ revealLine: vi.fn() }))

vi.mock('./source', () => ({ fetchSource: vi.fn() }))

vi.mock('./PipelineCodeEditor.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    __esModule: true,
    default: defineComponent({
      name: 'PipelineCodeEditor',
      props: {
        value: { type: String, required: true },
        theme: { type: String, required: true },
      },
      setup(props, { expose }) {
        expose({ revealLine: mocks.revealLine })
        return () =>
          h('div', { 'data-testid': 'code-editor', 'data-theme': props.theme }, props.value)
      },
    }),
  }
})

const fetchMock = vi.mocked(fetchSource)

function sourceText(text: string) {
  return { declared: 'pipelines/a.ts', path: '/project/pipelines/a.ts', text }
}

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock.mockReset()
  mocks.revealLine.mockReset()
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
})

afterEach(() => {
  vi.useRealTimers()
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
})

describe('EditorPane', () => {
  it('shows the loading state immediately', () => {
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })
    expect(wrapper.get('[role="status"]').text()).toBe(EDITOR_TEXT.loading)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('debounces the first load by 500 ms after the tab becomes active', async () => {
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    mount(EditorPane, { props: { declared: 'pipelines/a.ts', active: true } })

    await vi.advanceTimersByTimeAsync(499)
    expect(fetchMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('pipelines/a.ts')
  })

  it('never fetches while the tab is inactive', async () => {
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, {
      props: { declared: 'pipelines/a.ts', active: false },
    })

    await vi.advanceTimersByTimeAsync(2000)
    expect(fetchMock).not.toHaveBeenCalled()

    await wrapper.setProps({ active: true })
    await vi.advanceTimersByTimeAsync(500)
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('loads once per pipeline tab and does not refetch on re-activation', async () => {
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })

    await vi.advanceTimersByTimeAsync(500)
    await settle()

    await wrapper.setProps({ active: false })
    await wrapper.setProps({ active: true })
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('loads a new source when the tab id changes', async () => {
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })

    await vi.advanceTimersByTimeAsync(500)
    await settle()

    await wrapper.setProps({ declared: 'pipelines/b.ts' })
    await vi.advanceTimersByTimeAsync(500)
    await settle()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenLastCalledWith('pipelines/b.ts')
  })

  it('hands the source text to Monaco with the light theme by default', async () => {
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })

    await vi.advanceTimersByTimeAsync(500)
    await settle()

    const editor = wrapper.get('[data-testid="code-editor"]')
    expect(editor.text()).toContain('definePipeline()')
    expect(editor.attributes('data-theme')).toBe('vs')
  })

  it('starts dark when html[data-theme=dark] is set', async () => {
    document.documentElement.dataset.theme = 'dark'
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })

    await vi.advanceTimersByTimeAsync(500)
    await settle()

    expect(wrapper.get('[data-testid="code-editor"]').attributes('data-theme')).toBe('vs-dark')
  })

  it('re-applies the theme when the document theme changes', async () => {
    vi.useRealTimers()
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(wrapper.find('[data-testid="code-editor"]').exists()).toBe(true))
    expect(wrapper.get('[data-testid="code-editor"]').attributes('data-theme')).toBe('vs')

    document.documentElement.dataset.theme = 'dark'
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="code-editor"]').attributes('data-theme')).toBe('vs-dark'),
    )
  })

  it('shows the server error and loads again from the retry link', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Pipeline not declared: pipelines/a.ts'))
    fetchMock.mockResolvedValueOnce(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })

    await vi.advanceTimersByTimeAsync(500)
    await settle()

    expect(wrapper.get('[role="alert"]').text()).toContain('Pipeline not declared: pipelines/a.ts')

    await wrapper.get('[role="alert"] button').trigger('click')
    await settle()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="code-editor"]').text()).toContain('definePipeline()')
  })

  it('queues revealLine until Monaco is ready, then delegates immediately', async () => {
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })
    const pane = wrapper.vm as unknown as EditorPaneHandle

    pane.revealLine(12)
    expect(mocks.revealLine).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(500)
    await settle()
    expect(mocks.revealLine).toHaveBeenCalledWith(12)

    pane.revealLine(4)
    expect(mocks.revealLine).toHaveBeenLastCalledWith(4)
  })
})
