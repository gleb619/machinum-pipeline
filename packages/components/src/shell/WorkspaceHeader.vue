<script setup lang="ts">
import { HOTKEYS } from '../lib/contract'
import type { UiMode } from '../lib/ui-settings'
import EditorFooter from '../panes/EditorFooter.vue'
import type { EditorPaneHandle } from '../panes/types'
import { ICONS } from './icons'

/**
 * Compact workspace header (layout.md §10.6).
 *
 * One segmented control replaces the old toolbar toggle: editor only, editor + flow, flow only.
 * `Alt+G` cycles the same three modes. The split control keeps the legacy
 * `data-testid="toolbar-toggle-graph"` on its `<button>`; its visible label carries the new
 * `data-testid="mode-split"` alias so both automation vocabularies resolve to one click.
 *
 * **Explain** and **Arrange** sit immediately before the layout group. Explain is disabled (never
 * hidden) when there is no active pipeline. Arrange is only meaningful outside editor-only mode,
 * so it is hidden there and emits `auto-layout` to the active graph pane.
 *
 * The editor footer (save/format/find/problems/revert + hints toggle + dirty state) moved out of
 * the editor pane into this row: the header renders `EditorFooter` whenever a live pane handle is
 * supplied, so the editor keeps its full height. The footer is presentational and the header
 * forwards every action to the handle — the pane stays the single owner of the buffer.
 */
const props = withDefaults(
  defineProps<{
    mode: UiMode
    canExplain?: boolean
    /** Active pipeline editor pane; absent on non-pipeline tabs, in flow-only mode, and while loading. */
    editor?: EditorPaneHandle | null
    /** Whether the editor's inline run hints (CodeLens rows) are visible. */
    showHints?: boolean
  }>(),
  { canExplain: true, editor: null, showHints: true },
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const emit = defineEmits<{
  'select-mode': [mode: UiMode]
  explain: []
  'auto-layout': []
  'toggle-hints': []
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onSave(): void {
  void props.editor?.save()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onAction(action: 'format' | 'find' | 'problems' | 'revert'): void {
  props.editor?.[action]()
}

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
    class="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-300 bg-gray-50 px-2 py-0.5"
  >
    <span class="text-[11px] font-medium uppercase tracking-wide text-gray-500">Workspace</span>

    <EditorFooter
      v-if="props.editor"
      :embedded="true"
      :dirty="props.editor.footer.dirty"
      :saving="props.editor.footer.saving"
      :disabled="props.editor.footer.disabled"
      :problems="props.editor.footer.problems"
      :error="props.editor.footer.error"
      :has-step="props.editor.footer.hasStep ?? false"
      :hints="props.showHints"
      @save="onSave"
      @run="props.editor?.runAtCursor?.()"
      @replay="props.editor?.replayAtCursor?.()"
      @format="onAction('format')"
      @find="onAction('find')"
      @problems="onAction('problems')"
      @revert="onAction('revert')"
      @toggle-hints="emit('toggle-hints')"
    />
    <span v-else class="flex-1" />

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

    <button
      v-if="props.mode !== 'editor'"
      type="button"
      data-testid="workspace-header-auto-layout"
      class="inline-flex items-center gap-1 rounded border border-gray-300 bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 transition-opacity hover:opacity-80"
      title="Auto-layout the flow"
      @click="emit('auto-layout')"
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
        <path v-for="d in ICONS.layout" :key="d" :d="d" />
      </svg>
      <span>Arrange</span>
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
