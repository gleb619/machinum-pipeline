<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { type ToolRegistryEntry, listTools } from '../lib/api'
import { TEXT } from '../lib/contract'

/**
 * Tools registry (T376): the `GET /api/tools` catalogue of the served project.
 *
 * One search field, one category chip row and a detail pane for the selected tool (description,
 * declared args with their required/default columns, and the pipelines that use it). Selection is
 * local view state: the registry never writes to the workspace, so a tab switch keeps it.
 */
const emit = defineEmits<{
  'open-pipeline': [declared: string]
}>()

const tools = ref<ToolRegistryEntry[]>([])
const warnings = ref<string[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')
const activeCategory = ref<string | null>(null)
const selectedName = ref<string | null>(null)

/** Cap the eagerly rendered rows, same rule as `PipelinesView`. */
const PAGE_SIZE = 50
const visibleLimit = ref(PAGE_SIZE)

/** Test-id-safe fragment, same rule as the tab strip (`TabStrip.vue`). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const categories = computed(() => {
  const names = new Set<string>()
  for (const tool of tools.value) for (const name of tool.categories) names.add(name)
  return [...names].sort((a, b) => a.localeCompare(b))
})

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return tools.value.filter((tool) => {
    if (activeCategory.value !== null && !tool.categories.includes(activeCategory.value))
      return false
    if (needle === '') return true
    return (
      tool.name.toLowerCase().includes(needle) ||
      (tool.description ?? '').toLowerCase().includes(needle) ||
      tool.categories.some((name) => name.includes(needle)) ||
      tool.usedBy.some((declared) => declared.toLowerCase().includes(needle))
    )
  })
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const visibleTools = computed(() => filtered.value.slice(0, visibleLimit.value))

// biome-ignore lint/correctness/noUnusedVariables: used in template
const hiddenToolCount = computed(() =>
  Math.max(0, filtered.value.length - visibleTools.value.length),
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasFilters = computed(() => query.value.trim() !== '' || activeCategory.value !== null)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const countLabel = computed(() => {
  const total = tools.value.length
  const noun = `tool${total === 1 ? '' : 's'}`
  if (!hasFilters.value) return `${total} ${noun}`
  return `${filtered.value.length} of ${total} ${noun}`
})

/** The detail pane reads the full catalogue: a filter never closes the selected tool. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const selected = computed<ToolRegistryEntry | null>(
  () => tools.value.find((tool) => tool.name === selectedName.value) ?? null,
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const requiredArgs = computed(() => selected.value?.args.filter((arg) => arg.required) ?? [])

// biome-ignore lint/correctness/noUnusedVariables: used in template
function selectTool(name: string): void {
  selectedName.value = name
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggleCategory(name: string): void {
  activeCategory.value = activeCategory.value === name ? null : name
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function clearFilters(): void {
  query.value = ''
  activeCategory.value = null
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function showMore(): void {
  visibleLimit.value += PAGE_SIZE
}

async function fetchTools(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const registry = await listTools()
    tools.value = registry.tools
    warnings.value = registry.warnings
    visibleLimit.value = PAGE_SIZE
    selectedName.value = registry.tools[0]?.name ?? null
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load tools'
  } finally {
    loading.value = false
  }
}

onMounted(fetchTools)
</script>

<template>
  <div data-testid="tools-view" class="flex min-h-0 flex-col gap-3">
    <div v-if="loading" class="text-gray-500 text-sm animate-pulse" data-testid="tools-loading">
      {{ TEXT.loadingTools }}
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="tools-error"
    >
      {{ error }}
      <button class="ml-4 underline hover:opacity-80" data-testid="tools-retry" @click="fetchTools">
        Retry
      </button>
    </div>

    <div v-else-if="tools.length === 0" class="text-gray-600 text-sm" data-testid="tools-empty">
      {{ TEXT.noTools }}
      <span v-if="warnings.length > 0" class="mt-1 block text-xs text-gray-500">
        No pipeline module could be imported — see the warnings below.
      </span>
    </div>

    <template v-else>
      <header class="flex flex-wrap items-center gap-2">
        <label class="min-w-40 flex-1">
          <span class="sr-only">Search tools</span>
          <input
            v-model="query"
            type="search"
            data-testid="tools-search"
            placeholder="Search tools…"
            aria-label="Search tools"
            class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
          />
        </label>
        <span data-testid="tools-count" class="shrink-0 text-[11px] text-gray-500">{{
          countLabel
        }}</span>
        <button
          v-if="hasFilters"
          type="button"
          data-testid="tools-clear"
          class="shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
          @click="clearFilters"
        >
          Clear
        </button>
      </header>

      <div
        v-if="categories.length > 0"
        class="flex flex-wrap items-center gap-1"
        role="group"
        aria-label="Tool categories"
      >
        <button
          v-for="name in categories"
          :key="name"
          type="button"
          :data-testid="`tools-category-${slug(name)}`"
          :aria-pressed="activeCategory === name"
          class="rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors"
          :class="
            activeCategory === name
              ? 'border-blue-400 bg-blue-50/70 text-blue-700'
              : 'border-gray-300 bg-white text-gray-600 hover:text-gray-900'
          "
          @click="toggleCategory(name)"
        >
          {{ name }}
        </button>
      </div>

      <p
        v-if="warnings.length > 0"
        data-testid="tools-warnings"
        class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
      >
        <span v-for="warning in warnings" :key="warning" class="block truncate">{{ warning }}</span>
      </p>

      <div class="flex min-h-0 flex-col gap-3 lg:flex-row">
        <ul class="min-w-0 flex-1 space-y-1" data-testid="tools-list">
          <li
            v-for="tool in visibleTools"
            :key="tool.name"
            :data-testid="`tool-row-${slug(tool.name)}`"
            class="rounded-md border px-2.5 py-1.5 transition-colors cursor-pointer"
            :class="
              tool.name === selectedName
                ? 'border-blue-400 bg-blue-50/70'
                : 'border-gray-300 bg-gray-100/70 hover:border-gray-400'
            "
            @click="selectTool(tool.name)"
          >
            <div class="flex items-baseline justify-between gap-2">
              <code class="truncate font-mono text-xs text-gray-800">{{ tool.name }}</code>
              <span class="shrink-0 text-[10px] text-gray-500">{{ tool.version }}</span>
            </div>
            <p class="mt-0.5 truncate text-[11px] text-gray-600">
              {{ tool.description ?? 'No description.' }}
            </p>
            <p class="mt-0.5 truncate font-mono text-[10px] text-gray-500">{{ tool.source }}</p>
          </li>
          <li
            v-if="filtered.length === 0"
            data-testid="tools-no-matches"
            class="text-xs text-gray-500"
          >
            No matching tools.
          </li>
        </ul>

        <aside
          v-if="selected"
          :data-testid="`tool-detail-${slug(selected.name)}`"
          class="w-full shrink-0 rounded-lg border border-gray-300 bg-gray-100/70 p-3 text-xs text-gray-700 lg:w-80"
          role="region"
          aria-label="Tool details"
        >
          <div class="flex items-baseline justify-between gap-2">
            <h3 data-testid="tool-detail-name" class="font-mono text-sm text-gray-900">
              {{ selected.name }}
            </h3>
            <span class="shrink-0 text-[10px] text-gray-500">v{{ selected.version }}</span>
          </div>
          <p class="mt-1 text-gray-700">{{ selected.description ?? 'No description.' }}</p>
          <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Source</dt>
              <dd class="truncate font-mono" data-testid="tool-detail-source">{{ selected.source }}</dd>
            </div>
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Flags</dt>
              <dd data-testid="tool-detail-flags">
                {{ selected.cacheable ? 'cacheable' : 'not cacheable' }},
                {{ selected.idempotent ? 'idempotent' : 'not idempotent' }}
              </dd>
            </div>
          </dl>

          <div v-if="selected.categories.length > 0" class="mt-2 flex flex-wrap gap-1">
            <span
              v-for="name in selected.categories"
              :key="name"
              :data-testid="`tool-detail-category-${slug(name)}`"
              class="rounded-full border border-gray-300 bg-white px-2 py-0.5 text-[10px] text-gray-600"
              >{{ name }}</span
            >
          </div>

          <section v-if="selected.args.length > 0" class="mt-3">
            <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Args</h4>
            <ul class="mt-1 space-y-1.5">
              <li
                v-for="arg in selected.args"
                :key="`${arg.direction}:${arg.target}:${arg.name}`"
                :data-testid="`tool-arg-${slug(arg.name)}`"
                class="rounded border border-gray-300 bg-white px-2 py-1.5"
              >
                <div class="flex items-baseline justify-between gap-2">
                  <code class="truncate font-mono text-[11px]">{{ arg.name }}</code>
                  <span
                    v-if="arg.required"
                    class="shrink-0 text-[10px] font-medium uppercase text-red-500"
                    data-testid="tool-arg-required"
                    >required</span
                  >
                </div>
                <p class="mt-0.5 text-[10px] text-gray-500">
                  {{ arg.direction }} · {{ arg.target }}<template v-if="arg.type"> · {{ arg.type }}</template
                  ><template v-if="arg.default !== null"> · default {{ arg.default }}</template>
                </p>
                <p class="mt-0.5 text-[11px] text-gray-600">{{ arg.description }}</p>
              </li>
            </ul>
            <p v-if="requiredArgs.length > 0" class="mt-1.5 text-[10px] text-gray-500" data-testid="tool-required-config">
              Required config: {{ requiredArgs.map((arg) => arg.name).join(', ') }}
            </p>
          </section>
          <p v-else class="mt-3 text-[11px] text-gray-500" data-testid="tool-no-args">
            No args declared.
          </p>

          <section class="mt-3">
            <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Used by</h4>
            <ul class="mt-1 space-y-0.5">
              <li v-for="declared in selected.usedBy" :key="declared">
                <button
                  type="button"
                  :data-testid="`tool-pipeline-${slug(declared)}`"
                  class="truncate font-mono text-[11px] text-blue-600 hover:underline"
                  @click="emit('open-pipeline', declared)"
                >
                  {{ declared }}
                </button>
              </li>
            </ul>
            <p class="mt-1.5 text-[10px] text-gray-500">
              CLI: <code class="font-mono">mt tools call {{ selected.name }} --info</code>
            </p>
          </section>
        </aside>
      </div>

      <div v-if="hiddenToolCount > 0" class="flex justify-center">
        <button
          type="button"
          data-testid="tools-show-more"
          class="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
          @click="showMore"
        >
          Show {{ Math.min(PAGE_SIZE, hiddenToolCount) }} more ({{ hiddenToolCount }} hidden)
        </button>
      </div>
    </template>
  </div>
</template>
