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
import { type PipelineGraph, fetchPipelineGraph, pickDefaultGraph } from '../graph/api'
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  createPositionCache,
  layoutWithCache,
} from '../graph/layout'
import { type StepLocation, type StepNodeData, nodeTypes, toStepNodeData } from '../graph/nodes'
import { TEXT } from '../lib/contract'
import type { GraphPaneHandle } from './types'

/**
 * Read-only Studio graph pane (layout.md §10.5).
 *
 * Fetches every pipeline graph in the active tab's runnable (a `defineProcess` has several), lays
 * the selected one out left-to-right with dagre, and fits the view only after Vue Flow has
 * measured the nodes. The first graph with real work (tool/flatMap/tap/subflow/fork) is selected
 * by default; a compact header switches between process pipelines. Selecting a node emits its
 * call site; the pane never edits the pipeline.
 */
const props = defineProps<{
  /** `declared` of the active `pipeline:` tab; `null` for every other tab. */
  declared?: string | null
}>()

const emit = defineEmits<{
  'select-step': [loc: StepLocation]
}>()

const graphs = ref<PipelineGraph[]>([])
const graph = ref<PipelineGraph | null>(null)
const selectedName = ref<string | null>(null)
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
let observer: ResizeObserver | undefined

// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasGraph = computed(() => graph.value !== null && graph.value.nodes.length > 0)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const nodeCountLabel = computed(() => {
  const count = graph.value?.nodes.length ?? 0
  return count === 1 ? '1 node' : `${count} nodes`
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const isEmpty = computed(() => graph.value !== null && graph.value.nodes.length === 0)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasDeclared = computed(() => Boolean(props.declared))

function clearGraph(): void {
  graphs.value = []
  graph.value = null
  selectedName.value = null
  nodes.value = []
  edges.value = []
  nodesReady = false
  pendingFit = false
}

/** Show one graph of the loaded runnable; keeps Vue Flow state in sync. */
function selectGraph(name: string, relayout = false): void {
  const next = graphs.value.find((pipeline) => pipeline.name === name) ?? null
  if (!next) return
  selectedName.value = next.name
  graph.value = next
  if (next.nodes.length === 0) {
    nodes.value = []
    edges.value = []
    pendingFit = false
    return
  }
  applyGraph(next, relayout)
}

function onSelectPipeline(event: Event): void {
  const name = (event.target as HTMLSelectElement).value
  selectGraph(name)
  // The pane is already measured, so `nodes-initialized` will not fire again for the new graph.
  void nextTick().then(() => requestFit())
}

function applyGraph(pipeline: PipelineGraph, relayout: boolean): void {
  const hadNodes = nodes.value.length > 0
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
  const byId = new Map(layout.nodes.map((node) => [node.id, node.position]))

  // Both literals are structurally Vue Flow nodes/edges; the casts keep vue-tsc out of the
  // library's recursive generics (TS2589) without weakening the runtime shape.
  nodes.value = pipeline.nodes.map((node) => ({
    id: node.id,
    type: node.kind,
    position: byId.get(node.id) ?? { x: 0, y: 0 },
    data: toStepNodeData(node),
    draggable: true,
    connectable: false,
    selectable: true,
    width: DEFAULT_NODE_WIDTH,
    height: DEFAULT_NODE_HEIGHT,
  })) as unknown as Node[]
  edges.value = pipeline.edges.map((edge, index) => ({
    id: `${edge.source}->${edge.target}:${index}`,
    source: edge.source,
    target: edge.target,
    type: 'smoothstep',
    animated: false,
    selectable: false,
    focusable: false,
    updatable: false,
  })) as unknown as Edge[]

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
    // Keep the operator's choice across a reload while the pipeline still exists; a fresh tab
    // lands on the first graph that does actual work (not a bare source → target).
    const keep = response.pipelines.some((pipeline) => pipeline.name === selectedName.value)
    const next = keep
      ? (response.pipelines.find((pipeline) => pipeline.name === selectedName.value) ?? null)
      : pickDefaultGraph(response.pipelines)
    if (!next) {
      clearGraph()
      return
    }
    selectGraph(next.name)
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
  const data = event.node.data as StepNodeData | undefined
  if (data?.loc) emit('select-step', data.loc)
}

function onNodeDragStop(event: NodeDragEvent): void {
  for (const node of event.nodes) {
    positions.set(node.id, { x: node.position.x, y: node.position.y })
  }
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
          <option v-for="pipeline in graphs" :key="pipeline.name" :value="pipeline.name">
            {{ pipeline.name }}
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
