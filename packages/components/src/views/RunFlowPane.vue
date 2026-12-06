<script setup lang="ts">
import { ref } from 'vue'
import type { RunStepRef } from '../graph/run-overlay'
import type { RunNodeState } from '../lib/run-detail'
import GraphPane from '../panes/GraphPane.vue'
import type { GraphPaneHandle, GraphRunOverlay, RunFlowPaneHandle } from '../panes/types'

/**
 * Flow half of the run detail view (Info / Split / Flow).
 *
 * Reuses the Studio graph pane with a runtime overlay: node colours follow the checkpoint state,
 * running nodes pulse and edges animate while the run is live. Node Run/Replay are hidden because
 * this pane is a read-only observer of an existing run.
 */
defineProps<{
  /** `mt.json` relative pipeline path (`doc.pipelineFile`). */
  pipelineFile?: string | null
  /** Run's pipeline id — the graph is locked to it (a run is one runnable, never "All"). */
  pipelineId?: string | null
  /** Run's export/process name, shown in the graph header when known. */
  pipelineName?: string | null
  /** Graph node id → checkpoint state. */
  runStates?: Record<string, RunNodeState>
  /** Step currently highlighted in the Info pane. */
  focusStepId?: string | null
  /** Engine step id → graph node index, so the overlay can paint `<pipeline>#<index>` nodes. */
  steps?: readonly RunStepRef[]
}>()

const emit = defineEmits<{
  /** A flow node was picked: selection only, the panel shows its details. */
  'select-node': [payload: { nodeId: string; name: string; kind: string }]
  /** The details panel's Details button: opens the run's per-step inspector. */
  'open-details': [payload: { nodeId: string; stepId: string; pipelineName?: string }]
}>()

const graphRef = ref<GraphPaneHandle | null>(null)

defineExpose<RunFlowPaneHandle>({
  setRunOverlay: (overlay: GraphRunOverlay) => graphRef.value?.setRunOverlay(overlay),
  scrollToStep: (stepId: string) => graphRef.value?.scrollToStep(stepId),
})
</script>

<template>
  <div data-testid="run-flow-pane" class="flex h-full min-h-0 w-full flex-col">
    <GraphPane
      v-if="pipelineFile"
      ref="graphRef"
      :declared="pipelineFile"
      :initial-pipeline="pipelineId ?? null"
      :locked-pipeline="pipelineId ?? null"
      :run-states="runStates ?? {}"
      :focus-step-id="focusStepId ?? null"
      :steps="steps ?? []"
      hide-pipeline-selector
      read-only
      @select-node="emit('select-node', $event)"
      @open-details="emit('open-details', $event)"
    />
    <div
      v-else
      data-testid="run-flow-empty"
      class="flex min-h-[160px] flex-1 items-center justify-center rounded-md border border-dashed border-gray-300 bg-gray-50 px-4 text-center text-xs text-gray-500"
    >
      The run state does not name its pipeline file, so the flow cannot be reconstructed.
    </div>
  </div>
</template>
