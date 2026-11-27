<script setup lang="ts">
import { computed } from 'vue'
import {
  type DiffKind,
  type DiffRow,
  EXCHANGE_PARTS,
  type ExchangeLike,
  type ExchangePart,
  type PartDiff,
  compactValue,
  diffExchange,
  diffValues,
  isPlainObject,
} from '../lib/exchange-diff'
import { prettyJson } from '../lib/run-detail'
import { VIEW_MODES, type ViewMode } from '../lib/ui-settings'
import { useViewMode } from '../lib/view-mode'
import JsonTreeView from '../views/JsonTreeView.vue'

/**
 * Shared 3-mode value viewer: `pretty` (merged JSON tree), `diff` (only what changed) and `raw`
 * (pretty-printed JSON). The chosen mode is persisted per `surface` through the UI settings store
 * (`settings.ui.views[surface]`), with a localStorage fallback when no provider exists.
 *
 * Used by run/tool detail surfaces and step drawers. Wrapper testid = `testId`; content carries
 * `data-view-mode`; mode buttons are `${modePrefix}-${mode}`.
 */
defineOptions({ name: 'ValueViewModes' })

const props = withDefaults(
  defineProps<{
    /** Value to render (an exchange or any JSON-ish value). */
    value?: unknown
    /** Reference value for `diff` mode. */
    compareWith?: unknown
    /** Persistence namespace, e.g. `run-detail-debug` or `tool-run`. */
    surface: string
    /** Modes offered by the selector; a single mode hides the selector. */
    modes?: readonly ViewMode[]
    /** Mode when nothing valid is persisted. */
    defaultMode?: ViewMode
    /** Testid prefix for the mode buttons. */
    modePrefix?: string
    /** Wrapper testid; also prefixes the content/diff-row testids. */
    testId?: string
    /** Include unchanged (`same`) rows in diff mode. */
    showUnchanged?: boolean
  }>(),
  {
    value: undefined,
    compareWith: undefined,
    modes: () => VIEW_MODES,
    defaultMode: 'diff',
    modePrefix: 'view-mode',
    testId: undefined,
    showUnchanged: false,
  },
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const MODE_LABELS: Readonly<Record<ViewMode, string>> = {
  pretty: 'Pretty',
  diff: 'Diff',
  raw: 'Raw',
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const PART_LABELS: Readonly<Record<ExchangePart, string>> = {
  item: 'Item',
  meta: 'Meta',
  variables: 'Variables',
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const { mode, setMode } = useViewMode(props.surface, props.defaultMode)

/** Requested mode restricted to the offered set (first offered mode wins). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const activeMode = computed<ViewMode>(() =>
  props.modes.includes(mode.value) ? mode.value : (props.modes[0] ?? 'pretty'),
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selectorVisible = computed(() => props.modes.length > 1)

const exchangeLike = computed(() => {
  const isExchange = (value: unknown): boolean =>
    isPlainObject(value) && EXCHANGE_PARTS.some((part) => part in value)
  return isExchange(props.value) || isExchange(props.compareWith)
})

function summarize(part: ExchangePart, rows: DiffRow[]): PartDiff {
  const count = (kind: DiffKind): number => rows.filter((row) => row.kind === kind).length
  return {
    part,
    rows,
    added: count('added'),
    removed: count('removed'),
    changed: count('changed'),
    unchanged: count('same'),
    hasChanges: rows.some((row) => row.kind !== 'same'),
  }
}

const diffParts = computed<PartDiff[]>(() => {
  if (exchangeLike.value) {
    const before = isPlainObject(props.compareWith) ? props.compareWith : undefined
    const after = isPlainObject(props.value) ? props.value : undefined
    return diffExchange(before as ExchangeLike | undefined, after as ExchangeLike | undefined)
  }
  return [summarize('item', diffValues(props.compareWith, props.value, 'item'))]
})

function visibleRows(part: PartDiff): DiffRow[] {
  return props.showUnchanged ? part.rows : part.rows.filter((row) => row.kind !== 'same')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const visibleParts = computed(() => diffParts.value.filter((part) => visibleRows(part).length > 0))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasVisibleRows = computed(() => visibleParts.value.length > 0)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function rowClass(kind: DiffKind): string {
  switch (kind) {
    case 'added':
      return 'bg-emerald-50 text-emerald-800'
    case 'removed':
      return 'bg-rose-50 text-rose-800 line-through'
    case 'changed':
      return 'bg-amber-50 text-amber-800'
    default:
      return 'text-gray-500'
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function marker(kind: DiffKind): string {
  switch (kind) {
    case 'added':
      return '+'
    case 'removed':
      return '\u2212'
    case 'changed':
      return '~'
    default:
      return '\u00b7'
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const rawText = computed(() => prettyJson(props.value))
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-2"
    :data-testid="testId"
    :data-view-mode="activeMode"
    :data-surface="surface"
  >
    <div
      v-if="selectorVisible"
      class="flex shrink-0 items-center gap-1"
      :data-testid="testId ? `${testId}-modes` : undefined"
      role="group"
      aria-label="View mode"
    >
      <button
        v-for="option in modes"
        :key="option"
        type="button"
        :data-testid="`${modePrefix}-${option}`"
        class="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
        :class="
          option === activeMode
            ? 'border-sky-300 bg-sky-50 text-sky-800'
            : 'border-gray-200 bg-white text-gray-500 hover:text-gray-800'
        "
        :aria-pressed="option === activeMode"
        @click="setMode(option)"
      >
        {{ MODE_LABELS[option] }}
      </button>
    </div>

    <div
      class="flex min-w-0 flex-col gap-2 overflow-auto"
      :data-testid="testId ? `${testId}-content` : undefined"
      :data-view-mode="activeMode"
    >
      <pre
        v-if="activeMode === 'raw'"
        data-testid="value-view-raw"
        class="whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-gray-700"
        >{{ rawText }}</pre
      >

      <JsonTreeView v-else-if="activeMode === 'pretty'" :value="value" />

      <template v-else>
        <p v-if="!hasVisibleRows" data-testid="value-view-diff-empty" class="text-gray-500">
          No changes.
        </p>
        <template v-else>
          <div v-for="part in visibleParts" :key="part.part" class="flex min-w-0 flex-col">
            <h4
              v-if="exchangeLike"
              class="text-[10px] uppercase tracking-wide text-gray-400"
              data-testid="value-view-diff-part"
              :data-part="part.part"
            >
              {{ PART_LABELS[part.part] }}
            </h4>
            <div
              v-for="(row, index) in visibleRows(part)"
              :key="`${part.part}-${row.path}-${index}`"
              :data-diff-kind="row.kind"
              :data-testid="testId ? `${testId}-diff-row` : 'value-view-diff-row'"
              class="flex flex-wrap items-baseline gap-1 rounded px-1 py-0.5 font-mono text-[10px]"
              :class="rowClass(row.kind)"
            >
              <span class="w-3 shrink-0 text-center">{{ marker(row.kind) }}</span>
              <span class="font-semibold">{{ row.label }}</span>
              <span v-if="row.kind === 'changed'">
                {{ compactValue(row.before) }} → {{ compactValue(row.after) }}
              </span>
              <span v-else-if="row.kind === 'added'">{{ compactValue(row.after) }}</span>
              <span v-else-if="row.kind === 'removed'" class="line-through">
                {{ compactValue(row.before) }}
              </span>
              <span v-else>{{ compactValue(row.after) }}</span>
            </div>
          </div>
        </template>
      </template>
    </div>
  </section>
</template>
