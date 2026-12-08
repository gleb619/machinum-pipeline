<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  ANNOTATION_KINDS,
  type AnnotationKind,
  type AnnotationRegistryRow,
  listAnnotations,
} from '../lib/api'
import { TEXT } from '../lib/contract'

/**
 * Annotation registry (T404): the `GET /api/annotations` manifest — every `tool()`, `waypoint()`,
 * `useCase()`, `filter()` and `category()` annotation generated from the built packages, with one
 * search and one kind chip row.
 *
 * The sidebar panel reads the same endpoint, so its counts and this screen cannot disagree.
 */
const KIND_LABELS: Record<AnnotationKind, string> = {
  tool: 'Tools',
  waypoint: 'Waypoints',
  useCase: 'Use cases',
  category: 'Categories',
  filter: 'Filters',
}

const rows = ref<AnnotationRegistryRow[]>([])
const available = ref(true)
const generatedAt = ref<string | null>(null)
const warnings = ref<string[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')
const activeKind = ref<AnnotationKind | null>(null)

function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

const counts = computed(() => {
  const total = Object.fromEntries(ANNOTATION_KINDS.map((kind) => [kind, 0])) as Record<
    AnnotationKind,
    number
  >
  for (const row of rows.value) total[row.kind] += 1
  return total
})

const presentKinds = computed(() =>
  ANNOTATION_KINDS.filter((kind) => counts.value[kind] > 0),
)

function matches(row: AnnotationRegistryRow, needle: string): boolean {
  if (needle === '') return true
  return [
    row.annotationId,
    row.name,
    row.target,
    row.description ?? '',
    row.categories.join(' '),
    row.refs.join(' '),
  ].some((field) => field.toLowerCase().includes(needle))
}

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return rows.value.filter(
    (row) => (activeKind.value === null || row.kind === activeKind.value) && matches(row, needle),
  )
})

const groups = computed(() =>
  presentKinds.value
    .filter((kind) => activeKind.value === null || activeKind.value === kind)
    .map((kind) => ({
      kind,
      label: KIND_LABELS[kind],
      rows: filtered.value.filter((row) => row.kind === kind),
    }))
    .filter((group) => group.rows.length > 0),
)

const hasFilters = computed(() => query.value.trim() !== '' || activeKind.value !== null)

const countLabel = computed(() => {
  const total = rows.value.length
  const noun = `annotation${total === 1 ? '' : 's'}`
  if (!hasFilters.value) return `${total} ${noun}`
  return `${filtered.value.length} of ${total} ${noun}`
})

const generatedLabel = computed(() =>
  generatedAt.value === null ? null : `Generated ${generatedAt.value}`,
)

function toggleKind(kind: AnnotationKind): void {
  activeKind.value = activeKind.value === kind ? null : kind
}

function clearFilters(): void {
  query.value = ''
  activeKind.value = null
}

function rowMeta(row: AnnotationRegistryRow): string {
  if (row.kind === 'category') return row.categories.join(', ')
  return row.annotationId
}

async function fetchAnnotations(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const registry = await listAnnotations()
    rows.value = registry.rows
    available.value = registry.available
    generatedAt.value = registry.generatedAt
    warnings.value = registry.warnings
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Failed to load annotations'
  } finally {
    loading.value = false
  }
}

onMounted(fetchAnnotations)
</script>

