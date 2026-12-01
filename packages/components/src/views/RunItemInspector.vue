<script setup lang="ts">
import { computed, ref } from 'vue'
import type { RunStepTrace } from '../lib/chrome-api'
import { TEXT } from '../lib/contract'
import { prettyJson } from '../lib/run-detail'
import type { RunEventLine } from '../lib/run-events'
import { type RunItemEntry, itemLabel, pushedItemEntries, stepItemEntries } from '../lib/run-items'

/**
 * Item inspector (layout.md §10.10, bottom region).
 *
 * Collapsed until a step row is selected, then it shows that step's items in/out, first/last
 * shortcuts and a paged list. `GET /api/runs/:id/items?step=…` is not shipped (the route is
 * POST-only), so the list is assembled from the shipped sources: the traced before/after exchanges
 * and the item envelopes this run's stream delivered.
 */
const props = defineProps<{
  runId: string
  stepId: string | null
  trace: RunStepTrace | null
  /** Every event row seen by the tab; the pushed items are filtered out of them. */
  lines: RunEventLine[]
}>()

const PAGE_SIZE = 20

// §10.10: collapsed until a step is selected — derived per stepId so switching steps resets without watch.
const openState = ref<{ stepId: string | null; value: boolean }>({
  stepId: props.stepId,
  value: props.stepId !== null,
})
const pageState = ref<{ stepId: string | null; value: number }>({
  stepId: props.stepId,
  value: 0,
})
const selectedState = ref<{ stepId: string | null; value: string | null }>({
  stepId: props.stepId,
  value: null,
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const open = computed<boolean>({
  get: () => {
    if (!props.stepId) return false
    return openState.value.stepId === props.stepId ? openState.value.value : true
  },
  set: (value) => {
    openState.value = { stepId: props.stepId, value }
  },
})

const page = computed<number>({
  get: () => (pageState.value.stepId === props.stepId ? pageState.value.value : 0),
  set: (value) => {
    pageState.value = { stepId: props.stepId, value }
  },
})

const selected = computed<string | null>({
  get: () => (selectedState.value.stepId === props.stepId ? selectedState.value.value : null),
  set: (value) => {
    selectedState.value = { stepId: props.stepId, value }
  },
})

const entries = computed<RunItemEntry[]>(() => {
  const stepId = props.stepId
  if (!stepId) return []
  const sides = stepItemEntries(props.trace, stepId)
  const pushed = pushedItemEntries(props.lines).filter((entry) => entry.stepId === stepId)
  return [...sides.in, ...sides.out, ...pushed]
})

const inCount = computed(() => stepItemEntries(props.trace, props.stepId ?? '').in.length)
const outCount = computed(() => stepItemEntries(props.trace, props.stepId ?? '').out.length)
const pushedCount = computed(() => entries.value.length - inCount.value - outCount.value)

const pageCount = computed(() => Math.max(1, Math.ceil(entries.value.length / PAGE_SIZE)))
const pageEntries = computed(() =>
  entries.value.slice(page.value * PAGE_SIZE, page.value * PAGE_SIZE + PAGE_SIZE),
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const pageLabel = computed(() => `${page.value + 1} / ${pageCount.value}`)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const summary = computed(() => {
  const step = props.stepId
  if (!step) return TEXT.noRunSelected
  const parts = [`step ${step}`, `in ${inCount.value}`, `out ${outCount.value}`]
  if (pushedCount.value > 0) parts.push(`pushed ${pushedCount.value}`)
  return parts.join(' · ')
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const expandedPayload = computed(() => {
  const entry = entries.value.find((row) => row.id === selected.value)
  return entry ? prettyJson(entry.payload) : ''
})

function goLast(): void {
  page.value = pageCount.value - 1
  selected.value = entries.value.at(-1)?.id ?? null
}

function goFirst(): void {
  page.value = 0
  selected.value = entries.value[0]?.id ?? null
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function choose(entry: RunItemEntry): void {
  selected.value = entry.id
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function label(entry: RunItemEntry): string {
  return itemLabel(entry)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function stepPage(delta: number): void {
  page.value = Math.min(pageCount.value - 1, Math.max(0, page.value + delta))
}
</script>

<template>
  <section data-testid="run-item-inspector" class="shrink-0 border-t border-gray-300 pt-1">
    <div class="flex items-center justify-between gap-2">
      <button
        type="button"
        data-testid="run-item-toggle"
        class="flex min-w-0 items-center gap-1"
        :aria-expanded="open"
        :disabled="!stepId"
        title="Toggle the item inspector"
        @click="open = !open"
      >
        <span
          aria-hidden="true"
          class="inline-block text-[10px] text-gray-400 transition-transform"
          :class="open ? 'rotate-90' : ''"
          >&#8250;</span
        >
        <span class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
          Item inspector
        </span>
      </button>
      <span
        data-testid="run-item-summary"
        class="min-w-0 truncate font-mono text-[10px] text-gray-500"
        :title="summary"
        >{{ summary }}</span
      >
      <div v-if="open && entries.length > 0" class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          data-testid="run-item-first"
          class="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-600 hover:border-gray-400"
          @click="goFirst"
        >
          first
        </button>
        <button
          type="button"
          data-testid="run-item-last"
          class="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-600 hover:border-gray-400"
          @click="goLast"
        >
          last
        </button>
      </div>
    </div>

    <div v-if="open && stepId" data-testid="run-item-body" class="mt-1">
      <div v-if="entries.length === 0" class="text-[11px] text-gray-500" data-testid="run-item-none">
        {{ TEXT.noItems }}
      </div>
      <template v-else>
        <ul class="max-h-40 overflow-auto font-mono text-[11px]">
          <li
            v-for="entry in pageEntries"
            :key="entry.id"
            :data-testid="`run-item-${entry.id.replace(/[^a-zA-Z0-9_-]+/g, '-')}`"
            class="flex items-baseline gap-2 rounded px-1 py-0.5 hover:bg-gray-100"
            :class="selected === entry.id ? 'bg-blue-50 text-blue-700' : 'text-gray-700'"
          >
            <span class="w-8 shrink-0 text-[10px] uppercase text-gray-400">{{ entry.side }}</span>
            <button
              type="button"
              class="min-w-0 flex-1 truncate text-left"
              :title="label(entry)"
              @click="choose(entry)"
            >
              {{ label(entry) }}
            </button>
          </li>
        </ul>
        <div class="mt-1 flex items-center gap-2 text-[10px] text-gray-500">
          <button
            type="button"
            data-testid="run-item-prev"
            class="rounded border border-gray-300 bg-white px-1.5 py-0.5 hover:border-gray-400 disabled:opacity-40"
            :disabled="page === 0"
            @click="stepPage(-1)"
          >
            prev
          </button>
          <span data-testid="run-item-page" class="font-mono">{{ pageLabel }}</span>
          <button
            type="button"
            data-testid="run-item-next"
            class="rounded border border-gray-300 bg-white px-1.5 py-0.5 hover:border-gray-400 disabled:opacity-40"
            :disabled="page >= pageCount - 1"
            @click="stepPage(1)"
          >
            next
          </button>
        </div>
        <pre
          v-if="selected"
          data-testid="run-item-payload"
          class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-gray-200 bg-gray-50 p-1.5 text-[10px] text-gray-600"
          >{{ expandedPayload }}</pre
        >
      </template>
    </div>
  </section>
</template>
