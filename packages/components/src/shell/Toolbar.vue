<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AgentChatPanel from '../components/AgentChatPanel.vue'
import HistoryDrawer from '../components/HistoryDrawer.vue'
import NotificationCenter from '../components/NotificationCenter.vue'
import { BUTTONS, HOTKEYS } from '../lib/contract'
import type { ProjectOption } from '../lib/projects-api'
import type { SearchResult } from '../lib/search-api'
import { AUTOSAVE_LABELS, AUTOSAVE_MODES, type AutosaveMode } from '../lib/ui-settings'
import SearchBox from './SearchBox.vue'
import { ICONS } from './icons'
import type { ToolbarTarget } from './types'

/**
 * Studio toolbar (layout.md §10.3).
 *
 * All six buttons render; a button is `disabled` (never hidden) when the active tab cannot act.
 * The buttons read the **active tab's** pipeline/run only — the target rule.
 *
 * Labels are word-only from `BUTTONS`; the glyph is a 16×16 inline SVG (`shell/icons.ts`).
 * Playback controls use the solid glyphs; save/layout stay outline so the bar keeps one visual
 * weight. `aria-keyshortcuts`/`title`/`data-tooltip` come from `HOTKEYS`; `HotkeyHost` installs
 * the window listener and `html.show-hotkeys` reveals the bubbles while Alt is held.
 *
 * The layout switch and flow auto-layout live in `WorkspaceHeader`; this bar owns neither.
 *
 * Save is a split control: the primary button writes the buffer, the caret opens the autosave
 * policy menu (`settings.ui.editor.autosave`). The policy is durable UI state owned by App, so
 * this component only mirrors `autosave` and emits `select-autosave`.
 *
 * The project selector only renders when `/api/projects` finds more than one sibling project;
 * selecting one emits `select-project` and App switches in place (history API + store refetch).
 */
const props = withDefaults(
  defineProps<{
    /** Active tab title / breadcrumb. */
    title: string
    /** The active tab's pipeline or run; `null` when the active tab has no target. */
    target: ToolbarTarget | null
    /** Current editor autosave policy. */
    autosave?: AutosaveMode
    /** Sibling projects discovered through `/api/projects`. */
    projects?: ProjectOption[]
    /** Selected project id; falls back to the `current` entry. */
    project?: string | null
    /** Offline (T401): every mutation is disabled and the tooltip says why. */
    offline?: boolean
    /** Show the search "Rebuild" CTA when the index is missing. Default false. */
    canRebuildSearch?: boolean
  }>(),
  {
    autosave: 'manual',
    projects: () => [],
    project: null,
    offline: false,
    canRebuildSearch: false,
  },
)

const emit = defineEmits<{
  run: []
  pause: []
  resume: []
  stop: []
  save: []
  'select-autosave': [mode: AutosaveMode]
  'select-project': [id: string]
  'search-select': [result: SearchResult]
  'search-rebuilt': [runId: string]
}>()

