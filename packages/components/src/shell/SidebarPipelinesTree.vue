<script setup lang="ts">
import { computed, nextTick, onMounted, onUpdated, reactive, ref } from 'vue'
import { type FsTreeEntry, type PipelineInfo, fsTree } from '../lib/api'
import { type TabRef, fileTab, pipelineTab } from '../workspace/routes'

const props = defineProps<{
  pipelines: PipelineInfo[]
  activeDoc?: string | null
  activeFile?: string | null
}>()

const emit = defineEmits<{
  'open-doc': [ref: TabRef]
}>()

interface PipelineNode {
  name: string
  path: string
  type: 'file' | 'dir'
  declared?: string
}

interface TreeRow {
  node: PipelineNode
  depth: number
}

const DOC_ROW_CLASS =
  'flex h-6 w-full items-center border-l-2 pr-3 pl-[10px] text-left font-mono text-xs hover:bg-gray-100'
const DOC_ROW_ACTIVE = 'border-blue-400 bg-blue-50/70 font-medium text-blue-700'
const DOC_ROW_IDLE = 'border-transparent text-gray-700'
const ROOT = ''
const AUTO_EXPAND = ['pipelines', 'chapters'] as const

const filter = ref('')
const expanded = ref(new Set<string>())
const autoExpanded = new Set<string>()
const focusIndex = ref(-1)
const rootLoaded = ref(false)
const loadError = ref<string | null>(null)
const treeEl = ref<HTMLElement | null>(null)
const fsChildren = reactive<Record<string, FsTreeEntry[]>>({})
const loading = reactive<Record<string, boolean>>({})

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

const pipelineChildren = computed<Map<string, Map<string, PipelineNode>>>(() => {
  const childrenByDir = new Map<string, Map<string, PipelineNode>>()
  for (const pipeline of props.pipelines) {
    const declared = normalizePath(pipeline.declared)
    const segments = declared.split('/').filter((segment) => segment.length > 0)
    let parent = ROOT
    for (const [index, name] of segments.entries()) {
      const path = parent ? `${parent}/${name}` : name
      const isFile = index === segments.length - 1
      let children = childrenByDir.get(parent)
      if (!children) {
        children = new Map()
        childrenByDir.set(parent, children)
      }
      const existing = children.get(path)
      if (existing) {
        if (isFile) existing.declared = declared
      } else {
        children.set(path, {
          name,
          path,
          type: isFile ? 'file' : 'dir',
          ...(isFile ? { declared } : {}),
        })
      }
      parent = path
    }
  }
  return childrenByDir
})

function compareNodes(left: PipelineNode, right: PipelineNode): number {
  if (left.type !== right.type) return left.type === 'dir' ? -1 : 1
  return left.name.localeCompare(right.name)
}

function mergedChildren(dir: string): PipelineNode[] {
  const merged = new Map<string, PipelineNode>()
  for (const entry of fsChildren[dir] ?? []) {
    const path = normalizePath(entry.path)
    merged.set(path, { name: entry.name, path, type: entry.type })
  }
  for (const node of pipelineChildren.value.get(dir)?.values() ?? []) {
    const existing = merged.get(node.path)
    merged.set(node.path, {
      name: node.name,
      path: node.path,
      type: node.type,
      ...(node.declared
        ? { declared: node.declared }
        : existing?.declared
          ? { declared: existing.declared }
          : {}),
    })
  }
  return [...merged.values()].sort(compareNodes)
}

function walkKnown(dir: string, depth: number, rows: TreeRow[], visited: Set<string>): void {
  if (visited.has(dir)) return
  visited.add(dir)
  for (const node of mergedChildren(dir)) {
    rows.push({ node, depth })
    if (node.type === 'dir') walkKnown(node.path, depth + 1, rows, visited)
  }
}

const knownRows = computed<TreeRow[]>(() => {
  const rows: TreeRow[] = []
  walkKnown(ROOT, 0, rows, new Set())
  return rows
})

const treeRows = computed<TreeRow[]>(() => {
  const rows: TreeRow[] = []
  const walk = (dir: string, depth: number, visited: Set<string>): void => {
    if (visited.has(dir)) return
    visited.add(dir)
    for (const node of mergedChildren(dir)) {
      rows.push({ node, depth })
      if (node.type === 'dir' && expanded.value.has(node.path)) {
        walk(node.path, depth + 1, visited)
      }
    }
  }
  walk(ROOT, 0, new Set())
  return rows
})

