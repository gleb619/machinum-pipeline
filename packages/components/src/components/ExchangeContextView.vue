<script setup lang="ts">
import { computed } from 'vue'
import {
  type DiffKind,
  EXCHANGE_PARTS,
  type ExchangePart,
  compactValue,
  diffValues,
  extractTags,
  isPlainObject,
} from '../lib/exchange-diff'
import { prettyJson } from '../lib/run-detail'

/**
 * Reusable exchange renderer: Item / Meta / Variables sections in `pretty`, `raw` or `diff` mode.
 *
 * Pretty renders monospace JSON plus badges for recognizable JSON tags (`"name": "item"`,
 * `"type": "tool"`, variable names/qualifiers) so tags are trackable at a glance. Diff compares
 * the exchange against `compareWith` key-by-key and colours added / removed / changed rows.
 *
 * The wrapper testids stay stable for automation: `${testId}-item`, `${testId}-meta`,
 * `${testId}-variables`.
 */
defineOptions({ name: 'ExchangeContextView' })

const props = withDefaults(
  defineProps<{
    /** The exchange (or a bare value treated as `item`) to render. */
    exchange?: unknown
    /** Which side of a replay snapshot this is; informational. */
    side?: 'before' | 'after'
    /** Rendering mode; `diff` needs `compareWith`. */
    mode?: 'pretty' | 'raw' | 'diff'
    /** The other side of the comparison, same shape as `exchange`. */
    compareWith?: unknown
    /** Testid prefix for the sections; defaults to `exchange-context`. */
    testId?: string
  }>(),
  {
    exchange: undefined,
    side: 'after',
    mode: 'pretty',
    compareWith: undefined,
    testId: 'exchange-context',
  },
)

const LABELS: Record<ExchangePart, string> = { item: 'Item', meta: 'Meta', variables: 'Variables' }
/** Larger, equal boxes per part so both columns line up and stay readable. */
const HEIGHTS: Record<ExchangePart, string> = {
  item: 'min-h-[6rem] max-h-[45vh]',
  meta: 'min-h-[8rem] max-h-[40vh]',
  variables: 'min-h-[8rem] max-h-[40vh]',
}

const exchangeLike = computed(() => {
  const value = props.exchange
  return isPlainObject(value) && EXCHANGE_PARTS.some((part) => part in value)
})

function partOf(value: unknown, part: ExchangePart): unknown {
  if (exchangeLike.value && isPlainObject(value)) return value[part]
  return part === 'item' ? value : undefined
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const parts = computed(() =>
  EXCHANGE_PARTS.map((part) => {
    const before = partOf(props.compareWith, part)
    const value = partOf(props.exchange, part)
    return { part, label: LABELS[part], before, value, rows: diffValues(before, value, part) }
  }),
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function rawJson(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function fieldClass(part: ExchangePart): string[] {
  return [
    'overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700',
    HEIGHTS[part],
  ]
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function rowClass(kind: DiffKind): string {
  switch (kind) {
    case 'added':
      return 'bg-emerald-50 text-emerald-800'
    case 'removed':
      return 'bg-rose-50 text-rose-800'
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
</script>

<template>
  <section
    :data-testid="testId"
    :data-side="side"
    :data-view-mode="mode"
    class="flex min-w-0 flex-col gap-2"
  >
    <template v-if="mode === 'diff'">
      <div v-for="diff in parts" :key="diff.part" class="flex min-w-0 flex-col">
        <h4 class="text-[10px] uppercase tracking-wide text-gray-400">{{ diff.label }}</h4>
        <div
          :data-testid="`${testId}-${diff.part}`"
          :data-part="diff.part"
          data-view-mode="diff"
          :class="fieldClass(diff.part)"
        >
          <p v-if="diff.rows.length === 0" class="text-gray-500">Not captured.</p>
          <p v-else-if="diff.rows.every((row) => row.kind === 'same')" class="text-gray-500">
            Unchanged.
          </p>
          <div v-else class="flex flex-col">
            <div
              v-for="(row, index) in diff.rows"
              :key="`${row.path}-${index}`"
              :data-diff-kind="row.kind"
              :data-testid="`${testId}-${diff.part}-row`"
              class="flex flex-wrap items-baseline gap-1 rounded px-1 py-0.5"
              :class="rowClass(row.kind)"
            >
              <span class="w-3 shrink-0 text-center text-[10px]">{{ marker(row.kind) }}</span>
              <span class="text-[10px] font-semibold">{{ row.label }}</span>
              <span v-if="row.kind === 'changed'" class="text-[10px]">
                {{ compactValue(row.before) }} → {{ compactValue(row.after) }}
              </span>
              <span v-else-if="row.kind === 'added'" class="text-[10px]">
                {{ compactValue(row.after) }}
              </span>
              <span v-else-if="row.kind === 'removed'" class="text-[10px] line-through">
                {{ compactValue(row.before) }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </template>
    <template v-else>
      <div v-for="part in parts" :key="part.part" class="flex min-w-0 flex-col">
        <h4 class="text-[10px] uppercase tracking-wide text-gray-400">{{ part.label }}</h4>
        <div
          :data-testid="`${testId}-${part.part}`"
          :data-part="part.part"
          :data-view-mode="mode"
          :class="fieldClass(part.part)"
        >
          <pre v-if="mode === 'raw'" class="whitespace-pre-wrap break-all">{{
            rawJson(part.value)
          }}</pre>
          <template v-else>
            <div v-if="extractTags(part.value).length > 0" class="mb-1 flex flex-wrap gap-1">
              <span
                v-for="tag in extractTags(part.value)"
                :key="`${tag.path}-${tag.label}`"
                :data-testid="`${testId}-${part.part}-tag`"
                :data-tag-key="tag.key"
                class="rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-900"
              >
                {{ tag.key }}: {{ tag.label }}
              </span>
            </div>
            <pre class="whitespace-pre-wrap break-words">{{ prettyJson(part.value) }}</pre>
          </template>
        </div>
      </div>
    </template>
  </section>
</template>
