<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { JsonTableData } from '../lib/file-view'
import { type ListWindow, windowedList } from '../lib/list-window'

type SortDirection = 'asc' | 'desc'

/** Fixed row height, in px; windowing math needs every row to measure the same. */
const ROW_HEIGHT = 24
/** Extra rows rendered above and below the viewport to hide fast-scroll gaps. */
const OVERSCAN = 6
/** Rows rendered before the container is measured (SSR, first paint, tests). */
const UNMEASURED_ROWS = 100

const props = defineProps<{ data: JsonTableData }>()

const sortColumn = ref<string | null>(null)
const sortDirection = ref<SortDirection>('asc')
const scrollEl = ref<HTMLElement | null>(null)
const viewport = ref(0)
const scrollTop = ref(0)

let resizeObserver: ResizeObserver | null = null

function preview(value: unknown): string {
  if (Array.isArray(value)) return `[${value.length}]`
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).length}}`
  if (value === null) return 'null'
  if (value === undefined) return ''
  return String(value)
}

function sortValue(value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'boolean') return value ? 1 : 0
  return preview(value).toLocaleLowerCase()
}

function compare(left: unknown, right: unknown): number {
  const a = sortValue(left)
  const b = sortValue(right)
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b))
}

/**
 * Sort the full dataset. `Array.prototype.sort` is stable, so rows with equal keys keep their
 * document order; windowing only slices this result afterwards.
 */
const rows = computed(() => {
  const column = sortColumn.value
  if (column === null) return props.data.rows
  const direction = sortDirection.value === 'asc' ? 1 : -1
  return [...props.data.rows].sort(
    (left, right) => compare(left[column], right[column]) * direction,
  )
})

const tableWindow = computed<ListWindow>(() => {
  const total = rows.value.length
  if (viewport.value <= 0) {
    return windowedList({
      total,
      scrollTop: 0,
      viewport: UNMEASURED_ROWS * ROW_HEIGHT,
      rowHeight: ROW_HEIGHT,
      overscan: 0,
    })
  }
  return windowedList({
    total,
    scrollTop: scrollTop.value,
    viewport: viewport.value,
    rowHeight: ROW_HEIGHT,
    overscan: OVERSCAN,
  })
})

const visibleRows = computed(() => rows.value.slice(tableWindow.value.start, tableWindow.value.end))

const rowCountLabel = computed(
  () => `${new Intl.NumberFormat('en-US').format(rows.value.length)} rows`,
)

function measure(): void {
  const node = scrollEl.value
  if (!node) return
  viewport.value = node.clientHeight
  scrollTop.value = node.scrollTop
}

function onScroll(): void {
  const node = scrollEl.value
  if (!node) return
  scrollTop.value = node.scrollTop
  viewport.value = node.clientHeight
}

function toggleSort(column: string): void {
  if (sortColumn.value === column) {
    sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortColumn.value = column
    sortDirection.value = 'asc'
  }
  const node = scrollEl.value
  if (node) node.scrollTop = 0
  scrollTop.value = 0
}

function ariaSort(column: string): 'ascending' | 'descending' | 'none' {
  if (sortColumn.value !== column) return 'none'
  return sortDirection.value === 'asc' ? 'ascending' : 'descending'
}

onMounted(() => {
  void nextTick(measure)
  if (typeof ResizeObserver !== 'undefined' && scrollEl.value) {
    resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(scrollEl.value)
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div ref="scrollEl" class="min-h-0 flex-1 overflow-auto" @scroll="onScroll">
      <table
        data-testid="file-json-table"
        class="min-w-full border-collapse text-left text-[11px]"
      >
        <thead class="sticky top-0 z-10 bg-gray-100 text-gray-600">
          <tr>
            <th
              v-for="column in data.columns"
              :key="column"
              scope="col"
              :aria-sort="ariaSort(column)"
              class="border-b border-gray-300 px-2 py-1 font-semibold"
            >
              <button
                type="button"
                :data-testid="`file-table-sort-${column}`"
                class="flex w-full items-center gap-1 text-left hover:text-gray-900"
                @click="toggleSort(column)"
              >
                <span>{{ column }}</span>
                <span v-if="sortColumn === column" class="text-[9px] text-gray-400">
                  {{ sortDirection === 'asc' ? '▲' : '▼' }}
                </span>
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="tableWindow.topPad > 0" aria-hidden="true">
            <td
              :colspan="data.columns.length"
              :style="{ height: `${tableWindow.topPad}px`, padding: 0 }"
            />
          </tr>
          <tr
            v-for="(row, index) in visibleRows"
            :key="tableWindow.start + index"
            data-testid="file-table-row"
            class="border-b border-gray-200 align-top"
            :class="(tableWindow.start + index) % 2 === 0 ? 'bg-white' : 'bg-gray-50'"
            :style="{ height: `${ROW_HEIGHT}px` }"
          >
            <td
              v-for="column in data.columns"
              :key="column"
              class="max-w-[28rem] truncate px-2 py-1 text-gray-700"
              :title="preview(row[column])"
            >
              {{ preview(row[column]) }}
            </td>
          </tr>
          <tr v-if="tableWindow.bottomPad > 0" aria-hidden="true">
            <td
              :colspan="data.columns.length"
              :style="{ height: `${tableWindow.bottomPad}px`, padding: 0 }"
            />
          </tr>
        </tbody>
      </table>
    </div>
    <div
      data-testid="file-table-row-count"
      class="shrink-0 border-t border-gray-200 bg-gray-50 px-2 py-1 text-[10px] text-gray-500"
    >
      {{ rowCountLabel }}
    </div>
  </div>
</template>
