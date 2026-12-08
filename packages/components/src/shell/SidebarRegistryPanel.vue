<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  ANNOTATION_KINDS,
  type AnnotationKind,
  type AnnotationRegistryRow,
  type FilterRegistryEntry,
  type ToolRegistryEntry,
  type WaypointInfo,
  listAnnotations,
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
  hint: string | null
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

const emit = defineEmits<{
  /** `toolName` only travels from the Lab panel so the full screen preselects the row's tool. */
  'open-screen': [name: ViewName, toolName?: string]
}>()

const ANNOTATION_KIND_LABELS: Record<AnnotationKind, string> = {
  tool: 'Tools',
  waypoint: 'Waypoints',
  useCase: 'Use cases',
  category: 'Categories',
  filter: 'Filters',
}

/** Sidebar rows stay a preview; the full screen is one click away. */
const ANNOTATION_PREVIEW_LIMIT = 8

const copy = computed(() => SIDEBAR_REGISTRY_COPY[props.kind])
const rows = ref<RegistryRow[]>([])
const warnings = ref<string[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')
const annotationCounts = ref<Record<AnnotationKind, number> | null>(null)

const filteredRows = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const matched =
    needle === ''
      ? rows.value
      : rows.value.filter((row) =>
          [row.label, row.meta, row.detail ?? '', row.hint ?? ''].some((value) =>
            value.toLowerCase().includes(needle),
          ),
        )
  if (props.kind === 'annotations' && needle === '') {
    return matched.slice(0, ANNOTATION_PREVIEW_LIMIT)
  }
  return matched
})

const annotationCountsLabel = computed(() => {
  const counts = annotationCounts.value
  if (counts === null) return null
  return ANNOTATION_KINDS.filter((kind) => counts[kind] > 0)
    .map((kind) => `${ANNOTATION_KIND_LABELS[kind]} ${counts[kind]}`)
    .join(' · ')
})

const previewLabel = computed(() => {
  if (props.kind !== 'annotations' || query.value.trim() !== '') return null
  if (rows.value.length <= ANNOTATION_PREVIEW_LIMIT) return null
  return `Showing first ${ANNOTATION_PREVIEW_LIMIT} of ${rows.value.length}`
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

const emptyExplanation = computed(() =>
  [copy.value.emptyText, copy.value.emptyHint].filter((part) => part.length > 0).join(' '),
)

function toolRow(tool: ToolRegistryEntry): RegistryRow {
  const pipelines = `${tool.usedBy.length} pipeline${tool.usedBy.length === 1 ? '' : 's'}`
  const categories = tool.categories.length > 0 ? tool.categories.join(', ') : 'uncategorised'
  const args = `${tool.args.length} arg${tool.args.length === 1 ? '' : 's'}`
  return {
    key: `tool:${tool.name}`,
    label: tool.name,
    meta: [categories, `v${tool.version}`, args, pipelines].join(' · '),
    detail: tool.description,
    hint: null,
  }
}

function waypointRow(waypoint: WaypointInfo): RegistryRow {
  const capabilities = [waypoint.source ? 'source' : null, waypoint.target ? 'target' : null]
    .filter((value): value is string => value !== null)
    .join('/')
  return {
    key: `waypoint:${waypoint.scheme}`,
    label: `${waypoint.scheme}:`,
    meta: [waypoint.id, waypoint.category, waypoint.lifestyle ?? capabilities].join(' · '),
    detail: waypoint.description,
    hint: waypoint.example,
  }
}

function filterRow(filter: FilterRegistryEntry): RegistryRow {
  return {
    key: `filter:${filter.name}`,
    label: filter.uri,
    meta: [filter.kind, filter.stateful ? 'stateful' : null, `${filter.params.length} params`]
      .filter((value): value is string => value !== null)
      .join(' · '),
    detail: filter.description ?? filter.appliesTo,
    hint: filter.examples[0] ?? filter.usage,
  }
}

function annotationRow(row: AnnotationRegistryRow): RegistryRow {
  const identifier = row.kind === 'category' ? row.categories.join(', ') : row.annotationId
  return {
    key: `annotation:${row.id}`,
    label: row.name,
    meta: [ANNOTATION_KIND_LABELS[row.kind], identifier]
      .filter((part) => part.length > 0)
      .join(' · '),
    detail: row.description,
    hint: row.target,
  }
}

function presenceLabel(present: boolean | null): string {
  if (present === null) return 'presence unknown'
  return present ? 'present' : 'missing'
}

function secretRows(inventory: SecretsInventory): RegistryRow[] {
  const rows: RegistryRow[] = []
  for (const location of inventory.plaintext) {
    rows.push({
      key: `plaintext:${location.file}:${location.path}`,
      label: `plaintext ${location.path}`,
      meta: location.file,
      detail: 'Store this key as a secret reference.',
      hint: null,
    })
  }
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
      hint: null,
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
        hint: null,
      })
    }
  }
  return rows
}

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  warnings.value = []
  annotationCounts.value = null
  try {
    switch (props.kind) {
      case 'tools': {
        const registry = await listTools()
        warnings.value = registry.warnings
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
        warnings.value = registry.warnings
        rows.value = registry.filters.map((filter) => filterRow(filter))
        break
      }
      case 'annotations': {
        const registry = await listAnnotations()
        warnings.value = registry.warnings
        rows.value = registry.rows.map(annotationRow)
        const counts = Object.fromEntries(ANNOTATION_KINDS.map((kind) => [kind, 0])) as Record<
          AnnotationKind,
          number
        >
        for (const row of registry.rows) counts[row.kind] += 1
        annotationCounts.value = counts
        if (!registry.available) {
          error.value =
            registry.warnings[0] ?? 'The generated annotation manifest is not available.'
        }
        break
      }
      case 'vault': {
        const inventory = await fetchSecrets()
        warnings.value = inventory.warnings
        rows.value = secretRows(inventory)
        break
      }
    }
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Failed to load registry'
  } finally {
    loading.value = false
  }
}

