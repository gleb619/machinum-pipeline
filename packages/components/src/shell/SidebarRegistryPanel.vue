<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  type FilterRegistryEntry,
  type ToolRegistryEntry,
  type WaypointInfo,
  listFilters,
  listTools,
  listWaypoints,
} from '../lib/api'
import { type SecretsInventory, fetchSecrets } from '../lib/secrets-api'
import { VIEW_TITLES, type ViewName } from '../workspace/routes'
import { SIDEBAR_REGISTRY_COPY, type SidebarRegistryKind } from './registry-panels'

interface RegistryRow {
  key: string
  label: string
  meta: string
  detail: string | null
}

const props = defineProps<{
  kind: SidebarRegistryKind
  testId: string
  screen: ViewName
  summary?: string
  searchLabel?: string
  searchPlaceholder?: string
  searchTestId?: string
  listTestId?: string
}>()

const emit = defineEmits<{ 'open-screen': [name: ViewName] }>()

const copy = computed(() => SIDEBAR_REGISTRY_COPY[props.kind])
const rows = ref<RegistryRow[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')

const filteredRows = computed(() => {
  const needle = query.value.trim().toLowerCase()
  if (needle === '') return rows.value
  return rows.value.filter((row) =>
    [row.label, row.meta, row.detail ?? ''].some((value) => value.toLowerCase().includes(needle)),
  )
})

const countLabel = computed(() => {
  const total = rows.value.length
  const shown = filteredRows.value.length
  const noun = `entr${total === 1 ? 'y' : 'ies'}`
  if (needleEmpty()) return `${total} ${noun}`
  return `${shown} of ${total} ${noun}`
})

function needleEmpty(): boolean {
  return query.value.trim() === ''
}

function toolRow(tool: ToolRegistryEntry, prefix = ''): RegistryRow {
  const pipelines = `${tool.usedBy.length} pipeline${tool.usedBy.length === 1 ? '' : 's'}`
  const categories = tool.categories.length > 0 ? tool.categories.join(', ') : 'uncategorised'
  return {
    key: `${prefix}tool:${tool.name}`,
    label: tool.name,
    meta: `${categories} · ${pipelines}`,
    detail: tool.description,
  }
}

function waypointRow(waypoint: WaypointInfo, prefix = ''): RegistryRow {
  const capabilities = [waypoint.source ? 'source' : null, waypoint.target ? 'target' : null]
    .filter((value): value is string => value !== null)
    .join('/')
  return {
    key: `${prefix}waypoint:${waypoint.scheme}`,
    label: `${waypoint.scheme}:`,
    meta: [waypoint.id, waypoint.category, waypoint.lifestyle ?? capabilities].join(' · '),
    detail: waypoint.description,
  }
}

function filterRow(filter: FilterRegistryEntry, prefix = ''): RegistryRow {
  return {
    key: `${prefix}filter:${filter.name}`,
    label: filter.uri,
    meta: [filter.kind, filter.stateful ? 'stateful' : null, `${filter.params.length} params`]
      .filter((value): value is string => value !== null)
      .join(' · '),
    detail: filter.description ?? filter.appliesTo,
  }
}

function presenceLabel(present: boolean | null): string {
  if (present === null) return 'presence unknown'
  return present ? 'present' : 'missing'
}

function secretRows(inventory: SecretsInventory): RegistryRow[] {
  const rows: RegistryRow[] = []
  for (const backend of inventory.backends) {
    rows.push({
      key: `backend:${backend.prefix}`,
      label: `${backend.prefix} ${backend.label}`,
      meta: [
        backend.enabled ? 'enabled' : 'disabled',
        backend.present ? 'present' : 'missing',
        `${backend.keys.length} key${backend.keys.length === 1 ? '' : 's'}`,
      ].join(' · '),
      detail: backend.warning ?? backend.description,
    })
    for (const key of backend.keys) {
      rows.push({
        key: `key:${backend.prefix}${key.name}`,
        label: `${backend.prefix}${key.name}`,
        meta: presenceLabel(key.present),
        detail:
          key.references.length > 0
            ? key.references.map((ref) => `${ref.file} · ${ref.path}`).join(' · ')
            : null,
      })
    }
  }
  return rows
}

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    switch (props.kind) {
      case 'tools': {
        const registry = await listTools()
        rows.value = registry.tools.map((tool) => toolRow(tool))
        break
      }
      case 'waypoints': {
        const waypoints = await listWaypoints()
        rows.value = waypoints.map((waypoint) => waypointRow(waypoint))
        break
      }
      case 'filters': {
        const registry = await listFilters()
        rows.value = registry.filters.map((filter) => filterRow(filter))
        break
      }
      case 'annotations': {
        const [tools, waypoints, filters] = await Promise.all([
          listTools(),
          listWaypoints(),
          listFilters(),
        ])
        rows.value = [
          ...tools.tools.map((tool) => toolRow(tool, 'annotation:')),
          ...waypoints.map((waypoint) => waypointRow(waypoint, 'annotation:')),
          ...filters.filters.map((filter) => filterRow(filter, 'annotation:')),
        ]
        break
      }
      case 'vault': {
        rows.value = secretRows(await fetchSecrets())
        break
      }
    }
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Failed to load registry'
  } finally {
    loading.value = false
  }
}