<template>
  <div data-testid="annotation-registry" class="flex min-h-0 flex-col gap-3">
    <div
      v-if="loading"
      data-testid="annotation-loading"
      class="animate-pulse text-sm text-gray-500"
    >
      {{ TEXT.loadingAnnotations }}
    </div>

    <div
      v-else-if="error"
      data-testid="annotation-error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-500"
    >
      {{ error }}
      <button
        type="button"
        data-testid="annotation-retry"
        class="ml-4 underline hover:opacity-80"
        @click="fetchAnnotations"
      >
        Retry
      </button>
    </div>

    <div
      v-else-if="!available"
      data-testid="annotation-unavailable"
      class="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800"
    >
      <p>The annotation manifest is not available, so this screen shows no registry.</p>
      <ul class="mt-1 space-y-0.5 text-xs" data-testid="annotation-warnings">
        <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
      </ul>
    </div>

    <template v-else>
      <header class="flex flex-wrap items-center gap-2">
        <label class="min-w-40 flex-1">
          <span class="sr-only">Search annotations</span>
          <input
            v-model="query"
            type="search"
            data-testid="annotation-search"
            placeholder="Search annotations…"
            aria-label="Search annotations"
            class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
          />
        </label>
        <span data-testid="annotation-count" class="shrink-0 text-[11px] text-gray-500">{{
          countLabel
        }}</span>
        <button
          v-if="hasFilters"
          type="button"
          data-testid="annotation-clear"
          class="shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
          @click="clearFilters"
        >
          Clear
        </button>
      </header>

      <div
        v-if="presentKinds.length > 0"
        role="group"
        aria-label="Annotation kinds"
        class="flex flex-wrap items-center gap-1"
      >
        <button
          v-for="kind in presentKinds"
          :key="kind"
          type="button"
          :data-testid="`annotation-kind-${slug(kind)}`"
          :aria-pressed="activeKind === kind"
          class="rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors"
          :class="
            activeKind === kind
              ? 'border-blue-400 bg-blue-50/70 text-blue-700'
              : 'border-gray-300 bg-white text-gray-600 hover:text-gray-900'
          "
          @click="toggleKind(kind)"
        >
          {{ KIND_LABELS[kind] }}
          <span :data-testid="`annotation-count-${slug(kind)}`" class="text-gray-400">{{
            counts[kind]
          }}</span>
        </button>
      </div>

      <p
        v-if="generatedLabel"
        data-testid="annotation-generated"
        class="text-[11px] text-gray-400"
      >
        {{ generatedLabel }}
      </p>

      <p
        v-if="rows.length === 0"
        data-testid="annotation-empty"
        class="rounded border border-dashed border-gray-300 bg-white px-3 py-4 text-xs text-gray-500"
      >
        The generated manifest contains no annotations. Run `pnpm annotations:manifest` and rebuild.
      </p>

      <template v-else>
        <section
          v-for="group in groups"
          :key="group.kind"
          :data-testid="`annotation-group-${slug(group.kind)}`"
          class="space-y-1"
        >
          <h3
            class="flex items-baseline gap-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500"
          >
            {{ group.label }}
            <span class="text-gray-400">{{ group.rows.length }}</span>
          </h3>
          <ul class="space-y-1">
            <li
              v-for="row in group.rows"
              :key="row.id"
              :data-testid="`annotation-row-${slug(row.id)}`"
              class="rounded-md border border-gray-300 bg-gray-100/70 px-2.5 py-1.5"
            >
              <div class="flex items-baseline justify-between gap-2">
                <span class="truncate text-xs font-medium text-gray-800">{{ row.name }}</span>
                <code
                  :data-testid="`annotation-id-${slug(row.id)}`"
                  class="shrink-0 font-mono text-[10px] text-gray-500"
                  >{{ rowMeta(row) }}</code
                >
              </div>
              <p v-if="row.description" class="mt-0.5 truncate text-[11px] text-gray-600">
                {{ row.description }}
              </p>
              <p class="mt-0.5 truncate font-mono text-[10px] text-gray-500">
                {{ row.target }}
                <span v-if="row.refs.length > 0" class="text-gray-400">
                  · {{ row.refs.join(', ') }}
                </span>
                <span v-if="row.categories.length > 0" class="text-gray-400">
                  · {{ row.categories.join(', ') }}
                </span>
              </p>
            </li>
          </ul>
        </section>

        <p
          v-if="groups.length === 0"
          data-testid="annotation-no-matches"
          class="text-xs text-gray-500"
        >
          No annotations match this search.
        </p>
      </template>
    </template>
  </div>
</template>