const filterActive = computed(() => filter.value.trim().length > 0)

const filterRows = computed<TreeRow[]>(() => {
  const query = filter.value.trim().toLowerCase()
  if (!query) return []
  return knownRows.value.filter(
    (row) =>
      row.node.path.toLowerCase().includes(query) || row.node.name.toLowerCase().includes(query),
  )
})

const rows = computed(() => (filterActive.value ? filterRows.value : treeRows.value))

const totalFiles = computed(() => knownRows.value.filter((row) => row.node.type === 'file').length)
const filteredFiles = computed(
  () => filterRows.value.filter((row) => row.node.type === 'file').length,
)

function countNoun(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`
}

const countLabel = computed(() => {
  if (filterActive.value) return `${filteredFiles.value} of ${totalFiles.value} files`
  const pipelines = countNoun(props.pipelines.length, 'pipeline', 'pipelines')
  return `${pipelines} · ${countNoun(totalFiles.value, 'file', 'files')}`
})

const hasEntries = computed(() => props.pipelines.length > 0 || knownRows.value.length > 0)

const emptyLabel = computed<string | null>(() => {
  if (filterActive.value) return filterRows.value.length === 0 ? 'No matching files.' : null
  if (!rootLoaded.value) return null
  return hasEntries.value ? null : 'No pipelines registered.'
})

async function loadDir(path: string): Promise<void> {
  if (fsChildren[path] !== undefined || loading[path]) return
  loading[path] = true
  try {
    const result = await fsTree(path)
    fsChildren[path] = result.entries
    loadError.value = null
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : 'Failed to load directory'
  } finally {
    loading[path] = false
  }
}

function expand(path: string): void {
  if (!expanded.value.has(path)) {
    expanded.value = new Set([...expanded.value, path])
    void loadDir(path)
  }
}

function toggleDir(path: string): void {
  if (!expanded.value.has(path)) {
    expand(path)
    return
  }
  const next = new Set(expanded.value)
  next.delete(path)
  expanded.value = next
}

function isActive(node: PipelineNode): boolean {
  if (node.type !== 'file') return false
  if (props.activeDoc && normalizePath(props.activeDoc) === node.path) return true
  if (props.activeFile && normalizePath(props.activeFile) === node.path) return true
  return false
}

function activate(node: PipelineNode, index: number): void {
  focusIndex.value = index
  if (node.type === 'dir') {
    toggleDir(node.path)
    return
  }
  const declared =
    node.declared ??
    props.pipelines.find((pipeline) => normalizePath(pipeline.declared) === node.path)?.declared
  emit(
    'open-doc',
    declared
      ? { ...pipelineTab(declared), preview: true }
      : { ...fileTab(node.path), preview: true },
  )
}

function parentOf(path: string): string | null {
  const index = path.lastIndexOf('/')
  return index === -1 ? null : path.slice(0, index)
}

function moveFocus(delta: number): void {
  const count = rows.value.length
  if (count === 0) return
  const start = focusIndex.value < 0 ? (delta > 0 ? -1 : count) : focusIndex.value
  focusIndex.value = Math.min(count - 1, Math.max(0, start + delta))
  void nextTick(() => {
    const buttons = treeEl.value?.querySelectorAll<HTMLButtonElement>('[data-tree-row]')
    buttons?.[focusIndex.value]?.focus()
  })
}

function onTreeKeydown(event: KeyboardEvent): void {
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
  const row = rows.value[focusIndex.value]
  if (!row) return
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    if (row.node.type === 'dir') expand(row.node.path)
    return
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    if (row.node.type === 'dir' && expanded.value.has(row.node.path)) {
      toggleDir(row.node.path)
      return
    }
    const parent = parentOf(row.node.path)
    if (parent === null) return
    const parentIndex = rows.value.findIndex((candidate) => candidate.node.path === parent)
    if (parentIndex !== -1) focusIndex.value = parentIndex
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    activate(row.node, focusIndex.value)
  }
}

function clearFilter(): void {
  filter.value = ''
  focusIndex.value = -1
}

function onFilterInput(): void {
  focusIndex.value = -1
}

function openFirstMatch(): void {
  const first = rows.value.find((row) => row.node.type === 'file')
  if (!first) return
  activate(first.node, rows.value.indexOf(first))
}

function rowClasses(node: PipelineNode, index: number): string[] {
  const active = isActive(node)
  const classes = [DOC_ROW_CLASS, active ? DOC_ROW_ACTIVE : DOC_ROW_IDLE]
  if (!active && index === focusIndex.value) classes.push('bg-gray-100')
  return classes
}

function expandPipelineRoots(): void {
  const root = mergedChildren(ROOT)
  const pipelineRoots = [...(pipelineChildren.value.get(ROOT)?.values() ?? [])]
    .filter((node) => node.type === 'dir')
    .map((node) => node.path)
  const auto = [...new Set([...AUTO_EXPAND, ...pipelineRoots])].filter(
    (path) =>
      !autoExpanded.has(path) &&
      !expanded.value.has(path) &&
      root.some((node) => node.path === path && node.type === 'dir'),
  )
  if (auto.length === 0) return
  expanded.value = new Set([...expanded.value, ...auto])
  for (const path of auto) {
    autoExpanded.add(path)
    void loadDir(path)
  }
}

onMounted(async () => {
  await loadDir(ROOT)
  rootLoaded.value = true
  expandPipelineRoots()
})

onUpdated(expandPipelineRoots)
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="shrink-0 border-b border-gray-300 px-3 py-2">
      <div class="relative">
        <input
          v-model="filter"
          type="text"
          placeholder="Filter pipelines…"
          aria-label="Filter pipelines"
          data-testid="sidebar-pipelines-filter"
          class="h-7 w-full rounded border border-gray-300 bg-white px-2 pr-7 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
          @input="onFilterInput"
          @keydown.enter.prevent="openFirstMatch"
          @keydown.esc.stop.prevent="clearFilter"
        />
        <button
          v-if="filter"
          type="button"
          aria-label="Clear filter"
          data-testid="sidebar-pipelines-clear"
          class="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          @click="clearFilter"
        >
          <span aria-hidden="true">&times;</span>
        </button>
      </div>
    </div>

    <p v-if="loadError" class="shrink-0 px-3 py-1 text-xs text-red-600">{{ loadError }}</p>

    <div data-testid="sidebar-pipelines-list" class="min-h-0 flex-1 overflow-y-auto">
      <ul
        ref="treeEl"
        data-testid="sidebar-pipelines-tree"
        role="tree"
        aria-label="Pipelines"
        tabindex="0"
        class="pb-2 focus:outline-none"
        @keydown="onTreeKeydown"
      >
        <li
          v-for="(row, index) in rows"
          :key="row.node.path"
          role="treeitem"
          :aria-level="row.depth + 1"
          :aria-expanded="
            row.node.type === 'dir' ? expanded.has(row.node.path) : undefined
          "
          :aria-selected="isActive(row.node) ? 'true' : undefined"
        >
          <button
            type="button"
            data-tree-row
            :data-testid="`sidebar-pipelines-row-${row.node.path}`"
            :class="rowClasses(row.node, index)"
            :style="{ paddingLeft: `${6 + row.depth * 12}px` }"
            :tabindex="index === focusIndex ? 0 : -1"
            :aria-current="isActive(row.node) ? 'page' : undefined"
            @click="activate(row.node, index)"
            @focus="focusIndex = index"
          >
            <svg
              v-if="row.node.type === 'dir'"
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="mr-1 h-3 w-3 shrink-0 text-gray-400"
            >
              <path
                :d="
                  expanded.has(row.node.path) ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'
                "
              />
            </svg>
            <span v-else aria-hidden="true" class="mr-1 w-3 shrink-0" />
            <span class="min-w-0 flex-1 truncate">{{ row.node.name }}</span>
          </button>
        </li>
        <li v-if="emptyLabel" class="px-3 py-1 text-xs text-gray-500">{{ emptyLabel }}</li>
      </ul>
    </div>

    <div
      data-testid="sidebar-pipelines-count"
      class="flex h-6 shrink-0 items-center border-t border-gray-300 px-3 text-[11px] text-gray-500"
    >
      {{ countLabel }}
    </div>
  </div>
</template>
