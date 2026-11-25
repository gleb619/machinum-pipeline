<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { GraphToolArg } from '../graph/api'
// biome-ignore lint/style/useImportType: used as a component in the template
import JsonInputEditor from './JsonInputEditor.vue'

const DEFAULT_INPUT = '{\n  "item": null,\n  "meta": {},\n  "variables": {}\n}'

const props = defineProps<{
  node: {
    readonly name: string
    readonly version?: string
    readonly args?: readonly GraphToolArg[]
  } | null
  pipelineName?: string
  open: boolean
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  run: [payload: { args?: Record<string, string>; json?: string }]
}>()

const args = computed(() => props.node?.args ?? [])
const values = ref<Record<string, string>>({})
const json = ref(DEFAULT_INPUT)
const editor = ref<InstanceType<typeof JsonInputEditor> | null>(null)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const title = computed(() => {
  const name = props.node?.name ?? 'Pipeline'
  const version = props.node?.version ? ` v${props.node.version}` : ''
  return `Run ${name}${version}`
})

function reset(): void {
  const next: Record<string, string> = {}
  for (const arg of args.value) next[arg.name] = arg.default ?? ''
  values.value = next
  json.value = DEFAULT_INPUT
}

function close(): void {
  emit('update:open', false)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function submit(): void {
  if (args.value.length > 0) {
    emit('run', { args: { ...values.value } })
    close()
    return
  }
  if (!editor.value?.validate()) return
  emit('run', { json: json.value })
  close()
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
  }
}

watch(
  () => [props.open, props.node] as const,
  ([open]) => {
    if (open) reset()
  },
  { immediate: true },
)

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div v-if="open" class="fixed inset-0 z-40 flex items-center justify-center">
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
      class="relative z-10 flex max-h-[85vh] w-[420px] max-w-[92vw] flex-col overflow-auto rounded-md border border-gray-300 bg-white p-3 text-[11px] text-gray-700 shadow-xl"
    >
      <header class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <h2 class="truncate text-xs font-semibold text-gray-900">{{ title }}</h2>
          <p v-if="pipelineName" class="mt-0.5 truncate font-mono text-[10px] text-gray-500">
            {{ pipelineName }}
          </p>
        </div>
        <button
          type="button"
          data-testid="graph-run-dialog-close"
          class="shrink-0 rounded px-1 leading-none text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          aria-label="Close run dialog"
          title="Close (Esc)"
          @click="close"
        >
          &times;
        </button>
      </header>

      <div v-if="args.length > 0" class="mt-2 flex flex-col gap-1.5">
        <label
          v-for="arg in args"
          :key="arg.name"
          class="flex flex-col gap-0.5"
        >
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

      <div v-else class="mt-2 flex flex-col gap-1">
        <span class="text-[10px] uppercase tracking-wide text-gray-400">Input exchange</span>
        <JsonInputEditor ref="editor" v-model="json" />
      </div>

      <footer class="mt-3 flex justify-end gap-1.5">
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
      </footer>
    </section>
  </div>
</template>
