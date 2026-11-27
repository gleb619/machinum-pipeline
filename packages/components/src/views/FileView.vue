<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { fsFile } from '../lib/api'
import { documentTheme, editorTheme, observeDocumentTheme } from '../panes/editor-theme'

/**
 * Read-only viewer for explorer `file:<path>` tabs (T419). Fetches `/api/fs/file` and renders
 * through the lazy Monaco host; while it loads (or if it fails to chunk-load) the text shows in
 * a plain `<pre>` so the tab is never blank.
 */
const props = defineProps<{
  /** Project-root-relative path from the tab id. */
  path: string
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const FileCodeViewer = defineAsyncComponent(() => import('../panes/FileCodeViewer.vue'))

const text = ref<string | null>(null)
const truncated = ref(false)
const error = ref<string | null>(null)

const EXTENSION_LANGUAGES: Readonly<Record<string, string>> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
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

// biome-ignore lint/correctness/noUnusedVariables: used in template
const language = computed(() => {
  const base = props.path.slice(props.path.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return 'plaintext'
  return EXTENSION_LANGUAGES[base.slice(dot + 1).toLowerCase()] ?? 'plaintext'
})

const theme = ref(editorTheme(documentTheme()))
let stopThemeWatch: (() => void) | null = null

async function load(path: string): Promise<void> {
  text.value = null
  error.value = null
  truncated.value = false
  try {
    const result = await fsFile(path)
    text.value = result.text
    truncated.value = result.truncated
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Failed to load file'
  }
}

watch(
  () => props.path,
  (path) => void load(path),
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
      <span class="shrink-0">read-only</span>
    </div>

    <p v-if="error" data-testid="file-view-error" class="px-3 py-2 text-xs text-red-600">
      {{ error }}
    </p>
    <p v-else-if="text === null" class="px-3 py-2 text-xs text-gray-500">Loading…</p>
    <div v-else class="min-h-0 flex-1">
      <Suspense>
        <FileCodeViewer :value="text" :language="language" :theme="theme" />
        <template #fallback>
          <pre
            data-testid="file-view-fallback"
            class="h-full overflow-auto p-3 font-mono text-xs text-gray-800"
          >{{ text }}</pre>
        </template>
      </Suspense>
    </div>
  </div>
</template>
