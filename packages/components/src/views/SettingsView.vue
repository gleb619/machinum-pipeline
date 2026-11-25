<script setup lang="ts">
import { computed } from 'vue'
import {
  AUTOSAVE_LABELS,
  AUTOSAVE_MODES,
  type UiMode,
  type UiSettings,
  type UiSettingsPatch,
  isAutosaveMode,
} from '../lib/ui-settings'
import { VIEW_NAMES, VIEW_TITLES, type ViewName } from '../workspace/routes'

/**
 * Settings screen for `mt.json -> settings.ui` (layout.md §10.2).
 *
 * Read-only: the shell owns the store and applies every patch. This view only renders the
 * current document and emits the smallest change it wants.
 */
const props = defineProps<{ settings: UiSettings }>()

const emit = defineEmits<{
  change: [patch: UiSettingsPatch]
  reset: []
}>()

const MODES: readonly UiMode[] = ['editor', 'split', 'flow']

// biome-ignore lint/correctness/noUnusedVariables: used in template
const MODE_LABELS: Readonly<Record<UiMode, string>> = {
  editor: 'Editor',
  split: 'Split',
  flow: 'Flow',
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const PANEL_OPTIONS = VIEW_NAMES

// biome-ignore lint/correctness/noUnusedVariables: used in template
const AUTOSAVE_OPTIONS = AUTOSAVE_MODES

// biome-ignore lint/correctness/noUnusedVariables: used in template
const mode = computed(() => props.settings.mode)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const split = computed(() => props.settings.split)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const autosave = computed(() => props.settings.editor.autosave)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const sidebarPanel = computed(() => props.settings.sidebar.panel)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const sidebarCollapsed = computed(() => props.settings.sidebar.collapsed)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const SELECT_CLASS =
  'h-7 rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400'

function isUiMode(value: string): value is UiMode {
  return (MODES as readonly string[]).includes(value)
}

function isViewName(value: string): value is ViewName {
  return (VIEW_NAMES as readonly string[]).includes(value)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onModeChange(event: Event): void {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  if (isUiMode(value)) emit('change', { mode: value })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onSplitChange(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return
  const value = event.target.valueAsNumber
  if (!Number.isFinite(value)) return
  emit('change', { split: value })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onAutosaveChange(event: Event): void {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  if (isAutosaveMode(value)) emit('change', { editor: { autosave: value } })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPanelChange(event: Event): void {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  if (value === '') {
    emit('change', { sidebar: { panel: null } })
    return
  }
  if (isViewName(value)) emit('change', { sidebar: { panel: value } })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onCollapsedChange(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return
  emit('change', { sidebar: { collapsed: event.target.checked } })
}
</script>

<template>
  <div data-testid="settings-view" class="space-y-3">
    <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
      <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Workspace</h3>
      <div class="mt-2 space-y-2 text-xs">
        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Mode</span>
          <select
            data-testid="settings-mode"
            :value="mode"
            :class="SELECT_CLASS"
            @change="onModeChange"
          >
            <option v-for="option in MODES" :key="option" :value="option">
              {{ MODE_LABELS[option] }}
            </option>
          </select>
        </label>

        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Split</span>
          <input
            type="range"
            data-testid="settings-split"
            :value="split"
            min="25"
            max="75"
            step="1"
            class="h-7 min-w-0 flex-1 accent-blue-500"
            @input="onSplitChange"
          />
          <span class="w-9 shrink-0 text-right font-mono text-gray-600">{{ split }}%</span>
        </label>
      </div>
    </section>

    <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
      <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Editor</h3>
      <label class="mt-2 flex items-center gap-2 text-xs">
        <span class="w-32 shrink-0 text-gray-500">Autosave</span>
        <select
          data-testid="settings-autosave"
          :value="autosave"
          :class="SELECT_CLASS"
          @change="onAutosaveChange"
        >
          <option v-for="option in AUTOSAVE_OPTIONS" :key="option" :value="option">
            {{ AUTOSAVE_LABELS[option] }}
          </option>
        </select>
      </label>
    </section>

    <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
      <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Sidebar</h3>
      <div class="mt-2 space-y-2 text-xs">
        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Default panel</span>
          <select
            data-testid="settings-sidebar-panel"
            :value="sidebarPanel ?? ''"
            :class="SELECT_CLASS"
            @change="onPanelChange"
          >
            <option value="">(none)</option>
            <option v-for="name in PANEL_OPTIONS" :key="name" :value="name">
              {{ VIEW_TITLES[name] }}
            </option>
          </select>
        </label>

        <label class="flex items-center gap-2">
          <input
            type="checkbox"
            data-testid="settings-sidebar-collapsed"
            :checked="sidebarCollapsed"
            class="h-3.5 w-3.5 accent-blue-500"
            @change="onCollapsedChange"
          />
          <span class="text-gray-500">Start with the sidebar collapsed</span>
        </label>
      </div>
    </section>

    <div class="flex items-center justify-between gap-3">
      <p data-testid="settings-storage" class="text-[11px] text-gray-500">
        Stored in <code class="font-mono text-gray-600">mt.json → settings.ui</code> and cached in
        <code class="font-mono text-gray-600">localStorage['mt-ui-settings']</code>.
      </p>
      <button
        type="button"
        data-testid="settings-reset"
        class="shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
        @click="emit('reset')"
      >
        Reset to defaults
      </button>
    </div>
  </div>
</template>
