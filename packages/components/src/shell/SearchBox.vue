<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { TEXT } from '../lib/contract'
import {
  type SearchResult,
  type SearchSnippet,
  fetchSearch,
  rebuildSearchIndex,
} from '../lib/search-api'

/**
 * Navbar search (T423, layout.md §10.3).
 *
 * Debounced query over `GET /api/search`, ranked dropdown with full keyboard navigation
 * (↑/↓, Enter, Esc, `/` focuses). A missing index shows the "not built" hint with an optional
 * Rebuild button (disabled while offline and never rendered when the host opts out).
 */
const props = withDefaults(
  defineProps<{
    /** Offline (T401): rebuild is disabled; queries still try and fail gracefully. */
    offline?: boolean
    /** Render the Rebuild CTA when the index is missing. Default false (host opt-in). */
    canRebuild?: boolean
    /** Input debounce in milliseconds. */
    debounceMs?: number
  }>(),
  { offline: false, canRebuild: false, debounceMs: 150 },
)

const emit = defineEmits<{
  select: [result: SearchResult]
  rebuilt: [runId: string]
}>()

const RESULT_LIMIT = 8

const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const query = ref('')
const open = ref(false)
const results = ref<SearchResult[]>([])
const selected = ref(0)
const status = ref<'idle' | 'loading' | 'ok' | 'not-built' | 'error'>('idle')
const message = ref('')
const rebuilding = ref(false)

let debounceTimer: ReturnType<typeof setTimeout> | undefined
let lastRequest = 0

async function runSearch(term: string): Promise<void> {
  const requestId = ++lastRequest
  if (results.value.length === 0) status.value = 'loading'
  const outcome = await fetchSearch(
    term,
    term.trim() === '' ? { recent: true, limit: RESULT_LIMIT } : { limit: RESULT_LIMIT },
  )
  if (requestId !== lastRequest) return
  if (outcome.status === 'ok') {
    results.value = outcome.response.results
    selected.value = 0
    status.value = 'ok'
    return
  }
  results.value = []
  if (outcome.status === 'not-built') {
    status.value = 'not-built'
    return
  }
  status.value = 'error'
  message.value = outcome.message
}

function onInput(): void {
  open.value = true
  if (debounceTimer !== undefined) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    void runSearch(query.value)
  }, props.debounceMs)
}

function onFocus(): void {
  open.value = true
  if (status.value === 'idle') void runSearch(query.value)
}

function move(delta: number): void {
  if (results.value.length === 0) return
  const next = selected.value + delta
  selected.value = Math.min(results.value.length - 1, Math.max(0, next))
}

function choose(index = selected.value): void {
  const result = results.value[index]
  if (result === undefined) return
  emit('select', result)
  open.value = false
  input.value?.blur()
}

function onKeydown(event: KeyboardEvent): void {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      move(1)
      break
    case 'ArrowUp':
      event.preventDefault()
      move(-1)
      break
    case 'Enter':
      event.preventDefault()
      choose()
      break
    case 'Escape':
      open.value = false
      input.value?.blur()
      break
    default:
      break
  }
}

async function rebuild(): Promise<void> {
  if (props.offline || rebuilding.value) return
  rebuilding.value = true
  try {
    const { runId } = await rebuildSearchIndex()
    emit('rebuilt', runId)
  } catch (failure) {
    status.value = 'error'
    message.value = failure instanceof Error ? failure.message : String(failure)
  } finally {
    rebuilding.value = false
  }
}

/** Split a snippet into plain and highlighted runs; invalid ranges are ignored. */
function snippetSegments(snippet: SearchSnippet): Array<{ text: string; mark: boolean }> {
  const highlights = [...snippet.highlights]
    .filter(
      (entry) => entry.start >= 0 && entry.end <= snippet.text.length && entry.start < entry.end,
    )
    .sort((a, b) => a.start - b.start)
  const segments: Array<{ text: string; mark: boolean }> = []
  let cursor = 0
  for (const highlight of highlights) {
    if (highlight.start < cursor) continue
    if (highlight.start > cursor) {
      segments.push({ text: snippet.text.slice(cursor, highlight.start), mark: false })
    }
    segments.push({ text: snippet.text.slice(highlight.start, highlight.end), mark: true })
    cursor = highlight.end
  }
  if (cursor < snippet.text.length) {
    segments.push({ text: snippet.text.slice(cursor), mark: false })
  }
  return segments
}

