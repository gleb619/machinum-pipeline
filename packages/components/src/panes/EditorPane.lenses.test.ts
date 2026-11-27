import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import EditorPane from './EditorPane.vue'
import { EDITOR_TEXT } from './editor-text'
import { THEME_ATTRIBUTE } from './editor-theme'
import { fetchSource } from './source'
import type { EditorPaneHandle } from './types'

const mocks = vi.hoisted(() => ({
  fetchPipelineGraph: vi.fn(),
  revealLine: vi.fn(),
  focus: vi.fn(),
  format: vi.fn(),
  find: vi.fn(),
  nextMarker: vi.fn(),
  savePipelineSource: vi.fn(),
}))

vi.mock('./source', () => ({ fetchSource: vi.fn() }))
vi.mock('../graph/api', () => ({ fetchPipelineGraph: mocks.fetchPipelineGraph }))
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
        lenses: { type: Array, default: () => [] },
      },
      emits: ['update:value', 'change', 'save', 'markers', 'cursor', 'lens-action'],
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
const graphMock = mocks.fetchPipelineGraph

/** Minimal graph for the cursor mapping: a `source` on line 2 and a `tool` on line 4. */
const GRAPH_NODES = [
  { id: 'pipelines/a.ts#1', kind: 'source', name: 'file://', step: 'source', loc: { line: 2 } },
  { id: 'pipelines/a.ts#2', kind: 'tool', name: 'wordCounter', step: 'tool', loc: { line: 4 } },
] as const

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

async function moveCursor(
  wrapper: Awaited<ReturnType<typeof loaded>>,
  line: number,
): Promise<void> {
  child(wrapper).vm.$emit('cursor', { line, col: 1 })
  await settle()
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
  graphMock.mockReset()
  graphMock.mockResolvedValue({ declared: 'pipelines/a.ts', pipelines: [] })
  for (const mock of Object.values(mocks)) mock.mockReset()
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
})

afterEach(() => {
  vi.useRealTimers()
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
})

describe('EditorPane lenses', () => {
  it('adds definition-line lenses for definePipeline and defineProcess', async () => {
    const wrapper = await loaded('definePipeline()\n  .from("x")\ndefineProcess()', {
      graphNodes: [],
    })
    const lenses = child(wrapper).props('lenses') as ReadonlyArray<{
      line: number
      actions: ReadonlyArray<{ kind: string; label: string }>
    }>
    expect(lenses.map((lens) => lens.line)).toEqual([1, 3])
    expect(lenses.map((lens) => lens.actions[0]?.label)).toEqual(['▶ Run pipe', '▶ Run process'])
  })

  it('publishes no CodeLens rows when showHints is false but keeps caret shortcuts', async () => {
    const wrapper = await loaded('a\nb\nc\nd', {
      graphNodes: GRAPH_NODES,
      showHints: false,
    })
    expect(child(wrapper).props('lenses')).toEqual([])

    await moveCursor(wrapper, 4)
    handle(wrapper).runAtCursor?.()
    expect(wrapper.emitted('run-step')).toHaveLength(1)
  })

  it('emits explain-target from the Explain to here lens', async () => {
    const wrapper = await loaded('a\nb\nc\nd', {
      graphNodes: GRAPH_NODES,
      pipelineName: 'chain',
    })
    const step = {
      stepIndex: 2,
      line: 4,
      name: 'wordCounter',
      kind: 'tool',
      toolName: 'wordCounter',
    }

    child(wrapper).vm.$emit('lens-action', {
      kind: 'explain',
      label: '? Explain to here',
      title: '',
      step,
    })
    await settle()

    expect(wrapper.emitted('explain-target')).toEqual([
      [{ declared: 'pipelines/a.ts', stepIndex: 2, pipelineName: 'chain' }],
    ])
  })

  it('turns a CodeLens click into run-pipeline / run-step / replay-step', async () => {
    const wrapper = await loaded('a\nb\nc\nd', {
      graphNodes: GRAPH_NODES,
      pipelineName: 'chain',
    })
    const step = {
      stepIndex: 2,
      line: 4,
      name: 'wordCounter',
      kind: 'tool',
      toolName: 'wordCounter',
    }

    child(wrapper).vm.$emit('lens-action', { kind: 'run-pipe', label: '▶ Run pipe', title: '' })
    child(wrapper).vm.$emit('lens-action', {
      kind: 'run-step',
      label: '▶ Run step',
      title: '',
      step,
    })
    child(wrapper).vm.$emit('lens-action', {
      kind: 'replay',
      label: '⟲ Replay to here',
      title: '',
      step,
    })
    await settle()

    expect(wrapper.emitted('run-pipeline')).toEqual([
      [{ declared: 'pipelines/a.ts', pipelineName: 'chain' }],
    ])
    expect(wrapper.emitted('run-step')).toEqual([
      [
        {
          declared: 'pipelines/a.ts',
          stepIndex: 2,
          pipelineName: 'chain',
          toolName: 'wordCounter',
          kind: 'tool',
        },
      ],
    ])
    expect(wrapper.emitted('replay-step')).toEqual([
      [
        {
          declared: 'pipelines/a.ts',
          stepIndex: 2,
          pipelineName: 'chain',
          toolName: 'wordCounter',
          kind: 'tool',
        },
      ],
    ])
  })

  it('runs from Ctrl/Cmd+Enter and replays from Ctrl/Cmd+Shift+Enter', async () => {
    const wrapper = await loaded('a\nb\nc\nd', { graphNodes: GRAPH_NODES })
    const pane = wrapper.get('[data-testid="editor-pane"]')

    await pane.trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(wrapper.emitted('run-step')).toBeUndefined()

    await moveCursor(wrapper, 4)
    await pane.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await pane.trigger('keydown', { key: 'Enter', metaKey: true, shiftKey: true })

    expect(wrapper.emitted('run-step')).toEqual([
      [{ declared: 'pipelines/a.ts', stepIndex: 2, toolName: 'wordCounter', kind: 'tool' }],
    ])
    expect(wrapper.emitted('replay-step')).toEqual([
      [{ declared: 'pipelines/a.ts', stepIndex: 2, toolName: 'wordCounter', kind: 'tool' }],
    ])
  })
})