function openTestId(): string {
  return `${props.testId.replace(/-panel$/, '')}-open`
}

onMounted(load)
</script>

<template>
  <section :data-testid="testId" class="space-y-2 px-3 py-2">
    <p class="text-xs text-gray-500">{{ summary ?? copy.summary }}</p>

    <input
      v-model="query"
      type="search"
      :placeholder="searchPlaceholder ?? copy.searchPlaceholder"
      :aria-label="searchLabel ?? copy.searchLabel"
      :data-testid="searchTestId ?? `${testId}-search`"
      class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
    />

    <p
      v-if="loading"
      :data-testid="`${testId}-loading`"
      class="animate-pulse px-0 py-1 text-xs text-gray-500"
    >
      {{ copy.loadingText }}
    </p>

    <div
      v-else-if="error"
      :data-testid="`${testId}-error`"
      class="rounded border border-red-300 bg-red-50 px-2 py-1 text-[11px] text-red-600"
    >
      {{ error }}
      <button
        type="button"
        :data-testid="`${testId}-retry`"
        class="ml-2 underline hover:opacity-80"
        @click="load"
      >
        Retry
      </button>
    </div>

    <p
      v-else-if="rows.length === 0"
      :data-testid="`${testId}-empty`"
      class="py-1 text-xs text-gray-500"
    >
      {{ copy.emptyText }}
    </p>

    <template v-else>
      <ul
        :data-testid="listTestId ?? `${testId}-list`"
        class="max-h-80 space-y-1 overflow-y-auto"
      >
        <li
          v-for="row in filteredRows"
          :key="row.key"
          class="rounded border border-gray-200 bg-white px-2 py-1"
        >
          <p class="truncate font-mono text-[11px] text-gray-800" :title="row.label">
            {{ row.label }}
          </p>
          <p class="truncate text-[10px] text-gray-500" :title="row.meta">{{ row.meta }}</p>
          <p
            v-if="row.detail"
            class="truncate text-[10px] text-gray-500"
            :title="row.detail"
          >
            {{ row.detail }}
          </p>
        </li>
        <li
          v-if="filteredRows.length === 0"
          :data-testid="`${testId}-no-match`"
          class="py-1 text-xs text-gray-500"
        >
          No matching entries.
        </li>
      </ul>

      <p class="text-[10px] text-gray-400">{{ countLabel }}</p>
    </template>

    <button
      type="button"
      :data-testid="openTestId()"
      class="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
      @click="emit('open-screen', screen)"
    >
      Open {{ VIEW_TITLES[screen] }}
    </button>
  </section>
</template>
