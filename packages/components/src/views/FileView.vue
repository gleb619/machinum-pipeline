<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
import { fsFile } from '../lib/api'
import {
  type JsonParseResult,
  type JsonTableData,
  chapterCounterparts,
  chapterSideLabel,
  fileViewKind,
  isChapterMarkdown,
  jsonTableData,
  parseJsonText,
  parseJsonlText,
  resolveChapterCounterpart,
} from '../lib/file-view'
import { documentTheme, editorTheme, observeDocumentTheme } from '../panes/editor-theme'
import ChapterComparePane from './ChapterComparePane.vue'
import JsonDataTable from './JsonDataTable.vue'
import JsonPrettyView from './JsonPrettyView.vue'
import JsonTreeView from './JsonTreeView.vue'
import MarkdownDocument from './MarkdownDocument.vue'

type FileViewMode = 'rendered' | 'source' | 'table' | 'tree' | 'pretty' | 'raw' | 'text'

interface ChapterSide {
  path: string
  label: string
  text: string
}

const props = defineProps<{ path: string }>()

const emit = defineEmits<{
  scroll: []
  'open-compare': [payload: { path: string; label: string }]
}>()

const FileCodeViewer = defineAsyncComponent(() => import('../panes/FileCodeViewer.vue'))

const MODE_LABELS: Readonly<Record<FileViewMode, string>> = {
  rendered: 'Rendered',
  source: 'Source',
  table: 'Table',
  tree: 'Tree',
  pretty: 'Pretty',
  raw: 'Raw',
  text: 'Text',
}

const EXTENSION_LANGUAGES: Readonly<Record<string, string>> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  json: 'json',
  jsonl: 'json',
  md: 'markdown',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
  html: 'html',
  css: 'css',
  py: 'python',
  sh: 'shell',
  toml: 'ini',
  ini: 'ini',
  vue: 'html',
}

const text = ref<string | null>(null)
const truncated = ref(false)
const nextOffset = ref<number | null>(null)
const loadedBytes = ref(0)
const loadingMore = ref(false)
const error = ref<string | null>(null)
const selectedMode = ref<FileViewMode | null>(null)
const compareOpen = ref(false)
const compareLoading = ref(false)
const compareError = ref<string | null>(null)
const compareLeft = ref<ChapterSide | null>(null)
const compareRight = ref<ChapterSide | null>(null)
const requestId = ref(0)
const contentScroll = ref<HTMLElement | null>(null)

defineExpose({ scrollElement: contentScroll })

function onContentScroll(): void {
  emit('scroll')
}

