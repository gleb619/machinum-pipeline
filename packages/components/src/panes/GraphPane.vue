<script setup lang="ts">
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import {
  type Edge,
  type Node,
  type NodeDragEvent,
  type NodeMouseEvent,
  VueFlow,
  useVueFlow,
} from '@vue-flow/core'
import { MiniMap } from '@vue-flow/minimap'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  ALL_PIPELINES,
  type PipelineGraph,
  type PipelineGraphEdge,
  type PipelineGraphNode,
  aggregatePipelines,
  fetchPipelineGraph,
  pipelineSelector,
} from '../graph/api'
import { expandGraph, isForkWithBranches } from '../graph/expand'
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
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
import { TEXT } from '../lib/contract'
import type { GraphPaneHandle } from './types'

/**
 * Read-only Studio graph pane (layout.md §10.5).
 *
 * Fetches every pipeline graph in the active tab's runnable (a `defineProcess` has several),
 * lays the selected one out left-to-right with dagre, and fits the view only after Vue Flow has
 * measured the nodes. A process opens on "All pipelines", one read-only lane per child; the
 * compact header can narrow it to a single pipeline. Clicking a node opens its details and
 * reveals the call site; the pane never edits the pipeline or calls the run API itself.
 */
const props = defineProps<{
  /** `declared` of the active `pipeline:` tab; `null` for every other tab. */
  declared?: string | null
}>()

const emit = defineEmits<{
  'select-step': [loc: StepLocation]
  'run-pipeline': [payload: { pipelineName?: string }]
  'replay-pipeline': [payload: { pipelineName?: string }]
}>()

/** Gap between a lane label and its first node row. */
const LANE_HEADER = 32
/** Gap between two pipeline lanes in the aggregate graph. */
const LANE_FOOTER = 56
const LANE_LABEL_WIDTH = 200
const LANE_LABEL_HEIGHT = 28

const graphs = ref<PipelineGraph[]>([])
const graph = ref<PipelineGraph | null>(null)
const selectedName = ref<string | null>(null)
const selectedNode = ref<PipelineGraphNode | null>(null)
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
const loading = ref(false)
const error = ref<string | null>(null)
const nodes = shallowRef<Node[]>([])
const edges = ref<Edge[]>([])
const paneRoot = ref<HTMLDivElement | null>(null)

const positions = createPositionCache()
const { fitView } = useVueFlow()

