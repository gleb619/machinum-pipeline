<script setup lang="ts">
import { computed } from 'vue'
import type { RunStepRef } from '../graph/run-overlay'
import type { RunNodeState } from '../lib/run-detail'
import GraphPane from '../panes/GraphPane.vue'

/**
 * Flow half of the run detail view (Info / Split / Flow).
 *
 * Reuses the Studio graph pane with a runtime overlay: node colours follow the checkpoint state,
 * running nodes pulse and edges animate while the run is live. Node Run/Replay are hidden because
 * this pane is a read-only observer of an existing run.
 */
const props = defineProps<{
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
  /** A flow node was picked: opens the run's per-step inspector. */
  'select-node': [payload: { nodeId: string; name: string; kind: string }]
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const stateCounts = computed(() => {
  const counts: Record<string, number> = {}
  for (const state of Object.values(props.runStates ?? {})) {
    counts[state] = (counts[state] ?? 0) + 1
  }
  return counts
})
</script>

<template>
  <div data-testid="run-flow-pane" class="flex h-full min-h-0 w-full flex-col">
    <GraphPane
      v-if="pipelineFile"
      :declared="pipelineFile"
      :initial-pipeline="pipelineId ?? null"
      :locked-pipeline="pipelineId ?? null"
      :run-states="runStates ?? {}"
      :focus-step-id="focusStepId ?? null"
      :steps="steps ?? []"
      hide-pipeline-selector
      read-only
      @select-node="emit('select-node', $event)"
    />
    <div
      v-else
      data-testid="run-flow-empty"
      class="flex min-h-[160px] flex-1 items-center justify-center rounded-md border border-dashed border-gray-300 bg-gray-50 px-4 text-center text-xs text-gray-500"
    >
      The run state does not name its pipeline file, so the flow cannot be reconstructed.
    </div>
    <p
      v-if="pipelineFile && Object.keys(stateCounts).length > 0"
      data-testid="run-flow-summary"
      class="shrink-0 px-1 pt-1 text-[10px] tabular-nums text-gray-500"
    >
      <span v-for="(count, state) in stateCounts" :key="state" class="mr-2">
        {{ state }}: {{ count }}
      </span>
    </p>
  </div>
</template>
