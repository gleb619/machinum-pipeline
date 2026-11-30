<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GraphErrorPolicy } from '../graph/api'
import {
  AUTOSAVE_LABELS,
  AUTOSAVE_MODES,
  MEMORY_DEFAULTS,
  type UiMode,
  type UiSettings,
  type UiSettingsPatch,
  clampKeepAliveTabs,
  clampMaxOpenTabs,
  isAutosaveMode,
} from '../lib/ui-settings'
import { type Theme, applyTheme, readTheme } from '../theme'
import { VIEW_NAMES, VIEW_TITLES, type ViewName } from '../workspace/routes'

/**
 * Settings screen for the shell `settings.ui` document (layout.md §10.2).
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

type RetryStrategy = 'fixed' | 'linear' | 'exp'

/** Global run policy (T407): mirrors the flow pane's per-node policy shape. */
interface RunPolicy {
  retry: { strategy: RetryStrategy; max: number; backoffMs: number }
  onError: GraphErrorPolicy
  concurrency: number
}

const RETRY_STRATEGIES: readonly RetryStrategy[] = ['fixed', 'linear', 'exp']
const ERROR_POLICIES: readonly GraphErrorPolicy[] = ['fail-run', 'skip-item', 'dead-letter']

const POLICY_DEFAULTS: RunPolicy = {
  retry: { strategy: 'fixed', max: 0, backoffMs: 0 },
  onError: 'fail-run',
  concurrency: 1,
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const MODE_LABELS: Readonly<Record<UiMode, string>> = {
  editor: 'Editor',
  split: 'Split',
  flow: 'Flow',
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const THEME_OPTIONS: readonly { value: Theme; label: string; description: string }[] = [
  { value: 'light', label: 'Light', description: 'Warm paper background (default).' },
  { value: 'dark', label: 'Dark', description: 'Deep ink background for low-light sessions.' },
]

/** Theme is a document attribute, not `settings.ui`: it is applied before paint and kept locally. */
const theme = ref<Theme>(readTheme())

// biome-ignore lint/correctness/noUnusedVariables: used in template
const adminUrl = typeof window === 'undefined' ? '' : window.location.origin

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onThemeChange(next: Theme): void {
  theme.value = next
  applyTheme(next)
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
const memory = computed(() => props.settings.memory ?? MEMORY_DEFAULTS)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const SELECT_CLASS =
  'h-7 rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400'

// biome-ignore lint/correctness/noUnusedVariables: used in template
const NUMBER_CLASS =
  'h-7 w-20 rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400'

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function nonNegative(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback
  return Math.floor(value)
}

function isRetryStrategy(value: unknown): value is RetryStrategy {
  return typeof value === 'string' && (RETRY_STRATEGIES as readonly string[]).includes(value)
}

function isErrorPolicy(value: unknown): value is GraphErrorPolicy {
  return typeof value === 'string' && (ERROR_POLICIES as readonly string[]).includes(value)
}

/** Coerce `policies.global` from the settings document into editable values. */
function readPolicy(value: unknown): RunPolicy {
  const source = asRecord(value)
  const retry = asRecord(source.retry)
  return {
    retry: {
      strategy: isRetryStrategy(retry.strategy) ? retry.strategy : POLICY_DEFAULTS.retry.strategy,
      max: nonNegative(retry.max, POLICY_DEFAULTS.retry.max),
      backoffMs: nonNegative(retry.backoffMs, POLICY_DEFAULTS.retry.backoffMs),
    },
    onError: isErrorPolicy(source.onError) ? source.onError : POLICY_DEFAULTS.onError,
    concurrency: Math.max(1, nonNegative(source.concurrency, POLICY_DEFAULTS.concurrency)),
  }
}

const globalPolicy = computed(() => readPolicy(props.settings.policies.global))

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

/** Memory policy: every field is clamped here and again by the store/server normalizer. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onKeepAliveChange(event: Event): void {
  const value = numberFrom(event)
  if (value === null) return
  emit('change', { memory: { keepAliveTabs: clampKeepAliveTabs(value) } })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onMaxTabsChange(event: Event): void {
  const value = numberFrom(event)
  if (value === null) return
  emit('change', { memory: { maxOpenTabs: clampMaxOpenTabs(value) } })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPauseBackgroundChange(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return
  emit('change', { memory: { pauseBackground: event.target.checked } })
}

/**
 * Emit the full `policies` document with the edited `global` entry merged in, so per-node
 * overrides under `policies.nodes` survive the round-trip untouched.
 */
function emitPolicy(patch: {
  strategy?: RetryStrategy
  max?: number
  backoffMs?: number
  onError?: GraphErrorPolicy
  concurrency?: number
}): void {
  const current = globalPolicy.value
  const global: RunPolicy = {
    retry: {
      strategy: patch.strategy ?? current.retry.strategy,
      max: patch.max ?? current.retry.max,
      backoffMs: patch.backoffMs ?? current.retry.backoffMs,
    },
    onError: patch.onError ?? current.onError,
    concurrency: patch.concurrency ?? current.concurrency,
  }
  emit('change', { policies: { ...props.settings.policies, global } })
}

function numberFrom(event: Event): number | null {
  if (!(event.target instanceof HTMLInputElement)) return null
  const value = event.target.valueAsNumber
  return Number.isFinite(value) ? Math.floor(value) : null
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPolicyStrategyChange(event: Event): void {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  if (isRetryStrategy(value)) emitPolicy({ strategy: value })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPolicyRetryMaxChange(event: Event): void {
  const value = numberFrom(event)
  if (value !== null) emitPolicy({ max: Math.max(0, value) })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPolicyBackoffChange(event: Event): void {
  const value = numberFrom(event)
  if (value !== null) emitPolicy({ backoffMs: Math.max(0, value) })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPolicyOnErrorChange(event: Event): void {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  if (isErrorPolicy(value)) emitPolicy({ onError: value })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPolicyConcurrencyChange(event: Event): void {
  const value = numberFrom(event)
  if (value !== null) emitPolicy({ concurrency: Math.max(1, value) })
}
</script>

<template>
  <div data-testid="settings-view" class="space-y-3">
    <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
      <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Appearance</h3>
      <div class="mt-2 space-y-2 text-xs">
        <label
          v-for="option in THEME_OPTIONS"
          :key="option.value"
          class="flex cursor-pointer items-start gap-2"
        >
          <input
            type="radio"
            name="settings-theme"
            :data-testid="`settings-theme-${option.value}`"
            :value="option.value"
            :checked="theme === option.value"
            class="mt-0.5 h-3.5 w-3.5 accent-blue-500"
            @change="onThemeChange(option.value)"
          />
          <span class="flex flex-col">
            <span class="text-gray-700">{{ option.label }}</span>
            <span class="text-gray-400">{{ option.description }}</span>
          </span>
        </label>

        <div class="flex items-center gap-2 border-t border-gray-300 pt-2">
          <span class="w-32 shrink-0 text-gray-500">Admin URL</span>
          <code
            data-testid="settings-admin-url"
            class="min-w-0 flex-1 truncate font-mono text-gray-600"
            >{{ adminUrl }}</code
          >
        </div>
      </div>
      <p class="mt-2 text-[11px] text-gray-500">
        Theme is stored in <code class="font-mono text-gray-600">localStorage['mt-theme']</code>;
        light is the default.
      </p>
    </section>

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
      <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Run policies</h3>
      <div class="mt-2 space-y-2 text-xs">
        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Retry strategy</span>
          <select
            data-testid="settings-policy-strategy"
            :value="globalPolicy.retry.strategy"
            :class="SELECT_CLASS"
            @change="onPolicyStrategyChange"
          >
            <option v-for="option in RETRY_STRATEGIES" :key="option" :value="option">
              {{ option }}
            </option>
          </select>
        </label>

        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Retry attempts</span>
          <input
            type="number"
            data-testid="settings-policy-retry-max"
            :value="globalPolicy.retry.max"
            min="0"
            step="1"
            :class="NUMBER_CLASS"
            @input="onPolicyRetryMaxChange"
          />
        </label>

        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Backoff (ms)</span>
          <input
            type="number"
            data-testid="settings-policy-backoff-ms"
            :value="globalPolicy.retry.backoffMs"
            min="0"
            step="1"
            :class="NUMBER_CLASS"
            @input="onPolicyBackoffChange"
          />
        </label>

        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">On error</span>
          <select
            data-testid="settings-policy-on-error"
            :value="globalPolicy.onError"
            :class="SELECT_CLASS"
            @change="onPolicyOnErrorChange"
          >
            <option v-for="option in ERROR_POLICIES" :key="option" :value="option">
              {{ option }}
            </option>
          </select>
        </label>

        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Concurrency</span>
          <input
            type="number"
            data-testid="settings-policy-concurrency"
            :value="globalPolicy.concurrency"
            min="1"
            step="1"
            :class="NUMBER_CLASS"
            @input="onPolicyConcurrencyChange"
          />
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
      <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Memory</h3>
      <div class="mt-2 space-y-2 text-xs">
        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Keep tabs alive</span>
          <input
            type="number"
            data-testid="settings-memory-keep-alive"
            :value="memory.keepAliveTabs"
            min="1"
            max="20"
            step="1"
            :class="NUMBER_CLASS"
            @input="onKeepAliveChange"
          />
          <span class="text-gray-400">1-20 cached tabs per pane</span>
        </label>

        <label class="flex items-center gap-2">
          <span class="w-32 shrink-0 text-gray-500">Max open tabs</span>
          <input
            type="number"
            data-testid="settings-memory-max-tabs"
            :value="memory.maxOpenTabs"
            min="0"
            max="100"
            step="1"
            :class="NUMBER_CLASS"
            @input="onMaxTabsChange"
          />
          <span class="text-gray-400">0 = unlimited</span>
        </label>

        <label class="flex items-center gap-2">
          <input
            type="checkbox"
            data-testid="settings-memory-pause"
            :checked="memory.pauseBackground"
            class="h-3.5 w-3.5 accent-blue-500"
            @change="onPauseBackgroundChange"
          />
          <span class="text-gray-500">Pause hidden run tabs</span>
        </label>
      </div>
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
        Stored in <code class="font-mono text-gray-600">.mt/ui-settings.json</code> (gitignored) and
        cached in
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
