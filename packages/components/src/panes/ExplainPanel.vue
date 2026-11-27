<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import DrawerSizeToggle from '../components/DrawerSizeToggle.vue'
import { useDrawerSize } from '../lib/drawer-size'
import {
  type ExplainTargetRequest,
  type ExplainedPipeline,
  type ExplainedStep,
  type PipelineExplanation,
  fetchExplanation,
} from '../lib/explain-api'

/**
 * Explain drawer (layout.md §10.3 / plan follow-up).
 *
 * Read-only JSON explanation for the active pipeline, rendered as a compact right-hand drawer.
 * The server builds the model with `buildExplanation`; this component never imports pipeline code.
 */
const props = defineProps<{
  /** `declared` of the active `pipeline:` tab. */
  declared: string
  /** Drawer visibility; use `v-model:open`. */
  open: boolean
  /**
   * Optional partial explanation: keep steps `1..stepIndex` of one pipeline. `null`/omitted keeps
   * the full-pipeline model. The server may clamp `stepIndex`; the rendered note prefers
   * `explanation.target.stepIndex`.
   */
  target?: ExplainTargetRequest | null
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('explain')

const explanation = ref<PipelineExplanation | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
let loadSeq = 0

/**
 * 1-based step the drawer is scoped to. Prefer the server echo (it clamps out-of-range requests),
 * then the requested target; `null` means the full-pipeline model.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const scopedStep = computed(
  () => explanation.value?.target?.stepIndex ?? props.target?.stepIndex ?? null,
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const summary = computed(() => {
  const value = explanation.value
  if (!value) return null
  const runnable = value.runnable
  const count = runnable.pipelineCount
  return {
    kind: runnable.kind,
    id: runnable.id,
    pipelineLabel: `${count} pipeline${count === 1 ? '' : 's'}`,
    stepCount: runnable.pipelines.reduce((total, pipeline) => total + pipeline.stepCount, 0),
    mode: runnable.kind === 'process' ? (runnable.mode ?? 'sync') : null,
    file: value.file,
  }
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function stepName(step: ExplainedStep): string {
  return step.name ?? step.stepIdName
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function policies(step: ExplainedStep): string {
  const parts: string[] = []
  if (step.retry) parts.push(`retry ${step.retry.max}× ${step.retry.strategy}`)
  if (step.onError) parts.push(`onError ${step.onError}`)
  if (step.concurrency !== undefined) parts.push(`concurrency ${step.concurrency}`)
  return parts.join(' · ')
}

/** One flattened row: a nested-pipeline header or one step, indented by nesting depth. */
interface ExplainRow {
  kind: 'pipeline' | 'step'
  key: string
  depth: number
  /** `<parent>/<pipeline>` for a nested pipeline; the pipeline id at the top level. */
  path: string
  pipeline?: ExplainedPipeline
  step?: ExplainedStep
}

/**
 * Flatten `step.nested` into rows so a subflow/fork/batch shows the child pipeline's own steps
 * inline (a ladder nests three levels deep). A shared pipeline instance can appear under two
 * parents; the row key keeps each occurrence distinct while the test ids stay readable.
 */
function flattenPipeline(
  pipeline: ExplainedPipeline,
  depth = 0,
  path = pipeline.id,
  keyPrefix = pipeline.id,
): ExplainRow[] {
  const rows: ExplainRow[] = [
    { kind: 'pipeline', key: `${keyPrefix}:pipeline`, depth, path, pipeline },
  ]
  for (const step of pipeline.steps) {
    const stepPath = `${path}/${step.index}`
    rows.push({
      kind: 'step',
      key: `${keyPrefix}:step:${step.index}`,
      depth,
      path,
      step,
    })
    for (const child of step.nested ?? []) {
      rows.push(...flattenPipeline(child, depth + 1, `${stepPath}/${child.id}`, `${stepPath}`))
    }
  }
  return rows
}

/** Rows of every top-level pipeline in the runnable, ready for one `v-for`. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const rows = computed<ExplainRow[]>(() => {
  const value = explanation.value
  if (!value) return []
  const out: ExplainRow[] = []
  for (const pipeline of value.runnable.pipelines) {
    out.push(...flattenPipeline(pipeline))
  }
  return out
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
function indent(depth: number): string {
  return `${8 + depth * 14}px`
}

async function load(): Promise<void> {
  if (props.declared.trim() === '') return
  const seq = ++loadSeq
  loading.value = true
  error.value = null
  try {
    // Keep the full-model request byte-identical: only pass a second argument when scoped.
    const response = props.target
      ? await fetchExplanation(props.declared, props.target)
      : await fetchExplanation(props.declared)
    if (seq !== loadSeq) return
    explanation.value = response.explanation
  } catch (err) {
    if (seq !== loadSeq) return
    explanation.value = null
    error.value = err instanceof Error ? err.message : 'Failed to explain pipeline'
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function close(): void {
  emit('update:open', false)
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
  }
}

watch(
  () => [props.open, props.declared, props.target?.pipelineName, props.target?.stepIndex] as const,
  ([open]) => {
    if (open) void load()
  },
  { immediate: true },
)

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    v-if="open"
    data-testid="explain-panel"
    role="dialog"
    aria-modal="true"
    aria-label="Pipeline explanation"
    class="fixed inset-0 z-40 flex justify-end"
  >
    <div class="absolute inset-0 bg-gray-900/20" aria-hidden="true" @click="close" />

    <aside
      class="relative flex h-full flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
      :class="widthClass"
      :data-drawer-size="size"
    >
      <header
        class="flex h-10 shrink-0 items-center justify-between border-b border-gray-300 px-3"
      >
        <div class="flex min-w-0 items-center gap-2">
          <span class="text-xs font-semibold uppercase tracking-wide text-gray-600">Explain</span>
          <span
            v-if="scopedStep !== null"
            data-testid="explain-scope"
            class="shrink-0 rounded bg-violet-100 px-1 font-mono text-[10px] uppercase text-violet-700"
            >up to step {{ scopedStep }}</span
          >
          <code v-if="summary" class="truncate font-mono text-[11px] text-gray-500">
            {{ summary.file }}
          </code>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <DrawerSizeToggle :size="size" @update:size="setSize" />
          <button
            type="button"
            data-testid="explain-close"
            aria-label="Close explain panel"
            title="Close (Esc)"
            class="flex h-7 w-7 items-center justify-center rounded text-gray-500 hover:bg-gray-200 hover:text-gray-900"
            @click="close"
          >
            <span aria-hidden="true">&times;</span>
          </button>
        </div>
      </header>

      <div v-if="loading" class="space-y-3 p-3" data-testid="explain-loading" aria-busy="true">
        <div class="h-4 w-2/3 animate-pulse rounded bg-gray-200" />
        <div class="h-3 w-full animate-pulse rounded bg-gray-200" />
        <div class="h-3 w-5/6 animate-pulse rounded bg-gray-200" />
        <div class="h-16 w-full animate-pulse rounded bg-gray-200" />
        <div class="h-3 w-4/5 animate-pulse rounded bg-gray-200" />
        <div class="h-3 w-3/5 animate-pulse rounded bg-gray-200" />
      </div>

      <div
        v-else-if="error"
        class="m-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-600"
        data-testid="explain-error"
      >
        {{ error }}
        <button
          type="button"
          data-testid="explain-retry"
          class="ml-3 underline hover:opacity-80"
          @click="load"
        >
          Retry
        </button>
      </div>

      <div
        v-else-if="explanation && summary"
        data-testid="explain-content"
        class="min-h-0 flex-1 overflow-y-auto"
      >
        <section
          class="border-b border-gray-300 bg-gray-100/70 px-3 py-2"
          data-testid="explain-summary"
        >
          <div class="flex items-center gap-2">
            <span
              class="rounded bg-gray-200 px-1.5 py-0.5 font-mono text-[10px] uppercase text-gray-600"
            >
              {{ summary.kind }}
            </span>
            <code class="truncate font-mono text-xs font-semibold text-gray-800">{{
              summary.id
            }}</code>
          </div>
          <p class="mt-1 text-[11px] text-gray-500">
            {{ summary.pipelineLabel }} · {{ summary.stepCount }} steps
            <template v-if="summary.mode"> · {{ summary.mode }} mode</template>
            <template v-if="scopedStep !== null"> · up to step {{ scopedStep }}</template>
            · read-only model
          </p>
        </section>

        <section
          v-if="explanation.warnings.length > 0"
          data-testid="explain-warnings"
          class="border-b border-amber-300 bg-amber-50 px-3 py-2"
        >
          <p class="text-[10px] font-semibold uppercase tracking-wide text-amber-700">Warnings</p>
          <ul class="mt-1 list-disc space-y-1 pl-4 text-[11px] text-amber-800">
            <li v-for="(warning, index) in explanation.warnings" :key="index">{{ warning }}</li>
          </ul>
        </section>

        <section class="border-b border-gray-200">
          <template v-for="row in rows" :key="row.key">
            <header
              v-if="row.kind === 'pipeline' && row.pipeline"
              :data-testid="`explain-pipeline-${slug(row.path)}`"
              :class="row.depth === 0 ? 'pt-3' : 'pt-2'"
              class="flex items-baseline gap-2 border-t border-gray-200 bg-gray-100/40 pb-1"
              :style="{ paddingLeft: indent(row.depth) }"
            >
              <span v-if="row.depth > 0" class="shrink-0 text-gray-400" aria-hidden="true">└</span>
              <span
                v-if="row.depth > 0"
                :data-testid="`explain-nested-${slug(row.path)}`"
                class="shrink-0 rounded bg-gray-200 px-1 font-mono text-[9px] uppercase text-gray-500"
                >nested</span
              >
              <code class="min-w-0 flex-1 truncate font-mono text-xs font-semibold text-gray-800">{{
                row.pipeline.id
              }}</code>
              <span class="shrink-0 font-mono text-[10px] text-gray-400"
                >{{ row.pipeline.stepCount }} steps</span
              >
            </header>

            <div
              v-else-if="row.step"
              :data-testid="`explain-step-${slug(row.path)}-${row.step.index}`"
              class="border-t border-gray-200 py-1.5 pr-3"
              :style="{ paddingLeft: indent(row.depth) }"
            >
              <div class="flex items-baseline gap-2">
                <span class="w-4 shrink-0 text-right font-mono text-[10px] text-gray-400">{{
                  row.step.index
                }}</span>
                <span
                  class="shrink-0 rounded bg-gray-200 px-1 font-mono text-[10px] uppercase text-gray-600"
                  >{{ row.step.type }}</span
                >
                <span
                  v-if="row.step.parallel"
                  :data-testid="`explain-parallel-${slug(row.path)}-${row.step.index}`"
                  :title="row.step.parallelNote ?? 'branches run in parallel'"
                  class="shrink-0 rounded bg-teal-100 px-1 font-mono text-[9px] uppercase tracking-wide text-teal-700"
                  >parallel</span
                >
                <span class="min-w-0 flex-1 truncate font-mono text-xs text-gray-800">{{
                  stepName(row.step)
                }}</span>
                <span class="shrink-0 font-mono text-[10px] text-gray-400">{{
                  row.step.cardinality
                }}</span>
              </div>
              <p class="mt-0.5 pl-6 text-[11px] leading-snug text-gray-600">
                {{ row.step.description }}
              </p>
              <p
                v-if="policies(row.step)"
                class="mt-0.5 pl-6 font-mono text-[10px] text-gray-400"
              >
                {{ policies(row.step) }}
              </p>
            </div>
          </template>
        </section>

        <p class="px-3 py-2 text-[10px] leading-snug text-gray-400">
          {{ explanation.defaultsNote }}
        </p>
      </div>
    </aside>
  </div>
</template>