function onGlobalKey(event: KeyboardEvent): void {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
  const target = event.target as HTMLElement | null
  const tag = target?.tagName.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
    return
  }
  event.preventDefault()
  input.value?.focus()
  open.value = true
  if (status.value === 'idle') void runSearch(query.value)
}

function onPointerDown(event: PointerEvent): void {
  if (root.value === null) return
  const target = event.target
  if (target instanceof Node && !root.value.contains(target)) open.value = false
}

onMounted(() => {
  document.addEventListener('keydown', onGlobalKey)
  document.addEventListener('pointerdown', onPointerDown)
})

onBeforeUnmount(() => {
  if (debounceTimer !== undefined) clearTimeout(debounceTimer)
  document.removeEventListener('keydown', onGlobalKey)
  document.removeEventListener('pointerdown', onPointerDown)
})
</script>

<template>
  <div ref="root" class="relative w-56 shrink-0">
    <input
      ref="input"
      v-model="query"
      data-testid="search-input"
      type="search"
      role="combobox"
      aria-label="Search"
      :aria-expanded="open"
      aria-controls="search-results"
      :aria-activedescendant="open && results[selected] ? `search-result-${selected}` : undefined"
      :placeholder="TEXT.searchPlaceholder"
      class="w-full rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-800 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
      @focus="onFocus"
      @input="onInput"
      @keydown="onKeydown"
    />

    <div
      v-if="open"
      id="search-results"
      data-testid="search-results"
      class="absolute right-0 z-30 mt-1 max-h-80 w-80 overflow-auto rounded-md border border-gray-300 bg-white py-1 shadow-lg"
    >
      <p v-if="status === 'loading'" class="px-2 py-1 text-xs text-gray-500">
        {{ TEXT.searchLoading }}
      </p>

      <div
        v-else-if="status === 'not-built'"
        data-testid="search-not-built"
        class="flex items-center gap-2 px-2 py-1 text-xs text-gray-600"
      >
        <span class="min-w-0 flex-1">{{ TEXT.searchNotBuilt }}</span>
        <button
          v-if="props.canRebuild"
          type="button"
          data-testid="search-rebuild"
          :disabled="props.offline || rebuilding"
          class="rounded border border-gray-300 bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 disabled:cursor-not-allowed disabled:opacity-40"
          @click="rebuild"
        >
          {{ rebuilding ? TEXT.searchRebuilding : TEXT.searchRebuild }}
        </button>
      </div>

      <p
        v-else-if="status === 'error'"
        data-testid="search-error"
        class="px-2 py-1 text-xs text-red-600"
      >
        {{ TEXT.searchUnavailable }} {{ message }}
      </p>

      <p
        v-else-if="status === 'ok' && results.length === 0"
        data-testid="search-empty"
        class="px-2 py-1 text-xs text-gray-500"
      >
        {{ TEXT.searchNoResults }}
      </p>

      <ul v-else-if="status === 'ok'" role="listbox" class="m-0 list-none p-0">
        <li
          v-for="(result, index) in results"
          :id="`search-result-${index}`"
          :key="result.id"
          data-testid="search-result"
          role="option"
          :aria-selected="index === selected"
          :class="[
            'cursor-pointer px-2 py-1',
            index === selected ? 'bg-blue-50' : 'hover:bg-gray-50',
          ]"
          @mousedown.prevent="choose(index)"
          @mouseenter="selected = index"
        >
          <div class="flex items-baseline gap-2">
            <span data-testid="search-result-title" class="min-w-0 flex-1 truncate text-xs font-medium text-gray-900">
              {{ result.title || result.id }}
            </span>
            <span
              data-testid="search-result-source"
              class="shrink-0 rounded bg-gray-100 px-1 text-[10px] uppercase tracking-wide text-gray-500"
            >
              {{ result.source.kind }}
            </span>
          </div>
          <p data-testid="search-result-snippet" class="mt-0.5 truncate text-[11px] text-gray-500">
            <template v-for="(segment, part) in snippetSegments(result.snippet)" :key="part">
              <mark v-if="segment.mark" class="bg-yellow-100 text-gray-900">{{ segment.text }}</mark>
              <span v-else>{{ segment.text }}</span>
            </template>
          </p>
        </li>
      </ul>
    </div>
  </div>
</template>
