<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { type FsTreeEntry, type PipelineInfo, fsTree } from '../lib/api'
import { type TabRef, fileTab, pipelineTab, runTab } from '../workspace/routes'

/**
 * Explorer sidebar panel (T419, layout.md §10.2): lazy project file tree over `/api/fs/tree`.
 *
 * Children are fetched per directory on first expand; expanded paths are owned by the shell
 * (`ui.sidebar.explorer.expanded`) and only mirrored here through props/emits. Opening a row
 * emits a document tab: declared pipelines open the pipeline editor, run logs open the run
 * detail (log viewer), everything else opens the read-only `file:<path>` viewer.
 */
const props = defineProps<{
  /** Expanded directory paths (wire paths relative to the project root). */
  expanded: string[]
  pipelines: PipelineInfo[]
  /** Path of the active `file:` tab, highlighted in the tree. */
  activeFile?: string | null
}>()

const emit = defineEmits<{
  'open-doc': [ref: TabRef]
  'update:expanded': [paths: string[]]
}>()

const ROOT = ''

/** Children by directory path; a missing key means "not loaded yet". */
const children = reactive<Record<string, FsTreeEntry[]>>({})
const loading = reactive<Record<string, boolean>>({})
const loadError = ref<string | null>(null)

const expandedSet = computed(() => new Set(props.expanded))

interface TreeRow {
  entry: FsTreeEntry
  depth: number
}

async function loadDir(path: string): Promise<void> {
  if (children[path] !== undefined || loading[path]) return
  loading[path] = true
  try {
    const result = await fsTree(path)
    children[path] = result.entries
    loadError.value = null
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : 'Failed to load directory'
  } finally {
    loading[path] = false
  }
}

function setExpanded(next: Set<string>): void {
  emit('update:expanded', [...next].sort())
}

function toggleDir(path: string): void {
  const next = new Set(expandedSet.value)
  if (next.has(path)) next.delete(path)
  else {
    next.add(path)
    void loadDir(path)
  }
  setExpanded(next)
}

const filter = ref('')

/** Tree rows in display order: depth-first over expanded, loaded directories. */
const treeRows = computed<TreeRow[]>(() => {
  const rows: TreeRow[] = []
  const walk = (dir: string, depth: number): void => {
    for (const entry of children[dir] ?? []) {
      rows.push({ entry, depth })
      if (entry.type === 'dir' && expandedSet.value.has(entry.path)) walk(entry.path, depth + 1)
    }
  }
  walk(ROOT, 0)
  return rows
})

/** Filter mode: a flat list of every loaded entry whose name matches the query. */
const filterRows = computed<TreeRow[]>(() => {
  const query = filter.value.trim().toLowerCase()
  if (!query) return []
  const rows: TreeRow[] = []
  const walk = (dir: string, depth: number): void => {
    for (const entry of children[dir] ?? []) {
      if (entry.name.toLowerCase().includes(query)) rows.push({ entry, depth })
      if (entry.type === 'dir') walk(entry.path, depth + 1)
    }
  }
  walk(ROOT, 0)
  return rows
})

const rows = computed<TreeRow[]>(() => (filter.value.trim() ? filterRows.value : treeRows.value))

/** Loaded file counts for the footer: visible (filter-matching) vs total. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const countLabel = computed(() => {
  let total = 0
  const walk = (dir: string): void => {
    for (const entry of children[dir] ?? []) {
      if (entry.type === 'file') total += 1
      else walk(entry.path)
    }
  }
  walk(ROOT)
  const noun = (count: number) => `file${count === 1 ? '' : 's'}`
  if (!filter.value.trim()) return `${total} ${noun(total)}`
  const shown = filterRows.value.filter((row) => row.entry.type === 'file').length
  return `${shown} of ${total} ${noun(total)}`
})

function normalizeDeclared(declared: string): string {
  return declared.replace(/\\/g, '/').replace(/^\.\//, '')
}

const RUN_LOG_PATTERN = /^\.mt\/runs\/([^/]+)\/logs\//

/** Explorer open contract: pipeline file → editor tab, run log → run viewer, else file tab. */
function docRefFor(path: string): TabRef {
  const pipeline = props.pipelines.find((entry) => normalizeDeclared(entry.declared) === path)
  if (pipeline) return { ...pipelineTab(pipeline.declared), preview: true }
  const log = RUN_LOG_PATTERN.exec(path)
  if (log?.[1]) return { ...runTab(log[1]), preview: true }
  return { ...fileTab(path), preview: true }
}

function openEntry(entry: FsTreeEntry): void {
  if (entry.type === 'dir') {
    toggleDir(entry.path)
    return
  }
  emit('open-doc', docRefFor(entry.path))
}

