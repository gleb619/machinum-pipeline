<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { TEXT, money, stateColor, stateLabel } from '../lib/contract'
import type { LiveState, LiveTier } from '../lib/transport/live'
import { shortRunId } from '../workspace/routes'
import StatusTransportModal from './StatusTransportModal.vue'
import { ICONS, type IconName } from './icons'
import { TIER_CLASS, TIER_GLYPH, TIER_HINT, TIER_LABEL, idleLiveState } from './transport-status'
import type { StatusTransportModalHandle } from './types'

/**
 * Studio status bar (layout.md §10.7).
 *
 * One line: state icon + STATE, run id, step, items, router cost, then the connection and cursor
 * on the right. Without a run the line carries the §6 empty text.
 *
 * The connection segment is a button opening the transport status modal (T442). It teleports to
 * `body` on purpose: this row is a flex child of an `overflow-hidden` root, so an in-place panel
 * would be clipped by the footer.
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
  /** Live transport snapshot (T441); `sse` until the ladder reports otherwise. */
  live?: LiveState
  cursor?: { line: number; col: number }
}>()

const trigger = ref<HTMLButtonElement | null>(null)
/**
 * The modal owns its visibility (T469): StatusBar drives it through the exposed handle and keeps
 * `statusOpen` only as the mirror `aria-expanded` needs.
 */
const statusModal = ref<StatusTransportModalHandle | null>(null)
const statusOpen = ref(false)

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

const live = computed<LiveState>(() => props.live ?? idleLiveState())
const tier = computed<LiveTier>(() => live.value.tier)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const sseGlyph = computed(() => TIER_GLYPH[tier.value])
const sseLabel = computed(() => TIER_LABEL[tier.value])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const sseClass = computed(() => TIER_CLASS[tier.value])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const sseHint = computed(() => `${sseLabel.value}: ${TIER_HINT[tier.value]}`)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggleStatus(): void {
  if (statusOpen.value) {
    statusModal.value?.close()
    return
  }
  statusOpen.value = true
  statusModal.value?.open()
}

/** The trigger owns the focus restore; the modal never touches the element that opened it. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onStatusClose(): void {
  statusOpen.value = false
  void nextTick(() => trigger.value?.focus())
}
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

    <button
      type="button"
      ref="trigger"
      data-testid="status-sse"
      class="shrink-0 rounded px-1 font-mono hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-400"
      :class="sseClass"
      aria-haspopup="dialog"
      :aria-expanded="statusOpen"
      :aria-label="sseHint"
      :title="`${sseHint} Click for details.`"
      @click="toggleStatus"
    >
      <span aria-hidden="true">{{ sseGlyph }}</span> {{ sseLabel }}
    </button>
    <span v-if="cursor" class="font-mono">Ln {{ cursor.line }}, Col {{ cursor.col }}</span>

    <StatusTransportModal
      ref="statusModal"
      :live="live"
      :run-id="runId"
      :run-state="state"
      @close="onStatusClose"
    />
  </footer>
</template>
