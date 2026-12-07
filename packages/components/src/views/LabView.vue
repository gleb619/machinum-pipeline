<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { type ToolRegistryEntry, listTools } from '../lib/api'
import { TEXT } from '../lib/contract'
import { type ExplainedStep, fetchExplanation } from '../lib/explain-api'

type LabViewMode = 'structure' | 'flow'

const props = defineProps<{ selectedTool?: string | null }>()

const tools = ref<ToolRegistryEntry[]>([])
const warnings = ref<string[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')
const selectedName = ref<string | null>(null)
const viewMode = ref<LabViewMode>('structure')
const flowSteps = ref<ExplainedStep[]>([])
const flowPipeline = ref<string | null>(null)
const flowLoading = ref(false)
const flowError = ref<string | null>(null)
let flowRequest = 0

function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

const filteredTools = computed(() => {
  const needle = query.value.trim().toLowerCase()
  if (!needle) return tools.value
  return tools.value.filter(
    (tool) =>
      tool.name.toLowerCase().includes(needle) ||
      (tool.description ?? '').toLowerCase().includes(needle) ||
      tool.categories.some((category) => category.toLowerCase().includes(needle)) ||
      tool.usedBy.some((declared) => declared.toLowerCase().includes(needle)),
  )
})

const selected = computed<ToolRegistryEntry | null>(
  () => tools.value.find((tool) => tool.name === selectedName.value) ?? null,
)

async function loadFlow(): Promise<void> {
  const declared = selected.value?.usedBy[0]
  const request = ++flowRequest
  flowSteps.value = []
  flowPipeline.value = declared ?? null
  flowError.value = null
  if (!declared) {
    flowLoading.value = false
    return
  }
  flowLoading.value = true
  try {
    const response = await fetchExplanation(declared)
    if (request !== flowRequest) return
    flowSteps.value = response.explanation.runnable.pipelines[0]?.steps ?? []
  } catch (err) {
    if (request !== flowRequest) return
    flowError.value = err instanceof Error ? err.message : 'Failed to explain pipeline'
  } finally {
    if (request === flowRequest) flowLoading.value = false
  }
}

function selectTool(name: string): void {
  selectedName.value = name
  if (viewMode.value === 'flow') void loadFlow()
}

function selectViewMode(mode: LabViewMode): void {
  viewMode.value = mode
  if (mode === 'flow') void loadFlow()
}

async function fetchTools(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const registry = await listTools()
    tools.value = registry.tools
    warnings.value = registry.warnings
    const preferred = props.selectedTool ?? null
    selectedName.value =
      preferred !== null && registry.tools.some((tool) => tool.name === preferred)
        ? preferred
        : (registry.tools[0]?.name ?? null)
    if (viewMode.value === 'flow') void loadFlow()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load tools'
  } finally {
    loading.value = false
  }
}

onMounted(fetchTools)
</script>

