<script setup lang="ts">
import { computed } from 'vue'
import { EDITOR_TEXT } from './editor-text'

/**
 * Compact editor status/actions row (layout.md §10.4).
 *
 * It mirrors the status bar's 24 px height so the chrome keeps one spacing language. The footer is
 * presentational: `EditorPane` owns the source/saved state and runs the Monaco commands, and the
 * workspace header renders this component (`embedded`) instead of the bottom of the editor pane.
 *
 * Run/Replay sit before Save because they act on the step under the caret; both stay disabled
 * until the pane maps a graph step (`hasStep`), so the row never offers a dead action.
 */
const props = withDefaults(
  defineProps<{
    dirty?: boolean
    saving?: boolean
    disabled?: boolean
    /** Monaco marker count for the current model. */
    problems?: number
    /** Last save failure; cleared by the next edit or successful save. */
    error?: string
    /** A graph step is mapped under the editor caret; enables Run/Replay. */
    hasStep?: boolean
    /**
     * Rendered inside the workspace header row: no own border/background, fills the free space and
     * may shrink instead of pushing the header controls out of view.
     */
    embedded?: boolean
  }>(),
  {
    dirty: false,
    saving: false,
    disabled: false,
    problems: 0,
    error: '',
    hasStep: false,
    embedded: false,
  },
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const rootClass = computed(() =>
  props.embedded
    ? 'h-6 min-w-0 flex-1 flex items-center gap-1 px-1 text-[11px] text-gray-600'
    : 'h-6 shrink-0 flex items-center gap-1 border-t border-gray-300 bg-gray-100 px-2 text-[11px] text-gray-600',
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const RUN_ACTION = { label: '▶ Run', title: 'Run step (Ctrl+Enter)' }
// biome-ignore lint/correctness/noUnusedVariables: used in template
const REPLAY_ACTION = { label: '↻ Replay', title: 'Replay to this step (Ctrl+Shift+Enter)' }

const emit = defineEmits<{
  run: []
  replay: []
  save: []
  format: []
  find: []
  problems: []
  revert: []
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const status = computed(() => {
  if (props.saving) return EDITOR_TEXT.saving
  return props.dirty ? EDITOR_TEXT.unsaved : EDITOR_TEXT.saved
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const statusClass = computed(() => (props.dirty ? 'text-amber-600' : 'text-gray-500'))

// biome-ignore lint/correctness/noUnusedVariables: used in template
function command(action: 'format' | 'find' | 'problems'): void {
  if (props.disabled || props.saving) return
  if (action === 'format') emit('format')
  else if (action === 'find') emit('find')
  else emit('problems')
}
</script>

<template>
  <footer
    data-testid="editor-footer"
    :class="rootClass"
    role="toolbar"
    :aria-label="EDITOR_TEXT.footerLabel"
  >
    <span
      data-testid="editor-status"
      class="mr-1 border-r border-gray-300 pr-2 font-medium"
      :class="statusClass"
      aria-live="polite"
      >{{ status }}</span
    >

    <button
      type="button"
      data-testid="editor-run"
      class="rounded px-1.5 py-0.5 hover:bg-gray-200 disabled:opacity-40"
      :disabled="disabled || saving || !hasStep"
      :title="RUN_ACTION.title"
      :aria-label="RUN_ACTION.title"
      @click="emit('run')"
    >
      {{ RUN_ACTION.label }}
    </button>
    <button
      type="button"
      data-testid="editor-replay"
      class="rounded px-1.5 py-0.5 hover:bg-gray-200 disabled:opacity-40"
      :disabled="disabled || saving || !hasStep"
      :title="REPLAY_ACTION.title"
      :aria-label="REPLAY_ACTION.title"
      @click="emit('replay')"
    >
      {{ REPLAY_ACTION.label }}
    </button>
    <button
      type="button"
      data-testid="editor-save"
      class="rounded px-1.5 py-0.5 hover:bg-gray-200 disabled:opacity-40"
      :disabled="disabled || saving || !dirty"
      :title="EDITOR_TEXT.saveTitle"
      :aria-label="EDITOR_TEXT.saveTitle"
      @click="emit('save')"
    >
      {{ EDITOR_TEXT.save }}
    </button>
    <button
      type="button"
      data-testid="editor-format"
      class="rounded px-1.5 py-0.5 hover:bg-gray-200 disabled:opacity-40"
      :disabled="disabled || saving"
      :title="EDITOR_TEXT.formatTitle"
      :aria-label="EDITOR_TEXT.formatTitle"
      @click="command('format')"
    >
      {{ EDITOR_TEXT.format }}
    </button>
    <button
      type="button"
      data-testid="editor-find"
      class="rounded px-1.5 py-0.5 hover:bg-gray-200 disabled:opacity-40"
      :disabled="disabled || saving"
      :title="EDITOR_TEXT.findTitle"
      :aria-label="EDITOR_TEXT.findTitle"
      @click="command('find')"
    >
      {{ EDITOR_TEXT.find }}
    </button>
    <button
      type="button"
      data-testid="editor-problems"
      class="rounded px-1.5 py-0.5 hover:bg-gray-200 disabled:opacity-40"
      :disabled="disabled || saving"
      :title="EDITOR_TEXT.problemsTitle"
      :aria-label="EDITOR_TEXT.problemsTitle"
      @click="command('problems')"
    >
      {{ EDITOR_TEXT.problems }}
      <span
        data-testid="editor-problems-count"
        class="ml-0.5 rounded bg-gray-200 px-1 tabular-nums"
        >{{ problems }}</span
      >
    </button>
    <button
      type="button"
      data-testid="editor-revert"
      class="rounded px-1.5 py-0.5 hover:bg-gray-200 disabled:opacity-40"
      :disabled="disabled || saving || !dirty"
      :title="EDITOR_TEXT.revertTitle"
      :aria-label="EDITOR_TEXT.revertTitle"
      @click="emit('revert')"
    >
      {{ EDITOR_TEXT.revert }}
    </button>

    <span
      v-if="error"
      data-testid="editor-save-error"
      class="ml-auto min-w-0 max-w-[45%] truncate text-red-600"
      :title="error"
      role="alert"
      >{{ error }}</span
    >
  </footer>
</template>