const kind = computed(() => fileViewKind(props.path))
const chapterMarkdown = computed(() => isChapterMarkdown(props.path))
const language = computed(() => {
  const base = props.path.slice(props.path.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return 'plaintext'
  return EXTENSION_LANGUAGES[base.slice(dot + 1).toLowerCase()] ?? 'plaintext'
})
const sourceLanguage = computed(() => {
  if (kind.value === 'markdown') return 'markdown'
  return language.value
})
const theme = ref(editorTheme(documentTheme()))
let stopThemeWatch: (() => void) | null = null

const parsedJson = computed<JsonParseResult | null>(() => {
  const value = text.value
  if (value === null) return null
  if (kind.value === 'json') return parseJsonText(value)
  if (kind.value === 'jsonl') return parseJsonlText(value)
  return null
})
const jsonValue = computed(() => (parsedJson.value?.ok ? parsedJson.value.value : null))
const jsonError = computed(() =>
  parsedJson.value !== null && !parsedJson.value.ok ? parsedJson.value.error : null,
)
const tableData = computed<JsonTableData | null>(() => {
  const parsed = parsedJson.value
  return parsed?.ok ? jsonTableData(parsed.value) : null
})
const modes = computed<FileViewMode[]>(() => {
  if (kind.value === 'markdown') return ['rendered', 'source']
  if (kind.value === 'json' || kind.value === 'jsonl') {
    if (parsedJson.value !== null && !parsedJson.value.ok) return ['raw']
    return tableData.value === null ? ['tree', 'pretty', 'raw'] : ['table', 'tree', 'pretty', 'raw']
  }
  if (kind.value === 'yaml') return ['text', 'source']
  if (kind.value === 'code') return ['source', 'text']
  return ['text']
})
const activeMode = computed<FileViewMode>(() => {
  const selected = selectedMode.value
  if (selected !== null && modes.value.includes(selected)) return selected
  return modes.value[0] ?? 'text'
})

/** Largest total the viewer accumulates across Load more clicks. */
const MAX_FULL_FILE_BYTES = 2 * 1024 * 1024
/** Bytes requested per Load more click; the server caps one slice at 1 MiB. */
const LOAD_MORE_BYTES = 1024 * 1024

const canLoadMore = computed(
  () => truncated.value && nextOffset.value !== null && loadedBytes.value < MAX_FULL_FILE_BYTES,
)
const fullFileExceeds = computed(
  () => truncated.value && nextOffset.value !== null && loadedBytes.value >= MAX_FULL_FILE_BYTES,
)

function selectMode(mode: FileViewMode): void {
  selectedMode.value = mode
}

function resetCompare(): void {
  compareOpen.value = false
  compareLoading.value = false
  compareError.value = null
  compareLeft.value = null
  compareRight.value = null
}

async function openCompare(): Promise<void> {
  const currentText = text.value
  if (currentText === null || compareLoading.value) return
  compareOpen.value = true
  compareLoading.value = true
  compareError.value = null
  compareRight.value = null
  compareLeft.value = {
    path: props.path,
    label: chapterSideLabel(props.path),
    text: currentText,
  }
  const request = requestId.value
  for (const candidate of chapterCounterparts(props.path)) {
    try {
      const result = await fsFile(candidate.path)
      if (request !== requestId.value) return
      compareRight.value = {
        path: candidate.path,
        label: candidate.label,
        text: result.text,
      }
      compareLoading.value = false
      return
    } catch {}
  }
  if (request !== requestId.value) return
  compareError.value = 'No chapter counterpart found.'
  compareLoading.value = false
}

async function openWorkspaceCompare(): Promise<void> {
  if (compareLoading.value) return
  compareLoading.value = true
  compareError.value = null
  const request = requestId.value
  const counterpart = await resolveChapterCounterpart(props.path, fsFile)
  if (request !== requestId.value) return
  compareLoading.value = false
  if (!counterpart) {
    compareError.value = 'No chapter counterpart found.'
    return
  }
  emit('open-compare', counterpart)
}

async function load(path: string): Promise<void> {
  requestId.value += 1
  const request = requestId.value
  text.value = null
  error.value = null
  truncated.value = false
  nextOffset.value = null
  loadedBytes.value = 0
  loadingMore.value = false
  try {
    const result = await fsFile(path)
    if (request !== requestId.value) return
    text.value = result.text
    truncated.value = result.truncated
    nextOffset.value = result.nextOffset
    loadedBytes.value = result.nextOffset ?? result.size
  } catch (cause) {
    if (request !== requestId.value) return
    error.value = cause instanceof Error ? cause.message : 'Failed to load file'
  }
}

async function loadMore(): Promise<void> {
  const start = nextOffset.value
  if (start === null || loadingMore.value) return
  const remaining = MAX_FULL_FILE_BYTES - loadedBytes.value
  const limit = Math.min(LOAD_MORE_BYTES, remaining)
  if (limit <= 0) return
  loadingMore.value = true
  error.value = null
  const request = requestId.value
  const scrollTop = contentScroll.value?.scrollTop ?? null
  try {
    const result = await fsFile(props.path, { offset: start, limit })
    if (request !== requestId.value) return
    text.value = (text.value ?? '') + result.text
    truncated.value = result.truncated
    nextOffset.value = result.nextOffset
    loadedBytes.value = result.nextOffset ?? result.size
    await nextTick()
    if (scrollTop !== null && contentScroll.value !== null) {
      contentScroll.value.scrollTop = scrollTop
    }
  } catch (cause) {
    if (request !== requestId.value) return
    error.value = cause instanceof Error ? cause.message : 'Failed to load more'
  } finally {
    if (request === requestId.value) loadingMore.value = false
  }
}

// vue-watch-allow: the route-driven path prop triggers an async reload plus local reset.
watch(
  () => props.path,
  (path) => {
    selectedMode.value = null
    resetCompare()
    void load(path)
  },
)

onMounted(() => {
  stopThemeWatch = observeDocumentTheme((next) => {
    theme.value = next
  })
  void load(props.path)
})

onBeforeUnmount(() => {
  stopThemeWatch?.()
})
</script>

<template>
  <div data-testid="file-view" class="flex h-full flex-col">
    <div
      class="flex h-7 shrink-0 items-center gap-2 border-b border-gray-300 bg-gray-50 px-3 text-[11px] text-gray-500"
    >
      <span class="min-w-0 flex-1 truncate font-mono" data-testid="file-view-path">{{ path }}</span>
      <span v-if="truncated" data-testid="file-view-truncated" class="shrink-0 text-yellow-600">
        truncated
      </span>
      <span
        v-if="fullFileExceeds"
        data-testid="file-view-full-cap"
        class="shrink-0 text-yellow-600"
      >
        full file exceeds 2 MiB
      </span>
      <button
        v-if="canLoadMore"
        type="button"
        data-testid="file-view-load-more"
        :disabled="loadingMore"
        class="shrink-0 rounded border border-gray-300 bg-white px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100 disabled:cursor-wait disabled:opacity-60"
        @click="loadMore"
      >
        {{ loadingMore ? 'Loading…' : 'Load more' }}
      </button>
      <span class="shrink-0">read-only</span>
    </div>

    <p v-if="error" data-testid="file-view-error" class="px-3 py-2 text-xs text-red-600">
      {{ error }}
    </p>
    <p v-else-if="text === null" class="px-3 py-2 text-xs text-gray-500">Loading…</p>
    <div v-else class="flex min-h-0 flex-1 flex-col">
      <div
        data-testid="file-view-modes"
        class="flex shrink-0 flex-wrap items-center gap-1 border-b border-gray-200 bg-white px-2 py-1"
        role="group"
        aria-label="File view mode"
      >
        <template v-if="!compareOpen">
          <button
            v-for="option in modes"
            :key="option"
            type="button"
            :data-testid="`file-mode-${option}`"
            :aria-pressed="activeMode === option"
            class="rounded border px-2 py-0.5 text-[10px]"
            :class="
              activeMode === option
                ? 'border-sky-300 bg-sky-50 text-sky-800'
                : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-100'
            "
            @click="selectMode(option)"
          >
            {{ MODE_LABELS[option] }}
          </button>
          <div v-if="chapterMarkdown" class="ml-auto flex items-center gap-1">
            <button
              type="button"
              data-testid="file-view-compare"
              :disabled="compareLoading"
              class="rounded border border-gray-300 bg-white px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100 disabled:cursor-wait disabled:opacity-60"
              @click="openCompare"
            >
              Compare
            </button>
            <button
              type="button"
              data-testid="file-view-compare-workspace"
              :disabled="compareLoading"
              class="rounded border border-gray-300 bg-white px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100 disabled:cursor-wait disabled:opacity-60"
              @click="openWorkspaceCompare"
            >
              Compare EN/RU
            </button>
          </div>
        </template>
        <button
          v-else
          type="button"
          data-testid="file-view-compare-close"
          class="ml-auto rounded border border-gray-300 bg-white px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100"
          @click="resetCompare"
        >
          Close compare
        </button>
      </div>

      <p
        v-if="compareError"
        data-testid="file-view-compare-error"
        role="alert"
        class="px-3 py-2 text-xs text-red-600"
      >
        {{ compareError }}
      </p>
      <p
        v-if="jsonError"
        data-testid="file-view-parse-error"
        role="alert"
        class="px-3 py-2 text-xs text-red-600"
      >
        {{ jsonError }}
      </p>

      <div
        v-if="compareOpen && compareLoading"
        data-testid="file-view-compare-loading"
        class="px-3 py-2 text-xs text-gray-500"
      >
        Loading comparison…
      </div>
      <div
        v-else-if="compareOpen && compareLeft && compareRight"
        class="min-h-0 flex-1 p-2"
      >
        <ChapterComparePane :left="compareLeft" :right="compareRight" />
      </div>
      <div
        v-else-if="activeMode === 'rendered'"
        ref="contentScroll"
        data-testid="file-view-scroll"
        class="h-full overflow-auto p-3"
        @scroll="onContentScroll"
      >
        <MarkdownDocument :text="text" />
      </div>
      <div v-else-if="activeMode === 'source'" class="h-full">
        <Suspense>
          <FileCodeViewer :value="text" :language="sourceLanguage" :theme="theme" />
          <template #fallback>
            <pre
              data-testid="file-view-fallback"
              class="h-full overflow-auto p-3 font-mono text-xs text-gray-800"
            >{{ text }}</pre>
          </template>
        </Suspense>
      </div>
      <div v-else-if="activeMode === 'table'" class="min-h-0 flex-1">
        <JsonDataTable v-if="tableData" :data="tableData" />
      </div>
      <div
        v-else-if="activeMode === 'tree'"
        ref="contentScroll"
        class="h-full overflow-auto p-3"
        @scroll="onContentScroll"
      >
        <JsonTreeView :value="jsonValue" />
      </div>
      <div
        v-else-if="activeMode === 'pretty'"
        ref="contentScroll"
        class="h-full overflow-auto p-3"
        @scroll="onContentScroll"
      >
        <JsonPrettyView :value="jsonValue" />
      </div>
      <pre
        v-else-if="activeMode === 'raw'"
        ref="contentScroll"
        data-testid="file-view-raw"
        class="h-full overflow-auto p-3 font-mono text-xs text-gray-800"
        @scroll="onContentScroll"
      >{{ text }}</pre>
      <pre
        v-else
        ref="contentScroll"
        data-testid="file-view-text"
        class="h-full overflow-auto p-3 font-mono text-xs text-gray-800"
        @scroll="onContentScroll"
      >{{ text }}</pre>
    </div>
  </div>
</template>
