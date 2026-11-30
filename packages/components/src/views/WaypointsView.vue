<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { type WaypointInfo, listWaypoints } from '../lib/api'
import { TEXT } from '../lib/contract'

/**
 * URI-scheme registry (T377).
 *
 * Master/detail over `GET /api/waypoints`: scheme list on the left, one detail pane on the right.
 * Every registered scheme appears once; the search box and the capability chips narrow the list.
 */
type Capability = 'all' | 'source' | 'target'

// biome-ignore lint/correctness/noUnusedVariables: used in template
const CAPABILITIES: ReadonlyArray<{ value: Capability; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'source', label: 'Sources' },
  { value: 'target', label: 'Targets' },
]

const entries = ref<WaypointInfo[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')
const capability = ref<Capability>('all')
const selectedScheme = ref<string | null>(null)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function capabilityLabel(entry: WaypointInfo): string {
  if (entry.source && entry.target) return 'Source + target'
  return entry.source ? 'Source' : 'Target'
}

const filtered = computed(() => {
  const text = query.value.trim().toLowerCase()
  return entries.value.filter((entry) => {
    if (capability.value === 'source' && !entry.source) return false
    if (capability.value === 'target' && !entry.target) return false
    if (!text) return true
    return [entry.scheme, entry.id, entry.category, entry.description, entry.example]
      .join(' ')
      .toLowerCase()
      .includes(text)
  })
})

const selected = computed<WaypointInfo | null>(() => {
  const chosen = filtered.value.find((entry) => entry.scheme === selectedScheme.value)
  return chosen ?? filtered.value[0] ?? null
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const countLabel = computed(() => {
  const total = entries.value.length
  const shown = filtered.value.length
  if (shown === total) return `${total} scheme${total === 1 ? '' : 's'}`
  return `${shown} of ${total} schemes`
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
function isSelected(entry: WaypointInfo): boolean {
  return selected.value?.scheme === entry.scheme
}

async function fetchWaypoints(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    entries.value = await listWaypoints()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load waypoints'
  } finally {
    loading.value = false
  }
}

onMounted(fetchWaypoints)
</script>

<template>
  <div data-testid="waypoints-view">
    <div v-if="loading" class="text-gray-500 text-sm animate-pulse" data-testid="waypoints-loading">
      {{ TEXT.loadingWaypoints }}
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="waypoints-error"
    >
      {{ error }}
      <button
        class="ml-4 underline hover:opacity-80"
        data-testid="waypoints-retry"
        @click="fetchWaypoints"
      >
        Retry
      </button>
    </div>

    <div v-else-if="entries.length === 0" class="text-gray-600 text-sm" data-testid="waypoints-empty">
      {{ TEXT.noWaypoints }}
    </div>

    <template v-else>
      <div class="flex flex-wrap items-center gap-2" data-testid="waypoints-filters">
        <label class="min-w-[12rem] flex-1">
          <span class="sr-only">Search waypoints</span>
          <input
            v-model="query"
            type="search"
            data-testid="waypoints-search"
            placeholder="Search schemes, categories, ids…"
            aria-label="Search waypoints"
            class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
          />
        </label>
        <div role="group" aria-label="Capability" class="flex flex-wrap items-center gap-1">
          <button
            v-for="option in CAPABILITIES"
            :key="option.value"
            type="button"
            :data-testid="`waypoint-filter-${option.value}`"
            :aria-pressed="capability === option.value"
            class="rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors"
            :class="
              capability === option.value
                ? 'border-blue-400 bg-blue-50/70 text-blue-700'
                : 'border-gray-300 bg-white text-gray-600 hover:text-gray-900'
            "
            @click="capability = option.value"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <p data-testid="waypoints-count" class="mt-2 text-[11px] text-gray-500">{{ countLabel }}</p>

      <div class="mt-2 grid gap-3 lg:grid-cols-[minmax(14rem,1fr)_minmax(16rem,1.1fr)]">
        <div class="min-w-0">
          <ul v-if="filtered.length > 0" class="space-y-1" data-testid="waypoints-list">
            <li v-for="entry in filtered" :key="entry.scheme">
              <button
                type="button"
                :data-testid="`waypoint-row-${slug(entry.scheme)}`"
                :aria-current="isSelected(entry) ? 'true' : undefined"
                class="flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors"
                :class="
                  isSelected(entry)
                    ? 'border-blue-400 bg-blue-50/70'
                    : 'border-gray-300 bg-gray-100/70 hover:border-gray-400'
                "
                @click="selectedScheme = entry.scheme"
              >
                <code class="truncate font-mono text-xs text-gray-800">{{ entry.scheme }}://</code>
                <span class="flex shrink-0 items-center gap-1 text-[10px] text-gray-500">
                  <span v-if="entry.source" data-testid="waypoint-cap-source">S</span>
                  <span v-if="entry.target" data-testid="waypoint-cap-target">T</span>
                  <span class="uppercase tracking-wide">{{ entry.lifestyle ?? 'target only' }}</span>
                </span>
              </button>
            </li>
          </ul>
          <p
            v-else
            data-testid="waypoints-empty-filter"
            class="rounded border border-dashed border-gray-300 bg-white px-3 py-4 text-xs text-gray-500"
          >
            No schemes match the current filter.
          </p>
        </div>

        <section
          v-if="selected"
          data-testid="waypoint-detail"
          class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
        >
          <h3
            data-testid="waypoint-detail-scheme"
            class="font-mono text-sm font-semibold text-gray-800"
          >
            {{ selected.scheme }}://
          </h3>
          <p class="mt-2 max-w-prose text-xs text-gray-700">{{ selected.description }}</p>

          <dl class="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
            <dt class="text-gray-500">ID</dt>
            <dd class="font-mono text-gray-700">{{ selected.id }}</dd>
            <dt class="text-gray-500">Category</dt>
            <dd class="text-gray-700">{{ selected.category }}</dd>
            <dt class="text-gray-500">Lifestyle</dt>
            <dd class="text-gray-700">{{ selected.lifestyle ?? 'target only' }}</dd>
            <dt class="text-gray-500">Capability</dt>
            <dd data-testid="waypoint-detail-capability" class="text-gray-700">
              {{ capabilityLabel(selected) }}
            </dd>
          </dl>

          <div class="mt-3">
            <span class="text-[11px] uppercase tracking-wide text-gray-500">Example</span>
            <code
              data-testid="waypoint-example"
              class="mt-0.5 block rounded border border-gray-300 bg-white px-2 py-1 font-mono text-[11px] text-gray-800"
            >
              {{ selected.example }}
            </code>
          </div>

          <div v-if="selected.docs.length > 0" class="mt-3" data-testid="waypoint-docs">
            <span class="text-[11px] uppercase tracking-wide text-gray-500">Docs</span>
            <ul class="mt-0.5 space-y-0.5">
              <li v-for="doc in selected.docs" :key="doc" class="font-mono text-[11px] text-gray-600">
                {{ doc }}
              </li>
            </ul>
          </div>

          <div v-if="selected.samples.length > 0" class="mt-2" data-testid="waypoint-samples">
            <span class="text-[11px] uppercase tracking-wide text-gray-500">Samples</span>
            <ul class="mt-0.5 space-y-0.5">
              <li
                v-for="sample in selected.samples"
                :key="sample"
                class="font-mono text-[11px] text-gray-600"
              >
                {{ sample }}
              </li>
            </ul>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>
