import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import EditorPane from './EditorPane.vue'
import { EDITOR_TEXT } from './editor-text'
import { THEME_ATTRIBUTE } from './editor-theme'
import { fetchSource } from './source'
import type { EditorPaneHandle } from './types'

const mocks = vi.hoisted(() => ({
  revealLine: vi.fn(),
  focus: vi.fn(),
  format: vi.fn(),
  find: vi.fn(),
  nextMarker: vi.fn(),
  savePipelineSource: vi.fn(),
}))

vi.mock('./source', () => ({ fetchSource: vi.fn() }))
vi.mock('../lib/api', () => ({ savePipelineSource: mocks.savePipelineSource }))

vi.mock('./PipelineCodeEditor.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    __esModule: true,
    default: defineComponent({
      name: 'PipelineCodeEditor',
      props: {
        value: { type: String, required: true },
        theme: { type: String, required: true },
        dirty: { type: Boolean, default: false },
      },
      emits: ['update:value', 'change', 'save', 'markers'],
      setup(props, { expose }) {
        expose({
          revealLine: mocks.revealLine,
          focus: mocks.focus,
          format: mocks.format,
          find: mocks.find,
          nextMarker: mocks.nextMarker,
        })
        return () =>
          h(
            'div',
            {
              'data-testid': 'editor-code',
              'data-theme': props.theme,
              'data-dirty': String(props.dirty),
            },
            props.value,
          )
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

async function loaded(text = 'definePipeline()', props: Record<string, unknown> = {}) {
  fetchMock.mockResolvedValue(sourceText(text))
  const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts', ...props } })
  await vi.advanceTimersByTimeAsync(500)
  await settle()
  return wrapper
}

function child(wrapper: Awaited<ReturnType<typeof loaded>>) {
  return wrapper.findComponent({ name: 'PipelineCodeEditor' })
}

/** The pane handle the workspace header reads (`footer` snapshot + actions). */
function handle(wrapper: { vm: unknown }): EditorPaneHandle {
  return wrapper.vm as unknown as EditorPaneHandle
}

async function edit(wrapper: Awaited<ReturnType<typeof loaded>>, text: string): Promise<void> {
  child(wrapper).vm.$emit('update:value', text)
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock.mockReset()
  for (const mock of Object.values(mocks)) mock.mockReset()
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
    expect(handle(wrapper).footer.disabled).toBe(true)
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
    const wrapper = await loaded()

    const editor = wrapper.get('[data-testid="editor-code"]')
    expect(editor.text()).toContain('definePipeline()')
    expect(editor.attributes('data-theme')).toBe('vs')
  })

  it('starts dark when html[data-theme=dark] is set', async () => {
    document.documentElement.dataset.theme = 'dark'
    const wrapper = await loaded()

    expect(wrapper.get('[data-testid="editor-code"]').attributes('data-theme')).toBe('vs-dark')
  })

  it('re-applies the theme when the document theme changes', async () => {
    vi.useRealTimers()
    fetchMock.mockResolvedValue(sourceText('definePipeline()'))
    const wrapper = mount(EditorPane, { props: { declared: 'pipelines/a.ts' } })

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(wrapper.find('[data-testid="editor-code"]').exists()).toBe(true))
    expect(wrapper.get('[data-testid="editor-code"]').attributes('data-theme')).toBe('vs')

    document.documentElement.dataset.theme = 'dark'
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="editor-code"]').attributes('data-theme')).toBe('vs-dark'),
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
    expect(wrapper.get('[data-testid="editor-code"]').text()).toContain('definePipeline()')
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

  it('tracks edits as dirty and emits change/dirty-change', async () => {
    const wrapper = await loaded('before')
    expect(handle(wrapper).footer.dirty).toBe(false)

    await edit(wrapper, 'after')

    expect(handle(wrapper).footer.dirty).toBe(true)
    expect(wrapper.get('[data-testid="editor-code"]').attributes('data-dirty')).toBe('true')
    expect(wrapper.emitted('change')).toEqual([['after']])
    expect(wrapper.emitted('dirty-change')).toContainEqual([true])
  })

  it('saves through PUT and marks the buffer clean', async () => {
    const wrapper = await loaded('before')
    mocks.savePipelineSource.mockResolvedValue(sourceText('after'))
    await edit(wrapper, 'after')

    await handle(wrapper).save()
    await settle()

    expect(mocks.savePipelineSource).toHaveBeenCalledWith('pipelines/a.ts', 'after')
    expect(handle(wrapper).footer.dirty).toBe(false)
    expect(wrapper.get('[data-testid="editor-code"]').text()).toBe('after')
  })

  it('surfaces a failed save in the footer and as a toast', async () => {
    const wrapper = await loaded('before')
    mocks.savePipelineSource.mockRejectedValue(new Error('disk full'))
    await edit(wrapper, 'after')

    await handle(wrapper).save()
    await settle()

    expect(handle(wrapper).footer.error).toBe('disk full')
    expect(wrapper.emitted('toast')).toEqual([[`Error: ${EDITOR_TEXT.saveFailed}: disk full`]])
    expect(handle(wrapper).footer.dirty).toBe(true)
  })

  it('reverts the buffer to the last saved text', async () => {
    const wrapper = await loaded('before')
    await edit(wrapper, 'after')

    handle(wrapper).revert()
    await settle()

    expect(wrapper.get('[data-testid="editor-code"]').text()).toBe('before')
    expect(handle(wrapper).footer.dirty).toBe(false)
  })

  it('routes Ctrl/Cmd+S from Monaco to the same save path', async () => {
    const wrapper = await loaded('before')
    mocks.savePipelineSource.mockResolvedValue(sourceText('after'))
    await edit(wrapper, 'after')

    child(wrapper).vm.$emit('save')
    await settle()

    expect(mocks.savePipelineSource).toHaveBeenCalledWith('pipelines/a.ts', 'after')
  })

  it('runs footer editor actions and shows Monaco marker count', async () => {
    const wrapper = await loaded()
    child(wrapper).vm.$emit('markers', 3)
    await settle()

    expect(handle(wrapper).footer.problems).toBe(3)

    handle(wrapper).format()
    handle(wrapper).find()
    handle(wrapper).problems()

    expect(mocks.format).toHaveBeenCalledTimes(1)
    expect(mocks.find).toHaveBeenCalledTimes(1)
    expect(mocks.nextMarker).toHaveBeenCalledTimes(1)
  })

  it('autosaves 5 s after the last edit when delay-5s is selected', async () => {
    const wrapper = await loaded('before', { autosave: 'delay-5s' })
    mocks.savePipelineSource.mockResolvedValue(sourceText('after'))
    await edit(wrapper, 'after')

    await vi.advanceTimersByTimeAsync(4_999)
    expect(mocks.savePipelineSource).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(mocks.savePipelineSource).toHaveBeenCalledWith('pipelines/a.ts', 'after')
    expect(handle(wrapper).footer.dirty).toBe(false)
  })

  it('restarts the 5 s debounce on every edit', async () => {
    const wrapper = await loaded('before', { autosave: 'delay-5s' })
    mocks.savePipelineSource.mockResolvedValue(sourceText('second'))
    await edit(wrapper, 'first')
    await vi.advanceTimersByTimeAsync(4_000)
    await edit(wrapper, 'second')
    await vi.advanceTimersByTimeAsync(4_999)
    expect(mocks.savePipelineSource).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(mocks.savePipelineSource).toHaveBeenCalledTimes(1)
    expect(mocks.savePipelineSource).toHaveBeenCalledWith('pipelines/a.ts', 'second')
  })

  it('waits 60 s for delay-60s and never autosaves in manual mode', async () => {
    const slow = await loaded('before', { autosave: 'delay-60s' })
    mocks.savePipelineSource.mockResolvedValue(sourceText('after'))
    await edit(slow, 'after')
    await vi.advanceTimersByTimeAsync(59_999)
    expect(mocks.savePipelineSource).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(mocks.savePipelineSource).toHaveBeenCalledTimes(1)
    slow.unmount()

    mocks.savePipelineSource.mockClear()
    const manual = await loaded('before', { autosave: 'manual' })
    await edit(manual, 'after')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(mocks.savePipelineSource).not.toHaveBeenCalled()
  })

  it('saves on window blur only when on-blur is selected', async () => {
    const wrapper = await loaded('before', { autosave: 'on-blur' })
    mocks.savePipelineSource.mockResolvedValue(sourceText('after'))
    await edit(wrapper, 'after')

    window.dispatchEvent(new Event('blur'))
    await settle()
    expect(mocks.savePipelineSource).toHaveBeenCalledWith('pipelines/a.ts', 'after')
    wrapper.unmount()

    mocks.savePipelineSource.mockClear()
    const manual = await loaded('before', { autosave: 'manual' })
    await edit(manual, 'after')
    window.dispatchEvent(new Event('blur'))
    await settle()
    expect(mocks.savePipelineSource).not.toHaveBeenCalled()
    manual.unmount()
  })

  it('exposes save() for the on-success-run policy', async () => {
    const wrapper = await loaded('before', { autosave: 'on-success-run' })
    mocks.savePipelineSource.mockResolvedValue(sourceText('after'))
    await edit(wrapper, 'after')

    await (wrapper.vm as unknown as EditorPaneHandle).save()
    await settle()

    expect(mocks.savePipelineSource).toHaveBeenCalledWith('pipelines/a.ts', 'after')
  })

  it('leaves the whole pane to Monaco and exposes the footer state instead', async () => {
    const wrapper = await loaded()
    // The footer moved to the workspace header: the pane is code only, full height.
    expect(wrapper.find('[data-testid="editor-footer"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="editor-code"]').exists()).toBe(true)
    expect(handle(wrapper).footer).toEqual({
      dirty: false,
      saving: false,
      disabled: false,
      problems: 0,
      error: '',
    })
  })
})
