<script setup lang="ts">
import { computed } from 'vue'
import { TEXT, money, stateColor, stateLabel } from '../lib/contract'
import { shortRunId } from '../workspace/routes'
import { ICONS, type IconName } from './icons'

/**
 * Studio status bar (layout.md §10.7).
 *
 * One line: state icon + STATE, run id, step, items, router cost, then the connection and cursor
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

/** Solid playback glyphs from the shared shell set (same source as `toolbar-pause`). */
const STATE_ICONS: Readonly<Record<string, IconName>> = {
  running: 'playSolid',
  paused: 'pauseSolid',
}

/** Terminal states draw as filled marks; the shared set only carries playback controls. */
const LOCAL_STATE_ICONS: Readonly<Record<string, readonly string[]>> = {
  done: ['M3.9 7.4 6.4 9.9 12.1 4.2 13.2 5.3 6.4 12 2.8 8.5z'],
  failed: [
    'M4.2 3.1 8 6.9 11.8 3.1 12.9 4.2 9.1 8 12.9 11.8 11.8 12.9 8 9.1 4.2 12.9 3.1 11.8 6.9 8 3.1 4.2z',
  ],
}

const FALLBACK_STATE_ICON: readonly string[] = ['M8 3.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6z']

// biome-ignore lint/correctness/noUnusedVariables: used in template
const stateClass = computed(() => (props.state ? stateColor(props.state) : ''))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stateText = computed(() => (props.state ? stateLabel(props.state) : ''))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stateIcon = computed<readonly string[]>(() => {
  if (!props.state) return []
  const shared = STATE_ICONS[props.state]
  return shared ? ICONS[shared] : (LOCAL_STATE_ICONS[props.state] ?? FALLBACK_STATE_ICON)
})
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
        <svg
          aria-hidden="true"
          data-testid="status-run-icon"
          viewBox="0 0 16 16"
          fill="currentColor"
          stroke="none"
          class="h-2.5 w-2.5 shrink-0"
        >
          <path v-for="d in stateIcon" :key="d" :d="d" />
        </svg>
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
