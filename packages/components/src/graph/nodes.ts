import type { NodeComponent, NodeTypesObject } from '@vue-flow/core'
import { type PropType, defineComponent, h, markRaw } from 'vue'
import StepNode from './StepNode.vue'

/** The eight graph kinds served by `GET /api/pipelines/graph` (layout.md §10.5). */
export const STEP_KINDS = [
  'source',
  'tool',
  'flatMap',
  'tap',
  'subflow',
  'fork',
  'target',
  'events',
] as const

export type StepKind = (typeof STEP_KINDS)[number]

export interface StepLocation {
  readonly line: number
  readonly column?: number
  /** Absolute source file of the call site; the web host ignores it. */
  readonly file?: string
}

/** Compact nested-pipeline summary shown in the node body. */
export interface StepContainerInfo {
  readonly mode: 'subflow' | 'batch'
  readonly size?: number
}

export interface StepNodeData {
  readonly kind: StepKind
  readonly name: string
  /** Raw engine step type, e.g. `batch`, `split` or `filter`. */
  readonly step: string
  /** Declared tool version. */
  readonly version?: string
  /** Nested `subflow`/`batch` summary. */
  readonly container?: StepContainerInfo
  readonly loc?: StepLocation
}

const KIND_SET: ReadonlySet<string> = new Set(STEP_KINDS)

export function isStepKind(value: string): value is StepKind {
  return KIND_SET.has(value)
}

export function normalizeStepKind(value: string): StepKind {
  return isStepKind(value) ? value : 'tool'
}

/** Data slot of the read-only lane label in the aggregate "All pipelines" graph. */
export interface LaneNodeData {
  readonly lane: string
  readonly count: number
}

/** Data slot of a `subflow`/`batch` container group box. */
export interface GroupNodeData {
  readonly label: string
  readonly testid: string
  readonly container: StepContainerInfo & {
    readonly name: string
    readonly pipelineId: string
  }
}

/**
 * Lane label used only by the aggregate graph. A node (not an HTML overlay) so it pans and zooms
 * with the canvas; it carries no handles and is not interactive.
 */
const LaneNode = defineComponent({
  name: 'LaneNode',
  props: {
    data: {
      type: Object as PropType<LaneNodeData>,
      required: true,
    },
  },
  setup(props) {
    return () =>
      h(
        'div',
        {
          class:
            'flex w-[200px] items-center gap-2 border-b border-gray-300 pb-1 text-left text-[10px]',
        },
        [
          h(
            'span',
            {
              class:
                'shrink-0 rounded border border-blue-300 bg-blue-100 px-1 py-0.5 font-semibold uppercase tracking-wide text-blue-600',
            },
            'pipeline',
          ),
          h(
            'span',
            {
              class: 'min-w-0 truncate font-medium text-gray-700',
              title: props.data.lane,
            },
            props.data.lane,
          ),
          h(
            'span',
            { class: 'ml-auto shrink-0 tabular-nums text-gray-500' },
            String(props.data.count),
          ),
        ],
      )
  },
})

/**
 * Container group box: a bare labelled rectangle. Vue Flow parents the nested nodes to it, so the
 * component renders no handles and does not participate in edges.
 */
const GroupNode = defineComponent({
  name: 'GroupNode',
  props: {
    data: {
      type: Object as PropType<GroupNodeData>,
      required: true,
    },
  },
  setup(props) {
    return () =>
      h(
        'div',
        {
          'data-testid': props.data.testid,
          class: 'px-2 pt-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500',
        },
        props.data.label,
      )
  },
})

// Vue Flow keeps node types inside its reactive store; a component reached through `reactive()`
// triggers "[Vue warn] Vue received a Component that was made a reactive object" once per node.
// `markRaw` keeps every registered component out of the proxy so both panes stay warning-free.
const LaneNodeComponent = markRaw(LaneNode) as unknown as NodeComponent
const GroupNodeComponent = markRaw(GroupNode) as unknown as NodeComponent

/** Vue Flow types the node component against its own `NodeProps`; our props are the data slot. */
const StepNodeComponent = markRaw(StepNode) as unknown as NodeComponent

/** One custom Vue Flow node for every kind; the badge and body differ through the data. */
export const nodeTypes = Object.freeze({
  source: StepNodeComponent,
  tool: StepNodeComponent,
  flatMap: StepNodeComponent,
  tap: StepNodeComponent,
  subflow: StepNodeComponent,
  fork: StepNodeComponent,
  target: StepNodeComponent,
  events: StepNodeComponent,
  lane: LaneNodeComponent,
  group: GroupNodeComponent,
}) satisfies NodeTypesObject

export function nodeTypeFor(kind: StepKind): NodeTypesObject[string] {
  return nodeTypes[kind]
}

/** §5 palette classes only: source/target blue, tool green, fan-out/tap/fork neutral. */
export const KIND_BADGE: Readonly<Record<StepKind, string>> = {
  source: 'border-blue-300 bg-blue-100 text-blue-600',
  tool: 'border-green-300 bg-green-100 text-green-600',
  flatMap: 'border-yellow-300 bg-yellow-100 text-yellow-600',
  tap: 'border-gray-300 bg-gray-200 text-gray-700',
  subflow: 'border-red-300 bg-red-100 text-red-600',
  fork: 'border-gray-400 bg-gray-200 text-gray-700',
  target: 'border-blue-300 bg-blue-100 text-blue-600',
  events: 'border-indigo-300 bg-indigo-100 text-indigo-600',
}

export interface ConfigLine {
  readonly label: string
  readonly value: string
}

export function isUriName(name: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(name)
}

/** Read the optional `?size=N` from a batch/subflow URI. */
export function batchSizeOf(name: string): number | undefined {
  const match = /[?&]size=(\d+)/.exec(name)
  const raw = match?.[1]
  if (!raw) return undefined
  const size = Number(raw)
  return Number.isFinite(size) ? size : undefined
}

/** Body lines: URI, step type, tool version, batch size and nested-container summary. */
export function configLines(data: StepNodeData): ConfigLine[] {
  const lines: ConfigLine[] = []
  if (data.kind === 'source' || data.kind === 'target' || data.kind === 'events') {
    lines.push({ label: 'uri', value: data.name })
  } else {
    lines.push({ label: 'step', value: data.step })
  }
  if (data.kind === 'tool' && data.version) {
    lines.push({ label: 'version', value: data.version })
  }
  const size = batchSizeOf(data.name)
  if (size !== undefined) lines.push({ label: 'batch', value: `size ${size}` })
  if (data.container) {
    const { mode, size: containerSize } = data.container
    lines.push({
      label: 'container',
      value: containerSize === undefined ? mode : `${mode} size ${containerSize}`,
    })
  }
  return lines
}

export function toStepNodeData(node: {
  readonly kind: string
  readonly name: string
  readonly step: string
  readonly version?: string
  readonly container?: StepContainerInfo
  readonly loc?: StepLocation
}): StepNodeData {
  return {
    kind: normalizeStepKind(node.kind),
    name: node.name,
    step: node.step,
    ...(node.version ? { version: node.version } : {}),
    ...(node.container ? { container: node.container } : {}),
    ...(node.loc ? { loc: node.loc } : {}),
  }
}
