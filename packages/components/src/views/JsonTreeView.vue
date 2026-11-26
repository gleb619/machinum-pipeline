<script setup lang="ts">
import { computed, ref } from 'vue'

/**
 * Read-only recursive JSON viewer.
 *
 * Objects and arrays render as collapsible rows (`expandDepth` levels start open); scalars render
 * as a coloured leaf, and long strings are cut at `maxString` until the user expands them. The
 * component references itself by filename, so nesting needs no extra registration.
 */
defineOptions({ name: 'JsonTreeView' })

const props = withDefaults(
  defineProps<{
    value?: unknown
    /** Key rendered before the value; omitted for a root node. */
    keyName?: string
    /** Nesting level, `0` for the root. */
    depth?: number
    /** Objects/arrays shallower than this depth start expanded. */
    expandDepth?: number
    /** Characters of a string leaf shown before it is truncated. */
    maxString?: number
  }>(),
  { value: undefined, keyName: undefined, depth: 0, expandDepth: 2, maxString: 120 },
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

// biome-ignore lint/correctness/noUnusedVariables: used in template
const isBranch = computed(() => kind.value === 'object' || kind.value === 'array')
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

// biome-ignore lint/correctness/noUnusedVariables: used in template
const summary = computed(() => {
  const count = entries.value.length
  if (count === 0) return kind.value === 'array' ? '[]' : '{}'
  return kind.value === 'array' ? `[${count}]` : `{${count}}`
})

/** Leaf text, JSON-quoted for strings so escapes stay visible. */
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

// biome-ignore lint/correctness/noUnusedVariables: used in template
const leafText = computed(() => {
  if (!isLong.value || expanded.value) return rawText.value
  return `${JSON.stringify(String(props.value).slice(0, props.maxString))}\u2026`
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const leafClass = computed(() => {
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

// biome-ignore lint/correctness/noUnusedVariables: used in template
const toggleLabel = computed(() => (open.value ? 'Collapse' : 'Expand'))
</script>

<template>
  <div
    class="font-mono text-[10px] leading-relaxed text-gray-700"
    :data-testid="depth === 0 ? 'json-tree' : undefined"
  >
    <div class="flex items-start gap-1" data-testid="json-tree-row">
      <button
        v-if="isBranch"
        type="button"
        data-testid="json-tree-toggle"
        class="mt-[3px] shrink-0 rounded text-gray-400 hover:text-gray-700"
        :aria-label="toggleLabel"
        :aria-expanded="open"
        @click="open = !open"
      >
        <svg viewBox="0 0 10 10" class="h-2.5 w-2.5 fill-current" aria-hidden="true">
          <path v-if="open" d="M1 2.5h8L5 8z" />
          <path v-else d="M2.5 1v8L8 5z" />
        </svg>
      </button>
      <span v-else class="w-2.5 shrink-0" aria-hidden="true" />

      <span v-if="keyName !== undefined" data-testid="json-tree-key" class="shrink-0 text-sky-700">
        {{ keyName }}:
      </span>

      <span v-if="isBranch" data-testid="json-tree-summary" class="text-gray-400">
        {{ summary }}
      </span>
      <button
        v-else-if="isLong"
        type="button"
        data-testid="json-tree-expand"
        class="min-w-0 break-all text-left"
        :title="expanded ? 'Show less' : 'Show full value'"
        @click="expanded = !expanded"
      >
        <span data-testid="json-tree-leaf" :class="leafClass">{{ leafText }}</span>
      </button>
      <span v-else data-testid="json-tree-leaf" class="min-w-0 break-all" :class="leafClass">
        {{ leafText }}
      </span>
    </div>

    <div v-if="isBranch && open" class="ml-[5px] border-l border-gray-200 pl-2">
      <JsonTreeView
        v-for="entry in entries"
        :key="entry.key"
        :value="entry.value"
        :key-name="entry.key"
        :depth="depth + 1"
        :expand-depth="expandDepth"
        :max-string="maxString"
      />
      <p v-if="entries.length === 0" data-testid="json-tree-empty" class="text-gray-400">empty</p>
    </div>
  </div>
</template>
