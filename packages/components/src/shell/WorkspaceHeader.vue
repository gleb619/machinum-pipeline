<script setup lang="ts">
import { HOTKEYS } from '../lib/contract'
import type { UiMode } from '../lib/ui-settings'
import { ICONS } from './icons'

/**
 * Compact workspace header (layout.md §10.6).
 *
 * One segmented control replaces the old toolbar toggle: editor only, editor + flow, flow only.
 * `Alt+G` cycles the same three modes. The split control keeps the legacy
 * `data-testid="toolbar-toggle-graph"` on its `<button>`; its visible label carries the new
 * `data-testid="mode-split"` alias so both automation vocabularies resolve to one click.
 *
 * **Inspect**, **Install** and **Explain** sit immediately before the layout group, in that
 * order. They are disabled (never hidden) when the active tab or config cannot support the
 * action: Inspect needs a run tab, Install needs `scripts.install`, Explain needs a pipeline.
 */
const props = withDefaults(
  defineProps<{
    mode: UiMode
    canExplain?: boolean
    canInspect?: boolean
    canInstall?: boolean
  }>(),
  { canExplain: true, canInspect: false, canInstall: false },
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const emit = defineEmits<{
  'select-mode': [mode: UiMode]
  explain: []
  inspect: []
  install: []
}>()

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

    <button
      type="button"
      data-testid="inspect-button"
      :disabled="!props.canInspect"
      class="inline-flex items-center gap-1 rounded border border-gray-300 bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-40"
      title="Inspect the active run (mt inspect)"
      @click="emit('inspect')"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="h-3 w-3"
      >
        <path v-for="d in ICONS.inspect" :key="d" :d="d" />
      </svg>
      <span>Inspect</span>
    </button>

    <button
      type="button"
      data-testid="install-button"
      :disabled="!props.canInstall"
      class="inline-flex items-center gap-1 rounded border border-gray-300 bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-40"
      title="Run the project install script (mt install)"
      @click="emit('install')"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="h-3 w-3"
      >
        <path v-for="d in ICONS.install" :key="d" :d="d" />
      </svg>
      <span>Install</span>
    </button>

    <button
      type="button"
      data-testid="explain-button"
      :disabled="!props.canExplain"
      class="inline-flex items-center gap-1 rounded border border-gray-300 bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-40"
      title="Explain the pipeline as JSON"
      @click="emit('explain')"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="h-3 w-3"
      >
        <circle cx="8" cy="8" r="5.5" />
        <path d="M8 7.25v3.25" />
        <path d="M8 5.25h.01" />
      </svg>
      <span>Explain</span>
    </button>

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
