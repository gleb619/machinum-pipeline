<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import DrawerSizeToggle from '../components/DrawerSizeToggle.vue'
import type { GraphToolArg } from '../graph/api'
import type { ToolRunResult } from '../lib/api'
import { useDrawerSize } from '../lib/drawer-size'
import ToolRunView from '../views/ToolRunView.vue'
// biome-ignore lint/style/useImportType: used as a component in the template
import JsonInputEditor from './JsonInputEditor.vue'

const DEFAULT_INPUT = '{\n  "item": null,\n  "meta": {},\n  "variables": {}\n}'

type Phase = 'form' | 'waiting' | 'result'

const props = defineProps<{
  node: {
    readonly name: string
    readonly version?: string
    readonly args?: readonly GraphToolArg[]
  } | null
  pipelineName?: string
  /** Pipeline or container the node belongs to, shown in the drawer's brief block. */
  container?: string | null
  open: boolean
  /** Phase-2 payload: the standalone tool-run result the graph already invoked. */
  result?: ToolRunResult | null
  /** Phase-2 failure text, shown in place of the result. */
  error?: string | null
  /** Id of the run the summary describes; falls back to `result.id`. */
  toolRunId?: string | null
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  run: [payload: { args?: Record<string, string>; json?: string }]
  details: []
  toast: [message: string]
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('graph-run')

const args = computed(() => props.node?.args ?? [])
const values = ref<Record<string, string>>({})
/** Rotation counter so every Generate click yields a different batch of test values. */
const genCount = ref(0)
const GEN_WORDS = [
  'lorem',
  'ipsum',
  'dolor',
  'sit',
  'amet',
  'consectetur',
  'adipiscing',
  'elit',
  'eiusmod',
  'tempor',
  'incididunt',
  'labore',
  'magna',
  'aliqua',
  'veniam',
  'nostrud',
] as const
const json = ref(DEFAULT_INPUT)
const editor = ref<InstanceType<typeof JsonInputEditor> | null>(null)
/**
 * `form` collects the input, `waiting` holds the drawer open while the graph invokes the tool,
 * `result` shows the summary plus the inline `ToolRunView`.
 *
 * Derived, not watched (T469): `runStarted` is the only phase state the handlers touch and the
 * outcome comes straight off the props, so switching nodes is a remount (`:key` on the parent)
 * rather than a reset callback.
 */
const runStarted = ref(false)
/** Exchange the submitted form expands to, so phase 2 can show what the tool consumed. */
const submittedInput = ref<unknown>(undefined)
/**
 * Identity of the result/error the user already saw or dismissed. A phase-2 block only appears
 * when the parent hands back something *new*, so `Again` + `Run` never greets the user with the
 * previous run's summary while the fresh one is still pending.
 */
const seenResultId = ref<string | null>(null)
const seenError = ref<string | null>(null)

/** True when the supplied result was produced by the selected node's own tool. */
const resultMatchesNode = computed(() => {
  const result = props.result
  if (!result) return false
  return !props.node || result.toolName === props.node.name
})
/** The parent's outcome, gated on this drawer having asked for it (and not dismissed it). */
const incomingResult = computed<ToolRunResult | null>(() => {
  const result = props.result
  if (!result || result.id === seenResultId.value) return null
  return runStarted.value || resultMatchesNode.value ? result : null
})
/** A failure only belongs to the run this drawer started; a stale one must not greet a fresh form. */
const shownError = computed<string | null>(() => {
  const error = props.error
  if (!error || error === seenError.value) return null
  return runStarted.value || incomingResult.value !== null ? error : null
})
/** An error replaces the summary rather than stacking below it. */
const shownResult = computed(() => (shownError.value === null ? incomingResult.value : null))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const phase = computed<Phase>(() => {
  if (shownResult.value !== null || shownError.value !== null) return 'result'
  return runStarted.value ? 'waiting' : 'form'
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const argCountLabel = computed(() => {
  const count = args.value.length
  return count === 1 ? '1 arg' : `${count} args`
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const title = computed(() => {
  const name = props.node?.name ?? 'Pipeline'
  const version = props.node?.version ? ` v${props.node.version}` : ''
  return `Run ${name}${version}`
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const runId = computed(() => shownResult.value?.id ?? props.toolRunId ?? null)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function formatBytes(value: number | undefined): string {
  if (value === undefined) return '\u2014'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} kB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function reset(): void {
  genCount.value = 0
  const next: Record<string, string> = {}
  for (const arg of args.value) next[arg.name] = arg.default ?? ''
  values.value = next
  json.value = DEFAULT_INPUT
  submittedInput.value = undefined
}

/** Mark whatever the parent currently holds as stale so it cannot resurface on the next phase. */
function dismissPrevious(): void {
  seenResultId.value = props.result?.id ?? null
  seenError.value = props.error ?? null
}

/** Closing drops the pending state; the outcome itself stays dismissed once seen. */
function close(): void {
  runStarted.value = false
  emit('update:open', false)
}

function genWord(offset: number): string {
  const index = (genCount.value + offset) % GEN_WORDS.length
  return GEN_WORDS[index] ?? 'lorem'
}

function slug(name: string, counter: number): string {
  const cleaned = name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${cleaned || 'gen'}-${genWord(0)}-${counter}`
}

function loremSentence(counter: number): string {
  return `Lorem ipsum ${genWord(1)} ${genWord(3)} ${genWord(5)}, ${genWord(7)} ${genWord(9)} (${counter}).`
}

/** Plausible throwaway value for one tool argument, derived from its declared type/target. */
function argValue(arg: GraphToolArg, counter: number, index: number): string {
  const type = (arg.type ?? '').toLowerCase()
  const name = arg.name.toLowerCase()
  const idLike =
    /(^|[^a-z])(id|name|slug|key|title)([^a-z]|$)/.test(name) ||
    /(id|name|slug|key|title)$/.test(name)
  if (type.includes('bool')) return counter % 2 === 1 ? 'true' : 'false'
  if (/^(u?int|number|float|double|decimal)/.test(type)) return String(counter + index * 100)
  if (type === 'json' || type === 'object' || type === 'record') {
    return JSON.stringify({ sample: genWord(2), counter })
  }
  if (type === 'array' || type.endsWith('[]')) return JSON.stringify([genWord(4), genWord(6)])
  if (type === 'url' || type === 'uri' || /(url|uri|endpoint)/.test(name)) {
    return `https://example.com/${slug(arg.name, counter)}`
  }
  if (idLike) return slug(arg.name, counter)
  return loremSentence(counter)
}

/** Full exchange template for the no-args JSON editor, distinct on every click. */
function sampleExchange(counter: number): string {
  return JSON.stringify(
    {
      item: `${loremSentence(counter)} Chapter ${counter} is about ${genWord(1)} and ${genWord(8)}.`,
      meta: { chapterId: `gen-${counter}`, title: `Generated chapter ${counter}` },
      variables: [
        { name: 'language', value: 'en' },
        { name: 'audience', value: genWord(10) },
      ],
    },
    null,
    2,
  )
}

/** Fill the dialog with lorem-ipsum test values (args form) or a sample exchange (JSON). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function generate(): void {
  genCount.value += 1
  const counter = genCount.value
  if (args.value.length > 0) {
    const next: Record<string, string> = { ...values.value }
    args.value.forEach((arg, index) => {
      next[arg.name] = argValue(arg, counter, index)
    })
    values.value = next
    return
  }
  json.value = sampleExchange(counter)
  editor.value?.validate()
}

/** Display-only expansion of the args form into the exchange envelope the tool will consume. */
function exchangeFromArgs(input: Record<string, string>): Record<string, unknown> {
  const envelope: {
    item?: unknown
    meta: Record<string, unknown>
    variables: Array<{ name: string; value: string }>
  } = { meta: {}, variables: [] }
  for (const arg of args.value) {
    const value = input[arg.name] ?? ''
    if (arg.target === 'item') envelope.item = value
    else if (arg.target === 'meta') envelope.meta[arg.name] = value
    else envelope.variables.push({ name: arg.name, value })
  }
  return envelope
}

/**
 * Phase 1 → phase 2 in place: the drawer stays open while the graph invokes the tool (or the
 * pipeline) and renders the outcome it hands back through `result` / `error`.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function submit(): void {
  if (args.value.length > 0) {
    dismissPrevious()
    submittedInput.value = exchangeFromArgs(values.value)
    runStarted.value = true
    emit('run', { args: { ...values.value } })
    return
  }
  if (!editor.value?.validate()) return
  dismissPrevious()
  submittedInput.value = parseJson(json.value)
  runStarted.value = true
  emit('run', { json: json.value })
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/** Phase 2 → phase 1, keeping the last values so a retry is one edit away. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function again(): void {
  dismissPrevious()
  submittedInput.value = undefined
  runStarted.value = false
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
  }
}

/**
 * The form seeds itself during setup. Selecting another node remounts the drawer through the
 * parent's `:key`, which is the reset (T469) — no watcher mirrors `node`/`open`/`result` here.
 */
reset()

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div v-if="open" class="fixed inset-0 z-40 flex justify-end">
    <div
      data-testid="graph-run-dialog-backdrop"
      class="absolute inset-0 bg-gray-900/30"
      aria-hidden="true"
      @click="close"
    />

    <section
      data-testid="graph-run-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      :data-phase="phase"
      class="relative z-10 flex h-full flex-col border-l border-gray-300 bg-white text-[11px] text-gray-700 shadow-2xl"
      :class="widthClass"
    >
      <header class="flex items-start justify-between gap-2 border-b border-gray-200 px-3 py-2">
        <div class="min-w-0">
          <h2 class="truncate text-xs font-semibold text-gray-900">{{ title }}</h2>
          <p v-if="pipelineName" class="mt-0.5 truncate font-mono text-[10px] text-gray-500">
            {{ pipelineName }}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <DrawerSizeToggle :size="size" @update:size="setSize" />
          <button
            type="button"
            data-testid="graph-run-dialog-close"
            class="rounded px-1 leading-none text-gray-400 hover:bg-gray-100 hover:text-gray-700"
            aria-label="Close run dialog"
            title="Close (Esc)"
            @click="close"
          >
            &times;
          </button>
        </div>
      </header>

      <dl
        v-if="phase === 'form'"
        data-testid="graph-run-dialog-brief"
        class="flex flex-wrap gap-x-3 gap-y-1 border-b border-gray-100 px-3 py-2 text-[10px] text-gray-500"
      >
        <div class="flex min-w-0 items-baseline gap-1">
          <dt class="text-gray-400">node</dt>
          <dd data-testid="graph-run-dialog-brief-node" class="truncate font-medium text-gray-700">
            {{ node?.name ?? '\u2014' }}
          </dd>
        </div>
        <div v-if="node?.version" class="flex items-baseline gap-1">
          <dt class="text-gray-400">version</dt>
          <dd data-testid="graph-run-dialog-brief-version" class="font-mono text-gray-700">
            {{ node.version }}
          </dd>
        </div>
        <div v-if="container" class="flex min-w-0 items-baseline gap-1">
          <dt class="text-gray-400">pipeline</dt>
          <dd
            data-testid="graph-run-dialog-brief-container"
            class="truncate font-mono text-gray-700"
          >
            {{ container }}
          </dd>
        </div>
        <div class="flex items-baseline gap-1">
          <dt class="text-gray-400">args</dt>
          <dd data-testid="graph-run-dialog-brief-args" class="tabular-nums text-gray-700">
            {{ argCountLabel }}
          </dd>
        </div>
      </dl>

      <div v-if="phase === 'form'" class="min-h-0 flex-1 overflow-auto px-3 py-2">
        <div v-if="args.length > 0" class="flex flex-col gap-1.5">
          <label v-for="arg in args" :key="arg.name" class="flex flex-col gap-0.5">
            <span class="flex items-baseline gap-1">
              <span class="font-medium text-gray-800">{{ arg.name }}</span>
              <span v-if="arg.required" class="text-red-600" title="Required">*</span>
              <span class="ml-auto font-mono text-[10px] text-gray-400">
                {{ arg.type ? `${arg.target}/${arg.type}` : arg.target }}
              </span>
            </span>
            <input
              v-model="values[arg.name]"
              :data-testid="`graph-run-arg-${arg.name}`"
              :required="arg.required"
              :title="arg.description"
              :placeholder="arg.default ?? ''"
              class="rounded border border-gray-300 px-1.5 py-1 font-mono text-[11px] text-gray-800"
            />
          </label>
        </div>

        <div v-else class="flex flex-col gap-1">
          <span class="text-[10px] uppercase tracking-wide text-gray-400">Input exchange</span>
          <JsonInputEditor ref="editor" v-model="json" />
        </div>
      </div>

      <div
        v-else
        class="flex min-h-0 flex-1 flex-col gap-2 px-3 py-2"
        :class="shownResult ? 'overflow-hidden' : 'overflow-auto'"
      >
        <div
          v-if="!shownResult && !shownError"
          data-testid="graph-run-dialog-pending"
          class="flex shrink-0 items-center gap-2 text-[11px] text-gray-500"
        >
          <span
            class="h-3 w-3 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600"
            aria-hidden="true"
          />
          Starting…
        </div>

        <template v-else>
          <p
            v-if="shownError"
            data-testid="graph-run-dialog-error"
            class="shrink-0 rounded border border-red-200 bg-red-50 p-2 text-[11px] whitespace-pre-wrap break-words text-red-700"
          >
            {{ shownError }}
          </p>

          <template v-if="shownResult">
            <dl
              data-testid="graph-run-dialog-summary"
              class="grid shrink-0 grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 rounded border border-gray-200 bg-gray-50 px-2 py-1.5 font-mono text-[10px]"
            >
              <dt class="text-gray-400">tool</dt>
              <dd data-testid="graph-run-summary-tool" class="truncate text-gray-800">
                {{ shownResult.toolName }}
              </dd>
              <template v-if="shownResult.toolVersion">
                <dt class="text-gray-400">version</dt>
                <dd data-testid="graph-run-summary-version" class="text-gray-800">
                  {{ shownResult.toolVersion }}
                </dd>
              </template>
              <dt class="text-gray-400">pipeline</dt>
              <dd
                data-testid="graph-run-summary-pipeline"
                class="truncate text-gray-800"
                :title="shownResult.pipelineId"
              >
                {{ shownResult.pipelineId }}
              </dd>
              <dt class="text-gray-400">duration</dt>
              <dd data-testid="graph-run-summary-duration" class="tabular-nums text-gray-800">
                {{ shownResult.durationMs }}ms
              </dd>
              <dt class="text-gray-400">input</dt>
              <dd data-testid="graph-run-summary-input-bytes" class="tabular-nums text-gray-800">
                {{ formatBytes(shownResult.inputBytes) }}
              </dd>
              <dt class="text-gray-400">output</dt>
              <dd data-testid="graph-run-summary-output-bytes" class="tabular-nums text-gray-800">
                {{ formatBytes(shownResult.outputBytes) }}
              </dd>
              <dt class="text-gray-400">logs</dt>
              <dd data-testid="graph-run-summary-logs" class="tabular-nums text-gray-800">
                {{ shownResult.logCount ?? shownResult.logs.length }}
              </dd>
              <template v-if="runId">
                <dt class="text-gray-400">run</dt>
                <dd data-testid="graph-run-summary-run" class="truncate text-gray-500" :title="runId">
                  {{ runId }}
                </dd>
              </template>
            </dl>

            <div class="mt-2 min-h-0 flex-1">
              <ToolRunView
                compact
                class="h-full"
                :result="shownResult"
                :input="submittedInput"
                @toast="emit('toast', $event)"
                @again="again"
              />
            </div>
          </template>
        </template>
      </div>

      <footer class="flex items-center justify-end gap-1.5 border-t border-gray-200 px-3 py-2">
        <template v-if="phase === 'form'">
          <button
            type="button"
            data-testid="graph-run-generate"
            class="mr-auto rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
            title="Fill with lorem-ipsum test values"
            @click="generate"
          >
            Generate
          </button>
          <button
            type="button"
            data-testid="graph-run-dialog-cancel"
            class="rounded border border-gray-300 bg-gray-50 px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100"
            @click="close"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="graph-run-dialog-submit"
            class="rounded border border-green-300 bg-green-50 px-2 py-1 text-[11px] font-medium text-green-700 hover:bg-green-100"
            @click="submit"
          >
            Run
          </button>
        </template>

        <template v-else>
          <button
            type="button"
            data-testid="graph-run-dialog-again"
            class="mr-auto rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
            title="Back to the input form"
            @click="again"
          >
            ← Again
          </button>
          <button
            v-if="shownResult"
            type="button"
            data-testid="graph-run-dialog-details"
            class="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
            title="Open the tool run tab"
            @click="emit('details')"
          >
            Details
          </button>
          <button
            type="button"
            data-testid="graph-run-dialog-done"
            class="rounded border border-gray-300 bg-gray-50 px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100"
            @click="close"
          >
            Close
          </button>
        </template>
      </footer>
    </section>
  </div>
</template>
