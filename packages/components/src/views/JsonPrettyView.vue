<script setup lang="ts">
import { computed, ref } from 'vue'

/**
 * Read-only, semantic JSON view: objects become a `<dl>` (key/value rows) and arrays an `<ol>`,
 * so the reader gets real document structure instead of a `<pre>` blob. Scalars are coloured by
 * JSON type, long strings truncate until expanded, and every branch collapses (`expandDepth`
 * levels start open).
 *
 * This is the "Pretty" mode shared by the tool drawer and the run-detail step inspector; the
 * `<pre>`-shaped "Raw" mode and the compact `JsonTreeView` "Tree" mode stay separate.
 */
defineOptions({ name: 'JsonPrettyView' })

const props = withDefaults(
  defineProps<{
    value?: unknown
    /** Key rendered before the value; omitted for the root and array items. */
    keyName?: string
    /** Nesting level, `0` for the root. */
    depth?: number
    /** Objects/arrays shallower than this depth start expanded. */
    expandDepth?: number
    /** Characters of a string leaf shown before it is truncated. */
    maxString?: number
  }>(),
  { value: undefined, keyName: undefined, depth: 0, expandDepth: 2, maxString: 160 },
)

type JsonKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null' | 'undefined'

const kind = computed<JsonKind>(() => {
  const value = props.value
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (Array.isArray(value)) return 'array'
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'number':
    case 'bigint':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'object':
      return 'object'
    default:
      return 'undefined'
  }
})

const _isBranch = computed(() => kind.value === 'object' || kind.value === 'array')
const open = ref(props.depth < props.expandDepth)
const expanded = ref(false)

const entries = computed<Array<{ key: string; value: unknown }>>(() => {
  const value = props.value
  if (Array.isArray(value)) {
    return value.map((entry, index) => ({ key: String(index), value: entry }))
  }
  if (kind.value === 'object' && typeof value === 'object' && value !== null) {
    return Object.entries(value).map(([key, entry]) => ({ key, value: entry }))
  }
  return []
})

const _summary = computed(() => {
  const count = entries.value.length
  if (kind.value === 'array') return count === 0 ? '[]' : `[${count}]`
  return count === 0 ? '{}' : `{${count}}`
})

const rawText = computed(() => {
  const value = props.value
  if (kind.value === 'string') return JSON.stringify(String(value))
  if (kind.value === 'number') return typeof value === 'bigint' ? `${value}n` : String(value)
  if (kind.value === 'boolean') return String(value)
  return kind.value
})

const isLong = computed(
  () => kind.value === 'string' && String(props.value).length > props.maxString,
)

const _leafText = computed(() => {
  if (!isLong.value || expanded.value) return rawText.value
  return `${JSON.stringify(String(props.value).slice(0, props.maxString))}\u2026`
})

const _leafClass = computed(() => {
  switch (kind.value) {
    case 'string':
      return 'text-emerald-700'
    case 'number':
      return 'text-amber-700'
    case 'boolean':
      return 'text-purple-700'
    default:
      return 'text-gray-400'
  }
})

const _toggleLabel = computed(() => (open.value ? 'Collapse' : 'Expand'))
</script>

<template>
  <div
    class="min-w-0 font-mono text-[10px] leading-relaxed text-gray-700"
    :data-testid="depth === 0 ? 'json-pretty' : 'json-pretty-node'"
  >
    <template v-if="isBranch">
      <div class="flex items-baseline gap-1">
        <button
          type="button"
          data-testid="json-pretty-toggle"
          class="shrink-0 rounded text-gray-400 hover:text-gray-700"
          :aria-label="toggleLabel"
          :aria-expanded="open"
          @click="open = !open"
        >
          <svg viewBox="0 0 10 10" class="h-2.5 w-2.5 fill-current" aria-hidden="true">
            <path v-if="open" d="M1 2.5h8L5 8z" />
            <path v-else d="M2.5 1v8L8 5z" />
          </svg>
        </button>
        <span v-if="keyName !== undefined" data-testid="json-pretty-key" class="text-sky-700">
          {{ keyName }}:
        </span>
        <span data-testid="json-pretty-summary" class="text-gray-400">{{ summary }}</span>
        <span v-if="!open" class="text-gray-300" aria-hidden="true">…</span>
      </div>

      <template v-if="open">
        <ol
          v-if="kind === 'array'"
          data-testid="json-pretty-array"
          class="ml-3 list-decimal border-l border-gray-200 pl-4 marker:text-gray-400"
        >
          <li v-for="entry in entries" :key="entry.key" class="pl-1">
            <JsonPrettyView
              :value="entry.value"
              :depth="depth + 1"
              :expand-depth="expandDepth"
              :max-string="maxString"
            />
          </li>
        </ol>
        <dl v-else data-testid="json-pretty-object" class="ml-3 border-l border-gray-200 pl-2">
          <div v-for="entry in entries" :key="entry.key" class="flex items-baseline gap-1">
            <dt data-testid="json-pretty-key" class="shrink-0 text-sky-700">
              {{ entry.key }}:
            </dt>
            <dd class="min-w-0">
              <JsonPrettyView
                :value="entry.value"
                :depth="depth + 1"
                :expand-depth="expandDepth"
                :max-string="maxString"
              />
            </dd>
          </div>
        </dl>
        <p
          v-if="entries.length === 0"
          data-testid="json-pretty-empty"
          class="ml-3 pl-2 text-gray-400"
        >
          empty
        </p>
      </template>
    </template>

    <span v-else class="flex items-baseline gap-1">
      <span v-if="keyName !== undefined" data-testid="json-pretty-key" class="text-sky-700">
        {{ keyName }}:
      </span>
      <button
        v-if="isLong"
        type="button"
        data-testid="json-pretty-expand"
        class="min-w-0 break-all text-left"
        :title="expanded ? 'Show less' : 'Show full value'"
        @click="expanded = !expanded"
      >
        <span data-testid="json-pretty-value" :data-kind="kind" :class="leafClass">
          {{ leafText }}
        </span>
      </button>
      <span
        v-else
        data-testid="json-pretty-value"
        :data-kind="kind"
        class="min-w-0 break-all"
        :class="leafClass"
      >
        {{ leafText }}
      </span>
    </span>
  </div>
</template>
