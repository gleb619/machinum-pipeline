<script setup lang="ts">
import type { Edge, Node, NodeDragEvent, NodeMouseEvent } from '@vue-flow/core'
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import {
  ALL_PIPELINES,
  type GraphErrorPolicy,
  type PipelineGraph,
  type PipelineGraphContainer,
  type PipelineGraphEdge,
  type PipelineGraphNode,
  aggregatePipelines,
  pipelineSelector,
} from '../graph/api'
import { expandGraph, isForkWithBranches } from '../graph/expand'
import { containerLabel, groupBounds, relativePosition } from '../graph/group-layout'
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  computeDagreLayout,
  createPositionCache,
  layoutWithCache,
} from '../graph/layout'
import {
  KIND_BADGE,
  type LaneNodeData,
  type StepLocation,
  type StepNodeData,
  nodeTypes,
  toStepNodeData,
} from '../graph/nodes'
import {
  type RunStepRef,
  buildRunOverlay,
  nodeStepIndex,
  stepIdForNode,
} from '../graph/run-overlay'
import { useHost } from '../host/host'
import type { ToolRunResult } from '../lib/api'
import { TEXT } from '../lib/contract'
import type { RunNodeState } from '../lib/run-detail'
import GraphCanvas from './GraphCanvas.vue'
import GraphRunDialog from './GraphRunDialog.vue'
import type { GraphCanvasHandle, GraphPaneHandle } from './types'

/**
 * Read-only Studio graph pane (layout.md §10.5).
 *
 * Fetches every pipeline graph in the active tab's runnable (a `defineProcess` has several),
 * lays the selected one out left-to-right with dagre, and fits the view only after Vue Flow has
 * measured the nodes. A process opens on "All pipelines", one read-only lane per child; the
 * compact header can narrow it to a single pipeline. Clicking a node selects it (the panel shows
 * its details); the run flow opens the step inspector from the panel's Details button. The pane
 * never edits the pipeline or calls the run API itself.
 */
const props = defineProps<{
  /** `declared` of the active `pipeline:` tab; `null` for every other tab. */
  declared?: string | null
  /** Preselect one pipeline (run detail passes the run's pipeline id; default stays All). */
  initialPipeline?: string | null
  /** Id of the last successful standalone tool run, so the drawer can open its details tab. */
  toolRunId?: string | null
  /** Latest standalone tool-run result; the drawer switches to its phase-2 summary and view. */
  toolResult?: ToolRunResult | null
  /** Latest tool-run failure; the drawer shows it in place of a result. */
  toolError?: string | null
  /** Runtime overlay: graph node id → checkpoint state (run detail view). */
  runStates?: Record<string, RunNodeState>
  /** Runtime overlay: node to highlight (step selected in the run Info pane). */
  focusStepId?: string | null
  /**
   * Runtime overlay: engine step id → graph index. Graph ids are `<pipeline>#<index>` while
   * `runStates`/`focusStepId` are engine ids (`source-source-1`), so this bridges the two.
   */
  steps?: readonly RunStepRef[]
  /** Observer mode: node Run/Replay and the run dialog are disabled. */
  readOnly?: boolean
  /** Run detail: hide the selector so a run can never switch branch or "All pipelines". */
  hidePipelineSelector?: boolean
  /** Force this pipeline whenever the graph offers it (the run's own pipeline id). */
  lockedPipeline?: string | null
}>()

type RetryStrategy = 'fixed' | 'linear' | 'exp'

const RETRY_STRATEGIES: readonly RetryStrategy[] = ['fixed', 'linear', 'exp']
// biome-ignore lint/correctness/noUnusedVariables: used in template
const ERROR_POLICIES: readonly GraphErrorPolicy[] = ['fail-run', 'skip-item', 'dead-letter']

const hostAdapter = useHost()

const emit = defineEmits<{
  'select-step': [loc: StepLocation]
  /** Node selection with its graph id (no drawer: the panel's Details button opens it). */
  'select-node': [payload: { nodeId: string; name: string; kind: string }]
  /** Details button: open the run's per-step inspector for the selected node. */
  'open-details': [payload: { nodeId: string; stepId: string; pipelineName?: string }]
  'run-pipeline': [payload: { pipelineName?: string; args?: Record<string, string>; json?: string }]
  /** Tool-node Run: invoke one tool standalone (`mt tool` path), never the whole pipeline. */
  'run-tool': [payload: { pipelineName?: string; toolName: string; json?: string }]
  'open-tool-run': [toolRunId: string]
  /** Clipboard acknowledgement from the drawer's inline `ToolRunView`. */
  toast: [message: string]
  'replay-pipeline': [payload: { pipelineName?: string; stopAfter?: { stepIndex: number } }]
  /** Explain drawer scoped to the selected step (never calls the API itself). */
  'explain-target': [payload: { stepIndex: number; pipelineName?: string }]
  'policy-change': [
    payload: {
      nodeId: string
      policy: {
        retry?: { strategy: RetryStrategy; max: number; backoffMs: number }
        onError?: GraphErrorPolicy
        concurrency?: number
        override: boolean
      }
    },
  ]
}>()

/** Gap between a lane label and its first node row. */
const LANE_HEADER = 32
/** Gap between two pipeline lanes in the aggregate graph. */
const LANE_FOOTER = 56
const LANE_LABEL_WIDTH = 200
const LANE_LABEL_HEIGHT = 28
/** Space above a container's children reserved for its `<pipelineId> · <mode>` label. */
const CONTAINER_HEADER = 34
const CONTAINER_PADDING = 16

const graphs = ref<PipelineGraph[]>([])
const graph = ref<PipelineGraph | null>(null)
const selectedName = ref<string | null>(null)
const selectedNode = ref<PipelineGraphNode | null>(null)
const runDialogOpen = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const nodes = shallowRef<Node[]>([])
const edges = ref<Edge[]>([])
const paneRoot = ref<HTMLDivElement | null>(null)

const positions = createPositionCache()
/**
 * The Vue Flow instance lives in a child component. It must be unmountable on its own so a
 * deactivated tab can drop the flow store (see {@link GraphCanvas}); this ref reconnects the
 * pane's fit requests to the child that currently exists.
 */
const canvas = ref<GraphCanvasHandle | null>(null)
const canvasMounted = ref(true)