<template>
  <section data-testid="lab-view" class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
    <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Lab</h3>
    <p class="mt-2 max-w-prose text-xs text-gray-700">
      Inspect a registered tool: its declared structure and the pipeline flow that uses it.
    </p>

    <div v-if="loading" data-testid="lab-loading" class="mt-3 animate-pulse text-xs text-gray-500">
      {{ TEXT.loadingTools }}
    </div>

    <div
      v-else-if="error"
      data-testid="lab-error"
      class="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-600"
    >
      {{ error }}
      <button
        type="button"
        data-testid="lab-retry"
        class="ml-2 underline hover:opacity-80"
        @click="fetchTools"
      >
        Retry
      </button>
    </div>

    <div v-else-if="tools.length === 0" data-testid="lab-empty" class="mt-3 text-xs text-gray-500">
      {{ TEXT.noTools }}
    </div>

    <template v-else>
      <label class="mt-3 block">
        <span class="sr-only">Search tools</span>
        <input
          v-model="query"
          type="search"
          data-testid="lab-tool-search"
          placeholder="Search tools…"
          aria-label="Search tools"
          class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
      </label>

      <p
        v-if="warnings.length > 0"
        data-testid="lab-warnings"
        class="mt-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-800"
      >
        <span v-for="warning in warnings" :key="warning" class="block truncate">{{ warning }}</span>
      </p>

      <ul data-testid="lab-tool-list" class="mt-2 space-y-1">
        <li
          v-for="tool in filteredTools"
          :key="tool.name"
          :data-testid="`lab-tool-${slug(tool.name)}`"
          class="cursor-pointer rounded-md border px-2 py-1 transition-colors"
          :class="
            tool.name === selectedName
              ? 'border-blue-400 bg-blue-50/70'
              : 'border-gray-300 bg-white hover:border-gray-400'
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
        </li>
        <li
          v-if="filteredTools.length === 0"
          data-testid="lab-no-matches"
          class="text-xs text-gray-500"
        >
          No matching tools.
        </li>
      </ul>

      <div v-if="selected" data-testid="lab-investigation" class="mt-3">
        <div
          data-testid="lab-view-modes"
          role="tablist"
          aria-label="Tool investigation view"
          class="flex gap-1"
        >
          <button
            type="button"
            role="tab"
            data-testid="lab-view-mode-structure"
            :aria-selected="viewMode === 'structure'"
            class="rounded border px-2 py-0.5 text-[11px] font-medium"
            :class="
              viewMode === 'structure'
                ? 'border-blue-400 bg-blue-50/70 text-blue-700'
                : 'border-gray-300 bg-white text-gray-600 hover:text-gray-900'
            "
            @click="selectViewMode('structure')"
          >
            Structure
          </button>
          <button
            type="button"
            role="tab"
            data-testid="lab-view-mode-flow"
            :aria-selected="viewMode === 'flow'"
            class="rounded border px-2 py-0.5 text-[11px] font-medium"
            :class="
              viewMode === 'flow'
                ? 'border-blue-400 bg-blue-50/70 text-blue-700'
                : 'border-gray-300 bg-white text-gray-600 hover:text-gray-900'
            "
            @click="selectViewMode('flow')"
          >
            Flow
          </button>
        </div>

        <section
          v-if="viewMode === 'structure'"
          data-testid="lab-structure-panel"
          class="mt-2 rounded-md border border-gray-300 bg-white p-2.5 text-xs text-gray-700"
        >
          <div class="flex items-baseline justify-between gap-2">
            <h4 data-testid="lab-structure-name" class="font-mono text-sm text-gray-900">
              {{ selected.name }}
            </h4>
            <span data-testid="lab-structure-version" class="shrink-0 text-[10px] text-gray-500">
              v{{ selected.version }}
            </span>
          </div>
          <p class="mt-1 text-gray-700">{{ selected.description ?? 'No description.' }}</p>

          <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Source</dt>
              <dd data-testid="lab-structure-source" class="truncate font-mono">
                {{ selected.source }}
              </dd>
            </div>
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Flags</dt>
              <dd data-testid="lab-structure-flags">
                {{ selected.cacheable ? 'cacheable' : 'not cacheable' }},
                {{ selected.idempotent ? 'idempotent' : 'not idempotent' }}
              </dd>
            </div>
          </dl>

          <div v-if="selected.categories.length > 0" class="mt-2 flex flex-wrap gap-1">
            <span
              v-for="category in selected.categories"
              :key="category"
              :data-testid="`lab-structure-category-${slug(category)}`"
              class="rounded-full border border-gray-300 bg-gray-50 px-2 py-0.5 text-[10px] text-gray-600"
              >{{ category }}</span
            >
          </div>
          <p v-else data-testid="lab-structure-no-categories" class="mt-2 text-[11px] text-gray-500">
            No categories.
          </p>

          <div class="mt-2">
            <h5 class="text-[10px] uppercase tracking-wide text-gray-400">Declared args</h5>
            <ul v-if="selected.args.length > 0" data-testid="lab-structure-args" class="mt-1 space-y-1">
              <li
                v-for="arg in selected.args"
                :key="`${arg.direction}:${arg.target}:${arg.name}`"
                :data-testid="`lab-structure-arg-${slug(arg.name)}`"
                class="rounded border border-gray-300 bg-gray-50 px-2 py-1"
              >
                <div class="flex items-baseline justify-between gap-2">
                  <code class="truncate font-mono text-[11px]">{{ arg.name }}</code>
                  <span v-if="arg.required" class="shrink-0 text-[10px] uppercase text-red-500">
                    required
                  </span>
                </div>
                <p class="mt-0.5 text-[10px] text-gray-500">
                  {{ arg.direction }} · {{ arg.target
                  }}<template v-if="arg.type"> · {{ arg.type }}</template
                  ><template v-if="arg.default !== null"> · default {{ arg.default }}</template>
                </p>
                <p class="mt-0.5 text-[11px] text-gray-600">{{ arg.description }}</p>
              </li>
            </ul>
            <p v-else data-testid="lab-structure-no-args" class="mt-1 text-[11px] text-gray-500">
              No args declared.
            </p>
          </div>

          <div class="mt-2">
            <h5 class="text-[10px] uppercase tracking-wide text-gray-400">Used by</h5>
            <ul v-if="selected.usedBy.length > 0" data-testid="lab-structure-used-by" class="mt-1">
              <li
                v-for="declared in selected.usedBy"
                :key="declared"
                :data-testid="`lab-used-by-${slug(declared)}`"
                class="truncate font-mono text-[11px] text-gray-700"
              >
                {{ declared }}
              </li>
            </ul>
            <p v-else data-testid="lab-structure-unused" class="mt-1 text-[11px] text-gray-500">
              No pipeline uses this tool.
            </p>
          </div>
        </section>

        <section
          v-else
          data-testid="lab-flow-panel"
          class="mt-2 rounded-md border border-gray-300 bg-white p-2.5 text-xs text-gray-700"
        >
          <p data-testid="lab-flow-pipeline" class="font-mono text-[11px] text-gray-600">
            {{ flowPipeline ?? 'No pipeline' }}
          </p>
          <p v-if="flowLoading" data-testid="lab-flow-loading" class="mt-2 animate-pulse text-gray-500">
            Loading flow…
          </p>
          <div
            v-else-if="flowError"
            data-testid="lab-flow-error"
            class="mt-2 rounded border border-red-300 bg-red-50 px-2 py-1 text-red-600"
          >
            {{ flowError }}
            <button
              type="button"
              data-testid="lab-flow-retry"
              class="ml-2 underline hover:opacity-80"
              @click="loadFlow"
            >
              Retry
            </button>
          </div>
          <p v-else-if="!flowPipeline" data-testid="lab-flow-empty" class="mt-2 text-gray-500">
            No pipeline uses this tool.
          </p>
          <template v-else>
            <ol data-testid="lab-flow-list" class="mt-2 space-y-1">
              <li
                v-for="step in flowSteps"
                :key="step.index"
                :data-testid="`lab-flow-step-${step.index}`"
                class="rounded border border-gray-300 bg-gray-50 px-2 py-1"
              >
                <div class="flex items-baseline justify-between gap-2">
                  <span class="truncate font-mono text-[11px] text-gray-800">
                    {{ step.index }}. {{ step.type
                    }}<template v-if="step.name"> · {{ step.name }}</template>
                  </span>
                  <span
                    :data-testid="`lab-flow-step-cardinality-${step.index}`"
                    class="shrink-0 text-[10px] text-gray-500"
                    >{{ step.cardinality }}</span
                  >
                </div>
                <p
                  v-if="step.retry || step.onError"
                  :data-testid="`lab-flow-step-policy-${step.index}`"
                  class="mt-0.5 text-[10px] text-gray-500"
                >
                  <template v-if="step.retry">
                    {{ step.retry.strategy }} retry ×{{ step.retry.max }} ({{
                      step.retry.backoffMs
                    }}
                    ms)
                  </template>
                  <template v-if="step.retry && step.onError"> · </template>
                  <template v-if="step.onError">onError: {{ step.onError }}</template>
                </p>
              </li>
            </ol>
            <p
              v-if="flowSteps.length === 0"
              data-testid="lab-flow-no-steps"
              class="mt-2 text-[11px] text-gray-500"
            >
              This pipeline declares no steps.
            </p>
          </template>
        </section>
      </div>
    </template>
  </section>
</template>
