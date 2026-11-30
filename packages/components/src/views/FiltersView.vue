<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { type FilterRegistryEntry, type FilterRegistryParam, listFilters } from '../lib/api'
import { TEXT } from '../lib/contract'
import { copyText } from '../lib/notifications'

/**
 * Filters registry (T378): the `GET /api/filters` catalogue of the served project — every
 * `filter://` name the engine can resolve, with its declared parameters and a copyable usage.
 *
 * Same screen contract as `ToolsView` (T376): one search field, one chip row, a paginated list and
 * a detail pane for the selected row, header/footer as in `PipelinesView`. Selection is local view
 * state — the registry never writes to the workspace, so a tab switch keeps it.
 */
const emit = defineEmits<{
  'open-pipeline': [declared: string]
  toast: [message: string]
}>()

const filters = ref<FilterRegistryEntry[]>([])
const warnings = ref<string[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')
const activeKind = ref<FilterRegistryEntry['kind'] | null>(null)
const selectedName = ref<string | null>(null)

/** Cap the eagerly rendered rows, same rule as `ToolsView`. */
const PAGE_SIZE = 50
const visibleLimit = ref(PAGE_SIZE)

/** Chip label per origin: the code registry, an alias, or an `mt.json` declaration. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const KIND_LABELS: Record<FilterRegistryEntry['kind'], string> = {
  code: 'code',
  alias: 'alias',
  project: 'mt.json',
}

/** Test-id-safe fragment, same rule as the tab strip (`TabStrip.vue`). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const kinds = computed(() => {
  const present = new Set<FilterRegistryEntry['kind']>()
  for (const filter of filters.value) present.add(filter.kind)
  return (['code', 'alias', 'project'] as const).filter((kind) => present.has(kind))
})

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return filters.value.filter((filter) => {
    if (activeKind.value !== null && filter.kind !== activeKind.value) return false
    if (needle === '') return true
    return (
      filter.name.toLowerCase().includes(needle) ||
      (filter.description ?? '').toLowerCase().includes(needle) ||
      filter.usage.toLowerCase().includes(needle) ||
      (filter.target ?? '').toLowerCase().includes(needle) ||
      filter.params.some((param) => param.name.toLowerCase().includes(needle)) ||
      filter.usedBy.some((declared) => declared.toLowerCase().includes(needle))
    )
  })
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const visibleFilters = computed(() => filtered.value.slice(0, visibleLimit.value))

// biome-ignore lint/correctness/noUnusedVariables: used in template
const hiddenFilterCount = computed(() =>
  Math.max(0, filtered.value.length - visibleFilters.value.length),
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasFilters = computed(() => query.value.trim() !== '' || activeKind.value !== null)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const countLabel = computed(() => {
  const total = filters.value.length
  const noun = `filter${total === 1 ? '' : 's'}`
  if (!hasFilters.value) return `${total} ${noun}`
  return `${filtered.value.length} of ${total} ${noun}`
})

/** The detail pane reads the full catalogue: a filter never closes the selected row. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selected = computed<FilterRegistryEntry | null>(
  () => filters.value.find((filter) => filter.name === selectedName.value) ?? null,
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const requiredParams = computed(() => selected.value?.params.filter((p) => p.required) ?? [])

/** Bounds column of the parameter table: empty when the parameter declares neither. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function bounds(param: FilterRegistryParam): string {
  if (param.min === null && param.max === null) return '—'
  return `${param.min ?? '-∞'}…${param.max ?? '∞'}`
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function selectFilter(name: string): void {
  selectedName.value = name
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggleKind(kind: FilterRegistryEntry['kind']): void {
  activeKind.value = activeKind.value === kind ? null : kind
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function clearFilters(): void {
  query.value = ''
  activeKind.value = null
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function showMore(): void {
  visibleLimit.value += PAGE_SIZE
}

/** Copy a usage URI; the toast is the only feedback (no layout room for an inline confirmation). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copy(text: string): Promise<void> {
  const ok = await copyText(text)
  emit('toast', ok ? 'Copied to clipboard' : 'Clipboard unavailable')
}

async function fetchFilters(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const registry = await listFilters()
    filters.value = registry.filters
    warnings.value = registry.warnings
    visibleLimit.value = PAGE_SIZE
    selectedName.value = registry.filters[0]?.name ?? null
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load filters'
  } finally {
    loading.value = false
  }
}

onMounted(fetchFilters)
</script>

<template>
  <div data-testid="filters-view" class="flex min-h-0 flex-col gap-3">
    <div v-if="loading" class="text-gray-500 text-sm animate-pulse" data-testid="filters-loading">
      {{ TEXT.loadingFilters }}
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="filters-error"
    >
      {{ error }}
      <button
        class="ml-4 underline hover:opacity-80"
        data-testid="filters-retry"
        @click="fetchFilters"
      >
        Retry
      </button>
    </div>

    <div v-else-if="filters.length === 0" class="text-gray-600 text-sm" data-testid="filters-empty">
      {{ TEXT.noFilters }}
      <span v-if="warnings.length > 0" class="mt-1 block text-xs text-gray-500">
        Nothing could be resolved — see the warnings below.
      </span>
    </div>

    <template v-else>
      <header class="flex flex-wrap items-center gap-2">
        <label class="min-w-40 flex-1">
          <span class="sr-only">Search filters</span>
          <input
            v-model="query"
            type="search"
            data-testid="filters-search"
            placeholder="Search filters…"
            aria-label="Search filters"
            class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
          />
        </label>
        <span data-testid="filters-count" class="shrink-0 text-[11px] text-gray-500">{{
          countLabel
        }}</span>
        <button
          v-if="hasFilters"
          type="button"
          data-testid="filters-clear"
          class="shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
          @click="clearFilters"
        >
          Clear
        </button>
      </header>

      <div
        v-if="kinds.length > 0"
        class="flex flex-wrap items-center gap-1"
        role="group"
        aria-label="Filter origins"
      >
        <button
          v-for="kind in kinds"
          :key="kind"
          type="button"
          :data-testid="`filters-kind-${kind}`"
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
        </button>
      </div>

      <p
        v-if="warnings.length > 0"
        data-testid="filters-warnings"
        class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
      >
        <span v-for="warning in warnings" :key="warning" class="block truncate">{{ warning }}</span>
      </p>

      <div class="flex min-h-0 flex-col gap-3 lg:flex-row">
        <ul class="min-w-0 flex-1 space-y-1" data-testid="filters-list">
          <li
            v-for="filter in visibleFilters"
            :key="filter.name"
            :data-testid="`filter-row-${slug(filter.name)}`"
            class="rounded-md border px-2.5 py-1.5 transition-colors cursor-pointer"
            :class="
              filter.name === selectedName
                ? 'border-blue-400 bg-blue-50/70'
                : 'border-gray-300 bg-gray-100/70 hover:border-gray-400'
            "
            @click="selectFilter(filter.name)"
          >
            <div class="flex items-baseline justify-between gap-2">
              <code class="truncate font-mono text-xs text-gray-800">{{ filter.name }}</code>
              <span
                :data-testid="`filter-origin-${slug(filter.name)}`"
                class="shrink-0 text-[10px] text-gray-500"
                >{{ KIND_LABELS[filter.kind] }}</span
              >
            </div>
            <p class="mt-0.5 truncate text-[11px] text-gray-600">
              {{ filter.description ?? 'No description.' }}
            </p>
            <p class="mt-0.5 truncate font-mono text-[10px] text-gray-500">{{ filter.usage }}</p>
          </li>
          <li
            v-if="filtered.length === 0"
            data-testid="filters-no-matches"
            class="text-xs text-gray-500"
          >
            No matching filters.
          </li>
        </ul>

        <aside
          v-if="selected"
          :data-testid="`filter-detail-${slug(selected.name)}`"
          class="w-full shrink-0 rounded-lg border border-gray-300 bg-gray-100/70 p-3 text-xs text-gray-700 lg:w-80"
          role="region"
          aria-label="Filter details"
        >
          <div class="flex items-baseline justify-between gap-2">
            <h3 data-testid="filter-detail-name" class="font-mono text-sm text-gray-900">
              {{ selected.name }}
            </h3>
            <span data-testid="filter-detail-kind" class="shrink-0 text-[10px] text-gray-500">{{
              KIND_LABELS[selected.kind]
            }}</span>
          </div>
          <p class="mt-1 text-gray-700">{{ selected.description ?? 'No description.' }}</p>

          <div class="mt-2 flex flex-wrap gap-1">
            <span
              v-if="selected.appliesTo"
              data-testid="filter-detail-applies-to"
              class="rounded-full border border-gray-300 bg-white px-2 py-0.5 text-[10px] text-gray-600"
              >{{ selected.appliesTo }}</span
            >
            <span
              v-if="selected.stateful"
              data-testid="filter-detail-stateful"
              class="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] text-amber-800"
              >stateful</span
            >
          </div>

          <dl class="mt-2 grid grid-cols-1 gap-x-3 gap-y-1 text-[11px]">
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Usage</dt>
              <dd class="truncate font-mono" data-testid="filter-detail-usage">{{ selected.usage }}</dd>
            </div>
            <div v-if="selected.target" class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Expands to</dt>
              <dd class="truncate font-mono" data-testid="filter-detail-target">{{ selected.target }}</dd>
            </div>
          </dl>

          <section v-if="selected.params.length > 0" class="mt-3">
            <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Parameters</h4>
            <table class="mt-1 w-full border-collapse text-[11px]" data-testid="filter-params">
              <thead>
                <tr class="text-left text-[10px] uppercase tracking-wide text-gray-400">
                  <th class="py-0.5 pr-2 font-medium">Name</th>
                  <th class="py-0.5 pr-2 font-medium">In</th>
                  <th class="py-0.5 pr-2 font-medium">Type</th>
                  <th class="py-0.5 pr-2 font-medium">Default</th>
                  <th class="py-0.5 font-medium">Range</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="param in selected.params"
                  :key="`${param.in}:${param.name}`"
                  :data-testid="`filter-param-${slug(param.name)}`"
                  class="border-t border-gray-200"
                >
                  <td class="py-1 pr-2 font-mono">
                    {{ param.name
                    }}<span
                      v-if="param.required"
                      data-testid="filter-param-required"
                      class="ml-1 text-[10px] font-medium uppercase text-red-500"
                      >*</span
                    >
                  </td>
                  <td class="py-1 pr-2 text-gray-600">{{ param.in }}</td>
                  <td class="py-1 pr-2 text-gray-600">{{ param.type }}</td>
                  <td class="py-1 pr-2 font-mono" data-testid="filter-param-default">{{
                    param.default ?? '—'
                  }}</td>
                  <td class="py-1 font-mono text-gray-600">{{ bounds(param) }}</td>
                </tr>
              </tbody>
            </table>
            <p
              v-if="requiredParams.length > 0"
              class="mt-1.5 text-[10px] text-gray-500"
              data-testid="filter-required-params"
            >
              Required: {{ requiredParams.map((param) => param.name).join(', ') }}
            </p>
          </section>
          <p v-else class="mt-3 text-[11px] text-gray-500" data-testid="filter-no-params">
            No parameters — plain `{{ selected.uri }}`.
          </p>

          <section class="mt-3">
            <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Examples</h4>
            <ul class="mt-1 space-y-1">
              <li
                v-for="(example, index) in selected.examples"
                :key="example"
                class="flex items-center gap-2"
              >
                <code
                  :data-testid="`filter-example-${index}`"
                  class="min-w-0 flex-1 truncate font-mono text-[11px] text-gray-800"
                  >{{ example }}</code
                >
                <button
                  type="button"
                  :data-testid="`filter-copy-example-${index}`"
                  class="shrink-0 rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100"
                  :title="`Copy ${example}`"
                  @click="copy(example)"
                >
                  Copy
                </button>
              </li>
            </ul>
          </section>

          <section class="mt-3">
            <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Used by</h4>
            <ul class="mt-1 space-y-0.5" data-testid="filter-used-by">
              <li v-for="declared in selected.usedBy" :key="declared">
                <button
                  type="button"
                  :data-testid="`filter-pipeline-${slug(declared)}`"
                  class="truncate font-mono text-[11px] text-blue-600 hover:underline"
                  @click="emit('open-pipeline', declared)"
                >
                  {{ declared }}
                </button>
              </li>
            </ul>
            <p v-if="selected.usedBy.length === 0" class="mt-1 text-[11px] text-gray-500">
              Unused in this project.
            </p>
            <p class="mt-1.5 text-[10px] text-gray-500">
              CLI: <code class="font-mono">mt filters</code>
            </p>
          </section>
        </aside>
      </div>

      <div v-if="hiddenFilterCount > 0" class="flex justify-center">
        <button
          type="button"
          data-testid="filters-show-more"
          class="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
          @click="showMore"
        >
          Show {{ Math.min(PAGE_SIZE, hiddenFilterCount) }} more ({{ hiddenFilterCount }} hidden)
        </button>
      </div>
    </template>
  </div>
</template>
