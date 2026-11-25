<script setup lang="ts">
import { computed } from 'vue'
import { TEXT, money, stateColor, stateGlyph, stateLabel } from '../lib/contract'
import { shortRunId } from '../workspace/routes'

/**
 * Studio status bar (layout.md §10.7).
 *
 * One line: state dot + STATE, run id, step, items, router cost, then the connection and cursor
 * on the right. Without a run the line carries the §6 empty text.
 */
const props = defineProps<{
  /** Run state (§5). */
  state?: string
  /** Run id (shown short). */
  runId?: string
  step?: { current: number; total: number }
  items?: number
  /** Router cost today, in USD. */
  routerCost?: number
  /** SSE subscription is live. */
  sse?: boolean
  cursor?: { line: number; col: number }
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const stateClass = computed(() => (props.state ? stateColor(props.state) : ''))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stateText = computed(() => (props.state ? stateLabel(props.state) : ''))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stateDot = computed(() => (props.state ? stateGlyph(props.state) : ''))
</script>

<template>
  <footer
    data-testid="status-bar"
    class="flex h-6 shrink-0 items-center gap-3 border-t border-gray-300 bg-gray-100 px-2 text-xs text-gray-600"
  >
    <template v-if="state">
      <span
        data-testid="status-run"
        class="flex items-center gap-1 font-medium uppercase"
        :class="stateClass"
      >
        <span aria-hidden="true">{{ stateDot }}</span>
        {{ stateText }}
      </span>
      <span v-if="runId" class="font-mono">{{ shortRunId(runId) }}</span>
      <span v-if="step">step {{ step.current }}/{{ step.total }}</span>
      <span v-if="items !== undefined">items {{ items }}</span>
    </template>
    <span v-else class="text-gray-500">{{ TEXT.noRunSelected }}</span>

    <span v-if="routerCost !== undefined" class="font-mono">router {{ money(routerCost) }}</span>

    <span class="flex-1" />

    <span data-testid="status-sse" class="font-mono">SSE {{ sse ? '●' : '○' }}</span>
    <span v-if="cursor" class="font-mono">Ln {{ cursor.line }}, Col {{ cursor.col }}</span>
  </footer>
</template>
