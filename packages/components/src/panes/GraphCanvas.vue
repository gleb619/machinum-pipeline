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
import { nodeTypes } from '../graph/nodes'
import type { GraphCanvasHandle } from './types'

/**
 * Vue Flow canvas for {@link GraphPane} (layout.md §10.5).
 *
 * Split into its own component on purpose: `GraphPane` survives a tab switch inside `KeepAlive`,
 * so unmounting only this child drops the whole flow instance — its effect scope, reactive
 * node/edge proxies, measured dimensions, minimap and DOM subtree. The pane keeps the plain
 * node/edge snapshot and remounts this canvas without refetching or re-running dagre.
 */
defineProps<{
  nodes: Node[]
  edges: Edge[]
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const emit = defineEmits<{
  'nodes-initialized': []
  'node-click': [event: NodeMouseEvent]
  'node-drag-stop': [event: NodeDragEvent]
}>()

const { fitView } = useVueFlow()
defineExpose<GraphCanvasHandle>({ fitView })
</script>

<template>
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
    @nodes-initialized="emit('nodes-initialized')"
    @node-click="emit('node-click', $event)"
    @node-drag-stop="emit('node-drag-stop', $event)"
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
</template>