let loadSeq = 0
let currentDeclared: string | null = null
let nodesReady = false
let pendingFit = false
let resizeTimer: ReturnType<typeof setTimeout> | undefined
let copyTimer: ReturnType<typeof setTimeout> | undefined
let observer: ResizeObserver | undefined
/** Plain map so a click payload finds its node without scanning lanes. */
let nodeIndex = new Map<string, PipelineGraphNode>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasGraph = computed(() => graph.value !== null && graph.value.nodes.length > 0)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const nodeCountLabel = computed(() => {
  const count = graph.value ? expandGraph(graph.value).nodes.length : 0
  return count === 1 ? '1 node' : `${count} nodes`
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const isEmpty = computed(() => graph.value !== null && graph.value.nodes.length === 0)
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
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedLane = computed(() => {
  const node = selectedNode.value
  if (!node || node.lane === undefined) return null
  return graph.value?.lanes?.find((lane) => lane.index === node.lane) ?? null
})
/** Branch lane of the selected node (a tool inside a fork branch); null elsewhere. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedBranch = computed(() => {
  const node = selectedNode.value
  if (!node?.branch) return null
  return { name: node.branch, pipelineId: node.pipelineId ?? node.branch }
})
/** Pipeline named in the details panel: the branch pipeline id wins over the lane pipeline. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedPipelineName = computed(
  () => selectedBranch.value?.pipelineId ?? selectedLane.value?.name ?? null,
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
const copyLabel = computed(() => {
  if (copyState.value === 'copied') return 'Copied'
  if (copyState.value === 'failed') return 'Copy failed'
  return 'Copy step'
})

function clearDetails(): void {
  selectedNode.value = null
  copyState.value = 'idle'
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

function onSelectPipeline(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  selectGraph(value)
  // The pane is already measured, so `nodes-initialized` will not fire again for the new graph.
  void nextTick().then(() => requestFit())
}

function layoutOne(
  pipeline: PipelineGraph,
  relayout: boolean,
  offsetY: number,
): { positioned: Map<string, { x: number; y: number }>; minX: number; height: number } {
  const layout = layoutWithCache(
    pipeline.nodes.map((node) => ({
      id: node.id,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    })),
    pipeline.edges,
    positions,
    { relayout },
  )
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
  }
}

function applyGraph(pipeline: PipelineGraph, relayout: boolean): void {
  const hadNodes = nodes.value.length > 0
  const nextNodes: Node[] = []
  const index = new Map<string, PipelineGraphNode>()
  const positioned = new Map<string, { x: number; y: number }>()
  // Fork branches are real nodes: fan-out fork → branch.entry, join branch.exit → downstream.
  const expandedNodes: PipelineGraphNode[] = []
  const expandedEdges: PipelineGraphEdge[] = []

  const lanes = pipeline.lanes ?? []
  if (lanes.length > 1) {
    let offsetY = 0
    for (const lane of lanes) {
      const laneNodes = pipeline.nodes.filter((node) => node.lane === lane.index)
      const laneIds = new Set(laneNodes.map((node) => node.id))
      const laneEdges = pipeline.edges.filter(
        (edge) => laneIds.has(edge.source) && laneIds.has(edge.target),
      )
      const expanded = expandGraph({ nodes: laneNodes, edges: laneEdges })
      const result = layoutOne(
        { name: lane.name, nodes: expanded.nodes, edges: expanded.edges },
        relayout,
        offsetY + LANE_HEADER,
      )
      for (const [id, position] of result.positioned) positioned.set(id, position)
      nextNodes.push({
        id: `lane:${lane.index}:${lane.name}`,
        type: 'lane',
        position: { x: result.minX, y: offsetY },
        data: { lane: lane.name, count: lane.nodeCount } satisfies LaneNodeData,
        draggable: false,
        connectable: false,
        selectable: false,
        focusable: false,
        width: LANE_LABEL_WIDTH,
        height: LANE_LABEL_HEIGHT,
      } as unknown as Node)
      expandedNodes.push(...expanded.nodes)
      expandedEdges.push(...expanded.edges)
      offsetY += LANE_HEADER + result.height + LANE_FOOTER
    }
  } else {
    const expanded = expandGraph(pipeline)
    const result = layoutOne(
      { name: pipeline.name, nodes: expanded.nodes, edges: expanded.edges },
      relayout,
      0,
    )
    for (const [id, position] of result.positioned) positioned.set(id, position)
    expandedNodes.push(...expanded.nodes)
    expandedEdges.push(...expanded.edges)
  }

  for (const node of expandedNodes) {
    index.set(node.id, node)
    nextNodes.push({
      id: node.id,
      type: node.kind,
      position: positioned.get(node.id) ?? { x: 0, y: 0 },
      data: toStepNodeData(node),
      draggable: true,
      connectable: false,
      selectable: true,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    } as unknown as Node)
  }
  // Both literals are structurally Vue Flow nodes/edges; the casts keep vue-tsc out of the
  // library's recursive generics (TS2589) without weakening the runtime shape.
  nodes.value = nextNodes
  edges.value = expandedEdges.map((edge, edgeIndex) => ({
    id: `${edge.source}->${edge.target}:${edgeIndex}`,
    source: edge.source,
    target: edge.target,
    type: 'smoothstep',
    animated: false,
    selectable: false,
    focusable: false,
    updatable: false,
  })) as unknown as Edge[]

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
  void fitView({ padding: 0.2 }).catch(() => undefined)
}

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
    const response = await fetchPipelineGraph(declared)
    if (seq !== loadSeq) return
    if (response.pipelines.length === 0) {
      clearGraph()
      return
    }
    graphs.value = response.pipelines
    // Keep the operator's choice across a reload while it still exists; a fresh process lands on
    // the aggregate lane view, a single pipeline on itself.
    const available = pipelineSelector(response.pipelines)
    const keep = available.options.some((option) => option.value === selectedName.value)
    const nextValue = keep ? (selectedName.value as string) : available.defaultValue
    selectGraph(nextValue)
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

function retry(): void {
  void reload(props.declared ?? null)
}

function onNodeClick(event: NodeMouseEvent): void {
  const node = nodeIndex.get(event.node.id)
  if (!node) return
  selectedNode.value = node
  copyState.value = 'idle'
  const data = event.node.data as StepNodeData | undefined
  if (data?.loc) emit('select-step', data.loc)
}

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

function runSelected(): void {
  if (!selectedNode.value) return
  emit('run-pipeline', actionPayload())
}

function replaySelected(): void {
  if (!selectedNode.value) return
  emit('replay-pipeline', actionPayload())
}

async function copySelected(): Promise<void> {
  const node = selectedNode.value
  if (!node) return
  const text = node.uri ?? node.name
  try {
    await navigator.clipboard.writeText(text)
    copyState.value = 'copied'
  } catch {
    copyState.value = 'failed'
  }
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copyState.value = 'idle'
  }, 1500)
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

onMounted(() => {
  if (!paneRoot.value || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(onResize)
  observer.observe(paneRoot.value)
})

onBeforeUnmount(() => {
  loadSeq++
  observer?.disconnect()
  if (resizeTimer) clearTimeout(resizeTimer)
  if (copyTimer) clearTimeout(copyTimer)
})

defineExpose<GraphPaneHandle>({ autoLayout, reload: () => reload(props.declared ?? null) })
</script>

<template>
  <div
    ref="paneRoot"
    data-testid="graph-pane"
    class="graph-surface relative flex h-full min-h-[320px] w-full flex-col overflow-hidden rounded-md border border-gray-300 bg-gray-50"
    style="height: 100%"
  >
    <div
      v-if="hasGraph"
      data-testid="graph-header"
      class="flex shrink-0 items-center gap-2 border-b border-gray-300 bg-gray-100 px-2 py-1 text-[11px] text-gray-600"
    >
      <label v-if="graphs.length > 1" class="flex min-w-0 items-center gap-1">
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
      <VueFlow
        :nodes="nodes"
        :edges="edges"
        :node-types="nodeTypes"
        :nodes-draggable="true"
        :nodes-connectable="false"
        :elements-selectable="true"
        :edges-updatable="false"
        :delete-key-code="null"
        :fit-view-on-init="false"
        :min-zoom="0.2"
        :max-zoom="2"
        class="h-full w-full"
        @nodes-initialized="onNodesInitialized"
        @node-click="onNodeClick"
        @node-drag-stop="onNodeDragStop"
      >
        <Background variant="dots" :gap="18" :size="1.2" color="rgb(var(--gray-300))" />
        <Controls
          position="bottom-left"
          :fit-view-params="{ padding: 0.2 }"
          :show-interactive="false"
        />
        <MiniMap
          class="hidden min-[1100px]:block"
          position="bottom-right"
          node-color="rgb(var(--gray-400))"
          node-stroke-color="rgb(var(--gray-500))"
          :node-border-radius="4"
          :node-stroke-width="1"
          mask-color="rgb(var(--gray-50) / 0.72)"
          mask-stroke-color="rgb(var(--gray-300))"
          :width="140"
          :height="90"
          pannable
          zoomable
          aria-label="Pipeline minimap"
        />
      </VueFlow>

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

        <div class="mt-2 grid grid-cols-2 gap-1">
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
            title="Start a new run"
            @click="replaySelected"
          >
            Replay
          </button>
          <button
            type="button"
            data-testid="graph-action-copy"
            class="col-span-2 rounded border border-gray-300 bg-gray-50 px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100"
            @click="copySelected"
          >
            {{ copyLabel }}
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
