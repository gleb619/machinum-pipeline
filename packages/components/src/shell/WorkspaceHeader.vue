<script setup lang="ts">
import { HOTKEYS } from '../lib/contract'
import type { UiMode } from '../lib/ui-settings'

/**
 * Compact workspace header (layout.md §10.6).
 *
 * One segmented control replaces the old toolbar toggle: editor only, editor + flow, flow only.
 * `Alt+G` cycles the same three modes. The split control keeps the legacy
 * `data-testid="toolbar-toggle-graph"` on its `<button>`; its visible label carries the new
 * `data-testid="mode-split"` alias so both automation vocabularies resolve to one click.
 */
const props = defineProps<{ mode: UiMode }>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const emit = defineEmits<{ 'select-mode': [mode: UiMode] }>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const MODES: ReadonlyArray<{ id: UiMode; label: string }> = [
  { id: 'editor', label: 'Editor' },
  { id: 'split', label: 'Split' },
  { id: 'flow', label: 'Flow' },
]

// biome-ignore lint/correctness/noUnusedVariables: used in template
function isActive(mode: UiMode): boolean {
  return props.mode === mode
}
</script>

<template>
  <header
    data-testid="workspace-header"
    class="flex h-8 shrink-0 items-center gap-3 border-b border-gray-300 bg-gray-50 px-2"
  >
    <span class="text-[11px] font-medium uppercase tracking-wide text-gray-500">Workspace</span>
    <span class="flex-1" />

    <div
      role="group"
      aria-label="Workspace layout"
      class="inline-flex items-center rounded-md border border-gray-300 bg-gray-100 p-0.5"
    >
      <button
        v-for="item in MODES"
        :key="item.id"
        type="button"
        :data-testid="item.id === 'split' ? 'toolbar-toggle-graph' : `mode-${item.id}`"
        :aria-pressed="isActive(item.id)"
        :title="item.id === 'split' ? `Split (${HOTKEYS.toggleGraph})` : item.label"
        :data-tooltip="item.id === 'split' ? `Split (${HOTKEYS.toggleGraph})` : item.label"
        :aria-keyshortcuts="item.id === 'split' ? HOTKEYS.toggleGraph : undefined"
        class="rounded px-2.5 py-0.5 text-[11px] font-medium transition-colors"
        :class="
          isActive(item.id)
            ? 'bg-white text-gray-900 shadow-sm'
            : 'text-gray-600 hover:text-gray-900'
        "
        @click="emit('select-mode', item.id)"
      >
        <span
          v-if="item.id === 'split'"
          data-testid="mode-split"
          :aria-pressed="isActive('split')"
        >
          {{ item.label }}
        </span>
        <template v-else>{{ item.label }}</template>
      </button>
    </div>
  </header>
</template>