let loadSeq = 0
let currentDeclared: string | null = null
let nodesReady = false
let pendingFit = false
let resizeTimer: ReturnType<typeof setTimeout> | undefined
let observer: ResizeObserver | undefined
/** Plain map so a click payload finds its node without scanning lanes. */
let nodeIndex = new Map<string, PipelineGraphNode>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasGraph = computed(() => graph.value !== null && graph.value.nodes.length > 0)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const nodeCountLabel = computed(() => {
  // Group boxes and lane labels are chrome, not pipeline steps.
  const count = nodes.value.filter((node) => node.type !== 'group' && node.type !== 'lane').length
  return count === 1 ? '1 node' : `${count} nodes`
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const isEmpty = computed(() => graph.value !== null && graph.value.nodes.length === 0)
/** Edges animate while at least one step is live. */
const flowActive = computed(() =>
  Object.values(props.runStates ?? {}).some((state) => state === 'running'),
)

/** Engine-id ↔ graph-id bridge for the run overlay (see `graph/run-overlay.ts`). */
const runOverlay = computed(() =>
  buildRunOverlay({
    runStates: props.runStates,
    focusStepId: props.focusStepId,
    steps: props.steps,
  }),
)

/** Add run-state/focus classes without touching the graph node shape itself. */
function decorateRunNode(node: Node): Node {
  if (node.type === 'group' || node.type === 'lane') return node
  const state = runOverlay.value.stateFor(node.id)
  const focused = runOverlay.value.focused(node.id)
  if (!state && !focused) return node
  const classes = [node.class, state ? `run-state--${state}` : '', focused ? 'run-focus' : '']
    .filter(Boolean)
    .join(' ')
  return {
    ...node,
    class: classes,
    data: {
      ...(node.data as Record<string, unknown>),
      ...(state ? { runState: state } : {}),
      ...(focused ? { focused: true } : {}),
    },
  } as Node
}
// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasDeclared = computed(() => Boolean(props.declared))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selector = computed(() => pipelineSelector(graphs.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const isAggregate = computed(() => selectedName.value === ALL_PIPELINES)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedBadge = computed(() =>
  selectedNode.value ? KIND_BADGE[selectedNode.value.kind] : '',
)
const selectedLane = computed(() => {
  const node = selectedNode.value
  if (!node || node.lane === undefined) return null
  return graph.value?.lanes?.find((lane) => lane.index === node.lane) ?? null
})
/** Branch lane of the selected node (a tool inside a fork branch); null elsewhere. */
const selectedBranch = computed(() => {
  const node = selectedNode.value
  if (!node?.branch) return null
  return { name: node.branch, pipelineId: node.pipelineId ?? node.branch }
})
/** Pipeline named in the details panel: the branch pipeline id wins over the lane pipeline. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedPipelineName = computed(
  () =>
    selectedBranch.value?.pipelineId ??
    selectedNode.value?.pipelineId ??
    selectedLane.value?.name ??
    null,
)
/** Summary line for a selected fork: how many parallel lanes it fans out into. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedForkBranches = computed(() => {
  const node = selectedNode.value
  if (!node || !isForkWithBranches(node)) return []
  return (node.branches ?? []).map((branch) => branch.name)
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const retryLabel = computed(() => {
  const retry = selectedNode.value?.retry
  if (!retry) return ''
  const cap = retry.maxBackoffMs !== undefined ? ` · cap ${retry.maxBackoffMs}ms` : ''
  return `${retry.strategy} · max ${retry.max} · backoff ${retry.backoffMs}ms${cap}`
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const flagsLabel = computed(() => {
  const node = selectedNode.value
  if (!node) return ''
  const flags: string[] = []
  if (node.cacheable) flags.push('cacheable')
  if (node.idempotent) flags.push('idempotent')
  return flags.join(' · ')
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedAnnotations = computed(() => selectedNode.value?.annotations ?? [])
/**
 * Engine step id the Details button opens. Without a run trace the node has no runtime entry
 * (the editor graph), so the button is disabled. Ambiguous trace indices fall back to the graph
 * id; the run view then shows its "no trace for this step" state instead of a wrong step.
 */
const detailsStepId = computed(() => {
  const node = selectedNode.value
  if (!node || !props.steps || props.steps.length === 0) return null
  return stepIdForNode(node.id, props.steps) ?? node.id
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedContainer = computed(() => {
  const container = selectedNode.value?.container
  if (!container) return null
  return {
    label: containerLabel(container.pipelineId, container.mode, container.size),
    mode: container.mode,
    size: container.size,
    pipelineId: container.pipelineId,
    steps: container.nodes.length,
  }
})
const selectedRetryStrategy = computed<RetryStrategy>(() => {
  const value = selectedNode.value?.retry?.strategy
  return RETRY_STRATEGIES.find((strategy) => strategy === value) ?? 'fixed'
})
/** Effective node policy; the editable draft mirrors it until the override is enabled. */
const policy = ref({
  override: false,
  strategy: 'fixed' as RetryStrategy,
  max: 0,
  backoffMs: 0,
  onError: 'fail-run' as GraphErrorPolicy,
  concurrency: 1,
})
/** Per-session disclosure state of the policy section; collapses whenever the selection moves. */
const policyOpen = ref(false)
// Evaluated only while the dialog is open, so a pane that never runs does not resolve the
// pipeline payload (and stays compatible with minimal graph-api mocks).
// biome-ignore lint/correctness/noUnusedVariables: used in template
const runPipelineName = computed(() =>
  runDialogOpen.value ? actionPayload().pipelineName : undefined,
)
/**
 * Dialog identity (T469). The run drawer resets by being remounted: moving the selection to another
 * node changes this key, which is what the drawer's `node` watcher used to do.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const runDialogKey = computed(() => {
  const node = selectedNode.value
  return [node?.name ?? '', node?.version ?? '', runPipelineName.value ?? ''].join('|')
})

const ANNOTATION_BADGE: Readonly<Record<string, string>> = {
  tool: 'border-green-300 bg-green-100 text-green-700',
  filter: 'border-yellow-300 bg-yellow-100 text-yellow-700',
  useCase: 'border-blue-300 bg-blue-100 text-blue-700',
  category: 'border-purple-300 bg-purple-100 text-purple-700',
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function annotationClass(kind: string): string {
  return ANNOTATION_BADGE[kind] ?? 'border-gray-300 bg-gray-100 text-gray-600'
}

function resetPolicy(node: PipelineGraphNode | null): void {
  policyOpen.value = false
  policy.value = {
    override: false,
    strategy: selectedRetryStrategy.value,
    max: node?.retry?.max ?? 0,
    backoffMs: node?.retry?.backoffMs ?? 0,
    onError: node?.onError ?? 'fail-run',
    concurrency: node?.concurrency ?? 1,
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function emitPolicy(): void {
  const node = selectedNode.value
  if (!node) return
  const draft = policy.value
  if (!draft.override) {
    emit('policy-change', { nodeId: node.id, policy: { override: false } })
    return
  }
  emit('policy-change', {
    nodeId: node.id,
    policy: {
      retry: { strategy: draft.strategy, max: draft.max, backoffMs: draft.backoffMs },
      onError: draft.onError,
      concurrency: draft.concurrency,
      override: true,
    },
  })
}

function clearDetails(): void {
  selectedNode.value = null
  runDialogOpen.value = false
}

function clearGraph(): void {
  graphs.value = []
  graph.value = null
  selectedName.value = null
  clearDetails()
  nodes.value = []
  edges.value = []
  nodeIndex = new Map()
  nodesReady = false
  pendingFit = false
}

/** Show one graph (or the aggregate) and keep Vue Flow state in sync. */
function selectGraph(value: string, relayout = false): void {
  const next =
    value === ALL_PIPELINES
      ? graphs.value.length > 1
        ? aggregatePipelines(graphs.value)
        : (graphs.value[0] ?? null)
      : (graphs.value.find((pipeline) => pipeline.name === value) ?? null)
  if (!next) return
  selectedName.value = value
  graph.value = next
  clearDetails()
  if (next.nodes.length === 0) {
    nodes.value = []
    edges.value = []
    pendingFit = false
    return
  }
  applyGraph(next, relayout)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onSelectPipeline(event: Event): void {
  if (props.hidePipelineSelector) return
  const value = (event.target as HTMLSelectElement).value
  selectGraph(value)
  // The pane is already measured, so `nodes-initialized` will not fire again for the new graph.
  void nextTick().then(() => requestFit())
}

interface ContainerPlan {
  readonly ownerId: string
  readonly descendants: ReadonlySet<string>
  readonly width: number
  readonly height: number
  readonly relative: Map<string, { x: number; y: number }>
}

interface LaneLayout {
  readonly positioned: Map<string, { x: number; y: number }>
  readonly minX: number
  readonly height: number
  readonly plans: Map<string, ContainerPlan>
  readonly childOwner: Map<string, string>
}

/** Every node nested inside a container, including containers nested in containers. */
function descendantNodes(container: PipelineGraphContainer): PipelineGraphNode[] {
  const out: PipelineGraphNode[] = []
  for (const child of container.nodes) {
    out.push(child)
    if (child.container) out.push(...descendantNodes(child.container))
  }
  return out
}

/**
 * Lay out one container's children and turn them into a padded group box. `scopeEdges` are the
 * already-expanded edges, so a nested container's incoming edge points at its entry child
 * instead of at the container owner (which is not drawn as a separate step).
 */
function planContainer(
  node: PipelineGraphNode,
  scopeEdges: readonly PipelineGraphEdge[],
): ContainerPlan | null {
  const container = node.container
  if (!container || container.nodes.length === 0) return null
  const children = descendantNodes(container)
  if (children.length === 0) return null
  const ids = new Set(children.map((child) => child.id))
  const edges = scopeEdges.filter((edge) => ids.has(edge.source) && ids.has(edge.target))
  const layout = computeDagreLayout(
    children.map((child) => ({
      id: child.id,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    })),
    edges,
  )
  const bounds = groupBounds(layout.nodes, {
    padding: CONTAINER_PADDING,
    header: CONTAINER_HEADER,
  })
  if (!bounds) return null
  const relative = new Map<string, { x: number; y: number }>()
  for (const child of layout.nodes) {
    relative.set(child.id, relativePosition(child.position, bounds))
  }
  return {
    ownerId: node.id,
    descendants: ids,
    width: Math.max(bounds.width, DEFAULT_NODE_WIDTH),
    height: Math.max(bounds.height, DEFAULT_NODE_HEIGHT),
    relative,
  }
}

/** A nested container is flattened into its top-level group, not boxed twice. */
function planContainers(
  nodes: readonly PipelineGraphNode[],
  edges: readonly PipelineGraphEdge[],
): Map<string, ContainerPlan> {
  const nested = new Set<string>()
  for (const node of nodes) {
    if (!node.container) continue
    for (const child of descendantNodes(node.container)) nested.add(child.id)
  }
  const plans = new Map<string, ContainerPlan>()
  for (const node of nodes) {
    if (nested.has(node.id)) continue
    const plan = planContainer(node, edges)
    if (plan) plans.set(node.id, plan)
  }
  return plans
}

function layoutOne(
  nodes: readonly PipelineGraphNode[],
  edges: readonly PipelineGraphEdge[],
  relayout: boolean,
  offsetY: number,
): LaneLayout {
  const plans = planContainers(nodes, edges)
  const childOwner = new Map<string, string>()
  for (const plan of plans.values()) {
    for (const id of plan.descendants) childOwner.set(id, plan.ownerId)
  }

  const layoutNodes = nodes
    .filter((node) => !childOwner.has(node.id))
    .map((node) => ({
      id: node.id,
      width: plans.get(node.id)?.width ?? DEFAULT_NODE_WIDTH,
      height: plans.get(node.id)?.height ?? DEFAULT_NODE_HEIGHT,
    }))
  const known = new Set(layoutNodes.map((node) => node.id))
  // Container children are positioned inside the group; the flow edges between groups collapse
  // back to their owner so dagre still ranks the outer pipeline.
  const layoutEdges: PipelineGraphEdge[] = []
  for (const edge of edges) {
    const source = childOwner.get(edge.source) ?? edge.source
    const target = childOwner.get(edge.target) ?? edge.target
    if (source === target || !known.has(source) || !known.has(target)) continue
    layoutEdges.push({ source, target })
  }

  const layout = layoutWithCache(layoutNodes, layoutEdges, positions, { relayout })
  const positioned = new Map<string, { x: number; y: number }>()
  let minX = Number.POSITIVE_INFINITY
  for (const node of layout.nodes) {
    positioned.set(node.id, { x: node.position.x, y: node.position.y + offsetY })
    minX = Math.min(minX, node.position.x)
  }
  return {
    positioned,
    minX: Number.isFinite(minX) ? minX : 0,
    height: Math.max(layout.height ?? 0, DEFAULT_NODE_HEIGHT),
    plans,
    childOwner,
  }
}

function applyGraph(pipeline: PipelineGraph, relayout: boolean): void {
  const hadNodes = nodes.value.length > 0
  const nextNodes: Node[] = []
  const index = new Map<string, PipelineGraphNode>()
  // Fork branches and nested containers are real nodes.
  const expanded = expandGraph(pipeline)
  const lanes = pipeline.lanes ?? []
  const scopes: { nodes: PipelineGraphNode[]; layout: LaneLayout }[] = []
  const laneLabels: Node[] = []

  if (lanes.length > 1) {
    let offsetY = 0
    for (const lane of lanes) {
      const laneNodes = expanded.nodes.filter((node) => node.lane === lane.index)
      const laneIds = new Set(laneNodes.map((node) => node.id))
      const laneEdges = expanded.edges.filter(
        (edge) => laneIds.has(edge.source) && laneIds.has(edge.target),
      )
      const layout = layoutOne(laneNodes, laneEdges, relayout, offsetY + LANE_HEADER)
      laneLabels.push({
        id: `lane:${lane.index}:${lane.name}`,
        type: 'lane',
        position: { x: layout.minX, y: offsetY },
        data: { lane: lane.name, count: lane.nodeCount } satisfies LaneNodeData,
        draggable: false,
        connectable: false,
        selectable: false,
        focusable: false,
        width: LANE_LABEL_WIDTH,
        height: LANE_LABEL_HEIGHT,
      } as unknown as Node)
      scopes.push({ nodes: laneNodes, layout })
      offsetY += LANE_HEADER + layout.height + LANE_FOOTER
    }
  } else {
    scopes.push({
      nodes: expanded.nodes,
      layout: layoutOne(expanded.nodes, expanded.edges, relayout, 0),
    })
  }

  nextNodes.push(...laneLabels)
  const ownerToGroup = new Map<string, string>()
  for (const scope of scopes) {
    for (const ownerId of scope.layout.plans.keys()) {
      ownerToGroup.set(ownerId, `group:${ownerId}`)
    }
  }

  for (const scope of scopes) {
    for (const node of scope.nodes) {
      const plan = scope.layout.plans.get(node.id)
      if (plan) {
        const container = node.container
        const groupId = ownerToGroup.get(node.id) ?? `group:${node.id}`
        index.set(groupId, node)
        nextNodes.push({
          id: groupId,
          type: 'group',
          position: scope.layout.positioned.get(node.id) ?? { x: 0, y: 0 },
          label: container
            ? containerLabel(container.pipelineId, container.mode, container.size)
            : node.name,
          data: {
            label: container
              ? containerLabel(container.pipelineId, container.mode, container.size)
              : node.name,
            testid: `graph-container-${node.id}`,
            container: container
              ? {
                  name: container.name,
                  pipelineId: container.pipelineId,
                  mode: container.mode,
                  ...(container.size === undefined ? {} : { size: container.size }),
                }
              : undefined,
          },
          style: { width: `${plan.width}px`, height: `${plan.height}px` },
          draggable: false,
          connectable: false,
          selectable: true,
          width: plan.width,
          height: plan.height,
        } as unknown as Node)
        continue
      }

      const ownerId = scope.layout.childOwner.get(node.id)
      // A container nested inside another group is flattened into that group's box; drawing
      // the owner as a step too left an isolated node without incoming/outgoing edges.
      if (ownerId && node.container) continue
      if (ownerId) {
        const planOfOwner = scope.layout.plans.get(ownerId)
        const groupPosition = scope.layout.positioned.get(ownerId) ?? { x: 0, y: 0 }
        const relative = planOfOwner?.relative.get(node.id) ?? { x: 0, y: 0 }
        index.set(node.id, node)
        nextNodes.push({
          id: node.id,
          type: node.kind,
          position: { x: groupPosition.x + relative.x, y: groupPosition.y + relative.y },
          data: toStepNodeData(node),
          parentId: `group:${ownerId}`,
          extent: 'parent',
          draggable: true,
          connectable: false,
          selectable: true,
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
        } as unknown as Node)
        continue
      }

      index.set(node.id, node)
      nextNodes.push({
        id: node.id,
        type: node.kind,
        position: scope.layout.positioned.get(node.id) ?? { x: 0, y: 0 },
        data: toStepNodeData(node),
        draggable: true,
        connectable: false,
        selectable: true,
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      } as unknown as Node)
    }
  }

  // Both literals are structurally Vue Flow nodes/edges; the casts keep vue-tsc out of the
  // library's recursive generics (TS2589) without weakening the runtime shape.
  const active = flowActive.value
  nodes.value = nextNodes.map(decorateRunNode)
  edges.value = expanded.edges.map((edge, edgeIndex) => {
    const sourceGroup = ownerToGroup.get(edge.source)
    const targetGroup = ownerToGroup.get(edge.target)
    // An edge between two children of the same group must stay inside the group: collapsing
    // both ends to the group id made it a self-loop, so nested subflow/batch edges vanished.
    const sameGroup = sourceGroup !== undefined && sourceGroup === targetGroup
    return {
      id: `${edge.source}->${edge.target}:${edgeIndex}`,
      source: sourceGroup !== undefined && !sameGroup ? sourceGroup : edge.source,
      target: targetGroup !== undefined && !sameGroup ? targetGroup : edge.target,
      type: 'smoothstep',
      animated: active,
      selectable: false,
      focusable: false,
      updatable: false,
    }
  }) as unknown as Edge[]

  nodeIndex = index
  if (!hadNodes) nodesReady = false
  pendingFit = true
}

function requestFit(): void {
  if (!nodesReady) {
    pendingFit = true
    return
  }
  pendingFit = false
  void canvas.value?.fitView({ padding: 0.2 }).catch(() => undefined)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onNodesInitialized(): void {
  nodesReady = true
  if (pendingFit) requestFit()
}

async function reload(declared: string | null, switching = false): Promise<void> {
  const seq = ++loadSeq
  if (!declared) {
    currentDeclared = null
    error.value = null
    loading.value = false
    clearGraph()
    return
  }

  const reset = switching || currentDeclared !== declared
  currentDeclared = declared
  if (reset) clearGraph()
  error.value = null
  loading.value = graph.value === null

  try {
    const response = await hostAdapter.getGraph(declared)
    if (seq !== loadSeq) return
    if (response.pipelines.length === 0) {
      clearGraph()
      return
    }
    graphs.value = response.pipelines
    // Keep the operator's choice across a reload while it still exists; a fresh process lands on
    // the aggregate lane view, a single pipeline on itself.
    const available = pipelineSelector(response.pipelines)
    const exists = (value: string | null | undefined): value is string =>
      Boolean(value) && available.options.some((option) => option.value === value)
    const keep = exists(selectedName.value)
    // A run flow is locked to its own pipeline: never fall back to another branch or "All".
    const locked = exists(props.lockedPipeline) ? props.lockedPipeline : null
    // A hidden selector must never land on "All pipelines": fall back to the first real one.
    const firstSingle = available.options.find((option) => option.value !== ALL_PIPELINES)?.value
    const fallback = props.hidePipelineSelector
      ? (firstSingle ?? available.defaultValue)
      : available.defaultValue
    const preferred = locked ?? (exists(props.initialPipeline) ? props.initialPipeline : fallback)
    const nextValue = locked ?? (keep ? (selectedName.value as string) : preferred)
    selectGraph(nextValue)
    // The first graph of a run/initialPipeline selection still needs a fit after Vue Flow measures
    // the (possibly new) node set; `nodes-initialized` only fires on the first mount.
    void nextTick().then(() => {
      requestFit()
      // Deep-linked run focus (the pane may mount already focused): nudge it into view once the
      // node set exists; later focus changes go through the `focusStepId` watch below.
      if (props.focusStepId) scrollToFocused(props.focusStepId)
    })
  } catch (err) {
    if (seq !== loadSeq) return
    error.value = err instanceof Error ? err.message : 'Failed to load graph'
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function autoLayout(): Promise<void> {
  if (!graph.value || graph.value.nodes.length === 0) return
  applyGraph(graph.value, true)
  await nextTick()
  requestFit()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function retry(): void {
  void reload(props.declared ?? null)
}

/** Select a node: panel details + call site, never the run step drawer. */
function selectNode(node: PipelineGraphNode, loc?: StepLocation): void {
  selectedNode.value = node
  resetPolicy(node)
  emit('select-node', { nodeId: node.id, name: node.name, kind: node.kind })
  if (loc) emit('select-step', loc)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onNodeClick(event: NodeMouseEvent): void {
  const node = nodeIndex.get(event.node.id)
  if (!node) return
  const data = event.node.data as StepNodeData | undefined
  selectNode(node, data?.loc)
}

/**
 * Enter/Space on a keyboard-focused node selects it, mirroring a click. Vue Flow hands focus to
 * the node wrapper (`[data-id="<node id>"]`); the drawer stays closed either way.
 */
function onPaneKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  const target = event.target as HTMLElement | null
  const host = target?.closest?.('[data-id]') as HTMLElement | null
  const nodeId = host?.getAttribute('data-id')
  if (!nodeId) return
  const node = nodeIndex.get(nodeId)
  if (!node) return
  event.preventDefault()
  selectNode(node)
}

/** Panel Details: run flow opens the per-step inspector for this node. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function openSelectedDetails(): void {
  const node = selectedNode.value
  const stepId = detailsStepId.value
  if (!node || !stepId) return
  const pipelineName = actionPayload().pipelineName
  emit('open-details', {
    nodeId: node.id,
    stepId,
    ...(pipelineName ? { pipelineName } : {}),
  })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onNodeDragStop(event: NodeDragEvent): void {
  for (const node of event.nodes) {
    positions.set(node.id, { x: node.position.x, y: node.position.y })
  }
}

function actionPayload(): { pipelineName?: string } {
  // Fork-branch pipelines are not exported, so a branch node runs its owning pipeline/process.
  if (selectedBranch.value) return {}
  if (selectedName.value === ALL_PIPELINES || !selectedName.value) return {}
  return { pipelineName: selectedName.value }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function runSelected(): void {
  if (props.readOnly || !selectedNode.value) return
  runDialogOpen.value = true
}

/**
 * Turn the drawer's args form into the exchange envelope the standalone tool contract expects
 * (`{ item?, meta?, variables? }`), mapping each declared arg by its `target`.
 */
function argsToExchangeJson(values: Record<string, string>): string {
  const envelope: {
    item?: unknown
    meta: Record<string, unknown>
    variables: Array<{ name: string; value: string }>
  } = { meta: {}, variables: [] }
  for (const arg of selectedNode.value?.args ?? []) {
    const value = values[arg.name] ?? ''
    if (arg.target === 'item') envelope.item = value
    else if (arg.target === 'meta') envelope.meta[arg.name] = value
    else envelope.variables.push({ name: arg.name, value })
  }
  return JSON.stringify(envelope, null, 2)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onRunSubmit(payload: { args?: Record<string, string>; json?: string }): void {
  const node = selectedNode.value
  if (!node) return
  if (node.kind === 'tool') {
    const json = payload.json ?? argsToExchangeJson(payload.args ?? {})
    emit('run-tool', { ...actionPayload(), toolName: node.name, json })
    return
  }
  emit('run-pipeline', { ...actionPayload(), ...payload })
}

/** Drawer "Details" on a tool node: reopen the run tab produced by the last successful invoke. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function openToolRun(): void {
  const id = props.toolRunId ?? props.toolResult?.id
  if (id) emit('open-tool-run', id)
}

/**
 * Top-level step the selected node stands for, or `null` when no top-level step scopes it.
 *
 * A branch node's trailing index is local to the branch pipeline (the server only trims
 * top-level steps), so "explain to here" is unavailable there. The aggregate lane wraps a
 * pipeline's own steps as `<pipeline>::<pipeline>#<n>`, which stays top-level; a genuine
 * subflow nests a different pipeline id, so a child node explains up to its container step.
 */
const explainTarget = computed<{ stepIndex: number; pipelineName?: string } | null>(() => {
  const node = selectedNode.value
  if (!node || node.branch) return null
  const [owner, laneOwner] = node.id.split('#')[0]?.split('::') ?? []
  const topLevel = owner !== undefined && (laneOwner === undefined || laneOwner === owner)
  if (!topLevel) return null
  const stepIndex = nodeStepIndex(node.id)
  if (stepIndex === undefined) return null
  const pipelineName = actionPayload().pipelineName ?? owner
  return pipelineName ? { stepIndex, pipelineName } : { stepIndex }
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
function replaySelected(): void {
  const node = selectedNode.value
  if (props.readOnly || !node) return
  const payload: { pipelineName?: string; stopAfter?: { stepIndex: number } } = actionPayload()
  // Replay must run (and pause inside) the node's own pipeline, never the module's first export.
  // The aggregate lane wraps a pipeline's own steps as `<pipeline>::<pipeline>#<n>`; a genuine
  // subflow nests a different pipeline id and its trailing index belongs to the child level, so it
  // cannot be used as a top-level stop index.
  const [owner, laneOwner] = node.id.split('#')[0]?.split('::') ?? []
  const topLevel = owner !== undefined && (laneOwner === undefined || laneOwner === owner)
  if (!payload.pipelineName && owner) payload.pipelineName = owner
  if (topLevel) {
    const stepIndex = nodeStepIndex(node.id)
    if (stepIndex !== undefined) payload.stopAfter = { stepIndex }
  }
  emit('replay-pipeline', payload)
}

/** Explain drawer scoped up to the selected step; the parent owns the API call and the panel. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function explainSelected(): void {
  const target = explainTarget.value
  if (props.readOnly || !target) return
  emit('explain-target', { ...target })
}

function onResize(): void {
  if (resizeTimer) clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    if (nodesReady) requestFit()
  }, 150)
}

watch(
  () => props.declared ?? null,
  (declared) => {
    void reload(declared, true)
  },
  { immediate: true },
)

watch(
  () => [props.runStates, props.focusStepId, props.steps] as const,
  () => {
    if (graph.value) applyGraph(graph.value, false)
  },
  { deep: true },
)

/**
 * Cheap focus scroll used by the run detail: bring the highlighted node into view instead of
 * refitting the whole graph (a refit would throw away the operator's pan/zoom).
 */
function scrollToFocused(stepId: string): void {
  void nextTick(() => {
    const root = paneRoot.value
    if (!root) return
    // Engine ids never equal graph ids, so resolve the step to its rendered node first.
    const nodeId = runOverlay.value.nodeIdForStep(
      stepId,
      nodes.value.map((node) => node.id),
    )
    if (!nodeId) return
    const escaped = nodeId.replace(/["\\]/g, '\\$&')
    const target =
      root.querySelector<HTMLElement>(`.vue-flow__node[data-id="${escaped}"]`) ??
      root.querySelector<HTMLElement>(`[data-id="${escaped}"]`)
    target?.scrollIntoView?.({ block: 'center', inline: 'center', behavior: 'smooth' })
  })
}

watch(
  () => props.focusStepId,
  (stepId) => {
    if (stepId) scrollToFocused(stepId)
  },
)

onMounted(() => {
  if (!paneRoot.value || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(onResize)
  observer.observe(paneRoot.value)
})

/**
 * Tab switched away: unmount the canvas. Disposing the child scope releases the Vue Flow store
 * (node/edge proxies, measured dimensions, minimap) and its DOM subtree; `nodes`/`edges` stay as a
 * plain snapshot, so re-activation only remounts the canvas and fits the view.
 *
 * These hooks also fire for the studio split pane, which is not kept alive: there the canvas is
 * never deactivated and stays mounted for the lifetime of the pane.
 */
onDeactivated(() => {
  canvasMounted.value = false
  nodesReady = false
  pendingFit = true
})

// Tab switched back: remount the canvas; its `nodes-initialized` re-arms the fit.
onActivated(() => {
  canvasMounted.value = true
  const focusedStep = props.focusStepId
  if (focusedStep) void nextTick(() => scrollToFocused(focusedStep))
})

onBeforeUnmount(() => {
  loadSeq++
  observer?.disconnect()
  if (resizeTimer) clearTimeout(resizeTimer)
})

defineExpose<GraphPaneHandle>({ autoLayout, reload: () => reload(props.declared ?? null) })
</script>

<template>
  <div
    ref="paneRoot"
    data-testid="graph-pane"
    class="graph-surface relative flex h-full min-h-[320px] w-full flex-col overflow-hidden rounded-md border border-gray-300 bg-gray-50"
    style="height: 100%"
    @keydown.capture="onPaneKeydown"
  >
    <div
      v-if="hasGraph"
      data-testid="graph-header"
      class="flex shrink-0 items-center gap-2 border-b border-gray-300 bg-gray-100 px-2 py-1 text-[11px] text-gray-600"
    >
      <label v-if="graphs.length > 1 && !hidePipelineSelector" class="flex min-w-0 items-center gap-1">
        <span class="sr-only">Pipeline</span>
        <select
          data-testid="graph-pipeline-select"
          class="min-w-0 max-w-[14rem] rounded border border-gray-300 bg-white px-1 py-0.5 text-[11px]"
          :value="selectedName ?? ''"
          @change="onSelectPipeline"
        >
          <option
            v-for="option in selector.options"
            :key="option.value"
            :value="option.value"
            :selected="option.value === selectedName"
          >
            {{ option.label }}
          </option>
        </select>
      </label>
      <span v-else-if="selectedName" class="min-w-0 truncate" :title="selectedName">
        {{ selectedName }}
      </span>
      <span
        class="ml-auto shrink-0 tabular-nums text-gray-500"
        data-testid="graph-node-count"
      >
        {{ nodeCountLabel }}
      </span>
    </div>

    <div
      v-if="error && hasGraph"
      role="alert"
      class="flex shrink-0 items-center gap-2 border-b border-red-300 bg-red-100 px-3 py-1 text-xs text-red-600"
    >
      <span class="min-w-0 flex-1 truncate" :title="error">{{ error }}</span>
      <button type="button" class="shrink-0 underline" @click="retry">Retry</button>
    </div>

    <div v-if="hasGraph" data-testid="graph-canvas" class="relative min-h-0 flex-1">
      <GraphCanvas
        v-if="canvasMounted"
        ref="canvas"
        :nodes="nodes"
        :edges="edges"
        @nodes-initialized="onNodesInitialized"
        @node-click="onNodeClick"
        @node-drag-stop="onNodeDragStop"
      />

      <aside
        v-if="selectedNode"
        data-testid="graph-details"
        class="absolute right-2 top-2 z-10 flex max-h-[calc(100%-1rem)] w-[252px] flex-col overflow-auto rounded-md border border-gray-300 bg-white/95 p-2 text-[11px] text-gray-700 shadow-md backdrop-blur-sm"
      >
        <div class="flex items-start gap-1.5">
          <span
            class="mt-0.5 shrink-0 rounded border px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
            :class="selectedBadge"
          >
            {{ selectedNode.kind }}
          </span>
          <span class="min-w-0 flex-1 break-words font-medium text-gray-900">
            {{ selectedNode.name }}
          </span>
          <button
            type="button"
            data-testid="graph-details-close"
            class="shrink-0 rounded px-1 leading-none text-gray-400 hover:bg-gray-100 hover:text-gray-700"
            aria-label="Close details"
            title="Close details"
            @click="clearDetails"
          >
            &times;
          </button>
        </div>

        <p
          v-if="selectedNode.description"
          data-testid="graph-details-description"
          class="mt-1.5 border-l-2 border-gray-200 pl-1.5 text-[11px] leading-snug text-gray-600"
        >
          {{ selectedNode.description }}
        </p>

        <div
          v-if="selectedAnnotations.length > 0"
          data-testid="graph-details-annotations"
          class="mt-1.5 flex flex-wrap gap-1"
        >
          <span
            v-for="annotation in selectedAnnotations"
            :key="`${annotation.kind}:${annotation.id}`"
            :data-testid="`graph-annotation-${annotation.kind}-${annotation.id}`"
            class="rounded border px-1 py-0.5 text-[10px]"
            :class="annotationClass(annotation.kind)"
            :title="annotation.description ?? annotation.name ?? annotation.id"
          >
            {{ annotation.kind }}:{{ annotation.name ?? annotation.id }}
          </span>
        </div>

        <dl class="mt-1.5 space-y-0.5">
          <div v-if="selectedBranch" data-testid="graph-details-branch" class="flex items-baseline gap-1.5">
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">branch</dt>
            <dd class="min-w-0 break-all font-mono text-[11px] text-gray-700">
              {{ selectedBranch.name }}
            </dd>
          </div>
          <div v-if="selectedPipelineName" class="flex items-baseline gap-1.5">
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">pipeline</dt>
            <dd class="min-w-0 break-all font-mono text-[11px] text-gray-700">
              {{ selectedPipelineName }}
            </dd>
          </div>
          <div
            v-if="selectedForkBranches.length > 0"
            data-testid="graph-details-fork"
            class="flex items-baseline gap-1.5"
          >
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">branches</dt>
            <dd class="min-w-0 break-all text-[11px] text-gray-700">
              {{ selectedForkBranches.length }} parallel:
              {{ selectedForkBranches.join(', ') }}
            </dd>
          </div>
          <div class="flex items-baseline gap-1.5">
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">step</dt>
            <dd class="min-w-0 break-all font-mono text-[11px] text-gray-700">
              {{ selectedNode.step }}
            </dd>
          </div>
          <div
            v-if="selectedNode.version"
            data-testid="graph-details-version"
            class="flex items-baseline gap-1.5"
          >
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">version</dt>
            <dd class="min-w-0 break-all font-mono text-[11px] text-gray-700">
              {{ selectedNode.version }}
            </dd>
          </div>
          <div
            v-if="selectedContainer"
            data-testid="graph-details-container"
            class="flex items-baseline gap-1.5"
          >
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">container</dt>
            <dd class="min-w-0 break-words text-[11px] text-gray-700">
              {{ selectedContainer.label }} · {{ selectedContainer.steps }} steps
            </dd>
          </div>
          <div v-if="selectedNode.uri" class="flex items-baseline gap-1.5">
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">uri</dt>
            <dd class="min-w-0 break-all font-mono text-[11px] text-gray-700">
              {{ selectedNode.uri }}
            </dd>
          </div>
          <div v-if="selectedNode.retry" class="flex items-baseline gap-1.5">
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">retry</dt>
            <dd class="min-w-0 text-[11px] text-gray-700">{{ retryLabel }}</dd>
          </div>
          <div v-if="selectedNode.onError" class="flex items-baseline gap-1.5">
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">on error</dt>
            <dd class="min-w-0 font-mono text-[11px] text-gray-700">{{ selectedNode.onError }}</dd>
          </div>
          <div v-if="selectedNode.concurrency !== undefined" class="flex items-baseline gap-1.5">
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">parallel</dt>
            <dd class="min-w-0 tabular-nums text-[11px] text-gray-700">
              {{ selectedNode.concurrency }}
            </dd>
          </div>
          <div v-if="flagsLabel" class="flex items-baseline gap-1.5">
            <dt class="w-14 shrink-0 text-[10px] uppercase text-gray-400">flags</dt>
            <dd class="min-w-0 text-[11px] text-gray-700">{{ flagsLabel }}</dd>
          </div>
        </dl>

        <section
          data-testid="graph-details-policy"
          class="mt-2 border-t border-gray-200 pt-1.5"
        >
          <button
            type="button"
            data-testid="graph-policy-toggle"
            :aria-expanded="policyOpen"
            class="flex w-full items-center justify-between gap-1 text-[10px] uppercase tracking-wide text-gray-400 hover:text-gray-600"
            @click="policyOpen = !policyOpen"
          >
            <span>Policy</span>
            <span class="font-mono text-[9px] normal-case" aria-hidden="true">
              {{ policyOpen ? '▾' : '▸' }}
            </span>
          </button>
          <div v-if="policyOpen" data-testid="graph-policy-body" class="mt-1">
            <label class="mb-1 flex items-center justify-end gap-1 text-[10px] text-gray-500">
              <input
                v-model="policy.override"
                type="checkbox"
                data-testid="graph-policy-override"
                class="h-3 w-3"
                @change="emitPolicy"
              />
              per-node override
            </label>
            <div class="grid grid-cols-2 gap-1">
              <label class="flex flex-col gap-0.5">
                <span class="text-[10px] text-gray-400">strategy</span>
                <select
                  v-model="policy.strategy"
                  data-testid="graph-policy-retry-strategy"
                  :disabled="!policy.override"
                  class="rounded border border-gray-300 bg-white px-1 py-0.5 text-[11px] disabled:bg-gray-100 disabled:text-gray-400"
                  @change="emitPolicy"
                >
                  <option v-for="strategy in RETRY_STRATEGIES" :key="strategy" :value="strategy">
                    {{ strategy }}
                  </option>
                </select>
              </label>
              <label class="flex flex-col gap-0.5">
                <span class="text-[10px] text-gray-400">retry max</span>
                <input
                  v-model.number="policy.max"
                  type="number"
                  min="0"
                  data-testid="graph-policy-retry-max"
                  :disabled="!policy.override"
                  class="rounded border border-gray-300 px-1 py-0.5 text-[11px] tabular-nums disabled:bg-gray-100 disabled:text-gray-400"
                  @change="emitPolicy"
                />
              </label>
              <label class="flex flex-col gap-0.5">
                <span class="text-[10px] text-gray-400">backoff ms</span>
                <input
                  v-model.number="policy.backoffMs"
                  type="number"
                  min="0"
                  data-testid="graph-policy-backoff-ms"
                  :disabled="!policy.override"
                  class="rounded border border-gray-300 px-1 py-0.5 text-[11px] tabular-nums disabled:bg-gray-100 disabled:text-gray-400"
                  @change="emitPolicy"
                />
              </label>
              <label class="flex flex-col gap-0.5">
                <span class="text-[10px] text-gray-400">on error</span>
                <select
                  v-model="policy.onError"
                  data-testid="graph-policy-on-error"
                  :disabled="!policy.override"
                  class="rounded border border-gray-300 bg-white px-1 py-0.5 text-[11px] disabled:bg-gray-100 disabled:text-gray-400"
                  @change="emitPolicy"
                >
                  <option v-for="value in ERROR_POLICIES" :key="value" :value="value">
                    {{ value }}
                  </option>
                </select>
              </label>
              <label class="flex flex-col gap-0.5">
                <span class="text-[10px] text-gray-400">concurrency</span>
                <input
                  v-model.number="policy.concurrency"
                  type="number"
                  min="1"
                  data-testid="graph-policy-concurrency"
                  :disabled="!policy.override"
                  class="rounded border border-gray-300 px-1 py-0.5 text-[11px] tabular-nums disabled:bg-gray-100 disabled:text-gray-400"
                  @change="emitPolicy"
                />
              </label>
            </div>
          </div>
        </section>

        <button
          type="button"
          data-testid="graph-details-open"
          class="mt-2 w-full rounded border border-gray-300 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400"
          :disabled="!detailsStepId"
          :title="
            detailsStepId
              ? 'Open the step inspector for this node'
              : 'No runtime entry for this node (open a run flow)'
          "
          @click="openSelectedDetails"
        >
          Details
        </button>

        <div v-if="!readOnly" class="mt-2 grid grid-cols-3 gap-1">
          <button
            type="button"
            data-testid="graph-action-run"
            class="rounded border border-green-300 bg-green-50 px-2 py-1 text-[11px] font-medium text-green-700 hover:bg-green-100"
            :title="
              isAggregate && !selectedBranch
                ? 'Run the whole process'
                : `Run ${selectedPipelineName ?? selectedName}`
            "
            @click="runSelected"
          >
            Run
          </button>
          <button
            type="button"
            data-testid="graph-action-replay"
            class="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
            title="Run until this step, then pause and show the exchange"
            @click="replaySelected"
          >
            Replay
          </button>
          <button
            type="button"
            data-testid="graph-action-explain"
            class="rounded border border-violet-300 bg-violet-50 px-2 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100 disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400"
            :disabled="!explainTarget"
            :title="
              explainTarget
                ? 'Explain the pipeline up to this step'
                : 'Explain is available for top-level steps only'
            "
            @click="explainSelected"
          >
            Explain
          </button>
        </div>
      </aside>
    </div>

    <div
      v-else
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-sm"
    >
      <div
        v-if="loading"
        data-testid="graph-loading-skeleton"
        role="status"
        aria-busy="true"
        class="flex w-full max-w-sm flex-col gap-3 px-2"
      >
        <span class="sr-only">{{ TEXT.loadingPipelines }}</span>
        <div
          v-for="(width, index) in [64, 48, 56, 40]"
          :key="index"
          aria-hidden="true"
          class="flex items-center gap-2"
        >
          <span
            class="h-8 shrink-0 animate-pulse rounded-md border border-gray-300 bg-gray-200"
            :style="{ width: `${width}%`, animationDelay: `${index * 120}ms` }"
          />
          <span
            v-if="index < 3"
            class="h-px min-w-[24px] flex-1 animate-pulse bg-gray-300"
            :style="{ animationDelay: `${index * 120}ms` }"
          />
        </div>
      </div>
      <template v-else-if="error">
        <p role="alert" class="max-w-full break-words text-red-600">{{ error }}</p>
        <button type="button" class="text-red-600 underline" @click="retry">Retry</button>
      </template>
      <p v-else-if="!hasDeclared" class="text-gray-500">Open a pipeline to see its graph.</p>
      <p v-else-if="isEmpty" class="text-gray-500">{{ TEXT.noPipelines }}</p>
    </div>

    <!-- Mounting is opening (T469): the key swaps the instance when the selection moves to another
         node, which is the form reset GraphRunDialog used to watch for. -->
    <GraphRunDialog
      v-if="runDialogOpen"
      :key="runDialogKey"
      :node="selectedNode"
      :pipeline-name="runPipelineName"
      :container="selectedContainer?.label ?? selectedPipelineName"
      :tool-run-id="toolRunId"
      :result="toolResult ?? null"
      :error="toolError ?? null"
      :open="runDialogOpen"
      @update:open="runDialogOpen = $event"
      @run="onRunSubmit"
      @details="openToolRun"
      @toast="emit('toast', $event)"
    />
  </div>
</template>

<style scoped>
.graph-surface :deep(.vue-flow) {
  background-color: rgb(var(--gray-50));
}

.graph-surface :deep(.vue-flow__edge-path) {
  stroke: rgb(var(--gray-400));
  stroke-width: 1.5;
}

.graph-surface :deep(.vue-flow__edge.selected .vue-flow__edge-path) {
  stroke: rgb(var(--blue-400));
}

.graph-surface :deep(.vue-flow__node) {
  font: inherit;
}

/* Run overlay palette (run detail flow): border + tint, so the state reads at a glance.
   pending  → grey dashed, nothing ran yet
   running  → blue border/tint, pulsing halo
   done     → green border/tint
   paused   → yellow border/tint (replay stop)
   failed   → red border/tint
   run-focus→ blue ring on top of the state colours */
.graph-surface :deep(.vue-flow__node.run-state--pending > div:first-child) {
  border-color: rgb(var(--gray-400));
  border-style: dashed;
  background-color: rgb(var(--gray-50));
}

.graph-surface :deep(.vue-flow__node.run-state--done > div:first-child) {
  border-color: rgb(var(--green-400));
  background-color: rgb(var(--green-50));
}

.graph-surface :deep(.vue-flow__node.run-state--failed > div:first-child) {
  border-color: rgb(var(--red-400));
  background-color: rgb(var(--red-50));
}

.graph-surface :deep(.vue-flow__node.run-state--paused > div:first-child) {
  border-color: rgb(var(--yellow-400));
  background-color: rgb(var(--yellow-50));
}

.graph-surface :deep(.vue-flow__node.run-state--running > div:first-child) {
  border-color: rgb(var(--blue-500));
  background-color: rgb(var(--blue-50));
  animation: graph-run-pulse 1.6s ease-in-out infinite;
}

.graph-surface :deep(.vue-flow__node.run-focus > div:first-child) {
  box-shadow: 0 0 0 2px rgb(var(--blue-400) / 0.55);
}

@keyframes graph-run-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgb(var(--blue-400) / 0.5);
  }
  50% {
    box-shadow: 0 0 0 4px rgb(var(--blue-400) / 0);
  }
}

.graph-surface :deep(.vue-flow__node-group) {
  border: 1px dashed rgb(var(--gray-400));
  border-radius: 6px;
  background-color: rgb(var(--gray-100) / 0.55);
  color: rgb(var(--gray-600));
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.graph-surface :deep(.vue-flow__controls) {
  box-shadow: var(--mt-shadow-sm);
}

.graph-surface :deep(.vue-flow__controls-button) {
  background-color: rgb(var(--gray-100));
  border-bottom-color: rgb(var(--gray-300));
  color: rgb(var(--gray-700));
}

.graph-surface :deep(.vue-flow__controls-button:hover) {
  background-color: rgb(var(--gray-200));
}

.graph-surface :deep(.vue-flow__minimap) {
  background-color: rgb(var(--gray-100));
  border: 1px solid rgb(var(--gray-300));
}
</style>