/** Keyboard cursor over the visible rows (roving index; the list itself keeps focus). */
const focusIndex = ref(-1)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function rowClass(row: TreeRow, index: number): string {
  if (row.entry.path === props.activeFile) return 'border-blue-400 bg-blue-50/70 text-blue-700'
  if (index === focusIndex.value) return 'border-blue-200 bg-gray-100 text-gray-900'
  return 'border-transparent text-gray-700'
}

function moveFocus(delta: number): void {
  const count = rows.value.length
  if (count === 0) return
  focusIndex.value = Math.min(count - 1, Math.max(0, focusIndex.value + delta))
}

function parentOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? ROOT : path.slice(0, index)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onTreeKeydown(event: KeyboardEvent): void {
  const row = rows.value[focusIndex.value]
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveFocus(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveFocus(-1)
    return
  }
  if (!row) return
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    if (row.entry.type === 'dir' && !expandedSet.value.has(row.entry.path)) {
      toggleDir(row.entry.path)
    }
    return
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    if (row.entry.type === 'dir' && expandedSet.value.has(row.entry.path)) {
      toggleDir(row.entry.path)
      return
    }
    const parent = parentOf(row.entry.path)
    if (parent !== ROOT) {
      const index = rows.value.findIndex((candidate) => candidate.entry.path === parent)
      if (index !== -1) focusIndex.value = index
    }
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    openEntry(row.entry)
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function clearFilter(): void {
  filter.value = ''
}

onMounted(() => {
  void loadDir(ROOT)
  // Restore children of directories persisted as expanded so the tree renders fully.
  for (const path of props.expanded) void loadDir(path)
})
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-testid="explorer-panel">
    <div class="shrink-0 border-b border-gray-300 px-3 py-2">
      <div class="relative">
        <input
          v-model="filter"
          type="text"
          placeholder="Filter files…"
          aria-label="Filter files"
          data-testid="sidebar-explorer-filter"
          class="h-7 w-full rounded border border-gray-300 bg-white px-2 pr-7 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
          @keydown.esc.stop.prevent="clearFilter"
        />
        <button
          v-if="filter"
          type="button"
          aria-label="Clear filter"
          data-testid="sidebar-explorer-clear"
          class="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          @click="clearFilter"
        >
          <span aria-hidden="true">&times;</span>
        </button>
      </div>
    </div>

    <p v-if="loadError" data-testid="explorer-error" class="shrink-0 px-3 py-1 text-xs text-red-600">
      {{ loadError }}
    </p>

    <ul
      data-testid="explorer-tree"
      role="tree"
      aria-label="Project files"
      tabindex="0"
      class="min-h-0 flex-1 overflow-y-auto pb-2 focus:outline-none"
      @keydown="onTreeKeydown"
    >
      <li v-for="(row, index) in rows" :key="row.entry.path" role="treeitem" :aria-expanded="row.entry.type === 'dir' ? expandedSet.has(row.entry.path) : undefined">
        <button
          type="button"
          :data-testid="`explorer-row-${row.entry.path}`"
          :class="[
            'flex h-6 w-full items-center border-l-2 pr-3 text-left font-mono text-xs hover:bg-gray-100',
            rowClass(row, index),
          ]"
          :style="{ paddingLeft: `${6 + row.depth * 12}px` }"
          @click="openEntry(row.entry)"
        >
          <svg
            v-if="row.entry.type === 'dir'"
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="mr-1 h-3 w-3 shrink-0 text-gray-400"
          >
            <path :d="expandedSet.has(row.entry.path) ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'" />
          </svg>
          <span v-else aria-hidden="true" class="mr-1 w-3 shrink-0" />
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="mr-1.5 h-3.5 w-3.5 shrink-0"
            :class="row.entry.type === 'dir' ? 'text-gray-400' : 'text-gray-500'"
          >
            <path
              v-if="row.entry.type === 'dir'"
              d="M1.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-10.5a1 1 0 0 1-1-1z"
            />
            <path v-else d="M4 1.5h5.5L13 5v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.5a1 1 0 0 1 1-1z" />
          </svg>
          <span class="min-w-0 flex-1 truncate">{{ row.entry.name }}</span>
        </button>
      </li>
      <li v-if="rows.length === 0 && !loadError" class="px-3 py-1 text-xs text-gray-500">
        {{ filter.trim() ? 'No matching files.' : 'Loading…' }}
      </li>
    </ul>

    <div
      data-testid="sidebar-explorer-count"
      class="flex h-6 shrink-0 items-center border-t border-gray-300 px-3 text-[11px] text-gray-500"
    >
      {{ countLabel }}
    </div>
  </div>
</template>