// Run/Pause/Resume call the existing API from App. Stop needs `POST /api/runs/:id/stop`.
// Save writes the active pipeline tab through the editor pane. Disabled, not hidden.
// A finished run keeps Run enabled: the press re-runs the same pipeline in a new run.
/** Terminal states that can be started again from the toolbar. */
function isFinished(state: string | undefined): boolean {
  return state === 'done' || state === 'failed'
}
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canRun = computed(() => {
  if (props.offline) return false
  const target = props.target
  if (!target) return false
  if (target.kind === 'tool') return true
  return target.kind === 'pipeline' || isFinished(target.state)
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const runLabel = computed(() => {
  if (props.target?.kind === 'tool') return 'Rerun'
  return props.target?.kind === 'run' ? 'Run again' : BUTTONS.run
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const runMode = computed(() => {
  if (props.target?.kind === 'tool') return 'tool-rerun'
  return props.target?.kind === 'run' ? 'rerun' : 'run'
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canPause = computed(
  () => !props.offline && props.target?.kind === 'run' && props.target.state === 'running',
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canResume = computed(
  () => !props.offline && props.target?.kind === 'run' && props.target.state === 'paused',
)
const canStop = computed(
  () =>
    !props.offline &&
    props.target?.kind === 'run' &&
    (props.target.state === 'running' || props.target.state === 'paused'),
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canSave = computed(() => !props.offline && props.target?.kind === 'pipeline')

/** Declared path the history drawer keys its per-file history on; `null` = whole project. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const historyDeclared = computed(() =>
  props.target?.kind === 'pipeline' ? props.target.ref : null,
)

const saveMenuOpen = ref(false)
const saveGroup = ref<HTMLElement | null>(null)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const autosaveLabel = computed(() => AUTOSAVE_LABELS[props.autosave])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectedProject = computed(
  () => props.project ?? props.projects.find((entry) => entry.current)?.id ?? '',
)

/**
 * Stop is destructive (the run is aborted at its last checkpoint), so it always confirms
 * first. `window.confirm` is the shell's existing modal primitive (see App's dirty-tab guard).
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function confirmStop(): void {
  if (!canStop.value) return
  const confirmed =
    typeof window === 'undefined' ||
    window.confirm(
      `Stop run ${props.target?.ref}? It checkpoints at the last finished step and can be resumed.`,
    )
  if (confirmed) emit('stop')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onProjectChange(event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return
  emit('select-project', event.target.value)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function chooseAutosave(mode: AutosaveMode): void {
  emit('select-autosave', mode)
  saveMenuOpen.value = false
}

function onDocumentPointerDown(event: Event): void {
  if (!saveMenuOpen.value) return
  const root = saveGroup.value
  if (root && event.target instanceof Node && root.contains(event.target)) return
  saveMenuOpen.value = false
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && saveMenuOpen.value) saveMenuOpen.value = false
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
  document.addEventListener('keydown', onDocumentKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  document.removeEventListener('keydown', onDocumentKeydown)
})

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
function hint(label: string, shortcut: string): string {
  const base = `${label} (${shortcut})`
  return props.offline ? `${base} — offline: the server is unreachable` : base
}
</script>

<template>
  <header
    data-testid="toolbar"
    class="flex h-10 shrink-0 items-center gap-3 border-b border-gray-300 bg-gray-100 px-2"
  >
    <div class="flex min-w-0 shrink items-center gap-2">
      <span
        data-testid="toolbar-logo"
        class="font-serif text-lg font-semibold text-gray-900"
        >mt</span
      >
      <div
        v-if="projects.length > 1"
        data-testid="project-select-wrap"
        class="group relative inline-flex h-6 max-w-[180px] items-center rounded-md border border-transparent bg-transparent shadow-none transition-colors hover:border-gray-300 hover:bg-white hover:shadow-sm focus-within:border-gray-300 focus-within:bg-white focus-within:shadow-sm focus-within:ring-1 focus-within:ring-blue-400/40 active:border-gray-300 active:bg-white active:shadow-sm"
      >
        <span
          aria-hidden="true"
          class="ml-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-400/70 transition-colors group-hover:bg-blue-500 group-focus-within:bg-blue-500"
        />
        <select
          data-testid="project-select"
          aria-label="Project"
          :value="selectedProject"
          class="h-full w-full min-w-0 cursor-pointer appearance-none truncate bg-transparent py-0 pl-1.5 pr-5 text-[11px] font-medium text-gray-700 focus:outline-none"
          @change="onProjectChange"
        >
          <option
            v-for="entry in projects"
            :key="entry.id"
            :value="entry.id"
            :selected="entry.id === selectedProject"
          >
            {{ entry.name }}
          </option>
        </select>
        <svg
          aria-hidden="true"
          data-testid="project-select-chevron"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="pointer-events-none absolute right-1 h-3 w-3 text-gray-300 transition-colors group-hover:text-gray-500 group-focus-within:text-gray-500"
        >
          <path v-for="d in ICONS.chevronDown" :key="d" :d="d" />
        </svg>
      </div>
      <span v-if="title" class="truncate text-sm text-gray-600">&#9656; {{ title }}</span>
    </div>

    <div class="flex flex-1 items-center justify-center gap-2">
      <button
        type="button"
        data-testid="toolbar-run"
        :disabled="!canRun"
        :data-run-mode="runMode"
        :class="[BASE, GREEN]"
        :title="hint(runLabel, HOTKEYS.run)"
        :data-tooltip="hint(runLabel, HOTKEYS.run)"
        :aria-keyshortcuts="HOTKEYS.run"
        @click="emit('run')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="currentColor"
          stroke="none"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.playSolid" :key="d" :d="d" />
        </svg>
        <span>{{ runLabel }}</span>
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
          fill="currentColor"
          stroke="none"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.pauseSolid" :key="d" :d="d" />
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
          fill="currentColor"
          stroke="none"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.playSolid" :key="d" :d="d" />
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
        @click="confirmStop"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="currentColor"
          stroke="none"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.stopSolid" :key="d" :d="d" />
        </svg>
        <span>{{ BUTTONS.stop }}</span>
      </button>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <SearchBox
        :offline="offline"
        :can-rebuild="canRebuildSearch"
        @select="emit('search-select', $event)"
        @rebuilt="emit('search-rebuilt', $event)"
      />
      <HistoryDrawer :declared="historyDeclared" />
      <NotificationCenter />
      <AgentChatPanel />
      <div ref="saveGroup" class="relative inline-flex items-stretch">
        <button
          type="button"
          data-testid="toolbar-save"
          :disabled="!canSave"
          class="inline-flex items-center gap-1.5 rounded-l-md border border-r-0 border-gray-300 bg-gray-100 px-3 py-1 text-xs font-medium text-gray-700 transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-40"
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
        <button
          type="button"
          data-testid="toolbar-save-menu-toggle"
          :data-autosave="autosave"
          class="inline-flex items-center rounded-r-md border border-gray-300 bg-gray-100 px-1.5 py-1 text-gray-600 transition-opacity hover:opacity-80"
          :aria-expanded="saveMenuOpen"
          aria-haspopup="menu"
          :title="`Save mode: ${autosaveLabel}`"
          :aria-label="`Save mode: ${autosaveLabel}`"
          @click="saveMenuOpen = !saveMenuOpen"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="h-3 w-3"
          >
            <path v-for="d in ICONS.chevronDown" :key="d" :d="d" />
          </svg>
        </button>

        <div
          v-if="saveMenuOpen"
          data-testid="toolbar-save-menu"
          role="menu"
          aria-label="Autosave"
          class="absolute right-0 top-full z-50 mt-1 w-40 overflow-hidden rounded-md border border-gray-300 bg-white py-0.5 shadow-md"
        >
          <button
            v-for="mode in AUTOSAVE_MODES"
            :key="mode"
            type="button"
            role="menuitemradio"
            :aria-checked="autosave === mode"
            :data-testid="`toolbar-save-mode-${mode}`"
            class="flex w-full items-center justify-between gap-2 px-2.5 py-1 text-left text-[11px] text-gray-700 hover:bg-gray-100"
            @click="chooseAutosave(mode)"
          >
            <span>{{ AUTOSAVE_LABELS[mode] }}</span>
            <span v-if="autosave === mode" aria-hidden="true" class="text-green-500">&#10003;</span>
          </button>
        </div>
      </div>
    </div>
  </header>
</template>
