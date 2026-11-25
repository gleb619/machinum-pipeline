<script setup lang="ts">
import { computed } from 'vue'
import { BUTTONS, HOTKEYS } from '../lib/contract'
import { ICONS } from './icons'
import type { ToolbarTarget } from './types'

/**
 * Studio toolbar (layout.md §10.3).
 *
 * All six buttons render; a button is `disabled` (never hidden) when the active tab cannot act.
 * The buttons read the **active tab's** pipeline/run only — the target rule.
 *
 * Labels are word-only from `BUTTONS`; the glyph is a 16×16 inline SVG (`shell/icons.ts`).
 * `aria-keyshortcuts`/`title`/`data-tooltip` come from `HOTKEYS`; `HotkeyHost` installs the
 * window listener and `html.show-hotkeys` reveals the bubbles while Alt is held.
 */
const props = defineProps<{
  /** Active tab title / breadcrumb. */
  title: string
  /** The active tab's pipeline or run; `null` when the active tab has no target. */
  target: ToolbarTarget | null
  /** Flow panel visibility; Auto-layout only makes sense while it is on screen. */
  graphVisible?: boolean
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const emit = defineEmits<{
  run: []
  pause: []
  resume: []
  stop: []
  'auto-layout': []
  save: []
  'toggle-graph': []
}>()

// Run/Pause/Resume call the existing API from App. Stop needs `POST /api/runs/:id/stop`, Save
// needs a write API (v1.1) and Auto-layout needs the flow panel on screen. Disabled, not hidden.
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canRun = computed(() => props.target?.kind === 'pipeline')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canPause = computed(() => props.target?.kind === 'run' && props.target.state === 'running')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canResume = computed(() => props.target?.kind === 'run' && props.target.state === 'paused')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canStop = computed(() => false)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canAutoLayout = computed(
  () => props.graphVisible === true && props.target?.kind === 'pipeline',
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canSave = computed(() => false)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const BASE =
  'inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-opacity disabled:cursor-not-allowed disabled:opacity-40'
// biome-ignore lint/correctness/noUnusedVariables: used in template
const GREEN = 'bg-green-400 text-gray-50 hover:opacity-90'
// biome-ignore lint/correctness/noUnusedVariables: used in template
const YELLOW = 'bg-yellow-400 text-gray-50 hover:opacity-90'
// biome-ignore lint/correctness/noUnusedVariables: used in template
const RED = 'bg-red-400 text-gray-50 hover:opacity-90'
// biome-ignore lint/correctness/noUnusedVariables: used in template
const NEUTRAL = 'border border-gray-300 bg-gray-100 text-gray-700 hover:opacity-80'

// biome-ignore lint/correctness/noUnusedVariables: used in template
function hint(label: string, shortcut: string): string {
  return `${label} (${shortcut})`
}
</script>

<template>
  <header
    data-testid="toolbar"
    class="flex h-10 shrink-0 items-center gap-3 border-b border-gray-300 bg-gray-100 px-2"
  >
    <div class="flex min-w-0 shrink items-center gap-2">
      <span class="font-serif text-lg font-semibold text-gray-900">Mt</span>
      <span v-if="title" class="truncate text-sm text-gray-600">&#9656; {{ title }}</span>
    </div>

    <div class="flex flex-1 items-center justify-center gap-2">
      <button
        type="button"
        data-testid="toolbar-run"
        :disabled="!canRun"
        :class="[BASE, GREEN]"
        :title="hint(BUTTONS.run, HOTKEYS.run)"
        :data-tooltip="hint(BUTTONS.run, HOTKEYS.run)"
        :aria-keyshortcuts="HOTKEYS.run"
        @click="emit('run')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.play" :key="d" :d="d" />
        </svg>
        <span>{{ BUTTONS.run }}</span>
      </button>
      <button
        type="button"
        data-testid="toolbar-pause"
        :disabled="!canPause"
        :class="[BASE, YELLOW]"
        :title="hint(BUTTONS.pause, HOTKEYS.pause)"
        :data-tooltip="hint(BUTTONS.pause, HOTKEYS.pause)"
        :aria-keyshortcuts="HOTKEYS.pause"
        @click="emit('pause')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.pause" :key="d" :d="d" />
        </svg>
        <span>{{ BUTTONS.pause }}</span>
      </button>
      <button
        type="button"
        data-testid="toolbar-resume"
        :disabled="!canResume"
        :class="[BASE, GREEN]"
        :title="hint(BUTTONS.resume, HOTKEYS.resume)"
        :data-tooltip="hint(BUTTONS.resume, HOTKEYS.resume)"
        :aria-keyshortcuts="HOTKEYS.resume"
        @click="emit('resume')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.play" :key="d" :d="d" />
        </svg>
        <span>{{ BUTTONS.resume }}</span>
      </button>
      <button
        type="button"
        data-testid="toolbar-stop"
        :disabled="!canStop"
        :class="[BASE, RED]"
        :title="hint(BUTTONS.stop, HOTKEYS.stop)"
        :data-tooltip="hint(BUTTONS.stop, HOTKEYS.stop)"
        :aria-keyshortcuts="HOTKEYS.stop"
        @click="emit('stop')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.stop" :key="d" :d="d" />
        </svg>
        <span>{{ BUTTONS.stop }}</span>
      </button>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <button
        type="button"
        data-testid="toolbar-toggle-graph"
        :aria-pressed="graphVisible === true"
        aria-label="Toggle flow panel"
        :title="hint('Flow', HOTKEYS.toggleGraph)"
        :data-tooltip="hint('Flow', HOTKEYS.toggleGraph)"
        :aria-keyshortcuts="HOTKEYS.toggleGraph"
        class="inline-flex h-7 w-7 items-center justify-center rounded-md border"
        :class="
          graphVisible === true
            ? 'border-blue-400 bg-blue-400/10 text-blue-600'
            : 'border-gray-300 bg-gray-100 text-gray-600 hover:opacity-80'
        "
        @click="emit('toggle-graph')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.layout" :key="d" :d="d" />
        </svg>
      </button>
      <button
        type="button"
        data-testid="toolbar-auto-layout"
        :disabled="!canAutoLayout"
        :class="[BASE, NEUTRAL]"
        :title="hint(BUTTONS.autoLayout, HOTKEYS.autoLayout)"
        :data-tooltip="hint(BUTTONS.autoLayout, HOTKEYS.autoLayout)"
        :aria-keyshortcuts="HOTKEYS.autoLayout"
        @click="emit('auto-layout')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.layout" :key="d" :d="d" />
        </svg>
        <span>{{ BUTTONS.autoLayout }}</span>
      </button>
      <button
        type="button"
        data-testid="toolbar-save"
        :disabled="!canSave"
        :class="[BASE, NEUTRAL]"
        :title="hint(BUTTONS.save, HOTKEYS.save)"
        :data-tooltip="hint(BUTTONS.save, HOTKEYS.save)"
        :aria-keyshortcuts="HOTKEYS.save"
        @click="emit('save')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.save" :key="d" :d="d" />
        </svg>
        <span>{{ BUTTONS.save }}</span>
      </button>
    </div>
  </header>
</template>