function rowTitle(row: RegistryRow): string {
  return [row.label, row.meta, row.detail ?? '', row.hint ?? '']
    .filter((part) => part.length > 0)
    .join(' · ')
}

function openRow(row: RegistryRow): void {
  if (props.screen === 'lab') emit('open-screen', props.screen, row.label)
  else emit('open-screen', props.screen)
}

function openTestId(): string {
  return `${props.testId.replace(/-panel$/, '')}-open`
}

function refreshTestId(): string {
  return `${props.testId.replace(/-panel$/, '')}-refresh`
}

onMounted(load)
</script>

<template>
  <section :data-testid="testId" class="flex min-h-0 flex-1 flex-col">
    <div class="shrink-0 space-y-2 px-3 pt-2">
      <p class="text-xs text-gray-500">{{ summary ?? copy.summary }}</p>

      <div class="flex items-center gap-2">
        <input
          v-model="query"
          type="search"
          :placeholder="searchPlaceholder ?? copy.searchPlaceholder"
          :aria-label="searchLabel ?? copy.searchLabel"
          :data-testid="searchTestId ?? `${testId}-search`"
          class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
        <button
          v-if="kind === 'vault'"
          type="button"
          :data-testid="refreshTestId()"
          class="shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100 disabled:opacity-50"
          :disabled="loading"
          @click="load"
        >
          Refresh
        </button>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2">
      <ul
        v-if="!loading && warnings.length > 0"
        :data-testid="`${testId}-warnings`"
        class="mb-2 space-y-1"
      >
        <li
          v-for="(warning, index) in warnings"
          :key="index"
          class="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] text-amber-700"
        >
          {{ warning }}
        </li>
      </ul>

      <p
        v-if="!loading && !error && annotationCountsLabel"
        :data-testid="`${testId}-counts`"
        class="mb-2 text-[10px] text-gray-500"
      >
        {{ annotationCountsLabel }}
      </p>

      <p
        v-if="loading && rows.length === 0"
        :data-testid="`${testId}-loading`"
        class="animate-pulse px-0 py-1 text-xs text-gray-500"
      >
        {{ copy.loadingText }}
      </p>

      <div
        v-else-if="error && rows.length === 0"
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
        {{ emptyExplanation }}
      </p>

      <template v-else>
        <div
          v-if="error"
          :data-testid="`${testId}-error`"
          class="mb-2 rounded border border-red-300 bg-red-50 px-2 py-1 text-[11px] text-red-600"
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

        <ul :data-testid="listTestId ?? `${testId}-list`" class="space-y-1">
          <li v-for="row in filteredRows" :key="row.key">
            <button
              type="button"
              :data-testid="`${testId}-row-${row.key}`"
              :title="rowTitle(row)"
              :aria-label="rowTitle(row)"
              class="block w-full rounded border border-gray-200 bg-white px-2 py-1 text-left hover:border-blue-300 hover:bg-blue-50/40"
              @click="openRow(row)"
            >
              <p class="truncate font-mono text-[11px] text-gray-800">{{ row.label }}</p>
              <p class="truncate text-[10px] text-gray-500">{{ row.meta }}</p>
              <p v-if="row.detail" class="truncate text-[10px] text-gray-500">{{ row.detail }}</p>
              <p v-if="row.hint" class="truncate font-mono text-[10px] text-gray-400">
                {{ row.hint }}
              </p>
            </button>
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
        <p
          v-if="previewLabel"
          :data-testid="`${testId}-preview`"
          class="text-[10px] text-gray-400"
        >
          {{ previewLabel }}
        </p>
      </template>
    </div>

    <div class="shrink-0 border-t border-gray-200 px-3 py-2">
      <button
        type="button"
        :data-testid="openTestId()"
        class="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
        @click="emit('open-screen', screen)"
      >
        Open {{ VIEW_TITLES[screen] }}
      </button>
    </div>
  </section>
</template>
